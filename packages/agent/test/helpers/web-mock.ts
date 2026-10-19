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
 *   POST <prefix>/crmApproveDraft          {siteId, draftId, versionName, configVersion, approverEmail, approvalKey, requestId}
 *                                          (Catalogue-STUDIO web/functions/src/drafts.ts, PRD §3 D27) answered in the web's
 *                                          order: 405, 401, 400 bad JSON / fields, 403 not-approver, 409 superseded (the
 *                                          request's draft was replaced by a newer CRM draft of the site - a test sets the
 *                                          status as the web's registerDraft would), 409 not-review, 409
 *                                          version-mismatch | expired | stale, then the key (5 wrong in a row lock it for
 *                                          15 minutes: 403 bad-key with lockedUntil on the fifth, then 403 locked), 200
 *                                          {ok, liveUrl, releaseName, posts} - the draft becomes released. The same
 *                                          request again (same request id, version and config version) from the
 *                                          approver who released it: the key checked again, then 200 {..., already: true}
 *                                          with the same release, as the web answers a call whose answer was lost
 *
 *   Kit 0.12.4 (STUDIO 0.3.0, Catalogue-STUDIO web/functions/src/drafts.ts · pages.ts): a customer draft (audience
 *   "customer", pageId, pageUrl) - crmApproveDraft takes plateChecked (a boolean when given, else 400) and, with the
 *   site's plateMasking "human-check" (the default), answers 409 plate-check without it; after the key, 409 busy while
 *   busyNext > 0 (another composite release), else 200 {ok, liveUrl: pageUrl, releaseName, posts: [], audience:
 *   "customer", expiresAt: now + retentionDays} (already: the same with already: true).
 *   POST <prefix>/crmRemovePage           {siteId, requestId, approverEmail?, reason?}: 405, 401, 400, 404 no-draft (no
 *                                          customer draft of the request), 200 already (removed before), 409
 *                                          not-released, 409 busy (busyNext), 500 release-failed (removeFailNext), 200
 *                                          {ok, removedAt} - the draft becomes removed
 *
 * Every request must carry x-g9-signature, checked here with the contract algorithm written out independently of the
 * CRM's own code: HMAC-SHA256(secret, "<t>.<METHOD> <pathWithQuery>.<body>"), 300 s window, timingSafeEqual. Posts and
 * calls live in memory; a call is recorded without its headers - and an approval without its key (only whether it
 * matched). Synthetic data only.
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

export interface MockDraft {
  siteId: string;
  draftId: string;
  status: "review" | "released" | "rejected" | "superseded" | "removed";
  /** The CRM request id the draft was registered with (checked only for superseded, as the web does). */
  requestId?: string;
  versionName: string;
  configVersion: number;
  expireTime: string;
  /** The site's config changed after the draft was built. */
  stale?: boolean;
  /** Who released it (the web's release record). */
  releasedBy?: string;
  /** STUDIO 0.3.0: a customer page - its id and address, its expiry once released, when it was taken down. */
  audience?: "customer";
  pageId?: string;
  pageUrl?: string;
  pageExpiresAt?: string;
  removedAt?: string;
}

/** One crmRemovePage call as the mock saw it. */
export interface MockRemoval {
  status: number;
  signature: string;
  fields: { siteId?: unknown; requestId?: unknown; approverEmail?: unknown; reason?: unknown };
  error: string | null;
}

export interface MockApprover {
  key: string;
  active: boolean;
  roles: string[];
  failures: number;
  lockedUntil: string | null;
}

/** One crmApproveDraft call as the mock saw it - never the key itself. */
export interface MockApproval {
  status: number;
  signature: string;
  fields: { siteId?: unknown; draftId?: unknown; versionName?: unknown; configVersion?: unknown; approverEmail?: unknown; requestId?: unknown; plateChecked?: unknown };
  keyMatched: boolean | null;
  error: string | null;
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
  /** crmApproveDraft: release the draft as usual, then drop the connection instead of answering (a lost answer). */
  dropAnswerNext: boolean;
  /** Extra raw outbox entries appended to the next outbox answers (malformed ones, for the parser). */
  extraOutbox: unknown[];
  /** postResult waits this long after applying a result before it answers (a slow function holds the CRM's row lock). */
  resultDelayMs: number;
  addPost(p: Partial<MockPost> & { id: string }): MockPost;
  /** crmApproveDraft: drafts waiting for review, approvers (members) with their keys, approvals as seen. */
  drafts: Map<string, MockDraft>;
  approvers: Map<string, MockApprover>;
  approvals: MockApproval[];
  addDraft(d: Partial<MockDraft> & { draftId: string }): MockDraft;
  addApprover(email: string, key: string, o?: Partial<Omit<MockApprover, "key">>): MockApprover;
  /** Kit 0.12.4: the site's customerPages.plateMasking (default human-check) and retention days (default 15). */
  plateMasking: "human-check" | "required" | "not-required";
  retentionDays: number;
  /** crmApproveDraft (a customer draft, after the key) and crmRemovePage answer 409 busy while this is above 0 (each answer counts down). */
  busyNext: number;
  /** crmRemovePage answers 500 release-failed while this is above 0. */
  removeFailNext: number;
  removals: MockRemoval[];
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
  const mock = {
    site,
    posts: new Map<string, MockPost>(),
    calls: [] as MockCall[],
    failNext: [] as Array<number | null>,
    dropAnswerNext: false,
    extraOutbox: [] as unknown[],
    resultDelayMs: 0,
    drafts: new Map<string, MockDraft>(),
    approvers: new Map<string, MockApprover>(),
    approvals: [] as MockApproval[],
    plateMasking: "human-check",
    retentionDays: 15,
    busyNext: 0,
    removeFailNext: 0,
    removals: [] as MockRemoval[],
  } as WebMock;
  mock.addDraft = (d) => {
    const draft: MockDraft = { siteId: site, status: "review", versionName: `sites/g9-web-test/versions/${d.draftId}`, configVersion: 3, expireTime: "2099-01-01T00:00:00.000Z", ...d };
    mock.drafts.set(draft.draftId, draft);
    return draft;
  };
  mock.addApprover = (email, key, o = {}) => {
    const a: MockApprover = { key, active: true, roles: ["approver"], failures: 0, lockedUntil: null, ...o };
    mock.approvers.set(email, a);
    return a;
  };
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
    if (fn === "crmApproveDraft") {
      const seen: MockApproval = { status: 0, signature: "-", fields: {}, keyMatched: null, error: null };
      const answer = (status: number, value: Record<string, unknown>) => {
        seen.status = status;
        seen.error = typeof value.error === "string" ? value.error : null;
        mock.approvals.push(seen);
        return send(status, value, { signature: seen.signature });
      };
      if (req.method !== "POST") return answer(405, { ok: false, error: "POST only" });
      seen.signature = check(opts.secret, req.headers["x-g9-signature"], "POST", "crmApproveDraft", body);
      if (seen.signature !== "ok") return answer(401, { ok: false, error: seen.signature });
      let data: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(body);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
        data = parsed as Record<string, unknown>;
      } catch {
        return answer(400, { ok: false, error: "bad json" });
      }
      seen.fields = { siteId: data.siteId, draftId: data.draftId, versionName: data.versionName, configVersion: data.configVersion, approverEmail: data.approverEmail, requestId: data.requestId, plateChecked: data.plateChecked };
      const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
      const email = isStr(data.approverEmail, 200) ? data.approverEmail.trim().toLowerCase() : "";
      const bad = [
        !(data.siteId === mock.site) && "siteId",
        !(isStr(data.draftId, 60) && /^[A-Za-z0-9_-]{1,60}$/.test(data.draftId)) && "draftId",
        !isStr(data.versionName, 200) && "versionName",
        !(Number.isInteger(data.configVersion) && (data.configVersion as number) >= 0) && "configVersion",
        !/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email) && "approverEmail",
        !isStr(data.approvalKey, 200) && "approvalKey",
        !(typeof data.requestId === "string" && /^[0-9a-f]{32}$/.test(data.requestId)) && "requestId",
        data.plateChecked !== undefined && typeof data.plateChecked !== "boolean" && "plateChecked",
      ].filter(Boolean);
      if (bad.length) return answer(400, { ok: false, error: "bad input", fields: bad });
      const member = mock.approvers.get(email);
      if (!member?.active || !(member.roles.includes("approver") || member.roles.includes("owner"))) return answer(403, { ok: false, error: "not-approver" });
      const draft = mock.drafts.get(data.draftId as string);
      const lockedOrWrong = (): boolean => {
        if (member.lockedUntil && member.lockedUntil > new Date().toISOString()) {
          answer(403, { ok: false, error: "locked", lockedUntil: member.lockedUntil });
          return true;
        }
        seen.keyMatched = data.approvalKey === member.key;
        if (seen.keyMatched) {
          member.failures = 0;
          return false;
        }
        member.failures += 1;
        if (member.failures >= 5) {
          member.failures = 0;
          member.lockedUntil = new Date(Date.now() + 15 * 60_000).toISOString();
        }
        answer(403, { ok: false, error: "bad-key", ...(member.lockedUntil ? { lockedUntil: member.lockedUntil } : {}) });
        return true;
      };
      const released = (d: MockDraft) =>
        d.audience === "customer"
          ? { ok: true, liveUrl: d.pageUrl, releaseName: `sites/g9-pages-test/channels/live/releases/p-${d.draftId}`, posts: [], audience: "customer", expiresAt: d.pageExpiresAt ?? "" }
          : { ok: true, liveUrl: "https://g9-web-test.web.app", releaseName: `sites/g9-web-test/channels/live/releases/r-${d.draftId}`, posts: [{ channel: "facebook", status: "queued" }, { channel: "whatsapp", status: "handoff" }] };
      // released already for this very request by this approver: the same answer again (a call whose answer was lost)
      if (draft?.status === "released" && draft.requestId === data.requestId && draft.versionName === data.versionName && draft.configVersion === data.configVersion && draft.releasedBy === email) {
        if (lockedOrWrong()) return;
        return answer(200, { ...released(draft), already: true });
      }
      if (draft?.status === "superseded" && (draft.requestId ?? data.requestId) === data.requestId) return answer(409, { ok: false, error: "superseded" });
      if (!draft || draft.status !== "review") return answer(409, { ok: false, error: "not-review" });
      if (draft.versionName !== data.versionName || draft.configVersion !== data.configVersion) return answer(409, { ok: false, error: "version-mismatch" });
      if (draft.expireTime < new Date().toISOString()) return answer(409, { ok: false, error: "expired" });
      if (draft.stale) return answer(409, { ok: false, error: "stale" });
      // a customer page with plates checked by a person (STUDIO 0.3.0): the approver says so, every time
      if (draft.audience === "customer" && mock.plateMasking === "human-check" && data.plateChecked !== true) return answer(409, { ok: false, error: "plate-check" });
      if (lockedOrWrong()) return;
      // the composite release of the customer-pages site takes one page at a time
      if (draft.audience === "customer" && mock.busyNext > 0) {
        mock.busyNext -= 1;
        return answer(409, { ok: false, error: "busy" });
      }
      draft.status = "released";
      draft.releasedBy = email;
      if (draft.audience === "customer") draft.pageExpiresAt = new Date(Date.now() + mock.retentionDays * 86_400_000).toISOString();
      if (mock.dropAnswerNext) {
        // released, but the answer never reaches the CRM
        mock.dropAnswerNext = false;
        seen.status = 0;
        mock.approvals.push(seen);
        mock.calls.push({ method: req.method ?? "", fn, status: 0, signature: seen.signature });
        req.socket.destroy();
        return;
      }
      return answer(200, released(draft));
    }
    if (fn === "crmRemovePage") {
      const seen: MockRemoval = { status: 0, signature: "-", fields: {}, error: null };
      const answer = (status: number, value: Record<string, unknown>) => {
        seen.status = status;
        seen.error = typeof value.error === "string" ? value.error : null;
        mock.removals.push(seen);
        return send(status, value, { signature: seen.signature });
      };
      if (req.method !== "POST") return answer(405, { ok: false, error: "POST only" });
      seen.signature = check(opts.secret, req.headers["x-g9-signature"], "POST", "crmRemovePage", body);
      if (seen.signature !== "ok") return answer(401, { ok: false, error: seen.signature });
      let data: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(body);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
        data = parsed as Record<string, unknown>;
      } catch {
        return answer(400, { ok: false, error: "bad json" });
      }
      seen.fields = { siteId: data.siteId, requestId: data.requestId, approverEmail: data.approverEmail, reason: data.reason };
      const bad = [
        data.siteId !== mock.site && "siteId",
        !(typeof data.requestId === "string" && /^[0-9a-f]{32}$/.test(data.requestId)) && "requestId",
        data.approverEmail !== undefined && !(typeof data.approverEmail === "string" && /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(data.approverEmail.trim())) && "approverEmail",
        data.reason !== undefined && !(typeof data.reason === "string" && data.reason.length <= 300) && "reason",
      ].filter(Boolean);
      if (bad.length) return answer(400, { ok: false, error: "bad input", fields: bad });
      const draft = [...mock.drafts.values()].find((d) => d.requestId === data.requestId);
      if (!draft || draft.audience !== "customer") return answer(404, { ok: false, error: "no-draft" });
      if (draft.status === "removed") return answer(200, { ok: true, removedAt: draft.removedAt ?? "", already: true });
      if (draft.status !== "released") return answer(409, { ok: false, error: "not-released" });
      if (mock.busyNext > 0) {
        mock.busyNext -= 1;
        return answer(409, { ok: false, error: "busy" });
      }
      if (mock.removeFailNext > 0) {
        mock.removeFailNext -= 1;
        return answer(500, { ok: false, error: "release-failed" });
      }
      draft.status = "removed";
      draft.removedAt = new Date().toISOString();
      return answer(200, { ok: true, removedAt: draft.removedAt });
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
