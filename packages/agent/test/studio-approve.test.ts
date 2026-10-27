/**
 * Kit 0.12.11 (owner 2026-10-26 ① "VM 보관 + 로그인 토큰", ④ → 4-1) on the VM (cloud/bridge.ts against a GCS mock and
 * PGlite, studio/vm-key.ts): the STUDIO 승인키 file's values (studioKeyFromEnv), STUDIO_APPROVE through the bridge - the
 * dedicated address only, approvers only, a customer page waiting for approval with a photo, the key's state as
 * g9-crm-studio last said it - recorded on the draft row; the studio service's approvals with a stand-in STUDIO web
 * function (released; a refused key blocks every later approval until the key is registered again; locked; another
 * account's request; no key) - the key never in the database, a state file or a log; web_pages.json studio_approve and
 * the page's request; and the T11 [링크 보내기] draft the VM makes by itself once a customer page is released (4-1: once
 * a page, every gate as it is, skipped with why). Synthetic data only.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AUTO_LINK_HAVE,
  AUTO_LINK_NO_T11,
  AUTO_LINK_OFF,
  autoLinkFromEnv,
  autoLinkId,
  checkRequest,
  CloudBridge,
  LINK_DRAFT_PENDING,
  STATE_FILES,
  STUDIO_APPROVE_EXPIRED,
  STUDIO_APPROVE_LATE,
  STUDIO_APPROVE_OPEN,
  STUDIO_APPROVE_WEB_ONLY,
  type CloudBridgeOptions,
} from "../src/cloud/bridge.js";
import { GcsClient, metadataTokenProvider } from "../src/cloud/gcs.js";
import type { CloudWebPages } from "../src/cloud/templates.js";
import { NO_PHOTOS_REFUSED } from "../src/admin/web-drafts.js";
import { PAGE_NOT_RELEASED, PROPOSAL_WITHDRAWN } from "../src/messages/gates.js";
import { TemplateRepository } from "../src/messages/templates.js";
import { CrmRepository, MessageRepository, type Db } from "../src/storage/index.js";
import { TelegramRepository, tgExternalId } from "../src/storage/telegram.js";
import { WebDraftRepository } from "../src/storage/web-drafts.js";
import { SEND_CANCELLED } from "../src/storage/repository.js";
import { WebUserRepository, WEB_PAGE_APPROVAL_REFUSED, WEB_VIEWER_REFUSED } from "../src/storage/web-users.js";
import { ApproveClient } from "../src/studio/approve.js";
import { WebDraftFlow } from "../src/studio/flow.js";
import { CUSTOMER_PAGES_APPROVE_OFF, PLATE_CHECK_REQUIRED } from "../src/studio/settings.js";
import {
  emailHash,
  KEY_STATE_STALE_MS,
  readStudioKeyStatus,
  REQUEST_STALE_MS,
  runStudioApprovals,
  STUDIO_APPROVE_NO_WEB,
  STUDIO_APPROVE_PUBLIC,
  STUDIO_APPROVE_STALE,
  STUDIO_KEY_BLOCK,
  STUDIO_KEY_BLOCKED,
  STUDIO_KEY_MISSING,
  STUDIO_KEY_OTHER,
  STUDIO_KEY_QUIET,
  StudioApprovals,
  studioApproveOff,
  studioKeyFromEnv,
  studioKeyLabel,
  type StudioKey,
} from "../src/studio/vm-key.js";
import { Secret } from "../src/whatsapp/config.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { startGcsMock, type GcsMock } from "./helpers/gcs-mock.js";

const NOW = new Date("2026-10-26T03:00:00.000Z"); // 12:00 KST
const APPROVER = "owner@example.com";
const STAFF = "staff@example.com";
const VIEWER = "viewer@example.com";
/** A passphrase as the owner may type it: spaces, quotes, a dollar sign. */
const KEY = "correct horse $battery 'staple' 9";
const SET_AT = 1_793_000_000; // 2026-10-26 KST
const C = "CTG-kz000001";
const C2 = "CTG-kz000002";
const RID = "0123456789abcdef0123456789abcdef";
const RID2 = "fedcba9876543210fedcba9876543210";
const PAGES = "https://g9-pages-test.web.app";
const PREVIEW = "https://g9-pages-test--c-x1.web.app";
const pageUrl = (rid: string) => `${PAGES}/p/${rid.slice(0, 12)}/`;
const TG_SEND_REFUSED = "Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on";

let db: Db;
let gcs: GcsMock;

beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
  gcs = await startGcsMock();
});
afterEach(async () => gcs.close());
afterAll(async () => db?.close());

const crm = () => new CrmRepository(db);
const client = () => new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: metadataTokenProvider({ url: gcs.tokenUrl }), retryDelaysMs: [1, 1] });

/** A stand-in for STUDIO's crmApproveDraft: answers by mode and keeps what it was sent (the test compares the key). */
function fakeStudio() {
  const s = { mode: "ok" as "ok" | "bad-key" | "locked" | "not-approver" | "down", calls: [] as Array<Record<string, unknown>> };
  const fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    s.calls.push(body);
    if (s.mode === "down") throw new TypeError("network");
    if (s.mode === "ok") {
      const rid = String(body.requestId);
      return new Response(
        JSON.stringify({ ok: true, liveUrl: pageUrl(rid), releaseName: `sites/g9-pages-test/channels/live/releases/r-${rid.slice(0, 6)}`, posts: [], audience: "customer", expiresAt: "2026-11-10T03:00:00.000Z" }),
        { status: 200 },
      );
    }
    if (s.mode === "locked") return new Response(JSON.stringify({ ok: false, error: "locked", lockedUntil: "2026-10-26T03:15:00Z" }), { status: 403 });
    return new Response(JSON.stringify({ ok: false, error: s.mode }), { status: 403 });
  }) as unknown as typeof globalThis.fetch;
  return { s, approver: new ApproveClient({ baseUrl: "https://fn.example", secret: new Secret("s".repeat(40)), fetch, busyRetries: 0 }) };
}

/** The web draft flow as the cloud-sync bridge (no approver) or the studio service (with one) builds it. */
const flowOf = (o: { approver?: ApproveClient | null; pages?: boolean; logs?: string[] } = {}) =>
  new WebDraftFlow(db, { publisher: null, publisherOff: null, approver: o.approver ?? null, customerPages: o.pages !== false, now: () => NOW, log: (l) => o.logs?.push(l) });
const vmKey = (o: Partial<StudioKey> = {}): StudioKey => ({ email: APPROVER, key: new Secret(KEY), setAt: SET_AT, ...o });
/** g9-crm-studio's side: the key from studio-key.env (null: none) and the stand-in web function. */
function studioService(o: { key?: StudioKey | null; approver?: ApproveClient | null; pages?: boolean; now?: () => Date } = {}) {
  const logs: string[] = [];
  const approvals = new StudioApprovals(flowOf({ approver: o.approver === undefined ? fakeStudio().approver : o.approver, pages: o.pages, logs }), {
    key: o.key === undefined ? vmKey() : o.key,
    now: o.now ?? (() => NOW),
    log: (l) => logs.push(l),
  });
  return { approvals, logs };
}

const makeBridge = (o: Partial<CloudBridgeOptions> = {}) =>
  new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, telegramSend: true, studio: flowOf(), ...o });
const pass = (o: Partial<CloudBridgeOptions> = {}) => makeBridge(o).runOnce();
let seq = 0;
/** A request as the web API writes it (via web, the proved address) - or, `via: null`, as Code.gs does - and its answer after one pass. */
async function ask(body: Record<string, unknown>, o: Partial<CloudBridgeOptions> = {}, who = APPROVER, via: "web" | null = "web"): Promise<{ id: string; ok: boolean; error?: string }> {
  const id = `req-0111-${String((seq += 1)).padStart(4, "0")}`;
  gcs.put(`requests/${id}.json`, { schema_version: 1, id, actor: who, at: NOW.toISOString(), gs_version: via ? "web-0.12.11" : "crm-0.12.11", ...(via ? { via } : {}), ...body });
  await pass(o);
  const done = gcs.json(`requests/${id}.done.json`) as { ok: boolean; error?: string } | null;
  return { id, ...(done ?? { ok: false, error: "(no answer)" }) };
}
const approve = (rid = RID, extra: Record<string, unknown> = {}) => ({ kind: "STUDIO_APPROVE", web_draft_id: rid, plate_checked: true, ...extra });
const webPages = () => gcs.json(STATE_FILES.web_pages) as CloudWebPages;
const pageOf = (rid: string) => webPages().pages.find((p) => p.request_id === rid)!;
const rowOf = async (rid: string) => (await new WebDraftRepository(db).get(rid))!;
/** Everything the database holds as text (to look for the key). */
const everything = async (): Promise<string> => {
  const out: string[] = [];
  for (const t of ["crm_web_drafts", "crm_agent_state", "crm_dispatches", "crm_admin_log", "crm_cloud_requests"]) out.push(JSON.stringify((await db.query(`SELECT row_to_json(t) AS r FROM ${t} t`)).rows));
  return out.join("\n");
};
/** Every object in the bucket as text. */
const bucket = () => [...gcs.objects.values()].map((o) => o.body.toString("utf8")).join("\n");

/** A Telegram customer who wrote this morning. */
async function tgCustomer(id: string, userId: string, name: string): Promise<void> {
  const messages = new MessageRepository(db);
  const tg = new TelegramRepository(db);
  await crm().upsertCustomer({ customer_id: id, name, channel: "telegram", created_at: "2026-10-05T00:00:00Z" });
  await messages.linkIdentity("tg_user_id", userId, id, "2026-10-05T00:00:00Z");
  await tg.upsertTgContact({ customer_id: id, tg_user_id: userId, first_name: name });
  await messages.insertMessage({ channel: "telegram", external_id: tgExternalId(7000000001, userId, 1), direction: "in", source: "live", customer_id: id, type: "text", sent_at: "2026-10-26T01:00:00Z", text: "Hello" });
  await tg.touchTgInbound(id, "2026-10-26T01:00:00Z");
}
async function world(o: { templates?: "active" | "proposed" | "none" } = {}): Promise<void> {
  await tgCustomer(C, "7000000501", "Aidar");
  await new WebUserRepository(db).add(STAFF, "staff", "2026-10-25T00:00:00Z");
  await new WebUserRepository(db).add(VIEWER, "viewer", "2026-10-25T00:00:00Z");
  if (o.templates === "none") return;
  await new TemplateRepository(db).seed("2026-10-16T00:00:00Z");
  if (o.templates !== "proposed") await new TemplateRepository(db).approve("all", "Owner Test", "2026-10-16T01:00:00Z");
}
/** A customer page STUDIO 0.3.0 built for C (draft.ready audience customer): waiting for approval unless `status` says otherwise. */
async function page(rid: string, o: { status?: string; audience?: "customer" | "public"; photos?: number; link?: boolean; expire?: string; customer?: string } = {}): Promise<void> {
  const customer = (o.audience ?? "customer") === "customer";
  await db.query(
    `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, draft_id, preview_url, version_name, config_version, expire_time, counts,
                                 audience, page_id, page_url, preview_page_url, events, created_at, updated_at, request_sent_at)
     VALUES ($1, 'g9-pages-test', 'manual', '{"stockIds":["AB123456"]}', 'apps-script:owner@example.com', $2, 'p1', $3, 'sites/g9-pages-test/versions/v1', 3, $4,
             $5::jsonb, $6, $7, $8, $9, '[{"type":"draft.ready","at":"2026-10-26T02:30:00.000Z"}]', '2026-10-26T02:00:00Z', '2026-10-26T02:30:00Z', '2026-10-26T02:00:00Z')`,
    [
      rid, o.status ?? "ready", PREVIEW, o.expire ?? "2026-10-27T02:30:00Z", JSON.stringify({ vehicles: 1, photos: o.photos ?? 9 }), o.audience ?? "customer",
      customer ? rid.slice(0, 12) : null, customer ? pageUrl(rid) : null, customer ? `${PREVIEW}/p/${rid.slice(0, 12)}/` : null,
    ],
  );
  if (o.link !== false) await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, $2, 'test')", [rid, o.customer ?? C]);
}
/** The page released as the studio service records it (WebDraftRepository.released). */
async function released(rid: string): Promise<void> {
  await db.query("UPDATE crm_web_drafts SET status = 'approving' WHERE request_id = $1", [rid]);
  await new WebDraftRepository(db).released(rid, { approvedBy: APPROVER, liveUrl: pageUrl(rid), releaseName: "sites/g9-pages-test/channels/live/releases/r1", at: NOW.toISOString(), page: { expiresAt: "2026-11-10T03:00:00.000Z" } });
}

describe("the STUDIO 승인키 on the VM (studio-key.env → g9-crm-studio only)", () => {
  const b64 = Buffer.from(KEY, "utf8").toString("base64");
  it("reads the e-mail (lower case), the key (base64 of its UTF-8) and when it was registered; none of the three = no key; a file not of its shape names the variable, never a value", () => {
    const env = { STUDIO_APPROVER_EMAIL: " Owner@Example.com ", STUDIO_APPROVAL_KEY_B64: b64, STUDIO_KEY_SET_AT: String(SET_AT) };
    const r = studioKeyFromEnv(env);
    expect(r.error).toBeNull();
    expect([r.key!.email, r.key!.key.reveal(), r.key!.setAt]).toEqual([APPROVER, KEY, SET_AT]);
    // the Secret never prints the key
    expect(JSON.stringify(r.key)).not.toContain(KEY);
    expect(String(r.key!.key)).not.toContain(KEY);
    expect(studioKeyFromEnv({})).toEqual({ key: null, error: null });
    for (const [bad, error] of [
      [{ ...env, STUDIO_APPROVER_EMAIL: "" }, "STUDIO_APPROVER_EMAIL 형식 오류"],
      [{ ...env, STUDIO_APPROVER_EMAIL: "owner@example" }, "STUDIO_APPROVER_EMAIL 형식 오류"],
      [{ ...env, STUDIO_APPROVAL_KEY_B64: "" }, "STUDIO_APPROVAL_KEY_B64 형식 오류"],
      [{ ...env, STUDIO_APPROVAL_KEY_B64: `${b64.slice(0, -2)}*=` }, "STUDIO_APPROVAL_KEY_B64 형식 오류"],
      [{ ...env, STUDIO_APPROVAL_KEY_B64: Buffer.from("a\nb", "utf8").toString("base64") }, "STUDIO_APPROVAL_KEY_B64 형식 오류"],
      [{ ...env, STUDIO_APPROVAL_KEY_B64: Buffer.from("k".repeat(201), "utf8").toString("base64") }, "STUDIO_APPROVAL_KEY_B64 형식 오류"],
      [{ ...env, STUDIO_KEY_SET_AT: "" }, "STUDIO_KEY_SET_AT 형식 오류"],
      [{ ...env, STUDIO_KEY_SET_AT: "yesterday" }, "STUDIO_KEY_SET_AT 형식 오류"],
    ] as const) {
      const out = studioKeyFromEnv(bad);
      expect([error, out]).toEqual([error, { key: null, error }]);
      expect(JSON.stringify(out)).not.toContain(KEY);
    }
    // the state words `sudo g9crm status` and the service's start line use
    expect([studioKeyLabel({ state: "registered", set_at: SET_AT }), studioKeyLabel({ state: "missing", set_at: null }), studioKeyLabel({ state: "blocked", set_at: SET_AT })]).toEqual([
      "등록됨 (2026-10-26)",
      "없음",
      "막힘 — 키가 맞지 않음",
    ]);
  });

  it("the state for the bridge: registered · missing · blocked, whether the web function is there, the account's hash - never the key or the e-mail; stale after 3 minutes", async () => {
    const { approvals, logs } = studioService();
    const st = await approvals.publish(true);
    expect(st).toEqual({ state: "registered", set_at: SET_AT, web: true, email_sha: emailHash(APPROVER), blocked_code: null, checked_at: NOW.toISOString() });
    expect(await readStudioKeyStatus(db)).toEqual(st);
    expect(logs).toEqual(["studio approve key=registered"]);
    expect(studioApproveOff(st, NOW)).toBeNull();
    expect(studioApproveOff(st, NOW, APPROVER)).toBeNull();
    expect(studioApproveOff(st, NOW, "other@example.com")).toBe(STUDIO_KEY_OTHER);
    expect(studioApproveOff(st, new Date(NOW.getTime() + KEY_STATE_STALE_MS + 1000))).toBe(STUDIO_KEY_QUIET);
    expect(studioApproveOff(null, NOW)).toBe(STUDIO_KEY_QUIET);
    expect(studioApproveOff({ ...st, web: false }, NOW)).toBe(STUDIO_APPROVE_NO_WEB);
    expect(studioApproveOff({ ...st, state: "missing" }, NOW)).toBe(STUDIO_KEY_MISSING);
    expect(studioApproveOff({ ...st, state: "blocked" }, NOW)).toBe(STUDIO_KEY_BLOCKED);
    expect(await everything()).not.toContain(KEY);
    expect(await everything()).not.toContain(APPROVER);
    // no key file: missing; no web function (web.env): web false
    expect(await studioService({ key: null }).approvals.publish(true)).toMatchObject({ state: "missing", set_at: null, email_sha: null });
    expect(await studioService({ approver: null }).approvals.publish(true)).toMatchObject({ state: "registered", web: false });
    // a file not of its shape: logged once by the variable's name, the key missing
    const bad = new StudioApprovals(flowOf(), { key: null, keyError: "STUDIO_KEY_SET_AT 형식 오류", now: () => NOW, log: (l) => logs.push(l) });
    expect(logs.at(-1)).toBe("studio approve key error=STUDIO_KEY_SET_AT 형식 오류 — sudo g9crm cred set studio-key");
    expect((await bad.publish(true)).state).toBe("missing");
  });
});

describe("STUDIO_APPROVE - [사진 페이지 승인] through the bridge (the dedicated address only)", () => {
  it("checks the request: from the dedicated address (via web) only - Code.gs's path refused with its own words; approvers only; a page id and the plate · VIN label check, nothing else", () => {
    const users = new Map([[STAFF, { role: "staff" as const, active: true }], [VIEWER, { role: "viewer" as const, active: true }]]);
    const req = (actor: string, extra: Record<string, unknown> = {}) => ({ schema_version: 1, id: "abcdefgh1234", actor, ...approve(RID), ...extra });
    expect(checkRequest(req(APPROVER, { via: "web" }), "abcdefgh1234", [APPROVER], users)).toMatchObject({ ok: true, request: { kind: "STUDIO_APPROVE", web_draft_id: RID, plate_checked: true, via: "web" } });
    expect(checkRequest(req(STAFF, { via: "web" }), "abcdefgh1234", [APPROVER], users)).toEqual({ ok: false, error: WEB_PAGE_APPROVAL_REFUSED });
    expect(checkRequest(req(VIEWER, { via: "web" }), "abcdefgh1234", [APPROVER], users)).toEqual({ ok: false, error: WEB_VIEWER_REFUSED });
    // the Apps Script path: even an install approver's (the actor is the screen's word, not a proved sign-in)
    expect(checkRequest(req(APPROVER), "abcdefgh1234", [APPROVER], users)).toEqual({ ok: false, error: STUDIO_APPROVE_WEB_ONLY });
    expect(STUDIO_APPROVE_WEB_ONLY).toBe("사진 페이지 승인은 전용 주소(g9-crm.web.app)에서만 — 이 화면은 VM 관리 화면 [웹 시안]");
    expect(checkRequest(req(APPROVER, { via: "web", plate_checked: false }), "abcdefgh1234", [APPROVER], users)).toEqual({ ok: false, error: PLATE_CHECK_REQUIRED });
    expect(checkRequest(req(APPROVER, { via: "web", plate_checked: "true" }), "abcdefgh1234", [APPROVER], users)).toEqual({ ok: false, error: PLATE_CHECK_REQUIRED });
    expect(checkRequest(req(APPROVER, { via: "web", web_draft_id: "x".repeat(32) }), "abcdefgh1234", [APPROVER], users)).toEqual({ ok: false, error: "사진 페이지 번호가 잘못되었습니다" });
  });

  it("records an approver's request on the page (the proved address, the check, the request) - '승인 중' in web_pages.json - and refuses in Korean, before anything is written: pages off, no page, a public draft, not waiting, open, past its preview, no photo", async () => {
    await world();
    await page(RID);
    await studioService().approvals.publish(true);
    // customer pages off on this VM
    expect(await ask(approve(), { studio: flowOf({ pages: false }) })).toMatchObject({ ok: false, error: CUSTOMER_PAGES_APPROVE_OFF });
    expect(await ask(approve(), { studio: null })).toMatchObject({ ok: false, error: CUSTOMER_PAGES_APPROVE_OFF });
    expect(await ask(approve(RID2))).toMatchObject({ ok: false, error: "사진 페이지가 없습니다 — 화면을 새로 고치세요" });
    // a public promo draft (or one built as one) never goes this way - the admin screen's key form
    await page(RID2, { audience: "public", link: false });
    expect(await ask(approve(RID2))).toMatchObject({ ok: false, error: STUDIO_APPROVE_PUBLIC });
    await db.query("DELETE FROM crm_web_drafts WHERE request_id = $1", [RID2]);
    await page(RID2, { link: false });
    expect(await ask(approve(RID2))).toMatchObject({ ok: false, error: STUDIO_APPROVE_PUBLIC });
    await db.query("DELETE FROM crm_web_drafts WHERE request_id = $1", [RID2]);
    for (const [status, error] of [
      ["requested", "승인할 수 있는 상태가 아닙니다 (요청함 — STUDIO 시작 전)"],
      ["failed", "승인할 수 있는 상태가 아닙니다 (시안 실패)"],
      ["superseded", "승인할 수 있는 상태가 아닙니다 (대체됨 — 더 새 시안을 승인하세요)"],
      ["approving", STUDIO_APPROVE_OPEN],
      ["released", "이미 배포된 사진 페이지입니다"],
    ] as const) {
      await page(RID2, { status });
      const r = await ask(approve(RID2));
      expect([status, r]).toMatchObject([status, { ok: false, error }]);
      await db.query("DELETE FROM crm_web_drafts WHERE request_id = $1", [RID2]);
    }
    await page(RID2, { expire: "2026-10-26T02:59:00Z" });
    expect(await ask(approve(RID2))).toMatchObject({ ok: false, error: STUDIO_APPROVE_EXPIRED });
    await db.query("DELETE FROM crm_web_drafts WHERE request_id = $1", [RID2]);
    await page(RID2, { photos: 0 });
    expect(await ask(approve(RID2))).toMatchObject({ ok: false, error: NO_PHOTOS_REFUSED });
    // staff (a row) and the Apps Script path
    expect(await ask(approve(), {}, STAFF)).toMatchObject({ ok: false, error: WEB_PAGE_APPROVAL_REFUSED });
    expect(await ask(approve(), {}, APPROVER, null)).toMatchObject({ ok: false, error: STUDIO_APPROVE_WEB_ONLY });
    expect((await rowOf(RID)).approve_request_id).toBeNull();
    // the approver's: recorded - who (the proved address, lower case), when, the check, the request; the history step
    const r = await ask(approve(), {}, "Owner@Example.com");
    expect(r).toMatchObject({ ok: true });
    expect(await rowOf(RID)).toMatchObject({
      status: "ready", approve_requested_by: APPROVER, approve_requested_at: NOW.toISOString(), approve_plate_checked: true, approve_request_id: r.id, approve_request_done_at: null, approve_request_error: null,
    });
    expect((await rowOf(RID)).events.at(-1)).toEqual({ type: "crmApproveRequest", at: NOW.toISOString() });
    expect(pageOf(RID)).toMatchObject({ status: "ready", approve_requested_at: NOW.toISOString(), approve_error: null, steps: expect.arrayContaining([{ type: "crmApproveRequest", at: NOW.toISOString() }]) });
    expect(webPages().studio_approve).toEqual({ available: true, off: null, key: "registered" });
    // a second one while it is open; the same request again (a pass that stopped before its answer) is done
    expect(await ask(approve())).toMatchObject({ ok: false, error: STUDIO_APPROVE_OPEN });
    const again = await new WebDraftRepository(db).requestApproval(RID, { by: APPROVER, screenRequest: r.id, at: NOW.toISOString() });
    expect(again).toBe("same");
    // nothing of the key, the e-mail or the preview in the bucket
    expect(bucket()).not.toContain(KEY);
    expect(bucket()).not.toContain(PREVIEW);
    expect(JSON.stringify(webPages())).not.toContain(APPROVER);
  });

  it("refuses with what g9-crm-studio last said of the key: quiet (never said, or over 3 minutes ago), none, blocked, no web function, another account's key - web_pages.json studio_approve says why", async () => {
    await world();
    await page(RID);
    expect(await ask(approve())).toMatchObject({ ok: false, error: STUDIO_KEY_QUIET });
    expect(webPages().studio_approve).toEqual({ available: false, off: STUDIO_KEY_QUIET, key: null });
    await studioService({ now: () => new Date(NOW.getTime() - KEY_STATE_STALE_MS - 1000) }).approvals.publish(true);
    expect(await ask(approve())).toMatchObject({ ok: false, error: STUDIO_KEY_QUIET });
    await studioService({ key: null }).approvals.publish(true);
    expect(await ask(approve())).toMatchObject({ ok: false, error: STUDIO_KEY_MISSING });
    expect(webPages().studio_approve).toEqual({ available: false, off: STUDIO_KEY_MISSING, key: "missing" });
    await studioService({ approver: null }).approvals.publish(true);
    expect(await ask(approve())).toMatchObject({ ok: false, error: STUDIO_APPROVE_NO_WEB });
    await studioService({ key: vmKey({ email: "studio-member@example.com" }) }).approvals.publish(true);
    expect(await ask(approve())).toMatchObject({ ok: false, error: STUDIO_KEY_OTHER });
    expect(webPages().studio_approve).toEqual({ available: true, off: null, key: "registered" });
    await crm().putState(STUDIO_KEY_BLOCK, { set_at: SET_AT, code: "bad-key", at: NOW.toISOString() });
    await studioService().approvals.publish(true);
    expect(await ask(approve())).toMatchObject({ ok: false, error: STUDIO_KEY_BLOCKED });
    expect(webPages().studio_approve).toEqual({ available: false, off: STUDIO_KEY_BLOCKED, key: "blocked" });
    // customer pages off: that first
    await pass({ studio: flowOf({ pages: false }) });
    expect(webPages().studio_approve).toEqual({ available: false, off: CUSTOMER_PAGES_APPROVE_OFF, key: "blocked" });
    expect((await rowOf(RID)).approve_request_id).toBeNull();
  });
});

describe("g9-crm-studio approves the dedicated address's requests with the VM's key", () => {
  async function requested(rid = RID, who = APPROVER, key: StudioKey = vmKey()): Promise<string> {
    await studioService({ key }).approvals.publish(true);
    const r = await ask(approve(rid), {}, who);
    expect(r).toMatchObject({ ok: true });
    return r.id;
  }

  it("released: one crmApproveDraft with the stored e-mail and key and plateChecked; the request closed; web_pages.json '배포됨'; the key nowhere but in that call", async () => {
    await world();
    await page(RID);
    const id = await requested();
    const web = fakeStudio();
    const { approvals, logs } = studioService({ approver: web.approver });
    expect(await approvals.pass()).toEqual({ approved: 1, failed: 0, waiting: 0 });
    expect(web.s.calls).toHaveLength(1);
    expect(web.s.calls[0]).toMatchObject({ siteId: "g9-pages-test", draftId: "p1", approverEmail: APPROVER, approvalKey: KEY, requestId: RID, plateChecked: true });
    expect(await rowOf(RID)).toMatchObject({ status: "released", approved_by: APPROVER, page_url: pageUrl(RID), approve_request_id: id, approve_request_done_at: NOW.toISOString(), approve_request_error: null });
    expect(logs).toContain(`studio approve via=web request=${RID.slice(0, 12)} released`);
    // nothing left for the next pass
    expect(await approvals.pass()).toEqual({ approved: 0, failed: 0, waiting: 0 });
    expect(web.s.calls).toHaveLength(1);
    await pass();
    expect(pageOf(RID)).toMatchObject({ status: "released", approve_requested_at: null, approve_error: null, sendable: true });
    expect(await everything()).not.toContain(KEY);
    expect(bucket()).not.toContain(KEY);
    expect(logs.join("\n")).not.toContain(KEY);
    expect(logs.join("\n")).not.toContain(APPROVER);
  });

  it("one refused key (bad-key) stops every automatic approval until the key is registered again - no second try reaches STUDIO; locked the same; a new registration clears it", async () => {
    await world();
    await page(RID);
    await page(RID2);
    await requested(RID);
    const web = fakeStudio();
    web.s.mode = "bad-key";
    const svc = studioService({ approver: web.approver });
    expect(await svc.approvals.pass()).toEqual({ approved: 0, failed: 1, waiting: 0 });
    expect(web.s.calls).toHaveLength(1);
    expect(await rowOf(RID)).toMatchObject({ status: "approve_failed", approve_error: "bad-key", approve_request_error: STUDIO_KEY_BLOCKED });
    expect(await crm().getState(STUDIO_KEY_BLOCK)).toEqual({ set_at: SET_AT, code: "bad-key", at: NOW.toISOString() });
    expect(svc.approvals.current()).toMatchObject({ state: "blocked", blocked_code: "bad-key" });
    expect(svc.logs).toContain("studio approve key blocked code=bad-key — sudo g9crm cred set studio-key");
    // the card says why, the bridge refuses new requests with the same words
    await pass();
    expect(pageOf(RID)).toMatchObject({ status: "approve_failed", approve_requested_at: null, approve_error: STUDIO_KEY_BLOCKED });
    expect(await ask(approve(RID2))).toMatchObject({ ok: false, error: STUDIO_KEY_BLOCKED });
    // a request that was already open when the key was refused: closed without a call (no second try counts at STUDIO)
    await db.query("UPDATE crm_web_drafts SET approve_requested_by = $2, approve_requested_at = $3, approve_plate_checked = true, approve_request_id = 'req-open-0001' WHERE request_id = $1", [RID2, APPROVER, NOW.toISOString()]);
    web.s.mode = "ok";
    expect(await svc.approvals.pass()).toEqual({ approved: 0, failed: 1, waiting: 0 });
    expect(web.s.calls).toHaveLength(1);
    expect(await rowOf(RID2)).toMatchObject({ status: "ready", approve_request_error: STUDIO_KEY_BLOCKED });
    // a restarted service with the same registration is still blocked
    expect((await studioService({ approver: web.approver }).approvals.publish(true)).state).toBe("blocked");
    // registered again (sudo g9crm cred set studio-key - a new STUDIO_KEY_SET_AT): approvals go again
    const again = studioService({ approver: web.approver, key: vmKey({ setAt: SET_AT + 3600 }) });
    expect((await again.approvals.publish(true)).state).toBe("registered");
    await requested(RID2, APPROVER, vmKey({ setAt: SET_AT + 3600 }));
    expect(await again.approvals.pass()).toEqual({ approved: 1, failed: 0, waiting: 0 });
    expect(web.s.calls).toHaveLength(2);
    // locked (five wrong tries at STUDIO, the console's own included): blocked the same way
    await db.query("DELETE FROM crm_agent_state");
    await requested(RID);
    web.s.mode = "locked";
    const svc2 = studioService({ approver: web.approver });
    expect(await svc2.approvals.pass()).toEqual({ approved: 0, failed: 1, waiting: 0 });
    expect(await crm().getState(STUDIO_KEY_BLOCK)).toMatchObject({ set_at: SET_AT, code: "locked" });
    expect(await rowOf(RID)).toMatchObject({ approve_request_error: STUDIO_KEY_BLOCKED });
    expect(await everything()).not.toContain(KEY);
  });

  it("closes, without calling STUDIO, a request it may not take: another account's (the key is someone else's), no key, no web function, customer pages off, no photo, a public draft; other STUDIO refusals keep their own words", async () => {
    await world();
    await page(RID);
    const web = fakeStudio();
    const close = async (o: Parameters<typeof studioService>[0], error: string) => {
      await db.query("UPDATE crm_web_drafts SET approve_requested_by = $2, approve_requested_at = $3, approve_plate_checked = true, approve_request_id = $4, approve_request_done_at = NULL, approve_request_error = NULL WHERE request_id = $1", [
        RID, o?.key === undefined ? APPROVER : (o.key?.email ?? APPROVER), NOW.toISOString(), `req-${error.length}-${Math.random().toString(16).slice(2, 10)}`,
      ]);
      const svc = studioService({ approver: web.approver, ...o });
      expect(await svc.approvals.pass()).toEqual({ approved: 0, failed: 1, waiting: 0 });
      expect([error, (await rowOf(RID)).approve_request_error]).toEqual([error, error]);
    };
    // the request's account is not the key's: the e-mail on the row stays the requester's
    await db.query("UPDATE crm_web_drafts SET approve_requested_by = 'other@example.com', approve_requested_at = $2, approve_plate_checked = true, approve_request_id = 'req-other-0001' WHERE request_id = $1", [RID, NOW.toISOString()]);
    const other = studioService({ approver: web.approver });
    expect(await other.approvals.pass()).toEqual({ approved: 0, failed: 1, waiting: 0 });
    expect(await rowOf(RID)).toMatchObject({ status: "ready", approve_request_error: STUDIO_KEY_OTHER });
    expect(other.logs).toContain(`studio approve via=web request=${RID.slice(0, 12)} refused reason=other-account`);
    await close({ key: null }, STUDIO_KEY_MISSING);
    await close({ approver: null }, STUDIO_APPROVE_NO_WEB);
    await close({ pages: false }, CUSTOMER_PAGES_APPROVE_OFF);
    await db.query("UPDATE crm_web_drafts SET counts = '{\"vehicles\": 1, \"photos\": 0}' WHERE request_id = $1", [RID]);
    await close({}, NO_PHOTOS_REFUSED);
    await db.query("UPDATE crm_web_drafts SET counts = '{\"vehicles\": 1, \"photos\": 9}', audience = 'public' WHERE request_id = $1", [RID]);
    await close({}, STUDIO_APPROVE_PUBLIC);
    await db.query("UPDATE crm_web_drafts SET audience = 'customer' WHERE request_id = $1", [RID]);
    expect(web.s.calls).toHaveLength(0);
    // STUDIO says the account is no approver: its own words, no block
    web.s.mode = "not-approver";
    await close({}, "승인할 수 없는 계정입니다 — 웹 관리 화면의 활성 멤버이고 승인(또는 소유자) 역할이 있는 이메일인지 확인하세요 (403 not-approver)");
    expect(await crm().getState(STUDIO_KEY_BLOCK)).toBeNull();
    // the admin screen released it meanwhile: the request is closed as done, no call
    await db.query("UPDATE crm_web_drafts SET status = 'released', approve_request_id = 'req-admin-0001', approve_request_done_at = NULL, approve_request_error = NULL WHERE request_id = $1", [RID]);
    const calls = web.s.calls.length;
    expect(await studioService({ approver: web.approver }).approvals.pass()).toEqual({ approved: 1, failed: 0, waiting: 0 });
    expect(web.s.calls).toHaveLength(calls);
    expect(await rowOf(RID)).toMatchObject({ approve_request_error: null });
    expect((await rowOf(RID)).approve_request_done_at).not.toBeNull();
  });

  it("closes, without calling STUDIO, a request pressed over 30 minutes ago (the service was stopped meanwhile) - the card says so and the approver presses again", async () => {
    await world();
    await page(RID);
    const id = await requested();
    const web = fakeStudio();
    const late = studioService({ approver: web.approver, now: () => new Date(NOW.getTime() + REQUEST_STALE_MS + 1000) });
    expect(await late.approvals.pass()).toEqual({ approved: 0, failed: 1, waiting: 0 });
    expect(web.s.calls).toHaveLength(0);
    expect(await rowOf(RID)).toMatchObject({ status: "ready", approve_request_id: id, approve_request_error: STUDIO_APPROVE_STALE });
    expect(late.logs).toContain(`studio approve via=web request=${RID.slice(0, 12)} refused reason=stale`);
    await pass();
    expect(pageOf(RID)).toMatchObject({ status: "ready", approve_requested_at: null, approve_error: STUDIO_APPROVE_STALE });
    // 30 minutes exactly: still taken
    await requested();
    const onTime = studioService({ approver: web.approver, now: () => new Date(NOW.getTime() + REQUEST_STALE_MS) });
    expect(await onTime.approvals.pass()).toEqual({ approved: 1, failed: 0, waiting: 0 });
    expect(web.s.calls).toHaveLength(1);
  });

  it("kit 0.12.11 review: the 30 minutes count from the press (the web API's at), not from the pass that read it - read over 30 minutes after it (g9-crm-sync stopped meanwhile) or without it: refused, nothing recorded; read 20 minutes after it: recorded at the press, so g9-crm-studio closes it 11 minutes later without calling STUDIO", async () => {
    await world();
    await page(RID);
    await studioService().approvals.publish(true);
    const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
    for (const at of [ago(31), null]) {
      expect([at, await ask({ ...approve(), at })]).toMatchObject([at, { ok: false, error: STUDIO_APPROVE_LATE }]);
      expect(await rowOf(RID)).toMatchObject({ status: "ready", approve_request_id: null });
    }
    expect(await ask({ ...approve(), at: ago(20) })).toMatchObject({ ok: true });
    expect((await rowOf(RID)).approve_requested_at).toBe(ago(20));
    const web = fakeStudio();
    const later = studioService({ approver: web.approver, now: () => new Date(NOW.getTime() + 11 * 60_000) });
    expect(await later.approvals.pass()).toEqual({ approved: 0, failed: 1, waiting: 0 });
    expect(web.s.calls).toHaveLength(0);
    expect(await rowOf(RID)).toMatchObject({ status: "ready", approve_request_error: STUDIO_APPROVE_STALE });
  });

  it("runs every few seconds until stopped; a failing pass is logged by its class and the next one runs", async () => {
    const stop = new AbortController();
    const logs: string[] = [];
    let n = 0;
    const done = runStudioApprovals(
      {
        pass: async () => {
          n += 1;
          if (n === 1) throw new TypeError("boom");
          if (n === 3) stop.abort();
          return { approved: 0, failed: 0, waiting: 0 };
        },
      },
      { intervalSeconds: 0.01, signal: stop.signal, log: (l) => logs.push(l) },
    );
    await done;
    expect(n).toBe(3);
    expect(logs).toEqual(["studio approve error=TypeError"]);
  });
});

describe("4-1: the T11 link draft the VM makes once a customer page is released", () => {
  it("drafts T11 for the page's customer by itself - pending in 발송 승인, by crm:auto, once a page; web_pages.json auto_link · link_pending; [링크 보내기] makes no second one", async () => {
    await world();
    await page(RID);
    await pass({ autoLink: true });
    // not released: nothing yet
    expect((await rowOf(RID)).auto_link_at).toBeNull();
    await released(RID);
    await pass({ autoLink: true });
    const id = `draft-${autoLinkId(RID, C)}`;
    const d = await crm().getDispatch(id);
    expect(d).toMatchObject({ kind: "draft", recipient_ids: [C], drafted_by: "crm:auto", web_page: { request_id: RID, live_url: pageUrl(RID) }, template: { type_id: "T11", lang: "en" } });
    expect(String(d!.body)).toContain(`\n${pageUrl(RID)}\n`);
    expect((await db.query("SELECT status FROM crm_dispatches WHERE dispatch_id = $1", [id])).rows).toEqual([{ status: "pending_approval" }]);
    expect(await rowOf(RID)).toMatchObject({ auto_link_dispatch_id: id, auto_link_reason: null, auto_link_at: NOW.toISOString() });
    expect(pageOf(RID)).toMatchObject({ status: "released", auto_link: { state: "drafted", reason: null }, link_pending: [C] });
    // once: the next passes make none
    await pass({ autoLink: true });
    await pass({ autoLink: true });
    expect((await db.query("SELECT count(*)::int AS n FROM crm_dispatches")).rows).toEqual([{ n: 1 }]);
    // the screen's [링크 보내기] while it waits: refused (no duplicate)
    const T11 = { kind: "TEMPLATE_DRAFT", customer_id: C, type_id: "T11", version: 1, lang: "en", web_draft_id: RID };
    expect(await ask(T11)).toMatchObject({ ok: false, error: LINK_DRAFT_PENDING });
    // rejected in 발송 승인: a new [링크 보내기] goes
    expect(await ask({ kind: "DISPATCH_REJECT", dispatch_id: id, note: "later" })).toMatchObject({ ok: true });
    expect(pageOf(RID).link_pending).toEqual([]);
    expect(await ask(T11)).toMatchObject({ ok: true });
    expect(pageOf(RID).link_pending).toEqual([C]);
    expect(await ask(T11)).toMatchObject({ ok: false, error: LINK_DRAFT_PENDING });
  });

  it("skips quietly with the reason on the card: the switch off, T11 not in use, Telegram sending off, the customer's marketing opt-out, a link draft already waiting; never for a public page or one not released", async () => {
    expect([autoLinkFromEnv({}), autoLinkFromEnv({ CRM_AUTO_LINK: "on" }), autoLinkFromEnv({ CRM_AUTO_LINK: " OFF " }), autoLinkFromEnv({ CRM_AUTO_LINK: "off" })]).toEqual([true, true, false, false]);
    await world({ templates: "proposed" });
    await tgCustomer(C2, "7000000502", "Bekzat");
    const ids = ["1".repeat(32), "2".repeat(32), "3".repeat(32), "4".repeat(32), "5".repeat(32)];
    for (const rid of ids) await page(rid, { status: "ready" });
    await page("6".repeat(32), { audience: "public", link: false });
    const reason = async (rid: string) => (await rowOf(rid)).auto_link_reason;
    // the switch off (CRM_AUTO_LINK=off - the bridge's default here too)
    await released(ids[0]!);
    await pass({ autoLink: false });
    expect(await reason(ids[0]!)).toBe(AUTO_LINK_OFF);
    // T11 not approved yet
    await released(ids[1]!);
    await pass({ autoLink: true });
    expect(await reason(ids[1]!)).toBe(AUTO_LINK_NO_T11);
    await new TemplateRepository(db).approve("all", "Owner Test", "2026-10-26T01:00:00Z");
    // Telegram sending off
    await released(ids[2]!);
    await pass({ autoLink: true, telegramSend: false });
    expect(await reason(ids[2]!)).toBe(TG_SEND_REFUSED);
    // the customer withdrew from offers
    await new MessageRepository(db).addConsent({ customer_id: C, channel: "telegram", purpose: "marketing", status: "revoked", method: "opt_out_keyword", evidence: "m-ads", recorded_by: "test", at: "2026-10-26T02:00:00Z" });
    await released(ids[3]!);
    await pass({ autoLink: true });
    expect(await reason(ids[3]!)).toBe(PROPOSAL_WITHDRAWN);
    expect(pageOf(ids[3]!)).toMatchObject({ auto_link: { state: "skipped", reason: PROPOSAL_WITHDRAWN }, link_pending: [] });
    await new MessageRepository(db).addConsent({ customer_id: C, channel: "telegram", purpose: "marketing", status: "granted", method: "verbal_logged", evidence: "m-ok", recorded_by: "test", at: "2026-10-26T02:30:00Z" });
    // a page for two customers, one of whom has a link draft of it waiting already: drafted for the other
    await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, $2, 'test')", [ids[4]!, C2]);
    await released(ids[4]!);
    await db.query("UPDATE crm_web_drafts SET auto_link_at = now() WHERE request_id = $1", [ids[4]!]);
    expect(await ask({ kind: "TEMPLATE_DRAFT", customer_id: C, type_id: "T11", version: 1, lang: "en", web_draft_id: ids[4] })).toMatchObject({ ok: true });
    await db.query("UPDATE crm_web_drafts SET auto_link_at = NULL WHERE request_id = $1", [ids[4]!]);
    await pass({ autoLink: true });
    expect(await rowOf(ids[4]!)).toMatchObject({ auto_link_dispatch_id: `draft-${autoLinkId(ids[4]!, C2)}`, auto_link_reason: null });
    expect(pageOf(ids[4]!).link_pending).toEqual([C, C2]);
    // a public page and the one never released: not looked at
    await pass({ autoLink: true });
    expect((await rowOf("6".repeat(32))).auto_link_at).toBeNull();
    // the T11 draft still says a page not released is not sent (the gate's words name both ways)
    expect(PAGE_NOT_RELEASED).toBe("사진 페이지가 아직 배포되지 않았습니다 — 전용 주소 [사진 페이지 승인] 또는 VM 관리 화면 [웹 시안]에서 배포한 뒤 보내세요");
  });

  it("kit 0.12.11 review: no automatic draft for a customer staff already gave this page's link - approved in 발송 승인 (or a [보내기] the pass did not see yet) - but one after that link was cancelled before it went", async () => {
    await world();
    await page(RID);
    await released(RID);
    // staff's [링크 보내기] while the page was not looked at yet, approved at once
    await db.query("UPDATE crm_web_drafts SET auto_link_at = now() WHERE request_id = $1", [RID]);
    const manual = await ask({ kind: "TEMPLATE_DRAFT", customer_id: C, type_id: "T11", version: 1, lang: "en", web_draft_id: RID });
    expect(manual).toMatchObject({ ok: true });
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${manual.id}` })).toMatchObject({ ok: true });
    await db.query("UPDATE crm_web_drafts SET auto_link_at = NULL WHERE request_id = $1", [RID]);
    await pass({ autoLink: true });
    expect(await rowOf(RID)).toMatchObject({ auto_link_dispatch_id: null, auto_link_reason: AUTO_LINK_HAVE });
    expect(await crm().getDispatch(`draft-${autoLinkId(RID, C)}`)).toBeNull();
    expect(pageOf(RID).link_pending).toEqual([]);
    // cancelled in its window ([보내기 취소]): looked at again, the automatic draft is made
    await db.query("UPDATE crm_dispatches SET send_state = 'failed', send_error = $2 WHERE dispatch_id = $1", [`draft-${manual.id}`, SEND_CANCELLED]);
    await db.query("UPDATE crm_web_drafts SET auto_link_at = NULL, auto_link_reason = NULL WHERE request_id = $1", [RID]);
    await pass({ autoLink: true });
    expect(await rowOf(RID)).toMatchObject({ auto_link_dispatch_id: `draft-${autoLinkId(RID, C)}`, auto_link_reason: null });
  });

  it("migration 027: pages released before the kit are marked looked-at (no automatic draft for old pages)", async () => {
    const { migrate, MIGRATIONS, openPglite } = await import("../src/storage/index.js");
    const old = await openPglite();
    try {
      await migrate(old, MIGRATIONS.filter((m) => m.version !== "027_studio_approve"));
      await old.query(
        `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, created_at, updated_at) VALUES ($1, 'g9-promo', 'manual', '{}', 'x', 'released', now(), now()), ($2, 'g9-promo', 'manual', '{}', 'x', 'ready', now(), now())`,
        [RID, RID2],
      );
      expect(await migrate(old)).toEqual(["027_studio_approve"]);
      const { rows } = await old.query<{ request_id: string; reason: string | null; looked: boolean }>("SELECT request_id, auto_link_reason AS reason, auto_link_at IS NOT NULL AS looked FROM crm_web_drafts ORDER BY request_id");
      expect(rows).toEqual([
        { request_id: RID, reason: "키트 0.12.11 전에 배포된 페이지", looked: true },
        { request_id: RID2, reason: null, looked: false },
      ]);
    } finally {
      await old.close();
    }
  });
});
