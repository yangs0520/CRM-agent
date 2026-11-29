/**
 * KakaoTalk webhook settings from environment variables (docs/KAKAO_REVIEW.md §2). Read once at start and validated; a
 * missing or bad one stops the process with the variable's NAME, never its value (ConfigError, exit 2). The secret
 * comes from NAME or from the file named by NAME_FILE, is wrapped in `Secret` and is never written to the database,
 * error rows or logs.
 *
 *   KAKAO_WEBHOOK_SECRET(_FILE)   webhook   the value we chose and gave the sender (the 상담톡 dealer's webhook
 *                                           setting): 32-256 characters of A-Z a-z 0-9 _ -. It comes back either in
 *                                           the X-Kakao-Webhook-Secret header or as ?token=<secret> on the URL
 *   KAKAO_WEBHOOK_PORT            webhook   8795 (127.0.0.1 only; caddy forwards /webhooks/kakao to it)
 *   KAKAO_WEBHOOK_MAX_BYTES       webhook   1 MiB (message events are small; caddy refuses more anyway)
 *   CRM_KAKAO_INGEST_DATABASE_URL webhook   role crm_kakao_ingest: INSERT on crm_kakao_inbox only (else CRM_DATABASE_URL)
 *
 * No Kakao REST API key and no dealer API key is read here: the receiver works without them, and nothing is sent.
 */
import { intFromEnv, secretFromEnv, ConfigError, type Secret } from "../whatsapp/config.js";

export const KAKAO_WEBHOOK_PATH = "/webhooks/kakao";
export const DEFAULT_KAKAO_WEBHOOK_PORT = 8795;
export const DEFAULT_KAKAO_WEBHOOK_MAX_BYTES = 1048576;
/** The webhook secret: URL- and header-safe, at least 32 characters. */
export const KAKAO_SECRET_RE = /^[A-Za-z0-9_-]{32,256}$/u;

type Env = Readonly<Record<string, string | undefined>>;

/** KAKAO_WEBHOOK_SECRET(_FILE), checked against the alphabet. */
export function kakaoWebhookSecretFromEnv(env: Env): Secret {
  const secret = secretFromEnv(env, "KAKAO_WEBHOOK_SECRET", { required: true })!;
  if (!KAKAO_SECRET_RE.test(secret.reveal())) {
    throw new ConfigError("KAKAO_WEBHOOK_SECRET must be 32-256 characters of A-Z a-z 0-9 _ -");
  }
  return secret;
}

export interface KakaoWebhookConfig {
  secret: Secret;
  port: number;
  maxBytes: number;
}

/** The webhook's settings. It reads no API key: the receiver works without one. */
export function kakaoWebhookConfigFromEnv(env: Env): KakaoWebhookConfig {
  return {
    secret: kakaoWebhookSecretFromEnv(env),
    port: intFromEnv(env, "KAKAO_WEBHOOK_PORT", DEFAULT_KAKAO_WEBHOOK_PORT, 0, 65535),
    maxBytes: intFromEnv(env, "KAKAO_WEBHOOK_MAX_BYTES", DEFAULT_KAKAO_WEBHOOK_MAX_BYTES, 1024, 16 * 1024 * 1024),
  };
}
