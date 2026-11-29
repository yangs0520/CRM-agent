/**
 * Settings of the company Telegram account's session (kit 0.10.0, PRD Q92 - MTProto), read once at start and checked;
 * a missing or bad one stops the command with the variable's NAME, never its value (ConfigError, exit 2). The api hash
 * and the session are `Secret`s (NAME or NAME_FILE): never printed, logged or stored outside tg-user.env.
 *
 *   TG_USER_API_ID               login, logout, whoami, tg-user   my.telegram.org api_id of the company account (digits)
 *   TG_USER_API_HASH(_FILE)      login, logout, whoami, tg-user   its api_hash (32 hex)
 *   TG_USER_PHONE                login                            the company account's number, E.164 with "+"
 *   TG_USER_SESSION(_FILE)       logout, whoami, tg-user          the session string `crm tg-user-login` handed over
 *                                                                (a GramJS StringSession: the whole account - every chat,
 *                                                                contact and group - for whoever holds it)
 *   TG_SEND_ENABLED              tg-user                          true: approved Telegram dispatches are sent (telegram/
 *                                                                config.ts tgSendEnabledFromEnv)
 *   TG_CONTACTS_INTERVAL_HOURS   tg-user                          6 (1-72): how often the contact list is read
 *   TG_SEND_MIN_GAP_SECONDS      tg-user                          3 (1-600): at least this long between two sends
 *   TG_SEND_DAILY_MAX            tg-user                          100 (1-1000): sends per KST day; the rest wait
 *   TG_SEND_MAX_AGE_HOURS        tg-user                          72 (1-720): an approval older than this is not sent
 *                                                                (the dispatch fails: approve it again)
 */
import { ConfigError, intFromEnv, Secret, secretFromEnv } from "../../whatsapp/config.js";
import { tgSendEnabledFromEnv } from "../config.js";

type Env = Readonly<Record<string, string | undefined>>;

export const DEFAULT_TG_CONTACTS_INTERVAL_HOURS = 6;
export const DEFAULT_TG_SEND_MIN_GAP_SECONDS = 3;
export const DEFAULT_TG_SEND_DAILY_MAX = 100;
export const DEFAULT_TG_SEND_MAX_AGE_HOURS = 72;
/** api_id of my.telegram.org: a positive 32-bit integer. */
const API_ID_RE = /^[1-9][0-9]{2,9}$/u;
const API_HASH_RE = /^[0-9a-fA-F]{32}$/u;
/** E.164 with "+": 8-15 digits, no leading zero. */
const PHONE_RE = /^\+[1-9][0-9]{7,14}$/u;
/**
 * A StringSession as GramJS writes it: version "1", then base64 of the data centre, its address and port and the
 * 256-byte auth key (about 360 characters). The base64url letters are let through so the shape check never decides
 * on its own whether a value works - GramJS reads it.
 */
export const TG_SESSION_RE = /^1[A-Za-z0-9+/_-]{200,1000}={0,2}$/u;

export interface TgUserCredentials {
  apiId: number;
  apiHash: Secret;
}

/** TG_USER_API_ID and TG_USER_API_HASH(_FILE). */
export function tgUserCredentialsFromEnv(env: Env): TgUserCredentials {
  const id = (env.TG_USER_API_ID ?? "").trim();
  if (!id) throw new ConfigError("TG_USER_API_ID is not set (my.telegram.org › API development tools of the company account)");
  if (!API_ID_RE.test(id) || Number(id) > 2_147_483_647) throw new ConfigError("TG_USER_API_ID must be the numeric api_id from my.telegram.org");
  const hash = secretFromEnv(env, "TG_USER_API_HASH", { required: true })!;
  if (!API_HASH_RE.test(hash.reveal())) throw new ConfigError("TG_USER_API_HASH must be the 32-character api_hash from my.telegram.org");
  return { apiId: Number(id), apiHash: hash };
}

/** TG_USER_PHONE: "+" and 8-15 digits (spaces and hyphens are dropped first). */
export function tgUserPhoneFromEnv(env: Env): string {
  const raw = (env.TG_USER_PHONE ?? "").replace(/[\s-]/gu, "");
  if (!raw) throw new ConfigError("TG_USER_PHONE is not set (the company account's number, E.164 with +)");
  if (!PHONE_RE.test(raw)) throw new ConfigError("TG_USER_PHONE must be E.164 with + (e.g. +82 10 …)");
  return raw;
}

/** TG_USER_SESSION(_FILE), shape-checked (surrounding blanks dropped). */
export function tgUserSessionFromEnv(env: Env): Secret {
  const session = secretFromEnv(env, "TG_USER_SESSION", { required: true })!.reveal().trim();
  if (!TG_SESSION_RE.test(session)) throw new ConfigError("TG_USER_SESSION is not a session string (sudo g9crm cred set tg-user makes one)");
  return new Secret(session);
}

export interface TgUserServiceConfig {
  sendEnabled: boolean;
  contactsIntervalHours: number;
  minGapSeconds: number;
  dailyMax: number;
  /** Hours after its approval a queued dispatch may still be sent. */
  maxAgeHours: number;
}

/** The service's switches and limits (the credentials are read apart). */
export function tgUserServiceConfigFromEnv(env: Env): TgUserServiceConfig {
  return {
    sendEnabled: tgSendEnabledFromEnv(env),
    contactsIntervalHours: intFromEnv(env, "TG_CONTACTS_INTERVAL_HOURS", DEFAULT_TG_CONTACTS_INTERVAL_HOURS, 1, 72),
    minGapSeconds: intFromEnv(env, "TG_SEND_MIN_GAP_SECONDS", DEFAULT_TG_SEND_MIN_GAP_SECONDS, 1, 600),
    dailyMax: intFromEnv(env, "TG_SEND_DAILY_MAX", DEFAULT_TG_SEND_DAILY_MAX, 1, 1000),
    maxAgeHours: intFromEnv(env, "TG_SEND_MAX_AGE_HOURS", DEFAULT_TG_SEND_MAX_AGE_HOURS, 1, 720),
  };
}
