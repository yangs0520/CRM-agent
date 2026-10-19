/**
 * X5 - read-only lot / node lookup from AUTO AUCTION ANALYSIS over the VPC (PRD §3 R6 · D18, docs/AAA_X5_HTTP.md):
 * `POST <CRM_X5_URL>/x5/lots` with a `LotLookupRequest`, answered with a `LotLookupResponse`. Kit 0.12.4: the same
 * service, port and authentication serve the collector's thumbnails (GET /x5/thumbs · /x5/thumb - x5/thumbs.ts, which
 * shares x5Request below).
 *
 * Authentication: a Google-signed ID token of the CRM VM's service account from the metadata server
 * (audience "g9-aaa-x5", format=full - the token carries email and email_verified), sent as a bearer token and checked
 * by AAA (signature, aud, exp, email = g9-crm-vm@<project>.iam.gserviceaccount.com). No shared secret. The token is
 * cached until 5 minutes before it expires and never logged or put into an error.
 *
 * Each POST has a timeout; a 5xx or a network error is retried once, a 401 once with a fresh token; 403, other 4xx,
 * timeouts and contract violations are not. The reply is validated with the X5 contract (release, requested keys
 * only, 576-value vectors) and decoded into `LotRecord`s; missing keys are simply absent.
 */
import { LotLookupRequest, LotLookupResponse, type LotLookupItem } from "@crm/contracts";
import { decodeF32 } from "@crm/encoding";
import { isIP } from "node:net";
import type { TokenProvider } from "../cloud/gcs.js";
import type { LotRecord, LotSource } from "../v6/ports.js";
import { HttpThumbSource } from "./thumbs.js";

export const X5_AUDIENCE = "g9-aaa-x5";
export const X5_PATH = "/x5/lots";
export const X5_DEFAULT_PORT = 8095;
export const GCE_IDENTITY_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity";
/** LotLookupRequest.lot_keys max. */
export const X5_MAX_KEYS = 500;
export const X5_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const TOKEN_EARLY_MS = 5 * 60_000;

export type X5ErrorKind = "TOKEN" | "AUTH" | "FORBIDDEN" | "HTTP" | "NETWORK" | "TIMEOUT" | "SCHEMA" | "TOO_LARGE";

/** A failed lookup in Korean (HTTP status, what to check) - never the token or the response body. */
export class X5Error extends Error {
  override name = "X5Error";
  constructor(
    readonly kind: X5ErrorKind,
    message: string,
    /** HTTP status; 0 = no response. */
    readonly status = 0,
  ) {
    super(message);
  }
}

export class X5ConfigError extends Error {
  override name = "X5ConfigError";
}

// ------------------------------------------------------------------ ID token

export interface IdTokenOptions {
  url?: string;
  audience?: string;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

/** The `exp` claim (seconds) of a JWT, without verifying it - the CRM only needs to know when to fetch a new one. */
export function jwtExpiry(token: string): number | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof claims.exp === "number" && Number.isFinite(claims.exp) ? claims.exp : null;
  } catch {
    return null;
  }
}

/**
 * ID tokens of the VM's service account for one audience from the GCE metadata server, cached until 5 minutes before
 * they expire. Concurrent callers share one request.
 */
export function metadataIdTokenProvider(opts: IdTokenOptions = {}): TokenProvider & { fetches(): number } {
  const base = opts.url ?? GCE_IDENTITY_URL;
  const audience = opts.audience ?? X5_AUDIENCE;
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  let cached: { token: string; until: number } | null = null;
  let inflight: Promise<string> | null = null;
  let count = 0;
  const load = async (): Promise<string> => {
    count += 1;
    const url = `${base}?audience=${encodeURIComponent(audience)}&format=full`;
    let res: Response;
    try {
      res = await doFetch(url, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000) });
    } catch (err) {
      throw new X5Error("TOKEN", `메타데이터 서버에서 ID 토큰을 받지 못했습니다 (${(err as Error).name})`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new X5Error("TOKEN", `메타데이터 서버가 ID 토큰을 주지 않았습니다 (HTTP ${res.status})`, res.status);
    }
    const token = (await res.text()).trim();
    const exp = jwtExpiry(token);
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) || exp === null) throw new X5Error("TOKEN", "메타데이터 서버의 ID 토큰 형식이 이상합니다");
    cached = { token, until: Math.max(now() + 60_000, exp * 1000 - TOKEN_EARLY_MS) };
    return token;
  };
  return {
    async token() {
      if (cached && now() < cached.until) return cached.token;
      inflight ??= load().finally(() => {
        inflight = null;
      });
      return inflight;
    },
    invalidate() {
      cached = null;
    },
    fetches: () => count,
  };
}

// ------------------------------------------------------------------ one request

export interface X5RequestOptions {
  tokens: TokenProvider;
  fetch?: typeof fetch;
  /** Per request (default 5 s). */
  timeoutMs?: number;
  /** Wait before the one retry of a network error or a 5xx (default 300 ms). */
  retryDelayMs?: number;
  /** 429: wait this long (default 1 s) and try again, at most `busyRetries` times (default 0 - the 429 is the answer). */
  busyDelayMs?: number;
  busyRetries?: number;
}

/**
 * One X5 request with the CRM VM's ID token, as every X5 call makes it: a timeout per attempt; a network error or a 5xx
 * tried once more; a 401 once more with a fresh token; a 429 waited for when the caller allows it. Returns the last
 * answer (the caller reads or cancels its body - a 401, 5xx or 429 that stayed included); throws X5Error TOKEN (no ID
 * token), TIMEOUT or NETWORK (no answer after the retry). Never puts the token, the address or a body into an error.
 */
export async function x5Request(o: X5RequestOptions, url: string, init: { method: "GET" | "POST"; headers?: Record<string, string>; body?: string }): Promise<Response> {
  const doFetch = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 5_000;
  let refreshed = false;
  let retried = false;
  let busy = 0;
  for (;;) {
    let token: string;
    try {
      token = await o.tokens.token();
    } catch (err) {
      throw err instanceof X5Error ? err : new X5Error("TOKEN", "ID 토큰을 받지 못했습니다");
    }
    let res: Response;
    try {
      res = await doFetch(url, { method: init.method, headers: { ...init.headers, authorization: `Bearer ${token}` }, ...(init.body !== undefined ? { body: init.body } : {}), signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      const name = (err as Error).name;
      if (name === "TimeoutError" || name === "AbortError") throw new X5Error("TIMEOUT", `X5 가 ${Math.round(timeoutMs / 100) / 10}초 안에 답하지 않았습니다`);
      if (!retried) {
        retried = true;
        await new Promise((r) => setTimeout(r, o.retryDelayMs ?? 300));
        continue;
      }
      throw new X5Error("NETWORK", `X5 에 연결하지 못했습니다 (${(err as { cause?: { code?: string } }).cause?.code ?? name}) — AAA VM 의 X5 서비스 · 방화벽 g9-allow-x5 를 확인하세요`);
    }
    if (res.status === 401 && !refreshed) {
      await res.body?.cancel().catch(() => {});
      refreshed = true;
      o.tokens.invalidate();
      continue;
    }
    if (res.status >= 500 && !retried) {
      await res.body?.cancel().catch(() => {});
      retried = true;
      await new Promise((r) => setTimeout(r, o.retryDelayMs ?? 300));
      continue;
    }
    if (res.status === 429 && busy < (o.busyRetries ?? 0)) {
      await res.body?.cancel().catch(() => {});
      busy += 1;
      await new Promise((r) => setTimeout(r, o.busyDelayMs ?? 1_000));
      continue;
    }
    return res;
  }
}

// ------------------------------------------------------------------ lookup

export interface HttpLotSourceOptions {
  /** CRM_X5_URL: http://<AAA VM>.<zone>.c.<project>.internal:8095 (no path). */
  baseUrl: string;
  tokens: TokenProvider;
  fetch?: typeof fetch;
  /** Per POST (default 5 s). */
  timeoutMs?: number;
  /** Wait before the one retry (default 300 ms). */
  retryDelayMs?: number;
  maxResponseBytes?: number;
}

/** One X5 item as the CRM uses it: the 576 vector decoded (null when AAA had none). */
export function lotRecord(item: LotLookupItem): LotRecord {
  return { lot_key: item.lot_key, release_id: item.release_id, vector: item.vector ? decodeF32(item.vector.data, 576) : null, path: item.path, price: item.price, listing: item.listing };
}

export class HttpLotSource implements LotSource {
  readonly url: string;
  /** Last successful answer (ISO) and last failure (Korean), for the status file. */
  lastOkAt: string | null = null;
  lastError: string | null = null;

  constructor(private readonly opts: HttpLotSourceOptions) {
    this.url = `${opts.baseUrl.replace(/\/+$/, "")}${X5_PATH}`;
  }

  async getLots(releaseId: string, lotKeys: readonly string[]): Promise<LotRecord[]> {
    const keys = [...new Set(lotKeys)];
    const out: LotRecord[] = [];
    for (let i = 0; i < keys.length; i += X5_MAX_KEYS) {
      const r = await this.lookup(releaseId, keys.slice(i, i + X5_MAX_KEYS));
      out.push(...r.items.map(lotRecord));
    }
    return out;
  }

  /** One POST /x5/lots (at most 500 keys), validated: the reply's release and keys must be the request's. */
  async lookup(releaseId: string, keys: readonly string[]): Promise<LotLookupResponse> {
    const body = JSON.stringify(LotLookupRequest.parse({ release_id: releaseId, lot_keys: keys, include: { vector: true, nodes: true, price: true } }));
    try {
      const res = await this.post(body);
      const want = new Set(keys);
      if (res.release_id !== releaseId) throw new X5Error("SCHEMA", `X5 답의 release 가 요청과 다릅니다 (${res.release_id.slice(0, 64)})`);
      for (const it of res.items) {
        if (!want.has(it.lot_key) || it.release_id !== releaseId) throw new X5Error("SCHEMA", "X5 답에 요청하지 않은 출품이 있습니다");
        if (it.vector) {
          try {
            decodeF32(it.vector.data, 576);
          } catch {
            throw new X5Error("SCHEMA", "X5 답의 벡터가 576 차원 float32 가 아닙니다");
          }
        }
      }
      this.lastOkAt = new Date().toISOString();
      this.lastError = null;
      return res;
    } catch (err) {
      this.lastError = (err as Error).message;
      throw err;
    }
  }

  private async post(body: string): Promise<LotLookupResponse> {
    const res = await x5Request(this.opts, this.url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      if (res.status === 401) throw new X5Error("AUTH", "X5 가 ID 토큰을 받지 않았습니다 (HTTP 401) — 대상(audience) · 만료 · AAA 쪽 검증 설정을 확인하세요", 401);
      if (res.status === 403) throw new X5Error("FORBIDDEN", "X5 가 이 VM 의 서비스 계정을 허용하지 않습니다 (HTTP 403) — AAA 쪽 허용 계정(g9-crm-vm@…)을 확인하세요", 403);
      throw new X5Error("HTTP", `X5 오류 (HTTP ${res.status})`, res.status);
    }
    return this.read(res);
  }

  private async read(res: Response): Promise<LotLookupResponse> {
    const max = this.opts.maxResponseBytes ?? X5_MAX_RESPONSE_BYTES;
    const declared = Number(res.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > max) {
      await res.body?.cancel().catch(() => {});
      throw new X5Error("TOO_LARGE", `X5 답이 너무 큽니다 (${Math.round(declared / 1048576)} MB)`, res.status);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      size += (chunk as Uint8Array).length;
      if (size > max) throw new X5Error("TOO_LARGE", "X5 답이 너무 큽니다", res.status);
      chunks.push(chunk as Uint8Array);
    }
    let json: unknown;
    try {
      json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new X5Error("SCHEMA", "X5 답이 JSON 이 아닙니다", res.status);
    }
    const parsed = LotLookupResponse.safeParse(json);
    if (!parsed.success) {
      const where = parsed.error.issues[0]?.path.slice(0, 4).join(".") || "-";
      throw new X5Error("SCHEMA", `X5 답이 계약(LotLookupResponse) 형식이 아닙니다 (${where})`, res.status);
    }
    return parsed.data;
  }
}

// ------------------------------------------------------------------ environment and check

const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/;

/**
 * CRM_X5_URL: https anywhere, or http to an address inside the VPC - a *.internal name, a private IPv4 address or
 * loopback (tests). No credentials, query or path beyond "/".
 */
export function x5BaseUrl(value: string): string {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new X5ConfigError("CRM_X5_URL 이 주소 형식이 아닙니다 (http://<AAA VM>.<영역>.c.<프로젝트>.internal:8095)");
  }
  if (u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== "/")) throw new X5ConfigError("CRM_X5_URL 에는 주소와 포트만 적습니다 (경로 · 계정 · 쿼리 없이)");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const inside = host.endsWith(".internal") || host === "localhost" || (isIP(host) === 4 && PRIVATE_V4.test(host)) || host === "::1";
  if (u.protocol === "http:" && !inside) throw new X5ConfigError("CRM_X5_URL 이 http 이면 VPC 안 주소(*.internal · 사설 IP)여야 합니다");
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new X5ConfigError(`CRM_X5_URL 은 http(s):// 입니다 — ${u.protocol}`);
  return `${u.protocol}//${u.host}`;
}

/**
 * The X5 source of `crm cloud-sync` / `crm x5-check` from CRM_X5_URL (null when not set), and (kit 0.12.4) the
 * collector's thumbnails on the same service with the same ID tokens and timeout.
 */
export function x5FromEnv(env: NodeJS.ProcessEnv, opts: { fetch?: typeof fetch } = {}): { url: string; source: HttpLotSource; thumbs: HttpThumbSource } | null {
  const raw = (env.CRM_X5_URL ?? "").trim();
  if (!raw) return null;
  const url = x5BaseUrl(raw);
  const identity = (env.CRM_GCE_IDENTITY_URL ?? "").trim();
  if (identity) {
    const u = new URL(identity);
    const loopback = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new X5ConfigError("CRM_GCE_IDENTITY_URL must be https (or http on 127.0.0.1)");
  }
  const timeout = env.CRM_X5_TIMEOUT_SECONDS ? Number(env.CRM_X5_TIMEOUT_SECONDS) : 5;
  if (!Number.isFinite(timeout) || timeout < 1 || timeout > 60) throw new X5ConfigError(`CRM_X5_TIMEOUT_SECONDS 는 1~60 초입니다: ${env.CRM_X5_TIMEOUT_SECONDS}`);
  const tokens = metadataIdTokenProvider({ ...(identity ? { url: identity } : {}), ...(opts.fetch ? { fetch: opts.fetch } : {}) });
  return {
    url,
    source: new HttpLotSource({ baseUrl: url, tokens, timeoutMs: timeout * 1000, ...(opts.fetch ? { fetch: opts.fetch } : {}) }),
    thumbs: new HttpThumbSource({ baseUrl: url, tokens, timeoutMs: timeout * 1000, ...(opts.fetch ? { fetch: opts.fetch } : {}) }),
  };
}

/** The probe key of `crm x5-check` without keys: not a lot key, so AAA answers it as missing. */
export const X5_PROBE_KEY = "x5-check|probe";

/** `crm x5-check`: one lookup; lines for the operator (counts, key, year · maker · model - no price, no VIN). */
export async function runX5Check(source: HttpLotSource, opts: { release: string; keys: readonly string[]; now?: () => number }): Promise<{ ok: boolean; lines: string[] }> {
  const now = opts.now ?? Date.now;
  const keys = opts.keys.length ? [...new Set(opts.keys)].slice(0, X5_MAX_KEYS) : [X5_PROBE_KEY];
  const t0 = now();
  try {
    const r = await source.lookup(opts.release, keys);
    const ms = now() - t0;
    const lines = [`X5 가 ${ms} ms 에 답했습니다 — 찾음 ${r.items.length} · 없음 ${r.missing.length}${opts.keys.length ? "" : " (시험 키 — 없음이 정상)"}`];
    for (const it of r.items.slice(0, 20)) {
      lines.push(`  ${it.lot_key} · ${it.listing.year} ${it.listing.maker} ${it.listing.model} · 벡터 ${it.vector ? "576" : "없음"} · 경로 ${it.path ? "있음" : "없음"} · 가격 ${it.price?.status ?? "없음"}`);
    }
    if (r.items.length > 20) lines.push(`  … ${r.items.length - 20}건 더`);
    return { ok: true, lines };
  } catch (err) {
    return { ok: false, lines: [err instanceof X5Error ? err.message : `X5 확인 실패 (${(err as Error).name || "Error"})`] };
  }
}
