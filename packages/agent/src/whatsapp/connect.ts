/**
 * `crm wa-connect` (PRD §3 D23, kit 0.8.0, docs/WHATSAPP_ONBOARDING_REVIEW.md §5 step 5): the one-time Embedded Signup v4
 * page for coexistence (the existing WhatsApp Business app) and the code exchange. It runs in the foreground only while
 * `sudo g9crm wa connect` runs; caddy forwards CRM_PUBLIC_URL/connect/* (Cloud Run relay W2′ or the domain W1) to it.
 *
 *   GET  /connect/<link>          the page (connect-page.ts), a fresh CSP nonce per response          used/burned link 410
 *   POST /connect/<link>/finish   in this order:
 *     1. link used up (success) or burned (third failure)                     410
 *     2. Origin = CRM_PUBLIC_URL                                              else 403
 *     3. content-type application/json                                        else 415
 *     4. body ≤ 8 KiB (declared length, then a running total)                 else 413
 *     5. no other finish running                                              else 409
 *     6. JSON {code, waba_id?, phone_number_id?, event?}, nothing else       else 400
 *     7. exchangeCode at once (the code lives 30 s) → grantedWabas (debug_token) → the WABA: the body's, which must be
 *        granted, or the only granted one → phoneNumbers → the number: the body's, which must be listed, or the only one
 *                                                                             else 400 (choice) / 502 (Graph)
 *     8. event `connected` (ids, data {event, platform_type}) → subscribeApp → event `subscribed`; a failed subscription
 *        does not fail the connection (the reply says so; `sudo g9crm wa subscribe` retries)
 *     9. WA_WABA_ID / WA_PHONE_NUMBER_ID / WA_ACCESS_TOKEN → the result fd (exactly three lines) → 200 {ok, phone_last4,
 *        verified_name, subscribed} → the server keeps answering 410 for a moment, closes, exit 0
 *   Anything else 404; a wrong method 405; a wrong link 404. A failed finish replies {ok:false, message, retry} (Korean)
 *   and the link stays usable (a new FB.login gives a new code); the third failure burns it → exit 1. The time limit
 *   (default 30 min) or SIGINT / SIGTERM → exit 3; a finish already running is waited for, so an exchanged token is
 *   never thrown away (a second signal stops at once).
 *
 * Security: the link is 32 random bytes (base64url), compared in constant time and printed once to the operator's
 * terminal; request log lines write it as /connect/[link] and never carry the query, the body, the code, the app secret
 * or the access token (Meta's error text is scrubbed and those values are cut out of it as well). The access token lives
 * in memory only until it is written to the result fd, which must be an open, writable, non-terminal descriptor ≥ 3
 * (checked before listening); g9crm stores it in a root-only file. The database gets Meta's ids, never the token.
 * Loopback bind only; every reply: no-store, nosniff, no-referrer (the page URL never reaches Facebook as a referrer),
 * COOP same-origin-allow-popups (the signup popup talks back to its opener).
 */
import { randomBytes } from "node:crypto";
import { fstatSync, writeSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { isatty } from "node:tty";
import { isLoopback, safeEqual } from "../admin/http.js";
import type { Db } from "../storage/db.js";
import { META_ID_RE, WaOnboardingRepository } from "../storage/wa-onboarding.js";
import { ConfigError, secretFromEnv, type Secret } from "./config.js";
import { connectCsp, renderConnectPage } from "./connect-page.js";
import { GraphError, graphFromEnv, type PhoneNumber, type WaGraph } from "./graph.js";

export const CONNECT_PORT = 8792;
export const CONNECT_PATH = "/connect";
export const CONNECT_TIMEOUT_MINUTES = 30;
export const CONNECT_MAX_TIMEOUT_MINUTES = 60;
export const CONNECT_MAX_BODY_BYTES = 8 * 1024;
/** The third failed finish burns the link. */
export const CONNECT_MAX_FAILURES = 3;
/** After success or the third failure the server answers 410 this long (a double click, a reload), then closes. */
export const CONNECT_LINGER_MS = 1500;
export const EXIT_CONNECTED = 0;
export const EXIT_FAILED = 1;
export const EXIT_STOPPED = 3;
/** `actor` of the onboarding events written here (the same as `crm wa-subscribe`). */
export const CONNECT_ACTOR = "g9crm";

type Env = Readonly<Record<string, string | undefined>>;

export interface ConnectRunOptions {
  port: number;
  host?: string;
  timeoutMinutes: number;
  /** File descriptor that receives the result lines (WA_WABA_ID= / WA_PHONE_NUMBER_ID= / WA_ACCESS_TOKEN=). */
  resultFd: number;
  log: (line: string) => void;
  /** Tests: a time limit in milliseconds instead of timeoutMinutes. */
  timeoutMs?: number;
  /** How long a used-up or burned link answers 410 before the server closes (default CONNECT_LINGER_MS). */
  lingerMs?: number;
  /** Called once listening, with the bound port (tests listen on port 0). */
  onListening?: (info: { port: number }) => void;
  /** Aborting stops the command like SIGINT (tests). */
  signal?: AbortSignal;
  /** Stop on SIGINT / SIGTERM (default true; tests turn it off). */
  handleSignals?: boolean;
}

export interface ConnectConfig {
  appId: string;
  configId: string;
  appSecret: Secret;
  /** https origin without a trailing slash (CRM_PUBLIC_URL): the link's base and the only accepted Origin. */
  publicUrl: string;
  graph: WaGraph;
}

const LINK_RE = /^[A-Za-z0-9_-]{43}$/u;
const CODE_RE = /^[A-Za-z0-9_.#|-]{8,2048}$/u;
const EVENT_RE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const PLATFORM_RE = /^[A-Z][A-Z0-9_]{0,39}$/u;
const FINISH_KEYS = new Set(["code", "waba_id", "phone_number_id", "event"]);

const metaIdFromEnv = (env: Env, name: string, hint: string): string => {
  const v = env[name]?.trim();
  if (!v) throw new ConfigError(`${name} 이 없습니다 — ${hint}`);
  if (!META_ID_RE.test(v)) throw new ConfigError(`${name} 은 숫자 5~25자리입니다 — ${hint}`);
  return v;
};

/** CRM_PUBLIC_URL as an https origin (no path, query, credentials or trailing slash; lower-case host). */
export function publicOrigin(raw: string | undefined): string {
  const v = (raw ?? "").trim();
  if (!v) throw new ConfigError("CRM_PUBLIC_URL 이 비어 있습니다 — bootstrap 을 WEBHOOK_MODE=cloudrun(또는 WEBHOOK_HOST=도메인)으로 다시 실행하세요");
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new ConfigError("CRM_PUBLIC_URL 이 주소가 아닙니다");
  }
  if (u.protocol !== "https:" || u.origin !== v) throw new ConfigError("CRM_PUBLIC_URL 은 https://호스트 형태여야 합니다(경로 · 쿼리 · 끝의 / 없이, 소문자)");
  return u.origin;
}

export function connectConfigFromEnv(env: Env): ConnectConfig {
  const hint = "sudo g9crm wa app <앱 ID> <설정 ID>";
  const appId = metaIdFromEnv(env, "WA_APP_ID", hint);
  const configId = metaIdFromEnv(env, "WA_ES_CONFIG_ID", hint);
  const appSecret = secretFromEnv(env, "WA_APP_SECRET", { required: true, minLength: 16 })!;
  const publicUrl = publicOrigin(env.CRM_PUBLIC_URL);
  let graph: WaGraph;
  try {
    graph = graphFromEnv(env);
  } catch (err) {
    if (err instanceof GraphError) throw new ConfigError(err.message);
    throw err;
  }
  return { appId, configId, appSecret, publicUrl, graph };
}

/** The result fd: an integer ≥ 3, open, writable (a zero-byte write fails with EBADF otherwise) and not a terminal. */
export function checkResultFd(fd: number): void {
  if (!Number.isInteger(fd) || fd < 3) throw new ConfigError("--result-fd 는 3 이상의 정수입니다");
  try {
    fstatSync(fd);
  } catch {
    throw new ConfigError(`--result-fd ${fd} 이 열려 있지 않습니다`);
  }
  try {
    writeSync(fd, Buffer.alloc(0));
  } catch {
    throw new ConfigError(`--result-fd ${fd} 에 쓸 수 없습니다`);
  }
  if (isatty(fd)) throw new ConfigError(`--result-fd ${fd} 이 터미널입니다 — 토큰이 화면에 나오지 않도록 sudo g9crm wa connect 로 실행하세요`);
}

/** "2026-10-13 16:05 KST". */
export const kstMinute = (ms: number): string => `${new Date(ms + 9 * 3_600_000).toISOString().slice(0, 16).replace("T", " ")} KST`;

const HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
};
const PLAIN_CSP = "default-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

function send(res: ServerResponse, status: number, body: string, type: string, extra: Record<string, string> = {}): void {
  const data = Buffer.from(body, "utf8");
  res.writeHead(status, { ...HEADERS, "Content-Security-Policy": PLAIN_CSP, "Content-Type": type, "Content-Length": String(data.length), ...extra });
  res.end(data);
}

/** The body, or "too-large" once the running total passes `max` (the rest is discarded). */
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

export interface FinishBody {
  code: string;
  waba_id: string | null;
  phone_number_id: string | null;
  event: string | null;
}

/** The finish body, or a Korean reason. */
export function parseFinishBody(raw: Buffer): FinishBody | string {
  let v: unknown;
  try {
    v = JSON.parse(raw.toString("utf8"));
  } catch {
    return "요청 형식이 JSON 이 아닙니다";
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return "요청 형식이 다릅니다";
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => !FINISH_KEYS.has(k))) return "요청에 모르는 항목이 있습니다";
  if (typeof o.code !== "string" || !CODE_RE.test(o.code)) return "연결 코드가 없거나 형식이 다릅니다";
  const opt = (k: string, re: RegExp): string | null | undefined => {
    const x = o[k];
    if (x === undefined || x === null) return null;
    return typeof x === "string" && re.test(x) ? x : undefined;
  };
  const waba = opt("waba_id", META_ID_RE);
  const phone = opt("phone_number_id", META_ID_RE);
  const event = opt("event", EVENT_RE);
  if (waba === undefined || phone === undefined) return "계정 · 번호 ID 형식이 다릅니다";
  if (event === undefined) return "연결 이벤트 이름 형식이 다릅니다";
  return { code: o.code, waba_id: waba, phone_number_id: phone, event };
}

interface Outcome {
  status: number;
  json: Record<string, unknown>;
  /** English key=value words for the request log line. */
  info: string;
  /** Korean line for the operator. */
  note: string;
  /** Present on success: the three result lines (holds the token; wiped after writing). */
  result?: Buffer;
}

/** Cut known secret values out of a text (on top of graph.ts's scrub of anything token-like). */
const redact = (text: string, secrets: readonly string[]): string => secrets.reduce((t, s) => (s.length >= 8 ? t.split(s).join("[…]") : t), text);

const graphInfo = (err: GraphError): string => `graph=${err.kind}/${err.status}${err.code !== null ? ` code=${err.code}${err.subcode !== null ? `/${err.subcode}` : ""}` : ""}`;

const last4 = (display: string | null): string | null => {
  const d = (display ?? "").replace(/\D/gu, "");
  return d.length >= 4 ? d.slice(-4) : null;
};

const cleanName = (s: string | null): string | null => {
  const t = (s ?? "").replace(/[\u0000-\u001f\u007f]/gu, " ").trim().slice(0, 100);
  return t || null;
};

/** Steps 7-9 of the finish (the request checks are done): exchange, choose, record, subscribe. */
async function exchangeAndRecord(cfg: ConnectConfig, repo: WaOnboardingRepository, body: FinishBody): Promise<Outcome> {
  const secrets: string[] = [body.code, cfg.appSecret.reveal()];
  const fail = (status: number, step: string, message: string, info = ""): Outcome => ({
    status,
    json: { ok: false, message: redact(message, secrets) },
    info: `step=${step}${info ? ` ${info}` : ""}`,
    note: redact(message, secrets),
  });
  const graphFail = (step: string, what: string, err: unknown): Outcome => {
    if (!(err instanceof GraphError)) return fail(500, step, `${what} — 내부 오류(${(err as Error)?.name ?? "Error"})`, "error=internal");
    return fail(err.kind === "INPUT" ? 400 : 502, step, `${what} — ${err.message}`, graphInfo(err));
  };

  let token: Secret;
  try {
    token = await cfg.graph.exchangeCode(cfg.appId, cfg.appSecret, body.code);
  } catch (err) {
    return graphFail("exchange", "연결 코드를 토큰으로 바꾸지 못했습니다(코드는 30초 안에 한 번만 쓰입니다)", err);
  }
  secrets.push(token.reveal());

  // The token's granted accounts (debug_token). When Meta answers that call with an HTTP error - with the app token
  // and with the token itself (graph.ts) - the list is unknown: an account the connect screen chose is then taken
  // unchecked (the phone number list below is read with this token, so an account it cannot reach still fails there),
  // and the result says so. No reply, a timeout, a malformed reply or an invalid token stops here as before, and a
  // list that was read is always enforced - an empty one too.
  let granted: string[] | null;
  try {
    granted = await cfg.graph.grantedWabas(token, cfg.appId, cfg.appSecret);
  } catch (err) {
    const refused = err instanceof GraphError && err.kind === "HTTP" && err.status >= 400;
    if (!refused || !body.waba_id) return graphFail("debug_token", "허가된 WhatsApp 계정을 확인하지 못했습니다", err);
    granted = null;
  }
  let waba: string;
  if (granted === null) {
    waba = body.waba_id!;
  } else if (body.waba_id) {
    if (!granted.includes(body.waba_id)) return fail(400, "waba", "연결 화면에서 고른 WhatsApp 계정이 이 연결의 허가 목록에 없습니다 — 다시 연결하세요", `granted=${granted.length} chosen=not-granted`);
    waba = body.waba_id;
  } else if (granted.length === 1) {
    waba = granted[0]!;
  } else {
    return fail(
      400,
      "waba",
      granted.length === 0
        ? "이 연결로 허가된 WhatsApp 계정이 없습니다 — 연결 화면을 끝까지 진행해 계정을 고르세요"
        : `허가된 WhatsApp 계정이 ${granted.length}개라 하나를 정할 수 없습니다 — 연결 화면을 끝까지 진행해 계정을 고르세요`,
      `granted=${granted.length} chosen=none`,
    );
  }
  const grantInfo = granted === null ? " granted=unverified" : "";

  const g = cfg.graph.withToken(token);
  let phones: PhoneNumber[];
  try {
    phones = await g.phoneNumbers(waba);
  } catch (err) {
    return graphFail("phone_numbers", "계정의 전화번호 목록을 받지 못했습니다", err);
  }
  let phone: PhoneNumber | undefined;
  if (body.phone_number_id) {
    phone = phones.find((p) => p.id === body.phone_number_id);
    if (!phone) return fail(400, "phone", "연결 화면에서 고른 번호가 이 계정의 번호 목록에 없습니다 — 다시 연결하세요", `numbers=${phones.length} chosen=not-listed`);
  } else if (phones.length === 1) {
    phone = phones[0]!;
  } else {
    return fail(
      400,
      "phone",
      phones.length === 0 ? "이 계정에 전화번호가 없습니다 — 연결 화면에서 WhatsApp Business 앱 번호를 연결하세요" : `이 계정의 번호가 ${phones.length}개라 하나를 정할 수 없습니다 — 연결 화면을 끝까지 진행해 번호를 고르세요`,
      `numbers=${phones.length} chosen=none`,
    );
  }

  const platform = phone.platform_type && PLATFORM_RE.test(phone.platform_type) ? phone.platform_type : null;
  try {
    await repo.add({ kind: "connected", waba_id: waba, phone_number_id: phone.id, data: { event: body.event, platform_type: platform }, actor: CONNECT_ACTOR });
  } catch (err) {
    return fail(500, "record", "CRM 데이터베이스에 연결을 기록하지 못했습니다 — 다시 연결하세요", `db_error=${(err as Error)?.name ?? "Error"}`);
  }

  let subscribed = false;
  let subInfo = "subscribed=yes";
  try {
    subscribed = await g.subscribeApp(waba);
    if (!subscribed) subInfo = "subscribed=no reason=success-false";
  } catch (err) {
    subInfo = `subscribed=no ${err instanceof GraphError ? graphInfo(err) : `error=${(err as Error)?.name ?? "Error"}`}`;
  }
  if (subscribed) {
    try {
      await repo.add({ kind: "subscribed", waba_id: waba, phone_number_id: phone.id, data: { source: "wa-connect" }, actor: CONNECT_ACTOR });
    } catch (err) {
      subscribed = false;
      subInfo = `subscribed=unrecorded db_error=${(err as Error)?.name ?? "Error"}`;
    }
  }

  const phoneLast4 = last4(phone.display_phone_number);
  const name = cleanName(phone.verified_name);
  return {
    status: 200,
    json: { ok: true, phone_last4: phoneLast4, verified_name: name, subscribed },
    info: `step=done platform=${platform ?? "?"} ${subInfo}${grantInfo}`,
    note:
      `연결됨 — ${phoneLast4 ? `번호 끝 ${phoneLast4}` : "번호 확인됨"}${name ? ` · ${name}` : ""}${platform ? ` · ${platform}` : ""}` +
      (subscribed ? " · 앱 구독 됨" : " · 앱 구독 실패(나중에 sudo g9crm wa subscribe)") +
      (granted === null ? " · 허가 목록은 확인하지 못함(화면에서 고른 계정 그대로)" : ""),
    result: Buffer.from(`WA_WABA_ID=${waba}\nWA_PHONE_NUMBER_ID=${phone.id}\nWA_ACCESS_TOKEN=${token.reveal()}\n`, "utf8"),
  };
}

function writeAll(fd: number, buf: Buffer): void {
  let off = 0;
  while (off < buf.length) {
    const n = writeSync(fd, buf, off, buf.length - off);
    if (n <= 0) throw Object.assign(new Error("short write"), { code: "ESHORT" });
    off += n;
  }
}

/** The request path, or null when the target is not a parsable URL path. */
function requestPath(url: string | undefined): string | null {
  try {
    return new URL(url ?? "/", "http://connect.invalid").pathname;
  } catch {
    return null;
  }
}

/**
 * Serve the link until a connection succeeds (0), the third failure (1), the time limit or a signal (3).
 * Bad settings throw ConfigError before anything listens.
 */
export async function runConnectCommand(env: Readonly<Record<string, string | undefined>>, db: Db, opts: ConnectRunOptions): Promise<number> {
  const cfg = connectConfigFromEnv(env);
  if (!Number.isInteger(opts.timeoutMinutes) || opts.timeoutMinutes < 1 || opts.timeoutMinutes > CONNECT_MAX_TIMEOUT_MINUTES) {
    throw new ConfigError(`--timeout-minutes 는 1~${CONNECT_MAX_TIMEOUT_MINUTES} 사이 정수입니다`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) throw new ConfigError("--port 는 0~65535 사이 정수입니다");
  const host = opts.host ?? "127.0.0.1";
  if (!isLoopback(host)) throw new ConfigError(`연결 페이지는 127.0.0.1 에서만 엽니다(받은 값 ${JSON.stringify(host)}) — 앞의 caddy 가 /connect/ 를 넘깁니다`);
  checkResultFd(opts.resultFd);

  const log = opts.log;
  const repo = new WaOnboardingRepository(db);
  const link = randomBytes(32).toString("base64url");
  const finishPath = `${CONNECT_PATH}/${link}/finish`;
  const timeoutMs = opts.timeoutMs ?? opts.timeoutMinutes * 60_000;
  const lingerMs = opts.lingerMs ?? CONNECT_LINGER_MS;

  let phase: "open" | "used" | "burned" = "open";
  let busy = false;
  let failures = 0;
  let decided: number | null = null;
  let stopAsked: "timeout" | "signal" | null = null;
  let finished = false;
  let deadline = 0;
  let timer: NodeJS.Timeout | undefined;
  let lingerTimer: NodeJS.Timeout | undefined;
  let resolveRun!: (code: number) => void;
  const done = new Promise<number>((ok) => {
    resolveRun = ok;
  });

  const server: Server = createServer((req, res) => {
    void handle(req, res);
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = Date.now();
    const method = req.method ?? "?";
    let route = "[other]";
    const reply = (status: number, body: string, type: string, info = "", extra: Record<string, string> = {}) => {
      send(res, status, body, type, extra);
      log(`wa-connect ${method} ${route} ${status}${info ? ` ${info}` : ""} ms=${Date.now() - started}`);
    };
    const json = (status: number, value: Record<string, unknown>, info = "", extra: Record<string, string> = {}) =>
      reply(status, JSON.stringify(value), "application/json; charset=utf-8", info, extra);
    const gone = () => (phase === "used" ? "이 연결 주소는 이미 연결에 쓰였습니다." : "이 연결 주소는 세 번 실패해 닫혔습니다. VM 에서 sudo g9crm wa connect 를 다시 실행하세요.");
    try {
      const path = requestPath(req.url);
      const m = path === null ? null : /^\/connect\/([^/]+)(\/finish)?$/u.exec(path);
      if (!m) return reply(404, "not found", "text/plain; charset=utf-8");
      const finishRoute = m[2] !== undefined;
      const ours = LINK_RE.test(m[1]!) && safeEqual(m[1]!, link);
      route = `${CONNECT_PATH}/[${ours ? "link" : "wrong"}]${finishRoute ? "/finish" : ""}`;
      if (!ours) return reply(404, "not found", "text/plain; charset=utf-8");

      if (!finishRoute) {
        if (method !== "GET") return reply(405, "method not allowed", "text/plain; charset=utf-8", "", { Allow: "GET" });
        if (phase !== "open") return reply(410, gone(), "text/plain; charset=utf-8", `link=${phase}`);
        const nonce = randomBytes(18).toString("base64");
        const page = renderConnectPage({ appId: cfg.appId, configId: cfg.configId, graphVersion: cfg.graph.version, finishPath, nonce, deadline: kstMinute(deadline) });
        return reply(200, page, "text/html; charset=utf-8", "", { "Content-Security-Policy": connectCsp(nonce) });
      }

      if (method !== "POST") return reply(405, "method not allowed", "text/plain; charset=utf-8", "", { Allow: "POST" });
      if (phase !== "open") return json(410, { ok: false, message: gone(), retry: false }, `link=${phase}`);
      if (req.headers.origin !== cfg.publicUrl) return json(403, { ok: false, message: "다른 주소에서 온 요청입니다." }, "reason=origin");
      const type = String(req.headers["content-type"] ?? "").toLowerCase().split(";")[0]!.trim();
      if (type !== "application/json") return json(415, { ok: false, message: "요청 형식이 JSON 이 아닙니다." });
      const declared = req.headers["content-length"];
      if (declared !== undefined) {
        if (!/^\d+$/u.test(declared)) return json(400, { ok: false, message: "요청 길이가 이상합니다." }, "reason=content-length");
        if (Number(declared) > CONNECT_MAX_BODY_BYTES) return json(413, { ok: false, message: "요청이 너무 큽니다." }, `declared=${declared}`, { Connection: "close" });
      }
      const raw = await readBody(req, CONNECT_MAX_BODY_BYTES);
      if (raw === "aborted") return;
      if (raw === "too-large") return json(413, { ok: false, message: "요청이 너무 큽니다." }, "reason=running-total", { Connection: "close" });
      if (finished || phase !== "open") return json(410, { ok: false, message: gone(), retry: false }, `link=${phase}`);
      if (busy) return json(409, { ok: false, message: "다른 연결 요청을 처리하는 중입니다. 잠시 뒤 결과를 확인하세요." }, "reason=busy");

      busy = true;
      let out: Outcome;
      try {
        const body = parseFinishBody(raw);
        out = typeof body === "string" ? { status: 400, json: { ok: false, message: body }, info: "step=body", note: body } : await exchangeAndRecord(cfg, repo, body);
      } catch (err) {
        out = { status: 500, json: { ok: false, message: "내부 오류입니다." }, info: `error=${(err as Error)?.name ?? "Error"}`, note: "내부 오류" };
      } finally {
        busy = false;
      }

      if (finished) {
        // stopped at once by a second signal while this finish ran: nothing is handed over
        out.result?.fill(0);
        return json(410, { ok: false, message: "VM 에서 연결 명령을 멈췄습니다.", retry: false }, "link=stopped");
      }
      const result = out.result;
      if (result) {
        let writeError: string | null = null;
        try {
          writeAll(opts.resultFd, result);
        } catch (err) {
          writeError = (err as NodeJS.ErrnoException)?.code ?? "write";
        } finally {
          result.fill(0);
        }
        if (writeError === null) {
          phase = "used";
          decided = EXIT_CONNECTED;
          json(200, out.json, out.info);
          log(out.note);
          after();
          return;
        }
        out = {
          status: 500,
          json: { ok: false, message: "연결 결과를 VM 명령에 넘기지 못했습니다 — 다시 연결하세요." },
          info: `step=result error=${writeError}`,
          note: "연결 결과를 VM 명령에 넘기지 못했습니다",
        };
      }

      failures += 1;
      const burn = failures >= CONNECT_MAX_FAILURES;
      if (burn) {
        phase = "burned";
        decided = EXIT_FAILED;
      }
      json(out.status, { ...out.json, retry: !burn }, `${out.info} failures=${failures}/${CONNECT_MAX_FAILURES}`);
      log(`연결 실패(${failures}/${CONNECT_MAX_FAILURES}): ${out.note}`);
      if (burn) log("세 번 실패해 이 연결 주소를 닫습니다. 다시 하려면 sudo g9crm wa connect 를 실행하세요.");
      after();
    } catch (err) {
      if (!res.headersSent) reply(500, "error", "text/plain; charset=utf-8", `error=${(err as Error)?.name ?? "Error"}`);
    }
  }

  /** After a finish settled: linger when decided, honour a stop asked for meanwhile. */
  function after(): void {
    if (finished) return;
    if (decided !== null) {
      if (stopAsked) return end(decided);
      clearTimeout(timer);
      lingerTimer = setTimeout(() => end(decided!), lingerMs);
      return;
    }
    if (stopAsked) stopped(stopAsked);
  }

  function stopped(reason: "timeout" | "signal"): void {
    log(reason === "timeout" ? "시간이 다 됐습니다 — 연결하지 않았습니다. 다시 하려면 sudo g9crm wa connect 를 실행하세요." : "멈췄습니다 — 연결하지 않았습니다.");
    end(EXIT_STOPPED);
  }

  function stop(reason: "timeout" | "signal"): void {
    if (finished) return;
    if (decided !== null) return end(decided);
    if (busy && !stopAsked) {
      stopAsked = reason;
      log(`${reason === "timeout" ? "시간이 다 됐지만" : "멈춤 요청 —"} 처리 중인 연결이 끝날 때까지 기다립니다(바로 멈추려면 Ctrl+C 를 한 번 더).`);
      return;
    }
    stopped(reason);
  }

  const onSignal = () => stop("signal");
  const onAbort = () => stop("signal");

  function end(code: number): void {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    clearTimeout(lingerTimer);
    if (opts.handleSignals !== false) {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    }
    opts.signal?.removeEventListener("abort", onAbort);
    // idle keep-alive sockets close now; a reply just written gets a moment to flush before the rest are cut
    server.close(() => resolveRun(code));
    setTimeout(() => server.closeAllConnections(), 250);
  }

  await new Promise<void>((resolve, reject) => {
    const failed = (err: NodeJS.ErrnoException) => reject(err.code === "EADDRINUSE" ? new Error(`포트 ${opts.port} 를 이미 쓰고 있습니다 — 다른 sudo g9crm wa connect 가 실행 중인지 확인하세요`) : err);
    server.once("error", failed);
    server.listen(opts.port, host, () => {
      server.off("error", failed);
      resolve();
    });
  });
  server.on("error", (err) => {
    log(`연결 페이지 서버 오류(${err.name}) — 멈춥니다.`);
    end(EXIT_FAILED);
  });

  deadline = Date.now() + timeoutMs;
  timer = setTimeout(() => stop("timeout"), timeoutMs);
  if (opts.handleSignals !== false) {
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);
  }

  const minutes = Math.max(1, Math.round(timeoutMs / 60_000));
  log(`WhatsApp Business 앱 연결 — 1회용 주소(${kstMinute(deadline)} 까지, ${minutes}분):`);
  log(`  ${cfg.publicUrl}${CONNECT_PATH}/${link}`);
  log("  1) 비즈니스 포트폴리오를 관리하는 Facebook 계정으로 로그인한 PC 브라우저에서 위 주소를 엽니다.");
  log("  2) [연결 시작] → Meta 창에서 '기존 WhatsApp Business 앱 연결'을 고르고 안내대로 진행합니다.");
  log("  3) 휴대폰의 WhatsApp Business 앱에 온 안내에서 연결을 확인하고 채팅 기록 공유에 동의합니다.");
  log("  주소는 다른 사람에게 보내지 마세요. 끝나면 여기에 결과가 나옵니다. 멈추려면 Ctrl+C.");
  opts.onListening?.({ port: (server.address() as AddressInfo).port });
  if (opts.signal?.aborted) stop("signal");
  else opts.signal?.addEventListener("abort", onAbort, { once: true });

  return done;
}
