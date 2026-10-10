/**
 * Trial console server (시험 콘솔): AUTO AUCTION ANALYSIS data through METHOD 1-4, the Vector
 * Book and the VECTOR GRAPH, for internal review before the real X2/X3/X5 clients exist.
 *
 *   crm --pglite ./crm-db-trial trial --data <folder with dashboard_<date>.json …>
 *
 * Same guards as the admin screen: loopback bind only, loopback Host header, per-process CSRF
 * token on every form post, CSP without scripts. It sends nothing: METHOD 3 is a dry run.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { buildSearchRequest } from "../v6/targeting.js";
import { adminRoutes } from "../admin/server.js";
import { hostHeaderOk, isLoopback, readForm, safeEqual, send } from "../admin/http.js";
import type { SettingsStore } from "../storage/settings.js";
import { TrialConsole, TrialInputError, type LotFilter } from "./console.js";
import { bookBody, customersBody, evidenceBody, feedbackBody, graphBody, inquiryBody, lotBody, lotsBody, messageBody, overviewBody, shell, TABS } from "./pages.js";

export const TRIAL_PORT = 8766;
const MAX_FORM_BYTES = 32_768; // 2000 Hangul characters URL-encode to about 18 KB

export interface TrialServerOptions {
  host?: string;
  port?: number;
}

const DONE: Readonly<Record<string, string>> = {
  profile: "프로파일링(METHOD 1)을 마쳤습니다",
  match: "차량 군집·매칭(METHOD 2)을 마쳤습니다",
  build: "벡터북을 만들었습니다",
};

/** Create (not start) the trial server. */
export function makeTrialServer(con: TrialConsole, store: SettingsStore, opts: TrialServerOptions = {}): Server {
  const host = opts.host ?? "127.0.0.1";
  if (!isLoopback(host)) {
    throw new Error(`the trial console only binds to loopback addresses, not ${JSON.stringify(host)} - use an SSH tunnel`);
  }
  const csrf = randomBytes(24).toString("base64url");
  const w = con.world;
  const settings = adminRoutes(store, csrf, { page: "/settings", api: "/settings/api", post: "/settings/offer-markup", fx: "/settings/fx-rate", back: { href: "/", label: "시험 콘솔" } });
  const page = (res: ServerResponse, status: number, tab: string, body: string, banner?: { kind: "ok" | "err" | "warn"; text: string } | null) =>
    send(res, status, shell({ world: w, tab, title: TABS.find(([href]) => href === tab)?.[1] ?? "시험 콘솔", body, banner }));
  const doneBanner = (url: URL) => {
    const d = url.searchParams.get("done") ?? "";
    if (d.startsWith("added:")) return { kind: "ok" as const, text: `시험 고객 ${d.slice(6, 20)} 을 추가했습니다` };
    return DONE[d] ? { kind: "ok" as const, text: DONE[d]! } : null;
  };

  const customersPage = async (res: ServerResponse, status: number, banner?: { kind: "ok" | "err" | "warn"; text: string } | null) =>
    page(res, status, "/customers", customersBody({ csrf, cfg: await con.config(), customers: await con.customers(), state: await con.agent.state(), missingChain: w.lots.filter((l) => l.missing_chain).length, byKey: w.byKey }), banner);
  const feedbackPage = async (res: ServerResponse, status: number, extra: { lotKey?: string; customerId?: string; changes?: Awaited<ReturnType<TrialConsole["feedback"]>> | null; banner?: { kind: "ok" | "err" | "warn"; text: string } | null } = {}) =>
    page(res, status, "/feedback", feedbackBody({ csrf, customers: await con.customers(), report: await con.agent.report(), byKey: w.byKey, lotKey: extra.lotKey, customerId: extra.customerId, changes: extra.changes ?? null }), extra.banner);
  const bookPage = async (res: ServerResponse, status: number, extra: { call?: Awaited<ReturnType<TrialConsole["bookCall"]>> | null; form?: Record<string, string>; banner?: { kind: "ok" | "err" | "warn"; text: string } | null } = {}) =>
    page(res, status, "/book", bookBody({ csrf, customers: await con.customers(), book: await con.agent.book(), stale: await con.agent.bookStaleness(), call: extra.call ?? null, form: extra.form, byKey: w.byKey }), extra.banner);

  const getRoutes: Record<string, (url: URL, res: ServerResponse) => Promise<void>> = {
    "/": async (url, res) => page(res, 200, "/", overviewBody(w, await con.overview()), doneBanner(url)),
    "/lots": async (url, res) => {
      const p = url.searchParams;
      const f: LotFilter = { site: p.get("site") || undefined, result: p.get("result") || undefined, decision: p.get("decision") || undefined, maker: p.get("maker") || undefined, q: (p.get("q") ?? "").slice(0, 80) || undefined, page: Number(p.get("page") ?? 1) || 1 };
      page(res, 200, "/lots", lotsBody(f, await con.lots(f)));
    },
    "/lot": async (url, res) => {
      const key = url.searchParams.get("key") ?? "";
      const lot = w.byKey.get(key);
      if (!lot) return page(res, 404, "/lots", messageBody("출품을 찾지 못했습니다", "이 날짜의 출품이 아닙니다"));
      const d = await con.decisions();
      const state = await con.agent.state();
      const cluster = lot.nodes ? state.vehicle_clusters.find((c) => c.node_id === lot.nodes!.d) : undefined;
      const sameD = lot.nodes && !lot.missing_chain ? w.lots.filter((x) => x.nodes?.d === lot.nodes!.d).length : null;
      page(res, 200, "/lots", lotBody({
        lot,
        decision: d.get(key)!,
        markup: (await con.config()).offer_markup,
        norms: con.blockNorms(key),
        similar: con.similar(key).map((s) => ({ ...s, decision: d.get(s.lot.lot_key)! })),
        clusterSize: cluster?.summary.size ?? sameD,
      }));
    },
    "/inquiry": async (_url, res) => page(res, 200, "/inquiry", inquiryBody({ csrf, customers: await con.customers(), byKey: w.byKey })),
    "/customers": async (url, res) => customersPage(res, 200, doneBanner(url)),
    "/feedback": async (url, res) => feedbackPage(res, 200, { lotKey: (url.searchParams.get("lot") ?? "").slice(0, 300) || undefined }),
    "/book": async (url, res) => bookPage(res, 200, { banner: doneBanner(url) }),
    "/book/evidence": async (url, res) => {
      const id = (url.searchParams.get("id") ?? "").slice(0, 400);
      try {
        page(res, 200, "/book", evidenceBody(await con.agent.bookEvidence(id), w.byKey));
      } catch {
        page(res, 404, "/book", messageBody("블록을 찾지 못했습니다", "벡터북을 다시 만들었거나 없는 블록입니다"));
      }
    },
    "/graph": async (url, res) => {
      const knn = Math.min(20, Math.max(0, Math.floor(Number(url.searchParams.get("knn") ?? 5)) || 0));
      const g = await con.agent.graph({ knn });
      const v = g.validate();
      page(res, 200, "/graph", graphBody({ stats: g.stats(), errors: v.errors, warnings: v.warnings, knn }));
    },
  };

  const postRoutes: Record<string, (form: URLSearchParams, res: ServerResponse) => Promise<void>> = {
    "/inquiry": async (form, res) => {
      const customerId = form.get("customer_id") ?? "";
      const text = form.get("text") ?? "";
      const save = form.get("save") === "1";
      const run = await con.runInquiry(customerId, text, { save });
      const customer = await con.agent.repo.getCustomer(customerId);
      const request = buildSearchRequest(run.inquiry, customer ?? undefined, Float32Array.from(run.result.query_t), w.release, run.result.language, run.inquiry.created_at, await con.config());
      page(res, 200, "/inquiry", inquiryBody({ csrf, cfg: await con.config(), customers: await con.customers(), customerId, text, save, run, filters: request.filters, byKey: w.byKey }), save ? { kind: "ok", text: "문의를 이 고객의 이력으로 시험 DB 에 저장했습니다 (발송 없음)" } : null);
    },
    "/customers/add": async (form, res) => {
      const id = await con.addTestCustomer({ country: form.get("country") ?? "", language: form.get("language") ?? "en", channel: form.get("channel") ?? "whatsapp", tier: form.get("tier") ?? "", quote_currency: form.get("quote_currency") ?? "" });
      send(res, 303, "", "text/plain; charset=utf-8", { Location: `/customers?done=added:${encodeURIComponent(id)}` });
    },
    "/actions/profile": async (_form, res) => {
      await con.profile();
      send(res, 303, "", "text/plain; charset=utf-8", { Location: "/customers?done=profile" });
    },
    "/actions/match": async (_form, res) => {
      await con.analyzeAndMatch();
      send(res, 303, "", "text/plain; charset=utf-8", { Location: "/customers?done=match" });
    },
    "/feedback": async (form, res) => {
      const input = { customer_id: form.get("customer_id") ?? "", lot_key: (form.get("lot_key") ?? "").trim(), outcome: form.get("outcome") ?? "", note: form.get("note") ?? "" };
      const changes = await con.feedback(input);
      await feedbackPage(res, 200, { lotKey: input.lot_key, customerId: input.customer_id, changes, banner: { kind: "ok", text: "반응을 기록했습니다 (시험 DB)" } });
    },
    "/book/build": async (_form, res) => {
      const state = await con.agent.state();
      if (!state.vehicle_clusters.length) throw new TrialInputError("차량 군집이 없습니다 — 고객·매칭 화면에서 [차량 군집·매칭]을 먼저 실행하세요");
      await con.agent.buildBook();
      send(res, 303, "", "text/plain; charset=utf-8", { Location: "/book?done=build" });
    },
    "/book/call": async (form, res) => {
      const input = { customer_id: form.get("customer_id") ?? "", source: form.get("source") ?? "", mode: form.get("mode") ?? "auto", text: form.get("text") ?? "" };
      const call = await con.bookCall(input);
      await bookPage(res, 200, { call, form: input });
    },
  };

  // where an input error is shown again
  const errorPage = async (path: string, res: ServerResponse, form: URLSearchParams, message: string) => {
    const banner = { kind: "err" as const, text: message };
    if (path === "/inquiry") return page(res, 400, "/inquiry", inquiryBody({ csrf, customers: await con.customers(), customerId: form.get("customer_id") ?? undefined, text: form.get("text") ?? "", save: form.get("save") === "1", byKey: w.byKey }), banner);
    if (path === "/feedback") return feedbackPage(res, 400, { lotKey: form.get("lot_key") ?? undefined, customerId: form.get("customer_id") ?? undefined, banner });
    if (path.startsWith("/book")) return bookPage(res, 400, { form: Object.fromEntries(["customer_id", "source", "mode", "text"].map((k) => [k, form.get(k) ?? ""])), banner });
    return customersPage(res, 400, banner);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!hostHeaderOk(req.headers.host)) return send(res, 400, "bad host", "text/plain; charset=utf-8");
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/settings" || url.pathname.startsWith("/settings/")) {
      if (await settings(req, res, url)) return;
    }
    if (req.method === "GET") {
      const route = getRoutes[url.pathname];
      if (!route) return send(res, 404, "not found", "text/plain; charset=utf-8");
      return route(url, res);
    }
    if (req.method === "POST") {
      const route = postRoutes[url.pathname];
      if (!route) return send(res, 404, "not found", "text/plain; charset=utf-8");
      const form = await readForm(req, MAX_FORM_BYTES);
      if (!form) return page(res, 400, "/", messageBody("잘못된 요청입니다", "입력이 비었거나 너무 깁니다"));
      if (!safeEqual(form.get("csrf") ?? "", csrf)) return page(res, 403, "/", messageBody("화면을 새로 고친 뒤 다시 시도해 주세요", "요청 확인 값이 맞지 않습니다"));
      try {
        return await route(form, res);
      } catch (err) {
        if (err instanceof TrialInputError) return errorPage(url.pathname, res, form, err.message);
        throw err;
      }
    }
    return send(res, 405, "method not allowed", "text/plain; charset=utf-8", { Allow: "GET, POST" });
  };

  return createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      console.error("trial console error:", (err as Error).message);
      if (!res.headersSent) send(res, 500, "internal error", "text/plain; charset=utf-8");
      else res.end();
    });
  });
}

export async function startTrialServer(con: TrialConsole, store: SettingsStore, opts: TrialServerOptions = {}): Promise<Server> {
  const host = opts.host ?? "127.0.0.1";
  const server = makeTrialServer(con, store, { host });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? TRIAL_PORT, host, () => resolve());
  });
  return server;
}
