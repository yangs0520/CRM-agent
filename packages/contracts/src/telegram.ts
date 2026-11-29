/**
 * Telegram Bot API payloads, receive side (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md): the webhook's Update envelope,
 * the Business-mode objects a "connected bot" receives for the company Telegram account, and the replies of the few
 * Bot API methods the CRM calls (getMe, getWebhookInfo, getBusinessConnection, getFile).
 *
 * Lenient on purpose, like contracts/whatsapp.ts: Telegram adds fields and message kinds without notice, so unknown
 * keys are dropped (never an error), kinds and types are open strings, and every field Telegram marks optional is
 * optional here. A reader parses each object on its own (TgMessage.safeParse …), so one odd object never loses the
 * rest of an update. The webhook checks the envelope only (update_id and which update key); the worker reads the
 * objects with the schemas below.
 *
 * Ids: Telegram user and chat ids are integers up to 52 bits (safe in JavaScript); message ids are unique only within
 * one chat. A shared contact's vCard is dropped, never kept; the bot token and file download paths never appear here.
 *
 * Everything here except TgWebhookInfo / TgBotUser is personal data (names, usernames, ids, texts): it stays in the
 * CRM database.
 */
import { z } from "zod";

/** Unix time in seconds as Telegram sends it (`date`, `edit_date`); at most 10 digits (year 2286). */
export const TG_DATE_MAX = 9_999_999_999;
export const TgDate = z.number().int().nonnegative().max(TG_DATE_MAX);
export type TgDate = z.infer<typeof TgDate>;

/** A user or chat id (a safe integer; chat ids of groups are negative). */
export const TgId = z.number().int();
export type TgId = z.infer<typeof TgId>;

export const TgUser = z.object({
  id: TgId,
  is_bot: z.boolean(),
  first_name: z.string(),
  last_name: z.string().optional(),
  username: z.string().optional(),
  /** IETF language tag of the user's app (ko, ru, en-US, …). */
  language_code: z.string().optional(),
  is_premium: z.boolean().optional(),
});
export type TgUser = z.infer<typeof TgUser>;

/** In a Business-mode private chat `id` is the customer's user id and the names are the customer's. */
export const TgChat = z.object({
  id: TgId,
  /** private, group, supergroup, channel (open: a new kind is kept and handled as not private). */
  type: z.string(),
  title: z.string().optional(),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});
export type TgChat = z.infer<typeof TgChat>;

export const TgPhotoSize = z.object({
  file_id: z.string().min(1),
  file_unique_id: z.string().min(1),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  file_size: z.number().int().nonnegative().optional(),
});
export type TgPhotoSize = z.infer<typeof TgPhotoSize>;

/**
 * The fields document, video, video_note, animation, voice, audio and sticker share: the file ids (the bytes are
 * fetched later with getFile, ≤ 20 MB) and what the sender's app declared. Kind-specific fields are dropped.
 */
export const TgFile = z.object({
  file_id: z.string().min(1),
  file_unique_id: z.string().min(1),
  file_size: z.number().int().nonnegative().optional(),
  mime_type: z.string().optional(),
  file_name: z.string().optional(),
  duration: z.number().int().nonnegative().optional(),
  /**
   * The small picture Telegram (or the sender's app) made of a document, video or animation (≤ 320 px, JPEG or WebP).
   * Kit 0.12.11: a customer's image sent as a file too large for the screen copy is shown by it (telegram/content.ts).
   */
  thumbnail: TgPhotoSize.optional(),
});
export type TgFile = z.infer<typeof TgFile>;

/** A point; a live location arrives again and again as edits of the same message (live_period set). */
export const TgLocation = z.object({
  latitude: z.number(),
  longitude: z.number(),
  horizontal_accuracy: z.number().optional(),
  live_period: z.number().int().optional(),
  heading: z.number().int().optional(),
});
export type TgLocation = z.infer<typeof TgLocation>;

export const TgVenue = z.object({
  location: TgLocation,
  title: z.string(),
  address: z.string(),
});
export type TgVenue = z.infer<typeof TgVenue>;

/**
 * A shared contact card. It is the sender's own number only when `user_id` is the sender's id; otherwise third-party
 * data that never becomes a customer. The vCard is dropped.
 */
export const TgContact = z.object({
  phone_number: z.string(),
  first_name: z.string(),
  last_name: z.string().optional(),
  user_id: TgId.optional(),
});
export type TgContact = z.infer<typeof TgContact>;

/** bot_command, mention, url, bold, … (open); offset and length in UTF-16 code units. */
export const TgMessageEntity = z.object({
  type: z.string(),
  offset: z.number().int().nonnegative(),
  length: z.number().int().nonnegative(),
  url: z.string().optional(),
  language: z.string().optional(),
  custom_emoji_id: z.string().optional(),
});
export type TgMessageEntity = z.infer<typeof TgMessageEntity>;

/**
 * One message: a business_message / edited_business_message (business_connection_id set) or a bot-direct message.
 * Kinds this receive path does not read (poll, dice, game, story, …) are dropped and the message is "unsupported".
 */
export const TgMessage = z.object({
  message_id: z.number().int().nonnegative(),
  date: TgDate,
  chat: TgChat,
  from: TgUser.optional(),
  /** The connected business account the message belongs to. */
  business_connection_id: z.string().optional(),
  /** The bot that sent the message on behalf of the business account. */
  sender_business_bot: TgUser.optional(),
  /** Sent by the business account's away or greeting message (not typed by a person). */
  is_from_offline: z.boolean().optional(),
  /** Set on edits: when the message was last edited. */
  edit_date: TgDate.optional(),
  /** Photos and videos sent together as one album share this id (one message each). */
  media_group_id: z.string().optional(),
  /** The message this one replies to (only its id is kept). */
  reply_to_message: z.object({ message_id: z.number().int().nonnegative() }).optional(),
  /** Set when the message was forwarded (MessageOrigin: sender kind and date). */
  forward_origin: z.record(z.string(), z.unknown()).optional(),
  text: z.string().optional(),
  entities: z.array(TgMessageEntity).optional(),
  caption: z.string().optional(),
  caption_entities: z.array(TgMessageEntity).optional(),
  /** Sizes of one photo, smallest first. */
  photo: z.array(TgPhotoSize).optional(),
  document: TgFile.optional(),
  video: TgFile.optional(),
  video_note: TgFile.optional(),
  animation: TgFile.optional(),
  voice: TgFile.optional(),
  audio: TgFile.optional(),
  sticker: TgFile.optional(),
  location: TgLocation.optional(),
  venue: TgVenue.optional(),
  contact: TgContact.optional(),
});
export type TgMessage = z.infer<typeof TgMessage>;

/**
 * What the business account let the bot do (Bot API 9.0). Every right is optional (absent = not granted) and the
 * object is open: a right Telegram adds later is kept, so it can be reported as granted.
 */
export const TgBusinessBotRights = z.looseObject({
  can_reply: z.boolean().optional(),
  can_read_messages: z.boolean().optional(),
  can_delete_sent_messages: z.boolean().optional(),
  can_delete_all_messages: z.boolean().optional(),
  can_edit_name: z.boolean().optional(),
  can_edit_bio: z.boolean().optional(),
  can_edit_profile_photo: z.boolean().optional(),
  can_edit_username: z.boolean().optional(),
  can_change_gift_settings: z.boolean().optional(),
  can_view_gifts_and_stars: z.boolean().optional(),
  can_convert_gifts_to_stars: z.boolean().optional(),
  can_transfer_and_upgrade_gifts: z.boolean().optional(),
  can_transfer_stars: z.boolean().optional(),
  can_manage_stories: z.boolean().optional(),
});
export type TgBusinessBotRights = z.infer<typeof TgBusinessBotRights>;

/**
 * A business account connected the bot (update business_connection, or getBusinessConnection): `user` is the account
 * owner, `user_chat_id` the owner's private chat with the bot. Sent again when the rights change or the connection is
 * disabled (is_enabled false) or removed.
 */
export const TgBusinessConnection = z.object({
  id: z.string().min(1),
  user: TgUser,
  user_chat_id: TgId,
  /** When the connection was established. */
  date: TgDate,
  rights: TgBusinessBotRights.optional(),
  /** Before Bot API 9.0: the only right, now rights.can_reply. */
  can_reply: z.boolean().optional(),
  is_enabled: z.boolean(),
});
export type TgBusinessConnection = z.infer<typeof TgBusinessConnection>;

/** Messages deleted from a connected business account's chat (no date: the time of arrival counts). */
export const TgBusinessMessagesDeleted = z.object({
  business_connection_id: z.string().min(1),
  chat: TgChat,
  message_ids: z.array(z.number().int().nonnegative()),
});
export type TgBusinessMessagesDeleted = z.infer<typeof TgBusinessMessagesDeleted>;

/** getWebhookInfo. `url` is empty when no webhook is set; the error message is Telegram's own text. */
export const TgWebhookInfo = z.object({
  url: z.string(),
  has_custom_certificate: z.boolean().optional(),
  pending_update_count: z.number().int().nonnegative(),
  ip_address: z.string().optional(),
  last_error_date: TgDate.optional(),
  last_error_message: z.string().optional(),
  last_synchronization_error_date: TgDate.optional(),
  max_connections: z.number().int().optional(),
  allowed_updates: z.array(z.string()).optional(),
});
export type TgWebhookInfo = z.infer<typeof TgWebhookInfo>;

/** getMe: the bot itself. can_connect_to_business is false until Business Mode is on in @BotFather. */
export const TgBotUser = z.object({
  id: TgId,
  is_bot: z.boolean(),
  first_name: z.string().optional(),
  username: z.string(),
  can_connect_to_business: z.boolean().optional(),
  can_join_groups: z.boolean().optional(),
});
export type TgBotUser = z.infer<typeof TgBotUser>;

/** getFile. `file_path` is valid for at least an hour and is only useful together with the bot token: never stored. */
export const TgFileInfo = z.object({
  file_id: z.string().min(1),
  file_unique_id: z.string().min(1),
  file_size: z.number().int().nonnegative().optional(),
  file_path: z.string().optional(),
});
export type TgFileInfo = z.infer<typeof TgFileInfo>;

const TgObject = z.record(z.string(), z.unknown());

/**
 * One webhook delivery: `update_id` plus exactly one update object. Shallow on purpose: the webhook checks only which
 * key is present before the one inbox insert; the worker reads the object with the schemas above. Bot-direct `message`
 * / `edited_message` / `my_chat_member` are listed for the reader but not subscribed in 0.9.0 (business updates only).
 */
export const TgUpdate = z.object({
  update_id: z.number().int().nonnegative(),
  business_connection: TgObject.optional(),
  business_message: TgObject.optional(),
  edited_business_message: TgObject.optional(),
  deleted_business_messages: TgObject.optional(),
  message: TgObject.optional(),
  edited_message: TgObject.optional(),
  my_chat_member: TgObject.optional(),
});
export type TgUpdate = z.infer<typeof TgUpdate>;

/** Unix seconds → ISO 8601 UTC; RangeError for a value TgDate does not accept. */
export function tgTime(date: number): string {
  if (!Number.isInteger(date) || date < 0 || date > TG_DATE_MAX) throw new RangeError("Telegram date out of range");
  return new Date(date * 1000).toISOString();
}
