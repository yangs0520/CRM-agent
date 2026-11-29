/**
 * WhatsApp Business Platform (Cloud API) webhook payloads, inbound side (whatsapp-design §5-§7).
 *
 * Lenient on purpose: Meta adds fields and message types without notice, so unknown fields are
 * dropped (never an error), `type` / `status` / `field` are open strings (an unknown type is kept
 * and handled as unsupported), and nearly every field is optional - contacts[] or messages[] may
 * be missing, and since 2026 `wa_id` / `from` may be absent when a user has a username. A reader
 * parses each array element on its own (WaMessage.safeParse …), so one odd element never loses the
 * rest of the batch.
 *
 * Business-scoped user ids (BSUID, "US.123…"): contacts[].user_id / parent_user_id,
 * messages[].from_user_id / from_parent_user_id, statuses[].recipient_user_id. They change when the
 * user changes phone number (system message user_changed_user_id, field user_id_update).
 *
 * Coexistence (WhatsApp Business app next to the Cloud API): field `smb_message_echoes` carries
 * what staff sent from the phone app (value.message_echoes[], `to` = the customer), field
 * `history` up to 180 days of past chats (value.history[].threads[].messages[]), field
 * `smb_app_state_sync` the Business app's contacts (value.state_sync[]: names staff gave to numbers,
 * added or removed), and field `account_update` notices about the account (value.event, e.g.
 * PARTNER_ADDED, PARTNER_REMOVED, ACCOUNT_DELETED).
 *
 * Everything here is personal data (numbers, names, texts): it stays in the CRM DB.
 */
import { z } from "zod";

/**
 * Epoch seconds as Meta sends them ("1760083200"); numbers are accepted too. At most 10 digits (year 2286):
 * a longer value is no time, and the message carrying it is skipped as malformed, not its whole delivery.
 */
export const WA_TIMESTAMP_MAX = 9_999_999_999;
export const WaTimestamp = z.union([z.string().regex(/^\d{1,10}$/), z.number().int().nonnegative().max(WA_TIMESTAMP_MAX)]);
export type WaTimestamp = z.infer<typeof WaTimestamp>;

export const WaMetadata = z.object({
  display_phone_number: z.string().optional(),
  phone_number_id: z.string().optional(),
});
export type WaMetadata = z.infer<typeof WaMetadata>;

export const WaContact = z.object({
  wa_id: z.string().optional(),
  user_id: z.string().optional(),
  parent_user_id: z.string().optional(),
  username: z.string().optional(),
  profile: z.object({ name: z.string().optional(), username: z.string().optional() }).optional(),
});
export type WaContact = z.infer<typeof WaContact>;

export const WaError = z.object({
  code: z.number().int(),
  title: z.string().optional(),
  message: z.string().optional(),
  /** `details` can echo phone numbers: never logged. */
  error_data: z.object({ details: z.string().optional() }).optional(),
});
export type WaError = z.infer<typeof WaError>;

export const WaContext = z.object({
  from: z.string().optional(),
  from_user_id: z.string().optional(),
  id: z.string().optional(),
  forwarded: z.boolean().optional(),
  frequently_forwarded: z.boolean().optional(),
});
export type WaContext = z.infer<typeof WaContext>;

/** image, video, audio, document, sticker: metadata only (the bytes are fetched on demand with the media id). */
export const WaMedia = z.object({
  id: z.string().optional(),
  mime_type: z.string().optional(),
  sha256: z.string().optional(),
  caption: z.string().optional(),
  filename: z.string().optional(),
  voice: z.boolean().optional(),
  animated: z.boolean().optional(),
});
export type WaMedia = z.infer<typeof WaMedia>;

export const WaInteractive = z.object({
  type: z.string(),
  button_reply: z.object({ id: z.string(), title: z.string().optional() }).optional(),
  list_reply: z.object({ id: z.string(), title: z.string().optional(), description: z.string().optional() }).optional(),
});
export type WaInteractive = z.infer<typeof WaInteractive>;

/** A tap on a template quick-reply button arrives as type "button". */
export const WaButton = z.object({ payload: z.string().optional(), text: z.string().optional() });
export type WaButton = z.infer<typeof WaButton>;

export const WaLocation = z.object({
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  name: z.string().optional(),
  address: z.string().optional(),
  url: z.string().optional(),
});
export type WaLocation = z.infer<typeof WaLocation>;

/** A contact card the customer shared - third-party data: never becomes a customer. */
export const WaSharedContact = z.object({
  name: z.object({ formatted_name: z.string().optional() }).optional(),
  phones: z.array(z.object({ phone: z.string().optional(), wa_id: z.string().optional() })).optional(),
});
export type WaSharedContact = z.infer<typeof WaSharedContact>;

export const WaReaction = z.object({ message_id: z.string().optional(), emoji: z.string().optional() });
export type WaReaction = z.infer<typeof WaReaction>;

/** System notices: user_changed_number (new wa_id), user_changed_user_id (new BSUID). */
export const WaSystem = z.object({
  body: z.string().optional(),
  type: z.string().optional(),
  wa_id: z.string().optional(),
  new_wa_id: z.string().optional(),
  customer: z.string().optional(),
  user_id: z.string().optional(),
  new_user_id: z.string().optional(),
  previous_user_id: z.string().optional(),
});
export type WaSystem = z.infer<typeof WaSystem>;

/** One message: inbound (`from`), an echo or a history item (`to` is the customer when the business sent it). */
export const WaMessage = z.object({
  id: z.string().min(1),
  from: z.string().optional(),
  from_user_id: z.string().optional(),
  from_parent_user_id: z.string().optional(),
  to: z.string().optional(),
  to_user_id: z.string().optional(),
  timestamp: WaTimestamp,
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  image: WaMedia.optional(),
  video: WaMedia.optional(),
  audio: WaMedia.optional(),
  document: WaMedia.optional(),
  sticker: WaMedia.optional(),
  interactive: WaInteractive.optional(),
  button: WaButton.optional(),
  location: WaLocation.optional(),
  contacts: z.array(WaSharedContact).optional(),
  reaction: WaReaction.optional(),
  system: WaSystem.optional(),
  context: WaContext.optional(),
  errors: z.array(WaError).optional(),
  /** history items: the delivery state the phone recorded (READ, DELIVERED, …). */
  history_context: z.object({ status: z.string().optional() }).optional(),
});
export type WaMessage = z.infer<typeof WaMessage>;

/** Billing since 2026-10-01: category "service" for in-window replies; the conversation object is optional (absent on v24+). */
export const WaPricing = z.object({
  billable: z.boolean().optional(),
  pricing_model: z.string().optional(),
  category: z.string().optional(),
  type: z.string().optional(),
});
export type WaPricing = z.infer<typeof WaPricing>;

/** Delivery state of a message the business sent: sent, delivered, read, failed (and future values). */
export const WaStatus = z.object({
  id: z.string().min(1),
  status: z.string(),
  timestamp: WaTimestamp,
  recipient_id: z.string().optional(),
  recipient_user_id: z.string().optional(),
  recipient_parent_user_id: z.string().optional(),
  biz_opaque_callback_data: z.string().max(512).optional(),
  errors: z.array(WaError).optional(),
  pricing: WaPricing.optional(),
  conversation: z.object({ id: z.string().optional(), origin: z.object({ type: z.string().optional() }).optional() }).optional(),
});
export type WaStatus = z.infer<typeof WaStatus>;

/** value of field "messages". */
export const WaMessagesValue = z.object({
  messaging_product: z.string().optional(),
  metadata: WaMetadata.optional(),
  contacts: z.array(WaContact).optional(),
  messages: z.array(WaMessage).optional(),
  statuses: z.array(WaStatus).optional(),
  errors: z.array(WaError).optional(),
});
export type WaMessagesValue = z.infer<typeof WaMessagesValue>;

/** value of field "smb_message_echoes" (coexistence): sent from the WhatsApp Business app. */
export const WaEchoesValue = z.object({
  messaging_product: z.string().optional(),
  metadata: WaMetadata.optional(),
  message_echoes: z.array(WaMessage).optional(),
});
export type WaEchoesValue = z.infer<typeof WaEchoesValue>;

/** One chat of a history chunk; `id` is the customer's wa_id. */
export const WaHistoryThread = z.object({
  id: z.string().optional(),
  user_id: z.string().optional(),
  messages: z.array(WaMessage).optional(),
});
export type WaHistoryThread = z.infer<typeof WaHistoryThread>;

/** value.history[] of field "history" (coexistence onboarding, up to 180 days); `errors` when the user declined sharing. */
export const WaHistoryChunk = z.object({
  metadata: z.object({ phase: z.number().optional(), chunk_order: z.number().optional(), progress: z.number().optional() }).optional(),
  threads: z.array(WaHistoryThread).optional(),
  errors: z.array(WaError).optional(),
});
export type WaHistoryChunk = z.infer<typeof WaHistoryChunk>;

export const WaHistoryValue = z.object({
  messaging_product: z.string().optional(),
  metadata: WaMetadata.optional(),
  history: z.array(WaHistoryChunk).optional(),
});
export type WaHistoryValue = z.infer<typeof WaHistoryValue>;

/** The contact of a state_sync item: the name staff saved in the WhatsApp Business app and the number. */
export const WaStateSyncContact = z.object({
  full_name: z.string().optional(),
  first_name: z.string().optional(),
  phone_number: z.string().optional(),
});
export type WaStateSyncContact = z.infer<typeof WaStateSyncContact>;

/**
 * One element of value.state_sync[] (field "smb_app_state_sync"): `type` "contact" with `action` "add"
 * (also a change) or "remove"; metadata.timestamp orders the changes of one number (deliveries can come
 * out of order). Other types and actions are kept as strings and ignored by the reader.
 */
export const WaStateSyncItem = z.object({
  type: z.string(),
  contact: WaStateSyncContact.optional(),
  action: z.string().optional(),
  metadata: z.object({ timestamp: WaTimestamp.optional() }).optional(),
});
export type WaStateSyncItem = z.infer<typeof WaStateSyncItem>;

export const WaStateSyncValue = z.object({
  messaging_product: z.string().optional(),
  metadata: WaMetadata.optional(),
  state_sync: z.array(WaStateSyncItem).optional(),
});
export type WaStateSyncValue = z.infer<typeof WaStateSyncValue>;

/**
 * value of field "account_update": the event name and, for partner events, the WABA in `waba_info`
 * (the entry id may then be a business portfolio id). Ban, restriction and violation details and the
 * business number are dropped: the CRM keeps the event name only.
 */
export const WaAccountUpdateValue = z.object({
  event: z.string().optional(),
  waba_info: z.object({ waba_id: z.string().optional() }).optional(),
});
export type WaAccountUpdateValue = z.infer<typeof WaAccountUpdateValue>;

/**
 * The envelope, checked shallowly by the webhook (shape; WABA id and phone-number id once the account
 * is connected) before the one inbox insert; `value` is read per field by the worker with the schemas
 * above, which skips entries of any other account.
 */
export const WaWebhook = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(z.object({ field: z.string(), value: z.record(z.string(), z.unknown()) })).optional(),
    }),
  ),
});
export type WaWebhook = z.infer<typeof WaWebhook>;

/** Epoch seconds → ISO 8601 UTC; RangeError for a value WaTimestamp does not accept. */
export function waTime(ts: WaTimestamp): string {
  const n = Number(ts);
  if (!Number.isInteger(n) || n < 0 || n > WA_TIMESTAMP_MAX) throw new RangeError("WhatsApp timestamp out of range");
  return new Date(n * 1000).toISOString();
}
