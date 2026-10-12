/**
 * Apps Script CRM screen (cloud/apps_script): Code.gs runs in node:vm with Apps Script stubs whose UrlFetchApp reaches
 * an in-memory mock of the GCS JSON API (the same store is also served over node:http, the way the VM bridge reaches
 * the bucket); Index.html runs in headless Chromium with a google.script.run stub wired to that Code.gs.
 * Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  buildCloudState,
  checkRequest,
  CloudBridge,
  MAX_NOTE_CHARS,
  REQUEST_ID_RE,
  REQUEST_KINDS,
  STATE_FILES,
  TESTS_PREFIX,
  type CloudApprovals,
  type CloudMessage,
  type CloudState,
  type CloudSummary,
} from "../src/cloud/bridge.js";
import { AgentConfig } from "@crm/contracts";
import { AaaNormBackend } from "../src/cloud/aaa-norm.js";
import { GcsClient } from "../src/cloud/gcs.js";
import { InquiryExporter, MAX_INQUIRY_TEXT, type CloudInquiries, type CloudInquiryInput, type CloudSearch } from "../src/cloud/inquiries.js";
import { LABEL_DISPLAY, MESSAGE_LABELS } from "../src/messages/taxonomy.js";
import { CrmRepository, MessageRepository, type Db } from "../src/storage/index.js";
import { AAA_LIVE_DATE, putAaaDay, seedCloud, SEED_EMAIL, SEED_PHONE } from "./helpers/cloud-seed.js";
import { startGcsMock } from "./helpers/gcs-mock.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

const DIR = fileURLToPath(new URL("../../../cloud/apps_script/", import.meta.url));
const CODE = readFileSync(`${DIR}Code.gs`, "utf8");
const INDEX = readFileSync(`${DIR}Index.html`, "utf8");
const MANIFEST = JSON.parse(readFileSync(`${DIR}appsscript.json`, "utf8")) as Record<string, unknown>;

const BUCKET = "g9-crm-data-test";
const TOKEN = "test-oauth-token";
const OWNER = "owner@example.com";
const EXEC_URL = "https://script.google.com/macros/s/TEST-DEPLOYMENT/exec";

/* ── mock GCS JSON API (synchronous core + node:http front) ── */
interface Obj {
  data: Buffer;
  generation: number;
  updated: string;
  contentType: string;
}
interface Res {
  status: number;
  body: string;
}
class MockGcs {
  readonly objects = new Map<string, Obj>();
  readonly log: Array<{ method: string; path: string }> = [];
  private gen = 1000;

  put(name: string, value: unknown, contentType = "application/json"): Obj {
    const o = { data: Buffer.from(typeof value === "string" ? value : JSON.stringify(value)), generation: ++this.gen, updated: new Date().toISOString(), contentType };
    this.objects.set(name, o);
    return o;
  }
  json(name: string): Record<string, unknown> | null {
    const o = this.objects.get(name);
    return o ? (JSON.parse(o.data.toString("utf8")) as Record<string, unknown>) : null;
  }
  names(prefix = ""): string[] {
    return [...this.objects.keys()].filter((n) => n.startsWith(prefix)).sort();
  }
  private meta(name: string, o: Obj): Record<string, unknown> {
    return { name, bucket: BUCKET, generation: String(o.generation), updated: o.updated, size: String(o.data.length), contentType: o.contentType };
  }

  handle(method: string, rawUrl: string, headers: Record<string, string>, body: Buffer): Res {
    const u = new URL(rawUrl, "https://storage.googleapis.com");
    this.log.push({ method, path: u.pathname + u.search });
    const auth = Object.entries(headers).find(([k]) => k.toLowerCase() === "authorization")?.[1];
    if (auth !== `Bearer ${TOKEN}`) return { status: 401, body: '{"error":{"code":401}}' };
    const m = /^\/(upload\/)?storage\/v1\/b\/([^/]+)\/o(?:\/(.+))?$/.exec(u.pathname);
    if (!m) return { status: 400, body: "bad path" };
    if (decodeURIComponent(m[2]!) !== BUCKET) return { status: 404, body: '{"error":{"code":404,"message":"bucket not found"}}' };
    const q = u.searchParams;
    if (m[1]) {
      if (method !== "POST" || q.get("uploadType") !== "media") return { status: 400, body: "bad upload" };
      const name = q.get("name") ?? "";
      const cur = this.objects.get(name);
      const ifGen = q.get("ifGenerationMatch");
      if (ifGen !== null && String(cur?.generation ?? 0) !== ifGen) return { status: 412, body: '{"error":{"code":412}}' };
      const o = this.put(name, body.toString("utf8"), headers["content-type"] ?? headers["Content-Type"] ?? "application/octet-stream");
      return { status: 200, body: JSON.stringify(this.meta(name, o)) };
    }
    if (m[3] === undefined) {
      if (method !== "GET") return { status: 405, body: "" };
      const prefix = q.get("prefix") ?? "";
      const items = this.names(prefix).map((n) => this.meta(n, this.objects.get(n)!));
      return { status: 200, body: JSON.stringify(items.length ? { items } : {}) };
    }
    const name = decodeURIComponent(m[3]);
    const o = this.objects.get(name);
    if (method === "DELETE") {
      if (!o) return { status: 404, body: "" };
      this.objects.delete(name);
      return { status: 204, body: "" };
    }
    if (!o || (q.get("generation") !== null && q.get("generation") !== String(o.generation))) return { status: 404, body: '{"error":{"code":404}}' };
    if (q.get("alt") === "media") return { status: 200, body: o.data.toString("utf8") };
    return { status: 200, body: JSON.stringify(this.meta(name, o)) };
  }

  /** The same store over HTTP (what the VM side uses). */
  listen(): Promise<{ server: Server; base: string }> {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const r = this.handle(req.method ?? "GET", req.url ?? "/", req.headers as Record<string, string>, Buffer.concat(chunks));
        res.writeHead(r.status, { "content-type": "application/json" }).end(r.body);
      });
    });
    return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })));
  }
}

/* ── Code.gs in node:vm with Apps Script stubs ── */
interface HtmlOut {
  content: string;
  title: string;
  xframe: string | null;
  meta: Array<[string, string]>;
}
interface Gs {
  doGet(e?: unknown): HtmlOut;
  getState(have?: unknown): Record<string, unknown>;
  submitRequest(req: unknown): string;
  requestResult(id: unknown): Record<string, unknown> | null;
  [k: string]: unknown;
}
function loadCode(gcs: MockGcs, opts: { email?: string } = {}): Gs {
  const response = (r: Res) => ({
    getResponseCode: () => r.status,
    getContentText: () => r.body,
  });
  const fetchOne = (url: string, o: { method?: string; headers?: Record<string, string>; payload?: string | number[]; contentType?: string } = {}) => {
    const payload = o.payload === undefined ? Buffer.alloc(0) : typeof o.payload === "string" ? Buffer.from(o.payload, "utf8") : Buffer.from(o.payload);
    const headers = { ...(o.headers ?? {}), ...(o.contentType ? { "content-type": o.contentType } : {}) };
    return response(gcs.handle((o.method ?? "get").toUpperCase(), url, headers, payload));
  };
  const out = (content: string): HtmlOut & Record<string, unknown> => {
    const h: HtmlOut & Record<string, unknown> = { content, title: "", xframe: null, meta: [] };
    h.setTitle = (t: string) => ((h.title = t), h);
    h.addMetaTag = (n: string, c: string) => (h.meta.push([n, c]), h);
    h.setXFrameOptionsMode = (m: string) => ((h.xframe = m), h);
    h.getContent = () => h.content;
    return h;
  };
  const ctx = vm.createContext({
    UrlFetchApp: {
      fetch: fetchOne,
      fetchAll: (reqs: Array<{ url: string } & Record<string, unknown>>) => reqs.map((r) => fetchOne(r.url, r)),
    },
    ScriptApp: { getOAuthToken: () => TOKEN, getService: () => ({ getUrl: () => EXEC_URL }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => opts.email ?? OWNER }) },
    Utilities: { getUuid: () => randomUUID(), newBlob: (s: string) => ({ getBytes: () => [...Buffer.from(String(s), "utf8")] }) },
    HtmlService: {
      XFrameOptionsMode: { DEFAULT: "DEFAULT", ALLOWALL: "ALLOWALL" },
      createHtmlOutputFromFile: (name: string) => out(readFileSync(`${DIR}${name}.html`, "utf8")),
      createHtmlOutput: (html: string) => out(html),
    },
  });
  vm.runInContext(CODE, ctx, { filename: "Code.gs" });
  vm.runInContext(`BUCKET = ${JSON.stringify(BUCKET)};`, ctx);
  return ctx as unknown as Gs;
}
/** google.script.run passes values through JSON-like serialization - do the same, so results are plain objects of this realm */
const plain = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/* ── synthetic state in the bucket layout (schema_version 1; typed against the bridge's CloudState and compared with
   the shape of its real export below, so a renamed field fails here too) ── */
const XSS_NAME = `<img src=x onerror="window.__xss=1">Ivan`;
const XSS_TEXT = `<script>window.__xss=2</script> price for Sonata 2019? <b>bold</b>`;
function syntheticState(now = new Date("2026-10-11T03:00:00.000Z")): CloudState {
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const cust = (id: string, name: string, last4: string, country: string, lang: string) => ({ customer_id: id, name, phone_last4: last4, country, lang });
  const messages = [
    { message_id: "msg-001", at: at(5), direction: "in", source: "live", channel: "whatsapp", customer: cust("cus-1", XSS_NAME, "0101", "KZ", "ru"), kind: "text", text_redacted: XSS_TEXT, labels: [{ label: "inquiry.price", source: "rules", confidence: 0.9 }], state: "open" },
    { message_id: "msg-002", at: at(15), direction: "in", source: "live", channel: "whatsapp", customer: cust("cus-2", "Test Buyer", "0202", "GE", "en"), kind: "text", text_redacted: "please send engine photos, my number is [전화번호]", labels: [{ label: "file.photo", source: "rules", confidence: 0.8 }], state: "doing" },
    { message_id: "msg-003", at: at(30), direction: "out", source: "live", channel: "whatsapp", customer: cust("cus-2", "Test Buyer", "0202", "GE", "en"), kind: "text", text_redacted: "Here are the photos.", labels: [], state: "done" },
    { message_id: "msg-004", at: at(60), direction: "in", source: "live", channel: "whatsapp", customer: cust("cus-3", "", "0303", "KG", "ru"), kind: "image", text_redacted: null, labels: [{ label: "fund.transfer", source: "learned", confidence: 0.7 }, { label: "doc.contract", source: "manual", confidence: 1 }], state: "open" },
    { message_id: "msg-005", at: at(90), direction: "echo", source: "history", channel: "whatsapp", customer: cust("cus-3", "", "0303", "KG", "ru"), kind: "text", text_redacted: "ok", labels: [{ label: "other.thanks", source: "rules", confidence: 0.6 }], state: "done" },
  ] satisfies CloudMessage[];
  const approvals = {
    schema_version: 1,
    generated_at: at(1),
    pending: [
      {
        dispatch_id: "dsp-0001",
        created_at: at(10),
        subject: null,
        currency: "USD",
        recipients: 1,
        customer: { customer_id: "cus-1", name: XSS_NAME, phone_last4: "0101", lang: "ru", channel: "whatsapp" },
        inquiry_text_redacted: XSS_TEXT,
        body: "1) Hyundai Sonata DN8 2.0 LPi 2020, 45,000 km — 9,800 USD\n2) Hyundai Sonata DN8 2.0 2021 — 11,200 USD",
        notes: ["검색 방식: 차종 지정 (model)"],
        items: [
          { no: 1, group: "쏘나타 DN8 › LPi", group_title: "쏘나타 DN8", sub_label: "LPi", clusters: ["택시 반납"], details: "2020 · 45,000 km · LPG · A/T", vis: "LA123456", offer_price: 9800, currency: "USD", internal_price: 11_000_000, internal_price_basis: "예측 낙찰가", house: "K Car · 1136 · 1001", auction_date: "2026-10-14", judgment: "적합", checks: ["주행 5만 km 이하"], unknown: ["미확인 사고 이력"] },
          { no: 2, group: null, group_title: "쏘나타 DN8", sub_label: "가솔린", clusters: [], details: "2021 · 31,000 km · 가솔린", vis: null, offer_price: 11200, currency: "USD", internal_price: 12_600_000, internal_price_basis: "희망가", house: null, auction_date: null, judgment: null, checks: [], unknown: [] },
        ],
      },
      {
        dispatch_id: "dsp-0002",
        created_at: at(20),
        subject: "Tucson 2019",
        currency: "USD",
        recipients: 1,
        customer: { customer_id: "cus-2", name: "Test Buyer", phone_last4: "0202", lang: "en", channel: "whatsapp" },
        inquiry_text_redacted: "any Tucson 2019?",
        body: "1) Hyundai Tucson TL 2019 — 12,000 USD",
        notes: [],
        items: [{ no: 1, group: "투싼 TL", group_title: "투싼 TL", sub_label: null, clusters: [], details: "2019", vis: "KA000001", offer_price: 12000, currency: "USD", internal_price: 13_500_000, internal_price_basis: "예측 낙찰가", house: null, auction_date: null, judgment: null, checks: [], unknown: [] }],
      },
    ],
    recent_decided: [{ dispatch_id: "dsp-0000", status: "approved", decided_by: "apps-script:owner@example.com", decided_at: at(120) }],
  } satisfies CloudApprovals;
  const summary = {
    schema_version: 1,
    generated_at: at(1),
    kit_version: "0.5.0",
    counts: { pending_approvals: 2, messages_today: 5, unprocessed: 2, by_category: { inquiry: 1, demand_file: 1, demand_document: 1, transfer_fund: 1, other: 1 }, inquiries_today: 1, tests: 1 },
  } satisfies CloudSummary;
  const input = (over: Partial<CloudInquiryInput> = {}): CloudInquiryInput => ({
    mode: "차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준", scope: "차종 sonata — 범위 밖 차량은 추천하지 않음", keys: null, makes_models: "sonata", year: "2019 ~ 2019",
    budget: null, mileage: null, fuel_body_transmission: null, seats: null, colors: null, options: null, accident: null, conditions: null, unresolved: null, unchecked: null, language: "en", ...over,
  });
  const search = (over: Partial<CloudSearch>): CloudSearch => ({
    at: null, backend: "none", note: "AAA 연결 전 — 반환 값 없음 (문의 해석과 보낼 X2 요청만 보여 줍니다)", aaa_date: null, release: null, codebook: null, mode: null, threshold: null, process: [],
    x2_filters: null, x2_request: null, outcome: null, hits_total: 0, picks: 0, excluded: 0, hits: [], error: null, ...over,
  });
  const inquiries = {
    schema_version: 1,
    generated_at: at(1),
    days: 14,
    backend: { kind: "aaa-norm", bucket: "g9-aaa-data-test", dates: ["2026-10-06"], latest: "2026-10-06", error: null },
    inquiries: [
      {
        id: "tst-0001", at: at(3), source: "test", customer: null, text_redacted: `${XSS_TEXT}\nsecond line`, input: input({ unchecked: XSS_NAME }),
        search: search({
          at: at(3), backend: "aaa-norm", note: "시험 대역 T(문장 임베딩 아님) — AAA 2026-10-06 정규화 파일로 VM 이 만든 검색", aaa_date: "2026-10-06", release: "trial-2026-10-06-v6", codebook: "6.0.0",
          mode: "차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준", threshold: "T 유사도 ≥ 0.400 · 범위 안 1위 0.700 × 0.550 → 기준 0.400 (이 임베더 지문의 값)",
          process: ["방식 model · 1차 사슬 V (VIN W > D > I) · 사다리 범위 전체 · 후보 2대"], x2_filters: "적용 가격  ~ 3,520만 · 연식 2018 ~ 2020 · 주행 —", outcome: "추천 1대", hits_total: 3, picks: 1, excluded: 1,
          hits: [
            { rank: 1, group: "현대 쏘나타 › DN8 · LPG A/T", clusters: [XSS_NAME], details: "현대 쏘나타 DN8 · 2019년식 · 64,000 km · LPG · 자동", vis: "KA123456", house: "K Car · 1004회 · 1003", auction_date: "2026-10-06", state: null, score: "0.700", checks: ["model match sonata", "미확인: 사고"], judgment: null, decision: "추천 1", picked: true, offer_price: 16_510_000, currency: "KRW", internal_price: 13_200_000, internal_price_basis: "예측 낙찰가" },
            { rank: 2, group: null, clusters: [], details: null, vis: null, house: null, auction_date: null, state: null, score: "0.650 (T 0.610)", checks: [], judgment: null, decision: "제외 — 취소", picked: false, offer_price: null, currency: null, internal_price: null, internal_price_basis: null },
          ],
        }),
      },
      {
        id: "inq-0001", at: at(40), source: "whatsapp", customer: { customer_id: "cus-1", name: XSS_NAME, phone_last4: "0101" }, text_redacted: XSS_TEXT, input: input(),
        search: search({ mode: "차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준", x2_filters: "적용 가격  ~  · 연식 2018 ~ 2020 · 주행 —", x2_request: { mode: "model", filters: { year_min: 2018, year_max: 2020 }, note: XSS_TEXT } }),
      },
    ],
  } satisfies CloudInquiries;
  return { summary, messages: { schema_version: 1, generated_at: at(1), days: 14, messages }, approvals, inquiries } satisfies CloudState;
}
/** Field names (and nesting) of a state value: what the screen reads, without the values. */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) {
    const objects = v.filter((x) => x && typeof x === "object" && !Array.isArray(x));
    return objects.length ? [shape(objects.reduce((a: Record<string, unknown>, x) => ({ ...a, ...x }), {}))] : "list";
  }
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape((v as Record<string, unknown>)[k])]));
  return "value";
}
function seed(gcs: MockGcs, st: CloudState = syntheticState()): void {
  gcs.put("state/summary.json", st.summary);
  gcs.put("state/messages.json", st.messages);
  gcs.put("state/approvals.json", st.approvals);
  gcs.put("state/inquiries.json", st.inquiries);
}

describe("Apps Script manifest and files", () => {
  it("deploys as an owner-only web app with the bucket, fetch and e-mail scopes", () => {
    expect(MANIFEST.timeZone).toBe("Asia/Seoul");
    expect(MANIFEST.runtimeVersion).toBe("V8");
    expect(MANIFEST.webapp).toEqual({ executeAs: "USER_DEPLOYING", access: "MYSELF" });
    expect([...(MANIFEST.oauthScopes as string[])].sort()).toEqual([
      "https://www.googleapis.com/auth/devstorage.read_write",
      "https://www.googleapis.com/auth/script.external_request",
      "https://www.googleapis.com/auth/userinfo.email",
    ]);
  });

  it("keeps the placeholder bucket, the version and the label codes in step with the CRM", () => {
    expect(CODE).toContain("var BUCKET = 'g9-crm-data-PROJECT';  // ← 설치 때 안내된 버킷 이름으로 바꾸세요");
    expect(CODE).toContain("var GS_VERSION = 'crm-0.6.0';");
    const ctx = loadCode(new MockGcs());
    expect(plain(ctx.MESSAGE_LABELS)).toEqual([...MESSAGE_LABELS]);
    expect(plain(ctx.REQUEST_KINDS)).toEqual(["DISPATCH_APPROVE", "DISPATCH_REJECT", "MESSAGE_RELABEL", "MESSAGE_STATE", "INQUIRY_TEST"]);
    // the screen's label names are the taxonomy's Korean head · detail
    for (const l of MESSAGE_LABELS) {
      const d = LABEL_DISPLAY[l];
      expect(INDEX, l).toContain(`['${l}', '${d.detail ? `${d.head.ko} · ${d.detail.ko}` : d.head.ko}']`);
    }
  });

  it("loads nothing from elsewhere and never puts data in as HTML", () => {
    expect(INDEX).not.toMatch(/\s(src|href)\s*=/i);
    expect(INDEX).not.toMatch(/@import|url\(/i);
    expect(INDEX).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    expect(INDEX.match(/내부 매입 검토용 — 외부 공유 금지/g)?.length).toBeGreaterThanOrEqual(2);
    expect(INDEX).toContain("prefers-color-scheme: dark");
  });
});

describe("Code.gs (node:vm with Apps Script stubs)", () => {
  let gcs: MockGcs;
  let gs: Gs;
  beforeEach(() => {
    gcs = new MockGcs();
    gs = loadCode(gcs);
  });

  it("serves the screen with a title, the viewport tag and the default frame protection; ?diag shows the setup", () => {
    const page = gs.doGet({ parameter: {} });
    expect(page.title).toBe("G9 CRM");
    expect(page.xframe).toBe("DEFAULT");
    expect(page.meta.some(([n, c]) => n === "viewport" && c.includes("width=device-width"))).toBe(true);
    expect(page.content).toBe(INDEX);

    seed(gcs);
    gcs.put("requests/aaaaaaaa11111111.json", { id: "aaaaaaaa11111111" });
    gcs.put("requests/bbbbbbbb22222222.json", { id: "bbbbbbbb22222222" });
    gcs.put("requests/bbbbbbbb22222222.done.json", { ok: true });
    const diag = gs.doGet({ parameter: { diag: "" } });
    expect(diag.title).toBe("G9 CRM 진단");
    for (const s of ["crm-0.6.0", EXEC_URL, BUCKET, "연결됨", "state/summary.json", "state/messages.json", "state/approvals.json", "state/inquiries.json", "0.5.0", "처리 대기 요청: <b>1</b>건", "내부 매입 검토용 — 외부 공유 금지"]) expect(diag.content, s).toContain(s);
    expect(diag.content).not.toContain("BUCKET 을 설치 때"); // bucket was set
  });

  it("?diag says the bucket cannot be reached and escapes what it shows", () => {
    vm.runInContext(`BUCKET = 'g9-crm-data-PROJECT<b>';`, gs as unknown as vm.Context);
    const diag = gs.doGet({ parameter: { diag: "1" } });
    expect(diag.content).toContain("연결 안 됨");
    expect(diag.content).toContain("g9-crm-data-PROJECT&lt;b&gt;");
    expect(diag.content).not.toContain("PROJECT<b>");
    expect(diag.content).toContain("BUCKET 을 설치 때 안내된 버킷 이름으로");
  });

  it("an unchanged BUCKET placeholder is named before the bucket is asked (VM 2026-10-12: 400 Invalid bucket name)", () => {
    vm.runInContext(`BUCKET = 'g9-crm-data-PROJECT';`, gs as unknown as vm.Context);
    const calls = gcs.log.length;
    for (const f of [() => gs.getState({}), () => gs.submitRequest({ kind: "INQUIRY_TEST", text: "쏘렌토 디젤 2016" }), () => gs.requestResult("a".repeat(32)), () => gs.getTest("a".repeat(32))]) {
      expect(f).toThrow(/BUCKET 을 설치 때 나온 버킷 이름\(예: g9-crm-data-g9auto\)/);
    }
    expect(gcs.log.length).toBe(calls);
  });

  it("getState reads the three state files with the OAuth token and sends only what changed", () => {
    const st = syntheticState();
    seed(gcs, st);
    const first = plain(gs.getState());
    expect(first.summary).toEqual(st.summary);
    expect(first.messages).toEqual(st.messages);
    expect(first.approvals).toEqual(st.approvals);
    expect(first.inquiries).toEqual(st.inquiries);
    expect(first.account).toBe(OWNER);
    expect(first.gs_version).toBe("crm-0.6.0");
    expect(first.bucket).toBe(BUCKET);
    expect(first.unchanged).toEqual([]);
    const files = first.files as Record<string, { generation: string; updated: string; size: number }>;
    expect(Object.keys(files).sort()).toEqual(["approvals", "inquiries", "messages", "summary"]);
    // the screen sends back the generations it holds: nothing is downloaded again
    const have = { summary: files.summary!.generation, messages: files.messages!.generation, approvals: files.approvals!.generation, inquiries: files.inquiries!.generation };
    const before = gcs.log.length;
    const second = plain(gs.getState(have));
    expect(second.unchanged).toEqual(["summary", "messages", "approvals", "inquiries"]);
    expect([second.summary, second.messages, second.approvals, second.inquiries]).toEqual([null, null, null, null]);
    expect(gcs.log.slice(before).filter((l) => l.path.includes("alt=media"))).toHaveLength(0);
    // one file changes on the VM: only that one comes back
    gcs.put("state/approvals.json", { ...st.approvals, pending: [] });
    const third = plain(gs.getState(have));
    expect(third.unchanged).toEqual(["summary", "messages", "inquiries"]);
    expect((third.approvals as { pending: unknown[] }).pending).toEqual([]);
    // a new inquiries.json (a test answered on the VM) comes back alone
    gcs.put("state/inquiries.json", { ...st.inquiries, inquiries: st.inquiries.inquiries.slice(1) });
    const fourth = plain(gs.getState({ ...have, approvals: (third.files as Record<string, { generation: string }>).approvals!.generation }));
    expect(fourth.unchanged).toEqual(["summary", "messages", "approvals"]);
    expect((fourth.inquiries as CloudInquiries).inquiries.map((e) => e.id)).toEqual(["inq-0001"]);
  });

  it("getState reports missing files as null and a broken bucket as an error", () => {
    gcs.put("state/summary.json", syntheticState().summary);
    gcs.put("state/messages.json", "{not json");
    const st = plain(gs.getState());
    expect(st.summary).not.toBeNull();
    expect(st.approvals).toBeNull();
    expect((st.files as Record<string, unknown>).approvals).toBeNull();
    expect(st.messages).toBeNull();
    expect(st.unchanged).toEqual(["messages"]); // the screen keeps what it shows and says so
    expect(st.errors).toEqual({ messages: "파일 형식 오류" });
    vm.runInContext(`BUCKET = 'other-bucket';`, gs as unknown as vm.Context);
    expect(() => gs.getState()).toThrow(/버킷 목록 오류 404 .*BUCKET 이름/);
  });

  it("getState keeps what the screen has when a file changes between the two reads or its read fails", () => {
    const st = syntheticState();
    seed(gcs, st);
    const first = plain(gs.getState());
    const files = first.files as Record<string, { generation: string }>;
    const have = { summary: files.summary!.generation, messages: files.messages!.generation, approvals: files.approvals!.generation, inquiries: files.inquiries!.generation };
    // the VM rewrites approvals.json right after its metadata was read: the content read of that generation is a 404
    gcs.put("state/approvals.json", { ...st.approvals, pending: [] });
    const handle = gcs.handle.bind(gcs);
    let raced = false;
    gcs.handle = (method, url, headers, body) => {
      if (!raced && url.includes("alt=media") && url.includes(encodeURIComponent("state/approvals.json"))) {
        raced = true;
        gcs.put("state/approvals.json", { ...st.approvals, pending: st.approvals.pending.slice(1) });
      }
      return handle(method, url, headers, body);
    };
    const second = plain(gs.getState(have));
    expect(raced).toBe(true);
    expect(second.unchanged).toEqual(["summary", "messages", "inquiries", "approvals"]);
    expect(second.approvals).toBeNull();
    expect(second.errors).toEqual({});
    expect((second.files as Record<string, unknown>).approvals).not.toBeNull();
    // a failed read (5xx) also keeps it, with an error to show
    gcs.handle = (method, url, headers, body) => (url.includes("alt=media") ? { status: 503, body: "busy" } : handle(method, url, headers, body));
    const third = plain(gs.getState(have));
    expect(third.unchanged).toEqual(["summary", "messages", "inquiries", "approvals"]);
    expect(third.errors).toEqual({ approvals: "읽기 오류 503" });
    // the next read gets the new file
    gcs.handle = handle;
    expect((plain(gs.getState(have)).approvals as CloudApprovals).pending).toHaveLength(1);
  });

  it("submitRequest writes requests/<id>.json with only the contract fields and the signed-in account", () => {
    const id = gs.submitRequest({ kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", note: `  ${"가".repeat(200)}  `, actor: "evil@example.com", schema_version: 9, id: "x", body: "changed body" });
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    const req = gcs.json(`requests/${id}.json`)!;
    expect(Object.keys(req).sort()).toEqual(["actor", "at", "dispatch_id", "gs_version", "id", "kind", "note", "schema_version"]);
    expect(req).toMatchObject({ schema_version: 1, id, kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", actor: OWNER, gs_version: "crm-0.6.0" });
    expect(req.note).toBe("가".repeat(200));
    // a longer note is refused, not cut (the VM keeps 200 characters and refuses more)
    expect(() => gs.submitRequest({ kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", note: "가".repeat(201) })).toThrow(/메모는 200자까지입니다/);
    expect(gcs.names("requests/").filter((n) => n !== `requests/${id}.json`)).toEqual([]);
    expect(Number.isNaN(Date.parse(String(req.at)))).toBe(false);
    // the write never overwrites (ifGenerationMatch=0)
    expect(gcs.log.some((l) => l.path.startsWith("/upload/") && l.path.includes("ifGenerationMatch=0"))).toBe(true);

    const rej = gs.submitRequest({ kind: "DISPATCH_REJECT", dispatch_id: "dsp-0002" });
    expect(gcs.json(`requests/${rej}.json`)).not.toHaveProperty("note");
    const rl = gs.submitRequest({ kind: "MESSAGE_RELABEL", message_id: "msg-001", labels: ["file.photo", "inquiry.price", "file.photo"] });
    expect(gcs.json(`requests/${rl}.json`)).toMatchObject({ kind: "MESSAGE_RELABEL", message_id: "msg-001", labels: ["file.photo", "inquiry.price"] });
    expect(gcs.json(`requests/${rl}.json`)).not.toHaveProperty("dispatch_id");
    const sr = gs.submitRequest({ kind: "MESSAGE_STATE", message_id: "msg-002", state: "done", labels: ["file.photo"] });
    expect(gcs.json(`requests/${sr}.json`)).toMatchObject({ kind: "MESSAGE_STATE", message_id: "msg-002", state: "done" });
    expect(gcs.json(`requests/${sr}.json`)).not.toHaveProperty("labels");
  });

  it("writes requests the VM bridge accepts (same kinds, id pattern, note limit and state file names)", () => {
    expect(plain(gs.REQUEST_KINDS)).toEqual([...REQUEST_KINDS]);
    expect(gs.MAX_NOTE_CHARS).toBe(MAX_NOTE_CHARS);
    expect(INDEX).toContain(`var NOTE_MAX = ${MAX_NOTE_CHARS};`);
    expect(plain(gs.STATE_FILES)).toEqual({ ...STATE_FILES });
    expect(String(gs.REQUEST_ID_RE)).toBe(String(REQUEST_ID_RE));
    const ids = [
      gs.submitRequest({ kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", note: "x".repeat(MAX_NOTE_CHARS) }),
      gs.submitRequest({ kind: "DISPATCH_REJECT", dispatch_id: "dsp-0002" }),
      gs.submitRequest({ kind: "MESSAGE_RELABEL", message_id: "msg-001", labels: ["file.video", "doc.contract"] }),
      gs.submitRequest({ kind: "MESSAGE_STATE", message_id: "msg-002", state: "doing" }),
      gs.submitRequest({ kind: "INQUIRY_TEST", text: "가".repeat(MAX_INQUIRY_TEXT), date: "2026-10-06" }),
    ];
    expect(gs.MAX_INQUIRY_CHARS).toBe(MAX_INQUIRY_TEXT);
    expect(INDEX).toContain(`var TEXT_MAX = ${MAX_INQUIRY_TEXT};`);
    expect(gs.TESTS_PREFIX).toBe(TESTS_PREFIX);
    for (const id of ids) {
      const raw = gcs.json(`requests/${id}.json`);
      const r = checkRequest(raw, id, [OWNER]);
      expect(r, JSON.stringify(raw)).toMatchObject({ ok: true });
      // a different account is refused by the VM even though the screen wrote it
      expect(checkRequest(raw, id, ["someone-else@example.com"]).ok).toBe(false);
    }
  });

  it("submitRequest refuses unknown kinds, missing ids, unknown labels and states, and a missing account", () => {
    const bad: Array<[unknown, RegExp]> = [
      [{ kind: "SEND_NOW", dispatch_id: "d" }, /알 수 없는 요청/],
      [{ kind: "dispatch_approve", dispatch_id: "d" }, /알 수 없는 요청/],
      [null, /알 수 없는 요청/],
      [{ kind: "DISPATCH_APPROVE" }, /발송 번호/],
      [{ kind: "DISPATCH_APPROVE", dispatch_id: "a\nb" }, /발송 번호/],
      [{ kind: "DISPATCH_APPROVE", dispatch_id: "x".repeat(201) }, /발송 번호/],
      [{ kind: "MESSAGE_STATE", state: "done" }, /메시지 번호/],
      [{ kind: "MESSAGE_STATE", message_id: "m", state: "closed" }, /처리 상태/],
      [{ kind: "MESSAGE_RELABEL", message_id: "m", labels: [] }, /하나 이상/],
      [{ kind: "MESSAGE_RELABEL", message_id: "m", labels: "file.photo" }, /하나 이상/],
      [{ kind: "MESSAGE_RELABEL", message_id: "m", labels: ["file.photo", "spam"] }, /알 수 없는 분류: spam/],
    ];
    for (const [req, re] of bad) expect(() => gs.submitRequest(req), JSON.stringify(req)).toThrow(re);
    expect(gcs.names("requests/")).toEqual([]);
    const anon = loadCode(gcs, { email: "" });
    expect(() => anon.submitRequest({ kind: "DISPATCH_APPROVE", dispatch_id: "d" })).toThrow(/계정 이메일/);
    expect(gcs.names("requests/")).toEqual([]);
  });

  it("submitRequest INQUIRY_TEST writes the text and date only; getTest reads state/tests/<id>.json", () => {
    const id = gs.submitRequest({ kind: "INQUIRY_TEST", text: "  쏘렌토 2021\n디젤  ", date: " 2026-10-06 ", note: "ignored", dispatch_id: "d" });
    const req = gcs.json(`requests/${id}.json`)!;
    expect(Object.keys(req).sort()).toEqual(["actor", "at", "date", "gs_version", "id", "kind", "schema_version", "text"]);
    expect(req).toMatchObject({ kind: "INQUIRY_TEST", text: "쏘렌토 2021\n디젤", date: "2026-10-06", actor: OWNER, gs_version: "crm-0.6.0" });
    const plainId = gs.submitRequest({ kind: "INQUIRY_TEST", text: "아무거나" });
    expect(gcs.json(`requests/${plainId}.json`)).not.toHaveProperty("date");
    const bad: Array<[unknown, RegExp]> = [
      [{ kind: "INQUIRY_TEST", text: "   " }, /문의 내용을 입력하세요/],
      [{ kind: "INQUIRY_TEST" }, /문의 내용을 입력하세요/],
      [{ kind: "INQUIRY_TEST", text: "가".repeat(2001) }, /문의는 2000자까지입니다/],
      [{ kind: "INQUIRY_TEST", text: "x", date: "2026-02-30" }, /YYYY-MM-DD/],
      [{ kind: "INQUIRY_TEST", text: "x", date: "06/10/2026" }, /YYYY-MM-DD/],
    ];
    for (const [r, re] of bad) expect(() => gs.submitRequest(r), JSON.stringify(r)).toThrow(re);
    expect(gcs.names("requests/")).toHaveLength(2);
    // the result file
    expect(gs.getTest(id)).toBeNull();
    gcs.put(`state/tests/${id}.json`, { schema_version: 1, id, generated_at: "2026-10-11T03:00:00.000Z", inquiry: syntheticState().inquiries.inquiries[0] });
    expect(plain(gs.getTest(id))).toMatchObject({ schema_version: 1, id, inquiry: { id: "tst-0001", source: "test" } });
    for (const b of ["", "../state/summary", "a".repeat(65), "abc def ghi", null]) expect(() => gs.getTest(b), String(b)).toThrow(/요청 번호 오류/);
  });

  it("requestResult returns null until the VM writes <id>.done.json, then the result; bad ids are refused", async () => {
    const id = gs.submitRequest({ kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001" });
    expect(gs.requestResult(id)).toBeNull();
    // the VM side writes the result over HTTP to the same store
    const { server, base } = await gcs.listen();
    try {
      const r = await fetch(`${base}/upload/storage/v1/b/${BUCKET}/o?uploadType=media&name=${encodeURIComponent(`requests/${id}.done.json`)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ schema_version: 1, id, ok: false, error: "이미 결정된 발송입니다", at: new Date().toISOString() }),
      });
      expect(r.status).toBe(200);
    } finally {
      server.close();
    }
    expect(plain(gs.requestResult(id))).toMatchObject({ schema_version: 1, id, ok: false, error: "이미 결정된 발송입니다" });
    for (const bad of ["", "short", "../state/summary", "a".repeat(65), "abc def ghi", null]) expect(() => gs.requestResult(bad), String(bad)).toThrow(/요청 번호 오류/);
  });
});

/* ── Index.html in headless Chromium ── */
type PwModule = { chromium: { launch(o: Record<string, unknown>): Promise<any> } };
async function loadPlaywright(): Promise<{ pw: PwModule; executablePath?: string } | null> {
  const candidates = [process.env.CRM_TEST_PLAYWRIGHT, "playwright-core", "/opt/node-tools/node_modules/playwright-core/index.mjs"].filter((x): x is string => !!x);
  let pw: PwModule | null = null;
  for (const c of candidates) {
    try {
      pw = (await import(c.startsWith("/") ? pathToFileURL(c).href : c)) as PwModule;
      break;
    } catch {
      /* try the next one */
    }
  }
  if (!pw) return null;
  const explicit = process.env.G9_CHROMIUM_PATH ?? process.env.CRM_TEST_CHROMIUM;
  if (explicit && existsSync(explicit)) return { pw, executablePath: explicit };
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? "/opt/pw-browsers";
  const found = existsSync(root)
    ? readdirSync(root)
        .filter((d) => /^chromium-\d+$/.test(d))
        .map((d) => `${root}/${d}/chrome-linux/chrome`)
        .find((p) => existsSync(p))
    : undefined;
  if (found) return { pw, executablePath: found };
  try {
    const b = await pw.chromium.launch({ headless: true });
    await b.close();
    return { pw };
  } catch {
    return null;
  }
}
const PW = await loadPlaywright();

describe.skipIf(!PW)("Index.html in Chromium (google.script.run stub -> Code.gs -> mock GCS)", () => {
  let browser: any;
  let gcs: MockGcs;
  let gs: Gs;

  beforeAll(async () => {
    browser = await PW!.pw.chromium.launch({ headless: true, ...(PW!.executablePath ? { executablePath: PW!.executablePath } : {}) });
  });
  afterAll(async () => {
    await browser?.close();
  });
  beforeEach(() => {
    gcs = new MockGcs();
    seed(gcs);
    gs = loadCode(gcs);
  });

  async function open(width = 390) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    const problems: string[] = [];
    page.on("console", (m: any) => {
      if (m.type() === "error") problems.push(m.text());
    });
    page.on("pageerror", (e: Error) => problems.push(e.message));
    await page.exposeFunction("__gs", (name: string, argsJson: string) => {
      const fn = gs[name];
      if (typeof fn !== "function" || !/^(getState|submitRequest|requestResult|getTest)$/.test(name)) return JSON.stringify({ error: `no function ${name}` });
      try {
        return JSON.stringify({ value: (fn as (...a: unknown[]) => unknown)(...(JSON.parse(argsJson) as unknown[])) ?? null });
      } catch (e) {
        return JSON.stringify({ error: (e as Error).message });
      }
    });
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, any>;
      w.G9_POLL_MS = 150;
      w.G9_REFRESH_MS = 60_000;
      const runner = (h: { ok?: (v: unknown) => void; fail?: (e: Error) => void }): unknown =>
        new Proxy(
          {},
          {
            get(_t, prop: string) {
              if (prop === "withSuccessHandler") return (fn: (v: unknown) => void) => runner({ ...h, ok: fn });
              if (prop === "withFailureHandler") return (fn: (e: Error) => void) => runner({ ...h, fail: fn });
              return (...args: unknown[]) => {
                (w.__gs(prop, JSON.stringify(args)) as Promise<string>).then((r) => {
                  const o = JSON.parse(r) as { value?: unknown; error?: string };
                  if (o.error !== undefined) h.fail?.(new Error(o.error));
                  else h.ok?.(o.value);
                });
              };
            },
          },
        );
      w.google = { script: { run: runner({}) } };
    });
    await page.route("https://crm.test/", (route: any) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: INDEX }));
    await page.goto("https://crm.test/");
    await page.waitForFunction(() => document.querySelector("#updated")?.textContent?.startsWith("갱신 "));
    await page.click('nav button[data-tab="approvals"]');
    await page.waitForSelector("article.card[data-dispatch]");
    return { page, problems };
  }
  const noHorizontalScroll = (page: any): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  it("renders the three tabs from the bucket state, with no console errors, within a 390 px wide screen", async () => {
    const { page, problems } = await open();
    try {
      // 발송 승인
      expect(await page.locator("article.card[data-dispatch]").count()).toBe(2);
      expect(await page.locator("#nApprovals").textContent()).toBe("2");
      const first = page.locator('article[data-dispatch="dsp-0002"]'); // oldest first
      expect(await page.locator("article.card[data-dispatch]").first().getAttribute("data-dispatch")).toBe("dsp-0002");
      expect(await first.locator("[data-body]").textContent()).toBe("1) Hyundai Tucson TL 2019 — 12,000 USD");
      const card = page.locator('article[data-dispatch="dsp-0001"]');
      expect(await card.locator("[data-body]").textContent()).toBe(syntheticState().approvals.pending[0]!.body);
      const internal = await card.locator("details.internal").textContent();
      for (const s of ["내부 확인 — 고객에게 보내지 않음", "검색 방식: 차종 지정 (model)", "#1", "#2", "쏘나타 DN8 › LPi", "쏘나타 DN8 › 가솔린", "택시 반납", "LA123456", "9,800 USD", "11,000,000원 (예측 낙찰가)", "12,600,000원 (희망가)", "K Car · 1136 · 1001", "2026-10-14", "적합", "주행 5만 km 이하", "미확인 사고 이력", "2020 · 45,000 km · LPG · A/T"]) expect(internal, s).toContain(s);
      expect(internal).not.toMatch(/group_title|sub_label|currency|internal_price_basis/);
      expect(await card.locator(".w").first().textContent()).toBe("미확인 사고 이력");
      expect(await page.textContent("#tab-approvals")).toContain("최근 결정");
      expect(await noHorizontalScroll(page)).toBe(true);

      // 메시지 로그
      await page.click('nav button[data-tab="messages"]');
      expect(await page.locator("#tab-messages").isVisible()).toBe(true);
      expect(await page.locator("li.msg").count()).toBe(5);
      expect(await page.locator("li.msg").first().getAttribute("data-message")).toBe("msg-001"); // newest first
      const chip = (c: string) => page.locator(`button.chip[data-cat="${c}"] .n`).textContent();
      expect([await chip(""), await chip("inquiry"), await chip("demand_file"), await chip("demand_document"), await chip("transfer_fund"), await chip("other")]).toEqual(["5", "1", "1", "1", "1", "1"]);
      await page.click('button.chip[data-cat="demand_document"]');
      expect(await page.locator("li.msg").count()).toBe(1);
      expect(await page.textContent("li.msg")).toContain("이름 없음 …0303");
      await page.click('button.chip[data-cat=""]');
      await page.click('button.chip[data-st="open"]');
      expect(await page.locator("li.msg").count()).toBe(2);
      await page.click('button.chip[data-st=""]');
      await page.click('li.msg[data-message="msg-002"] .head');
      const detail = page.locator('li.msg[data-message="msg-002"] .detail');
      expect(await detail.locator(".box").textContent()).toBe("please send engine photos, my number is [전화번호]");
      expect(await detail.locator('input[type=checkbox][value="file.photo"]').isChecked()).toBe(true);
      expect(await detail.locator('button[data-state="doing"]').getAttribute("aria-pressed")).toBe("true");
      expect(await noHorizontalScroll(page)).toBe(true);

      // 요약
      await page.click('nav button[data-tab="summary"]');
      const sum = await page.textContent("#tab-summary");
      for (const s of ["발송 승인 대기", "오늘 메시지", "미처리", "오늘 문의", "문의 시험 (최근 20건)", "문의·검색", "AAA 검색: 시험 대역 — gs://g9-aaa-data-test/norm/ · 최근 2026-10-06", "crm-0.6.0", "0.5.0", BUCKET, OWNER, "만든 시각 2026-10-11 11:59"]) expect(sum, s).toContain(s);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await page.locator("text=내부 매입 검토용 — 외부 공유 금지").count()).toBe(2);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("shows names and texts with markup as text, never as HTML", async () => {
    const { page, problems } = await open();
    try {
      await page.click('nav button[data-tab="messages"]');
      await page.click('li.msg[data-message="msg-001"] .head');
      const r = await page.evaluate(() => ({
        xss: (window as unknown as Record<string, unknown>).__xss ?? null,
        imgs: document.querySelectorAll("main img, main script, main b").length,
        text: document.querySelector("main")!.textContent,
      }));
      expect(r.xss).toBeNull();
      expect(r.imgs).toBe(0);
      expect(r.text).toContain(`${XSS_NAME} …0101`);
      expect(r.text).toContain(XSS_TEXT);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("approve: writes the request, shows 'VM 처리 대기', then the VM's result", async () => {
    const { page, problems } = await open();
    try {
      const card = page.locator('article[data-dispatch="dsp-0001"]');
      await card.locator("textarea").fill("  가격 확인함  ");
      await card.locator('button[data-act="approve"]').click();
      await card.locator(".status.wait", { hasText: "VM 처리 대기" }).waitFor();
      expect(await card.locator('button[data-act="approve"]').isDisabled()).toBe(true);
      expect(await card.locator('button[data-act="reject"]').isDisabled()).toBe(true);
      const names = gcs.names("requests/");
      expect(names).toHaveLength(1);
      const req = gcs.json(names[0]!)!;
      expect(req).toMatchObject({ schema_version: 1, kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", note: "가격 확인함", actor: OWNER, gs_version: "crm-0.6.0" });
      // the VM processes it: result + the dispatch leaves the pending list
      const st = syntheticState();
      gcs.put(`requests/${String(req.id)}.done.json`, { schema_version: 1, id: req.id, ok: true, at: new Date().toISOString() });
      gcs.put("state/approvals.json", { ...st.approvals, pending: st.approvals.pending.slice(1), recent_decided: [{ dispatch_id: "dsp-0001", status: "approved", decided_by: `apps-script:${OWNER}`, decided_at: new Date().toISOString() }] });
      await page.waitForFunction(() => document.querySelectorAll("article.card[data-dispatch]").length === 1, null, { timeout: 5000 });
      expect(await page.locator("#nApprovals").textContent()).toBe("1");
      expect(await page.textContent("#tab-approvals")).toContain("apps-script:owner@example.com");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("shows the VM's refusal on the card; reject sends DISPATCH_REJECT", async () => {
    const { page } = await open();
    try {
      const card = page.locator('article[data-dispatch="dsp-0002"]');
      await card.locator('button[data-act="reject"]').click();
      await card.locator(".status.wait").waitFor();
      const req = gcs.json(gcs.names("requests/")[0]!)!;
      expect(req).toMatchObject({ kind: "DISPATCH_REJECT", dispatch_id: "dsp-0002" });
      expect(req).not.toHaveProperty("note");
      gcs.put(`requests/${String(req.id)}.done.json`, { schema_version: 1, id: req.id, ok: false, error: "승인할 수 없는 계정입니다", at: new Date().toISOString() });
      await card.locator(".status.fail", { hasText: "실패: 승인할 수 없는 계정입니다" }).waitFor({ timeout: 5000 });
      expect(await card.locator('button[data-act="reject"]').isDisabled()).toBe(false);
    } finally {
      await page.close();
    }
  });

  it("message state and relabel requests from the log", async () => {
    const { page, problems } = await open();
    try {
      await page.click('nav button[data-tab="messages"]');
      await page.click('li.msg[data-message="msg-004"] .head');
      const detail = page.locator('li.msg[data-message="msg-004"] .detail');
      await detail.locator('button[data-state="doing"]').click();
      await detail.locator(".status.wait").first().waitFor();
      let reqs = gcs.names("requests/").map((n) => gcs.json(n)!);
      expect(reqs).toHaveLength(1);
      expect(reqs[0]).toMatchObject({ kind: "MESSAGE_STATE", message_id: "msg-004", state: "doing", actor: OWNER });

      await detail.locator('input[type=checkbox][value="doc.contract"]').uncheck();
      await detail.locator('input[type=checkbox][value="doc.registration"]').check();
      await detail.locator('button[data-act="relabel"]').click();
      await page.waitForFunction(() => document.querySelectorAll(".status.wait").length === 2);
      reqs = gcs.names("requests/").map((n) => gcs.json(n)!);
      const rl = reqs.find((r) => r.kind === "MESSAGE_RELABEL")!;
      expect(rl).toMatchObject({ message_id: "msg-004" });
      expect([...(rl.labels as string[])].sort()).toEqual(["doc.registration", "fund.transfer"]);

      // nothing checked: refused on the page, nothing written
      for (const v of ["doc.registration", "fund.transfer"]) await detail.locator(`input[type=checkbox][value="${v}"]`).uncheck();
      gcs.put(`requests/${String(rl.id)}.done.json`, { schema_version: 1, id: rl.id, ok: true, at: new Date().toISOString() });
      await detail.locator(".status.ok", { hasText: "분류를 저장했습니다" }).waitFor({ timeout: 5000 });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("문의·검색 is the first tab: the list, 입력 값 and AAA 반환 값, markup as text, 390 px", async () => {
    const { page, problems } = await open();
    try {
      await page.click('nav button[data-tab="inquiries"]');
      expect(await page.locator("nav button").first().getAttribute("data-tab")).toBe("inquiries");
      expect(await page.locator("#tab-inquiries").isVisible()).toBe(true);
      expect(await page.locator("#testText").getAttribute("maxlength")).toBe("2000");
      expect(await page.textContent("#testBackend")).toBe("AAA 검색: 시험 대역 — gs://g9-aaa-data-test/norm/ · 최근 2026-10-06");
      expect(await page.locator("li.inq[data-inquiry]").count()).toBe(2);
      expect(await page.locator("li.inq[data-inquiry]").first().getAttribute("data-inquiry")).toBe("tst-0001"); // newest first
      const head = await page.textContent('li[data-inquiry="tst-0001"] .head');
      for (const s of ["문의 시험", "검색 3 · 추천 1", XSS_TEXT, "차종 지정 (model)"]) expect(head, s).toContain(s);
      expect(head).not.toContain("second line");
      expect(await page.textContent('li[data-inquiry="inq-0001"] .head')).toContain(`${XSS_NAME} …0101`);
      expect(await page.textContent('li[data-inquiry="inq-0001"] .head')).toContain("반환 값 없음");
      // a test: both sections and the hit table
      await page.click('li[data-inquiry="tst-0001"] .head');
      const d = page.locator('li[data-inquiry="tst-0001"] .detail');
      expect(await d.locator("h4").allTextContents()).toEqual(["입력 값", "AAA 반환 값"]);
      const text = await d.textContent();
      for (const s of ["검색 방식", "차종 범위", "차종 sonata", "CRM 이 확인할 수 없는 조건", XSS_NAME, "AAA 정규화 파일 — 시험 대역", "시험 대역 T(문장 임베딩 아님)", "trial-2026-10-06-v6 · 6.0.0", "T 유사도 ≥ 0.400", "4.1 탐색 단계", "방식 model · 1차 사슬 V", "검색 3대 · 추천 1대 · 제외 1대 — 추천 1대", "검색 결과 3대 중 2대만 표시"]) expect(text, s).toContain(s);
      expect(await d.locator("table.hits th").allTextContents()).toEqual(["순위", "차종·세대 › 하위군", "차량 (9종)", "점수/기준", "확인", "CRM 판단", "제시 가격"]);
      const row = d.locator("table.hits tbody tr").first();
      expect(await row.getAttribute("class")).toBe("pick");
      const cells = await row.locator("td").allTextContents();
      expect(cells[0]).toBe("1");
      expect(cells[1]).toBe(`현대 쏘나타 › DN8 · LPG A/T클러스터(내부) ${XSS_NAME}`);
      expect(cells[2]).toBe("현대 쏘나타 DN8 · 2019년식 · 64,000 km · LPG · 자동VIS KA123456 · K Car · 1004회 · 1003 · 2026-10-06");
      expect(cells[3]).toBe("0.700");
      expect(cells[4]).toBe("model match sonata미확인: 사고");
      expect(cells[5]).toBe("추천 1");
      expect(cells[6]).toBe("16,510,000원내부 13,200,000원 (예측 낙찰가)");
      expect(await d.locator("table.hits tbody tr").nth(1).locator("td").allTextContents()).toEqual(["2", "—", "—", "0.650 (T 0.610)", "—", "제외 — 취소", "—"]);
      // a real inquiry before AAA: the note and the X2 request
      await page.click('li[data-inquiry="inq-0001"] .head');
      const n = page.locator('li[data-inquiry="inq-0001"] .detail');
      expect(await n.locator(".note").textContent()).toBe("AAA 연결 전 — 반환 값 없음 (문의 해석과 보낼 X2 요청만 보여 줍니다)");
      expect(await n.locator("table.hits").count()).toBe(0);
      expect(await n.textContent()).toContain("X2 필터 (보낼 값)");
      await n.locator("details.internal summary").click();
      expect(await n.locator("pre.json").textContent()).toContain('"year_min": 2018');
      const r = await page.evaluate(() => ({ xss: (window as unknown as Record<string, unknown>).__xss ?? null, tags: document.querySelectorAll("main img, main script, main b").length }));
      expect(r).toEqual({ xss: null, tags: 0 });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("MQ 검색: each result's 출품 상태 and the 경매 회차 line (AAA's 경매 개시 · 종료, §3 D19) - markup as text", async () => {
    const inq = syntheticState().inquiries;
    const first = inq.inquiries[0]!;
    const [pick, ...rest] = first.search.hits;
    gcs.put("state/inquiries.json", {
      ...inq,
      backend: {
        kind: "mq", bucket: "g9-aaa-data-test", dates: [], latest: null, error: null,
        mq: {
          state: "connected", release: "vr-6.0.0-e1", release_source: "control", last_reply_at: null, error: null, resting_until: null, t: "시험 T", x5: true, fallback: "aaa-norm",
          rounds: [
            { source: "kcar", round_code: "R1004", round_label: XSS_NAME, auction_date: "2026-10-11", state: "open", starts_at: "2026-10-11T13:00:00+09:00", ends_at: "2026-10-11T17:55:00+09:00", at: "2026-10-11T04:01:00Z", basis: "observed", received_at: "2026-10-11T04:01:01Z" },
            { source: "kolon", round_code: "1396", round_label: null, auction_date: "2026-10-12", state: "scheduled", starts_at: "2026-10-12T13:00:00+09:00", ends_at: null, at: "2026-10-11T04:10:00Z", basis: "announced", received_at: "2026-10-11T04:10:00Z" },
          ],
        },
      },
      inquiries: [{ ...first, search: { ...first.search, hits: [{ ...pick!, state: "유찰 · 17:55 경매 종료" }, ...rest] } }, ...inq.inquiries.slice(1)],
    });
    const { page, problems } = await open();
    try {
      await page.click('nav button[data-tab="inquiries"]');
      expect(await page.textContent("#testBackend")).toContain("AAA 검색: MQ (X2 → X3) — 연결됨 · release vr-6.0.0-e1");
      expect(await page.textContent("#testRounds")).toBe(`경매 회차: K Car ${XSS_NAME} 10-11 진행 중 (~17:55 종료) · KOLON 1396 10-12 개시 전 (13:00 개시)`);
      await page.click('li[data-inquiry="tst-0001"] .head');
      const cells = await page.locator('li[data-inquiry="tst-0001"] table.hits tbody tr.pick td').allTextContents();
      expect(cells[2]).toContain("K Car · 1004회 · 1003 · 2026-10-06 · 유찰 · 17:55 경매 종료");
      expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss ?? null)).toBeNull();
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("says when the VM has not uploaded state yet and when the bucket call fails", async () => {
    gcs.objects.clear();
    gcs.put("state/approvals.json", syntheticState().approvals);
    const { page, problems } = await open();
    try {
      await page.click('nav button[data-tab="messages"]');
      expect(await page.textContent("#tab-messages")).toContain("VM 이 아직 메시지 파일을 올리지 않았습니다");
      await page.click('nav button[data-tab="inquiries"]');
      expect(await page.textContent("#inq-list")).toContain("VM 이 아직 문의 파일을 올리지 않았습니다 (state/inquiries.json — VM 키트 0.4.1 이상)");
      vm.runInContext(`BUCKET = 'missing-bucket';`, gs as unknown as vm.Context);
      await page.click("#refresh");
      await page.locator("#err", { hasText: "불러오지 못했습니다 — 버킷 목록 오류 404" }).waitFor();
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });
});

/* ── the screen fed by the VM bridge's real export (PGlite -> CloudBridge -> mock GCS over HTTP -> Code.gs) ── */
const BRIDGE_NOW = new Date("2026-10-11T03:00:00.000Z");
const XSS_CUSTOMER = `Aziz <img src=x onerror="window.__xss=3">`;

describe("the bridge's real export", () => {
  let db: Db;
  beforeAll(async () => {
    db = await openTestDb();
  });
  afterAll(async () => db?.close());

  it("has the same fields as the hand-written fixture the screen tests use", async () => {
    await resetTestDb(db);
    await seedCloud(db);
    await new CrmRepository(db).recordDispatch({ dispatch_id: "D0", inquiry_id: "Q1", channel: "whatsapp", created_at: "2026-10-11T00:10:00Z", subject: "s", body: "b", recipient_ids: ["C1"], lot_keys: [], currency: "KRW" });
    await new CrmRepository(db).decideDispatch("D0", "rejected", { by: "kim", at: "2026-10-11T00:20:00Z", note: null });
    const real = await buildCloudState(db, { now: () => BRIDGE_NOW });
    const fake = syntheticState();
    expect(shape(fake.summary)).toEqual(shape(real.summary));
    expect(shape(fake.messages)).toEqual(shape(real.messages));
    expect(shape(fake.approvals)).toEqual(shape(real.approvals));
  });

  it("inquiries.json: the fixture's fields are the real export's (stored search, aaa-norm search, test, none)", async () => {
    await resetTestDb(db);
    await seedCloud(db);
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: "쏘렌토 디젤 2020년식 이상", source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2020 });
    const aaaGcs = await startGcsMock("g9-aaa-data-test");
    try {
      putAaaDay(aaaGcs, AAA_LIVE_DATE);
      const aaa = new AaaNormBackend({ bucket: aaaGcs.bucket, store: new GcsClient({ bucket: aaaGcs.bucket, apiBase: aaaGcs.base, tokens: { token: async () => aaaGcs.token, invalidate: () => {} } }) });
      const exporter = new InquiryExporter({ aaa, log: () => {} });
      const test = await exporter.runTest("tst-real-001", "쏘렌토 디젤 2020년식 이상 예산 4000만원", null, BRIDGE_NOW, AgentConfig.parse({}));
      const real = (await buildCloudState(db, { now: () => BRIDGE_NOW, inquiries: exporter, tests: [test] })).inquiries;
      const none = (await buildCloudState(db, { now: () => BRIDGE_NOW })).inquiries;
      const fake = syntheticState().inquiries;
      const keys = (xs: unknown[]) => [...new Set(xs.flatMap((x) => Object.keys(x as object)))].sort();
      const entries = [...real.inquiries, ...none.inquiries];
      expect(real.inquiries.map((e) => [e.id, e.search.backend])).toEqual([["tst-real-001", "aaa-norm"], ["Q2", "aaa-norm"], ["Q1", "mq"]]);
      expect(Object.keys(fake).sort()).toEqual(Object.keys(real).sort());
      expect(Object.keys(fake.backend).sort()).toEqual(Object.keys(real.backend).sort());
      expect(keys(fake.inquiries)).toEqual(keys(entries));
      expect(keys(fake.inquiries.map((e) => e.input))).toEqual(keys(entries.map((e) => e.input)));
      expect(keys(fake.inquiries.map((e) => e.search))).toEqual(keys(entries.map((e) => e.search)));
      expect(keys(fake.inquiries.flatMap((e) => e.search.hits))).toEqual(keys(entries.flatMap((e) => e.search.hits)));
      expect(keys(fake.inquiries.flatMap((e) => (e.customer ? [e.customer] : [])))).toEqual(keys(entries.flatMap((e) => (e.customer ? [e.customer] : []))));
    } finally {
      await aaaGcs.close();
    }
  });
});

describe.skipIf(!PW)("Index.html fed by the bridge export (Chromium)", () => {
  let browser: any;
  let db: Db;
  let gcs: MockGcs;
  let gs: Gs;
  let server: Server;
  let bridge: CloudBridge;
  let crmStore: GcsClient;

  beforeAll(async () => {
    browser = await PW!.pw.chromium.launch({ headless: true, ...(PW!.executablePath ? { executablePath: PW!.executablePath } : {}) });
    db = await openTestDb();
  });
  afterAll(async () => {
    await browser?.close();
    await db?.close();
  });
  beforeEach(async () => {
    await resetTestDb(db);
    gcs = new MockGcs();
    const l = await gcs.listen();
    server = l.server;
    gs = loadCode(gcs);
    const store = (crmStore = new GcsClient({ bucket: BUCKET, apiBase: l.base, tokens: { token: async () => TOKEN, invalidate: () => {} }, retryDelaysMs: [1, 1] }));
    bridge = new CloudBridge(db, { store, approvers: [OWNER], now: () => BRIDGE_NOW, heartbeatSeconds: 0, log: () => {} });
  });
  afterEach(() => server?.close());

  async function openPage() {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const problems: string[] = [];
    page.on("console", (m: any) => {
      if (m.type() === "error") problems.push(m.text());
    });
    page.on("pageerror", (e: Error) => problems.push(e.message));
    await page.exposeFunction("__gs", (name: string, argsJson: string) => {
      if (!/^(getState|submitRequest|requestResult|getTest)$/.test(name)) return JSON.stringify({ error: `no function ${name}` });
      try {
        return JSON.stringify({ value: (gs[name] as (...a: unknown[]) => unknown)(...(JSON.parse(argsJson) as unknown[])) ?? null });
      } catch (e) {
        return JSON.stringify({ error: (e as Error).message });
      }
    });
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, any>;
      w.G9_POLL_MS = 150;
      w.G9_REFRESH_MS = 60_000;
      const runner = (h: { ok?: (v: unknown) => void; fail?: (e: Error) => void }): unknown =>
        new Proxy({}, {
          get(_t, prop: string) {
            if (prop === "withSuccessHandler") return (fn: (v: unknown) => void) => runner({ ...h, ok: fn });
            if (prop === "withFailureHandler") return (fn: (e: Error) => void) => runner({ ...h, fail: fn });
            return (...args: unknown[]) => {
              (w.__gs(prop, JSON.stringify(args)) as Promise<string>).then((r) => {
                const o = JSON.parse(r) as { value?: unknown; error?: string };
                if (o.error !== undefined) h.fail?.(new Error(o.error));
                else h.ok?.(o.value);
              });
            };
          },
        });
      w.google = { script: { run: runner({}) } };
    });
    await page.route("https://crm.test/", (route: any) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: INDEX }));
    await page.goto("https://crm.test/");
    await page.waitForFunction(() => document.querySelector("#updated")?.textContent?.startsWith("갱신 "));
    return { page, problems };
  }

  it("renders the exported approval card and message log, then approves through the VM", async () => {
    const { inbound } = await seedCloud(db, { name: XSS_CUSTOMER });
    expect(await bridge.runOnce()).toMatchObject({ uploaded: ["approvals", "messages", "inquiries", "summary"], pending_approvals: 1, messages: 2 });
    const { page, problems } = await openPage();
    try {
      // 발송 승인: the exact body, the customer as text, the internal rows
      const card = page.locator('article[data-dispatch="D1"]');
      expect(await card.locator("[data-body]").textContent()).toBe(`Dear ${XSS_CUSTOMER},\n1. Kia Sorento 2021 · 52,000 km · ₩3,850만`);
      expect(await card.locator("h3").textContent()).toBe(`${XSS_CUSTOMER} …4567`);
      expect(await card.locator(".box").first().textContent()).toBe("Sorento 2021 please, call me [PHONE] or [EMAIL]");
      const internal = await card.locator("details.internal").textContent();
      for (const s of ["기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T › 4WD", "내부 군 A", "NA123456", "38,500,000 KRW", "30,800,000원 (예측 낙찰가)", "K Car · 1004회 · 2001", "2026-10-12", "무사고", "seats 7", "미확인: 옵션 썬루프", "2,151cc"]) expect(internal, s).toContain(s);
      expect(internal).not.toMatch(/group_title|sub_label|internal_price_basis|undefined|\[object/);
      // 메시지 로그: redacted copy only
      await page.click('nav button[data-tab="messages"]');
      expect(await page.locator("li.msg").count()).toBe(2);
      await page.click(`li.msg[data-message="${inbound}"] .head`);
      const text = await page.locator(`li.msg[data-message="${inbound}"] .detail .box`).textContent();
      expect(text).toBe("Hello, I am [NAME]. Sorento 2021 please, call me [PHONE] or [EMAIL]");
      const main = await page.textContent("main");
      for (const s of [SEED_PHONE, SEED_PHONE.slice(1), SEED_EMAIL]) expect(main, s).not.toContain(s);
      expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss ?? null)).toBeNull();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      // approve -> request -> the VM pass -> answer -> the card leaves
      await page.click('nav button[data-tab="approvals"]');
      await card.locator("textarea").fill("확인");
      await card.locator('button[data-act="approve"]').click();
      await card.locator(".status.wait").waitFor();
      expect(await bridge.runOnce()).toMatchObject({ requests: 1, ok: 1, pending_approvals: 0 });
      await page.waitForFunction(() => document.querySelectorAll("article.card[data-dispatch]").length === 0, null, { timeout: 5000 });
      expect(await page.textContent("#tab-approvals")).toContain(`apps-script:${OWNER}`);
      const d = (await new CrmRepository(db).listDispatches())[0]!;
      expect([d.status, d.decided_by, d.decision_note]).toEqual(["approved", `apps-script:${OWNER}`, "확인"]);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("keeps the label boxes in step with the exported labels after a relabel and a change made elsewhere", async () => {
    const { inbound } = await seedCloud(db);
    await bridge.runOnce();
    const { page, problems } = await openPage();
    const box = (label: string) => page.locator(`li.msg[data-message="${inbound}"] input[type=checkbox][value="${label}"]`);
    const lastRequest = () => {
      const names = gcs.names("requests/").filter((n) => !n.endsWith(".done.json"));
      return names.map((n) => gcs.json(n)!).sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1)!;
    };
    try {
      await page.click('nav button[data-tab="messages"]');
      await page.click(`li.msg[data-message="${inbound}"] .head`);
      expect(await box("inquiry.stock").isChecked()).toBe(true);
      await box("inquiry.price").check();
      await page.click(`li.msg[data-message="${inbound}"] [data-act="relabel"]`);
      await page.locator(`li.msg[data-message="${inbound}"] .status.wait`).waitFor();
      expect(await bridge.runOnce()).toMatchObject({ requests: 1, ok: 1, uploaded: ["messages"] });
      await page.locator(`li.msg[data-message="${inbound}"] .status.ok`).waitFor({ timeout: 5000 });
      // right after the answer and after the new export arrives, the saved labels stay ticked
      await page.waitForFunction((id: string) => (document.querySelector(`li.msg[data-message="${id}"] .head`)?.textContent ?? "").includes("가격"), inbound, { timeout: 5000 });
      expect([await box("inquiry.stock").isChecked(), await box("inquiry.price").isChecked()]).toEqual([true, true]);
      // a change on the admin screen (inquiry.stock removed) reaches the open message's boxes
      const messages = new MessageRepository(db);
      await messages.setLabels(inbound, [{ label: "inquiry.price", confidence: 1, source: "manual", evidence: [] }], { source: "manual", actor: "kim" });
      await bridge.runOnce();
      await page.click("#refresh");
      await page.waitForFunction((id: string) => !(document.querySelector(`li.msg[data-message="${id}"] .head`)?.textContent ?? "").includes("재고"), inbound, { timeout: 5000 });
      expect([await box("inquiry.stock").isChecked(), await box("inquiry.price").isChecked()]).toEqual([false, true]);
      // the next save sends the current set plus the new tick, never an old one
      await box("doc.contract").check();
      await page.click(`li.msg[data-message="${inbound}"] [data-act="relabel"]`);
      await page.locator(`li.msg[data-message="${inbound}"] .status.wait`).waitFor();
      expect([...(lastRequest().labels as string[])].sort()).toEqual(["doc.contract", "inquiry.price"]);
      await bridge.runOnce();
      expect((await messages.getMessage(inbound))!.labels.map((h) => h.label).sort()).toEqual(["doc.contract", "inquiry.price"]);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("문의 시험: [검색] -> INQUIRY_TEST -> 'VM 처리 대기' -> the VM's dry run -> the result, then the list (AAA norm/ day from the mock bucket)", async () => {
    await seedCloud(db, { name: XSS_CUSTOMER });
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: `Kia Sorento diesel 2021 <script>window.__xss=5</script> ${SEED_PHONE}`, source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2021 });
    const aaaGcs = await startGcsMock("g9-aaa-data-test");
    putAaaDay(aaaGcs, AAA_LIVE_DATE);
    const aaa = new AaaNormBackend({ bucket: aaaGcs.bucket, store: new GcsClient({ bucket: aaaGcs.bucket, apiBase: aaaGcs.base, tokens: { token: async () => aaaGcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] }) });
    const vmBridge = new CloudBridge(db, { store: crmStore, approvers: [OWNER], now: () => BRIDGE_NOW, heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa, log: () => {} }) });
    expect(await vmBridge.runOnce()).toMatchObject({ uploaded: ["approvals", "messages", "inquiries", "summary"], inquiries: 2 });
    const { page, problems } = await openPage();
    try {
      // the first tab: the stored search of Q1 and the 시험 대역 search of Q2
      expect(await page.locator("#tab-inquiries").isVisible()).toBe(true);
      expect(await page.locator("li.inq[data-inquiry]").count()).toBe(2);
      expect(await page.textContent('li[data-inquiry="Q2"] .head')).toContain(`${XSS_CUSTOMER} …4567`);
      expect(await page.textContent('li[data-inquiry="Q2"] .head')).toContain("Kia Sorento diesel 2021 <script>[NAME].__xss=5</script> [PHONE]"); // the customer's name words are masked too
      await page.click('li[data-inquiry="Q1"] .head');
      const q1 = await page.textContent('li[data-inquiry="Q1"] .detail');
      for (const s of ["AAA 검색 (X2 → X3)", "기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T › 4WD", "NA123456", "추천 1", "30,800,000원 (예측 낙찰가)"]) expect(q1, s).toContain(s);
      // a test with markup and a phone number
      const typed = `쏘렌토 디젤 2020년식 이상 예산 4000만원 <img src=x onerror="window.__xss=4"> 010-9999-1234`;
      await page.fill("#testText", typed);
      expect(await page.textContent("#testCount")).toBe(`${Array.from(typed).length} / 2000자`);
      await page.click("#testGo");
      await page.locator("#testOut .status.wait", { hasText: "VM 처리 대기" }).waitFor();
      expect(await page.locator("#testGo").isDisabled()).toBe(true);
      const req = gcs.json(gcs.names("requests/").find((n) => !n.endsWith(".done.json") && gcs.json(n)?.kind === "INQUIRY_TEST")!)!;
      expect(req).toMatchObject({ kind: "INQUIRY_TEST", text: typed, actor: OWNER });
      expect(req).not.toHaveProperty("date");
      expect(await vmBridge.runOnce()).toMatchObject({ requests: 1, ok: 1, uploaded: ["inquiries", "summary"] });
      await page.locator("#testOut [data-test-result]").waitFor({ timeout: 5000 });
      expect(await page.textContent("#testOut .status.ok")).toBe("검색했습니다 — 결과는 아래, 목록에는 다음 갱신 때 들어갑니다");
      const out = page.locator("#testOut [data-test-result]");
      expect(await out.locator(".box").textContent()).toBe(`쏘렌토 디젤 2020년식 이상 예산 4000만원 <img src=x onerror="window.__xss=4"> [PHONE]`);
      expect(await out.locator(".note").textContent()).toContain("시험 대역 T(문장 임베딩 아님)");
      const text = await out.textContent();
      for (const s of ["입력 값", "AAA 반환 값", "차종 sorento", AAA_LIVE_DATE, `trial-${AAA_LIVE_DATE}-v6 · 6.0.0`, "검색 2대 · 추천 1대 · 제외 1대 — 추천 1대"]) expect(text, s).toContain(s);
      const pick = out.locator("table.hits tbody tr.pick");
      expect(await pick.count()).toBe(1);
      const cells = await pick.locator("td").allTextContents();
      expect(cells[1]).toBe("기아 쏘렌토 › MQ4 · 디젤 A/T › 구동 미상 · 7인승 · 2.2");
      // the place line carries the 출품 상태 at the search (§3 D19): the auction is tomorrow
      expect(cells[2]).toBe(`기아 쏘렌토 MQ4 시그니처 · 2021년식 · 45,000 km · 디젤 · 2,151cc · 자동 · 7인승K Car · 1004회 · 2001 · ${AAA_LIVE_DATE} · 예정 D-1`);
      expect(cells.slice(5)).toEqual(["추천 1", "39,880,000원내부 31,900,000원 (예측 낙찰가)"]);
      // the typed text left the bucket once answered; the next refresh lists the test
      expect(gcs.names("requests/").filter((n) => !n.endsWith(".done.json"))).toEqual([]);
      await page.click("#refresh");
      await page.waitForFunction(() => document.querySelectorAll("li.inq[data-inquiry]").length === 3, null, { timeout: 5000 });
      expect(await page.locator("li.inq[data-inquiry]").first().textContent()).toContain("문의 시험");
      const main = await page.textContent("main");
      for (const s of [SEED_PHONE, SEED_PHONE.slice(1), "010-9999-1234", SEED_EMAIL]) expect(main, s).not.toContain(s);
      expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss ?? null)).toBeNull();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      // a refused test shows the VM's reason
      await page.fill("#testText", "쏘렌토");
      await page.fill("#testDate", "2026-10-07");
      await page.click("#testGo");
      await page.locator("#testOut .status.wait").waitFor();
      await vmBridge.runOnce();
      await page.locator("#testOut .status.fail", { hasText: "실패: 2026-10-07 의 AAA 데이터(norm/dashboard_2026-10-07.json)가 없습니다" }).waitFor({ timeout: 5000 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
      await aaaGcs.close();
    }
  });

  it("offers relabeling only on customer messages", async () => {
    const { outbound } = await seedCloud(db);
    await bridge.runOnce();
    const { page, problems } = await openPage();
    try {
      await page.click('nav button[data-tab="messages"]');
      await page.click(`li.msg[data-message="${outbound}"] .head`);
      const detail = page.locator(`li.msg[data-message="${outbound}"] .detail`);
      expect(await detail.locator("input[type=checkbox]").count()).toBe(0);
      expect(await detail.locator('[data-act="relabel"]').count()).toBe(0);
      expect(await detail.textContent()).toContain("분류는 고객이 보낸 메시지에만 있습니다.");
      // the state buttons stay
      await detail.locator('button[data-state="done"]').click();
      await detail.locator(".status.wait").waitFor();
      expect(await bridge.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      expect((await new MessageRepository(db).getMessage(outbound))!.state).toBe("done");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
