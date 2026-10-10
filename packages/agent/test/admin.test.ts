import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hostHeaderOk, isLoopback, makeAdminServer, startAdminServer } from "../src/admin/server.js";
import { CrmRepository, SettingsStore, type Db } from "../src/storage/index.js";
import { DispatchApprovals } from "../src/v6/approvals.js";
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
