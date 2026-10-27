/**
 * Telegram settings from environment variables (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md §3, §6). Read once at start
 * and validated; a missing or bad one stops the process with the variable's NAME, never its value (ConfigError, exit 2).
 * Secrets come from NAME or from the file named by NAME_FILE, are wrapped in `Secret` and are never written to the
 * database, error rows or logs.
 *
 *   TG_WEBHOOK_SECRET(_FILE)     webhook,        the X-Telegram-Bot-Api-Secret-Token value we chose: 32-256 characters
 *                                tg-setwebhook   of A-Z a-z 0-9 _ - (`sudo g9crm cred set telegram` generates 64 hex)
 *   TG_WEBHOOK_PORT              webhook         8793 (127.0.0.1 only; caddy forwards /webhooks/telegram to it)
 *   TG_WEBHOOK_MAX_BYTES         webhook         1 MiB (updates are small; caddy refuses more anyway)
 *   CRM_TG_INGEST_DATABASE_URL   webhook         role crm_tg_ingest: INSERT on crm_tg_inbox only (else CRM_DATABASE_URL)
 *   TG_BOT_TOKEN(_FILE)          worker, crm tg-setwebhook / tg-unsetwebhook / tg-status --remote - NEVER the webhook:
 *                                the token is every right of the bot, and the webhook never needs it
 *   TG_API_BASE                  worker, CLI     https://api.telegram.org (tests: http on 127.0.0.1)
 *   TG_SEND_ENABLED              tg-user,        true|1: the tg-user service sends approved Telegram dispatches from the
 *                                cloud-sync,     company account (MTProto, kit 0.10.0) and the screens may draft and
 *                                admin           approve them; false|0|empty: nothing is sent. The worker, the webhook and
 *                                                the token commands accept either value; anything else is a ConfigError
 *   CRM_SEND_DELAY_SECONDS       cloud-sync,     30 (0-600, kit 0.12.11 - Q178): an approved Telegram dispatch waits this long
 *                                admin           before the tg-user sender may take it (next_send_at = the approval + n s), so a
 *                                                [보내기 취소] (DISPATCH_CANCEL) can stop it; 0 = sent at once, as before
 *   TG_INBOX_RETENTION_DAYS      worker          30: webhook bodies are deleted this long after they arrived
 *   TG_HELD_DAYS                 worker          7: bodies held for a business account not allowed yet are deleted after this
 *   TG_MEDIA                     worker          on: attachments ≤ 20 MB are copied to the CRM bucket; off: never downloaded
 *   CRM_TG_STATUS_FILE           worker          the status JSON `sudo g9crm status` reads (unset = not written); kit 0.12.11:
 *                                tg-status,      also read by `crm tg-status` and the bucket bridge (unset there: the
 *                                cloud-sync      worker unit's /run/g9-crm-tg-worker/status.json - status.ts)
 *   CRM_BUCKET                   worker          where attachments go (unset = they are not downloaded)
 *   CRM_PUBLIC_URL               tg-setwebhook   the webhook is CRM_PUBLIC_URL/webhooks/telegram (https; port 443, 80, 88 or 8443)
 */
import { BUCKET_RE } from "../cloud/gcs.js";
import { ConfigError, intFromEnv, secretFromEnv, type Secret } from "../whatsapp/config.js";
import { publicOrigin } from "../whatsapp/connect.js";

export const TG_WEBHOOK_PATH = "/webhooks/telegram";
export const DEFAULT_TG_WEBHOOK_PORT = 8793;
export const DEFAULT_TG_WEBHOOK_MAX_BYTES = 1048576;
export const DEFAULT_TG_INBOX_RETENTION_DAYS = 30;
export const DEFAULT_TG_HELD_DAYS = 7;
export const DEFAULT_TG_API_BASE = "https://api.telegram.org";
/** A bot token as @BotFather hands it out: the bot id, a colon, the secret part. */
export const TG_BOT_TOKEN_RE = /^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$/u;
/** The webhook secret: Telegram's secret_token alphabet (1-256 characters), at least 32 of them here. */
export const TG_SECRET_RE = /^[A-Za-z0-9_-]{32,256}$/u;
/** The only ports Telegram delivers webhooks to. */
export const TG_WEBHOOK_PORTS: readonly number[] = [443, 80, 88, 8443];

type Env = Readonly<Record<string, string | undefined>>;

/**
 * TG_SEND_ENABLED (kit 0.10.0): true or 1 = the tg-user service sends Telegram dispatches staff approved (and the
 * screen may draft them); false, 0 or empty = off. Case and surrounding blanks do not matter; anything else is a
 * ConfigError, so a typo never decides whether messages go out.
 */
export function tgSendEnabledFromEnv(env: Env): boolean {
  const send = (env.TG_SEND_ENABLED ?? "").trim().toLowerCase();
  if (send === "true" || send === "1") return true;
  if (send === "false" || send === "0" || send === "") return false;
  throw new ConfigError("TG_SEND_ENABLED must be true or false (1 or 0)");
}

/** CRM_SEND_DELAY_SECONDS (kit 0.12.11): the cancel window of every Telegram approval - `sudo g9crm tg send delay <초>`. */
export const SEND_DELAY_ENV = "CRM_SEND_DELAY_SECONDS";
export const DEFAULT_SEND_DELAY_SECONDS = 30;
export const MAX_SEND_DELAY_SECONDS = 600;

/** CRM_SEND_DELAY_SECONDS: unset or empty = 30, else a whole number of seconds 0-600 (anything else is a ConfigError). */
export function sendDelayFromEnv(env: Env): number {
  const raw = (env[SEND_DELAY_ENV] ?? "").trim();
  return intFromEnv({ [SEND_DELAY_ENV]: raw }, SEND_DELAY_ENV, DEFAULT_SEND_DELAY_SECONDS, 0, MAX_SEND_DELAY_SECONDS);
}

/** TG_WEBHOOK_SECRET(_FILE), checked against Telegram's alphabet. */
export function tgWebhookSecretFromEnv(env: Env): Secret {
  const secret = secretFromEnv(env, "TG_WEBHOOK_SECRET", { required: true })!;
  if (!TG_SECRET_RE.test(secret.reveal())) {
    throw new ConfigError("TG_WEBHOOK_SECRET must be 32-256 characters of A-Z a-z 0-9 _ - (sudo g9crm cred set telegram generates one)");
  }
  return secret;
}

/** TG_BOT_TOKEN(_FILE): required, in @BotFather's shape. */
export function tgTokenFromEnv(env: Env): Secret {
  const token = secretFromEnv(env, "TG_BOT_TOKEN", { required: true })!;
  if (!TG_BOT_TOKEN_RE.test(token.reveal())) throw new ConfigError("TG_BOT_TOKEN is not a bot token (<digits>:<letters> from @BotFather)");
  return token;
}

/**
 * A Bot API base as the client uses it (origin and path, no trailing slash), or null when it is refused: https only,
 * plain http only on a loopback host (test mocks), no credentials, query or fragment (bot-api.ts checks it the same way).
 */
export function normalizeTgApiBase(base: string): string | null {
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    return null;
  }
  const loopback = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return u.origin + u.pathname.replace(/\/+$/u, "");
}

/** TG_API_BASE, default https://api.telegram.org. */
export function tgApiBaseFromEnv(env: Env): string {
  const raw = env.TG_API_BASE?.trim() || DEFAULT_TG_API_BASE;
  const base = normalizeTgApiBase(raw);
  if (base === null) throw new ConfigError("TG_API_BASE must be an https URL without credentials or query (http only on 127.0.0.1 for tests)");
  return base;
}

export interface TgWebhookConfig {
  secret: Secret;
  port: number;
  maxBytes: number;
}

/** The webhook's settings. It never reads the bot token: the receiver works without it. */
export function tgWebhookConfigFromEnv(env: Env): TgWebhookConfig {
  return {
    secret: tgWebhookSecretFromEnv(env),
    port: intFromEnv(env, "TG_WEBHOOK_PORT", DEFAULT_TG_WEBHOOK_PORT, 0, 65535),
    maxBytes: intFromEnv(env, "TG_WEBHOOK_MAX_BYTES", DEFAULT_TG_WEBHOOK_MAX_BYTES, 1024, 16 * 1024 * 1024),
  };
}

export interface TgWorkerConfig {
  token: Secret;
  apiBase: string;
  retentionDays: number;
  heldDays: number;
  /** Download attachments (≤ 20 MB) into the bucket; false = the media rows become skipped. */
  media: boolean;
  /** CRM_TG_STATUS_FILE; null = no status file. */
  statusFile: string | null;
  /** CRM_BUCKET; null = attachments are not downloaded. */
  bucket: string | null;
}

/** The worker's settings; TG_SEND_ENABLED is checked first (either value - the worker sends nothing). */
export function tgWorkerConfigFromEnv(env: Env): TgWorkerConfig {
  tgSendEnabledFromEnv(env);
  const media = (env.TG_MEDIA ?? "").trim().toLowerCase();
  if (media !== "" && media !== "on" && media !== "off") throw new ConfigError("TG_MEDIA must be on or off");
  const bucket = (env.CRM_BUCKET ?? "").trim() || null;
  if (bucket !== null && !BUCKET_RE.test(bucket)) throw new ConfigError("CRM_BUCKET is not a bucket name");
  return {
    token: tgTokenFromEnv(env),
    apiBase: tgApiBaseFromEnv(env),
    retentionDays: intFromEnv(env, "TG_INBOX_RETENTION_DAYS", DEFAULT_TG_INBOX_RETENTION_DAYS, 1, 3650),
    heldDays: intFromEnv(env, "TG_HELD_DAYS", DEFAULT_TG_HELD_DAYS, 1, 365),
    media: media !== "off",
    statusFile: (env.CRM_TG_STATUS_FILE ?? "").trim() || null,
    bucket,
  };
}

export interface TgCliConfig {
  token: Secret;
  apiBase: string;
}

/** The token and API base of the crm tg-* commands that call the Bot API; TG_SEND_ENABLED is checked first (either value). */
export function tgCliConfigFromEnv(env: Env): TgCliConfig {
  tgSendEnabledFromEnv(env);
  return { token: tgTokenFromEnv(env), apiBase: tgApiBaseFromEnv(env) };
}

/**
 * The webhook URL for setWebhook: CRM_PUBLIC_URL (an https origin, as `wa connect` requires it) + /webhooks/telegram.
 * Telegram delivers only to ports 443, 80, 88 and 8443, so any other port is refused here rather than by Telegram.
 */
export function tgWebhookUrlFromEnv(env: Env): string {
  const origin = publicOrigin(env.CRM_PUBLIC_URL);
  const port = new URL(origin).port;
  if (port && !TG_WEBHOOK_PORTS.includes(Number(port))) {
    throw new ConfigError(`CRM_PUBLIC_URL 의 포트 ${port} 로는 Telegram 이 웹훅을 보내지 않습니다(443 · 80 · 88 · 8443 만) — 공개 주소를 바꾸세요`);
  }
  return origin + TG_WEBHOOK_PATH;
}
