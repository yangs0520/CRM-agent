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
  MAX_DRAFT_CHARS,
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
import type { CloudCustomers } from "../src/cloud/customers.js";
import { InquiryExporter, MAX_INQUIRY_TEXT, type CloudInquiries, type CloudInquiryInput, type CloudSearch } from "../src/cloud/inquiries.js";
import { LABEL_DISPLAY, MESSAGE_LABELS } from "../src/messages/taxonomy.js";
import { CrmRepository, DEAL_DOCS, DEAL_EDIT_FIELDS, DEAL_ID_RE, DEAL_STAGES, DEAL_STATUSES, DealRepository, DOC_STATES, MessageRepository, PROPOSAL_KINDS, type Db } from "../src/storage/index.js";
import { AAA_LIVE_DATE, putAaaDay, seedCloud, seedTelegram, seedTelegramSenders, SEED_EMAIL, SEED_PHONE, SEED_TG } from "./helpers/cloud-seed.js";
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
const FIXTURE_NOW = new Date("2026-10-11T03:00:00.000Z");
function syntheticState(now = FIXTURE_NOW): CloudState {
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const cust = (id: string, name: string, last4: string, country: string, lang: string) => ({ customer_id: id, name, phone_last4: last4, tg_last4: null, country, lang, channel: "whatsapp" });
  const flags = { edited: false, deleted: false, sender: null };
  const messages = [
    { message_id: "msg-001", at: at(5), direction: "in", source: "live", channel: "whatsapp", customer: cust("cus-1", XSS_NAME, "0101", "KZ", "ru"), kind: "text", text_redacted: XSS_TEXT, labels: [{ label: "inquiry.price", source: "rules", confidence: 0.9 }], state: "open", ...flags },
    { message_id: "msg-002", at: at(15), direction: "in", source: "live", channel: "whatsapp", customer: cust("cus-2", "Test Buyer", "0202", "GE", "en"), kind: "text", text_redacted: "please send engine photos, my number is [전화번호]", labels: [{ label: "file.photo", source: "rules", confidence: 0.8 }], state: "doing", ...flags },
    { message_id: "msg-003", at: at(30), direction: "out", source: "live", channel: "whatsapp", customer: cust("cus-2", "Test Buyer", "0202", "GE", "en"), kind: "text", text_redacted: "Here are the photos.", labels: [], state: "done", ...flags },
    { message_id: "msg-004", at: at(60), direction: "in", source: "live", channel: "whatsapp", customer: cust("cus-3", "", "0303", "KG", "ru"), kind: "image", text_redacted: null, labels: [{ label: "fund.transfer", source: "learned", confidence: 0.7 }, { label: "doc.contract", source: "manual", confidence: 1 }], state: "open", ...flags },
    { message_id: "msg-005", at: at(90), direction: "echo", source: "history", channel: "whatsapp", customer: cust("cus-3", "", "0303", "KG", "ru"), kind: "text", text_redacted: "ok", labels: [{ label: "other.thanks", source: "rules", confidence: 0.6 }], state: "done", ...flags },
  ] satisfies CloudMessage[];
  const approvals = {
    schema_version: 1,
    generated_at: at(1),
    pending: [
      {
        dispatch_id: "dsp-0001",
        kind: "offer",
        created_at: at(10),
        subject: null,
        currency: "USD",
        recipients: 1,
        customer: { customer_id: "cus-1", name: XSS_NAME, phone_last4: "0101", tg_last4: null, lang: "ru", channel: "whatsapp" },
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
        kind: "offer",
        created_at: at(20),
        subject: "Tucson 2019",
        currency: "USD",
        recipients: 1,
        customer: { customer_id: "cus-2", name: "Test Buyer", phone_last4: "0202", tg_last4: null, lang: "en", channel: "whatsapp" },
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
    counts: { pending_approvals: 2, messages_today: 5, unprocessed: 2, by_category: { inquiry: 1, demand_file: 1, demand_document: 1, transfer_fund: 1, other: 1 }, inquiries_today: 1, tests: 1, deals_active: 3 },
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
        id: "inq-0001", at: at(40), source: "whatsapp", customer: { customer_id: "cus-1", name: XSS_NAME, phone_last4: "0101", channel: "whatsapp", tg_last4: null }, text_redacted: XSS_TEXT, input: input(),
        search: search({ mode: "차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준", x2_filters: "적용 가격  ~  · 연식 2018 ~ 2020 · 주행 —", x2_request: { mode: "model", filters: { year_min: 2018, year_max: 2020 }, note: XSS_TEXT } }),
      },
    ],
  } satisfies CloudInquiries;
  const card = (c: ReturnType<typeof cust>, lastIn: string | null, counts: Partial<CloudCustomers["customers"][number]["counts"]> = {}) => ({
    ...c, channel: "whatsapp", quote_currency: null, since: "2026-10-01T00:00:00.000Z", last_in_at: lastIn, consent: null,
    counts: { in: 1, out: 0, echo: 0, open: 1, inquiries: 0, dispatches: 0, ...counts }, last_at: lastIn,
  });
  const deal = (over: Partial<CloudCustomers["deals"][number]> & Pick<CloudCustomers["deals"][number], "deal_id" | "customer_id" | "title" | "stage">) => ({
    status: "open" as const, currency: "USD", offer_amount: null, pi_no: null, pi_amount: null, received_amount: 0, terms: null, next_action: null, proposal: {}, docs: {},
    assignee: "apps-script:owner@example.com", created_at: at(3000), created_by: "apps-script:owner@example.com", updated_at: at(120), stage_at: at(120), ...over,
  });
  const customers = {
    schema_version: 1,
    generated_at: at(1),
    days: 14,
    window_hours: 24,
    customers: [
      { ...card(cust("cus-1", XSS_NAME, "0101", "KZ", "ru"), at(5), { inquiries: 1, dispatches: 2 }), consent: "granted" as const },
      card(cust("cus-2", "Test Buyer", "0202", "GE", "en"), at(15), { out: 1, dispatches: 2, open: 0 }),
      { ...card(cust("cus-3", "", "0303", "KG", "ru"), at(60 * 30), { echo: 1 }), last_at: at(60) },
    ],
    deals: [
      deal({ deal_id: "D-0012", customer_id: "cus-1", title: "쏘렌토 MQ4 2.2 디젤 2021 · 52,000 km", stage: 5, offer_amount: 18400, pi_no: "PI-2026-0012", pi_amount: 18400, terms: "FOB 인천 · 계약금 30%", proposal: { stock: at(2000), price: at(2000) } }),
      deal({ deal_id: "D-0009", customer_id: "cus-3", title: `${XSS_TEXT} 투싼 NX4 2022`, stage: 5, offer_amount: 21000, pi_no: "PI-0009", pi_amount: 21000, next_action: "송금 알림 대기", updated_at: at(240) }),
      deal({ deal_id: "D-0007", customer_id: "cus-2", title: "아반떼 CN7 2021", stage: 1, status: "hold", currency: null, updated_at: at(400) }),
    ],
    events: [
      { id: "11", deal_id: "D-0012", customer_id: "cus-1", at: at(120), actor: "apps-script:owner@example.com", kind: "stage" as const, from_stage: 4, to_stage: 5, amount: null, paid_on: null, message_id: null, note: "PI 전송", data: {} },
      { id: "10", deal_id: "D-0012", customer_id: "cus-1", at: at(2000), actor: "crm:auto", kind: "stage" as const, from_stage: 2, to_stage: 3, amount: null, paid_on: null, message_id: null, note: "차량 제시 발송 승인 (자동)", data: { proposal: ["stock", "price"] } },
      { id: "9", deal_id: "D-0012", customer_id: "cus-1", at: at(3000), actor: "apps-script:owner@example.com", kind: "create" as const, from_stage: null, to_stage: 1, amount: null, paid_on: null, message_id: "msg-001", note: XSS_TEXT, data: { title: "쏘렌토" } },
    ],
    notes: [{ id: "1", customer_id: "cus-1", at: at(50), actor: "apps-script:owner@example.com", text: `${XSS_NAME} 부산항 반입 예정` }],
    dispatches: [
      { dispatch_id: "dsp-0001", customer_id: "cus-1", kind: "offer" as const, status: "pending_approval", created_at: at(10), decided_at: null, decided_by: null, body: approvals.pending[0]!.body, lots: 2 },
      { dispatch_id: "draft-aaaa1111", customer_id: "cus-1", kind: "draft" as const, status: "approved", created_at: at(200), decided_at: at(190), decided_by: "apps-script:owner@example.com", body: `PI attached ${XSS_TEXT}`, lots: 0 },
    ],
  } satisfies CloudCustomers;
  return { summary, messages: { schema_version: 1, generated_at: at(1), days: 14, messages }, approvals, inquiries, customers } satisfies CloudState;
}
/* ── the same state with a Telegram customer (kit 0.9.0: received, not sent): no number, the id's last four digits, an
   edited, a deleted and a staff message, an inquiry with source telegram and a Telegram dispatch nobody can approve ── */
const TG_NAME = `Rustam <b>Testov</b>`;
const TG_PILL = "Telegram · 발송은 다음 판(0.9.1)";
const TG_COMPOSER = "Telegram 발송은 0.9.1 부터 — Telegram Web 에서 답하세요";
function telegramState(now = FIXTURE_NOW): CloudState {
  const st = syntheticState(now);
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const tg = { customer_id: "cus-4", name: TG_NAME, phone_last4: null, tg_last4: "1234", country: null, lang: "ru", channel: "telegram" };
  const msg = (id: string, minAgo: number, direction: string, text: string, over: Partial<CloudMessage> = {}): CloudMessage => ({
    message_id: id, at: at(minAgo), direction, source: "live", channel: "telegram", customer: tg, kind: "text", text_redacted: text, labels: [], state: direction === "in" ? "open" : "done", edited: false, deleted: false, sender: null, ...over,
  });
  const messages = [
    msg("msg-104", 4, "echo", "We will check, [NAME].", { sender: "staff" }),
    msg("msg-103", 6, "in", "wrong chat, sorry", { deleted: true, labels: [{ label: "other.unknown", source: "rules", confidence: 0.5 }] }),
    msg("msg-101", 8, "in", "Camry 2020 price please?", { edited: true, labels: [{ label: "inquiry.price", source: "rules", confidence: 0.9 }] }),
  ];
  return {
    ...st,
    messages: { ...st.messages, messages: [...messages, ...st.messages.messages] },
    approvals: {
      ...st.approvals,
      // listed first (the screen sorts by time): shape() lets the last entry's items win
      pending: [{
        dispatch_id: "dsp-0003", kind: "draft", created_at: at(1), subject: "직접 작성", currency: null, recipients: 1, customer: { customer_id: "cus-4", name: TG_NAME, phone_last4: null, tg_last4: "1234", lang: "ru", channel: "telegram" },
        inquiry_text_redacted: null, body: "We have the Camry.", notes: ["담당자가 CRM 화면에서 쓴 메시지 — 차량 · 사진 없음"], items: [],
      }, ...st.approvals.pending],
    },
    inquiries: {
      ...st.inquiries,
      inquiries: [...st.inquiries.inquiries, { ...st.inquiries.inquiries[1]!, id: "inq-0002", at: at(8), source: "telegram", customer: { customer_id: "cus-4", name: TG_NAME, phone_last4: null, channel: "telegram", tg_last4: "1234" }, text_redacted: "Camry 2020 price, [NAME] [HANDLE]" }],
    },
    customers: {
      ...st.customers,
      customers: [{ ...tg, quote_currency: null, since: "2026-10-01T00:00:00.000Z", last_in_at: at(6), consent: null, counts: { in: 2, out: 0, echo: 1, open: 2, inquiries: 1, dispatches: 1 }, last_at: at(1) }, ...st.customers.customers],
      dispatches: [{ dispatch_id: "dsp-0003", customer_id: "cus-4", kind: "draft", status: "pending_approval", created_at: at(1), decided_at: null, decided_by: null, body: "We have the Camry.", lots: 0 }, ...st.customers.dispatches],
    },
  };
}
/* ── the same Telegram customer with messages.json's sender (TGAPI-5 · SCR-2): the company account's automatic message
   (away · greeting · scheduled), the bot's, and the customer's own account answering by itself (an inquiry-looking
   text: classified, never a draft, so no deal is suggested from it; the worker stores it done - kept open here, as
   after 다시 미처리, so the suggestion guard is what keeps the deal card away) ── */
function telegramSendersState(now = FIXTURE_NOW): CloudState {
  const st = telegramState(now);
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const tg = st.messages.messages.find((m) => m.message_id === "msg-104")!.customer;
  const msg = (id: string, minAgo: number, direction: string, sender: CloudMessage["sender"], text: string, over: Partial<CloudMessage> = {}): CloudMessage => ({
    message_id: id, at: at(minAgo), direction, source: "live", channel: "telegram", customer: tg, kind: "text", text_redacted: text, labels: [], state: direction === "in" ? "open" : "done", edited: false, deleted: false, sender, ...over,
  });
  const extra = [
    msg("msg-107", 2, "echo", "auto", "Hello! Thanks for writing to G9. We reply within a day."),
    msg("msg-106", 3, "echo", "bot", "Your request is noted."),
    msg("msg-105", 5, "in", "auto", "Thanks for contacting Test Motors! Toyota Camry 2020 in stock.", { labels: [{ label: "inquiry.stock", source: "rules", confidence: 0.9 }] }),
  ];
  return { ...st, messages: { ...st.messages, messages: [...extra, ...st.messages.messages] } };
}
/* ── the customer's own account answering by itself as the newest message of the chat, stored done as the worker
   stores it (it needs nothing from staff): the contact list's last line must say so, not read as the customer's words ── */
function telegramAutoReplyLastState(now = FIXTURE_NOW): CloudState {
  const st = telegramSendersState(now);
  const auto = st.messages.messages.find((m) => m.message_id === "msg-105")!;
  const newest: CloudMessage = {
    ...auto, message_id: "msg-108", at: new Date(now.getTime() - 60_000).toISOString(), text_redacted: "I am away until Monday.\nUrgent? Write to the office.",
    labels: [{ label: "other.unknown", source: "rules", confidence: 0.5 }], state: "done",
  };
  return { ...st, messages: { ...st.messages, messages: [newest, ...st.messages.messages] } };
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
  gcs.put("state/customers.json", st.customers);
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
    expect(CODE).toContain("var GS_VERSION = 'crm-0.9.0';");
    const ctx = loadCode(new MockGcs());
    expect(plain(ctx.MESSAGE_LABELS)).toEqual([...MESSAGE_LABELS]);
    expect(plain(ctx.REQUEST_KINDS)).toEqual(["DISPATCH_APPROVE", "DISPATCH_REJECT", "MESSAGE_RELABEL", "MESSAGE_STATE", "INQUIRY_TEST", "DEAL_CREATE", "DEAL_STAGE", "DEAL_EDIT", "CUSTOMER_NOTE", "MESSAGE_DRAFT"]);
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
    for (const s of ["crm-0.9.0", EXEC_URL, BUCKET, "연결됨", "state/summary.json", "state/messages.json", "state/approvals.json", "state/inquiries.json", "state/customers.json", "0.5.0", "처리 대기 요청: <b>1</b>건", "내부 매입 검토용 — 외부 공유 금지"]) expect(diag.content, s).toContain(s);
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
    expect(first.customers).toEqual(st.customers);
    expect(first.account).toBe(OWNER);
    expect(first.gs_version).toBe("crm-0.9.0");
    expect(first.bucket).toBe(BUCKET);
    expect(first.unchanged).toEqual([]);
    const files = first.files as Record<string, { generation: string; updated: string; size: number }>;
    expect(Object.keys(files).sort()).toEqual(["approvals", "customers", "inquiries", "messages", "summary"]);
    // the screen sends back the generations it holds: nothing is downloaded again
    const have = { summary: files.summary!.generation, messages: files.messages!.generation, approvals: files.approvals!.generation, inquiries: files.inquiries!.generation, customers: files.customers!.generation };
    const before = gcs.log.length;
    const second = plain(gs.getState(have));
    expect(second.unchanged).toEqual(["summary", "messages", "approvals", "inquiries", "customers"]);
    expect([second.summary, second.messages, second.approvals, second.inquiries, second.customers]).toEqual([null, null, null, null, null]);
    expect(gcs.log.slice(before).filter((l) => l.path.includes("alt=media"))).toHaveLength(0);
    // one file changes on the VM: only that one comes back
    gcs.put("state/approvals.json", { ...st.approvals, pending: [] });
    const third = plain(gs.getState(have));
    expect(third.unchanged).toEqual(["summary", "messages", "inquiries", "customers"]);
    expect((third.approvals as { pending: unknown[] }).pending).toEqual([]);
    // a new inquiries.json (a test answered on the VM) comes back alone
    gcs.put("state/inquiries.json", { ...st.inquiries, inquiries: st.inquiries.inquiries.slice(1) });
    const fourth = plain(gs.getState({ ...have, approvals: (third.files as Record<string, { generation: string }>).approvals!.generation }));
    expect(fourth.unchanged).toEqual(["summary", "messages", "approvals", "customers"]);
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
    const have = { summary: files.summary!.generation, messages: files.messages!.generation, approvals: files.approvals!.generation, inquiries: files.inquiries!.generation, customers: files.customers!.generation };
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
    expect(second.unchanged).toEqual(["summary", "messages", "inquiries", "customers", "approvals"]);
    expect(second.approvals).toBeNull();
    expect(second.errors).toEqual({});
    expect((second.files as Record<string, unknown>).approvals).not.toBeNull();
    // a failed read (5xx) also keeps it, with an error to show
    gcs.handle = (method, url, headers, body) => (url.includes("alt=media") ? { status: 503, body: "busy" } : handle(method, url, headers, body));
    const third = plain(gs.getState(have));
    expect(third.unchanged).toEqual(["summary", "messages", "inquiries", "customers", "approvals"]);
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
    expect(req).toMatchObject({ schema_version: 1, id, kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", actor: OWNER, gs_version: "crm-0.9.0" });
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
      gs.submitRequest({ kind: "DEAL_CREATE", customer_id: "cus-1", title: "쏘렌토 2021", stage: 1, currency: "USD", offer_amount: 18400, message_id: "msg-001", note: "문의" }),
      gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 7, amount: 5520.5, paid_on: "2026-10-11", message_id: "msg-001" }),
      gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 3, proposal: "price" }),
      gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0009", stage: 14, doc: { kind: "export_declaration", state: "sent" } }),
      gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0009", stage: 2, note: "잘못 누름" }),
      gs.submitRequest({ kind: "DEAL_EDIT", deal_id: "D-0012", fields: { title: "쏘렌토", status: "hold", currency: null, offer_amount: null, pi_no: "PI-1", pi_amount: 1, terms: null, next_action: "x".repeat(120) } }),
      gs.submitRequest({ kind: "CUSTOMER_NOTE", customer_id: "cus-1", note: "가".repeat(MAX_NOTE_CHARS) }),
      gs.submitRequest({ kind: "MESSAGE_DRAFT", customer_id: "cus-1", text: "가".repeat(MAX_DRAFT_CHARS) }),
    ];
    expect(gs.MAX_INQUIRY_CHARS).toBe(MAX_INQUIRY_TEXT);
    expect(gs.MAX_DRAFT_CHARS).toBe(MAX_DRAFT_CHARS);
    expect(INDEX).toContain(`var DRAFT_MAX = ${MAX_DRAFT_CHARS};`);
    for (const [name, value] of [["DEAL_STATUSES", DEAL_STATUSES], ["DEAL_DOCS", DEAL_DOCS], ["DOC_STATES", DOC_STATES], ["PROPOSAL_KINDS", PROPOSAL_KINDS], ["DEAL_EDIT_FIELDS", DEAL_EDIT_FIELDS]] as const) {
      expect(plain(gs[name]), name).toEqual([...value]);
    }
    expect(gs.DEAL_STAGE_COUNT).toBe(DEAL_STAGES.length);
    expect(String(gs.DEAL_ID_RE)).toBe(String(DEAL_ID_RE).replace(/u$/, ""));
    // the screen's stage names are the CRM's
    for (const st of DEAL_STAGES) expect(INDEX, st.ko).toContain(`[${st.no}, '${st.ko}', '${st.en}', '${st.group}']`);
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
      [{ kind: "DEAL_CREATE", title: "x" }, /고객 번호/],
      [{ kind: "DEAL_CREATE", customer_id: "c", title: " " }, /차량\(거래 이름\)을 입력하세요/],
      [{ kind: "DEAL_CREATE", customer_id: "c", title: "x", stage: 0 }, /단계는 1 ~ 14/],
      [{ kind: "DEAL_CREATE", customer_id: "c", title: "x", currency: "won" }, /세 글자/],
      [{ kind: "DEAL_STAGE", deal_id: "D-12", stage: 2 }, /거래 번호/],
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: "3" }, /단계는 1 ~ 14/],
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 7, amount: -5 }, /입금액/],
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 7, amount: 5, paid_on: "11/10/2026" }, /입금일/],
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 14, doc: { kind: "bl", state: "sent" } }, /서류는/],
      [{ kind: "DEAL_EDIT", deal_id: "D-0012", fields: { stage: 3 } }, /바꿀 수 없는 항목입니다: stage/],
      [{ kind: "DEAL_EDIT", deal_id: "D-0012", fields: {} }, /바꿀 항목이 없습니다/],
      [{ kind: "CUSTOMER_NOTE", customer_id: "c", note: "  " }, /메모를 입력하세요/],
      [{ kind: "MESSAGE_DRAFT", customer_id: "c", text: "가".repeat(1001) }, /1000자까지/],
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
    expect(req).toMatchObject({ kind: "INQUIRY_TEST", text: "쏘렌토 2021\n디젤", date: "2026-10-06", actor: OWNER, gs_version: "crm-0.9.0" });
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
    await page.clock.setFixedTime(FIXTURE_NOW); // the 24-hour windows count from the fixture's time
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
      for (const s of ["발송 승인 대기", "오늘 메시지", "미처리", "오늘 문의", "문의 시험 (최근 20건)", "문의·검색", "AAA 검색: 시험 대역 — gs://g9-aaa-data-test/norm/ · 최근 2026-10-06", "crm-0.9.0", "0.5.0", BUCKET, OWNER, "만든 시각 2026-10-11 11:59"]) expect(sum, s).toContain(s);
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
      expect(req).toMatchObject({ schema_version: 1, kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", note: "가격 확인함", actor: OWNER, gs_version: "crm-0.9.0" });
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
      expect(await page.locator("nav button").first().getAttribute("data-tab")).toBe("chat");
      await page.click('nav button[data-tab="inquiries"]');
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

  /** The last request the screen wrote (not an answer). */
  const lastReq = () => {
    const names = gcs.names("requests/").filter((n) => !n.endsWith(".done.json"));
    return names.map((n) => gcs.json(n)!).sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1)!;
  };
  const answer = (req: Record<string, unknown>, ok = true, error?: string) =>
    gcs.put(`requests/${String(req.id)}.done.json`, { schema_version: 1, id: req.id, ok, ...(error ? { error } : {}), at: new Date().toISOString() });

  it("대화: customers, the thread with labels and windows, the suggested stage and its request; markup as text", async () => {
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      expect(await page.locator("#tab-chat").isVisible()).toBe(true);
      expect(await page.locator("#nOpen").textContent()).toBe("2"); // open customer messages
      // customers.json order (newest activity first), names as text, last four digits only
      expect(await page.locator("button.contact[data-customer]").evaluateAll((els) => els.map((e) => e.getAttribute("data-customer")))).toEqual(["cus-1", "cus-2", "cus-3"]);
      expect(await page.textContent('button.contact[data-customer="cus-1"]')).toContain(`${XSS_NAME} …0101`);
      expect(await page.textContent('button.contact[data-customer="cus-1"]')).toContain("KZ · 거래 5/14 견적 전송 · 창 23시간");
      // filters: 미처리 (cus-1, cus-3) · 창 열림 (cus-1, cus-2) · 거래 중 (all three)
      for (const [f, ids] of [["open", ["cus-1", "cus-3"]], ["window", ["cus-1", "cus-2"]], ["deal", ["cus-1", "cus-2", "cus-3"]], ["all", ["cus-1", "cus-2", "cus-3"]]] as const) {
        await page.click(`button.chip[data-filter="${f}"]`);
        expect(await page.locator("button.contact[data-customer]").evaluateAll((els) => els.map((e) => e.getAttribute("data-customer"))), f).toEqual(ids);
      }
      await page.fill("#chatSearch", "0202");
      expect(await page.locator("button.contact[data-customer]").count()).toBe(1);
      await page.fill("#chatSearch", "");
      // the first customer's thread: the message, its labels and state, the pending offer and the approved draft, the deal strip
      const thread = page.locator("section.thread");
      expect(await thread.locator("[data-deal-strip]").textContent()).toContain("D-00125/14 견적 전송");
      expect(await thread.locator('.msgrow.in[data-message="msg-001"] .bubble').textContent()).toBe(XSS_TEXT);
      expect(await thread.locator('.msgrow.in[data-message="msg-001"] .bmeta').textContent()).toContain("문의 · 가격미처리");
      expect(await thread.locator('.msgrow.pending[data-dispatch-bubble="dsp-0001"]').textContent()).toContain("차량 제시 2대 · 승인 대기");
      expect(await thread.locator('.msgrow.approved[data-dispatch-bubble="draft-aaaa1111"] .bubble').textContent()).toBe(`PI attached ${XSS_TEXT}`);
      expect(await thread.locator(".winline").textContent()).toContain("24시간 창 열림 · 23시간 남음");
      // the info panel: the deal, the note as text
      const info = page.locator("aside.info");
      expect(await info.locator('.deal-card[data-deal="D-0012"]').textContent()).toContain("다음 할 일 고객 송금 알림 받기");
      expect(await info.textContent()).toContain(`${XSS_NAME} 부산항 반입 예정`);
      // 이름 없음 …0303: 송금 on a deal at 5 → the suggestion 6 송금, confirmed in the stage dialog with the message as evidence
      await page.click('button.contact[data-customer="cus-3"]');
      expect(await thread.locator(".winline").textContent()).toContain("24시간 창 닫힘");
      expect(await page.locator("#draftText").isDisabled()).toBe(true);
      expect(await page.locator("#draftSend").isDisabled()).toBe(true);
      const assist = thread.locator('.assist[data-suggest="msg-004"]');
      expect(await assist.textContent()).toContain("송금 알림 · 증빙 — D-0009 · 5 견적 전송 → 6 송금");
      await assist.locator('[data-act="suggest-stage"]').click();
      expect(await page.locator("#stTo").inputValue()).toBe("6");
      await page.fill("#stNote", "증빙 확인");
      await page.click('[data-act="stage-save"]');
      await page.locator("#pendingReq", { hasText: "VM 처리 대기 1건" }).waitFor();
      expect(lastReq()).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0009", stage: 6, message_id: "msg-004", note: "증빙 확인", actor: OWNER });
      const r = await page.evaluate(() => ({ xss: (window as unknown as Record<string, unknown>).__xss ?? null, tags: document.querySelectorAll("main img, main script, main b").length }));
      expect(r).toEqual({ xss: null, tags: 0 });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("대화: [승인 요청] writes MESSAGE_DRAFT and clears the box once the VM answers; message state and 메모 from the thread", async () => {
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.fill("#draftText", "  PI attached — please transfer the 30% deposit.  ");
      expect(await page.textContent("#draftCount")).toBe("50 / 1000자");
      await page.click("#draftSend");
      await page.locator(".composer .status.wait", { hasText: "VM 처리 대기" }).waitFor();
      const draft = lastReq();
      expect(draft).toMatchObject({ kind: "MESSAGE_DRAFT", customer_id: "cus-1", text: "PI attached — please transfer the 30% deposit.", actor: OWNER });
      answer(draft);
      await page.locator(".composer .status.ok", { hasText: "승인 요청을 올렸습니다" }).waitFor({ timeout: 5000 });
      expect(await page.inputValue("#draftText")).toBe("");
      // 처리 완료 on the customer's message
      await page.click('.msgrow.in[data-message="msg-001"] [data-act="done"]');
      await page.locator('.msgrow.in[data-message="msg-001"] .status.wait').waitFor();
      expect(lastReq()).toMatchObject({ kind: "MESSAGE_STATE", message_id: "msg-001", state: "done" });
      // 분류 고치기 in a dialog
      await page.click('.msgrow.in[data-message="msg-001"] [data-act="relabel"]');
      await page.locator('#dlg input[type=checkbox][value="inquiry.stock"]').check();
      await page.click('[data-act="relabel-save"]');
      await page.locator('.msgrow.in[data-message="msg-001"] .status.wait').nth(1).waitFor();
      expect([...(lastReq().labels as string[])].sort()).toEqual(["inquiry.price", "inquiry.stock"]);
      // 메모: empty is refused on the page, then CUSTOMER_NOTE
      await page.click('aside.info [data-act="note"]');
      await page.locator("aside.info .status.fail", { hasText: "메모를 입력하세요" }).waitFor();
      await page.fill("#noteText", "  선적 서류 원본은 DHL  ");
      await page.click('aside.info [data-act="note"]');
      await page.locator("aside.info .status.wait").waitFor();
      expect(lastReq()).toMatchObject({ kind: "CUSTOMER_NOTE", customer_id: "cus-1", note: "선적 서류 원본은 DHL" });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("거래 진행: groups, filters, the board, the deal dialog and its stage · payment · edit · new-deal requests", async () => {
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="deals"]');
      const tiles = () => page.locator("button.deal-tile[data-deal]").evaluateAll((els) => els.map((e) => e.getAttribute("data-deal")));
      expect(await tiles()).toEqual(["D-0012", "D-0007", "D-0009"]); // by customer name: <img…>Ivan, Test Buyer, 이름 없음
      expect(await page.locator('.groups button[data-group="sales"] strong').textContent()).toBe("1건");
      expect(await page.locator('.groups button[data-group="contract"] strong').textContent()).toBe("2건");
      await page.click('.groups button[data-group="contract"]');
      expect(await tiles()).toEqual(["D-0012", "D-0009"]);
      await page.click('.groups button[data-group="contract"]');
      await page.click('.seg button[data-status="hold"]');
      expect(await tiles()).toEqual(["D-0007"]);
      await page.click('.seg button[data-status="active"]');
      await page.click('.seg button[data-mode="board"]');
      expect(await page.locator('.board .col[data-col="contract"] button.deal-tile').count()).toBe(2);
      expect(await page.textContent('button.deal-tile[data-deal="D-0009"]')).toContain(`${XSS_TEXT} 투싼 NX4 2022`);
      // the deal dialog: money, the 14 steps, the events
      await page.click('button.deal-tile[data-deal="D-0012"]');
      const dlg = page.locator("#dlg");
      expect(await dlg.locator(".money").textContent()).toBe("제시가USD 18,400PI PI-2026-0012USD 18,400받은 금액USD 0남은 금액USD 18,400");
      expect(await dlg.locator("ol.steps li").count()).toBe(14);
      expect(await dlg.locator('ol.steps li.now').getAttribute("data-step")).toBe("5");
      expect(await dlg.textContent()).toContain("D-0012 → 3 제시 · 제시 재고 · 가격");
      // 다음 단계 → 6 송금
      await dlg.locator('[data-act="deal-next"]').click();
      expect(await page.locator("#stTo").inputValue()).toBe("6");
      // going back needs a reason: refused on the page, nothing written
      const before = gcs.names("requests/").length;
      await page.selectOption("#stTo", "3");
      await page.click('[data-act="stage-save"]');
      await page.locator("#dlgErr", { hasText: "되돌리는 이유를 메모에 적으세요" }).waitFor();
      expect(gcs.names("requests/")).toHaveLength(before);
      // 7 입금 확인 with the amount and day
      await page.selectOption("#stTo", "7");
      await page.fill("#stAmount", "5,520");
      await page.fill("#stPaid", "2026-10-10");
      await page.click('[data-act="stage-save"]');
      await page.locator('button.deal-tile[data-deal="D-0012"] .status.wait').waitFor();
      expect(lastReq()).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 7, amount: 5520, paid_on: "2026-10-10" });
      answer(lastReq(), false, "7단계(입금 확인)에서 거래가 이미 바뀌었습니다");
      await page.locator('button.deal-tile[data-deal="D-0012"] .status.fail', { hasText: "실패: 7단계(입금 확인)에서 거래가 이미 바뀌었습니다" }).waitFor({ timeout: 5000 });
      // 수정: only the changed fields
      await page.click('button.deal-tile[data-deal="D-0009"]');
      await dlg.locator('[data-act="deal-edit"]').click();
      await page.selectOption("#edStatus", "hold");
      await page.fill("#edPiAmount", "");
      await page.click('[data-act="edit-save"]');
      await page.locator('button.deal-tile[data-deal="D-0009"] .status.wait').waitFor();
      expect(lastReq()).toMatchObject({ kind: "DEAL_EDIT", deal_id: "D-0009", fields: { status: "hold", pi_amount: null } });
      expect(Object.keys(lastReq().fields as object).sort()).toEqual(["pi_amount", "status"]);
      // 새 거래
      await page.click('#tab-deals [data-act="new-deal"]');
      await page.selectOption("#dcCust", "cus-2");
      await page.click('[data-act="create-save"]');
      await page.locator("#dlgErr", { hasText: "차량(거래 이름)을 입력하세요" }).waitFor();
      await page.fill("#dcTitle", "포터2 2020 · 2대");
      await page.fill("#dcOffer", "24000");
      await page.click('[data-act="create-save"]');
      await page.locator("#pendingReq", { hasText: "VM 처리 대기" }).waitFor();
      expect(lastReq()).toMatchObject({ kind: "DEAL_CREATE", customer_id: "cus-2", title: "포터2 2020 · 2대", stage: 1, currency: "USD", offer_amount: 24000 });
      expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss ?? null)).toBeNull();
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("고객 로그: the timeline by kind, newest first, markup as text; 390 px without sideways scroll", async () => {
    const { page, problems } = await open();
    try {
      await page.click('nav button[data-tab="logs"]');
      expect(await page.textContent("#tab-logs .stats")).toBe("3고객2미처리 메시지224시간 창 열림2발송 승인 대기3진행 중 거래");
      await page.click('#logList button.contact[data-customer="cus-1"]');
      const detail = page.locator(".log-detail");
      expect(await detail.getAttribute("data-customer")).toBe("cus-1");
      expect(await detail.locator("button[data-log-filter]").allTextContents()).toEqual(["전체 기록 8", "메시지 1", "문의·검색 1", "제시·승인 2", "거래 단계 3", "메모 1"]);
      await page.click('button[data-log-filter="note"]');
      expect(await detail.locator("li.tl-item").count()).toBe(1);
      expect(await detail.locator("li.tl-item .tl-text").textContent()).toBe(`${XSS_NAME} 부산항 반입 예정\nowner@example.com`);
      await page.click('button[data-log-filter="ev"]');
      expect(await detail.locator("li.tl-item .tl-top span").allTextContents()).toEqual(["거래 단계", "거래 단계", "새 거래"]);
      expect(await detail.locator("li.tl-item .tl-text").first().textContent()).toBe("D-0012 → 5 견적 전송\nPI 전송\nowner@example.com");
      await page.click('[data-act="open-chat"]');
      expect(await page.locator("#tab-chat").isVisible()).toBe(true);
      expect(await page.locator("section.thread").getAttribute("aria-label")).toBe(`${XSS_NAME} 대화`);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await page.evaluate(() => ({ xss: (window as unknown as Record<string, unknown>).__xss ?? null, tags: document.querySelectorAll("main img, main script, main b").length }))).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("Telegram (kit 0.9.0): channel chips, the TG tail, no WhatsApp wording on its thread, the disabled composer, edited / deleted marks, the inquiry source; markup as text", async () => {
    seed(gcs, telegramState());
    const { page, problems } = await open(1440);
    const ids = () => page.locator("button.contact[data-customer]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-customer")));
    try {
      // 발송 승인: both send flags named; the Telegram card has its chip, its pill and says it cannot be approved
      expect(await page.textContent("#tab-approvals .page-head")).toContain("VM 설정(WA_SEND_ENABLED · TG_SEND_ENABLED)");
      const tgCard = page.locator('article[data-dispatch="dsp-0003"]');
      expect(await tgCard.locator("h3").textContent()).toBe(`${TG_NAME} TG …1234`);
      expect(await tgCard.locator(".pill").first().textContent()).toBe("직접 작성");
      expect(await tgCard.locator(".chan").textContent()).toBe("Telegram");
      expect(await tgCard.locator('[data-pill="telegram"]').textContent()).toBe(TG_PILL);
      expect(await tgCard.locator('[data-note="telegram"]').textContent()).toBe("Telegram 발송은 아직 없습니다 — 승인할 수 없으니 반려하세요 (발송은 키트 0.9.1 부터)");
      expect(await tgCard.textContent()).not.toContain("24시간");
      expect(await page.locator('article[data-dispatch="dsp-0001"] .chan').textContent()).toBe("WhatsApp");
      expect(await page.locator('article[data-dispatch="dsp-0001"] [data-note="telegram"]').count()).toBe(0);

      // 대화: the contact row - name and the id's last four digits, the chip, the newest line (a staff reply)
      await page.click('nav button[data-tab="chat"]');
      const row = page.locator('button.contact[data-customer="cus-4"]');
      expect(await row.locator("strong").textContent()).toBe(`${TG_NAME} TG …1234`);
      expect(await row.locator(".chan").textContent()).toBe("Telegram");
      expect(await row.locator(".last").textContent()).toBe("Telegram (직원): We will check, [NAME].");
      expect(await row.locator(".meta").textContent()).not.toContain("창");
      expect(await page.locator('button.contact[data-customer="cus-1"] .chan').textContent()).toBe("WhatsApp");
      // 창 열림 leaves the Telegram customer out; the search finds it by the id's last four digits
      await page.click('button.chip[data-filter="window"]');
      expect(await ids()).toEqual(["cus-1", "cus-2"]);
      await page.click('button.chip[data-filter="all"]');
      await page.fill("#chatSearch", "1234");
      expect(await ids()).toEqual(["cus-4"]);
      await page.fill("#chatSearch", "");

      // the thread: chip and tail in the header, the Telegram pill, the composer off with the Telegram reason
      await page.click('button.contact[data-customer="cus-4"]');
      const thread = page.locator("section.thread");
      expect(await thread.getAttribute("aria-label")).toBe(`${TG_NAME} 대화`);
      expect(await thread.locator(".thread-head .chan").textContent()).toBe("Telegram");
      expect(await thread.locator(".thread-head .who .muted").textContent()).toBe("러시아어 · TG …1234");
      expect(await thread.locator('.thread-head [data-pill="telegram"]').textContent()).toBe(TG_PILL);
      expect(await page.locator("#draftText").isDisabled()).toBe(true);
      expect(await page.locator("#draftSend").isDisabled()).toBe(true);
      expect(await page.locator("#draftText").getAttribute("placeholder")).toBe(TG_COMPOSER);
      expect(await thread.locator(".winline").textContent()).toBe(TG_COMPOSER);
      // the staff reply's label, the marks
      expect(await thread.locator('.msgrow[data-message="msg-104"] .bmeta').textContent()).toContain("Telegram (직원)");
      expect(await thread.locator('.msgrow[data-message="msg-101"] .mark').allTextContents()).toEqual(["수정됨"]);
      expect(await thread.locator('.msgrow[data-message="msg-103"] .mark').allTextContents()).toEqual(["삭제됨"]);
      expect(await thread.locator('.msgrow[data-message="msg-103"]').getAttribute("class")).toContain("deleted");
      expect(await thread.locator('.msgrow[data-message="msg-103"] .bubble').textContent()).toBe("wrong chat, sorry"); // kept, marked
      // the info pane: a Telegram row instead of the number, no window
      const info = page.locator("aside.info");
      const kv = await info.locator("dl.kv").textContent();
      expect(kv).toContain("TelegramTG …1234 · Business 연결");
      expect(kv).toContain("발송0.9.1 부터 — Telegram Web 에서 답하기");
      for (const part of [await thread.textContent(), await info.textContent()]) {
        for (const x of ["WhatsApp", "휴대폰", "템플릿", "24시간"]) expect(part, x).not.toContain(x);
      }
      // a WhatsApp customer's thread is as before
      await page.click('button.contact[data-customer="cus-1"]');
      expect(await thread.locator(".winline").textContent()).toContain("24시간 창 열림 · 23시간 남음");
      expect(await thread.locator(".thread-head .chan").textContent()).toBe("WhatsApp");
      expect(await page.locator("#draftText").isDisabled()).toBe(false);

      // 메시지 로그: the chip, the staff reply per channel, the marks
      await page.click('nav button[data-tab="messages"]');
      const line = (id: string) => page.locator(`li.msg[data-message="${id}"] .line1`);
      expect(await line("msg-101").locator(".chan").textContent()).toBe("Telegram");
      expect(await line("msg-101").locator(".mark").allTextContents()).toEqual(["수정됨"]);
      expect(await line("msg-103").locator(".mark").allTextContents()).toEqual(["삭제됨"]);
      expect(await line("msg-104").locator(".dir").textContent()).toBe("Telegram (직원)");
      expect(await line("msg-104").locator(".who").textContent()).toBe(`${TG_NAME} TG …1234`);
      expect(await line("msg-005").locator(".dir").textContent()).toBe("휴대폰 앱 · 이력");
      expect(await line("msg-001").locator(".chan").textContent()).toBe("WhatsApp");
      expect(await line("msg-001").locator(".mark").count()).toBe(0);

      // 고객 로그: the staff reply per channel, the marks
      await page.click('nav button[data-tab="logs"]');
      await page.click('#logList button.contact[data-customer="cus-4"]');
      const detail = page.locator(".log-detail");
      expect(await detail.locator("h3").first().textContent()).toBe(`${TG_NAME} TG …1234`);
      expect(await detail.locator('li.tl-item[data-log="msg"] .tl-top > span').allTextContents()).toEqual(["담당자 답장 (Telegram)", "고객 메시지", "고객 메시지"]);
      expect(await detail.locator('li.tl-item[data-log="msg"] .mark').allTextContents()).toEqual(["삭제됨", "수정됨"]);

      // 문의·검색: the source label and the customer with its tail
      await page.click('nav button[data-tab="inquiries"]');
      const head = page.locator('li[data-inquiry="inq-0002"] .head');
      expect(await head.locator(".dir").textContent()).toBe("Telegram");
      expect(await head.locator(".who").textContent()).toBe(`${TG_NAME} TG …1234`);

      // no raw channel value anywhere; markup stays text
      expect(await page.textContent("main")).not.toMatch(/\b(?:telegram|whatsapp)\b/);
      expect(await page.evaluate(() => ({ xss: (window as unknown as Record<string, unknown>).__xss ?? null, tags: document.querySelectorAll("main img, main script, main b").length }))).toEqual({ xss: null, tags: 0 });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("Telegram on a 390 px phone: the thread opens from the list with its chip and the disabled composer, without sideways scroll", async () => {
    seed(gcs, telegramState());
    const { page, problems } = await open(390);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      expect(await page.locator("section.thread .thread-head .chan").textContent()).toBe("Telegram");
      expect(await page.locator("#draftSend").isDisabled()).toBe(true);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("Telegram senders (TGAPI-5 · SCR-2): the account's automatic message and the bot's are not staff replies; a customer's automatic reply is marked and suggests no deal", async () => {
    seed(gcs, telegramSendersState());
    const { page, problems } = await open(1440);
    const AUTO_TITLE = "고객 계정이 자동으로 보낸 메시지(부재 · 인사 · 예약) — 문의로 만들지 않습니다";
    try {
      // 대화: the newest line names the automatic message, not staff
      await page.click('nav button[data-tab="chat"]');
      expect(await page.locator('button.contact[data-customer="cus-4"] .last').textContent()).toBe("Telegram (자동 · 예약): Hello! Thanks for writing to G9. We reply within a day.");
      await page.click('button.contact[data-customer="cus-4"]');
      const thread = page.locator("section.thread");
      const bmeta = (id: string) => thread.locator(`.msgrow[data-message="${id}"] .bmeta`).textContent();
      expect(await bmeta("msg-107")).toContain("Telegram (자동 · 예약)");
      expect(await bmeta("msg-106")).toContain("Telegram (봇)");
      expect(await bmeta("msg-104")).toContain("Telegram (직원)");
      for (const id of ["msg-107", "msg-106"]) expect(await bmeta(id), id).not.toContain("직원");
      // the customer's account answered by itself: a mark (with what it means), and no deal suggested from it
      const auto = thread.locator('.msgrow[data-message="msg-105"] .mark');
      expect(await auto.allTextContents()).toEqual(["자동 응답"]);
      expect(await auto.getAttribute("title")).toBe(AUTO_TITLE);
      expect(await thread.locator('.msgrow[data-message="msg-101"] .mark').allTextContents()).toEqual(["수정됨"]);
      expect(await page.locator('[data-suggest="msg-105"]').count()).toBe(0);
      expect(await page.locator('[data-suggest="msg-101"]').count()).toBe(1); // the customer's own inquiry still is
      // 메시지 로그: the sender in the direction column, the mark on the customer's automatic reply
      await page.click('nav button[data-tab="messages"]');
      const line = (id: string) => page.locator(`li.msg[data-message="${id}"] .line1`);
      expect(await line("msg-107").locator(".dir").textContent()).toBe("Telegram (자동 · 예약)");
      expect(await line("msg-106").locator(".dir").textContent()).toBe("Telegram (봇)");
      expect(await line("msg-104").locator(".dir").textContent()).toBe("Telegram (직원)");
      expect(await line("msg-105").locator(".dir").textContent()).toBe("수신");
      expect(await line("msg-105").locator(".mark").allTextContents()).toEqual(["자동 응답"]);
      expect(await line("msg-001").locator(".mark").count()).toBe(0);
      // 고객 로그: titles per sender, newest first; the marks
      await page.click('nav button[data-tab="logs"]');
      await page.click('#logList button.contact[data-customer="cus-4"]');
      const detail = page.locator(".log-detail");
      expect(await detail.locator('li.tl-item[data-log="msg"] .tl-top > span').allTextContents()).toEqual(["자동 · 예약 메시지 (Telegram)", "봇 메시지 (Telegram)", "담당자 답장 (Telegram)", "고객 메시지", "고객 메시지", "고객 메시지"]);
      expect(await detail.locator('li.tl-item[data-log="msg"] .mark').allTextContents()).toEqual(["자동 응답", "삭제됨", "수정됨"]);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("Telegram: a customer's automatic reply as the newest message - the contact list's last line says '자동 응답: ', a customer's own message has no prefix", async () => {
    seed(gcs, telegramAutoReplyLastState());
    const { page, problems } = await open(1440);
    const last = (id: string) => page.locator(`button.contact[data-customer="${id}"] .last`).textContent();
    try {
      await page.click('nav button[data-tab="chat"]');
      // its first line, after the mark's word (lastLine)
      expect(await last("cus-4")).toBe("자동 응답: I am away until Monday.");
      // the customers' own newest messages keep no prefix: a text, an attachment without text
      expect(await last("cus-2")).toBe("please send engine photos, my number is [전화번호]");
      expect(await last("cus-3")).toBe("(사진)");
      // stored done, it adds nothing to 미처리 (the badge counts msg-105 - kept open -, msg-103 and msg-101); its bubble has the mark
      expect(await page.locator('button.contact[data-customer="cus-4"] .badge').textContent()).toBe("3");
      await page.click('button.contact[data-customer="cus-4"]');
      expect(await page.locator('section.thread .msgrow[data-message="msg-108"] .mark').allTextContents()).toEqual(["자동 응답"]);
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
    await seedTelegram(db); // a Telegram customer in the same export (kit 0.9.0)
    await new CrmRepository(db).recordDispatch({ dispatch_id: "D0", inquiry_id: "Q1", channel: "whatsapp", created_at: "2026-10-11T00:10:00Z", subject: "s", body: "b", recipient_ids: ["C1"], lot_keys: [], currency: "KRW" });
    await new CrmRepository(db).decideDispatch("D0", "rejected", { by: "kim", at: "2026-10-11T00:20:00Z", note: null });
    const deals = new DealRepository(db);
    await deals.create({ customer_id: "C1", title: "쏘렌토", by: "kim", at: "2026-10-11T00:30:00Z" });
    await deals.moveStage({ deal_id: "D-0001", stage: 3, proposal: ["stock", "price"], by: "kim", at: "2026-10-11T00:40:00Z" });
    await deals.addNote({ customer_id: "C1", text: "메모", by: "kim", at: "2026-10-11T00:50:00Z" });
    await new CrmRepository(db).recordDispatch({ dispatch_id: "draft-x", inquiry_id: null, channel: "whatsapp", created_at: "2026-10-11T00:55:00Z", kind: "draft", body: "hi", recipient_ids: ["C1"], lot_keys: [] });
    const real = await buildCloudState(db, { now: () => BRIDGE_NOW });
    const fake = syntheticState();
    expect(shape(fake.summary)).toEqual(shape(real.summary));
    expect(shape(fake.messages)).toEqual(shape(real.messages));
    expect(shape(fake.approvals)).toEqual(shape(real.approvals));
    // customers.json: the same keys at each level (proposal, docs and event data are free-form)
    const keys = (xs: readonly object[]) => [...new Set(xs.flatMap((x) => Object.keys(x)))].sort();
    expect(Object.keys(fake.customers).sort()).toEqual(Object.keys(real.customers).sort());
    for (const k of ["customers", "deals", "events", "notes", "dispatches"] as const) {
      expect(real.customers[k].length, k).toBeGreaterThan(0);
      expect(keys(fake.customers[k]), k).toEqual(keys(real.customers[k]));
    }
    expect(keys(fake.customers.customers.map((c) => c.counts))).toEqual(keys(real.customers.customers.map((c) => c.counts)));
    expect(real.approvals.pending.map((p) => p.kind).sort()).toEqual(["draft", "offer"]);
    // the Telegram fixture has the same fields; the real Telegram customer is shown as the fixture's is
    const tg = telegramState();
    expect(shape(tg.messages)).toEqual(shape(real.messages));
    expect(shape(tg.approvals)).toEqual(shape(real.approvals));
    expect(keys(tg.customers.customers)).toEqual(keys(real.customers.customers));
    const realTg = real.messages.messages.find((m) => m.channel === "telegram")!;
    expect(realTg.customer).toMatchObject({ phone_last4: null, tg_last4: "1234", channel: "telegram" });
    expect(real.customers.customers.find((c) => c.channel === "telegram")).toMatchObject({ phone_last4: null, tg_last4: "1234" });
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

  async function openPage(width = 390) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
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
    await page.clock.setFixedTime(BRIDGE_NOW);
    await page.route("https://crm.test/", (route: any) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: INDEX }));
    await page.goto("https://crm.test/");
    await page.waitForFunction(() => document.querySelector("#updated")?.textContent?.startsWith("갱신 "));
    return { page, problems };
  }

  it("renders the exported approval card and message log, then approves through the VM", async () => {
    const { inbound } = await seedCloud(db, { name: XSS_CUSTOMER });
    expect(await bridge.runOnce()).toMatchObject({ uploaded: ["approvals", "messages", "inquiries", "customers", "summary"], pending_approvals: 1, messages: 2 });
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
    expect(await vmBridge.runOnce()).toMatchObject({ uploaded: ["approvals", "messages", "inquiries", "customers", "summary"], inquiries: 2 });
    const { page, problems } = await openPage();
    try {
      // 문의·검색: the stored search of Q1 and the 시험 대역 search of Q2
      expect(await page.locator("#tab-chat").isVisible()).toBe(true); // 대화 is the first tab
      await page.click('nav button[data-tab="inquiries"]');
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

  it("거래 · 승인 요청 · 메모 through the VM: the screen's requests change the CRM and come back in customers.json", async () => {
    const { inbound } = await seedCloud(db, { name: XSS_CUSTOMER });
    await bridge.runOnce();
    const later = (min: number) => new CloudBridge(db, { store: crmStore, approvers: [OWNER], now: () => new Date(BRIDGE_NOW.getTime() + min * 60_000), heartbeatSeconds: 0, log: () => {} });
    const { page, problems } = await openPage(1440);
    try {
      // 대화 opens on the customer; no deal yet: the 문의 suggests a new one, the message is its evidence
      expect(await page.locator("section.thread").getAttribute("aria-label")).toBe(`${XSS_CUSTOMER} 대화`);
      const assist = page.locator(`.assist[data-suggest="${inbound}"]`);
      expect(await assist.textContent()).toContain("진행 중인 거래가 없습니다 — 이 문의로 새 거래를 만들까요?");
      await assist.locator('[data-act="suggest-new"]').click();
      await page.fill("#dcTitle", "쏘렌토 MQ4 2021");
      await page.fill("#dcOffer", "28,000");
      await page.click('[data-act="create-save"]');
      await page.locator("#pendingReq", { hasText: "VM 처리 대기 1건" }).waitFor();
      expect(await bridge.runOnce()).toMatchObject({ requests: 1, ok: 1, deals: 1 });
      await page.click("#refresh"); // the pass wrote the answer before the state files: read them now
      await page.locator('[data-deal-strip="D-0001"]').waitFor({ timeout: 5000 });
      expect(await page.textContent('[data-deal-strip="D-0001"]')).toContain("1/14 인쿼리");
      await page.waitForFunction((id: string) => !document.querySelector(`.assist[data-suggest="${id}"]`), inbound, { timeout: 5000 }); // the message was handled
      expect((await new MessageRepository(db).getMessage(inbound))!.state).toBe("done");
      expect(await new DealRepository(db).getDeal("D-0001")).toMatchObject({ customer_id: "C1", title: "쏘렌토 MQ4 2021", stage: 1, currency: "USD", offer_amount: 28000 });

      // the offer is approved: 제시 by itself (PRD Q73)
      await page.click('nav button[data-tab="approvals"]');
      await page.locator('article[data-dispatch="D1"] button[data-act="approve"]').click();
      await page.locator('article[data-dispatch="D1"] .status.wait').waitFor();
      expect(await later(1).runOnce()).toMatchObject({ requests: 1, ok: 1, auto_moves: 1 });
      await page.click("#refresh");
      await page.click('nav button[data-tab="deals"]');
      await page.locator('button.deal-tile[data-deal="D-0001"]', { hasText: "3/14" }).waitFor({ timeout: 5000 });
      expect(await page.textContent('button.deal-tile[data-deal="D-0001"]')).toContain("제시 · 재고 · 가격");

      // 7 입금 확인 with the money received, from the deal dialog
      await page.click('button.deal-tile[data-deal="D-0001"]');
      await page.click('#dlg [data-act="deal-pick"]');
      await page.selectOption("#stTo", "7");
      await page.fill("#stAmount", "8400");
      await page.fill("#stPaid", "2026-10-11");
      await page.click('[data-act="stage-save"]');
      await page.locator('button.deal-tile[data-deal="D-0001"] .status.wait').waitFor();
      expect(await later(2).runOnce()).toMatchObject({ requests: 1, ok: 1 });
      await page.click("#refresh");
      await page.locator('button.deal-tile[data-deal="D-0001"]', { hasText: "7/14" }).waitFor({ timeout: 5000 });
      await page.click('button.deal-tile[data-deal="D-0001"]');
      expect(await page.locator("#dlg .money").textContent()).toBe("제시가USD 28,000PI—받은 금액USD 8,400남은 금액USD 19,600");
      await page.click('#dlg button[aria-label="닫기"]');

      // [승인 요청] in the thread → a draft waiting on 발송 승인; 메모 in the info panel
      await page.click('nav button[data-tab="chat"]');
      await page.fill("#draftText", "Deposit received, thank you. The contract follows today.");
      await page.click("#draftSend");
      await page.fill("#noteText", "계약금 입금 확인 — 계약서 오늘 발송");
      await page.click('aside.info [data-act="note"]');
      await page.locator("#pendingReq", { hasText: "VM 처리 대기 2건" }).waitFor();
      expect(await later(3).runOnce()).toMatchObject({ requests: 2, ok: 2, pending_approvals: 1 });
      await page.click("#refresh");
      await page.locator('.msgrow.pending .bubble', { hasText: "Deposit received, thank you." }).waitFor({ timeout: 5000 });
      await page.locator("aside.info .note-item", { hasText: "계약금 입금 확인 — 계약서 오늘 발송" }).waitFor({ timeout: 5000 });
      // the composer empties when the request's upload callback runs (send → onOk), not at a fixed point after the refresh
      await expect.poll(() => page.inputValue("#draftText"), { timeout: 5000 }).toBe("");
      await page.click('nav button[data-tab="approvals"]');
      const draft = page.locator("article.card[data-dispatch^='draft-']");
      expect(await draft.locator("[data-body]").textContent()).toBe("Deposit received, thank you. The contract follows today.");
      expect(await draft.locator(".pill").first().textContent()).toBe("직접 작성");
      const rows = await new CrmRepository(db).listDispatches("pending_approval");
      expect(rows.map((d) => [d.kind, d.body, d.recipient_ids])).toEqual([["draft", "Deposit received, thank you. The contract follows today.", ["C1"]]]);

      // 고객 로그 shows all of it
      await page.click('nav button[data-tab="logs"]');
      expect(await page.locator("button[data-log-filter]").allTextContents()).toEqual(["전체 기록 9", "메시지 2", "문의·검색 1", "제시·승인 2", "거래 단계 3", "메모 1"]);
      const main = await page.textContent("main");
      for (const s of [SEED_PHONE, SEED_PHONE.slice(1), SEED_EMAIL]) expect(main, s).not.toContain(s);
      expect(await page.evaluate(() => ({ xss: (window as unknown as Record<string, unknown>).__xss ?? null, tags: document.querySelectorAll("main img, main script, main b").length }))).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("a Telegram customer from the VM export: chip, TG tail, marks, the senders, the disabled composer, no WhatsApp wording on its thread; the VM refuses its draft", async () => {
    await seedCloud(db);
    const tg = await seedTelegram(db);
    const more = await seedTelegramSenders(db);
    await bridge.runOnce();
    const { page, problems } = await openPage(1440);
    try {
      const C = SEED_TG.customer_id;
      expect(await page.locator(`button.contact[data-customer="${C}"] strong`).textContent()).toBe("Rustam Testov TG …1234");
      await page.click(`button.contact[data-customer="${C}"]`);
      const thread = page.locator("section.thread");
      expect(await thread.getAttribute("aria-label")).toBe("Rustam Testov 대화");
      expect(await thread.locator(".thread-head .chan").textContent()).toBe("Telegram");
      expect(await thread.locator(".winline").textContent()).toBe("Telegram 발송은 0.9.1 부터 — Telegram Web 에서 답하세요");
      expect(await page.locator("#draftSend").isDisabled()).toBe(true);
      expect(await thread.locator(`.msgrow[data-message="${tg.edited}"] .bubble`).textContent()).toBe("Hi, [NAME] [NAME] here ([HANDLE]). Camry 2020 price please?");
      expect(await thread.locator(`.msgrow[data-message="${tg.edited}"] .mark`).allTextContents()).toEqual(["수정됨"]);
      expect(await thread.locator(`.msgrow[data-message="${tg.deleted}"] .mark`).allTextContents()).toEqual(["삭제됨"]);
      expect(await thread.locator(`.msgrow[data-message="${tg.echo}"] .bmeta`).textContent()).toContain("Telegram (직원)");
      // who sent it, from the worker's flags through messages.json (TGAPI-5 · SCR-2); a moved live location is no edit (SCR-6)
      for (const id of [more.auto, more.away]) expect(await thread.locator(`.msgrow[data-message="${id}"] .bmeta`).textContent(), id).toContain("Telegram (자동 · 예약)");
      expect(await thread.locator(`.msgrow[data-message="${more.bot}"] .bmeta`).textContent()).toContain("Telegram (봇)");
      expect(await thread.locator(`.msgrow[data-message="${more.autoIn}"] .mark`).allTextContents()).toEqual(["자동 응답"]);
      expect(await thread.locator(`.msgrow[data-message="${more.live}"] .bubble`).textContent()).toBe("(위치)");
      expect(await thread.locator(`.msgrow[data-message="${more.live}"] .mark`).count()).toBe(0);
      for (const x of ["WhatsApp", "휴대폰", "템플릿", "24시간"]) expect(await thread.textContent(), x).not.toContain(x);
      await page.click('nav button[data-tab="inquiries"]');
      expect(await page.locator('li[data-inquiry="QTG1"] .head .dir').textContent()).toBe("Telegram");
      // neither the username nor the whole id reaches the screen
      const main = await page.textContent("main");
      for (const x of [SEED_TG.username, String(SEED_TG.user_id)]) expect(main, x).not.toContain(x);
      // a draft written by hand for the Telegram customer is refused by the VM
      const id = gs.submitRequest({ kind: "MESSAGE_DRAFT", customer_id: C, text: "We have the Camry." });
      expect(await bridge.runOnce()).toMatchObject({ requests: 1, rejected: 1 });
      expect(gcs.json(`requests/${id}.done.json`)).toMatchObject({ ok: false, error: "Telegram 발송은 아직 꺼져 있습니다(키트 0.9.2 예정) — Telegram Web 에서 직접 답하세요" });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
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
