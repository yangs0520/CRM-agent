/**
 * Public KakaoTalk webhook (`crm kakao-webhook`, docs/KAKAO_REVIEW.md §2): its own process (systemd
 * g9-crm-kakao-webhook, DynamicUser), bound to 127.0.0.1 only behind the proxy, with no other route - the same shape as
 * the Telegram receiver (telegram/webhook-server.ts). It holds the webhook secret only - no Kakao REST API key, no
 * dealer API key - and with the crm_kakao_ingest role it can only insert into crm_kakao_inbox. Receive only: nothing
 * here sends, and every reply is text/plain, so it is not a 오픈빌더 skill server (a skill must answer SkillResponse
 * JSON, which the customer sees).
 *
 * Kakao signs no body and the 상담톡 dealer's webhook authentication is not documented (KAKAO_REVIEW §6), so the
 * secret we chose is checked where the sender can put it: the X-Kakao-Webhook-Secret header (senders with fixed custom
 * headers) or ?token=<secret> on the URL (senders configured with a URL only; the proxy keeps no access log).
 *
 *   POST /webhooks/kakao   in this order:
 *     1. the path is exactly /webhooks/kakao                                    else 404
 *     2. the method is POST                                                     else 405 (Allow: POST)
 *     3. the secret in exactly one place (one header value or one token parameter, not both), 32-256 of
 *        A-Z a-z 0-9 _ -, equal to KAKAO_WEBHOOK_SECRET (SHA-256 digests compared with timingSafeEqual) else 401
 *     4. content-type application/json                                          else 415
 *     5. content-length (when present) digits and ≤ max                         else 400 / 413
 *     6. raw bytes read with a running cap (the header is not trusted)          else 413
 *     7. JSON                                                                   else 400
 *     8. a plain object                                                         else 200 "ignored" (never stored)
 *     9. one insert into crm_kakao_inbox keyed by the SHA-256 of the raw bytes (a redelivery of the same bytes is a
 *        no-op) → 200 "ok"; database error → 503, so the sender delivers it again
 * The event's own fields are not read here: which dealer sends and what its events look like is decided in the
 * worker, so the receiver keeps working whatever the sender is.
 *
 * Logs: method, status, byte length, the inbox id or duplicate / ignored=shape / db_error=<class>, and latency - never
 * the body, the secret, the query string, user keys, names or texts.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { isLoopback } from "../admin/http.js";
import type { Secret } from "../whatsapp/config.js";
import { readBody, reply, type WebhookServerOptions } from "../whatsapp/webhook-server.js";
import { KAKAO_SECRET_RE, KAKAO_WEBHOOK_PATH, type KakaoWebhookConfig } from "./config.js";

/** Node lower-cases header names. */
export const KAKAO_SECRET_HEADER = "x-kakao-webhook-secret";
export const KAKAO_SECRET_PARAM = "token";

/** What the webhook stores into: KakaoRepository (storage/kakao.ts) with the crm_kakao_ingest role. */
export interface KakaoInboxWriter {
  insertKakaoInbox(eventKey: string, raw: Buffer): Promise<{ id: string | null; inserted: boolean }>;
}

export type KakaoWebhookServerOptions = WebhookServerOptions;

export type KakaoSecretCheck = "ok" | "missing" | "malformed" | "mismatch";

/**
 * The secret as the request carries it: the header's values (`req.headersDistinct`) and the URL's token parameters.
 * Exactly one value in one place, in the secret's alphabet, equal to the secret. The SHA-256 digests are compared, so
 * neither an early exit nor the length tells anything about the secret.
 */
export function checkKakaoSecret(header: readonly string[] | undefined, params: readonly string[], secret: Secret): KakaoSecretCheck {
  const given = [...(header ?? []), ...params];
  if (given.length === 0) return "missing";
  if (given.length !== 1 || !KAKAO_SECRET_RE.test(given[0]!)) return "malformed";
  const a = createHash("sha256").update(given[0]!, "utf8").digest();
  const b = createHash("sha256").update(secret.reveal(), "utf8").digest();
  return timingSafeEqual(a, b) ? "ok" : "mismatch";
}

/** The inbox dedupe key: the SHA-256 of the body exactly as it arrived (64 lower-case hex). */
export const kakaoEventKey = (raw: Buffer): string => createHash("sha256").update(raw).digest("hex");

/** An error's class name for the log ("DatabaseError"), never its message. */
const className = (err: unknown): string => {
  const n = (err as { name?: unknown } | null)?.name;
  return typeof n === "string" && /^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(n) ? n : "Error";
};

export function makeKakaoWebhookServer(cfg: KakaoWebhookConfig, inbox: KakaoInboxWriter, opts: KakaoWebhookServerOptions = {}): Server {
  const host = opts.host ?? "127.0.0.1";
  if (!isLoopback(host)) throw new Error(`the KakaoTalk webhook binds to loopback only (got ${host}); put the TLS proxy in front of it`);
  const log = opts.log ?? ((line: string) => console.log(line));

  const server = createServer(async (req, res) => {
    const started = Date.now();
    const done = (status: number, body: string, info = "", extra: Record<string, string> = {}) => {
      reply(res, status, body, extra);
      log(`kakao-webhook ${req.method ?? "?"} ${status}${info ? " " + info : ""} ms=${Date.now() - started}`);
    };
    try {
      const url = new URL(req.url ?? "/", "http://webhook.invalid");
      if (url.pathname !== KAKAO_WEBHOOK_PATH) return done(404, "not found", "path=other");
      if (req.method !== "POST") return done(405, "method not allowed", "", { Allow: "POST" });

      const secret = checkKakaoSecret(req.headersDistinct[KAKAO_SECRET_HEADER], url.searchParams.getAll(KAKAO_SECRET_PARAM), cfg.secret);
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
      if (typeof body !== "object" || body === null || Array.isArray(body)) return done(200, "ignored", `bytes=${raw.length} ignored=shape`);
      let stored: { id: string | null; inserted: boolean };
      try {
        stored = await inbox.insertKakaoInbox(kakaoEventKey(raw), raw);
      } catch (err) {
        return done(503, "unavailable", `bytes=${raw.length} db_error=${className(err)}`);
      }
      return done(200, "ok", `bytes=${raw.length} ${stored.inserted ? `inbox=${stored.id}` : "duplicate"}`);
    } catch (err) {
      if (!res.headersSent) done(500, "error", `error=${className(err)}`);
    }
  });

  server.requestTimeout = 20_000;
  server.headersTimeout = 10_000;
  return server;
}

/** Listen on loopback (default 127.0.0.1:KAKAO_WEBHOOK_PORT). */
export async function startKakaoWebhookServer(cfg: KakaoWebhookConfig, inbox: KakaoInboxWriter, opts: KakaoWebhookServerOptions = {}): Promise<Server> {
  const server = makeKakaoWebhookServer(cfg, inbox, opts);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? cfg.port, opts.host ?? "127.0.0.1", () => resolve());
  });
  return server;
}
