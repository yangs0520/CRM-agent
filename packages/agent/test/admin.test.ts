import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { internalTable } from "../src/admin/approvals.js";
import { hostHeaderOk, isLoopback, makeAdminServer, startAdminServer } from "../src/admin/server.js";
import { AgentConfig, TRIAL_STANDIN_FINGERPRINT, Vehicle } from "@crm/contracts";
import { kst, kstDayStart, maskPhone, maskPhoneShort } from "../src/admin/messages.js";
import { classifyMessage, type LabelHit } from "../src/messages/classify.js";
import { ClaudeMessageClassifier, hitsFromExtraction, type ClaudeMessageLabeler } from "../src/messages/claude.js";
import { markSegments } from "../src/messages/display.js";
import { AccountPinError } from "../src/parser/claude.js";
import { AdminInputError, CrmRepository, MessageRepository, parseThresholdScope, SettingsStore, type Db, type MediaMeta } from "../src/storage/index.js";
import { DispatchApprovals, SEND_CANCEL_TOO_LATE, SEND_CANCEL_TRIED, SEND_CANCEL_WINDOW_OVER, SEND_CANCELLED, SEND_NOW_NOTE } from "../src/v6/approvals.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

let db: Db;
let store: SettingsStore;
let server: Server;

beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
  store = new SettingsStore(db, "postgresql://db.internal:5432/crm");
  server = await startAdminServer(store, { port: 0, approvals: new DispatchApprovals(new CrmRepository(db), () => "2026-10-10T09:00:00.000Z") });
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
});
afterAll(async () => db?.close());

function call(method: string, path: string, body?: string, host?: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: host ?? `127.0.0.1:${port}` };
    if (body !== undefined) Object.assign(headers, { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(Buffer.byteLength(body)) });
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

const csrfOf = (page: string) => /name="csrf" value="([^"]+)"/.exec(page)![1]!;
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();

describe("admin screen", () => {
  it("binds to loopback only and checks the Host header", () => {
    for (const host of ["0.0.0.0", "10.0.0.5", "example.com", "::", "fe80::1%eth0"]) expect(() => makeAdminServer(store, { host })).toThrow(/loopback/);
    expect(isLoopback("127.0.0.2") && isLoopback("::1") && isLoopback("0:0:0:0:0:0:0:1") && isLoopback("::ffff:127.0.0.1")).toBe(true);
    expect(hostHeaderOk("127.0.0.1:8765") && hostHeaderOk("localhost:8765") && hostHeaderOk("[::1]:8765")).toBe(true);
    expect(hostHeaderOk("evil.example:8765") || hostHeaderOk(null) || hostHeaderOk("127.0.0.1.evil.example")).toBe(false);
  });

  it("shows and changes the markup", async () => {
    let res = await call("GET", "/");
    expect(res.status).toBe(200);
    expect(res.text).toContain("제시용 가산 비율");
    expect(res.text).toContain('value="1.25"');
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    for (const s of ["자사 낙찰", "예측 낙찰가", "희망가", "₩2,500만", "자사 매입", "매입가 × 1.25", "판매 완료"]) expect(res.text).toContain(s);
    expect(res.text).toContain("postgresql://db.internal:5432/crm");
    expect(res.text).toContain("자사 낙찰 여부·실거래가 종류 칸이 없어");

    // no CSRF token -> refused, nothing changes
    res = await call("POST", "/settings/offer-markup", form({ offer_markup: "1.4" }));
    expect(res.status).toBe(403);
    expect((await store.loadConfig()).offer_markup).toBe(1.25);

    const token = csrfOf((await call("GET", "/")).text);
    res = await call("POST", "/settings/offer-markup", form({ csrf: token, offer_markup: "1.30", actor: "kim", note: "test" }));
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/?saved=1");
    expect((await store.loadConfig()).offer_markup).toBe(1.3);

    res = await call("GET", "/?saved=1");
    for (const s of ["저장했습니다", 'value="1.30"', "kim", "1.25 → <strong>1.30</strong>"]) expect(res.text).toContain(s);

    res = await call("POST", "/settings/offer-markup", form({ csrf: token, offer_markup: "0.5" }));
    expect(res.status).toBe(400);
    expect(res.text).toContain("1.00 ~ 3.00");
    expect((await store.loadConfig()).offer_markup).toBe(1.3);

    res = await call("GET", "/api/settings");
    expect(JSON.parse(res.text)).toMatchObject({ offer_markup: 1.3, min: 1, max: 3 });
  });

  it("sets the USD / EUR quote rates with an audit trail", async () => {
    let res = await call("GET", "/");
    expect(res.text).toContain("견적 통화 · 환율");
    expect(res.text).toContain("1350.00 원");
    const token = csrfOf(res.text);
    expect((await call("POST", "/settings/fx-rate", form({ currency: "USD", rate: "1400" }))).status).toBe(403);
    res = await call("POST", "/settings/fx-rate", form({ csrf: token, currency: "EUR", rate: "1,520.5", actor: "lee", note: "매매기준율" }));
    expect([res.status, res.headers.location]).toEqual([303, "/?saved=1"]);
    expect((await store.loadConfig()).fx_rates.EUR).toBe(1520.5);
    for (const [cur, rate] of [["JPY", "9"], ["USD", "50"], ["USD", "abc"]]) {
      res = await call("POST", "/settings/fx-rate", form({ csrf: token, currency: cur!, rate: rate! }));
      expect(res.status, `${cur} ${rate}`).toBe(400);
    }
    const page = (await call("GET", "/?saved=1")).text;
    expect(page).toContain("환율 EUR");
    expect(page).toContain("1480.00 → <strong>1520.50</strong>");
    // 2,000만원 applied × 1.25 = ₩2,500만 -> 25,000,000 / 1520.5 = 16,441.3 -> €16,450
    expect(page).toContain("€16,450");
    // the markup is unaffected and a saved config keeps the admin rates
    expect((await store.loadConfig()).offer_markup).toBe(1.25);
  });

  it("sets the search-score threshold, range-checked and logged; 보정 전 while abs is not set", async () => {
    let res = await call("GET", "/");
    expect(res.text).toContain("검색 점수 기준 (threshold)");
    expect(res.text).toContain("활성 임베더 지문을 아직 모릅니다");
    expect(res.text).toContain("절대 보정 전 · 상대 0.55");
    expect(res.text).toContain('name="scope" value="default"');
    const token = csrfOf(res.text);
    expect((await call("POST", "/settings/score-threshold", form({ scope: "default", abs: "0.3", rel: "0.5" }))).status).toBe(403);
    for (const [abs, rel, msg] of [["0.3", "abc", "상대 기준은 숫자여야 합니다"], ["0.3", "1.2", "상대 기준은 0.00 ~ 1.00 사이여야 합니다"], ["-0.1", "0.5", "절대 기준은 0.00 ~ 1.00 사이여야 합니다"]] as const) {
      res = await call("POST", "/settings/score-threshold", form({ csrf: token, scope: "default", abs, rel }));
      expect(res.status, `${abs} ${rel}`).toBe(400);
      expect(res.text).toContain(msg);
    }
    // the form only writes the row it showed
    expect((await call("POST", "/settings/score-threshold", form({ csrf: token, scope: "sha256:0123456789abcdef", abs: "0.3", rel: "0.5" }))).status).toBe(409);
    expect((await store.loadConfig()).score_thresholds.default).toEqual({ abs: null, rel: 0.55 });
    res = await call("POST", "/settings/score-threshold", form({ csrf: token, scope: "default", abs: "0.325", rel: "0.6", actor: "park", note: "calibration set A" }));
    expect([res.status, res.headers.location]).toEqual([303, "/?saved=1"]);
    expect((await store.loadConfig()).score_thresholds.default).toEqual({ abs: 0.325, rel: 0.6 });
    const page = (await call("GET", "/?saved=1")).text;
    for (const s of ["검색 점수 기준 (기본값)", "절대 보정 전 · 상대 0.55 → <strong>절대 0.325 · 상대 0.60</strong>", "park", "calibration set A"]) expect(page, s).toContain(s);
    expect(JSON.parse((await call("GET", "/api/settings")).text).score_threshold).toMatchObject({ fingerprint: null, scope: "default", abs: 0.325, rel: 0.6, abs_range: [0, 1], rel_range: [0, 1] });
    // the trial stand-in row is untouched, and an agent saving its config keeps the admin values
    expect((await store.loadConfig()).score_thresholds.by_fingerprint).toEqual({ [TRIAL_STANDIN_FINGERPRINT]: { abs: 0.4, rel: 0.55 } });
    await store.saveConfig(AgentConfig.parse({}), { keepAdminSettings: true });
    expect((await store.loadConfig()).score_thresholds.default).toEqual({ abs: 0.325, rel: 0.6 });
    // a blank absolute floor is 보정 전 again
    await store.setScoreThreshold("default", " ", "0.55");
    expect((await call("GET", "/")).text).toContain("절대 보정 전 · 상대 0.55");
  });

  it("edits the row of the active embedder fingerprint, from the newest stored search", async () => {
    const repo = new CrmRepository(db);
    const fp = "sha256:" + "ab".repeat(32);
    expect(await repo.latestEmbedderFingerprint()).toBeNull();
    await repo.upsertCustomer({ customer_id: "C1", name: "Buyer", channel: "whatsapp" });
    for (const [id, at, f] of [["S1", "2026-10-09T08:00:00Z", "sha256:old"], ["S2", "2026-10-10T08:00:00Z", fp]] as const) {
      await repo.saveSearch({ search_id: id, inquiry_id: "Q1", customer_id: "C1", release_id: "vr-6.0.0-e1", created_at: at, threshold: { fingerprint: f } } as Parameters<CrmRepository["saveSearch"]>[0]);
    }
    expect(await repo.latestEmbedderFingerprint()).toBe(fp);
    await new Promise((r) => server.close(r));
    server = await startAdminServer(store, { port: 0, activeFingerprint: () => repo.latestEmbedderFingerprint() });
    let res = await call("GET", "/");
    expect(res.text).toContain(fp);
    expect(res.text).toContain("아직 이 지문의 값이 없어 기본값 적용 중");
    expect(res.text).toContain("절대 보정 전 · 상대 0.55");
    res = await call("POST", "/settings/score-threshold", form({ csrf: csrfOf(res.text), scope: fp, abs: "0.42", rel: "0.55" }));
    expect(res.status).toBe(303);
    const cfg = await store.loadConfig();
    expect(cfg.score_thresholds.by_fingerprint[fp]).toEqual({ abs: 0.42, rel: 0.55 });
    expect(cfg.score_thresholds.default).toEqual({ abs: null, rel: 0.55 });
    expect((await call("GET", "/")).text).toContain("이 지문의 값");
    expect(() => parseThresholdScope("sha256:<script>")).toThrow(AdminInputError);
  });

  it("approves or rejects dispatch plans before anything is enqueued", async () => {
    const repo = new CrmRepository(db);
    await repo.upsertCustomer({ customer_id: "C1", name: "Buyer", channel: "whatsapp" });
    for (const id of ["D1", "D2"]) await repo.recordDispatch({ dispatch_id: id, inquiry_id: "Q1", channel: "whatsapp", created_at: "2026-10-10T08:00:00Z", subject: `[문의 Q1] ${id}`, body: "1. 2021 Kia Sorento · 가격 ₩3,988만", recipient_ids: ["C1"], lot_keys: ["kcar|R1|172|B|2001"], currency: "KRW" });
    let res = await call("GET", "/");
    expect(res.text).toContain("승인 대기 2건 보기");
    res = await call("GET", "/approvals");
    expect(res.status).toBe(200);
    expect(res.text).toContain("승인 대기 2건");
    expect(res.text).toContain("1. 2021 Kia Sorento");
    const token = csrfOf(res.text);
    expect((await call("POST", "/approvals/decide", form({ dispatch_id: "D1", decision: "approve", by: "kim" }))).status).toBe(403);
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "D1", decision: "approve", by: " " }));
    expect(res.status).toBe(400);
    expect(res.text).toContain("승인자 이름을 적어 주세요");
    expect((await db.query("SELECT 1 FROM crm_outbox")).rows).toHaveLength(0);
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "D1", decision: "approve", by: "kim", note: "ok" }));
    expect([res.status, res.headers.location]).toEqual([303, "/approvals?done=approved"]);
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "D2", decision: "reject", by: "kim" }));
    expect(res.headers.location).toBe("/approvals?done=rejected");
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "D1", decision: "reject", by: "kim" }));
    expect(res.status).toBe(400);
    expect(res.text).toContain("already approved");
    const outbox = await db.query<{ payload: unknown }>("SELECT payload FROM crm_outbox");
    expect(outbox.rows.map((r) => r.payload)).toEqual([{ dispatch_id: "D1" }]);
    const page = (await call("GET", "/approvals?done=approved")).text;
    expect(page).toContain("승인 대기 0건");
    expect(page).toContain("승인했습니다");
    expect(page).toMatch(/D1<\/code><\/td><td>승인<\/td><td>kim/);
  });

  it("kit 0.12.11: a Telegram approval waits its cancel window - the card says so; 최근 결정 shows a [보내기] as such, 보낼 차례 with its time and [보내기 취소] (a name required), then why it was not sent", async () => {
    await new Promise((r) => server.close(r));
    const repo = new CrmRepository(db);
    const approvals = new DispatchApprovals(repo, () => "2026-10-10T09:00:00.000Z", { telegramSend: true, sendDelaySeconds: 30 });
    server = await startAdminServer(store, { port: 0, approvals });
    await repo.upsertCustomer({ customer_id: "CTG-adm001", name: "Tg Buyer", channel: "telegram" });
    for (const id of ["draft-adm-a", "draft-adm-b", "draft-adm-c"]) {
      await repo.recordDispatch({ dispatch_id: id, inquiry_id: null, channel: "telegram", created_at: "2026-10-10T08:00:00Z", kind: "draft", subject: "직접 작성", body: "Hello", recipient_ids: ["CTG-adm001"], lot_keys: [], items: [], currency: null, drafted_by: "web:owner@example.com" });
    }
    let res = await call("GET", "/approvals");
    expect(res.text).toContain("승인하면 회사 Telegram 계정에서 이 내용 그대로 보냅니다 (Telegram 발송기가 차례로 보냄 — 승인 뒤 30초 동안은 아래 최근 결정에서 [보내기 취소])");
    // the dedicated address's [보내기] (cloud/bridge.ts sendNow): approved with its note; another approved here
    await approvals.approve("draft-adm-a", { by: "web:owner@example.com", note: SEND_NOW_NOTE });
    const token = csrfOf(res.text);
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "draft-adm-b", decision: "approve", by: "kim" }));
    expect([res.status, res.headers.location]).toEqual([303, "/approvals?done=approved"]);
    await approvals.approve("draft-adm-c", { by: "kim" });
    await db.query("UPDATE crm_dispatches SET send_state = 'sent', sent_at = '2026-10-10T09:00:40Z' WHERE dispatch_id = 'draft-adm-c'");
    const row = (page: string, id: string) => new RegExp(`<tr data-decided="${id}">[\\s\\S]*?</tr>`, "u").exec(page)?.[0] ?? "";
    res = await call("GET", "/approvals");
    expect(row(res.text, "draft-adm-a")).toContain("<td>승인 · 바로 보내기 — 전용 주소 로그인</td><td>web:owner@example.com</td>");
    expect(row(res.text, "draft-adm-a")).toContain("보낼 차례 (30초 뒤 09:00:30 UTC)");
    expect(row(res.text, "draft-adm-a")).toContain('<button type="submit" name="decision" value="cancel" class="sec">보내기 취소</button>');
    expect(row(res.text, "draft-adm-b")).toMatch(/<td>승인<\/td><td>kim<\/td>/u);
    expect(row(res.text, "draft-adm-c")).toContain("<td>보냄</td>");
    expect(row(res.text, "draft-adm-c")).not.toContain("보내기 취소");
    // a name is required; a send the sender took cannot be cancelled
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "draft-adm-a", decision: "cancel", by: " " }));
    expect([res.status, res.text.includes("취소하는 사람 이름을 적어 주세요")]).toEqual([400, true]);
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "draft-adm-c", decision: "cancel", by: "kim" }));
    expect([res.status, res.text.includes(SEND_CANCEL_TOO_LATE)]).toEqual([400, true]);
    expect((await call("POST", "/approvals/decide", form({ dispatch_id: "draft-adm-a", decision: "cancel", by: "kim" }))).status).toBe(403);
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "draft-adm-a", decision: "cancel", by: "kim" }));
    expect([res.status, res.headers.location]).toEqual([303, "/approvals?done=cancelled"]);
    const page = (await call("GET", "/approvals?done=cancelled")).text;
    expect(page).toContain("보내기를 취소했습니다 — 보내지 않습니다");
    expect(row(page, "draft-adm-a")).toContain(`보내지 못함: ${SEND_CANCELLED}`);
    expect(row(page, "draft-adm-a")).not.toContain("보내기 취소</button>");
    expect((await repo.getDispatch("draft-adm-a"))).toMatchObject({ status: "approved", send_cancelled_by: "kim" });
  });

  it("kit 0.12.11 review: [보내기 취소] only inside the window and for a send the sender never tried - no button and the same refusals as the screens' (SEND_CANCEL_TRIED · SEND_CANCEL_WINDOW_OVER)", async () => {
    await new Promise((r) => server.close(r));
    const repo = new CrmRepository(db);
    let clock = "2026-10-10T09:00:00.000Z";
    const approvals = new DispatchApprovals(repo, () => clock, { telegramSend: true, sendDelaySeconds: 30 });
    server = await startAdminServer(store, { port: 0, approvals });
    await repo.upsertCustomer({ customer_id: "CTG-adm002", name: "Tg Buyer", channel: "telegram" });
    for (const id of ["draft-win-a", "draft-win-b"]) {
      await repo.recordDispatch({ dispatch_id: id, inquiry_id: null, channel: "telegram", created_at: "2026-10-10T08:00:00Z", kind: "draft", subject: "직접 작성", body: "Hello", recipient_ids: ["CTG-adm002"], lot_keys: [], items: [], currency: null, drafted_by: "web:owner@example.com" });
      await approvals.approve(id, { by: "kim" });
    }
    // b: the sender took it and Telegram's answer was lost (an attempt counted, put back for later)
    await db.query("UPDATE crm_dispatches SET send_attempts = 1, next_send_at = '2026-10-10T09:01:00Z' WHERE dispatch_id = 'draft-win-b'");
    const row = (page: string, id: string) => new RegExp(`<tr data-decided="${id}">[\\s\\S]*?</tr>`, "u").exec(page)?.[0] ?? "";
    let res = await call("GET", "/approvals");
    expect(row(res.text, "draft-win-a")).toContain("보내기 취소</button>");
    expect(row(res.text, "draft-win-b")).toContain("보낼 차례 (60초 뒤 09:01:00 UTC)");
    expect(row(res.text, "draft-win-b")).not.toContain("보내기 취소</button>");
    const token = csrfOf(res.text);
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "draft-win-b", decision: "cancel", by: "kim" }));
    expect([res.status, res.text.includes(SEND_CANCEL_TRIED)]).toEqual([400, true]);
    // a: its window over (the sender not running) - no button, and the cancel refused
    clock = "2026-10-10T09:00:30.000Z";
    res = await call("GET", "/approvals");
    expect(row(res.text, "draft-win-a")).toContain("<td>보낼 차례</td>");
    expect(row(res.text, "draft-win-a")).not.toContain("보내기 취소</button>");
    res = await call("POST", "/approvals/decide", form({ csrf: token, dispatch_id: "draft-win-a", decision: "cancel", by: "kim" }));
    expect([res.status, res.text.includes(SEND_CANCEL_WINDOW_OVER)]).toEqual([400, true]);
    expect(await repo.getDispatch("draft-win-a")).not.toHaveProperty("send_cancelled_by");
  });

  it("approves a plan that carries KOLON lots like any other (kit 0.12.4, owner 2026-10-19 '1:1 제시도 KOLON 포함') - a mixed and a KOLON-only plan reach the outbox", async () => {
    const repo = new CrmRepository(db);
    await repo.upsertCustomer({ customer_id: "C1", name: "Buyer", channel: "whatsapp" });
    await repo.recordDispatch({ dispatch_id: "DK", inquiry_id: "Q1", channel: "whatsapp", created_at: "2026-10-10T08:00:00Z", subject: "[문의 Q1] 2대", body: "1. 2019 Kia Sorento\n2. 2020 Kia Sorento", recipient_ids: ["C1"], lot_keys: ["kcar|R1|172|B|2001", "kolon|1396|ANSEONG|A|1004"], currency: "KRW" });
    await repo.recordDispatch({ dispatch_id: "DKO", inquiry_id: "Q1", channel: "whatsapp", created_at: "2026-10-10T08:00:00Z", subject: "[문의 Q1] 1대", body: "1. 2020 Kia Sorento", recipient_ids: ["C1"], lot_keys: ["kolon|1396|ANSEONG|A|1005"], currency: "KRW" });
    const approvals = new DispatchApprovals(repo, () => "2026-10-10T09:00:00.000Z");
    await approvals.approve("DK", { by: "kim" });
    expect((await repo.getDispatch("DK"))?.status).toBe("approved");
    // the admin screen too: no KOLON refusal any more
    let res = await call("GET", "/approvals");
    expect(res.text).not.toContain("KOLON 출품이 든 발송입니다");
    res = await call("POST", "/approvals/decide", form({ csrf: csrfOf(res.text), dispatch_id: "DKO", decision: "approve", by: "kim" }));
    expect([res.status, res.headers.location]).toEqual([303, "/approvals?done=approved"]);
    const outbox = await db.query<{ payload: unknown }>("SELECT payload FROM crm_outbox ORDER BY id");
    expect(outbox.rows.map((r) => r.payload)).toEqual([{ dispatch_id: "DK" }, { dispatch_id: "DKO" }]);
  });

  it("shows the internal table beside the body: 차종·세대, 하위군, cluster names, house, round, entry, date and the requested keys - none of it in the body", async () => {
    const repo = new CrmRepository(db);
    await repo.upsertCustomer({ customer_id: "C1", name: "Buyer", channel: "whatsapp" });
    const key = "kcar|R1004|172|B|2001";
    const node = { node_key: "기아|쏘렌토|신형쏘렌토(MQ4)|디젤|A/T", node_label: "쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T", sub_key: "drive=4WD&seats=7인승&cc=2.2", sub_label: "4WD", source: "aaa" as const };
    await repo.upsertLot({ vehicle_id: key, lot_key: key, make: "kia", model: "sorento", year: 2021, mileage_km: 52_000, price: 30_800_000, fuel: "diesel", auction_house: "K Car", lot_no: "2001", auction_date: "2026-10-12", group: { ...node, cluster_ids: [11, 12] } });
    const details = { maker: "기아", name: { family: "쏘렌토", gen: "신형쏘렌토(MQ4)", trim: "시그니처" }, first_registration: "2021-03", year: 2021, km: 52_000, color: { raw: "흰색", group4: "CG_WHITE" }, fuel: { code: "FU_DSL", label: "디젤" }, cc: 2151, transmission: { code: "TR_AT", label: "오토" }, seats: 7, seats_source: "spec" };
    const clusters = [
      { id: 11, name: "알마티 VIP 고객군 선호", customer_label: null },
      { id: 12, name: "쏘렌토 낙찰 3,000~3,500만", customer_label: "7인승 가족형" },
    ];
    const spec = { maker: "기아", name: "쏘렌토", first_registration: "2021-03", year: 2021, km: 52_000, color4: "CG_WHITE", color_raw: null, fuel: "FU_DSL", cc: 2151, transmission: "TR_AT", seats: 7 };
    const search = { search_id: "S1", inquiry_id: "Q1", customer_id: "C1", release_id: "r1", created_at: "2026-10-10T08:00:00Z", mode: "spec", anything_basis: null, request: { spec }, lots: [{ lot_key: key, details, group: { ...node, clusters }, judgment: "판정 값 없음", reasons: ["seats 7", "미확인: 옵션 썬루프"] }] };
    await repo.saveSearch(search);
    const body = "■ 기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T\n   1. 기아 쏘렌토 신형쏘렌토(MQ4) 시그니처 · 2021년식 · 52,000 km · 7인승 가족형 · 가격 ₩3,850만";
    await repo.recordDispatch({ dispatch_id: "D9", inquiry_id: "Q1", channel: "whatsapp", created_at: "2026-10-10T08:00:00Z", subject: "[문의 Q1] 1대", body, recipient_ids: ["C1"], lot_keys: [key], currency: "KRW" });
    const page = (await call("GET", "/approvals")).text;
    expect(page).toContain("내부 확인 — 고객에게 보내지 않음");
    for (const s of [
      "<th>VIS (차량 식별키)</th>",
      '<td class="r">1</td><td class="nowrap">—</td>', // no VIN: no VIS
      "기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T",
      "<td>4WD</td>",
      "알마티 VIP 고객군 선호",
      "쏘렌토 낙찰 3,000~3,500만 (고객 표시: 7인승 가족형)",
      "K Car · 1004회 · 2001",
      "2026-10-12",
      "판정 판정 값 없음",
      '<span class="chip w">미확인: 옵션 썬루프</span>',
      "검색 방식: 제원 지정 (spec)",
      "요청 제원: 기아 쏘렌토 · 2021년식 · 최초등록 2021-03 · 52,000 km · 흰색·진주 · 디젤 · 2,151cc · 자동(토크컨버터) · 7인승",
      "기아 쏘렌토 신형쏘렌토(MQ4) 시그니처 · 2021년식(최초등록 2021-03) · 52,000 km · 흰색 · 디젤 · 2,151cc · 자동 · 7인승",
    ]) expect(page, s).toContain(s);
    const pre = /<pre>([\s\S]*?)<\/pre>/.exec(page)![1]!;
    for (const x of ["K Car", "1004", "2001", "2026-10-12", "알마티", "낙찰", "판정"]) expect(pre, x).not.toContain(x);
    // a dispatch without a stored search still lists what the lot key and the stored lot tell
    await repo.recordDispatch({ dispatch_id: "D8", inquiry_id: "Q-OLD", channel: "whatsapp", created_at: "2026-10-09T08:00:00Z", subject: "old", body: "1. old", recipient_ids: ["C1"], lot_keys: [key], currency: "KRW" });
    const again = (await call("GET", "/approvals")).text;
    expect(again).toContain("이 발송의 검색 기록이 없어 출품 키와 저장된 차량만 보여 줍니다.");
    expect(again).toContain("#11");
    // stored names are data: escaped
    const evil = { ...search, lots: [{ ...search.lots[0]!, group: { ...node, sub_label: "<b>4WD</b>", clusters: [{ id: 1, name: "<script>x</script>", customer_label: null }] } }] };
    const html = internalTable({ dispatch_id: "D7", status: "pending_approval", decided_by: null, decided_at: null, decision_note: null, inquiry_id: "Q1", lot_keys: [key] }, { searches: new Map([["Q1", [evil]]]), lots: new Map() });
    expect(html).not.toMatch(/<script>|<b>4WD/);
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
    // the VIS of the pick, else of the stored lot; a stored value that is no VIS is never shown
    const withVis = (vis: unknown, lotVis: string | null) =>
      internalTable({ dispatch_id: "D7", status: "pending_approval", decided_by: null, decided_at: null, decision_note: null, inquiry_id: "Q1", lot_keys: [key] }, { searches: new Map([["Q1", [{ ...search, lots: [{ ...search.lots[0]!, vis }] }]]]), lots: new Map(lotVis ? [[key, Vehicle.parse({ vehicle_id: key, make: "kia", model: "sorento", year: 2021, mileage_km: 1, price: 1, vis: lotVis })]] : []) });
    expect(withVis("NA123456", null)).toContain("<code>NA123456</code>");
    expect(withVis(null, "NB654321")).toContain("<code>NB654321</code>");
    expect(withVis("<b>12가3456</b>", null)).toContain('<td class="nowrap">—</td>');
  });

  it("escapes operator input on the page", async () => {
    const token = csrfOf((await call("GET", "/")).text);
    await call("POST", "/settings/offer-markup", form({ csrf: token, offer_markup: "1.5", actor: "<script>x</script>", note: `"'&` }));
    const page = (await call("GET", "/")).text;
    expect(page).not.toContain("<script>x");
    expect(page).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(page).toContain("&quot;&#x27;&amp;");
  });

  it("rejects foreign Host headers, oversized forms and other methods", async () => {
    expect((await call("GET", "/", undefined, "attacker.example")).status).toBe(400);
    expect((await call("POST", "/settings/offer-markup", "csrf=x&offer_markup=2", "attacker.example")).status).toBe(400);
    expect((await call("POST", "/settings/offer-markup", "a=" + "x".repeat(5000))).status).toBe(400);
    expect((await call("DELETE", "/")).status).toBe(405);
    expect((await call("GET", "/nope")).status).toBe(404);
  });
});

// ------------------------------------------------------------------ message log (R7) - synthetic customers, +1555010xxxx-style numbers

const NOW = new Date("2026-10-10T07:00:00Z"); // 16:00 KST

describe("message log (메시지 로그)", () => {
  let messages: MessageRepository;
  let crm: CrmRepository;
  const ids: Record<string, string> = {};

  async function restart(extra: Parameters<typeof startAdminServer>[1] = {}) {
    await new Promise((r) => server.close(r));
    server = await startAdminServer(store, { port: 0, approvals: new DispatchApprovals(crm, () => "2026-10-10T09:00:00.000Z"), messages, now: () => NOW, ...extra });
  }

  async function add(key: string, o: { customer: string | null; text: string | null; at: string; direction?: "in" | "out" | "echo"; state?: "open" | "doing" | "done"; media?: MediaMeta[]; source?: "live" | "history" | "import"; lang?: string; data?: Record<string, unknown> }) {
    const direction = o.direction ?? "in";
    const c = direction === "in" ? classifyMessage({ text: o.text, attachments: (o.media ?? []).map((m) => ({ type: m.kind as "image", filename: m.filename ?? null })) }) : null;
    const id = await messages.insertMessage({
      channel: "whatsapp", external_id: `wamid.${key}`, direction, source: o.source ?? "live", customer_id: o.customer, type: o.media?.length ? o.media[0]!.kind : "text",
      sent_at: o.at, text: o.text, media: o.media ?? null, lang: o.lang ?? null, labels: c?.labels ?? [], label_source: c ? "rules" : null, state: o.state ?? (direction === "in" ? "open" : "done"),
      data: { ...(o.data ?? {}), ...(c?.refs.length ? { refs: c.refs.map((r) => ({ kind: r.kind, value: r.value })) } : {}) },
    });
    ids[key] = id!;
  }

  beforeEach(async () => {
    messages = new MessageRepository(db);
    crm = new CrmRepository(db);
    await crm.upsertCustomer({ customer_id: "CWA-0000000001", name: "Test Aziz", channel: "whatsapp", phone: "+998000000001", country: "UZ", language: "ru", created_at: "2026-10-08T00:10:00Z" });
    await crm.upsertCustomer({ customer_id: "CWA-0000000002", name: "Test Mohammed", channel: "whatsapp", phone: "+962000000002", country: "JO", language: "ar", created_at: "2026-10-09T00:10:00Z" });
    await crm.upsertCustomer({ customer_id: "CWA-0000000003", name: "<script>alert(1)</script>", channel: "whatsapp", phone: "+15550100003", language: "en", created_at: "2026-10-10T01:00:00Z" });
    await crm.upsertCustomer({ customer_id: "CWA-0000000004", name: "Test Kwame", channel: "whatsapp", phone: "+15550100004", country: "GH", language: "en", created_at: "2026-09-01T00:00:00Z" });
    await messages.linkIdentity("wa_id", "998000000001", "CWA-0000000001", "2026-10-08T00:10:00Z");
    await messages.linkIdentity("wa_bsuid", "UZ.1000000000000000001", "CWA-0000000001", "2026-10-08T00:10:00Z");
    await messages.touchWindow("CWA-0000000001", "2026-10-10T06:42:00Z", "Test Aziz");
    await add("A0", { customer: "CWA-0000000001", text: "Лот 3 — хороший вариант, пробег 87 000 км.", at: "2026-10-08T02:20:00Z", direction: "echo", lang: "ru" });
    await add("A1", { customer: "CWA-0000000001", text: "Нужно видео двигателя и фото салона Портер 2, лот 3. Сколько стоит доставка в Ташкент?", at: "2026-10-10T06:42:00Z", lang: "ru", data: { new_customer: true } });
    await add("B1", { customer: "CWA-0000000002", text: "كم سعر سوناتا 2019 LPG؟ هل متوفرة؟", at: "2026-10-10T06:20:00Z", lang: "ar" });
    await add("B2", { customer: "CWA-0000000002", text: "صباح الخير", at: "2026-10-10T00:30:00Z", lang: "ar", state: "done" });
    await add("H1", { customer: "CWA-0000000003", text: "<b>hi</b><script>alert(1)</script> send photo of the engine please, call +1 555 010 0003", at: "2026-10-10T05:00:00Z", lang: "en" });
    await add("K1", { customer: "CWA-0000000004", text: "I sent the money today for the Sorento, TT copy attached", at: "2026-10-10T05:58:00Z", lang: "en", media: [{ kind: "image", filename: "remittance.jpg" }] });
    await add("K0", { customer: "CWA-0000000004", text: "Пришлите экспортную декларацию и свидетельство о снятии с учёта", at: "2026-09-20T03:00:00Z", lang: "ru" });
    await restart();
  });

  const list = async (query = "") => (await call("GET", `/messages${query}`)).text;
  const thread = async (focus: string, extra = "") => call("GET", `/messages/thread?focus=${focus}${extra}`);

  it("formats KST times and masks numbers", () => {
    expect(kst("2026-10-10T06:42:00Z", NOW)).toBe("10-10 15:42");
    expect(kst("2025-12-31T16:00:00Z", NOW)).toBe("01-01 01:00");
    expect(kst("2025-12-31T14:00:00Z", NOW)).toBe("2025-12-31 23:00");
    expect(kst("2024-05-01T00:00:00Z", NOW)).toBe("2024-05-01 09:00");
    expect(kstDayStart(NOW)).toBe("2026-10-09T15:00:00.000Z");
    expect(maskPhoneShort("+998000000001")).toBe("…0001");
    expect(maskPhone("+998000000001")).toBe("+998 ••• 0001");
    expect(maskPhone("+15550100003")).toBe("+1 ••• 0003");
    expect(maskPhone("+77000000005")).toBe("+7 ••• 0005");
    expect(maskPhone(null)).toBe("—");
    expect(markSegments("ab cd", [{ where: "text", start: 0, end: 2, text: "ab" }, { where: "text", start: 1, end: 5, text: "b cd" }, { where: "text", start: 0, end: 2, text: "zz" }])).toEqual([{ text: "ab cd", mark: true }]);
    expect(markSegments("ab cd", [{ where: "filename", start: 0, end: 2, text: "ab" }])).toEqual([{ text: "ab cd", mark: false }]);
  });

  it("lists customer messages newest first with tiles, masked numbers and redacted previews; linked from the other pages", async () => {
    const res = await call("GET", "/messages");
    expect(res.status).toBe(200);
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.text).not.toMatch(/<script/i);
    const page = res.text;
    // tiles: 5 customer messages not done; inquiry 1 (B1), file 2 (A1, H1), document 1 (K0), transfer 1 (K1)
    expect(page).toMatch(/전체 · 미처리<\/div><div class="v">5<\/div><div class="s">오늘 받은 메시지 5/);
    expect(page).toMatch(/문의 Inquiry<\/div><div class="v">2<\/div><div class="s">재고 1 · 가격 2/);
    expect(page).toMatch(/파일 요청 Demand file<\/div><div class="v">2<\/div><div class="s">사진 2 · 영상 1/);
    expect(page).toMatch(/송금 Transfer fund<\/div><div class="v">1<\/div><div class="s">증빙 첨부 1/);
    expect(page).toContain("메시지 5건");
    // numbers: last four only, never the whole number; previews masked, text direction automatic
    for (const s of ["UZ · …0001 · ru", "JO · …0002 · ar", "…0003", "dir=\"auto\"", "[PHONE]", "📎 이미지 (<bdi>remittance.jpg</bdi>)", '<span class="chip solid">신규</span>']) expect(page, s).toContain(s);
    for (const s of ["998000000001", "+998", "555 010 0003", "15550100003", "صباح الخير"]) expect(page, s).not.toContain(s);
    // newest first
    const order = ["Нужно видео", "كم سعر", "I sent the money", "send photo of the engine", "Пришлите"].map((t) => page.indexOf(t));
    expect(order.every((x) => x > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // chips with the draft's wording
    for (const s of ["파일 · 영상 · 엔진", "파일 · 사진 · 실내", "문의 · 가격", "송금 · 증빙 첨부", "서류 · 수출신고필증"]) expect(page, s).toContain(s);
    // the main page and the approval page link here with the open count
    for (const path of ["/", "/approvals"]) expect((await call("GET", path)).text, path).toMatch(/<a href="\/messages">메시지 로그 <span class="muted">\(5\)<\/span><\/a>/);
    expect(page).toContain('aria-current="page">메시지 로그');
  });

  it("filters by type, file object, state, channel, direction, label source, period and search", async () => {
    const has = async (query: string, yes: string[], no: string[]) => {
      const page = await list(query);
      for (const s of yes) expect(page, `${query} has ${s}`).toContain(s);
      for (const s of no) expect(page, `${query} lacks ${s}`).not.toContain(s);
    };
    await has("?cat=demand_file", ["Нужно видео", "send photo of the engine", "메시지 2건"], ["كم سعر", "I sent the money"]);
    await has("?cat=inquiry.stock", ["كم سعر", "메시지 1건"], ["Нужно видео"]);
    await has("?cat=transfer_fund", ["I sent the money"], ["Нужно видео"]);
    await has("?obj=interior", ["Нужно видео"], ["send photo of the engine"]);
    await has("?obj=engine", ["Нужно видео", "send photo of the engine"], ["كم سعر"]);
    await has("?state=done", ["صباح الخير", "хороший вариант"], ["Нужно видео"]);
    await has("?state=all&dir=echo", ["хороший вариант", "휴대폰 앱 (echo)", "메시지 1건"], ["Нужно видео"]);
    // the direction filter names every company-side message (WhatsApp phone app and Telegram account alike, SCR-8); a
    // WhatsApp row still says where it came from
    const echoes = await list("?state=all&dir=echo");
    expect(echoes).toContain('<option value="echo" selected>회사 쪽 답장 (echo)</option>');
    expect(echoes).not.toContain('<option value="echo" selected>휴대폰 앱 (echo)</option>');
    expect(echoes).toContain('<div class="muted">휴대폰 앱 (echo)</div>');
    await has("?src=manual", ["조건에 맞는 메시지가 없습니다"], ["Нужно видео"]);
    await has("?src=none&state=all", ["хороший вариант"], ["Нужно видео"]);
    await has("?days=today", ["Нужно видео"], ["Пришлите"]);
    await has("?days=30", ["Пришлите"], []);
    await has("?ch=webform", ["조건에 맞는 메시지가 없습니다"], ["Нужно видео"]);
    await has("?q=0002&state=all", ["كم سعر", "صباح الخير"], ["Нужно видео"]);
    await has("?q=aziz", ["Нужно видео"], ["كم سعر"]);
    await has(`?q=${encodeURIComponent("Ташкент")}`, ["Нужно видео"], ["كم سعر"]);
    await has("?q=gh", ["I sent the money", "Пришлите"], ["Нужно видео"]);
    await has("?q=100%25", ["조건에 맞는 메시지가 없습니다"], []);
    // unknown values fall back to the defaults; the form keeps what was chosen
    await has("?state=bogus&cat=<x>&days=999", ["메시지 5건"], ["&lt;x&gt;"]);
    const page = await list("?cat=doc.export_declaration&q=%22%3E%3Cb%3E");
    expect(page).toContain('<option value="doc.export_declaration" selected>');
    expect(page).toContain('value="&quot;&gt;&lt;b&gt;"');
  });

  it("shows the thread: customer card, window, in / out / echo bubbles and the labels with their evidence", async () => {
    let res = await thread(ids.A1!);
    expect(res.status).toBe(200);
    const page = res.text;
    for (const s of [
      "고객 — <bdi>Test Aziz</bdi>", "WhatsApp 자동 등록 10-08", "+998 ••• 0001", "(연결: BSUID · wa_id)", "UZ <span class=\"muted\">— 국가번호 +998", "열림 — 10-11 15:42 KST 까지",
      "수신 1 · 발신 0 · 휴대폰 앱 1 · 미처리 1", 'class="msg echo"', "휴대폰 앱에서 보냄 (공존 echo) · 창 영향 없음", 'class="msg in focus"',
      "Нужно <mark>видео</mark> <mark>двигателя</mark> и <mark>фото</mark> <mark>салона</mark>", "규칙 0.92", "규칙 0.75", "영상 · 엔진", "가격 (운송비)",
      "차량 참조: lot 3", "\"<mark>Сколько стоит</mark>\"", "분류 이력", "규칙 분류 (classifier)",
    ]) expect(page, s).toContain(s);
    expect(page).not.toContain("998000000001");
    expect(page).not.toContain("Claude 재분류");
    // the customer without a window row, and a focus given alone
    res = await thread(ids.B1!);
    expect(res.text).toContain("고객 — <bdi>Test Mohammed</bdi>");
    expect(res.text).toContain("기록 없음 — 고객이 WhatsApp 으로 보낸 메시지가 아직 없습니다");
    expect(res.text).toContain('<div dir="auto">كم <mark>سعر</mark>');
    expect((await call("GET", "/messages/thread?customer=CWA-0000000002")).text).toContain(`id="m-${ids.B1}"`);
    // an echo is not classified
    expect((await thread(ids.A0!)).text).toContain("발신 메시지(우리가 보낸 메시지, 휴대폰 앱 echo)는 분류하지 않습니다");
    expect((await call("GET", "/messages/thread?focus=M-nope")).status).toBe(404);
    expect((await call("GET", "/messages/thread?customer=C-nope")).status).toBe(404);
  });

  it("relabels with an audit row (source manual); CSRF and the assignee are required", async () => {
    const token = csrfOf((await thread(ids.A1!)).text);
    const before = (await messages.getMessage(ids.A1!))!;
    const relabel = (o: Record<string, string | string[]>) => {
      const sp = new URLSearchParams();
      for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) sp.append(k, x);
      return call("POST", "/messages/label", sp.toString());
    };
    let res = await relabel({ id: ids.A1!, label: "doc.contract", by: "kim" });
    expect(res.status).toBe(403);
    res = await relabel({ csrf: token, id: ids.A1!, label: ["file.photo", "doc.contract"], by: " " });
    expect(res.status).toBe(400);
    expect(res.text).toContain("담당자 이름을 적어 주세요");
    expect(res.text).toContain('value="doc.contract" checked');
    for (const [o, msg] of [
      [{ label: [] as string[] }, "분류를 하나 이상 고르세요"],
      [{ label: ["other.unknown", "doc.contract"] }, "미분류는 다른 분류와 함께 고를 수 없습니다"],
      [{ label: ["doc.contract"], "object:file.video": "engine" }, "파일 · 영상 대상을 고르려면 파일 · 영상 분류도 고르세요"],
    ] as const) {
      res = await relabel({ csrf: token, id: ids.A1!, by: "kim", ...o });
      expect(res.status, msg).toBe(400);
      expect(res.text).toContain(msg);
    }
    expect((await messages.getMessage(ids.A1!))!.labels).toEqual(before.labels);
    expect((await messages.labelLog(ids.A1!))).toHaveLength(1);

    const back = "/messages?cat=demand_file";
    res = await relabel({
      csrf: token, id: ids.A1!, back, by: "kim", note: "엔진 영상은 경매장 요청", state: "doing",
      label: ["file.photo", "doc.contract"], "object:file.photo": "exterior", "part:file.photo": ["front_bumper", "nope"],
    });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`/messages/thread?customer=CWA-0000000001&focus=${ids.A1}&back=${encodeURIComponent(back)}&done=label#m-${ids.A1}`);
    const m = (await messages.getMessage(ids.A1!))!;
    expect(m.label_source).toBe("manual");
    expect([m.state, m.assignee, m.note]).toEqual(["doing", "kim", "엔진 영상은 경매장 요청"]);
    const photo = m.labels.find((h) => h.label === "file.photo")!;
    expect(photo).toMatchObject({ source: "manual", confidence: 1, sources: { rules: 0.92, manual: 1 }, objects: ["exterior", "part"], parts: ["front_bumper"] });
    expect(photo.evidence.map((e) => e.text)).toEqual(["фото", "салона"]);
    expect(m.labels.find((h) => h.label === "doc.contract")).toMatchObject({ source: "manual", evidence: [], sources: { manual: 1 } });
    const log = await messages.labelLog(ids.A1!);
    expect(log.at(-1)).toMatchObject({ actor: "kim", source: "manual", old_labels: ["inquiry.price", "file.photo", "file.video"], new_labels: ["file.photo", "doc.contract"], old_state: "open", new_state: "doing", note: "엔진 영상은 경매장 요청" });
    const page = (await call("GET", res.headers.location as string)).text;
    for (const s of ["분류를 저장했습니다", `href="${back}"`, "수동 분류 (kim)", "미처리 → 처리 중", "수동 1.00 (규칙 0.92)", "사진 · 외관 + 특정 부위: 앞 범퍼"]) expect(page, s).toContain(s);
    expect(await list("?src=manual&state=all")).toContain("Нужно видео");
    // "저장하고 완료로 표시" stores done; staff messages are not relabelled
    res = await relabel({ csrf: token, id: ids.A1!, by: "kim", label: "file.photo", state: "doing", mark: "done" });
    expect((await messages.getMessage(ids.A1!))!.state).toBe("done");
    res = await relabel({ csrf: token, id: ids.A0!, by: "kim", label: "doc.contract" });
    expect(res.status).toBe(400);
    expect(res.text).toContain("고객 메시지만 분류합니다");
    // an opt-out added by staff is recorded as a withdrawal, once
    for (let i = 0; i < 2; i += 1) await relabel({ csrf: token, id: ids.B1!, by: "lee", label: ["inquiry.price", "other.opt_out"] });
    expect((await messages.listConsents("CWA-0000000002")).map((c) => [c.status, c.purpose, c.method, c.recorded_by, c.evidence])).toEqual([["revoked", "all", "staff_relabel", "lee", ids.B1]]);
    expect((await thread(ids.B1!)).text).toContain("수신 거부");
  });

  it("changes the processing state only, audited", async () => {
    const token = csrfOf((await thread(ids.K1!)).text);
    let res = await call("POST", "/messages/state", form({ csrf: token, id: ids.K1!, state: "done" }));
    expect(res.status).toBe(400);
    expect(res.text).toContain("담당자 이름을 적어 주세요");
    res = await call("POST", "/messages/state", form({ csrf: token, id: ids.K1!, state: "archived", by: "lee" }));
    expect(res.status).toBe(400);
    expect((await call("POST", "/messages/state", form({ id: ids.K1!, state: "done", by: "lee" }))).status).toBe(403);
    res = await call("POST", "/messages/state", form({ csrf: token, id: ids.K1!, state: "done", by: "lee", note: "회계 확인" }));
    expect(res.status).toBe(303);
    const m = (await messages.getMessage(ids.K1!))!;
    expect([m.state, m.assignee, m.label_source]).toEqual(["done", "lee", "rules"]);
    expect((await messages.labelLog(ids.K1!)).at(-1)).toMatchObject({ actor: "lee", source: "state", old_state: "open", new_state: "done", note: "회계 확인" });
    expect(await list()).toMatch(/전체 · 미처리<\/div><div class="v">4</);
    expect((await call("POST", "/messages/state", form({ csrf: token, id: "M-nope", state: "done", by: "lee" }))).status).toBe(404);
  });

  it("escapes hostile message text, names and notes, and keeps the back link on this screen", async () => {
    const pages = [await list(), (await thread(ids.H1!)).text];
    for (const page of pages) {
      expect(page).not.toMatch(/<script|<b>hi|<img/i);
      expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    }
    expect(pages[1]).toContain("&lt;b&gt;hi&lt;/b&gt;");
    // the thread shows the original text (the list shows the masked copy)
    expect(pages[1]).toContain("call +1 555 010 0003");
    const token = csrfOf(pages[1]!);
    let res = await call("POST", "/messages/state", form({ csrf: token, id: ids.H1!, state: "doing", by: "<i>x</i>", note: `"'&<script>`, back: "//evil.example/messages" }));
    expect(res.status).toBe(303);
    expect(res.headers.location).not.toContain("evil");
    const page = (await call("GET", res.headers.location as string)).text;
    expect(page).not.toContain("<i>x</i>");
    expect(page).toContain("&lt;i&gt;x&lt;/i&gt;");
    expect(page).toContain("&quot;&#x27;&amp;&lt;script&gt;");
    for (const back of ["javascript:alert(1)", "https://evil.example/messages", "/messages/../x", "/messagesx"]) {
      expect((await thread(ids.H1!, `&back=${encodeURIComponent(back)}`)).text, back).toContain('<a href="/messages">← 메시지 목록</a>');
    }
    expect((await thread(ids.H1!, `&back=${encodeURIComponent("/messages?cat=inquiry&q=a\"b")}`)).text).toContain('<a href="/messages?cat=inquiry&amp;q=a%22b">');
  });

  it("isolates names and file names with bidi controls dropped; a stored label without its number still renders", async () => {
    const RLO = "\u202E";
    await crm.upsertCustomer({ customer_id: "CWA-0000000005", name: `Test Buyer${RLO}`, channel: "whatsapp", phone: "+15550100005", language: "en", created_at: "2026-10-10T01:00:00Z" });
    await add("R1", { customer: "CWA-0000000005", text: `invoice attached ${RLO}gnp.exe`, at: "2026-10-10T06:50:00Z", lang: "en", media: [{ kind: "document", filename: `invoice${RLO}fdp.exe` }] });
    // a learned label stored before NaN probabilities were dropped: JSON keeps null
    await messages.setLabels(ids.R1!, [{ label: "inquiry.stock", source: "learned", confidence: null as unknown as number, sources: { learned: null as unknown as number }, evidence: [] }], { source: "learned", actor: "classifier:model-1" });
    const pages = [await list(), (await thread(ids.R1!)).text];
    for (const page of pages) {
      expect(page).not.toContain(RLO);
      expect(page).toContain("<bdi>Test Buyer</bdi>");
    }
    expect(pages[0]).toContain("📎 문서 (<bdi>invoicefdp.exe</bdi>)");
    expect(pages[1]).toContain("학습 —");
  });

  it("offers Claude 재분류 only while use_llm and the pinned key are configured; sends the redacted copy only", async () => {
    expect((await call("POST", "/messages/claude", form({ id: ids.H1!, by: "kim" }))).status).toBe(404);
    const cfg = await store.loadConfig();
    await store.saveConfig({ ...cfg, use_llm: true }, { keepAdminSettings: true });
    expect((await thread(ids.H1!)).text).not.toContain("Claude 재분류"); // no pinned fingerprint yet
    await store.saveConfig({ ...cfg, use_llm: true, llm_api_key_sha256: `sha256:${"0".repeat(64)}` }, { keepAdminSettings: true });
    const sent: Array<{ text: string; names: readonly string[] }> = [];
    let fail: Error | null = null;
    const fake: ClaudeMessageLabeler = {
      async classify(text, names) {
        if (fail) throw fail;
        sent.push({ text, names });
        return hitsFromExtraction({ labels: [{ label: "file.video", confidence: 0.8, evidence: ["engine", "[PHONE]"], objects: ["engine"], parts: [], transfer: null, topic: null, opt_out_scope: null }] }, text);
      },
    };
    await restart({ messageLabeler: () => fake });
    const page = (await thread(ids.H1!)).text;
    expect(page).toContain("Claude 재분류");
    const token = csrfOf(page);
    expect((await call("POST", "/messages/claude", form({ csrf: token, id: ids.H1!, by: " " }))).status).toBe(400);
    let res = await call("POST", "/messages/claude", form({ csrf: token, id: ids.H1!, by: "kim" }));
    expect(res.status).toBe(303);
    expect(sent).toHaveLength(1);
    const m = (await messages.getMessage(ids.H1!))!;
    expect(m.label_source).toBe("claude");
    expect(m.labels).toEqual([{ label: "file.video", confidence: 0.8, source: "claude", sources: { claude: 0.8 }, evidence: [{ where: "text", start: 53, end: 59, text: "engine" }], objects: ["engine"] }]);
    expect((await messages.labelLog(ids.H1!)).at(-1)).toMatchObject({ actor: "kim", source: "claude", new_labels: ["file.video"], note: "Claude 재분류" });
    expect((await call("POST", "/messages/claude", form({ csrf: token, id: ids.A0!, by: "kim" }))).status).toBe(400);
    fail = new AccountPinError("ANTHROPIC_API_KEY is not set");
    res = await call("POST", "/messages/claude", form({ csrf: token, id: ids.B1!, by: "kim" }));
    expect(res.status).toBe(400);
    expect(res.text).toContain("Claude 분류를 쓸 수 없습니다 — ANTHROPIC_API_KEY is not set");
    fail = new TypeError("fetch failed");
    res = await call("POST", "/messages/claude", form({ csrf: token, id: ids.B1!, by: "kim" }));
    expect(res.status).toBe(502);
    expect((await messages.getMessage(ids.B1!))!.label_source).toBe("rules");
  });

  it("the Claude message classifier sends the redacted copy with the configured model and maps the quotes back", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const client = {
      beta: {
        messages: {
          parse: async (params: Record<string, unknown>) => {
            calls.push(params);
            return {
              stop_reason: "end_turn",
              parsed_output: {
                labels: [
                  { label: "inquiry.price", confidence: 1.4, evidence: ["how much", "[NAME]"], objects: ["engine"], parts: [], transfer: null, topic: "vehicle", opt_out_scope: null },
                  { label: "inquiry.price", confidence: 0.2, evidence: [], objects: [], parts: [], transfer: null, topic: null, opt_out_scope: null },
                  { label: "file.photo", confidence: 0.7, evidence: ["PHOTO"], objects: [], parts: ["front_bumper"], transfer: null, topic: null, opt_out_scope: null },
                  { label: "other.unknown", confidence: 0.3, evidence: [], objects: [], parts: [], transfer: null, topic: null, opt_out_scope: null },
                ],
              },
            };
          },
        },
      },
    };
    const text = "Hi, I am Test Aziz +998 00 000 0001 — how much is it? photo of the front bumper";
    const hits: LabelHit[] = await new ClaudeMessageClassifier({ model: "configured-model", client }).classify(text, ["Test Aziz"]);
    const p = calls[0]!;
    expect(p.model).toBe("configured-model");
    expect(p.fallbacks).toBe("default");
    const content = (p.messages as Array<{ content: string }>)[0]!.content;
    expect(content).not.toMatch(/Aziz|998|0001/);
    expect(content).toContain("[NAME]");
    expect(hits.map((h) => [h.label, h.confidence, h.evidence.map((e) => text.slice(e.start, e.end)), h.objects ?? null, h.parts ?? null, h.topic ?? null])).toEqual([
      ["inquiry.price", 1, ["how much"], null, null, "vehicle"],
      ["file.photo", 0.7, ["photo"], ["part"], ["front_bumper"], null],
    ]);
    expect(hitsFromExtraction({ labels: [] }, "x")).toMatchObject([{ label: "other.unknown", source: "claude" }]);
    await expect(new ClaudeMessageClassifier({ model: "m", client: { beta: { messages: { parse: async () => ({ stop_reason: "refusal", stop_details: { category: "cyber" }, parsed_output: null }) } } } }).classify("x", [])).rejects.toThrow(/declined/);
  });
});
