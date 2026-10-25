/**
 * The dedicated screen's web API (kit 0.12.7, PRD R17 G안): https://g9-crm.web.app → Firebase Hosting (/api/** rewrite)
 * → Cloud Run g9-crm-api (caddy, /api/v1/* only) → Direct VPC egress → this listener on the CRM VM's internal address
 * (`crm cloud-sync --web <port>`, the same process as the bucket bridge).
 *
 * It answers the six functions the Apps Script screen calls (Code.gs) with the same answers, so the one Index.html
 * runs on both paths: getState → state · submitRequest → requests · requestResult → result · getTest → test ·
 * getThumbs → thumbs · getThumbPack → thumb-pack, and me (who signed in, with what role).
 *
 *   - every call is POST with a JSON body (identifiers never ride in the address, so Cloud Run's request log holds
 *     paths and status codes only); answers are {value} or {error: {code, message}} with Cache-Control: no-store
 *   - the Firebase ID token (Authorization: Bearer) is checked first (cloud/web-auth.ts) - a bad one is answered 401
 *     before the database is asked anything; then the account's role (storage/web-users.ts, read on every call):
 *     not registered or turned off 403, viewers read only, staff never approve or reject a send
 *   - state: the state files as the bucket holds them after the bridge's last pass (StateMirror), the version being a
 *     hash of the content; requests: Code.gs's check (cloud/screen-request.ts) → requests/<id>.json in the bucket with
 *     the proved address as actor and via "web" → the loop is woken (the bridge handles it as any screen request and
 *     checks it again); result · test · thumbs · thumb-pack read the same bucket files Code.gs reads
 *
 * Logs carry the route, the status and a reason code - never a token, an address, an id or a body.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import type { Db } from "../storage/db.js";
import { roleRefusal, webAccess, WebUserRepository, WEB_ROLE_NAME, type WebRole } from "../storage/web-users.js";
import type { ObjectStore } from "./gcs.js";
import { STATE_FILES } from "./bridge.js";
import { screenRequest } from "./screen-request.js";
import { bearerToken, TokenError, type VerifiedToken } from "./web-auth.js";

export const WEB_API_PREFIX = "/api/v1/";
export const WEB_ROUTES = ["me", "state", "requests", "result", "test", "thumbs", "thumb-pack"] as const;
export type WebRoute = (typeof WEB_ROUTES)[number];
export const MAX_WEB_BODY_BYTES = 64 * 1024;
/** The port the kit opens (8791 = the webhook caddy, 8792 = wa-connect, 8793 = tg-webhook, 8765 = the admin screen). */
export const WEB_API_PORT = 8794;

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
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
  /** Slow down answers while bad tokens keep coming (ms per bad token beyond 20 a minute, at most 3 s). Default 100. */
  slowMsPerFailure?: number;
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

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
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
  });
}

/** The node:http handler of the web API. */
export function createWebApi(opts: WebApiOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? ((line: string) => console.error(line));
  const users = new WebUserRepository(opts.db);
  /** Bad tokens of the last minute (ms timestamps): answers slow down while they keep coming. */
  let failures: number[] = [];
  let quietUntil = 0;

  const say = (route: string, status: number, reason: string) => {
    // a flood of bad calls writes one line a minute, not one per call
    const t = Date.now();
    if (status === 401 && failures.length > 20) {
      if (t < quietUntil) return;
      quietUntil = t + 60_000;
      log(`web-api route=${route} status=401 reason=${reason} (bad tokens in the last minute: ${failures.length})`);
      return;
    }
    log(`web-api route=${route} status=${status} reason=${reason}`);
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

  async function principal(req: IncomingMessage): Promise<{ email: string; role: WebRole }> {
    const token = bearerToken(req.headers.authorization);
    if (!token) throw new HttpError(401, "unauthenticated", "로그인이 필요합니다", "no_token");
    let who: VerifiedToken;
    try {
      who = await opts.verifier.verify(token);
    } catch (err) {
      if (err instanceof TokenError) {
        if (err.code === "jwks_unavailable") throw new HttpError(503, "jwks_unavailable", err.message, err.reason);
        const t = Date.now();
        // the last minute's, at most 200 (enough to reach the 3 s ceiling; a flood does not grow it)
        failures = failures.filter((x) => t - x < 60_000).slice(-199);
        failures.push(t);
        throw new HttpError(401, "invalid_token", err.message, err.reason);
      }
      throw err;
    }
    const access = webAccess(who.email, opts.approvers, await users.get(who.email));
    if (!access.ok) throw new HttpError(403, access.code, access.error);
    return { email: who.email, role: access.role };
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

  async function route(name: WebRoute, body: Record<string, unknown>, who: { email: string; role: WebRole }): Promise<{ status: number; body: string }> {
    const ok = (value: unknown) => ({ status: 200, body: JSON.stringify({ value }) });
    switch (name) {
      case "me":
        return ok({ email: who.email, role: who.role, role_name: WEB_ROLE_NAME[who.role], kit_version: opts.kitVersion, gs_version: `web-${opts.kitVersion}` });
      case "state": {
        const have = body.have && typeof body.have === "object" && !Array.isArray(body.have) ? (body.have as Record<string, unknown>) : {};
        return { status: 200, body: await stateAnswer(have, who) };
      }
      case "requests": {
        if (who.role === "viewer") throw new HttpError(403, "role", roleRefusal("viewer", "") ?? "");
        const checked = screenRequest(body.req, { actor: who.email, kitVersion: opts.kitVersion, now, ...(opts.newId ? { newId: opts.newId } : {}) });
        if (!checked.ok) throw new HttpError(400, "bad_request", checked.error);
        const refused = roleRefusal(who.role, String(checked.request.kind));
        if (refused) throw new HttpError(403, "role", refused);
        const id = String(checked.request.id);
        const put = await opts.store.putJson(`requests/${id}.json`, checked.request, { ifGenerationMatch: 0 });
        if (put === null) throw new HttpError(409, "duplicate", "같은 요청 번호가 이미 있습니다 — 다시 눌러 주세요");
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
        const slow = Math.min(3000, Math.max(0, failures.filter((x) => Date.now() - x < 60_000).length - 20) * (opts.slowMsPerFailure ?? 100));
        if (slow > 0) await sleep(slow);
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
