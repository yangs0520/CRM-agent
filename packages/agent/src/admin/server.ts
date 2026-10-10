/**
 * Admin screen (관리 화면): set the offer markup (제시용 가산 비율).
 *
 *   crm admin            # then open http://127.0.0.1:8765
 *
 * Binds to loopback only - reach it from another machine through an SSH tunnel or
 * an authenticating reverse proxy. Requests must carry a loopback Host header
 * (against DNS rebinding) and every form post a per-process CSRF token. Each change
 * is written to crm_admin_log; agents read the new value on their next search.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { OFFER_MARKUP_MAX, OFFER_MARKUP_MIN } from "@crm/contracts";
import { AdminInputError, type SettingsStore } from "../storage/settings.js";
import { OFFER_RULES, renderPage } from "./page.js";

export const DEFAULT_PORT = 8765;
const MAX_FORM_BYTES = 4096;
const CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

export function isLoopback(host: string): boolean {
  if (host === "localhost") return true;
  const h = host.replace(/^\[|\]$/g, "");
  if (isIP(h) === 4) return h.split(".")[0] === "127";
  if (isIP(h) === 6) {
    // canonical spelling: [::1], or [::ffff:7fxx:xxxx] for IPv4-mapped 127.0.0.0/8
    let canon: string;
    try {
      canon = new URL(`http://[${h}]/`).hostname;
    } catch {
      return false; // zone ids (fe80::1%eth0) and other forms URL rejects are never loopback
    }
    return canon === "[::1]" || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(canon);
  }
  return false;
}

/** The Host header must name a loopback host (blocks DNS-rebinding pages from reaching the screen). */
export function hostHeaderOk(value: string | undefined | null): boolean {
  if (!value) return false;
  let host: string;
  if (value.startsWith("[")) host = value.slice(1).split("]", 1)[0]!; // [::1]:8765
  else host = value.split(":").length === 2 ? value.slice(0, value.lastIndexOf(":")) : value;
  return isLoopback(host);
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

function send(res: ServerResponse, status: number, body: string, contentType = "text/html; charset=utf-8", extra: Record<string, string> = {}): void {
  const data = Buffer.from(body, "utf8");
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": String(data.length),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": CSP,
    ...extra,
  });
  res.end(data);
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams | null> {
  const length = Number(req.headers["content-length"] ?? 0);
  if (!Number.isInteger(length) || length <= 0 || length > MAX_FORM_BYTES) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_FORM_BYTES) return null;
    chunks.push(chunk as Buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

export interface AdminServerOptions {
  host?: string;
  port?: number;
}

/** Create (not start) the admin server; call `.listen(port, host)` or use `startAdminServer`. */
export function makeAdminServer(store: SettingsStore, opts: AdminServerOptions = {}): Server {
  const host = opts.host ?? "127.0.0.1";
  if (!isLoopback(host)) {
    throw new Error(`the admin screen only binds to loopback addresses, not ${JSON.stringify(host)} - use an SSH tunnel or an authenticating proxy`);
  }
  const csrf = randomBytes(24).toString("base64url");
  const page = async (extra: { message?: string; error?: string; draft?: string } = {}) =>
    renderPage({ cfg: await store.loadConfig(), log: await store.readAdminLog(20), location: store.location, csrf, ...extra });

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!hostHeaderOk(req.headers.host)) return send(res, 400, "bad host", "text/plain; charset=utf-8");
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET") {
      if (url.pathname === "/") {
        const saved = url.searchParams.getAll("saved");
        return send(res, 200, await page(saved.length === 1 && saved[0] === "1" ? { message: "저장했습니다" } : {}));
      }
      if (url.pathname === "/api/settings") {
        const cfg = await store.loadConfig();
        const body = { offer_markup: cfg.offer_markup, min: OFFER_MARKUP_MIN, max: OFFER_MARKUP_MAX, applied_price: Object.fromEntries(OFFER_RULES) };
        return send(res, 200, JSON.stringify(body), "application/json; charset=utf-8");
      }
      return send(res, 404, "not found", "text/plain; charset=utf-8");
    }
    if (req.method === "POST") {
      if (url.pathname !== "/settings/offer-markup") return send(res, 404, "not found", "text/plain; charset=utf-8");
      const form = await readForm(req);
      if (!form) return send(res, 400, await page({ error: "잘못된 요청입니다" }));
      const field = (name: string) => form.get(name) ?? "";
      if (!safeEqual(field("csrf"), csrf)) return send(res, 403, await page({ error: "화면을 새로 고친 뒤 다시 저장해 주세요" }));
      try {
        await store.setOfferMarkup(field("offer_markup"), { actor: field("actor"), note: field("note") });
      } catch (err) {
        if (err instanceof AdminInputError) return send(res, 400, await page({ error: err.message, draft: field("offer_markup") }));
        throw err;
      }
      return send(res, 303, "", "text/plain; charset=utf-8", { Location: "/?saved=1" });
    }
    return send(res, 405, "method not allowed", "text/plain; charset=utf-8", { Allow: "GET, POST" });
  };

  return createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      console.error("admin screen error:", (err as Error).message);
      if (!res.headersSent) send(res, 500, "internal error", "text/plain; charset=utf-8");
      else res.end();
    });
  });
}

export async function startAdminServer(store: SettingsStore, opts: AdminServerOptions = {}): Promise<Server> {
  const host = opts.host ?? "127.0.0.1";
  const server = makeAdminServer(store, { host });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? DEFAULT_PORT, host, () => resolve());
  });
  return server;
}
