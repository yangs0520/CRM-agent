/**
 * The Meta Graph API calls of the coexistence onboarding (PRD §3 D23, docs/WHATSAPP_ONBOARDING_REVIEW.md §5). Nothing
 * here sends a WhatsApp message: sending stays off (WA_SEND_ENABLED=false).
 *
 *   exchangeCode    GET  /oauth/access_token?client_id&client_secret&code   Embedded Signup code (valid 30 s) → business token
 *   grantedWabas    GET  /debug_token?input_token=<token>  (app token)       WABA ids the token was granted
 *   phoneNumbers    GET  /<WABA_ID>/phone_numbers                             the account's numbers (id, display number, …)
 *   subscribeApp    POST /<WABA_ID>/subscribed_apps                           the app receives this account's webhooks
 *   subscribedApps  GET  /<WABA_ID>/subscribed_apps
 *   phoneInfo       GET  /<PHONE_NUMBER_ID>?fields=…
 *   requestSync     POST /<PHONE_NUMBER_ID>/smb_app_data  {messaging_product, sync_type}   contacts / history, once each
 *
 * Tokens and the app secret are `Secret`s: sent only to the Graph host (bearer header, or the exchange's query string),
 * never put into an error, a log line or a return value other than the exchanged token itself. Errors carry the HTTP
 * status, Meta's error code / subcode and a shortened message with anything token-like removed.
 */
import { Secret } from "./config.js";
import { META_ID_RE, type SyncType } from "../storage/wa-onboarding.js";

export const GRAPH_BASE = "https://graph.facebook.com";
export const DEFAULT_GRAPH_VERSION = "v24.0";
export const GRAPH_VERSION_RE = /^v[0-9]{2}\.0$/u;
export const GRAPH_TIMEOUT_MS = 15_000;
export const GRAPH_MAX_RESPONSE_BYTES = 1024 * 1024;

export type GraphErrorKind = "HTTP" | "NETWORK" | "TIMEOUT" | "SCHEMA" | "TOO_LARGE" | "INPUT";

export class GraphError extends Error {
  override name = "GraphError";
  constructor(
    readonly kind: GraphErrorKind,
    message: string,
    /** HTTP status; 0 = no response. */
    readonly status = 0,
    /** Meta's error.code / error.error_subcode, when the reply had them. */
    readonly code: number | null = null,
    readonly subcode: number | null = null,
  ) {
    super(message);
  }
}

export interface GraphOptions {
  /** https://graph.facebook.com (tests: a loopback http server). */
  base?: string;
  version?: string;
  token?: Secret | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface PhoneNumber {
  id: string;
  display_phone_number: string | null;
  verified_name: string | null;
  platform_type: string | null;
  quality_rating: string | null;
}

/** Anything token-like (long runs of letters and digits) out of a message Meta wrote. */
export const scrub = (s: string): string => s.replace(/[A-Za-z0-9_|-]{32,}/gu, "[…]").replace(/\s+/gu, " ").trim().slice(0, 200);

function checkBase(base: string): string {
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    throw new GraphError("INPUT", "WA_GRAPH_BASE 가 주소가 아닙니다");
  }
  const loopback = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new GraphError("INPUT", "WA_GRAPH_BASE 는 https 주소여야 합니다(시험용 127.0.0.1 만 http)");
  if (u.username || u.password || u.search || u.hash) throw new GraphError("INPUT", "WA_GRAPH_BASE 에 계정 · 쿼리를 넣지 마세요");
  return u.origin + u.pathname.replace(/\/+$/u, "");
}

const metaId = (v: string, what: string): string => {
  if (!META_ID_RE.test(v)) throw new GraphError("INPUT", `${what} 는 숫자 5~25자리입니다`);
  return v;
};

export class WaGraph {
  readonly base: string;
  readonly version: string;
  readonly #token: Secret | null;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(opts: GraphOptions = {}) {
    this.base = checkBase(opts.base ?? GRAPH_BASE);
    this.version = opts.version ?? DEFAULT_GRAPH_VERSION;
    if (!GRAPH_VERSION_RE.test(this.version)) throw new GraphError("INPUT", "WA_GRAPH_VERSION 은 v24.0 처럼 적습니다");
    this.#token = opts.token ?? null;
    this.#fetch = opts.fetchImpl ?? fetch;
    this.#timeoutMs = opts.timeoutMs ?? GRAPH_TIMEOUT_MS;
  }

  /** The same client with a business token (the exchanged one, or WA_ACCESS_TOKEN). */
  withToken(token: Secret): WaGraph {
    return new WaGraph({ base: this.base, version: this.version, token, fetchImpl: this.#fetch, timeoutMs: this.#timeoutMs });
  }

  /** Embedded Signup: the code from FB.login (valid 30 seconds) for the business integration system user token. */
  async exchangeCode(appId: string, appSecret: Secret, code: string): Promise<Secret> {
    metaId(appId, "앱 ID");
    if (!/^[A-Za-z0-9_.#|-]{8,2048}$/u.test(code)) throw new GraphError("INPUT", "연결 코드 형식이 아닙니다");
    const q = new URLSearchParams({ client_id: appId, client_secret: appSecret.reveal(), code });
    const body = await this.#call("GET", "/oauth/access_token", { query: q, auth: null });
    const token = (body as { access_token?: unknown }).access_token;
    if (typeof token !== "string" || !/^[A-Za-z0-9._|-]{20,1024}$/u.test(token)) throw new GraphError("SCHEMA", "코드 교환 응답에 토큰이 없습니다");
    return new Secret(token);
  }

  /** WABA ids in the token's whatsapp_business_management grant (debug_token, called with the app token). */
  async grantedWabas(token: Secret, appId: string, appSecret: Secret): Promise<string[]> {
    metaId(appId, "앱 ID");
    const body = await this.#call("GET", "/debug_token", {
      query: new URLSearchParams({ input_token: token.reveal() }),
      auth: new Secret(`${appId}|${appSecret.reveal()}`),
    });
    const data = (body as { data?: { granular_scopes?: unknown; is_valid?: unknown } }).data;
    if (!data || typeof data !== "object") throw new GraphError("SCHEMA", "debug_token 응답 형식이 다릅니다");
    if (data.is_valid === false) throw new GraphError("HTTP", "토큰이 유효하지 않습니다(debug_token)");
    const ids = new Set<string>();
    for (const g of Array.isArray(data.granular_scopes) ? data.granular_scopes : []) {
      const s = g as { scope?: unknown; target_ids?: unknown };
      if (s.scope !== "whatsapp_business_management" || !Array.isArray(s.target_ids)) continue;
      for (const id of s.target_ids) if (typeof id === "string" && META_ID_RE.test(id)) ids.add(id);
    }
    return [...ids];
  }

  async phoneNumbers(wabaId: string): Promise<PhoneNumber[]> {
    const body = await this.#call("GET", `/${metaId(wabaId, "WABA ID")}/phone_numbers`, {
      query: new URLSearchParams({ fields: "id,display_phone_number,verified_name,platform_type,quality_rating" }),
    });
    const data = (body as { data?: unknown }).data;
    if (!Array.isArray(data)) throw new GraphError("SCHEMA", "전화번호 목록 응답 형식이 다릅니다");
    return data.flatMap((p): PhoneNumber[] => {
      const r = p as Record<string, unknown>;
      if (typeof r.id !== "string" || !META_ID_RE.test(r.id)) return [];
      const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : null);
      return [{ id: r.id, display_phone_number: str("display_phone_number"), verified_name: str("verified_name"), platform_type: str("platform_type"), quality_rating: str("quality_rating") }];
    });
  }

  async subscribeApp(wabaId: string): Promise<boolean> {
    const body = await this.#call("POST", `/${metaId(wabaId, "WABA ID")}/subscribed_apps`, {});
    return (body as { success?: unknown }).success === true;
  }

  /** Apps subscribed to the account: [{id, name}] (whatsapp_business_api_data). */
  async subscribedApps(wabaId: string): Promise<Array<{ id: string | null; name: string | null }>> {
    const body = await this.#call("GET", `/${metaId(wabaId, "WABA ID")}/subscribed_apps`, {});
    const data = (body as { data?: unknown }).data;
    if (!Array.isArray(data)) throw new GraphError("SCHEMA", "구독 앱 목록 응답 형식이 다릅니다");
    return data.map((a) => {
      const d = ((a as { whatsapp_business_api_data?: unknown }).whatsapp_business_api_data ?? a) as Record<string, unknown>;
      return { id: typeof d.id === "string" ? d.id : null, name: typeof d.name === "string" ? d.name : null };
    });
  }

  async phoneInfo(phoneNumberId: string): Promise<Omit<PhoneNumber, "id"> & { id: string }> {
    const body = (await this.#call("GET", `/${metaId(phoneNumberId, "전화번호 ID")}`, {
      query: new URLSearchParams({ fields: "id,display_phone_number,verified_name,platform_type,quality_rating" }),
    })) as Record<string, unknown>;
    const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : null);
    return { id: phoneNumberId, display_phone_number: str("display_phone_number"), verified_name: str("verified_name"), platform_type: str("platform_type"), quality_rating: str("quality_rating") };
  }

  /** Coexistence: ask Meta to send the Business app's contacts or chat history as webhooks (each once per connection). */
  async requestSync(phoneNumberId: string, syncType: SyncType): Promise<{ request_id: string | null }> {
    const body = await this.#call("POST", `/${metaId(phoneNumberId, "전화번호 ID")}/smb_app_data`, {
      json: { messaging_product: "whatsapp", sync_type: syncType },
    });
    const id = (body as { request_id?: unknown }).request_id;
    return { request_id: typeof id === "string" && id.length <= 200 ? id : null };
  }

  async #call(method: "GET" | "POST", path: string, opts: { query?: URLSearchParams; json?: unknown; auth?: Secret | null }): Promise<unknown> {
    const auth = opts.auth === undefined ? this.#token : opts.auth;
    if (opts.auth === undefined && !auth) throw new GraphError("INPUT", "접근 토큰이 없습니다(연결 전이거나 WA_ACCESS_TOKEN 없음)");
    const url = `${this.base}/${this.version}${path}${opts.query ? `?${opts.query.toString()}` : ""}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (auth) headers.Authorization = `Bearer ${auth.reveal()}`;
    if (opts.json !== undefined) headers["Content-Type"] = "application/json";
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.#timeoutMs);
    let res: Response;
    try {
      res = await this.#fetch(url, { method, headers, body: opts.json === undefined ? undefined : JSON.stringify(opts.json), signal: ctl.signal, redirect: "error" });
    } catch (err) {
      clearTimeout(timer);
      if (ctl.signal.aborted) throw new GraphError("TIMEOUT", `Graph API 응답 없음(${Math.round(this.#timeoutMs / 1000)}초)`);
      throw new GraphError("NETWORK", `Graph API 에 닿지 못했습니다(${(err as Error).name})`);
    }
    let text: string;
    try {
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > GRAPH_MAX_RESPONSE_BYTES) throw new GraphError("TOO_LARGE", "Graph API 응답이 너무 큽니다", res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > GRAPH_MAX_RESPONSE_BYTES) throw new GraphError("TOO_LARGE", "Graph API 응답이 너무 큽니다", res.status);
      text = buf.toString("utf8");
    } catch (err) {
      if (err instanceof GraphError) throw err;
      if (ctl.signal.aborted) throw new GraphError("TIMEOUT", `Graph API 응답 없음(${Math.round(this.#timeoutMs / 1000)}초)`, res.status);
      throw new GraphError("NETWORK", `Graph API 응답을 읽지 못했습니다(${(err as Error).name})`, res.status);
    } finally {
      clearTimeout(timer);
    }
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      if (res.ok) throw new GraphError("SCHEMA", "Graph API 응답이 JSON 이 아닙니다", res.status);
    }
    if (!res.ok) {
      const e = (body as { error?: { message?: unknown; code?: unknown; error_subcode?: unknown } } | null)?.error;
      const code = typeof e?.code === "number" ? e.code : null;
      const sub = typeof e?.error_subcode === "number" ? e.error_subcode : null;
      const msg = typeof e?.message === "string" ? scrub(e.message) : "";
      throw new GraphError("HTTP", `Graph API ${res.status}${code !== null ? ` · 코드 ${code}${sub !== null ? `/${sub}` : ""}` : ""}${msg ? ` — ${msg}` : ""}`, res.status, code, sub);
    }
    if (body === null || typeof body !== "object") throw new GraphError("SCHEMA", "Graph API 응답 형식이 다릅니다", res.status);
    return body;
  }
}

/** WA_GRAPH_BASE / WA_GRAPH_VERSION from the environment (defaults: graph.facebook.com, v24.0). */
export function graphFromEnv(env: Readonly<Record<string, string | undefined>>, token?: Secret | null): WaGraph {
  return new WaGraph({ base: env.WA_GRAPH_BASE || GRAPH_BASE, version: env.WA_GRAPH_VERSION || DEFAULT_GRAPH_VERSION, token: token ?? null });
}
