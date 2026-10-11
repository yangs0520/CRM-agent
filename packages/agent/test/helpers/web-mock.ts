/**
 * A loopback stand-in for the G9 web platform's two hand-off functions (Catalogue-STUDIO web/functions/src/posts.ts):
 *
 *   GET  <prefix>/postOutbox?site=<site>   WhatsApp posts in status handoff, oldest first, at most 50
 *   POST <prefix>/postResult               {siteId, postId, status, recipients?, note?}, answered in the web's order:
 *                                          405 not POST, 401 signature, 400 bad JSON, 400 unknown site / no post id / a
 *                                          status other than accepted | sent | skipped | failed, 404 unknown or not a
 *                                          WhatsApp post, 409 a move the table does not allow (handoff -> accepted | sent
 *                                          | skipped | failed, accepted -> sent | skipped | failed); recipients is kept
 *                                          only as an integer 0..1,000,000 (else the earlier count stays), the note is cut
 *                                          to 300 characters and scrubbed like the web's scrubNote
 *
 * Every request must carry x-g9-signature, checked here with the contract algorithm written out independently of the
 * CRM's own code: HMAC-SHA256(secret, "<t>.<METHOD> <pathWithQuery>.<body>"), 300 s window, timingSafeEqual. Posts and
 * calls live in memory; a call is recorded without its headers. Synthetic data only.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type MockPostStatus = "handoff" | "accepted" | "sent" | "skipped" | "failed";

export interface MockPost {
  id: string;
  siteId: string;
  /** Only WhatsApp posts are listed and take results (default whatsapp). */
  channel: "whatsapp" | "facebook" | "instagram";
  releaseId: string;
  url: string;
  title: string;
  description: string;
  caption?: string;
  imageUrl?: string;
  createdAt: string;
  status: MockPostStatus;
  recipients: number | null;
  note: string | null;
}

export interface MockCall {
  method: string;
  fn: string;
  /** HTTP status the mock answered. */
  status: number;
  /** "ok" or why the signature was refused. */
  signature: string;
  /** postResult: the parsed body. */
  result?: { siteId?: unknown; postId?: unknown; status?: unknown; recipients?: unknown; note?: unknown };
}

export interface WebMock {
  server: Server;
  /** Base URL the CRM is given (with the prefix). */
  base: string;
  /** The one site the web knows; a test may change it (the web no longer knows the old one: 400 on both calls). */
  site: string;
  posts: Map<string, MockPost>;
  calls: MockCall[];
  /** Answers for the next requests, in order: an HTTP status, 0 to drop the connection without an answer, null to answer normally. */
  failNext: Array<number | null>;
  /** Extra raw outbox entries appended to the next outbox answers (malformed ones, for the parser). */
  extraOutbox: unknown[];
  /** postResult waits this long after applying a result before it answers (a slow function holds the CRM's row lock). */
  resultDelayMs: number;
  addPost(p: Partial<MockPost> & { id: string }): MockPost;
  results(): Array<NonNullable<MockCall["result"]>>;
  close(): Promise<void>;
}

const NEXT: Readonly<Record<string, readonly MockPostStatus[]>> = { handoff: ["accepted", "sent", "skipped", "failed"], accepted: ["sent", "skipped", "failed"] };
const RESULTS: readonly unknown[] = ["accepted", "sent", "skipped", "failed"];
const MAX_RECIPIENTS = 1_000_000;
/** The web's str(): a trimmed string cut to `max`, "" for anything else. */
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** The web's scrubNote: e-mail addresses and phone-number-like runs (9+ digits) replaced, dates left as they are. */
const scrubNote = (s: string): string =>
  s
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[e-mail]")
    .replace(/(?<![\w:])\+?\(?\d[\d\s().-]{7,}\d/g, (m) => (m.replace(/\D/g, "").length >= 9 && !/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2})?$/.test(m) ? "[number]" : m));

function check(secret: string, header: string | string[] | undefined, method: string, pathWithQuery: string, body: string): string {
  if (typeof header !== "string") return "missing";
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  if (!m) return "malformed";
  const t = Number(m[1]);
  if (Math.abs(Math.floor(Date.now() / 1000) - t) > 300) return "expired";
  const want = createHmac("sha256", secret).update(`${t}.${method} ${pathWithQuery}.${body}`).digest();
  const got = Buffer.from(m[2]!, "hex");
  return got.length === want.length && timingSafeEqual(got, want) ? "ok" : "mismatch";
}

const read = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

export async function startWebMock(opts: { secret: string; site?: string; prefix?: string }): Promise<WebMock> {
  const site = opts.site ?? "g9-promo";
  const prefix = (opts.prefix ?? "").replace(/\/+$/, "");
  const mock = { site, posts: new Map<string, MockPost>(), calls: [] as MockCall[], failNext: [] as Array<number | null>, extraOutbox: [] as unknown[], resultDelayMs: 0 } as WebMock;
  let clock = Date.parse("2026-10-11T02:00:00Z");
  mock.addPost = (p) => {
    clock += 60_000;
    const post: MockPost = {
      siteId: site,
      channel: "whatsapp",
      releaseId: "rel-20261011-1",
      url: `https://g9-promo.example/en/?p=${p.id}`,
      title: "G9 AUTO TRADERS - Korean used cars for export",
      description: "Stock list and export service",
      createdAt: new Date(clock).toISOString(),
      status: "handoff",
      recipients: null,
      note: null,
      ...p,
    };
    mock.posts.set(post.id, post);
    return post;
  };
  mock.results = () => mock.calls.filter((c) => c.fn === "postResult" && c.status === 200).map((c) => c.result!);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const fn = url.pathname.startsWith(`${prefix}/`) ? url.pathname.slice(prefix.length + 1) : "";
    const body = await read(req);
    const send = (status: number, value: unknown, call: Omit<MockCall, "status" | "method" | "fn">) => {
      mock.calls.push({ method: req.method ?? "", fn, status, ...call });
      const buf = Buffer.from(JSON.stringify(value));
      res.writeHead(status, { "Content-Type": "application/json", "Content-Length": buf.length });
      res.end(buf);
    };
    const fail = mock.failNext.shift();
    if (fail !== undefined && fail !== null) {
      if (fail === 0) {
        mock.calls.push({ method: req.method ?? "", fn, status: 0, signature: "-" });
        req.socket.destroy();
        return;
      }
      return send(fail, { ok: false, error: "injected" }, { signature: "-" });
    }
    if (fn === "postOutbox") {
      const siteQ = url.searchParams.get("site") ?? "";
      const sig = check(opts.secret, req.headers["x-g9-signature"], "GET", `postOutbox?site=${siteQ}`, "");
      if (sig !== "ok") return send(401, { ok: false, error: sig }, { signature: sig });
      if (siteQ !== mock.site) return send(400, { ok: false, error: "unknown site" }, { signature: sig });
      const posts = [...mock.posts.values()]
        .filter((p) => p.channel === "whatsapp" && p.status === "handoff")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, 50)
        .map(({ id, siteId, releaseId, url: u, title, description, caption, imageUrl, createdAt }) => ({ id, siteId, releaseId, url: u, title, description, caption, imageUrl, createdAt }));
      return send(200, { kind: "g9-post-outbox/1", siteId: mock.site, posts: [...posts, ...mock.extraOutbox] }, { signature: sig });
    }
    if (fn === "postResult") {
      if (req.method !== "POST") return send(405, { ok: false, error: "POST only" }, { signature: "-" });
      const sig = check(opts.secret, req.headers["x-g9-signature"], "POST", "postResult", body);
      if (sig !== "ok") return send(401, { ok: false, error: sig }, { signature: sig });
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(body) as Record<string, unknown>;
      } catch {
        return send(400, { ok: false, error: "bad json" }, { signature: sig });
      }
      const result = { siteId: data.siteId, postId: data.postId, status: data.status, recipients: data.recipients, note: data.note };
      const siteId = str(data.siteId, 60);
      const postId = str(data.postId, 60);
      const status = RESULTS.includes(data.status) ? (data.status as MockPostStatus) : null;
      if (siteId !== mock.site || !postId || !status) {
        return send(400, { ok: false, error: "siteId, postId and status (accepted | sent | skipped | failed) are required" }, { signature: sig, result });
      }
      const n = data.recipients;
      const recipients = Number.isInteger(n) && (n as number) >= 0 && (n as number) <= MAX_RECIPIENTS ? (n as number) : null;
      // the web keeps posts under their site (sites/<site>/posts/<id>): another site's post is unknown here
      const post = mock.posts.get(postId);
      if (!post || post.siteId !== siteId || post.channel !== "whatsapp") return send(404, { ok: false, error: "not-found" }, { signature: sig, result });
      if (!NEXT[post.status]?.includes(status)) return send(409, { ok: false, error: "not-waiting" }, { signature: sig, result });
      post.status = status;
      // a later report without a count keeps the count given earlier
      if (recipients !== null) post.recipients = recipients;
      post.note = scrubNote(str(data.note, 300)) || null;
      if (mock.resultDelayMs) await new Promise((r) => setTimeout(r, mock.resultDelayMs));
      return send(200, { ok: true }, { signature: sig, result });
    }
    return send(404, { ok: false, error: "no such function" }, { signature: "-" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  mock.server = server;
  mock.base = `http://127.0.0.1:${port}${prefix}`;
  mock.close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  return mock;
}
