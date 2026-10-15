/**
 * Synthetic Telegram webhook fixtures (kit 0.9.0), built at test time like helpers/wa.ts: invented names, made-up user
 * ids (7000000xxx), a made-up business connection, a webhook secret and a bot token that end in "-not-real". The bot
 * token has no "AA" after the colon, so it can never pass for a real one.
 *
 * Business mode: the company account (OWNER) connected the bot; a customer's private chat with that account has
 * chat.id = the customer's user id; `from` is the customer for their messages and the owner (or the bot) for staff
 * replies.
 */
import type { Server } from "node:http";
import { Secret } from "../../src/whatsapp/config.js";
import type { TgWebhookConfig } from "../../src/telegram/config.js";
import { call, type Reply } from "./wa.js";

export const TG_SECRET = "tg-webhook-secret-0001-000000000000-not-real";
export const TG_TOKEN = "123456:TEST-not-real-0000000000000000000000000";
export const BOT_ID = 123456;
export const BOT_USERNAME = "g9_test_crm_bot";
export const CONNECTION_ID = "test-connection-0001-not-real";
export const OTHER_CONNECTION_ID = "test-connection-0002-not-real";

export interface TgPerson {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_bot?: boolean;
}

/** The company Telegram account (the business account that connected the bot). */
export const OWNER: TgPerson = { id: 7000000001, first_name: "G9", last_name: "Motors Test", username: "g9_motors_test", language_code: "ko" };
/** Someone else's business account that connected the same (public) bot. */
export const STRANGER: TgPerson = { id: 7000000002, first_name: "Other", last_name: "Shop Test", username: "other_shop_test" };
/** Customers. */
export const BUYER: TgPerson = { id: 7000000101, first_name: "Test", last_name: "Buyer", username: "test_buyer_77", language_code: "ru" };
export const BUYER2: TgPerson = { id: 7000000102, first_name: "Тест", last_name: "Покупатель", language_code: "ru" };
/** The bot itself (sender_business_bot of messages it sends for the account). */
export const BOT: TgPerson = { id: BOT_ID, first_name: "G9 CRM Test", username: BOT_USERNAME, is_bot: true };

/** The test webhook config (port 0, the 1 MiB default cap). */
export function tgWebhookConfig(over: Partial<TgWebhookConfig> = {}): TgWebhookConfig {
  return { secret: new Secret(TG_SECRET), port: 0, maxBytes: 1_048_576, ...over };
}

/** Unix seconds of an ISO time, as Telegram sends `date` (a number). */
export const unix = (iso: string): number => Math.floor(Date.parse(iso) / 1000);

export const tgUser = (p: TgPerson): Record<string, unknown> => ({
  id: p.id,
  is_bot: p.is_bot ?? false,
  first_name: p.first_name,
  ...(p.last_name ? { last_name: p.last_name } : {}),
  ...(p.username ? { username: p.username } : {}),
  ...(p.language_code ? { language_code: p.language_code } : {}),
});

/** A private chat with this person (in Business mode: the customer's chat with the company account). */
export const privateChat = (p: TgPerson): Record<string, unknown> => ({
  id: p.id,
  type: "private",
  first_name: p.first_name,
  ...(p.last_name ? { last_name: p.last_name } : {}),
  ...(p.username ? { username: p.username } : {}),
});

export interface TgMessageOpts {
  message_id: number;
  at: string;
  /** The chat's customer (default BUYER). */
  customer?: TgPerson;
  /** The sender (default the customer; OWNER for a staff reply, BOT for the bot). */
  from?: TgPerson;
  text?: string;
  caption?: string;
  /** business_connection_id (default CONNECTION_ID); null = a bot-direct message. */
  connection?: string | null;
  /** edit_date of an edited message. */
  edited_at?: string;
  /** Any other Message fields (photo, document, location, contact, entities, reply_to_message, media_group_id, …). */
  extra?: Record<string, unknown>;
}

export function tgMessage(o: TgMessageOpts): Record<string, unknown> {
  const customer = o.customer ?? BUYER;
  const connection = o.connection === undefined ? CONNECTION_ID : o.connection;
  return {
    message_id: o.message_id,
    ...(connection ? { business_connection_id: connection } : {}),
    from: tgUser(o.from ?? customer),
    chat: privateChat(customer),
    date: unix(o.at),
    ...(o.edited_at ? { edit_date: unix(o.edited_at) } : {}),
    ...(o.text !== undefined ? { text: o.text } : {}),
    ...(o.caption !== undefined ? { caption: o.caption } : {}),
    ...(o.extra ?? {}),
  };
}

export const businessMessage = (updateId: number, o: TgMessageOpts) => ({ update_id: updateId, business_message: tgMessage(o) });
export const editedBusinessMessage = (updateId: number, o: TgMessageOpts) => ({ update_id: updateId, edited_business_message: tgMessage({ edited_at: o.at, ...o }) });
/** A bot-direct message (not subscribed in 0.9.0: the webhook ignores it). */
export const botMessage = (updateId: number, o: TgMessageOpts) => ({ update_id: updateId, message: tgMessage({ ...o, connection: null }) });

export function deletedBusinessMessages(updateId: number, ids: number[], o: { customer?: TgPerson; connection?: string } = {}) {
  return {
    update_id: updateId,
    deleted_business_messages: { business_connection_id: o.connection ?? CONNECTION_ID, chat: privateChat(o.customer ?? BUYER), message_ids: ids },
  };
}

export interface TgConnectionOpts {
  id?: string;
  owner?: TgPerson;
  enabled?: boolean;
  /** BusinessBotRights; default none granted (receive only). */
  rights?: Record<string, boolean>;
  at?: string;
}

/** The business_connection object (also the getBusinessConnection result). */
export function businessConnectionObject(o: TgConnectionOpts = {}): Record<string, unknown> {
  const owner = o.owner ?? OWNER;
  return {
    id: o.id ?? CONNECTION_ID,
    user: tgUser(owner),
    user_chat_id: owner.id,
    date: unix(o.at ?? "2026-10-15T00:00:00Z"),
    rights: o.rights ?? {},
    is_enabled: o.enabled ?? true,
  };
}

export const businessConnection = (updateId: number, o: TgConnectionOpts = {}) => ({ update_id: updateId, business_connection: businessConnectionObject(o) });

/** A file object (document, video, voice, …) with made-up ids. */
export const tgFile = (name: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  file_id: `test-file-id-${name}-not-real`,
  file_unique_id: `test-uniq-${name}`,
  file_size: 12_345,
  ...over,
});

/** The sizes of one photo, smallest first (Telegram's order). */
export const tgPhoto = (name: string, largest = 120_000): Array<Record<string, unknown>> => [
  { file_id: `test-file-id-${name}-s-not-real`, file_unique_id: `test-uniq-${name}-s`, width: 90, height: 68, file_size: 1_500 },
  { file_id: `test-file-id-${name}-m-not-real`, file_unique_id: `test-uniq-${name}-m`, width: 320, height: 240, file_size: 18_000 },
  { file_id: `test-file-id-${name}-not-real`, file_unique_id: `test-uniq-${name}`, width: 1280, height: 960, file_size: largest },
];

/** The bytes as Telegram posts them (compact JSON, UTF-8). */
export const tgJson = (v: unknown): Buffer => Buffer.from(JSON.stringify(v), "utf8");

/** POST an update to /webhooks/telegram with the secret header (default TG_SECRET; null = no header). */
export function postTg(server: Server, update: unknown, opts: { secret?: string | null; headers?: Record<string, string>; body?: Buffer } = {}): Promise<Reply> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers ?? {}) };
  const secret = opts.secret === undefined ? TG_SECRET : opts.secret;
  if (secret !== null) headers["X-Telegram-Bot-Api-Secret-Token"] = secret;
  return call(server, "POST", "/webhooks/telegram", { body: opts.body ?? tgJson(update), headers });
}
