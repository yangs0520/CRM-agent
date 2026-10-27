/**
 * The onboarding commands (whatsapp/cli.ts, onboarding.ts, privacy-page.ts): the wa-sync gate on PGlite with the Graph
 * mock, wa-status output (no token, the number's last 4 digits only), wa-subscribe, the privacy page and the CLI exit
 * codes through main(). runConnectCommand is replaced here (connect.ts has its own tests): only the flag handling and
 * the hand-over are checked. Made-up ids, numbers, names and tokens only.
 */
import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { main } from "../src/cli.js";
import { ClaudeMessageClassifier } from "../src/messages/claude.js";
import { ClaudeInquiryParser, type MessagesParseClient } from "../src/parser/index.js";
import { MessageRepository, migrate, openPglite, pgDb, type Db } from "../src/storage/index.js";
import { WaOnboardingRepository } from "../src/storage/wa-onboarding.js";
import { ConfigError } from "../src/whatsapp/config.js";
import { waCommand, type CliValues, type WaCommand } from "../src/whatsapp/cli.js";
import { decideSync, formatBrief, kstTime, lastFour, plain, remaining, type SyncFacts } from "../src/whatsapp/onboarding.js";
import { checkPrivacyInput, renderPrivacyPage } from "../src/whatsapp/privacy-page.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { startGraphMock, type GraphMock } from "./helpers/graph-mock.js";

const connectCalls = vi.hoisted(() => [] as Array<{ env: Record<string, string | undefined>; opts: Record<string, unknown>; dbOpen: boolean }>);
vi.mock("../src/whatsapp/connect.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/whatsapp/connect.js")>();
  return {
    ...real,
    runConnectCommand: vi.fn(async (env: Record<string, string | undefined>, db: Db, opts: Record<string, unknown>) => {
      connectCalls.push({ env, opts, dbOpen: (await db.query<{ n: number }>("SELECT 1 AS n")).rows[0]?.n === 1 });
      return 0;
    }),
  };
});

const WABA = "100000000000001";
const PHONE = "200000000000002";
const OTHER_WABA = "100000000000099";
const APP_ID = "100000000000010";
const TOKEN = "EAAtestTOKEN0000000000000000000000000000notreal";
const NOW = new Date("2026-10-13T06:00:00Z"); // 15:00 KST
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

let db: Db;
let mock: GraphMock;
beforeAll(async () => {
  db = await openTestDb();
  mock = await startGraphMock();
});
afterAll(async () => {
  await mock.close();
  await db.close();
});
beforeEach(async () => {
  await resetTestDb(db);
  mock.requests.length = 0;
  mock.on(`POST /${PHONE}/smb_app_data`, (r) => ({ json: { messaging_product: "whatsapp", request_id: `req-${JSON.parse(r.body).sync_type}` } }));
  mock.on(`POST /${WABA}/subscribed_apps`, { json: { success: true } });
});

const env = (over: Record<string, string | undefined> = {}) => ({ WA_WABA_ID: WABA, WA_PHONE_NUMBER_ID: PHONE, WA_ACCESS_TOKEN: TOKEN, WA_GRAPH_BASE: mock.base, ...over });

let closes = 0;
async function run(command: WaCommand, values: CliValues = {}, e: Record<string, string | undefined> = env(), now = NOW) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await waCommand(command, values, e, {
    openDb: async () => ({ ...db, close: async () => void closes++ }),
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => now,
  });
  const all = [...out, ...err].join("\n");
  expect(all).not.toContain(TOKEN);
  return { code, out, err, all };
}

const repo = () => new WaOnboardingRepository(db);
const connect = (at: string, waba = WABA, phone = PHONE) =>
  repo().add({ kind: "connected", at, waba_id: waba, phone_number_id: phone, data: { event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", platform_type: "CLOUD_API" }, actor: "g9crm:connect" });
async function webhook(wabaId: string, at: string): Promise<void> {
  const body = { object: "whatsapp_business_account", entry: [{ id: wabaId, changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PHONE } } }] }] };
  const { id } = await new MessageRepository(db).insertInbox(Buffer.from(JSON.stringify({ ...body, n: Math.random() })));
  await db.query("UPDATE crm_wa_inbox SET received_at = $1 WHERE id = $2::bigint", [at, id]);
}
const syncEvents = async () => (await repo().recent(50)).filter((e) => e.kind === "sync_requested").reverse();
const syncPosts = () => mock.requests.filter((r) => r.path === `/${PHONE}/smb_app_data`).map((r) => JSON.parse(r.body).sync_type as string);

describe("wa-sync gate (pure)", () => {
  const facts = (over: Partial<SyncFacts> = {}): SyncFacts => ({
    now: NOW,
    ids: { wabaId: WABA, phoneNumberId: PHONE },
    connection: { id: "1", at: hoursAgo(2), kind: "connected", waba_id: WABA, phone_number_id: PHONE, sync_type: null, data: {}, actor: null },
    requested: {},
    webhook: { inbox_id: "5", received_at: hoursAgo(1) },
    ...over,
  });
  const both = ["smb_app_state_sync", "history"] as const;

  it("refuses in order: not connected, other ids, past 24 h, no webhook", () => {
    expect(decideSync(facts({ connection: null, webhook: null }), both)).toMatchObject({ ok: false, reason: "NOT_CONNECTED" });
    expect(decideSync(facts({ ids: { wabaId: OTHER_WABA, phoneNumberId: PHONE } }), both)).toMatchObject({ ok: false, reason: "IDS_MISMATCH" });
    expect(decideSync(facts({ ids: { wabaId: WABA, phoneNumberId: "200000000000099" } }), both)).toMatchObject({ ok: false, reason: "IDS_MISMATCH" });
    const late = facts({ connection: { ...facts().connection!, at: hoursAgo(24.01) }, webhook: null });
    expect(decideSync(late, both)).toMatchObject({ ok: false, reason: "WINDOW_CLOSED" });
    expect(decideSync(facts({ connection: { ...facts().connection!, at: hoursAgo(24) } }), both)).toMatchObject({ ok: true });
    expect(decideSync(facts({ webhook: null }), both)).toMatchObject({ ok: false, reason: "NO_WEBHOOK" });
    const ok = decideSync(facts(), both);
    expect(ok).toEqual({ ok: true, connection: facts().connection, deadline: new Date(Date.parse(hoursAgo(2)) + 24 * 3_600_000).toISOString(), request: [...both], skipped: [] });
  });

  it("skips what was already requested; nothing left is done, even past the window or without a webhook", () => {
    const contacts = { ...facts().connection!, id: "2", kind: "sync_requested" as const, sync_type: "smb_app_state_sync" as const, at: hoursAgo(1) };
    const history = { ...contacts, id: "3", sync_type: "history" as const };
    expect(decideSync(facts({ requested: { smb_app_state_sync: contacts } }), both)).toMatchObject({ ok: true, request: ["history"], skipped: [{ type: "smb_app_state_sync", at: contacts.at }] });
    const all = facts({ requested: { smb_app_state_sync: contacts, history }, webhook: null, connection: { ...facts().connection!, at: hoursAgo(30) } });
    expect(decideSync(all, both)).toMatchObject({ ok: true, request: [], skipped: [{ type: "smb_app_state_sync" }, { type: "history" }] });
    expect(decideSync(facts({ requested: { smb_app_state_sync: contacts }, webhook: null }), both)).toMatchObject({ ok: false, reason: "NO_WEBHOOK" });
  });

  it("explains each refusal in Korean with what to do", () => {
    expect((decideSync(facts({ connection: null }), both) as { message: string }).message).toContain("sudo g9crm wa connect");
    const late = decideSync(facts({ connection: { ...facts().connection!, at: hoursAgo(30) } }), both) as { message: string };
    expect(late.message).toContain("24시간");
    expect(late.message).toContain("연결을 해제");
    const quiet = decideSync(facts({ webhook: null }), both) as { message: string };
    expect(quiet.message).toContain("시험 메시지");
    expect(quiet.message).toContain("sudo g9crm wa status");
  });
});

describe("wa-sync", () => {
  it("refuses before a connection, with other ids, after 24 h and before a webhook of this WABA - asking Meta nothing", async () => {
    let r = await run("wa-sync");
    expect(r.code).toBe(2);
    expect(r.err).toHaveLength(1);
    expect(r.err[0]).toMatch(/^동기화를 요청하지 않았습니다: 아직 연결 기록이 없습니다 — /u);

    await connect(hoursAgo(2));
    r = await run("wa-sync", {}, env({ WA_WABA_ID: OTHER_WABA }));
    expect(r.code).toBe(2);
    expect(r.all).toContain("다릅니다");

    // webhooks that do not count: before the connection, another WABA, Meta's dashboard sample (entry id "0")
    await webhook(WABA, hoursAgo(3));
    await webhook(OTHER_WABA, hoursAgo(1));
    await webhook("0", hoursAgo(1));
    r = await run("wa-sync");
    expect(r.code).toBe(2);
    expect(r.all).toContain("웹훅이 아직 한 건도 오지 않았습니다");

    await resetTestDb(db);
    await connect(hoursAgo(25));
    await webhook(WABA, hoursAgo(24.5));
    r = await run("wa-sync");
    expect(r.code).toBe(2);
    expect(r.all).toContain("24시간이 지났습니다");
    expect(syncPosts()).toEqual([]);
    expect(await syncEvents()).toEqual([]);
  });

  it("requests contacts then history once each, records both and skips them next time", async () => {
    await connect(hoursAgo(2));
    await webhook(WABA, hoursAgo(1));
    let r = await run("wa-sync");
    expect(r.code).toBe(0);
    expect(syncPosts()).toEqual(["smb_app_state_sync", "history"]);
    expect(mock.requests.every((q) => q.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(r.out.join("\n")).toContain("연락처 동기화를 요청했습니다(요청 ID req-smb_app_state_sync)");
    expect(r.out.join("\n")).toContain("0~1일 · 1~90일 · 90~180일");
    const events = await syncEvents();
    expect(events.map((e) => [e.sync_type, e.waba_id, e.phone_number_id, e.data, e.actor])).toEqual([
      ["smb_app_state_sync", WABA, PHONE, { request_id: "req-smb_app_state_sync" }, "g9crm"],
      ["history", WABA, PHONE, { request_id: "req-history" }, "g9crm"],
    ]);

    r = await run("wa-sync", { type: "history" });
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).toContain("이력: 이미 요청했습니다");
    expect(r.out.join("\n")).toContain("한 번만");
    expect(r.out.at(-1)).toBe("새로 요청할 것이 없습니다");
    // even after the window: nothing to ask, no refusal
    r = await run("wa-sync", {}, env(), new Date(NOW.getTime() + 48 * 3_600_000));
    expect(r.code).toBe(0);
    expect(syncPosts()).toHaveLength(2);
  });

  it("--type contacts, then --type history later", async () => {
    await connect(hoursAgo(2));
    await webhook(WABA, hoursAgo(1));
    expect((await run("wa-sync", { type: "contacts" })).code).toBe(0);
    expect(syncPosts()).toEqual(["smb_app_state_sync"]);
    expect((await run("wa-sync", { type: "history" })).code).toBe(0);
    expect(syncPosts()).toEqual(["smb_app_state_sync", "history"]);
    const r = await run("wa-sync", { type: "both" });
    expect(r.out.filter((l) => l.includes("이미 요청했습니다"))).toHaveLength(2);
  });

  it("a failed contacts request stops before the history; a failed history keeps the contacts record", async () => {
    await connect(hoursAgo(2));
    await webhook(WABA, hoursAgo(1));
    mock.on(`POST /${PHONE}/smb_app_data`, { status: 400, json: { error: { message: `Invalid OAuth access token ${TOKEN}`, code: 190 } } });
    let r = await run("wa-sync");
    expect(r.code).toBe(1);
    expect(syncPosts()).toEqual(["smb_app_state_sync"]);
    expect(r.err.join("\n")).toContain("연락처 동기화 요청 실패");
    expect(r.err.join("\n")).toContain("다시 연결");
    expect(r.err.join("\n")).toContain("이력은 요청하지 않았습니다");
    expect(await syncEvents()).toEqual([]);

    mock.requests.length = 0;
    mock.on(`POST /${PHONE}/smb_app_data`, (q) =>
      JSON.parse(q.body).sync_type === "history" ? { status: 500, json: { error: { message: "Service temporarily unavailable", code: 2 } } } : { json: { request_id: "req-c" } },
    );
    r = await run("wa-sync");
    expect(r.code).toBe(1);
    expect(syncPosts()).toEqual(["smb_app_state_sync", "history"]);
    expect((await syncEvents()).map((e) => e.sync_type)).toEqual(["smb_app_state_sync"]);
    expect(r.err.join("\n")).toContain("이력 동기화 요청 실패");
  });

  it("two runs at once ask Meta once per type", async () => {
    await connect(hoursAgo(2));
    await webhook(WABA, hoursAgo(1));
    mock.on(`POST /${PHONE}/smb_app_data`, (q) => ({ delayMs: 50, json: { request_id: `req-${JSON.parse(q.body).sync_type}` } }));
    const [a, b] = await Promise.all([run("wa-sync"), run("wa-sync")]);
    expect([a.code, b.code]).toEqual([0, 0]);
    expect(syncPosts().sort()).toEqual(["history", "smb_app_state_sync"]);
    expect(await syncEvents()).toHaveLength(2);
  });

  it("bad flags or environment are ConfigErrors (exit 2 in the CLI); the database is closed after every run", async () => {
    await expect(run("wa-sync", { type: "all" })).rejects.toBeInstanceOf(ConfigError);
    await expect(run("wa-sync", {}, env({ WA_ACCESS_TOKEN: undefined }))).rejects.toThrow(/WA_ACCESS_TOKEN/u);
    await expect(run("wa-sync", {}, env({ WA_ACCESS_TOKEN: "bad token with spaces 0000000" }))).rejects.toThrow(/접근 토큰 형식/u);
    await expect(run("wa-sync", {}, env({ WA_WABA_ID: undefined, WA_PHONE_NUMBER_ID: undefined }))).rejects.toBeInstanceOf(ConfigError);
    await expect(run("wa-sync", {}, env({ WA_PHONE_NUMBER_ID: undefined }))).rejects.toThrow(/WA_PHONE_NUMBER_ID 가 없습니다/u);
    await expect(run("wa-sync", {}, env({ WA_WABA_ID: "12x" }))).rejects.toThrow(/WA_WABA_ID/u);
    await expect(run("wa-sync", {}, env({ WA_GRAPH_BASE: "http://graph.example.test" }))).rejects.toBeInstanceOf(ConfigError);
    const before = closes;
    await run("wa-sync");
    await run("wa-status");
    expect(closes).toBe(before + 2);
  });
});

describe("wa-subscribe", () => {
  it("subscribes the app, records the event and reports Graph failures with exit 1", async () => {
    let r = await run("wa-subscribe");
    expect(r.code).toBe(0);
    expect(r.out[0]).toContain("앱 구독을 마쳤습니다");
    expect(mock.requests.map((q) => [q.method, q.path, q.headers.authorization])).toEqual([["POST", `/${WABA}/subscribed_apps`, `Bearer ${TOKEN}`]]);
    expect((await repo().recent(5)).map((e) => [e.kind, e.waba_id, e.phone_number_id, e.actor])).toEqual([["subscribed", WABA, PHONE, "g9crm"]]);
    mock.on(`POST /${WABA}/subscribed_apps`, { json: { success: false } });
    r = await run("wa-subscribe");
    expect(r.code).toBe(1);
    mock.on(`POST /${WABA}/subscribed_apps`, { status: 403, json: { error: { message: "(#200) Permissions error", code: 200 } } });
    r = await run("wa-subscribe");
    expect(r.code).toBe(1);
    expect(r.err[0]).toContain("권한");
    expect(await repo().recent(5)).toHaveLength(1);
    await expect(run("wa-subscribe", {}, env({ WA_WABA_ID: undefined }))).rejects.toBeInstanceOf(ConfigError);
  });
});

describe("wa-status", () => {
  it("before any connection: the account, '연결 전' and the inbox counts; --brief within 3 lines", async () => {
    let r = await run("wa-status", {}, { WA_GRAPH_BASE: mock.base });
    expect(r.code).toBe(0);
    expect(r.out[0]).toContain("연결 전");
    expect(r.all).toContain("연결: 기록 없음");
    expect(r.all).toContain("수신함: 대기 0 · 처리 0 · 보류 0");
    r = await run("wa-status", { brief: true });
    expect(r.code).toBe(0);
    expect(r.out.length).toBeLessThanOrEqual(3);
    expect(r.out[0]).toBe("연결 기록 없음 — sudo g9crm wa connect");
  });

  it("after connecting: KST times, the 24 h deadline, subscription, sync, account_update and the last webhook", async () => {
    const c = await connect(hoursAgo(2));
    await repo().add({ kind: "subscribed", at: hoursAgo(1.9), waba_id: WABA, phone_number_id: PHONE, actor: "g9crm:connect" });
    await repo().add({ kind: "account_update", at: hoursAgo(1.8), waba_id: WABA, data: { event: "PARTNER_ADDED" }, actor: "meta:webhook" });
    await repo().add({ kind: "account_update", at: hoursAgo(1.7), data: { event: "SAMPLE" }, actor: "meta:webhook" });
    let r = await run("wa-status");
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe(`계정: WABA ${WABA} · 전화번호 ID ${PHONE}`);
    expect(r.all).toContain(`연결: ${kstTime(c.at)}`);
    expect(r.all).toContain("2026-10-13 13:00 KST");
    expect(r.all).toContain("동기화 마감 2026-10-14 13:00 KST (22시간 0분 남음)");
    expect(r.all).toContain(`앱 구독: ${kstTime(hoursAgo(1.9))}`);
    expect(r.all).toContain("동기화 요청: 연락처 아직 · 이력 아직");
    expect(r.all).toContain("계정 알림(account_update): PARTNER_ADDED");
    expect(r.all).not.toContain("SAMPLE");
    expect(r.all).toContain("마지막 웹훅(이 계정, 연결 뒤): 아직 없음");
    expect(r.all).toContain("할 일: 다른 휴대폰에서 시험 메시지를");

    await webhook(WABA, hoursAgo(1));
    await repo().add({ kind: "sync_requested", at: hoursAgo(0.5), waba_id: WABA, phone_number_id: PHONE, sync_type: "smb_app_state_sync", data: { request_id: "r1" }, actor: "g9crm" });
    r = await run("wa-status");
    expect(r.all).toContain(`마지막 웹훅(이 계정, 연결 뒤): ${kstTime(hoursAgo(1))}`);
    expect(r.all).toContain(`동기화 요청: 연락처 ${kstTime(hoursAgo(0.5))} · 이력 아직`);
    expect(r.all).toContain("할 일: 연락처 · 이력 동기화 — sudo g9crm wa sync");
    r = await run("wa-status", { brief: true });
    expect(r.out).toHaveLength(3);
    expect(r.out[0]).toBe(`연결 ${kstTime(c.at)} · 앱 구독 됨 · 연락처 요청함 · 이력 아직`);
    expect(r.out[1]).toContain("마지막 웹훅 ");

    // a day later: the window has passed
    r = await run("wa-status", {}, env(), new Date(NOW.getTime() + 24 * 3_600_000));
    expect(r.all).toContain("(지남)");
    expect(r.all).toContain("이력 안 함(기한 지남)");
    expect(r.all).not.toContain("할 일");
    // the VM's ids differ from the connection, or are gone
    r = await run("wa-status", {}, env({ WA_WABA_ID: OTHER_WABA }));
    expect(r.all).toContain("주의: 위 계정 ID 가 마지막 연결과 다릅니다");
    r = await run("wa-status", {}, { WA_GRAPH_BASE: mock.base });
    expect(r.out[0]).toBe("계정: 없음 (wa-ids.env 의 WA_WABA_ID · WA_PHONE_NUMBER_ID)");
    expect(r.all).toContain("할 일: VM 에 계정 ID(wa-ids.env)가 없습니다");
  });

  it("--remote: the number's last 4 digits only, a clean verified name, platform and our app among the subscribers", async () => {
    await connect(hoursAgo(2));
    mock.on(`GET /${PHONE}`, { json: { id: PHONE, display_phone_number: "+1 555-010-4321", verified_name: "G9 Test\u001b[31m Motors‮", platform_type: "CLOUD_API", quality_rating: "GREEN" } });
    mock.on(`GET /${WABA}/subscribed_apps`, { json: { data: [{ whatsapp_business_api_data: { id: APP_ID, name: "G9 Test App" } }] } });
    let r = await run("wa-status", { remote: true }, env({ WA_APP_ID: APP_ID }));
    expect(r.code).toBe(0);
    expect(r.all).toContain("번호: 끝 4321 · 이름 G9 Test [31m Motors · 플랫폼 CLOUD_API · 품질 GREEN");
    expect(r.all).not.toContain("555");
    expect(r.all).not.toContain("\u001b");
    expect(r.all).toContain(`구독 앱: 1개 · 이 앱(${APP_ID}) 있음`);
    expect(mock.requests.map((q) => q.headers.authorization)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);

    mock.on(`GET /${PHONE}`, { json: { id: PHONE, display_phone_number: "12", platform_type: "ON_PREMISE" } });
    mock.on(`GET /${WABA}/subscribed_apps`, { json: { data: [] } });
    r = await run("wa-status", { remote: true }, env({ WA_APP_ID: APP_ID }));
    expect(r.all).toContain("번호: 알 수 없음");
    expect(r.all).toContain("CLOUD_API 가 아님");
    expect(r.all).toContain("없음 — sudo g9crm wa subscribe");
    r = await run("wa-status", { remote: true });
    expect(r.all).toContain("WA_APP_ID 가 없어");

    mock.on(`GET /${PHONE}`, { status: 401, json: { error: { message: `Error validating access token: ${TOKEN}`, code: 190, error_subcode: 463 } } });
    r = await run("wa-status", { remote: true });
    expect(r.code).toBe(1);
    expect(r.all).toContain("번호: Meta 확인 실패 — Graph API 401 · 코드 190/463");
  });

  it("--remote without the token: skipped (exit 0) before connecting, exit 2 when only the token is missing", async () => {
    let r = await run("wa-status", { remote: true }, { WA_GRAPH_BASE: mock.base });
    expect(r.code).toBe(0);
    expect(r.all).toContain("건너뜀 — 연결 전입니다");
    r = await run("wa-status", { remote: true }, env({ WA_ACCESS_TOKEN: undefined }));
    expect(r.code).toBe(2);
    expect(r.err[0]).toContain("WA_ACCESS_TOKEN 이 없습니다");
    expect(mock.requests).toHaveLength(0);
    await expect(run("wa-status", { remote: true, brief: true })).rejects.toBeInstanceOf(ConfigError);
    await expect(run("wa-status", {}, env({ WA_APP_ID: "app" }))).rejects.toBeInstanceOf(ConfigError);
  });

  it("formatting helpers", () => {
    expect(kstTime("2026-10-13T06:00:00.000Z")).toBe("2026-10-13 15:00 KST");
    expect(remaining("2026-10-13T06:30:00Z", NOW)).toBe("30분 남음");
    expect(remaining("2026-10-13T08:15:00Z", NOW)).toBe("2시간 15분 남음");
    expect(remaining("2026-10-13T05:00:00Z", NOW)).toBe("지남");
    expect(lastFour("+82 10-1234-5678")).toBe("5678");
    expect(lastFour("+1 2")).toBeNull();
    expect(plain("a\u0000b​c\nd")).toBe("a b c d");
    expect(plain("  ")).toBeNull();
    const s = { now: NOW, ids: null, connection: null, deadline: null, subscribed: null, sync: { smb_app_state_sync: null, history: null }, accountUpdate: null, webhook: null, inbox: { pending: 1, processed: 2, parked: 3 } };
    expect(formatBrief(s)).toEqual(["연결 기록 없음 — sudo g9crm wa connect", "수신함 대기 1 · 처리 2 · 보류 3"]);
  });
});

describe("privacy page", () => {
  const today = "2026-10-13";

  it("validates the company, the contact address and the date", () => {
    expect(checkPrivacyInput({ company: "  G9 Auto Traders ", contact: "privacy@example.test" }, today)).toEqual({ company: "G9 Auto Traders", contact: "privacy@example.test", date: today });
    expect(checkPrivacyInput({ company: "가".repeat(80), contact: "a@b.co", date: "2026-02-28" }, today).date).toBe("2026-02-28");
    for (const company of ["", "   ", "가".repeat(81), "G9 <b>", "G9\u0007", "G9‮evil", "G9\nTraders", undefined]) {
      expect(() => checkPrivacyInput({ company, contact: "a@b.co" }, today), JSON.stringify(company)).toThrow(ConfigError);
    }
    for (const contact of ["", "no-at.example.test", "a@b", "a b@c.co", "<a>@b.co", "a@b.c", "a\u0007@b.co", "a@@b.co", `${"x".repeat(65)}@b.co`, undefined]) {
      expect(() => checkPrivacyInput({ company: "G9", contact }, today), JSON.stringify(contact)).toThrow(ConfigError);
    }
    for (const date of ["2026-02-30", "2026/10/13", "13-10-2026", "2026-1-3"]) {
      expect(() => checkPrivacyInput({ company: "G9", contact: "a@b.co", date }, today), date).toThrow(ConfigError);
    }
  });

  it("escapes every value and has the sections, Korean first, with no scripts or external resources", () => {
    const html = renderPrivacyPage({ company: `G9 & "Sons" 'Auto' <script>alert(1)</script>`, contact: "a&b'c@example.test", date: today });
    expect(html.startsWith("<!doctype html>\n<html lang=\"ko\">")).toBe(true);
    expect(html.trimEnd().endsWith("</html>")).toBe(true);
    expect(html).toContain("G9 &amp; &quot;Sons&quot; &#x27;Auto&#x27; &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("a&amp;b&#x27;c@example.test");
    expect(html).not.toMatch(/<script|<link|<img|<iframe|src=|@import|url\(|https?:\/\//iu);
    const ko = html.indexOf('<article lang="ko"');
    const en = html.indexOf('<article lang="en"');
    expect(ko).toBeGreaterThan(0);
    expect(en).toBeGreaterThan(ko);
    const KO_HEADINGS = ["운영자", "받는 WhatsApp 정보", "받는 Telegram 정보", "이용 목적", "보관 장소", "함께 처리하는 곳", "보관 기간", "정보 주체의 권리", "판매하지 않음", "변경"];
    const EN_HEADINGS = ["Who we are", "WhatsApp data we receive", "Telegram data we receive", "Why we use it", "Where it is kept", "Who else processes it", "How long we keep it", "Your rights", "We do not sell personal data", "Changes"];
    // every heading once, in this order, numbered 1-10 (the Telegram section right after the WhatsApp one)
    const headings = (part: string) => [...part.matchAll(/<h2>(\d+)\. ([^<]+)<\/h2>/gu)].map((m) => [Number(m[1]), m[2]]);
    expect(headings(html.slice(ko, en))).toEqual(KO_HEADINGS.map((h, i) => [i + 1, h]));
    expect(headings(html.slice(en))).toEqual(EN_HEADINGS.map((h, i) => [i + 1, h]));
    for (const s of ["프로필 이름", "첨부 파일의 메타데이터", "WhatsApp Business 앱의 연락처", "견적", "수출 거래", "서울 리전", "Meta", "30일", "STOP", "팔지 않습니다", `시행일: ${today}`]) {
      expect(html.slice(ko, en)).toContain(s);
    }
    for (const s of ["profile name", "metadata of their attachments", "Seoul region", "30 days", "unless the law requires", "Reply STOP", `Effective date: ${today}`]) {
      expect(html.slice(en)).toContain(s);
    }
    // what the AI service gets, without over-claiming (in both articles): the customer's names (the inquiry parser masks
    // them too since SCR-4; a name word that is also a car make or model stays) and the contact details the redaction
    // recognizes, named by examples that hold (the next test checks them). The parser's copy keeps digit runs, so bare
    // digits, "00971 …" or "phone number: …" reach it as written: the page says unrecognized ones may be sent as written
    expect(html.slice(ko, en)).toContain("<li>AI 서비스 — 문의 내용을 읽는 데 도움을 받을 수 있습니다. 이때 고객 이름(프로필 이름 · Telegram 이름 · 사용자 이름)과 알아볼 수 있는 연락처(이메일 · 메신저 아이디, '+'와 국가 번호로 쓰거나 앞에 'tel'을 붙인 전화번호 등)는 가린 뒤 보냅니다. 알아보지 못한 연락처(예: 숫자만 쓴 전화번호)는 쓴 그대로 전달될 수 있습니다. 이름 가운데 차량 제조사나 차종 이름과 같은 낱말은 문의를 읽는 데 필요해 그대로 둡니다.</li>");
    expect(html.slice(en)).toContain("<li>An AI service may help us read inquiries. Your name (your profile name, your Telegram name and username) and the contact details we can recognize (e-mail addresses, messenger IDs, phone numbers written with + and a country code or with 'tel' in front, and the like) are masked before anything is sent to it. Contact details we do not recognize (for example a phone number written as digits only) may be sent as written. A word of your name that is also a car make or model name is left as it is, because the inquiry needs it.</li>");
    for (const s of ["전화번호와 이름은 지운 뒤", "Phone numbers and names are removed", "과 전화번호 · 이메일 · 메신저 아이디는 가린 뒤", "), phone numbers, e-mail addresses and messenger IDs are masked"]) {
      expect(html, s).not.toContain(s);
    }
    // Telegram (kit 0.9.0): what is received, edits and deletions kept with a mark, attachments stored, the processor, retention, /stop
    const koTg = html.slice(html.indexOf("받는 Telegram 정보"), html.indexOf("이용 목적"));
    for (const s of ["Telegram Business", "Telegram 사용자 ID · @사용자 이름 · 프로필 이름 · 언어 설정", "1:1 대화", "고객 메시지와 직원 답장", "수정 · 삭제 표시", "삭제된 메시지도 삭제 표시와 함께 보관",
      "첨부 파일(20MB 이하)", "Google Cloud 서울 저장소에 보관", "전화번호 — 고객이 연락처를 공유할 때만"]) expect(koTg, s).toContain(s);
    for (const s of ["WhatsApp · Telegram 으로 받은", "Telegram — Telegram 서비스 제공자로서 메시지를 전달합니다", "서버는 한국 밖", "Telegram 웹훅 원본", "Telegram 에서는 /stop 을 보내거나 담당자에게 요청"]) {
      expect(html.slice(ko, en), s).toContain(s);
    }
    const enTg = html.slice(html.indexOf("Telegram data we receive"), html.indexOf("Why we use it"));
    for (const s of ["Telegram Business", "Telegram user ID, @username, profile name and language setting", "One-to-one chats", "edits and deletions marked", "a deleted message is kept, marked as deleted",
      "Attachments up to 20 MB", "Google Cloud storage in Seoul", "only when you share your contact"]) expect(enTg, s).toContain(s);
    // an edited Telegram message keeps its earlier versions (the worker's data.edits: the newest 10, a replaced attachment's
    // earlier file included) - said in both articles (SCR-1)
    expect(koTg).toContain("고친 메시지는 고치기 전 내용(최근 10개까지, 바꾼 첨부 파일 포함)도 함께 보관하고, 삭제된 메시지도 삭제 표시와 함께 보관합니다");
    expect(enTg).toContain("an edited message keeps its earlier versions (up to the last 10, a replaced attachment included), and a deleted message is kept, marked as deleted");
    for (const s of ["received through WhatsApp and Telegram", "as the provider of Telegram, it delivers the messages", "servers are outside Korea", "Raw webhook updates from Telegram are deleted after 30 days", "On Telegram, send /stop or ask our staff"]) {
      expect(html.slice(en), s).toContain(s);
    }
    // kit 0.12.11 ②: a photo's smaller screen copy for staff on the CRM screen, deleted after 14 days - in what is received and in the retention
    expect(koTg).toContain("고객이 보낸 사진 · 그림 파일은 담당자(승인자 · 직원)가 CRM 화면에서 눌러서 볼 수 있도록 600KB 이하의 화면용 사본(파일이 작으면 그 파일 그대로, 크면 Telegram 이 만든 작은 크기)을 함께 만들고, 이 사본은 14일 뒤 지웁니다");
    expect(enTg).toContain("For photos and image files you send, a screen copy of at most 600 KB is also made (the file itself when it is that small, otherwise a smaller size made by Telegram) so that our staff can open it on the CRM screen; that copy is deleted after 14 days");
    expect(html.slice(html.indexOf("보관 기간"), html.indexOf("정보 주체의 권리"))).toContain("<li>사진 · 그림 파일의 화면용 사본은 14일 뒤 지웁니다.</li>");
    expect(html.slice(html.indexOf("How long we keep it"), html.indexOf("Your rights"))).toContain("<li>Screen copies of photos and image files are deleted after 14 days.</li>");
  });

  it("the company Telegram account (kit 0.10.0): its contact list read to match buyers, only matched entries kept, only staff-approved messages sent - Korean and English", () => {
    const html = renderPrivacyPage({ company: "G9 Test", contact: "privacy@example.test", date: today });
    const koTg = html.slice(html.indexOf("받는 Telegram 정보"), html.indexOf("이용 목적"));
    const enTg = html.slice(html.indexOf("Telegram data we receive"), html.indexOf("Why we use it"));
    expect(koTg).toContain(
      "<p>회사 Telegram 계정의 연락처 목록도 읽습니다. 연락처를 회사의 바이어와 맞추는 데에만 쓰고, 바이어와 맞은 연락처만 보관합니다(이름 · 전화번호 · @사용자 이름 · Telegram 사용자 ID). 맞지 않은 연락처는 보관하지 않습니다.</p>",
    );
    expect(koTg).toContain("<p>회사 Telegram 계정으로는 담당자가 승인한 메시지만 보냅니다. 메시지를 자동으로 보내지 않습니다.</p>");
    expect(enTg).toContain(
      "<p>We also read the contact list of our company Telegram account. We use it only to match contacts to our buyers, and we keep only the contacts that match a buyer (name, phone number, @username and Telegram user ID). Contacts that do not match are not kept.</p>",
    );
    expect(enTg).toContain("<p>From our company Telegram account we send only messages that our staff approved. Messages are not sent automatically.</p>");
    // the bot's part as before, the contact list and the sending after it (not presented as received through the bot)
    expect(koTg.indexOf("회사 봇을 통해 받습니다")).toBeLessThan(koTg.indexOf("연락처 목록도 읽습니다"));
    expect(koTg.indexOf("<li>전화번호 — 고객이 연락처를 공유할 때만</li>")).toBeLessThan(koTg.indexOf("연락처 목록도 읽습니다"));
    expect(enTg.indexOf("through our bot connected to our company Telegram account")).toBeLessThan(enTg.indexOf("We also read the contact list"));
    // still no link, script or outside resource
    expect(html).not.toMatch(/<script|<link|<img|<iframe|src=|@import|url\(|https?:\/\//iu);
  });

  it("the AI sentence holds for both copies the AI service gets (inquiry parser, Claude relabel): names and recognizable contact details masked, a car word in a name kept", async () => {
    // what each path really sends: the fake client keeps the user content and declines, so nothing else runs
    const sent = async (via: "parser" | "relabel", text: string, names: string[]): Promise<string> => {
      const calls: string[] = [];
      const client: MessagesParseClient = {
        beta: {
          messages: {
            parse: async (p) => (calls.push(String((p.messages as Array<{ content: unknown }>)[0]!.content)), { stop_reason: "refusal", stop_details: { category: null }, parsed_output: null }),
          },
        },
      };
      const run = via === "parser"
        ? new ClaudeInquiryParser({ client, logger: { info: () => {}, warn: () => {} } }).parse(text, "C1", { names })
        : new ClaudeMessageClassifier({ model: "test-model", client }).classify(text, names);
      await expect(run).rejects.toThrow(/declined/u);
      expect(calls, via).toHaveLength(1);
      return calls[0]!;
    };
    const text = "Hi, Rustam Testov here. Call +998 90 123 45 67 or tel 90 765 43 21, mail rustam@example.test, @rustam_test01, telegram: rustam.t77. Need Camry 2020";
    for (const via of ["parser", "relabel"] as const) {
      const out = await sent(via, text, ["Rustam Testov", "rustam_test01"]);
      // the page's examples - 고객 이름, 이메일, 메신저 아이디, '+'와 국가 번호로 쓰거나 앞에 'tel'을 붙인 전화번호 - are
      // never sent; the inquiry is
      for (const s of ["Rustam", "rustam", "Testov", "998", "90 123 45 67", "765 43 21", "example.test", "t77"]) expect(out, `${via}: ${s}`).not.toContain(s);
      expect(out, via).toContain("Need Camry 2020");
      // 이름 가운데 차량 제조사나 차종 이름과 같은 낱말은 그대로: the customer Ray Kim asking for a Kia Ray
      expect(await sent(via, "Ray Kim here: need Kia Ray 2019", ["Ray Kim"]), via).toBe("Ray [NAME] here: need Kia Ray 2019");
    }
  });

  it("the command prints the page; the date defaults to today in KST", async () => {
    const r = await run("privacy-page", { company: "G9 Test", contact: "privacy@example.test" }, {}, new Date("2026-10-13T16:00:00Z"));
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    expect(r.out[0]).toContain("시행일 2026-10-14");
    expect(r.out[0]!.endsWith("</html>")).toBe(true);
    await expect(run("privacy-page", { company: "G9", contact: "nope" })).rejects.toBeInstanceOf(ConfigError);
  });
});

describe("crm CLI exit codes", () => {
  it("main(): 0 done, 1 Graph failure, 2 refused or bad input; wa-connect flags and hand-over", { timeout: 180_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "crm-wa-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const dir = join(root, "db");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const printed = () => [...log.mock.calls, ...error.mock.calls].map((c) => c.join(" ")).join("\n");
    try {
      // no database needed
      expect(await main(["privacy-page", "--company", "G9 Test", "--contact", "privacy@example.test", "--date", "2026-10-13"], {})).toBe(0);
      expect(String(log.mock.calls.at(-1)?.[0])).toContain("<!doctype html>");
      expect(await main(["privacy-page", "--company", "G9 Test", "--contact", "bad"], {})).toBe(2);
      expect(await main(["wa-sync"], {})).toBe(2);
      expect(await main(["wa-sync", "--type", "all"], env())).toBe(2);
      expect(await main(["wa-connect"], {})).toBe(2);
      expect(await main(["wa-connect", "--result-fd", "2"], {})).toBe(2);
      expect(await main(["wa-connect", "--result-fd", "3", "--timeout-minutes", "0"], {})).toBe(2);
      expect(await main(["wa-connect", "--result-fd", "3", "--timeout-minutes", "61"], {})).toBe(2);
      expect(await main(["wa-connect", "--result-fd", "3", "--port", "70000"], {})).toBe(2);
      expect(connectCalls).toHaveLength(0);

      // with a temp PGlite database (migrated by the command)
      expect(await main(["--pglite", dir, "wa-sync"], env())).toBe(2);
      expect(printed()).toContain("연결 기록이 없습니다");
      expect(await main(["--pglite", dir, "wa-status", "--brief"], env())).toBe(0);
      mock.on(`POST /${WABA}/subscribed_apps`, { status: 500, json: { error: { message: "Unknown error", code: 1 } } });
      expect(await main(["--pglite", dir, "wa-subscribe"], env())).toBe(1);
      mock.on(`POST /${WABA}/subscribed_apps`, { json: { success: true } });
      expect(await main(["--pglite", dir, "wa-subscribe"], env())).toBe(0);
      expect(await main(["--pglite", dir, "wa-connect", "--result-fd", "5", "--timeout-minutes", "7"], { ...env(), WA_APP_ID: APP_ID })).toBe(0);
      expect(connectCalls).toHaveLength(1);
      expect(connectCalls[0]!.opts).toMatchObject({ port: 8792, timeoutMinutes: 7, resultFd: 5 });
      expect(typeof connectCalls[0]!.opts.log).toBe("function");
      expect(connectCalls[0]!.dbOpen).toBe(true);
      expect(connectCalls[0]!.env.WA_APP_ID).toBe(APP_ID);
      const check = await openPglite(dir);
      const kinds = (await check.query<{ kind: string }>("SELECT kind FROM crm_wa_onboarding_events ORDER BY id")).rows.map((r) => r.kind);
      await check.close();
      expect(kinds).toEqual(["subscribed"]);
      expect(printed()).not.toContain(TOKEN);
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });
});

// ------------------------------------------------------------------ real PostgreSQL (PGlite serialises transactions by itself)

const PG_BIN = process.env.CRM_TEST_PG_BIN ?? "/usr/lib/postgresql/16/bin";
const isRoot = userInfo().uid === 0;
function postgresOwner(): { uid: number; gid: number } | null {
  try {
    return { uid: Number(execFileSync("id", ["-u", "postgres"], { encoding: "utf8" }).trim()), gid: Number(execFileSync("id", ["-g", "postgres"], { encoding: "utf8" }).trim()) };
  } catch {
    return null;
  }
}
function pgvectorInstalled(): boolean {
  try {
    return existsSync(join(execFileSync(join(PG_BIN, "pg_config"), ["--sharedir"], { encoding: "utf8" }).trim(), "extension", "vector.control"));
  } catch {
    return false;
  }
}
const pgOwner = isRoot ? postgresOwner() : null;
const noLivePg = !existsSync(join(PG_BIN, "initdb")) ? `no PostgreSQL server binaries in ${PG_BIN}` : !pgvectorInstalled() ? "pgvector is not installed" : isRoot && !pgOwner ? "root without a postgres user" : null;
const pgRun = (cmd: string, args: string[]) =>
  execFileSync(...((isRoot ? ["runuser", ["-u", "postgres", "--", join(PG_BIN, cmd), ...args]] : [join(PG_BIN, cmd), args]) as [string, string[]]), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

describe.skipIf(noLivePg !== null)(`wa-sync on live PostgreSQL (${noLivePg ?? PG_BIN})`, () => {
  it("runs at once over node-postgres: the advisory lock lets Meta be asked once per type", { timeout: 120_000 }, async () => {
    const dir = mkdtempSync(isRoot ? "/tmp/crm-wa-pg-" : join(process.env.CRM_TEST_PG_DIR ?? tmpdir(), "crm-wa-pg-"));
    if (pgOwner) chownSync(dir, pgOwner.uid, pgOwner.gid);
    const data = join(dir, "data");
    let started = false;
    try {
      pgRun("initdb", ["-D", data, "-U", "crm_test", "--auth=trust", "-E", "UTF8", "--no-locale", "--no-sync"]);
      const port = await new Promise<number>((ok, ko) => {
        const s = createServer();
        s.once("error", ko);
        s.listen(0, "127.0.0.1", () => {
          const p = (s.address() as { port: number }).port;
          s.close(() => ok(p));
        });
      });
      pgRun("pg_ctl", ["-D", data, "-l", join(dir, "server.log"), "-w", "-t", "60", "-o", `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, "start"]);
      started = true;
      const admin = pgDb(`postgresql://crm_test@127.0.0.1:${port}/postgres`, { max: 1 });
      await admin.query("CREATE DATABASE crm");
      await admin.close();
      const url = `postgresql://crm_test@127.0.0.1:${port}/crm`;
      const live = pgDb(url, { max: 2 });
      try {
        await migrate(live);
        await new WaOnboardingRepository(live).add({ kind: "connected", at: hoursAgo(2), waba_id: WABA, phone_number_id: PHONE, actor: "g9crm:connect" });
        const { id } = await new MessageRepository(live).insertInbox(Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: WABA, changes: [] }] })));
        await live.query("UPDATE crm_wa_inbox SET received_at = $1 WHERE id = $2::bigint", [hoursAgo(1), id]);
        mock.requests.length = 0;
        mock.on(`POST /${PHONE}/smb_app_data`, (q) => ({ delayMs: 150, json: { request_id: `req-${JSON.parse(q.body).sync_type}` } }));
        const lines: string[] = [];
        const codes = await Promise.all(
          [1, 2, 3].map(() => waCommand("wa-sync", {}, env(), { openDb: async () => pgDb(url, { max: 4 }), out: (l) => lines.push(l), err: (l) => lines.push(l), now: () => NOW })),
        );
        expect(codes).toEqual([0, 0, 0]);
        expect(syncPosts().sort()).toEqual(["history", "smb_app_state_sync"]);
        expect((await new WaOnboardingRepository(live).recent(10)).filter((e) => e.kind === "sync_requested")).toHaveLength(2);
        expect(lines.filter((l) => l.includes("이미 요청했습니다"))).toHaveLength(4);
      } finally {
        await live.close();
      }
    } finally {
      if (started) pgRun("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
