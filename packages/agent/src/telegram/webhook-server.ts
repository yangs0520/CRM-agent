/**
 * Public Telegram webhook (`crm tg-webhook`, kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md §3, §6): its own process
 * (systemd g9-crm-tg-webhook, DynamicUser), bound to 127.0.0.1 only behind the proxy (W2′: Cloud Run relay → VM caddy
 * :8791; W1: caddy with the domain's TLS), with no other route. It holds the webhook secret only - never the bot token -
 * and with the crm_tg_ingest role it can only insert into crm_tg_inbox.
 *
 * Telegram signs no body: the secret_token given to setWebhook comes back in X-Telegram-Bot-Api-Secret-Token on every
 * delivery, so that header is checked right after the path and the method, before anything is read (a stranger's POST
 * costs no body read and no parse, and a bare POST gets 401, not 415).
 *
 *   POST /webhooks/telegram   in this order:
 *     1. the path is exactly /webhooks/telegram                                 else 404
 *     2. the method is POST                                                     else 405 (Allow: POST)
 *     3. exactly one X-Telegram-Bot-Api-Secret-Token, 32-256 of A-Z a-z 0-9 _ -, equal to TG_WEBHOOK_SECRET (SHA-256
 *        digests compared with timingSafeEqual: no early exit, no length leak)                          else 401
 *     4. content-type application/json                                          else 415
 *     5. content-length (when present) digits and ≤ max                         else 400 / 413
 *     6. raw bytes read with a running cap (the header is not trusted)          else 413
 *     7. JSON                                                                   else 400
 *     8. a plain object whose update_id is a safe integer ≥ 0, with exactly one other key: one of the business updates
 *        subscribed with setWebhook (bot-api.ts TG_ALLOWED_UPDATES), holding an object
 *                                                                               else 200 "ignored" (never stored)
 *     9. one insert into crm_tg_inbox keyed by update_id (a redelivery is a no-op) → 200 "ok"; database error → 503,
 *        and Telegram delivers it again (it keeps undelivered updates for 24 hours)
 * Every reply is text/plain: Telegram runs a Bot API method named in a JSON reply to a webhook, and this receiver must
 * never make the bot send anything. Parsing, the business-account allowlist, customers and classification happen
 * later in `crm tg-worker`.
 *
 * Logs: method, status, byte length, the update kind, the inbox id or duplicate / ignored=<update kind or shape> /
 * db_error=<class>, and latency - never the body, the secret header, user or chat ids, usernames, names or texts.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { isLoopback } from "../admin/http.js";
import type { Secret } from "../whatsapp/config.js";
import { readBody, reply, type WebhookServerOptions } from "../whatsapp/webhook-server.js";
import { TG_ALLOWED_UPDATES } from "./bot-api.js";
import { TG_SECRET_RE, TG_WEBHOOK_PATH, type TgWebhookConfig } from "./config.js";

/** Node lower-cases header names. */
export const TG_SECRET_HEADER = "x-telegram-bot-api-secret-token";

/** What the webhook stores into: TelegramRepository (storage/telegram.ts) with the crm_tg_ingest role. */
export interface TgInboxWriter {
  insertTgInbox(updateId: number, raw: Buffer): Promise<{ id: string | null; inserted: boolean }>;
}

export type TgWebhookServerOptions = WebhookServerOptions;

/** Every Update field of Bot API 9.x: an ignored delivery logs its kind by these names, any other key as "other". */
const KNOWN_UPDATES: ReadonlySet<string> = new Set([
  "message", "edited_message", "channel_post", "edited_channel_post", "business_connection", "business_message", "edited_business_message",
  "deleted_business_messages", "message_reaction", "message_reaction_count", "inline_query", "chosen_inline_result", "callback_query",
  "shipping_query", "pre_checkout_query", "purchased_paid_media", "poll", "poll_answer", "my_chat_member", "chat_member", "chat_join_request",
  "chat_boost", "removed_chat_boost",
]);
const STORED_UPDATES: ReadonlySet<string> = new Set(TG_ALLOWED_UPDATES);

export type TgSecretCheck = "ok" | "missing" | "malformed" | "mismatch";

/**
 * The secret header's values as `req.headersDistinct` gives them (Node joins repeated headers in `req.headers` with
 * ", "): one value in Telegram's alphabet, equal to the secret. The SHA-256 digests are compared, so neither an early
 * exit nor the length tells anything about the secret.
 */
export function checkTgSecret(values: readonly string[] | undefined, secret: Secret): TgSecretCheck {
  if (!values || values.length === 0) return "missing";
  const given = values[0]!;
  if (values.length !== 1 || !TG_SECRET_RE.test(given)) return "malformed";
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(secret.reveal(), "utf8").digest();
  return timingSafeEqual(a, b) ? "ok" : "mismatch";
}

type Inspected = { stored: true; updateId: number; kind: string } | { stored: false; reason: string };

/** Step 8: the update's id and kind, or why it is not stored (a known update kind, "other" or "shape"). */
function inspectUpdate(body: unknown): Inspected {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { stored: false, reason: "shape" };
  const o = body as Record<string, unknown>;
  const id = o.update_id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0) return { stored: false, reason: "shape" };
  const keys = Object.keys(o).filter((k) => k !== "update_id");
  if (keys.length !== 1) return { stored: false, reason: "shape" };
  const kind = keys[0]!;
  if (!STORED_UPDATES.has(kind)) return { stored: false, reason: KNOWN_UPDATES.has(kind) ? kind : "other" };
  const value = o[kind];
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { stored: false, reason: "shape" };
  return { stored: true, updateId: id, kind };
}

/** An error's class name for the log ("DatabaseError"), never its message. */
const className = (err: unknown): string => {
  const n = (err as { name?: unknown } | null)?.name;
  return typeof n === "string" && /^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(n) ? n : "Error";
};

export function makeTgWebhookServer(cfg: TgWebhookConfig, inbox: TgInboxWriter, opts: TgWebhookServerOptions = {}): Server {
  const host = opts.host ?? "127.0.0.1";
  if (!isLoopback(host)) throw new Error(`the Telegram webhook binds to loopback only (got ${host}); put the TLS proxy in front of it`);
  const log = opts.log ?? ((line: string) => console.log(line));

  const server = createServer(async (req, res) => {
    const started = Date.now();
    const done = (status: number, body: string, info = "", extra: Record<string, string> = {}) => {
      reply(res, status, body, extra);
      log(`tg-webhook ${req.method ?? "?"} ${status}${info ? " " + info : ""} ms=${Date.now() - started}`);
    };
    try {
      const url = new URL(req.url ?? "/", "http://webhook.invalid");
      if (url.pathname !== TG_WEBHOOK_PATH) return done(404, "not found", "path=other");
      if (req.method !== "POST") return done(405, "method not allowed", "", { Allow: "POST" });

      const secret = checkTgSecret(req.headersDistinct[TG_SECRET_HEADER], cfg.secret);
      if (secret !== "ok") return done(401, "unauthorized", `secret=${secret}`);

      const type = String(req.headers["content-type"] ?? "").toLowerCase();
      if (!type.startsWith("application/json")) return done(415, "unsupported media type");
      const declared = req.headers["content-length"];
      if (declared !== undefined) {
        if (!/^\d+$/u.test(declared)) return done(400, "bad request", "reason=content-length");
        if (Number(declared) > cfg.maxBytes) return done(413, "payload too large", `declared=${declared}`, { Connection: "close" });
      }
      const raw = await readBody(req, cfg.maxBytes);
      if (raw === "aborted") return;
      if (raw === "too-large") return done(413, "payload too large", "reason=running-total", { Connection: "close" });

      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        return done(400, "bad request", `bytes=${raw.length} reason=json`);
      }
      const update = inspectUpdate(body);
      if (!update.stored) return done(200, "ignored", `bytes=${raw.length} ignored=${update.reason}`);
      const shape = `bytes=${raw.length} kind=${update.kind}`;
      let stored: { id: string | null; inserted: boolean };
      try {
        stored = await inbox.insertTgInbox(update.updateId, raw);
      } catch (err) {
        // Telegram retries (undelivered updates are kept for 24 hours)
        return done(503, "unavailable", `${shape} db_error=${className(err)}`);
      }
      return done(200, "ok", `${shape} ${stored.inserted ? `inbox=${stored.id}` : "duplicate"}`);
    } catch (err) {
      if (!res.headersSent) done(500, "error", `error=${className(err)}`);
    }
  });

  server.requestTimeout = 20_000;
  server.headersTimeout = 10_000;
  return server;
}

/** Listen on loopback (default 127.0.0.1:TG_WEBHOOK_PORT). */
export async function startTgWebhookServer(cfg: TgWebhookConfig, inbox: TgInboxWriter, opts: TgWebhookServerOptions = {}): Promise<Server> {
  const server = makeTgWebhookServer(cfg, inbox, opts);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? cfg.port, opts.host ?? "127.0.0.1", () => resolve());
  });
  return server;
}
