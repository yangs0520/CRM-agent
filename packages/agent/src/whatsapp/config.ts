/**
 * WhatsApp settings from environment variables (whatsapp-design §9). Read once at start and
 * validated; a missing or bad one stops the process with the variable's NAME, never its value.
 * Secrets come from NAME or from the file named by NAME_FILE (Secret Manager mounts), are
 * wrapped in `Secret` and are never written to the database, the outbox, error rows or logs.
 *
 *   WA_APP_SECRET(_FILE)            webhook   HMAC key of X-Hub-Signature-256
 *   WA_APP_SECRET_PREVIOUS(_FILE)   webhook   optional, during app-secret rotation (remove after 7 days)
 *   WA_WEBHOOK_VERIFY_TOKEN(_FILE)  webhook   the GET handshake token we chose
 *   WA_WABA_ID, WA_PHONE_NUMBER_ID  webhook   entry[].id / metadata.phone_number_id must match
 *   WA_WEBHOOK_PORT                 webhook   8790 (127.0.0.1 only; the TLS proxy forwards to it)
 *   WA_WEBHOOK_MAX_BYTES            webhook   3.5 MiB (Meta: payloads up to 3 MB)
 *   CRM_WA_INGEST_DATABASE_URL      webhook   optional role with INSERT on crm_wa_inbox only (else CRM_DATABASE_URL)
 *   WA_INBOX_RETENTION_DAYS         worker    30
 *   WA_SEND_ENABLED                 worker    false - this version has no sender; true is refused
 */
import { readFileSync } from "node:fs";
import { inspect } from "node:util";

/** A secret value that prints as "[secret]" through toString, JSON and util.inspect. */
export class Secret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  /** The value, for the one place that needs it (an HMAC key, a comparison). */
  reveal(): string {
    return this.#value;
  }
  toString(): string {
    return "[secret]";
  }
  toJSON(): string {
    return "[secret]";
  }
  [inspect.custom](): string {
    return "[secret]";
  }
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export const DEFAULT_WEBHOOK_PORT = 8790;
export const DEFAULT_WEBHOOK_MAX_BYTES = Math.round(3.5 * 1024 * 1024);
export const DEFAULT_INBOX_RETENTION_DAYS = 30;
export const WEBHOOK_PATH = "/webhooks/whatsapp";

type Env = Readonly<Record<string, string | undefined>>;

/** NAME or the contents of NAME_FILE (one trailing newline dropped); both set is an error. */
export function secretFromEnv(env: Env, name: string, opts: { required: boolean; minLength?: number }): Secret | null {
  const direct = env[name];
  const file = env[`${name}_FILE`];
  if (direct && file) throw new ConfigError(`set ${name} or ${name}_FILE, not both`);
  let value: string | undefined = direct;
  if (file) {
    try {
      value = readFileSync(file, "utf8").replace(/\r?\n$/u, "");
    } catch {
      throw new ConfigError(`${name}_FILE cannot be read`);
    }
  }
  if (!value) {
    if (opts.required) throw new ConfigError(`${name} is not set (or ${name}_FILE)`);
    return null;
  }
  if (opts.minLength && value.length < opts.minLength) throw new ConfigError(`${name} is shorter than ${opts.minLength} characters`);
  return new Secret(value);
}

export function intFromEnv(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError(`${name} must be an integer between ${min} and ${max}`);
  return n;
}

function idFromEnv(env: Env, name: string): string {
  const v = env[name]?.trim();
  if (!v) throw new ConfigError(`${name} is not set`);
  if (!/^\d{5,25}$/u.test(v)) throw new ConfigError(`${name} must be the numeric id from WhatsApp Manager`);
  return v;
}

export interface WebhookConfig {
  /** Current app secret first, then the previous one during rotation. */
  appSecrets: Secret[];
  verifyToken: Secret;
  wabaId: string;
  phoneNumberId: string;
  port: number;
  maxBytes: number;
}

export function webhookConfigFromEnv(env: Env): WebhookConfig {
  const current = secretFromEnv(env, "WA_APP_SECRET", { required: true, minLength: 16 })!;
  const previous = secretFromEnv(env, "WA_APP_SECRET_PREVIOUS", { required: false, minLength: 16 });
  return {
    appSecrets: previous ? [current, previous] : [current],
    verifyToken: secretFromEnv(env, "WA_WEBHOOK_VERIFY_TOKEN", { required: true, minLength: 16 })!,
    wabaId: idFromEnv(env, "WA_WABA_ID"),
    phoneNumberId: idFromEnv(env, "WA_PHONE_NUMBER_ID"),
    port: intFromEnv(env, "WA_WEBHOOK_PORT", DEFAULT_WEBHOOK_PORT, 0, 65535),
    maxBytes: intFromEnv(env, "WA_WEBHOOK_MAX_BYTES", DEFAULT_WEBHOOK_MAX_BYTES, 1024, 16 * 1024 * 1024),
  };
}

export interface WorkerConfig {
  retentionDays: number;
}

/** WA_SEND_ENABLED must stay false: this version has no WhatsApp sender (the worker and the web hand-off check it). */
export function assertSendDisabled(env: Env): void {
  const send = (env.WA_SEND_ENABLED ?? "false").trim().toLowerCase();
  if (send !== "false" && send !== "0" && send !== "") {
    throw new ConfigError("WA_SEND_ENABLED must stay false: this version receives only (no sender is built)");
  }
}

export function workerConfigFromEnv(env: Env): WorkerConfig {
  assertSendDisabled(env);
  return { retentionDays: intFromEnv(env, "WA_INBOX_RETENTION_DAYS", DEFAULT_INBOX_RETENTION_DAYS, 1, 3650) };
}
