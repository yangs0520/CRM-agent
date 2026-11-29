/**
 * The dedicated screen's web API (kit 0.12.7, PRD R17 G안): https://g9-crm.web.app → Firebase Hosting (/api/** rewrite)
 * → Cloud Run g9-crm-api (caddy, /api/v1/* only) → Direct VPC egress → this listener on the CRM VM's internal address
 * (`crm cloud-sync --web <port>`, the same process as the bucket bridge).
 *
 * It answers the functions the Apps Script screen calls (Code.gs) with the same answers, so the one Index.html
 * runs on both paths: getState → state · submitRequest → requests · requestResult → result · getTest → test ·
 * getThumbs → thumbs · getThumbPack → thumb-pack · getMediaPreview → media-preview (kit 0.12.11 ②: a customer image's
 * screen copy - approvers and staff, never viewers), and me (who signed in, with what role).
 *
 *   - every call is POST with a JSON body (identifiers never ride in the address, so Cloud Run's request log holds
 *     paths and status codes only); answers are {value} or {error: {code, message}} with Cache-Control: no-store
 *   - the Firebase ID token (Authorization: Bearer) is checked first (cloud/web-auth.ts) - a bad one is answered 401
 *     before the database is asked anything; then the account's role (storage/web-users.ts, read on every call):
 *     not registered or turned off 403, viewers read only, staff never approve, reject, send at once ([보내기] - send_now,
 *     kit 0.12.11) or cancel a send
 *   - state: the state files as the bucket holds them after the bridge's last pass (StateMirror), the version being a
 *     hash of the content; requests: Code.gs's check (cloud/screen-request.ts) → requests/<id>.json in the bucket with
 *     the proved address as actor and via "web" → the loop is woken (the bridge handles it as any screen request and
 *     checks it again); result · test · thumbs · thumb-pack read the same bucket files Code.gs reads
 *
 * Kit 0.12.11 (owner 2026-10-26 ① "VM 보관 + 로그인 토큰"): [사진 페이지 승인] (STUDIO_APPROVE) is taken only from an
 * account that signed in with Google within `reauthMinutes` (CRM_WEB_REAUTH_MINUTES, default 30 - the token's
 * auth_time): an older sign-in is answered 401 {code: "reauth"} before anything is written, and the screen signs in again
 * and sends the same request once more. preview: the draft's preview page for an approver's [미리보기 열기] - read from the
 * database at that moment, never written to the bucket or a log.
 *
 * Kit 0.12.11 review (M1): [보내기 취소] (DISPATCH_CANCEL) is done here at once - the bridge reads requests only at the
 * start of a pass, which may come after the sender took the send. The bridge's own check and cancel (checkRequest ·
 * cancelRequest - DispatchApprovals.cancel by web:<address>); its claim is recorded finished in crm_cloud_requests
 * before requests/<id>.json is written, then the answer requests/<id>.done.json in the bridge's shape - the bridge skips
 * a request with its answer, and one whose answer it does not find is answered again from that claim, never applied.
 *
 * Logs carry the route, the status and a reason code - never a token, an address, an id or a body.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import type { Db } from "../storage/db.js";
import { CrmRepository } from "../storage/repository.js";
import { WebDraftRepository } from "../storage/web-drafts.js";
import { roleRefusal, webAccess, WebUserRepository, WEB_ROLE_NAME, type WebRole } from "../storage/web-users.js";
import { DispatchApprovals } from "../v6/approvals.js";
import type { ObjectStore } from "./gcs.js";
import { cancelRequest, checkRequest, STATE_FILES, type CloudDone } from "./bridge.js";
import { isPreviewIdx, MESSAGE_ID_RE, previewObjectName, PREVIEW_VIEWER_REFUSED } from "../messages/previews.js";
import { screenRequest } from "./screen-request.js";
import { bearerToken, TokenError, type VerifiedToken } from "./web-auth.js";

export const WEB_API_PREFIX = "/api/v1/";
export const WEB_ROUTES = ["me", "state", "requests", "result", "test", "thumbs", "thumb-pack", "preview", "media-preview"] as const;
export type WebRoute = (typeof WEB_ROUTES)[number];
export const MAX_WEB_BODY_BYTES = 64 * 1024;
/** Kit 0.12.11: [사진 페이지 승인] wants a Google sign-in this recent (CRM_WEB_REAUTH_MINUTES). */
export const REAUTH_MINUTES_DEFAULT = 30;
export const reauthText = (minutes: number): string => `사진 페이지 승인은 최근 ${minutes}분 안에 Google 계정으로 로그인한 승인자만 합니다 — 다시 로그인하세요`;
/** CRM_WEB_REAUTH_MINUTES (crm.env): 5-240, REAUTH_MINUTES_DEFAULT when unset; anything else throws naming the variable. */
export function reauthMinutesFromEnv(env: Readonly<Record<string, string | undefined>>): number {
  const raw = (env.CRM_WEB_REAUTH_MINUTES ?? "").trim();
  const n = raw ? Number(raw) : REAUTH_MINUTES_DEFAULT;
  if (!Number.isInteger(n) || n < 5 || n > 240) throw new RangeError(`invalid CRM_WEB_REAUTH_MINUTES ${JSON.stringify(raw.slice(0, 20))} (5-240)`);
  return n;
}
export const PREVIEW_ROLE_REFUSED = "미리보기는 승인자만 엽니다";
export const PREVIEW_NONE = "열 수 있는 미리보기가 없습니다 — 승인 대기 중인 고객 사진 페이지가 아니거나 미리보기 기간이 지났습니다";
const WEB_DRAFT_ID_RE = /^[0-9a-f]{32}$/;
/** The port the kit opens (8791 = the webhook caddy, 8792 = wa-connect, 8793 = tg-webhook, 8765 = the admin screen). */
export const WEB_API_PORT = 8794;

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
/** Kit 0.12.11 review: who holds the claim of a [보내기 취소] the web API answered (crm_cloud_requests.claimed_by). */
export const WEB_API_CLAIM = "web-api";
const THUMB_JOB_RE = /^[0-9a-f]{32}$/;
const VIS_RE = /^[A-HJ-NPR-Z0-9]{8}$/;
const MAX_THUMB_PACK = 48;
const STATE_KEYS = Object.keys(STATE_FILES) as Array<keyof typeof STATE_FILES>;

/** The state files the dedicated screen serves: what the bucket holds after the bridge's last pass. */
export class StateMirror {
  private readonly files = new Map<string, { text: string; version: string; updated: string; size: number }>();

  constructor(private readonly store: Pick<ObjectStore, "getText"> | null = null) {}

  /** The bridge's copy (CloudBridgeOptions.mirror): the text it wrote, or found unchanged in the bucket. */
  set(name: string, text: string, updated = new Date().toISOString()): void {
    this.files.set(name, { text, version: createHash("sha256").update(text).digest("hex").slice(0, 24), updated, size: Buffer.byteLength(text, "utf8") });
  }

  /** A file before the first pass gave its copy: read from the bucket once (null = none yet, asked again next time). */
  async get(name: string): Promise<{ text: string; version: string; updated: string; size: number } | null> {
    const held = this.files.get(name);
    if (held || !this.store) return held ?? null;
    const text = await this.store.getText(name);
    if (text === null) return null;
    let at = "";
    try {
      const doc = JSON.parse(text) as { generated_at?: unknown };
      at = typeof doc.generated_at === "string" ? doc.generated_at : "";
    } catch {
      return null;
    }
    if (!this.files.has(name)) this.set(name, text, at);
    return this.files.get(name) ?? null;
  }
}

export interface WebApiOptions {
  verifier: { verify(token: string): Promise<VerifiedToken> };
  db: Db;
  /** CRM_CLOUD_APPROVERS (approvers on the dedicated screen without a row). */
  approvers: readonly string[];
  store: Pick<ObjectStore, "getText" | "putJson">;
  mirror: StateMirror;
  /** Wakes the cloud-sync loop after a request was written. */
  wake: () => void;
  kitVersion: string;
  /** The CRM bucket (shown on the screen's 요약, as Code.gs does). */
  bucket: string;
  now?: () => Date;
  log?: (line: string) => void;
  /** Request ids (tests). */
  newId?: () => string;
  /**
   * Slow down the 401 answers while bad tokens keep coming (ms per bad token beyond 20 a minute, at most 3 s, at most
   * 8 answers held at once - the rest go at once). Signed-in calls never wait. Default 100.
   */
  slowMsPerFailure?: number;
  /** Kit 0.12.11: STUDIO_APPROVE only from a Google sign-in this many minutes old at most (default 30). */
  reauthMinutes?: number;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** For the log line only. */
    readonly reason = code,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Bad-token answers held back at once (each holds a relay slot while it waits). */
const MAX_HELD = 8;
/** Lines of one status and reason written a minute before the rest are only counted. */
const LOG_LINES_PER_MINUTE = 5;

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const aborted = () => {
      if (!done) {
        done = true;
        reject(new HttpError(400, "aborted", "요청이 끊겼습니다"));
      }
    };
    // the relay or the browser may hang up while the token was being checked (no 'error' comes then)
    if (req.destroyed || req.readableAborted) {
      aborted();
      return;
    }
    req.on("data", (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > MAX_WEB_BODY_BYTES) {
        done = true;
        reject(new HttpError(413, "too_large", "요청이 너무 큽니다"));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!done) {
        done = true;
        resolve(Buffer.concat(chunks));
      }
    });
    req.on("error", (e) => {
      if (!done) {
        done = true;
        reject(e);
      }
    });
    req.on("close", aborted);
  });
}

/** The node:http handler of the web API. */
export function createWebApi(opts: WebApiOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? ((line: string) => console.error(line));
  const users = new WebUserRepository(opts.db);
  const drafts = new WebDraftRepository(opts.db);
  // kit 0.12.11 review (M1): [보내기 취소] at once, by the web API's clock (the VM's) - no approval is made here
  const approvals = new DispatchApprovals(new CrmRepository(opts.db), () => now().toISOString());
  const reauthMinutes = opts.reauthMinutes ?? REAUTH_MINUTES_DEFAULT;
  /** Bad tokens of the last minute (ms timestamps): their 401 answers slow down while they keep coming. */
  let failures: number[] = [];
  let held = 0;
  /** Log lines per status and reason in the current minute (the reasons are a fixed set of codes). */
  const lines = new Map<string, { start: number; count: number }>();

  const say = (route: string, status: number, reason: string) => {
    // a flood of bad calls writes a few lines a minute per reason, then one line saying how many were left out
    const t = now().getTime();
    const key = `${status}:${reason}`;
    let w = lines.get(key);
    let left = 0;
    if (!w || t - w.start >= 60_000) {
      // the first 5 and the line saying the rest are counted were written
      left = w ? Math.max(0, w.count - LOG_LINES_PER_MINUTE - 1) : 0;
      w = { start: t, count: 0 };
      lines.set(key, w);
    }
    w.count += 1;
    const note = left ? ` (${left} more like this in the minute before, not logged)` : "";
    if (w.count <= LOG_LINES_PER_MINUTE) log(`web-api route=${route} status=${status} reason=${reason}${note}`);
    else if (w.count === LOG_LINES_PER_MINUTE + 1) log(`web-api route=${route} status=${status} reason=${reason} (more like this this minute are counted, not logged)`);
  };

  const send = (req: IncomingMessage, res: ServerResponse, status: number, body: string) => {
    let data: Buffer = Buffer.from(body, "utf8");
    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      Vary: "Accept-Encoding",
    };
    if (data.length > 1024 && /\bgzip\b/u.test(String(req.headers["accept-encoding"] ?? ""))) {
      data = gzipSync(data);
      headers["Content-Encoding"] = "gzip";
    }
    headers["Content-Length"] = String(data.length);
    res.writeHead(status, headers);
    res.end(data);
  };
  const fail = (req: IncomingMessage, res: ServerResponse, route: string, e: HttpError) => {
    say(route, e.status, e.reason);
    send(req, res, e.status, JSON.stringify({ error: { code: e.code, message: e.message } }));
  };

  async function principal(req: IncomingMessage): Promise<{ email: string; role: WebRole; auth_time: number }> {
    const token = bearerToken(req.headers.authorization);
    if (!token) throw new HttpError(401, "unauthenticated", "로그인이 필요합니다", "no_token");
    let who: VerifiedToken;
    try {
      who = await opts.verifier.verify(token);
    } catch (err) {
      if (err instanceof TokenError) {
        if (err.code === "jwks_unavailable") throw new HttpError(503, "jwks_unavailable", err.message, err.reason);
        const t = now().getTime();
        // the last minute's, at most 200 (enough to reach the 3 s ceiling; a flood does not grow it)
        failures = failures.filter((x) => t - x < 60_000).slice(-199);
        failures.push(t);
        const slow = Math.min(3000, Math.max(0, failures.length - 20) * (opts.slowMsPerFailure ?? 100));
        if (slow > 0 && held < MAX_HELD) {
          held += 1;
          try {
            await sleep(slow);
          } finally {
            held -= 1;
          }
        }
        throw new HttpError(401, "invalid_token", err.message, err.reason);
      }
      throw err;
    }
    const access = webAccess(who.email, opts.approvers, await users.get(who.email));
    if (!access.ok) throw new HttpError(403, access.code, access.error);
    return { email: who.email, role: access.role, auth_time: who.auth_time };
  }

  async function stateAnswer(have: Record<string, unknown>, who: { email: string; role: WebRole }): Promise<string> {
    const files: Record<string, unknown> = {};
    const unchanged: string[] = [];
    const parts: string[] = [];
    for (const k of STATE_KEYS) {
      const f = await opts.mirror.get(STATE_FILES[k]);
      if (!f) {
        files[k] = null;
        parts.push(`${JSON.stringify(k)}:null`);
        continue;
      }
      files[k] = { generation: f.version, updated: f.updated, size: f.size };
      if (typeof have[k] === "string" && have[k] === f.version) {
        unchanged.push(k);
        parts.push(`${JSON.stringify(k)}:null`);
      } else {
        // the text as written (valid JSON - the mirror only holds what parsed)
        parts.push(`${JSON.stringify(k)}:${f.text}`);
      }
    }
    const meta = {
      account: who.email,
      role: who.role,
      role_name: WEB_ROLE_NAME[who.role],
      access: "web",
      gs_version: `web-${opts.kitVersion}`,
      bucket: opts.bucket,
      files,
      unchanged,
      errors: {},
      now: now().toISOString(),
    };
    return `{"value":{${parts.join(",")},${JSON.stringify(meta).slice(1, -1)}}}`;
  }

  /**
   * Kit 0.12.11 review (M1): a [보내기 취소] done now - the bridge's check of the request as written (its role from the
   * token's account) and its cancel; the claim recorded answered, so the bridge never applies the request (the answer
   * comes from the claim when it finds no done file). The answer as the bridge writes it.
   */
  async function cancelNow(req: Record<string, unknown>, who: { email: string; role: WebRole }): Promise<CloudDone> {
    const id = String(req.id);
    const checked = checkRequest(req, id, opts.approvers, new Map([[who.email, { role: who.role, active: true }]]));
    const error = checked.ok ? await cancelRequest(approvals, checked.request) : checked.error;
    const at = now().toISOString();
    await opts.db.query("INSERT INTO crm_cloud_requests (request_id, claimed_by, claimed_at, finished_at, ok, error) VALUES ($1, $2, $3, $3, $4, $5)", [
      id,
      WEB_API_CLAIM,
      at,
      error === null,
      error === null ? null : error.slice(0, 200),
    ]);
    say("requests", 200, error === null ? "cancel_done" : "cancel_refused");
    return { schema_version: 1, id, ok: error === null, ...(error === null ? {} : { error }), at };
  }

  async function bucketText(name: string): Promise<string> {
    const t = await opts.store.getText(name);
    if (t === null) return '{"value":null}';
    // the file as JSON (Code.gs JSON.parse); a file that does not parse is a VM fault, said as such
    try {
      JSON.parse(t);
    } catch {
      throw new HttpError(502, "bad_file", "VM 파일 형식 오류");
    }
    return `{"value":${t}}`;
  }

  async function route(name: WebRoute, body: Record<string, unknown>, who: { email: string; role: WebRole; auth_time: number }): Promise<{ status: number; body: string }> {
    const ok = (value: unknown) => ({ status: 200, body: JSON.stringify({ value }) });
    switch (name) {
      case "me":
        // kit 0.12.11: reauth_minutes - the screen signs in again before [사진 페이지 승인] when its sign-in is older
        return ok({ email: who.email, role: who.role, role_name: WEB_ROLE_NAME[who.role], kit_version: opts.kitVersion, gs_version: `web-${opts.kitVersion}`, reauth_minutes: reauthMinutes });
      case "state": {
        const have = body.have && typeof body.have === "object" && !Array.isArray(body.have) ? (body.have as Record<string, unknown>) : {};
        return { status: 200, body: await stateAnswer(have, who) };
      }
      case "requests": {
        if (who.role === "viewer") throw new HttpError(403, "role", roleRefusal("viewer", "") ?? "");
        const checked = screenRequest(body.req, { actor: who.email, kitVersion: opts.kitVersion, now, ...(opts.newId ? { newId: opts.newId } : {}) });
        if (!checked.ok) throw new HttpError(400, "bad_request", checked.error);
        // kit 0.12.11: [보내기] (send_now) is the send approval itself - approvers only, refused before the bucket
        const refused = roleRefusal(who.role, String(checked.request.kind), checked.request.send_now === true);
        if (refused) throw new HttpError(403, "role", refused);
        // kit 0.12.11: [사진 페이지 승인] releases a customer's page with the VM's STUDIO 승인키 - only after a recent Google
        // sign-in (the screen signs in again on this answer and sends the same request once more); nothing is written
        if (checked.request.kind === "STUDIO_APPROVE" && now().getTime() / 1000 - who.auth_time > reauthMinutes * 60) {
          throw new HttpError(401, "reauth", reauthText(reauthMinutes));
        }
        const id = String(checked.request.id);
        // kit 0.12.11 review (M1): [보내기 취소] is done before anything is written (the window is short)
        const answer = checked.request.kind === "DISPATCH_CANCEL" ? await cancelNow(checked.request, who) : null;
        const put = await opts.store.putJson(`requests/${id}.json`, checked.request, { ifGenerationMatch: 0 });
        // the id is new on every call, so "already there" is mostly our own upload whose answer was lost and which
        // GcsClient sent again: the same text there is this request, written
        if (put === null && (await opts.store.getText(`requests/${id}.json`)) !== JSON.stringify(checked.request)) {
          throw new HttpError(409, "duplicate", "같은 요청 번호가 이미 있습니다 — 다시 눌러 주세요");
        }
        if (answer) {
          // created only when absent (a pass that found the request first answered it from the claim - the same answer); one
          // not written now is written by the pass the wake starts
          try {
            await opts.store.putJson(`requests/${id}.done.json`, answer, { ifGenerationMatch: 0 });
          } catch (err) {
            say("requests", 200, `cancel_answer_deferred_${(err as Error)?.name || "Error"}`);
          }
        }
        opts.wake();
        return ok(id);
      }
      case "result":
      case "test": {
        const id = typeof body.id === "string" ? body.id : "";
        if (!REQUEST_ID_RE.test(id)) throw new HttpError(400, "bad_request", "요청 번호 오류");
        return { status: 200, body: await bucketText(name === "result" ? `requests/${id}.done.json` : `state/tests/${id}.json`) };
      }
      case "thumbs": {
        const job = typeof body.job === "string" ? body.job : "";
        if (!THUMB_JOB_RE.test(job)) throw new HttpError(400, "bad_request", "썸네일 작업 번호 오류");
        return { status: 200, body: await bucketText(`state/thumbs/${job}.json`) };
      }
      case "thumb-pack": {
        const job = typeof body.job === "string" ? body.job : "";
        const vis = typeof body.vis === "string" ? body.vis : "";
        const k = body.k;
        if (!THUMB_JOB_RE.test(job)) throw new HttpError(400, "bad_request", "썸네일 작업 번호 오류");
        if (!VIS_RE.test(vis)) throw new HttpError(400, "bad_request", "VIS 오류");
        if (typeof k !== "number" || !Number.isInteger(k) || k < 1 || k > MAX_THUMB_PACK) throw new HttpError(400, "bad_request", "묶음 번호 오류");
        // Code.gs getThumbPack hands the text over as it is (the screen checks it)
        return ok(await opts.store.getText(`thumbs/${job}/${vis}/${k}.json`));
      }
      case "preview": {
        // kit 0.12.11: an approver's [미리보기 열기] - the address from the database now; it never goes to the bucket or a log
        if (who.role !== "approver") throw new HttpError(403, "role", PREVIEW_ROLE_REFUSED);
        const id = typeof body.web_draft_id === "string" ? body.web_draft_id : "";
        if (!WEB_DRAFT_ID_RE.test(id)) throw new HttpError(400, "bad_request", "사진 페이지 번호 오류");
        const p = await drafts.previewOf(id, now().toISOString());
        if (!p) throw new HttpError(404, "no_preview", PREVIEW_NONE);
        return ok(p);
      }
      case "media-preview": {
        // kit 0.12.11 ②: customers' images are shown to approvers and staff only - the viewer role gets none
        if (who.role === "viewer") throw new HttpError(403, "role", PREVIEW_VIEWER_REFUSED);
        const id = typeof body.message_id === "string" ? body.message_id : "";
        if (!MESSAGE_ID_RE.test(id)) throw new HttpError(400, "bad_request", "메시지 번호 오류");
        if (!isPreviewIdx(body.idx)) throw new HttpError(400, "bad_request", "첨부 번호 오류");
        // Code.gs getMediaPreview hands the text over as it is (the screen checks it); none (14 days past) → null
        return ok(await opts.store.getText(previewObjectName(id, body.idx)));
      }
    }
  }

  return (req, res) => {
    const url = req.url ?? "";
    const name = url.startsWith(WEB_API_PREFIX) ? url.slice(WEB_API_PREFIX.length) : "";
    // exact names only: no query, no encoded or nested path (identifiers travel in the body)
    if (!(WEB_ROUTES as readonly string[]).includes(name)) {
      fail(req, res, "-", new HttpError(404, "route_not_found", "그런 경로가 없습니다"));
      req.resume();
      return;
    }
    const r = name as WebRoute;
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      fail(req, res, r, new HttpError(405, "method_not_allowed", "POST 만 받습니다"));
      req.resume();
      return;
    }
    void (async () => {
      try {
        const who = await principal(req);
        if (!/^application\/json\b/iu.test(String(req.headers["content-type"] ?? ""))) throw new HttpError(415, "bad_content_type", "JSON 으로 보내세요");
        const raw = await readBody(req);
        let body: unknown;
        try {
          body = raw.length ? JSON.parse(raw.toString("utf8")) : {};
        } catch {
          throw new HttpError(400, "bad_json", "요청 형식이 잘못되었습니다");
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "bad_json", "요청 형식이 잘못되었습니다");
        const out = await route(r, body as Record<string, unknown>, who);
        send(req, res, out.status, out.body);
      } catch (err) {
        if (err instanceof HttpError) {
          fail(req, res, r, err);
        } else {
          const e = err as Error & { status?: number };
          fail(req, res, r, new HttpError(500, "server_error", "VM 이 처리하지 못했습니다 — 잠시 뒤 다시 시도하세요", `${e.name || "Error"}${typeof e.status === "number" ? `_${e.status}` : ""}`));
        }
        req.resume();
      }
    })();
  };
}

/** Listen on `host:port` (the VM's internal address — the firewall lets only the Cloud Run relay in). */
export async function startWebApi(opts: WebApiOptions & { port: number; host?: string }): Promise<Server> {
  const server = createServer(createWebApi(opts));
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  // the relay (caddy, relay_caddy.py) drops idle connections after 30 s, before this side does
  server.keepAliveTimeout = 65_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host ?? "0.0.0.0", () => {
      server.off("error", reject);
      resolve();
    });
  });
  return server;
}
