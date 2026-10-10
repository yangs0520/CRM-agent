/**
 * Admin screen (관리 화면): set the offer markup (제시용 가산 비율) and the USD / EUR quote
 * rates, and approve dispatches before anything is sent (발송 승인, PRD Q24).
 *
 *   crm admin            # then open http://127.0.0.1:8765
 *
 * Binds to loopback only - reach it from another machine through an SSH tunnel or
 * an authenticating reverse proxy. Requests must carry a loopback Host header
 * (against DNS rebinding) and every form post a per-process CSRF token. Each change
 * is written to crm_admin_log; agents read the new value on their next search.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { OFFER_MARKUP_MAX, OFFER_MARKUP_MIN } from "@crm/contracts";
import { AdminInputError, type SettingsStore } from "../storage/settings.js";
import type { DispatchApprovals } from "../v6/approvals.js";
import { approvalRoutes } from "./approvals.js";
import { hostHeaderOk, isLoopback, readForm, safeEqual, send } from "./http.js";
import { OFFER_RULES, renderPage } from "./page.js";

export { hostHeaderOk, isLoopback };

export const DEFAULT_PORT = 8765;
const MAX_FORM_BYTES = 4096;

/** Where the markup routes live; the trial console mounts them under /settings. */
export interface AdminPaths {
  page: string;
  api: string;
  post: string;
  /** USD / EUR rate form. */
  fx: string;
  /** Optional link back to the hosting screen. */
  back?: { href: string; label: string };
}

export const ADMIN_PATHS: AdminPaths = { page: "/", api: "/api/settings", post: "/settings/offer-markup", fx: "/settings/fx-rate" };

/**
 * The markup routes as a handler: returns false when the request is not one of them.
 * The caller checks the Host header first and answers unmatched requests itself.
 */
export function adminRoutes(
  store: SettingsStore,
  csrf: string,
  paths: AdminPaths = ADMIN_PATHS,
  approvals?: { href: string; pending: () => Promise<number> } | null,
): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean> {
  const page = async (extra: { message?: string; error?: string; draft?: string } = {}) =>
    renderPage({
      cfg: await store.loadConfig(),
      log: await store.readAdminLog(20),
      location: store.location,
      csrf,
      action: paths.post,
      fxAction: paths.fx,
      back: paths.back,
      approvals: approvals ? { href: approvals.href, pending: await approvals.pending() } : null,
      ...extra,
    });
  const savedUrl = `${paths.page}?saved=1`;

  return async (req, res, url) => {
    if (req.method === "GET" && url.pathname === paths.page) {
      const saved = url.searchParams.getAll("saved");
      send(res, 200, await page(saved.length === 1 && saved[0] === "1" ? { message: "저장했습니다" } : {}));
      return true;
    }
    if (req.method === "GET" && url.pathname === paths.api) {
      const cfg = await store.loadConfig();
      const body = { offer_markup: cfg.offer_markup, min: OFFER_MARKUP_MIN, max: OFFER_MARKUP_MAX, applied_price: Object.fromEntries(OFFER_RULES) };
      send(res, 200, JSON.stringify(body), "application/json; charset=utf-8");
      return true;
    }
    if (req.method === "POST" && url.pathname === paths.fx) {
      const form = await readForm(req, MAX_FORM_BYTES);
      if (!form) {
        send(res, 400, await page({ error: "잘못된 요청입니다" }));
        return true;
      }
      const field = (name: string) => form.get(name) ?? "";
      if (!safeEqual(field("csrf"), csrf)) {
        send(res, 403, await page({ error: "화면을 새로 고친 뒤 다시 저장해 주세요" }));
        return true;
      }
      try {
        await store.setFxRate(field("currency"), field("rate"), { actor: field("actor"), note: field("note") });
      } catch (err) {
        if (err instanceof AdminInputError) {
          send(res, 400, await page({ error: err.message }));
          return true;
        }
        throw err;
      }
      send(res, 303, "", "text/plain; charset=utf-8", { Location: savedUrl });
      return true;
    }
    if (req.method === "POST" && url.pathname === paths.post) {
      const form = await readForm(req, MAX_FORM_BYTES);
      if (!form) {
        send(res, 400, await page({ error: "잘못된 요청입니다" }));
        return true;
      }
      const field = (name: string) => form.get(name) ?? "";
      if (!safeEqual(field("csrf"), csrf)) {
        send(res, 403, await page({ error: "화면을 새로 고친 뒤 다시 저장해 주세요" }));
        return true;
      }
      try {
        await store.setOfferMarkup(field("offer_markup"), { actor: field("actor"), note: field("note") });
      } catch (err) {
        if (err instanceof AdminInputError) {
          send(res, 400, await page({ error: err.message, draft: field("offer_markup") }));
          return true;
        }
        throw err;
      }
      send(res, 303, "", "text/plain; charset=utf-8", { Location: savedUrl });
      return true;
    }
    return false;
  };
}

export interface AdminServerOptions {
  host?: string;
  port?: number;
  /** Dispatch approval queue (발송 승인); without it the screen has settings only. */
  approvals?: DispatchApprovals;
}

/** Create (not start) the admin server; call `.listen(port, host)` or use `startAdminServer`. */
export function makeAdminServer(store: SettingsStore, opts: AdminServerOptions = {}): Server {
  const host = opts.host ?? "127.0.0.1";
  if (!isLoopback(host)) {
    throw new Error(`the admin screen only binds to loopback addresses, not ${JSON.stringify(host)} - use an SSH tunnel or an authenticating proxy`);
  }
  const csrf = randomBytes(24).toString("base64url");
  const approvals = opts.approvals;
  const routes = adminRoutes(store, csrf, ADMIN_PATHS, approvals ? { href: "/approvals", pending: async () => (await approvals.pending()).length } : null);
  const approve = approvals ? approvalRoutes(approvals, csrf) : null;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!hostHeaderOk(req.headers.host)) return send(res, 400, "bad host", "text/plain; charset=utf-8");
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (await routes(req, res, url)) return;
    if (approve && (await approve(req, res, url))) return;
    if (req.method === "GET" || req.method === "POST") return send(res, 404, "not found", "text/plain; charset=utf-8");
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
  const server = makeAdminServer(store, { host, approvals: opts.approvals });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? DEFAULT_PORT, host, () => resolve());
  });
  return server;
}
