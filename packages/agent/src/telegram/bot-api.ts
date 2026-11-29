/**
 * The Telegram Bot API calls of the receive path (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md §3, §6). Nothing here sends
 * a Telegram message: sending stays off (TG_SEND_ENABLED=false) and this client has no send, copy, forward, read-mark
 * or delete method at all.
 *
 *   getMe                   POST /bot<token>/getMe                   the bot: username, Business Mode on or not
 *   getWebhookInfo          POST /bot<token>/getWebhookInfo          url, pending updates, Telegram's last delivery error
 *   setWebhook              POST /bot<token>/setWebhook              url, secret_token, allowed_updates, max_connections
 *   deleteWebhook           POST /bot<token>/deleteWebhook           drop_pending_updates false: updates are never dropped
 *   getBusinessConnection   POST /bot<token>/getBusinessConnection   a connection the worker has not seen yet (cache miss)
 *   getFile                 POST /bot<token>/getFile                 an attachment's file_path (files up to 20 MB)
 *   downloadFile            GET  /file/bot<token>/<file_path>        the attachment's bytes, read with a running cap
 *
 * The token is in the URL PATH (Telegram's design), so a URL of this API is never put into an error, a log line, a
 * database row or a return value. Errors carry a kind, the HTTP status, Telegram's error_code and retry_after, and
 * Telegram's description with the token (the whole token, not only its secret part), every URL, the base and the
 * call's own values (secret_token, file id, file path, connection id) removed, cut to 200 characters; a network failure
 * carries only the error's class name and the error codes under it ("TypeError · ETIMEDOUT/ENETUNREACH" - fetch's
 * message and cause text can hold the URL, so they are never shown). Replies are read with a running size cap (1 MiB
 * for JSON, the caller's cap for a file) and redirects are refused (one would carry the token elsewhere).
 *
 * With `retryDelaysMs` (the token commands of telegram/cli.ts: 1.5 s, then 3 s), a call that never got an answer -
 * fetch threw before our own timeout - is made again, for the calls that are safe to repeat (all of this client's: they
 * read, or set the same value again). A timeout, an HTTP error or Telegram's refusal is not repeated here.
 */
import { TgBotUser, TgBusinessConnection, TgFileInfo, TgWebhookInfo } from "@crm/contracts";
import type { z } from "zod";
import type { Secret } from "../whatsapp/config.js";
import { DEFAULT_TG_API_BASE, normalizeTgApiBase, TG_BOT_TOKEN_RE, TG_SECRET_RE } from "./config.js";

export const TG_API_TIMEOUT_MS = 15_000;
export const TG_DOWNLOAD_TIMEOUT_MS = 60_000;
export const TG_MAX_RESPONSE_BYTES = 1024 * 1024;
/** getFile serves files up to 20 MB; larger attachments stay on Telegram (media status too_large). */
export const TG_FILE_MAX_BYTES = 20 * 1024 * 1024;
/** Receive-only Business mode: bot-direct `message` updates are not subscribed in 0.9.0. */
export const TG_ALLOWED_UPDATES: readonly string[] = ["business_connection", "business_message", "edited_business_message", "deleted_business_messages"];
/** Few parallel deliveries: they protect the VM behind the relay and keep the order close to update_id. */
export const TG_MAX_CONNECTIONS = 4;
/** Longest error message (Telegram's description included). */
export const TG_ERROR_MAX = 200;
/** Waits before the second and third try of a call that got no answer (the token commands use them). */
export const TG_RETRY_DELAYS_MS: readonly number[] = [1_500, 3_000];
/** Calls that may be made again after a failure with no answer: they read, or set the same value again. */
export const TG_RETRY_SAFE: ReadonlySet<string> = new Set(["getMe", "getWebhookInfo", "setWebhook", "deleteWebhook", "getBusinessConnection", "getFile"]);

/**
 * AUTH = the token is wrong or revoked (401, 404 on the bot path) or the call is forbidden (403); RATE = 429 (see
 * retryAfter); INPUT = 400 and other 4xx (a refused value; also a bad TG_API_BASE or token shape); CONFLICT = 409;
 * NETWORK = no response (refused, reset, timed out); PROTOCOL = a reply that is not the Bot API's shape; TOO_LARGE =
 * a reply or file over its cap; SERVER = 5xx.
 */
export type TgApiErrorKind = "AUTH" | "RATE" | "INPUT" | "CONFLICT" | "NETWORK" | "PROTOCOL" | "TOO_LARGE" | "SERVER";

export class TgApiError extends Error {
  override name = "TgApiError";
  constructor(
    readonly kind: TgApiErrorKind,
    message: string,
    /** HTTP status; 0 = no response. */
    readonly status = 0,
    /** Telegram's error_code, when the reply had one. */
    readonly code: number | null = null,
    /** Seconds Telegram asks to wait (429 parameters.retry_after). */
    readonly retryAfter: number | null = null,
  ) {
    super(message);
  }
}

/** The calls the worker makes; tests substitute it. */
export interface TgBotApiLike {
  getMe(): Promise<TgBotUser>;
  getWebhookInfo(): Promise<TgWebhookInfo>;
  getBusinessConnection(id: string): Promise<TgBusinessConnection>;
  getFile(fileId: string): Promise<TgFileInfo>;
  downloadFile(filePath: string, maxBytes?: number): Promise<Uint8Array>;
}

export interface TgBotApiOptions {
  /** https://api.telegram.org (TG_API_BASE; tests: a loopback http server). */
  base?: string;
  token: Secret;
  /** Per Bot API call (default 15 s). */
  timeoutMs?: number;
  /** Per file download (default 60 s). */
  downloadTimeoutMs?: number;
  /** Waits before each repeat of a TG_RETRY_SAFE call that got no answer (default none: one try). */
  retryDelaysMs?: readonly number[];
  fetchImpl?: typeof fetch;
}

export interface TgSetWebhook {
  /** https://<CRM_PUBLIC_URL>/webhooks/telegram */
  url: string;
  secret_token: Secret;
  allowed_updates?: readonly string[];
  max_connections?: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Telegram file paths ("photos/file_12.jpg", "documents/file_3.pdf"): plain segments, never "." or "..". */
const FILE_PATH_RE = /^[A-Za-z0-9_.-]{1,128}(?:\/[A-Za-z0-9_.-]{1,128}){0,4}$/u;
/** Ids Telegram hands out (file ids, business connection ids): printable, no spaces. */
const OPAQUE_ID_RE = /^[\x21-\x7e]{1,512}$/u;

/** One line, at most `max` code points. */
const cut = (s: string, max: number): string => Array.from(s.replace(/\s+/gu, " ").trim()).slice(0, max).join("").trim();

/**
 * `s` (Telegram's description, an error text) without the given values (longest first), any bot token, any URL or
 * api.telegram.org mention, and other long token-like runs; one line, at most 200 characters.
 */
export function redactTg(s: string, secrets: readonly string[] = []): string {
  let t = s;
  for (const x of [...secrets].filter((v) => v.length >= 4).sort((a, b) => b.length - a.length)) t = t.split(x).join("[…]");
  t = t
    .replace(/[0-9]{5,16}:[A-Za-z0-9_-]{20,}/gu, "[…]")
    .replace(/[a-z][a-z0-9+.-]{1,20}:\/\/\S*/giu, "[url]")
    .replace(/\S*api\.telegram\.org\S*/giu, "[url]")
    .replace(/[A-Za-z0-9_|-]{32,}/gu, "[…]");
  return cut(t, TG_ERROR_MAX);
}

/** An error's class name for a message ("TypeError", "AbortError"), never its text. */
const className = (err: unknown): string => {
  const n = (err as { name?: unknown } | null)?.name;
  return typeof n === "string" && /^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(n) ? n : "Error";
};

/**
 * The error codes under a failed fetch, at most three: its cause's code and, for an AggregateError (one error per
 * address tried), each one's - "ETIMEDOUT/ENETUNREACH", "ENOTFOUND", "UND_ERR_SOCKET". Codes only: never a message,
 * an address or the URL. "" when there is none.
 */
export function networkCauseCodes(err: unknown): string {
  const codes: string[] = [];
  const add = (e: unknown) => {
    const c = (e as { code?: unknown } | null)?.code;
    if (typeof c === "string" && /^[A-Z][A-Z0-9_]{1,40}$/u.test(c) && !codes.includes(c)) codes.push(c);
  };
  const cause = (err as { cause?: unknown } | null)?.cause;
  add(cause);
  const each = (cause as { errors?: unknown } | null)?.errors;
  if (Array.isArray(each)) for (const e of each) add(e);
  if (!codes.length) add((cause as { cause?: unknown } | null)?.cause);
  return codes.slice(0, 3).join("/");
}

/** "TypeError · ETIMEDOUT/ENETUNREACH" (or the class name alone). */
const failureOf = (err: unknown): string => {
  const codes = networkCauseCodes(err);
  return codes ? `${className(err)} · ${codes}` : className(err);
};

/** Failures where fetch threw before our timeout: no answer came, so a TG_RETRY_SAFE call may be made again. */
const UNANSWERED = new WeakSet<TgApiError>();
const unanswered = (e: TgApiError): TgApiError => (UNANSWERED.add(e), e);
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** HTTP status or Telegram error_code → kind (the bot path: 401 and 404 mean the token is wrong). */
function kindOf(code: number): TgApiErrorKind {
  if (code === 401 || code === 403 || code === 404) return "AUTH";
  if (code === 429) return "RATE";
  if (code === 409) return "CONFLICT";
  if (code >= 500) return "SERVER";
  return "INPUT";
}

/** The body bytes, reading at most `max` (one byte more cancels the stream: TOO_LARGE). */
async function readCapped(res: Response, max: number, what: string): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new TgApiError("TOO_LARGE", `${what} — 상한 ${max} 바이트를 넘습니다`, res.status);
    }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
  }
  return Buffer.concat(chunks, size);
}

export class TgBotApi implements TgBotApiLike {
  readonly base: string;
  readonly #token: Secret;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;
  readonly #downloadTimeoutMs: number;
  readonly #retryDelaysMs: readonly number[];

  constructor(opts: TgBotApiOptions) {
    const base = normalizeTgApiBase(opts.base ?? DEFAULT_TG_API_BASE);
    if (base === null) throw new TgApiError("INPUT", "TG_API_BASE 는 https 주소여야 합니다(시험용 127.0.0.1 만 http · 계정 · 쿼리 없이)");
    if (!TG_BOT_TOKEN_RE.test(opts.token.reveal())) throw new TgApiError("INPUT", "TG_BOT_TOKEN 이 봇 토큰 형식이 아닙니다(@BotFather 의 <숫자>:<문자>)");
    this.base = base;
    this.#token = opts.token;
    this.#fetch = opts.fetchImpl ?? fetch;
    this.#timeoutMs = opts.timeoutMs ?? TG_API_TIMEOUT_MS;
    this.#downloadTimeoutMs = opts.downloadTimeoutMs ?? TG_DOWNLOAD_TIMEOUT_MS;
    this.#retryDelaysMs = (opts.retryDelaysMs ?? []).filter((ms) => Number.isFinite(ms) && ms >= 0);
  }

  async getMe(): Promise<TgBotUser> {
    return this.#parse("getMe", TgBotUser, await this.#call("getMe", {}));
  }

  async getWebhookInfo(): Promise<TgWebhookInfo> {
    return this.#parse("getWebhookInfo", TgWebhookInfo, await this.#call("getWebhookInfo", {}));
  }

  /** Point the bot's updates at our webhook. Pending updates are kept (drop_pending_updates false). True when Telegram took it. */
  async setWebhook(opts: TgSetWebhook): Promise<boolean> {
    let url: URL;
    try {
      url = new URL(opts.url);
    } catch {
      throw new TgApiError("INPUT", "웹훅 주소가 주소가 아닙니다");
    }
    if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new TgApiError("INPUT", "웹훅 주소는 계정 · # 없는 https 주소여야 합니다");
    const secret = opts.secret_token.reveal();
    if (!TG_SECRET_RE.test(secret)) throw new TgApiError("INPUT", "TG_WEBHOOK_SECRET 형식이 아닙니다(A-Z a-z 0-9 _ - 32~256자)");
    const maxConnections = opts.max_connections ?? TG_MAX_CONNECTIONS;
    if (!Number.isInteger(maxConnections) || maxConnections < 1 || maxConnections > 100) throw new TgApiError("INPUT", "max_connections 는 1~100 입니다");
    const result = await this.#call(
      "setWebhook",
      { url: opts.url, secret_token: secret, allowed_updates: [...(opts.allowed_updates ?? TG_ALLOWED_UPDATES)], max_connections: maxConnections, drop_pending_updates: false },
      [secret],
    );
    return result === true;
  }

  /** Stop the webhook; updates not delivered yet stay with Telegram (drop_pending_updates false). */
  async deleteWebhook(): Promise<boolean> {
    return (await this.#call("deleteWebhook", { drop_pending_updates: false })) === true;
  }

  async getBusinessConnection(id: string): Promise<TgBusinessConnection> {
    if (!OPAQUE_ID_RE.test(id)) throw new TgApiError("INPUT", "business_connection_id 형식이 아닙니다");
    return this.#parse("getBusinessConnection", TgBusinessConnection, await this.#call("getBusinessConnection", { business_connection_id: id }, [id]));
  }

  /** The attachment's file_path (valid for at least an hour; useless without the token, never stored). */
  async getFile(fileId: string): Promise<TgFileInfo> {
    if (!OPAQUE_ID_RE.test(fileId)) throw new TgApiError("INPUT", "file_id 형식이 아닙니다");
    return this.#parse("getFile", TgFileInfo, await this.#call("getFile", { file_id: fileId }, [fileId]));
  }

  /** The bytes of a getFile result, at most `maxBytes` (one byte more: TOO_LARGE, the transfer is cancelled). */
  async downloadFile(filePath: string, maxBytes: number = TG_FILE_MAX_BYTES): Promise<Uint8Array> {
    if (!FILE_PATH_RE.test(filePath) || filePath.split("/").some((p) => p === "." || p === "..")) throw new TgApiError("PROTOCOL", "getFile 의 file_path 형식이 다릅니다");
    if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new TgApiError("INPUT", "파일 상한이 잘못됐습니다");
    const ctl = new AbortController();
    const seconds = Math.round(this.#downloadTimeoutMs / 1000);
    const timer = setTimeout(() => ctl.abort(), this.#downloadTimeoutMs);
    try {
      let res: Response;
      try {
        res = await this.#fetch(`${this.base}/file/bot${this.#token.reveal()}/${filePath}`, { method: "GET", signal: ctl.signal, redirect: "error" });
      } catch (err) {
        if (ctl.signal.aborted) throw new TgApiError("NETWORK", `Telegram 파일 받기 응답 없음(${seconds}초)`);
        throw new TgApiError("NETWORK", `Telegram 파일 서버에 닿지 못했습니다(${failureOf(err)})`);
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        // the file path expired (it lives at least an hour): getFile again
        const kind: TgApiErrorKind = res.status === 404 ? "INPUT" : kindOf(res.status);
        throw new TgApiError(kind, `Telegram 파일 받기 HTTP ${res.status}`, res.status, null);
      }
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw new TgApiError("TOO_LARGE", `Telegram 파일이 상한(${maxBytes} 바이트)을 넘습니다`, res.status);
      }
      try {
        return new Uint8Array(await readCapped(res, maxBytes, "Telegram 파일"));
      } catch (err) {
        if (err instanceof TgApiError) throw err;
        if (ctl.signal.aborted) throw new TgApiError("NETWORK", `Telegram 파일 받기 응답 없음(${seconds}초)`, res.status);
        throw new TgApiError("NETWORK", `Telegram 파일을 끝까지 받지 못했습니다(${failureOf(err)})`, res.status);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Values no error may show: the token (whole and its secret part), the base and the call's own values. */
  #secrets(extra: readonly string[]): string[] {
    const token = this.#token.reveal();
    return [token, token.slice(token.indexOf(":") + 1), this.base, ...extra];
  }

  #parse<T extends z.ZodType>(method: string, schema: T, value: unknown): z.infer<T> {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new TgApiError("PROTOCOL", `Telegram ${method} 응답 형식이 다릅니다`, 200);
    return parsed.data as z.infer<T>;
  }

  /** One Bot API call; a TG_RETRY_SAFE one that got no answer is made again after each of `retryDelaysMs`. */
  async #call(method: string, params: Record<string, unknown>, extra: readonly string[] = []): Promise<unknown> {
    const delays = TG_RETRY_SAFE.has(method) ? this.#retryDelaysMs : [];
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#callOnce(method, params, extra, attempt > 0 && attempt === delays.length ? attempt + 1 : 0);
      } catch (err) {
        if (!(err instanceof TgApiError) || !UNANSWERED.has(err) || attempt >= delays.length) throw err;
        await sleep(delays[attempt]!);
      }
    }
  }

  /** `tries` > 0: the last of that many tries, said in a failure with no answer. */
  async #callOnce(method: string, params: Record<string, unknown>, extra: readonly string[], tries: number): Promise<unknown> {
    const secrets = this.#secrets(extra);
    const seconds = Math.round(this.#timeoutMs / 1000);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.#timeoutMs);
    let res: Response;
    let text: string;
    try {
      try {
        res = await this.#fetch(`${this.base}/bot${this.#token.reveal()}/${method}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(params),
          signal: ctl.signal,
          redirect: "error",
        });
      } catch (err) {
        if (ctl.signal.aborted) throw new TgApiError("NETWORK", `Telegram Bot API 응답 없음(${method} · ${seconds}초)`);
        throw unanswered(new TgApiError("NETWORK", `Telegram Bot API 에 닿지 못했습니다(${method} · ${failureOf(err)}${tries ? ` · ${tries}번 시도` : ""})`));
      }
      try {
        const declared = Number(res.headers.get("content-length") ?? 0);
        if (declared > TG_MAX_RESPONSE_BYTES) {
          await res.body?.cancel().catch(() => {});
          throw new TgApiError("TOO_LARGE", `Telegram ${method} 응답이 너무 큽니다`, res.status);
        }
        text = (await readCapped(res, TG_MAX_RESPONSE_BYTES, `Telegram ${method} 응답`)).toString("utf8");
      } catch (err) {
        if (err instanceof TgApiError) throw err;
        if (ctl.signal.aborted) throw new TgApiError("NETWORK", `Telegram Bot API 응답 없음(${method} · ${seconds}초)`, res.status);
        throw new TgApiError("NETWORK", `Telegram ${method} 응답을 읽지 못했습니다(${className(err)})`, res.status);
      }
    } finally {
      clearTimeout(timer);
    }
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (isObject(body) && body.ok === true) {
      if (!("result" in body)) throw new TgApiError("PROTOCOL", `Telegram ${method} 응답에 result 가 없습니다`, res.status);
      return body.result;
    }
    if (isObject(body) && body.ok === false) {
      const code = typeof body.error_code === "number" && Number.isInteger(body.error_code) ? body.error_code : null;
      const description = typeof body.description === "string" ? redactTg(body.description, secrets) : "";
      const p = isObject(body.parameters) ? body.parameters : null;
      const retry = typeof p?.retry_after === "number" && Number.isFinite(p.retry_after) && p.retry_after >= 0 ? Math.ceil(p.retry_after) : null;
      const shown = code ?? res.status;
      throw new TgApiError(kindOf(shown), cut(`Telegram ${method} ${shown}${description ? ` — ${description}` : ""}`, TG_ERROR_MAX), res.status, code, retry);
    }
    if (!res.ok) throw new TgApiError(kindOf(res.status), `Telegram ${method} HTTP ${res.status}`, res.status);
    throw new TgApiError("PROTOCOL", `Telegram ${method} 응답이 Bot API 형식이 아닙니다`, res.status);
  }
}
