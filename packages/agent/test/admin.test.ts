import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hostHeaderOk, isLoopback, makeAdminServer, startAdminServer } from "../src/admin/server.js";
import { SettingsStore, type Db } from "../src/storage/index.js";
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
  server = await startAdminServer(store, { port: 0 });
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
