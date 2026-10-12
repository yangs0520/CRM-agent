/**
 * The CRM side of the WhatsApp hand-off with the G9 web platform (PRD §3 D22, transfer X6): two signed calls to the web
 * functions (https://asia-northeast3-<project>.cloudfunctions.net), fetch only, no SDK.
 *
 *   GET  <base>/postOutbox?site=<site>   -> {kind: "g9-post-outbox/1", siteId, posts: [{id, siteId, releaseId, url, title,
 *                                            description, caption?, imageUrl?, createdAt}]}  (status handoff, oldest first, ≤ 50)
 *   POST <base>/postResult               <- {siteId, postId, status: accepted|sent|skipped|failed, recipients?, note?}
 *
 * Both are signed with CRM_WEBHOOK_SECRET (web/signature.ts). What goes out is the site id and, for a result, the post id,
 * a status, a recipient COUNT and a short note - never a number, a name or any other customer data. Every attempt has a
 * 10 s timeout; network errors, 408, 429 and 5xx are retried (default after 0.5 s and 1.5 s, like the GCS client). On
 * postResult, 404 (unknown post) and 409 (not waiting) are outcomes the caller decides on, not errors - a 409 can also
 * answer a retry whose first attempt got through with its answer lost. Errors carry the
 * operation and the HTTP status only - never the secret, a header or a response body.
 */
import { ConfigError, type Secret } from "../whatsapp/config.js";
import { signWebRequest, WEB_SIGNATURE_HEADER } from "./signature.js";

export const WEB_OUTBOX_KIND = "g9-post-outbox/1";
/** The only site today. */
export const DEFAULT_WEB_SITE = "g9-promo";
/** Site ids as the web platform names them; kept to characters a query string carries unchanged (signed as is). */
export const WEB_SITE_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
/** The web caps a post id at 60 characters. */
export const WEB_POST_ID_RE = /^[^\u0000-\u001f\u007f/]{1,60}$/u;
export const WEB_RESULT_STATUSES = ["accepted", "sent", "skipped", "failed"] as const;
export type WebResultStatus = (typeof WEB_RESULT_STATUSES)[number];
/** The web keeps 300 characters of a note. */
export const MAX_RESULT_NOTE = 300;
const MAX_OUTBOX_POSTS = 50;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export class WebClientError extends Error {
  override name = "WebClientError";
  constructor(
    readonly op: "outbox" | "result",
    /** HTTP status; 0 = no response (network error or timeout). */
    readonly status: number,
  ) {
    super(`web ${op}: ${status ? `HTTP ${status}` : "no response"}`);
  }
}

/** One WhatsApp post the web platform handed to the CRM (optional fields as ""). */
export interface WebPost {
  id: string;
  siteId: string;
  releaseId: string;
  url: string;
  title: string;
  description: string;
  caption: string;
  imageUrl: string;
  createdAt: string;
}

export interface WebOutbox {
  siteId: string;
  posts: WebPost[];
  /** Entries left out because they did not have the contract's shape. */
  invalid: number;
}

export interface WebResult {
  siteId: string;
  postId: string;
  status: WebResultStatus;
  /** A count of recipients only. */
  recipients?: number;
  note?: string;
}

/** How the web answered a result: taken, 404 unknown post, or 409 not waiting (web/handoff.ts decides what each means). */
export type WebResultOutcome = "ok" | "not-found" | "not-waiting";

/** The two calls the hand-off makes (tests may substitute them). */
export interface WebOutboxClient {
  fetchOutbox(siteId: string): Promise<WebOutbox>;
  reportResult(result: WebResult): Promise<WebResultOutcome>;
}

/**
 * The base URL of the web functions: https anywhere, http only on a loopback address (the emulator and test doubles),
 * no credentials, query or fragment; trailing slashes dropped.
 */
export function webFunctionsBase(value: string | undefined, name = "CRM_WEB_FUNCTIONS_URL"): string {
  const raw = (value ?? "").trim();
  if (!raw) throw new ConfigError(`${name} is not set`);
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ConfigError(`${name} is not a URL`);
  }
  const loopback = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new ConfigError(`${name} must be https (or http on 127.0.0.1)`);
  if (u.username || u.password || u.search || u.hash) throw new ConfigError(`${name} must be a plain base address (no credentials, query or fragment)`);
  return `${u.origin}${u.pathname.replace(/\/+$/u, "")}`;
}

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);

/** A post as the contract defines it, or null; optional strings default to "". */
export function parseWebPost(raw: unknown, siteId: string): WebPost | null {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!r) return null;
  const id = text(r.id, 60);
  if (!id || !WEB_POST_ID_RE.test(id) || r.siteId !== siteId) return null;
  const url = text(r.url, 4000);
  const title = text(r.title, 2000);
  const releaseId = text(r.releaseId, 200);
  const createdAt = text(r.createdAt, 64);
  if (url === null || title === null || releaseId === null || createdAt === null) return null;
  const optional = (v: unknown, max: number): string | null => (v === undefined || v === null ? "" : text(v, max));
  const description = optional(r.description, 4000);
  const caption = optional(r.caption, 4000);
  const imageUrl = optional(r.imageUrl, 4000);
  if (description === null || caption === null || imageUrl === null) return null;
  return { id, siteId, releaseId, url, title, description, caption, imageUrl, createdAt };
}

export interface WebClientOptions {
  /** The functions' base URL (webFunctionsBase). */
  baseUrl: string;
  secret: Secret;
  fetch?: typeof fetch;
  /** Per attempt (default 10 s). */
  timeoutMs?: number;
  /** Waits between attempts on network errors, 408, 429 and 5xx (default 0.5 s, 1.5 s: three attempts). */
  retryDelaysMs?: readonly number[];
  /** Unix seconds for the signature (tests). */
  now?: () => number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const retryable = (status: number) => status === 0 || status === 408 || status === 429 || status >= 500;

export class WebFunctionsClient implements WebOutboxClient {
  private readonly base: string;
  private readonly doFetch: typeof fetch;

  constructor(private readonly opts: WebClientOptions) {
    this.base = webFunctionsBase(opts.baseUrl, "baseUrl");
    this.doFetch = opts.fetch ?? fetch;
  }

  /** One signed call with retries; returns the final response (any status) - the caller decides what it means. */
  private async call(op: "outbox" | "result", method: "GET" | "POST", pathWithQuery: string, body: string): Promise<{ status: number; text: string }> {
    const delays = this.opts.retryDelaysMs ?? [500, 1500];
    for (let attempt = 0; ; attempt += 1) {
      const t = this.opts.now ? this.opts.now() : Math.floor(Date.now() / 1000);
      const headers: Record<string, string> = { [WEB_SIGNATURE_HEADER]: signWebRequest(this.opts.secret.reveal(), method, pathWithQuery, body, t), Accept: "application/json" };
      if (method === "POST") headers["Content-Type"] = "application/json; charset=utf-8";
      let status = 0;
      let res: Response | null = null;
      try {
        res = await this.doFetch(`${this.base}/${pathWithQuery}`, { method, headers, ...(method === "POST" ? { body } : {}), redirect: "error", signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000) });
        status = res.status;
      } catch {
        status = 0;
      }
      if (res && !retryable(status)) {
        const declared = Number(res.headers.get("content-length") ?? 0);
        if (declared > MAX_RESPONSE_BYTES) {
          await res.body?.cancel().catch(() => {});
          throw new WebClientError(op, status);
        }
        const answer = await res.text().catch(() => null);
        if (answer === null || Buffer.byteLength(answer, "utf8") > MAX_RESPONSE_BYTES) throw new WebClientError(op, status);
        return { status, text: answer };
      }
      await res?.body?.cancel().catch(() => {});
      if (attempt < delays.length) {
        await sleep(delays[attempt]!);
        continue;
      }
      throw new WebClientError(op, status);
    }
  }

  /** WhatsApp posts waiting for the CRM (status handoff, oldest first); malformed entries are counted and left out. */
  async fetchOutbox(siteId: string): Promise<WebOutbox> {
    if (!WEB_SITE_RE.test(siteId)) throw new RangeError("invalid site id");
    const { status, text: body } = await this.call("outbox", "GET", `postOutbox?site=${siteId}`, "");
    if (status !== 200) throw new WebClientError("outbox", status);
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new WebClientError("outbox", status);
    }
    const r = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    if (!r || r.kind !== WEB_OUTBOX_KIND || r.siteId !== siteId || !Array.isArray(r.posts)) throw new WebClientError("outbox", status);
    const posts: WebPost[] = [];
    let invalid = 0;
    const seen = new Set<string>();
    for (const raw of r.posts.slice(0, MAX_OUTBOX_POSTS)) {
      const p = parseWebPost(raw, siteId);
      if (!p || seen.has(p.id)) invalid += 1;
      else {
        seen.add(p.id);
        posts.push(p);
      }
    }
    return { siteId, posts, invalid: invalid + Math.max(0, r.posts.length - MAX_OUTBOX_POSTS) };
  }

  /** Report what the CRM did with a post; 404 and 409 come back as outcomes, not errors. */
  async reportResult(result: WebResult): Promise<WebResultOutcome> {
    if (!WEB_SITE_RE.test(result.siteId) || !WEB_POST_ID_RE.test(result.postId)) throw new RangeError("invalid site or post id");
    if (!(WEB_RESULT_STATUSES as readonly string[]).includes(result.status)) throw new RangeError("invalid result status");
    if (result.recipients !== undefined && !(Number.isInteger(result.recipients) && result.recipients >= 0)) throw new RangeError("recipients is a count");
    const payload: Record<string, unknown> = { siteId: result.siteId, postId: result.postId, status: result.status };
    if (result.recipients !== undefined) payload.recipients = result.recipients;
    if (result.note) payload.note = [...result.note].slice(0, MAX_RESULT_NOTE).join("");
    const { status } = await this.call("result", "POST", "postResult", JSON.stringify(payload));
    if (status === 200) return "ok";
    if (status === 404) return "not-found";
    if (status === 409) return "not-waiting";
    throw new WebClientError("result", status);
  }
}
