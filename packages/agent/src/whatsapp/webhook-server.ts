/**
 * Public WhatsApp webhook (`crm wa-webhook`, whatsapp-design §5): its own process, bound to
 * 127.0.0.1 only behind the proxy (W2′: Cloud Run relay → VM caddy :8791; W1: caddy with the domain's
 * TLS), with no admin routes (and the admin screen mounts none of these). It holds the app secret and
 * the verify token, never the access token, and with the crm_wa_ingest role it can only insert into
 * crm_wa_inbox.
 *
 * Two modes (config.ts): with the account ids (WA_WABA_ID + WA_PHONE_NUMBER_ID) it stores only that
 * account's bodies; in pending mode (no ids yet: before `sudo g9crm wa connect`) step 6 checks the shape
 * only and every signed body is stored - Meta's "Verify and save" and dashboard samples work before the
 * connection, and the worker, which runs only once the ids are known, skips entries of any other
 * account (the samples' entry.id "0" included). The signature check is the same in both modes.
 *
 *   GET  /webhooks/whatsapp   subscription handshake: hub.mode=subscribe, hub.verify_token, hub.challenge
 *   POST /webhooks/whatsapp   in this order:
 *     1. content-type application/json                                   else 415
 *     2. content-length (when present) ≤ max                             else 413
 *     3. raw bytes read with a running cap (the header is not trusted)   else 413
 *     4. X-Hub-Signature-256 well-formed and matching (current or previous secret) on the raw bytes   else 401
 *     5. JSON                                                            else 400
 *     6. object whatsapp_business_account, ≤ 100 entries, the envelope parses (WaWebhook); with the
 *        account ids also every entry.id = WA_WABA_ID (or the entry holds only account_update changes whose
 *        value.waba_info.waba_id = WA_WABA_ID - partner notices) and every metadata.phone_number_id =
 *        WA_PHONE_NUMBER_ID (pending mode: not matched)                  else 200 "ignored" (never retried, never stored)
 *     7. one insert into crm_wa_inbox (a byte-identical redelivery is a no-op) → 200 "ok"; database error → 503
 * Parsing, customer lookup and classification happen later in `crm wa-worker`.
 *
 * Logs: method, status, byte length, entry / message / status counts, inbox id, account=pending in
 * pending mode, and latency - never the body, the query string (it carries the verify token), numbers,
 * names, texts or signatures.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isLoopback, safeEqual } from "../admin/http.js";
import { WaWebhook } from "@crm/contracts";
import { WEBHOOK_PATH, type WaAccount, type WebhookConfig } from "./config.js";
import { checkSignature, SIGNATURE_HEADER } from "./signature.js";

export interface InboxWriter {
  insertInbox(raw: Buffer): Promise<{ id: string | null; inserted: boolean }>;
}

export interface WebhookServerOptions {
  host?: string;
  port?: number;
  /** One line per request (counts and ids only); default console.log. */
  log?: (line: string) => void;
}

const MAX_ENTRIES = 100;
const CHALLENGE = /^[0-9A-Za-z_-]{1,64}$/u;
const HANDSHAKE_KEYS = ["hub.challenge", "hub.mode", "hub.verify_token"];

function reply(res: ServerResponse, status: number, body: string, extra: Record<string, string> = {}): void {
  const data = Buffer.from(body, "utf8");
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": String(data.length),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extra,
  });
  res.end(data);
}

/** The body, or "too-large" once the running total passes `max` (the rest is drained and discarded). */
function readBody(req: IncomingMessage, max: number): Promise<Buffer | "too-large" | "aborted"> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on("data", (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      if (size > max) {
        over = true;
        chunks.length = 0;
        resolve("too-large");
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!over) resolve(Buffer.concat(chunks));
    });
    req.on("aborted", () => resolve("aborted"));
    req.on("error", () => resolve("aborted"));
  });
}

interface Counts {
  entries: number;
  messages: number;
  statuses: number;
}

/**
 * An entry whose id is not the WABA (a partner notice may carry the business portfolio's id) is still ours when it has
 * changes and every one is an account_update naming our WABA in value.waba_info - the worker's rule (inbound.ts isOurs).
 */
function accountNoticeFor(changes: ReadonlyArray<{ field: string; value: Record<string, unknown> }>, account: WaAccount): boolean {
  return (
    changes.length > 0 &&
    changes.every((c) => {
      const info = c.value["waba_info"] as { waba_id?: unknown } | undefined;
      return c.field === "account_update" && !!info && typeof info === "object" && info.waba_id === account.wabaId;
    })
  );
}

/**
 * Shallow check of a signed payload: the right object and shape, and - with an account - ours (WABA,
 * phone number); counts for the log. `account` null (pending mode) skips only the id match.
 */
function inspectPayload(body: unknown, account: WaAccount | null): { ours: boolean; counts: Counts } {
  const counts: Counts = { entries: 0, messages: 0, statuses: 0 };
  const parsed = WaWebhook.safeParse(body);
  if (!parsed.success || parsed.data.object !== "whatsapp_business_account" || parsed.data.entry.length > MAX_ENTRIES) return { ours: false, counts };
  counts.entries = parsed.data.entry.length;
  for (const e of parsed.data.entry) {
    if (account && e.id !== account.wabaId && !accountNoticeFor(e.changes ?? [], account)) return { ours: false, counts };
    for (const c of e.changes ?? []) {
      const v = c.value;
      const meta = v["metadata"] as { phone_number_id?: unknown } | undefined;
      if (account && meta && typeof meta === "object" && meta.phone_number_id !== undefined && meta.phone_number_id !== account.phoneNumberId) return { ours: false, counts };
      for (const key of ["messages", "message_echoes"]) if (Array.isArray(v[key])) counts.messages += (v[key] as unknown[]).length;
      if (Array.isArray(v["statuses"])) counts.statuses += (v["statuses"] as unknown[]).length;
    }
  }
  return { ours: true, counts };
}

export function makeWebhookServer(cfg: WebhookConfig, inbox: InboxWriter, opts: WebhookServerOptions = {}): Server {
  const host = opts.host ?? "127.0.0.1";
  if (!isLoopback(host)) throw new Error(`the WhatsApp webhook binds to loopback only (got ${host}); put the TLS proxy in front of it`);
  const log = opts.log ?? ((line: string) => console.log(line));

  const server = createServer(async (req, res) => {
    const started = Date.now();
    const done = (status: number, body: string, info = "", extra: Record<string, string> = {}) => {
      reply(res, status, body, extra);
      log(`wa-webhook ${req.method ?? "?"} ${status}${info ? " " + info : ""} ms=${Date.now() - started}`);
    };
    try {
      const url = new URL(req.url ?? "/", "http://webhook.invalid");
      if (url.pathname !== WEBHOOK_PATH) return done(404, "not found", "path=other");
      if (req.method === "GET") return handshake(url, done);
      if (req.method !== "POST") return done(405, "method not allowed", "", { Allow: "GET, POST" });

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

      const sig = checkSignature(raw, req.headers[SIGNATURE_HEADER], cfg.appSecrets);
      if (sig !== "ok") return done(401, "unauthorized", `bytes=${raw.length} signature=${sig}`);

      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        return done(400, "bad request", `bytes=${raw.length} reason=json`);
      }
      const { ours, counts } = inspectPayload(body, cfg.account);
      const mode = cfg.account ? "" : " account=pending";
      if (!ours) return done(200, "ignored", `bytes=${raw.length} ignored=foreign-or-malformed${mode}`);
      const shape = `bytes=${raw.length} entries=${counts.entries} messages=${counts.messages} statuses=${counts.statuses}${mode}`;
      let stored: { id: string | null; inserted: boolean };
      try {
        stored = await inbox.insertInbox(raw);
      } catch (err) {
        // Meta retries for up to 7 days
        return done(503, "unavailable", `${shape} db_error=${(err as Error).name}`);
      }
      return done(200, "ok", `${shape} ${stored.inserted ? `inbox=${stored.id}` : "duplicate"}`);
    } catch (err) {
      if (!res.headersSent) done(500, "error", `error=${(err as Error).name}`);
    }
  });

  function handshake(url: URL, done: (status: number, body: string, info?: string) => void): void {
    const keys = [...url.searchParams.keys()].sort();
    const exact = keys.length === HANDSHAKE_KEYS.length && keys.every((k, i) => k === HANDSHAKE_KEYS[i]);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") ?? "";
    const challenge = url.searchParams.get("hub.challenge") ?? "";
    if (exact && mode === "subscribe" && safeEqual(token, cfg.verifyToken.reveal()) && CHALLENGE.test(challenge)) return done(200, challenge, "handshake=ok");
    done(403, "forbidden", "handshake=refused");
  }

  server.requestTimeout = 20_000;
  server.headersTimeout = 10_000;
  return server;
}

/** Listen on loopback (default 127.0.0.1:WA_WEBHOOK_PORT). */
export async function startWebhookServer(cfg: WebhookConfig, inbox: InboxWriter, opts: WebhookServerOptions = {}): Promise<Server> {
  const server = makeWebhookServer(cfg, inbox, opts);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? cfg.port, opts.host ?? "127.0.0.1", () => resolve());
  });
  return server;
}
