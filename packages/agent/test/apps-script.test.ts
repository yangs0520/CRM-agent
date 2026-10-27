/**
 * Apps Script CRM screen (cloud/apps_script): Code.gs runs in node:vm with Apps Script stubs whose UrlFetchApp reaches
 * an in-memory mock of the GCS JSON API (the same store is also served over node:http, the way the VM bridge reaches
 * the bucket); Index.html runs in headless Chromium with a google.script.run stub wired to that Code.gs.
 * Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statfsSync } from "node:fs";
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
  MAX_PAGE_VIS,
  REQUEST_ID_RE,
  REQUEST_KINDS,
  SEND_NOW_WEB_ONLY,
  STAGE_TABLE_OLD,
  AUTO_SEARCH_WITHDRAWN,
  STATE_FILES,
  TESTS_PREFIX,
  type CloudApprovals,
  type CloudMessage,
  type CloudState as BridgeState,
  type CloudSummary,
} from "../src/cloud/bridge.js";
import { BL_NO_RE, ERP_VARIABLES, MANUAL_VARIABLES, MAX_ERP_ROWS, ROW_CONDITIONS, TEMPLATE_ID_RE, TEMPLATE_LANGS, TemplateRepository, VARIABLES } from "../src/messages/templates.js";
import { hasInvisible, WEB_PAGE_DAYS } from "../src/messages/gates.js";
import { FAILURE_STAGES, MARK_REF_RE, MARK_SET_MAX, parseCrmInbound, STUDIO_REQUEST_ID_RE } from "../src/studio/contract.js";
import { CUSTOMER_PAGES_APPROVE_OFF, CUSTOMER_PAGES_OFF_TEXT, PLATE_CHECK_LABEL } from "../src/studio/settings.js";
import { WEB_PAGE_STEPS, type CloudTemplate, type CloudTemplates, type CloudWebPage, type CloudWebPages } from "../src/cloud/templates.js";
// kit 0.12.5: state/marks.json (AAA 추적) as the VM writes it
import type { CloudMarkCar, CloudMarkInquiry, CloudMarks, CloudTrackEvent } from "../src/cloud/marks.js";
import { MarkFlow } from "../src/studio/marks.js";
import { EVENT_TEXT, STAGE_TEXT, STATUS_TEXT } from "../src/admin/web-drafts.js";
import { AgentConfig, VIS_RE } from "@crm/contracts";
import { linkCustomer, relinkBuyers } from "../src/buyers/link.js";
import { WebDraftFlow } from "../src/studio/flow.js";
import { DRAFT_STATUSES } from "../src/storage/web-drafts.js";
import { AaaNormBackend } from "../src/cloud/aaa-norm.js";
import { TG_STALE_ERROR, type CloudBuyer, type CloudBuyerContract, type CloudBuyers } from "../src/cloud/buyers.js";
import type { TgUserApi } from "../src/telegram/user/api.js";
import { TgSender } from "../src/telegram/user/sender.js";
import { writeTgAccountStatus } from "../src/telegram/user/status.js";
import { GcsClient } from "../src/cloud/gcs.js";
import { DEAL_DAYS, type CloudCustomers } from "../src/cloud/customers.js";
import { InquiryExporter, MAX_INQUIRY_TEXT, type CloudHit, type CloudInquiries, type CloudInquiry, type CloudInquiryInput, type CloudSearch } from "../src/cloud/inquiries.js";
import { LABEL_DISPLAY, MESSAGE_LABELS } from "../src/messages/taxonomy.js";
import { CrmRepository, DEAL_DOCS, DEAL_EDIT_FIELDS, DEAL_ID_RE, DEAL_NEEDS_INQUIRY, DEAL_STAGE_GROUP_NAMES, DEAL_STAGE_GROUPS, DEAL_STAGES, DEAL_STATUS_NAMES, DEAL_STATUSES, DealRepository, DOC_STATES, INQUIRY_NO_RE, MessageRepository, PI_FIELDS, PI_FROM_ERP, PROPOSAL_KINDS, type Db } from "../src/storage/index.js";
import { TARGET_NONE } from "../src/v6/inquiry-target.js";
import { AAA_LIVE_DATE, putAaaDay, seedCloud, seedTelegram, seedTelegramMedia, seedTelegramSenders, SEED_EMAIL, SEED_JPEG_B64, SEED_PHONE, SEED_TG } from "./helpers/cloud-seed.js";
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
  /** kit 0.12.4: state/thumbs/<job>.json, and one pack's text */
  getThumbs(job: unknown): Record<string, unknown> | null;
  getThumbPack(job: unknown, vis: unknown, k: unknown): string | null;
  /** kit 0.12.11: one screen copy's text (previews/<message_id>/<idx>.json) */
  getMediaPreview(messageId: unknown, idx: unknown): string | null;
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
/*
 * state/photo_info.json (kit 0.12.3, build spec §6): typed here from the spec for now - the VM side builds the real file in
 * packages/agent/src/cloud/photo-info.ts (in the same kit); once both are in, its type can stand in for this one and the
 * fixture be compared with the real export the way templates.json and web_pages.json are. Sub-objects of a vehicle may be
 * null (photos.ready without them), the counts too.
 */
/** kit 0.12.4 (build spec §7): a car's lot with thumbnails in the collector's store - its house (from the lot key) and photo count. */
interface PhotoInfoLot {
  site: "kcar" | "glovis" | "kolon" | null;
  photos: number;
}
interface PhotoInfoVehicle {
  stockId: string;
  site: "kcar" | "glovis" | "kolon" | null;
  /** kit 0.12.4: the car's lots with thumbnails ([] when none); a VM before 0.12.4 wrote the number of lots here. */
  lots: PhotoInfoLot[];
  auction: { sourcePhotos: number | null; extracted: boolean | null; extractedPhotos: number | null; extractedOn: string | null } | null;
  g9: { photos: number | null; masked: number | null; cover: boolean | null } | null;
  usable: { required: number | null; notRequired: number | null } | null;
  excluded: string | null;
}
interface PhotoInfoRequest {
  request: string;
  customer_id: string;
  dispatch_id: string | null;
  vis: string[];
  requested_at: string;
  sent: boolean;
  error: string | null;
  answered_at: string | null;
  vehicles: PhotoInfoVehicle[];
  missing: string[];
  /**
   * kit 0.12.4: the collector gives thumbnails and takes photos.extract (its answer had `thumbs`); absent on a VM before 0.12.4.
   * Review D5: null = not known (an answer with no vehicles or a collector error) - never the version text
   */
  thumbs_supported?: boolean | null;
  /** review D5: the collector's error token for such an answer, when the VM gives one (shown with THUMBS_UNKNOWN). */
  collector_error?: string | null;
}
interface PhotoInfoFile {
  v: 1;
  generated_at: string;
  available: boolean;
  /** Why it cannot ask (the VM's words, kit 0.12.3 review); null while available or when the VM gives none. */
  off: string | null;
  requests: PhotoInfoRequest[];
  /** kit 0.12.4: this VM fetches thumbnails (X5, CRM_THUMBS not off) - off: why not (THUMBS_OFF); absent on a VM before 0.12.4. */
  thumbs?: { available: boolean; off: string | null };
}
/*
 * kit 0.12.4 (build spec Part A §4 · §7): a thumbnail job's state file (state/thumbs/<job>.json), its packs
 * (thumbs/<job>/<VIS>/<k>.json) and state/photo_picks.json - typed here from the spec; the VM side writes the real files in the
 * same kit (packages/agent/src/cloud/thumbs.ts · bridge.ts). No lot key, photo number, URL, plate or full VIN in any of them.
 */
type ThumbSite = "kcar" | "glovis" | "kolon" | null;
type ThumbPhotoState = "queued" | "ok" | "expired" | "pending" | "missing" | "failed" | "cap";
interface ThumbJobVehicle {
  vis: string;
  /** review F5: photos null - a lot X5 could not list (its count not known, a placeholder row for it). */
  lots: Array<{ lot_no: number; site: ThumbSite; photos: number | null }>;
  shown: number;
  total: number;
  capped: boolean;
  photos: Array<{ idx: number; lot_no: number; state: ThumbPhotoState }>;
  packs: Array<{ k: number; idx: number[]; ready: boolean }>;
}
interface ThumbJobFile {
  v: 1;
  generated_at: string;
  job: string;
  customer_id: string;
  dispatch_id: string | null;
  state: "queued" | "fetch" | "done" | "failed";
  error: string | null;
  created_at: string;
  expires_at: string;
  progress: { photos: number; done: number; failed: number; packs: number; packs_ready: number };
  vehicles: ThumbJobVehicle[];
}
interface ThumbPackFile {
  v: 1;
  job: string;
  vis: string;
  k: number;
  photos: Array<{ idx: number; lot_no: number; data: string } | { idx: number; lot_no: number; error: Exclude<ThumbPhotoState, "queued" | "ok"> }>;
}
interface PhotoPick {
  /** The screen's STUDIO_PICKS request id. */
  request: string;
  customer_id: string;
  dispatch_id: string | null;
  requested_at: string;
  sent: boolean;
  error: string | null;
  answered_at: string | null;
  /** photos.extracted error token (bad-ref · timeout · internal · other), else null. */
  collector_error: string | null;
  used_at: string | null;
  /**
   * review D3 · D6: `all` - [원본 받기] (every photo of the car's newest lot, idx []); `picked` - the photos asked for (idx.length,
   * null for all); `total` - the lot's whole photo count on the collector (the denominator only for all)
   */
  vehicles: Array<{ vis: string; job: string; idx: number[]; all?: boolean; picked?: number | null; total: number | null; extracted: number | null; failed: number | null }>;
  missing: string[];
}
interface PhotoPicksFile {
  v: 1;
  generated_at: string;
  available: boolean;
  off: string | null;
  picks: PhotoPick[];
}
/*
 * kit 0.12.4 (build spec Part C, STUDIO 0.3.0): web_pages.json per page - audience, a customer page's own address (page_url),
 * STUDIO's expiry, the CRM's removal (remove_at = the deal's end + keep days) and when it was removed. Typed here from the
 * spec; cloud/templates.ts writes them in the same kit.
 */
type ScreenWebPage = Omit<CloudWebPage, "unsendable"> & {
  audience: "public" | "customer"; page_url: string | null; expires_at: string | null; remove_at: string | null; removed_at: string | null; keep_days: number | null;
  /** review D12: remove_due - the deal's end + keep days passed, the page not taken down yet (still live) */
  unsendable: CloudWebPage["unsendable"] | "remove_due";
};
type ScreenWebPages = Omit<CloudWebPages, "pages"> & { pages: ScreenWebPage[]; keep_days?: number };
/**
 * The bridge's state; templates.json and web_pages.json (kit 0.12.0) and photo_info.json (kit 0.12.3) only where a fixture
 * has them (a VM before 0.12.0 writes none of them, one before 0.12.3 no photo_info.json).
 */
type CloudState = Omit<BridgeState, "templates" | "web_pages" | "photo_info" | "photo_picks"> & Partial<Pick<BridgeState, "templates">> & {
  web_pages?: ScreenWebPages;
  photo_info?: PhotoInfoFile;
  photo_picks?: PhotoPicksFile;
  /** kit 0.12.5: state/marks.json (a VM before 0.12.5 writes none) */
  marks?: CloudMarks;
};
/**
 * kit 0.12.4 (build spec "Fixed texts"): the screen's words while customer pages are off (Index.html PAGES_OFF · PAGES_APPROVE_OFF
 * · NO_PAGES_OFF) - the VM's studio/settings.ts CUSTOMER_PAGES_OFF_TEXT · CUSTOMER_PAGES_APPROVE_OFF say the same (a test checks)
 */
const PAGES_OFF =
  "고객 사진 페이지 요청이 꺼져 있습니다 — STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에 켜면 공개 홍보 사이트(g9-promo)에 배포돼 홍보 사이트를 덮어쓰고 자동 게시됩니다(Facebook · Instagram). 설치 뒤 sudo g9crm studio pages on — 사진 정보 · 썸네일은 꺼져 있어도 됩니다";
const PAGES_APPROVE_OFF =
  "고객 사진 페이지가 꺼져 있어 고객에게 요청된 시안은 승인하지 않습니다 — STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에 승인하면 공개 홍보 사이트(g9-promo)를 덮어쓰고 자동 게시됩니다(Facebook · Instagram). 설치 뒤 sudo g9crm studio pages on";
const NO_PAGES_OFF = "사진 페이지가 없습니다 — 고객 사진 페이지 요청이 꺼져 있습니다(STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤 켬)";
const THUMBS_OFF = "썸네일을 볼 수 없습니다 — 이 VM 에 X5 연결(CRM_X5_URL)이 없거나 CRM_THUMBS=off 입니다. Cloud Shell 에서 AAA_VM=g9-collector 를 붙여 bootstrap.sh 를 다시 실행하세요";
const PICKS_UNSUPPORTED = "수집기가 아직 썸네일 · 고른 사진 저장을 받지 않습니다 — 수집기 v7.12.18 설치 뒤 다시";
const XSS_NAME = `<img src=x onerror="window.__xss=1">Ivan`;
const XSS_TEXT = `<script>window.__xss=2</script> price for Sonata 2019? <b>bold</b>`;
const FIXTURE_NOW = new Date("2026-10-11T03:00:00.000Z");
function syntheticState(now = FIXTURE_NOW): CloudState {
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const cust = (id: string, name: string, last4: string, country: string, lang: string) => ({ customer_id: id, name, phone_last4: last4, tg_last4: null, country, lang, channel: "whatsapp" });
  // kit 0.12.6: no inquiry, no stage read yet - unless a message says otherwise
  const flags = { edited: false, deleted: false, sender: null, origin: null, dispatch_id: null, inquiry_id: null, stage: null, media: null };
  const messages = [
    { message_id: "msg-001", at: at(5), direction: "in", source: "live", channel: "whatsapp", customer: cust("cus-1", XSS_NAME, "0101", "KZ", "ru"), kind: "text", text_redacted: XSS_TEXT, labels: [{ label: "inquiry.price", source: "rules", confidence: 0.9 }], state: "open", ...flags, inquiry_id: "inq-0001", stage: { no: 1, by: "claude", claude_no: 1, conf: 0.82, why: [XSS_NAME] } },
    { message_id: "msg-002", at: at(15), direction: "in", source: "live", channel: "whatsapp", customer: cust("cus-2", "Test Buyer", "0202", "GE", "en"), kind: "text", text_redacted: "please send engine photos, my number is [전화번호]", labels: [{ label: "file.photo", source: "rules", confidence: 0.8 }], state: "doing", ...flags },
    { message_id: "msg-003", at: at(30), direction: "out", source: "live", channel: "whatsapp", customer: cust("cus-2", "Test Buyer", "0202", "GE", "en"), kind: "text", text_redacted: "Here are the photos.", labels: [], state: "done", ...flags },
    { message_id: "msg-004", at: at(60), direction: "in", source: "live", channel: "whatsapp", customer: cust("cus-3", "", "0303", "KG", "ru"), kind: "image", text_redacted: null, labels: [{ label: "fund.transfer", source: "learned", confidence: 0.7 }, { label: "doc.contract", source: "manual", confidence: 1 }], state: "open", ...flags, stage: { no: 6, by: "staff", claude_no: 7, conf: 0.6, why: [] } },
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
          { no: 1, group: "쏘나타 DN8 › LPi", group_title: "쏘나타 DN8", sub_label: "LPi", clusters: ["택시 반납"], details: "2020 · 45,000 km · LPG · A/T", vis: "LA123456", offer_price: 9800, currency: "USD", internal_price: 11_000_000, internal_price_basis: "예측 낙찰가", house: "K Car · 1136 · 1001", auction_date: "2026-10-14", judgment: "적합", checks: ["주행 5만 km 이하"], unknown: ["미확인 사고 이력"], auction_note: null },
          { no: 2, group: null, group_title: "쏘나타 DN8", sub_label: "가솔린", clusters: [], details: "2021 · 31,000 km · 가솔린", vis: null, offer_price: 11200, currency: "USD", internal_price: 12_600_000, internal_price_basis: "희망가", house: null, auction_date: null, judgment: null, checks: [], unknown: [], auction_note: "경매 진행 중 (오늘 18:00 마감) — 승인 전에 낙찰 여부를 확인하세요" },
        ],
        ...CARD_011,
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
        items: [{ no: 1, group: "투싼 TL", group_title: "투싼 TL", sub_label: null, clusters: [], details: "2019", vis: "KA000001", offer_price: 12000, currency: "USD", internal_price: 13_500_000, internal_price_basis: "예측 낙찰가", house: null, auction_date: null, judgment: null, checks: [], unknown: [], auction_note: null }],
        ...CARD_011,
      },
    ],
    // kit 0.12.10: with the recipient and the Telegram send columns (null for a WhatsApp dispatch)
    recent_decided: [{
      dispatch_id: "dsp-0000", status: "approved", decided_by: "apps-script:owner@example.com", decided_at: at(120),
      customer: { customer_id: "cus-1", name: XSS_NAME, channel: "whatsapp" }, send_state: null, sent_at: null, send_error: null, send_at: null,
    }],
  } satisfies CloudApprovals;
  const summary = {
    schema_version: 1,
    generated_at: at(1),
    kit_version: "0.5.0",
    counts: {
      pending_approvals: 2, messages_today: 5, unprocessed: 2, by_category: { inquiry: 1, demand_file: 1, demand_document: 1, transfer_fund: 1, other: 1 }, inquiries_today: 1, tests: 1, deals_active: 3,
      stages: { claude: 2, manual: 1, corrected: 1, today: 2, pending: 3, failed: 0 },
    },
    // kit 0.12.11: Telegram receive as the VM exports it (cloud/tg-receive.ts) - all well
    telegram_receive: {
      worker: "ok" as const, worker_at: null, bot_ok: true, business_mode: true, webhook: "ok" as const, webhook_error_at: null, api_error: null,
      connections: { allowed: 1, pending: 0, disabled: 0, allowed_off: 0 }, held: 0, held_days: 7, parked: 0, last_update_at: at(5), media_failed: 0, missed_chats: 0,
    },
  } satisfies CloudSummary;
  const input = (over: Partial<CloudInquiryInput> = {}): CloudInquiryInput => ({
    mode: "차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준", scope: "차종 sonata — 범위 밖 차량은 추천하지 않음", keys: null, makes_models: "sonata", year: "2019 ~ 2019",
    budget: null, mileage: null, fuel_body_transmission: null, seats: null, colors: null, options: null, accident: null, conditions: null, unresolved: null, unchecked: null, language: "en", ...over,
  });
  const search = (over: Partial<CloudSearch>): CloudSearch => ({
    at: null, backend: "none", stored: false, auto: false, note: "AAA 연결 전 — 반환 값 없음 (문의 해석과 보낼 X2 요청만 보여 줍니다)", aaa_date: null, release: null, codebook: null, mode: null, threshold: null, process: [],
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
        step: 1, offers: [], auto_search: null,
      },
      {
        id: "inq-0001", at: at(40), source: "whatsapp", customer: { customer_id: "cus-1", name: XSS_NAME, phone_last4: "0101", channel: "whatsapp", tg_last4: null }, text_redacted: XSS_TEXT, input: input(),
        search: search({ mode: "차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준", x2_filters: "적용 가격  ~  · 연식 2018 ~ 2020 · 주행 —", x2_request: { mode: "model", filters: { year_min: 2018, year_max: 2020 }, note: XSS_TEXT } }),
        step: 1, offers: [], auto_search: null,
      },
    ],
    // kit 0.12.10: new inquiries searched by themselves (off in the fixture - a VM before 0.12.10 reads the same)
    auto_search: false,
    // kit 0.12.6: the 임의 검색 history (90 days)
    adhoc_days: 90,
    adhoc: [
      { search_id: "tst-0001", at: at(3), actor: "apps-script:owner@example.com", text_redacted: `${XSS_TEXT}\nsecond line`, aaa_date: "2026-10-06", backend: "aaa-norm", hits_total: 3, picks: 1, error: null },
      { search_id: "tst-0000", at: at(600), actor: "apps-script:kim@example.com", text_redacted: "아반떼 2019", aaa_date: null, backend: "none", hits_total: 0, picks: 0, error: "시간 안에 끝나지 않았습니다 — 잠시 뒤 다시 검색하세요" },
    ],
  } satisfies CloudInquiries;
  const card = (c: ReturnType<typeof cust>, lastIn: string | null, counts: Partial<CloudCustomers["customers"][number]["counts"]> = {}) => ({
    ...c, channel: "whatsapp", quote_currency: null, since: "2026-10-01T00:00:00.000Z", last_in_at: lastIn, consent: null,
    counts: { in: 1, out: 0, echo: 0, open: 1, inquiries: 0, dispatches: 0, ...counts }, last_at: lastIn, ...UNLINKED, ...FIRST_011,
  });
  const deal = (over: Partial<CloudCustomers["deals"][number]> & Pick<CloudCustomers["deals"][number], "deal_id" | "customer_id" | "title" | "stage">) => ({
    status: "open" as const, currency: "USD", offer_amount: null, pi_no: null, pi_amount: null, received_amount: 0, terms: null, next_action: null, proposal: {}, docs: {},
    assignee: "apps-script:owner@example.com", created_at: at(3000), created_by: "apps-script:owner@example.com", updated_at: at(120), stage_at: at(120),
    erp: null, erp_candidates: [], erp_facts: [], stage_hint: null, ...over,
  });
  const customers = {
    schema_version: 1,
    generated_at: at(1),
    days: 14,
    window_hours: 24,
    channels: { telegram_send: false, whatsapp_send: false as const },
    erp_auto_stage: false,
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
      { dispatch_id: "dsp-0001", customer_id: "cus-1", kind: "offer" as const, inquiry_id: "inq-0001", status: "pending_approval", created_at: at(10), decided_at: null, decided_by: null, body: approvals.pending[0]!.body, lots: 2, ...UNSENT, ...DISPATCH_011 },
      { dispatch_id: "draft-aaaa1111", customer_id: "cus-1", kind: "draft" as const, inquiry_id: null, status: "approved", created_at: at(200), decided_at: at(190), decided_by: "apps-script:owner@example.com", body: `PI attached ${XSS_TEXT}`, lots: 0, ...UNSENT, ...DISPATCH_011 },
    ],
  } satisfies CloudCustomers;
  return { summary, messages: { schema_version: 1, generated_at: at(1), days: 14, messages }, approvals, inquiries, customers, buyers: syntheticBuyers(now) } satisfies CloudState;
}
/**
 * A customers.json card not linked to an ERP buyer (no whole number, no whole Telegram id - Q91; nobody unlinked it by
 * hand, so the VM may still link it), a dispatch the Telegram sender never took.
 */
const UNLINKED = { buyer_code: null, buyer_how: null, phone_full: null, tg_user_id: null, buyer_in_erp: false, buyer_unlinked: false, erp_docs: [] as CloudCustomers["customers"][number]["erp_docs"] };
const UNSENT = { send_state: null, sent_at: null, send_error: null, send_at: null };
/** A deal's ERP document as customers.json carries it (kit 0.12.9 CloudDealErp): a contract in progress at ERP stage 7 unless given. */
const erpDoc = (over: Partial<NonNullable<CloudCustomers["deals"][number]["erp"]>>): NonNullable<CloudCustomers["deals"][number]["erp"]> => ({
  kind: "contract", contract_no: null, pi_no: null, status: "진행", received_krw: 0, unpaid_krw: 0, paid_date: null, shipped: false, out_date: null, amount_krw: null, date: null, cars: 1, models: [],
  stage: 7, stage_name: "입금 확인", ...over,
});
/**
 * kit 0.12.0 (build spec §3.7): a customer who has written or been written to (first_contact false) with no profile name
 * of their own the VM would put in {{buyer_name}} (profile_name null), an approval card that is no boilerplate, carries
 * no page link and no account number and is no web post notice, a dispatch made from no boilerplate type.
 */
const FIRST_011 = { first_contact: false, profile_name: null };
const CARD_011 = { template: null, first_contact: false, account_included: false, seller: null, web_page: null, web_post: false };
const DISPATCH_011 = { template: null, web_page: null, web_post: false };

/* ── state/buyers.json (kit 0.10.0, typed against the bridge's CloudBuyers): five ERP buyers - standard codes of four
   countries and a legacy code with no country - with contracts in progress, paid, terminated and shipped, the three
   stock bands, and two Telegram contacts waiting for a person. Nobody is linked here (buyerState links them). ── */
const KZ = "KZ.TEST BUYER";
const AE = "AE.EXAMPLE TRADING";
const UZ = "UZ.SAMPLE AUTO";
const OLD = "OLD BUYER 7";
const GE = "GE.DEMO MOTORS";
const CAND_NAME = `Example <b>Trading</b> <img src=x onerror="window.__xss=6">`;
function syntheticBuyers(now = FIXTURE_NOW): CloudBuyers {
  const contract = (vid: string, over: Partial<CloudBuyerContract>): CloudBuyerContract => ({
    vid, no: null, date: null, model: null, year: null, vin_tail: null, amount_krw: null, amount_usd: null, received_krw: 0, unpaid_krw: 0, status: "진행", close_kind: null,
    paid_date: null, last_paid_date: null, in_date: null, out_date: null, shipped: false, stock_days: null, band: null, doc: null, stage: null, stage_name: null, ...over,
  });
  const buyer = (code: string, over: Partial<CloudBuyer>): CloudBuyer => ({
    code, iso: null, country: null, name: code, phone: null, messenger: null, email: null, aliases: [], legacy: false, customers: [], whatsapp: null, telegram: null, contracts: [],
    totals: { contracts: 0, open: 0, paid: 0, closed: 0, quotes: 0, billed_krw: 0, received_krw: 0, unpaid_krw: 0, last_contract_date: null, last_paid_date: null, max_stock_days: null, band: null },
    ...over,
  });
  return {
    schema_version: 1,
    generated_at: new Date(now.getTime() - 60_000).toISOString(),
    erp: { configured: true, folder: true, file_name: "재고관리대장_원장_마감_20261010.json", close_date: "2026-10-10", imported_at: "2026-10-10T09:30:00.000Z", status: "ok", error: null, buyers: 5, contracts: 6, age_bands: { watch: 30, long: 40, bad: 60 } },
    telegram: { send_enabled: false, connected: true, account: { first_name: "G9 Office", username: "g9_office_test", user_id_last4: "0001" }, contacts_synced_at: "2026-10-11T02:00:00.000Z", error: null, checks: [] },
    buyers: [
      buyer(KZ, {
        iso: "KZ", country: "카자흐스탄", name: "TEST BUYER", phone: "+7 700 000 0101", messenger: "WhatsApp +7 700 000 0101", email: "kz.buyer@example.com", aliases: ["TEST BUYER ALMATY"],
        whatsapp: "+77000000101", telegram: { user_id: "7000000101", username: "kz_test_buyer", phone: "+77000000101", customer_id: null, first_contact: true, lang: null },
        contracts: [
          contract("v-103", { no: "G9_20261005-1", date: "2026-10-05", model: "Kia Sorento", year: 2021, vin_tail: "A10001", amount_krw: 25_000_000, received_krw: 10_000_000, unpaid_krw: 15_000_000, last_paid_date: "2026-10-08", in_date: "2026-08-27", stock_days: 45, band: "long", doc: "정식 01차" }),
          contract("v-102", { no: "G9_20260901-2", date: "2026-09-01", model: "Hyundai Tucson", year: 2019, vin_tail: "B20002", amount_krw: 18_000_000, amount_usd: 13_500.5, received_krw: 18_000_000, status: "완납", paid_date: "2026-09-20", last_paid_date: "2026-09-20", in_date: "2026-08-20", out_date: "2026-09-25", shipped: true, doc: "정식 02차" }),
          contract("v-101", { date: "2026-07-15", model: "Hyundai Porter II", year: 2018, vin_tail: "C30003", amount_krw: 12_000_000, status: "종결", close_kind: "terminated", in_date: "2026-07-01", doc: "P/I" }),
        ],
        totals: { contracts: 3, open: 1, paid: 1, closed: 1, quotes: 0, billed_krw: 43_000_000, received_krw: 28_000_000, unpaid_krw: 15_000_000, last_contract_date: "2026-10-05", last_paid_date: "2026-10-08", max_stock_days: 45, band: "long" },
      }),
      buyer(AE, {
        iso: "AE", country: "UAE", name: "EXAMPLE TRADING", phone: "+971 50 000 0001", messenger: "Telegram",
        whatsapp: "+971500000001", telegram: { user_id: "7000001234", username: null, phone: "+971500000001", customer_id: null, first_contact: true, lang: null },
        contracts: [contract("v-201", { no: "G9_20260820-1", date: "2026-08-20", model: "Toyota Camry", year: 2020, vin_tail: "D40004", amount_krw: 21_000_000, received_krw: 5_000_000, unpaid_krw: 16_000_000, last_paid_date: "2026-08-25", in_date: "2026-08-01", stock_days: 71, band: "bad", doc: "P/I" })],
        totals: { contracts: 1, open: 1, paid: 0, closed: 0, quotes: 0, billed_krw: 21_000_000, received_krw: 5_000_000, unpaid_krw: 16_000_000, last_contract_date: "2026-08-20", last_paid_date: "2026-08-25", max_stock_days: 71, band: "bad" },
      }),
      buyer(UZ, { iso: "UZ", country: "우즈베키스탄", name: "SAMPLE AUTO", phone: "+998 90 000 0001", email: "sample.auto@example.com", whatsapp: "+998900000001" }),
      buyer(OLD, {
        phone: "010-0000-0001", aliases: ["OLD 7"], legacy: true,
        contracts: [contract("v-401", { no: "G9_20260110-1", date: "2026-01-10", model: "Kia Bongo III", year: 2017, vin_tail: "E50005", amount_krw: 9_000_000, received_krw: 9_000_000, status: "완납", paid_date: "2026-01-30", last_paid_date: "2026-01-30", in_date: "2026-01-05", out_date: "2026-02-03", shipped: true, doc: "정식 01차" })],
        totals: { contracts: 1, open: 0, paid: 1, closed: 0, quotes: 0, billed_krw: 9_000_000, received_krw: 9_000_000, unpaid_krw: 0, last_contract_date: "2026-01-10", last_paid_date: "2026-01-30", max_stock_days: null, band: null },
      }),
      buyer(GE, {
        iso: "GE", country: "조지아", name: "DEMO MOTORS", phone: "+995 555 000 001", messenger: "@demo_motors_ge", whatsapp: "+995555000001",
        contracts: [contract("v-501", { no: "G9_20261009-1", date: "2026-10-09", model: "Hyundai Avante", year: 2022, vin_tail: "F60006", amount_krw: 30_000_000, unpaid_krw: 30_000_000, in_date: "2026-09-05", stock_days: 36, band: "watch", doc: "P/I" })],
        totals: { contracts: 1, open: 1, paid: 0, closed: 0, quotes: 0, billed_krw: 30_000_000, received_krw: 0, unpaid_krw: 30_000_000, last_contract_date: "2026-10-09", last_paid_date: null, max_stock_days: 36, band: "watch" },
      }),
    ],
    // an unconfirmed contact's number masked by the VM (calling code and last four, Q91)
    candidates: [
      { tg_user_id: "7000000201", name: "Test Buyer Almaty", phone_hint: "+7 … 0201", username: "tb_almaty_test", buyer_code: KZ, score: 0.91 },
      { tg_user_id: "7000000202", name: CAND_NAME, phone_hint: null, username: null, buyer_code: AE, score: 0.87 },
    ],
  };
}
/* ── the same state with a Telegram customer (kit 0.9.0: received, not sent): no number, the id's last four digits, an
   edited, a deleted and a staff message, an inquiry with source telegram and a Telegram dispatch nobody can approve ── */
const TG_NAME = `Rustam <b>Testov</b>`;
/* kit 0.10.0: Telegram is sent from the company account once the VM's TG_SEND_ENABLED is on (customers.json channels) */
const TG_PILL = "Telegram · 발송 꺼짐";
const TG_PILL_ON = "Telegram · 승인 뒤 발송";
const TG_COMPOSER = "Telegram 발송 꺼짐 — VM 에서 sudo g9crm tg send on (그 전에는 Telegram 에서 직접 답하세요)";
const TG_COMPOSER_ON = "Telegram — [승인 요청] 뒤 발송 승인에서 승인하면 회사 Telegram 계정으로 나갑니다";
const TG_REFUSED = "Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on";
function telegramState(now = FIXTURE_NOW): CloudState {
  const st = syntheticState(now);
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const tg = { customer_id: "cus-4", name: TG_NAME, phone_last4: null, tg_last4: "1234", country: null, lang: "ru", channel: "telegram" };
  const msg = (id: string, minAgo: number, direction: string, text: string, over: Partial<CloudMessage> = {}): CloudMessage => ({
    message_id: id, at: at(minAgo), direction, source: "live", channel: "telegram", customer: tg, kind: "text", text_redacted: text, labels: [], state: direction === "in" ? "open" : "done", edited: false, deleted: false, sender: null, origin: null, media: null, ...over,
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
        inquiry_text_redacted: null, body: "We have the Camry.", notes: ["담당자가 CRM 화면에서 쓴 메시지 — 차량 · 사진 없음"], items: [], ...CARD_011,
      }, ...st.approvals.pending],
    },
    inquiries: {
      ...st.inquiries,
      inquiries: [...st.inquiries.inquiries, { ...st.inquiries.inquiries[1]!, id: "inq-0002", at: at(8), source: "telegram", customer: { customer_id: "cus-4", name: TG_NAME, phone_last4: null, channel: "telegram", tg_last4: "1234" }, text_redacted: "Camry 2020 price, [NAME] [HANDLE]" }],
    },
    customers: {
      ...st.customers,
      customers: [{ ...tg, quote_currency: null, since: "2026-10-01T00:00:00.000Z", last_in_at: at(6), consent: null, counts: { in: 2, out: 0, echo: 1, open: 2, inquiries: 1, dispatches: 1 }, last_at: at(1), ...UNLINKED, ...FIRST_011 }, ...st.customers.customers],
      dispatches: [{ dispatch_id: "dsp-0003", customer_id: "cus-4", kind: "draft", status: "pending_approval", created_at: at(1), decided_at: null, decided_by: null, body: "We have the Camry.", lots: 0, ...UNSENT, ...DISPATCH_011 }, ...st.customers.dispatches],
    },
  };
}
/* ── kit 0.12.11 ②: the Telegram customer's attachments as messages.json carries them (cloud/message-media.ts) - a photo with
   a caption and a screen copy (the newest message), one still being fetched, an image sent as a file (its name masked)
   with a copy, a PDF over 20 MB with a caption, the company account's photo (metadata only), and two whose copy cannot
   be drawn: not the VM's shape (a PNG said to be a JPEG) and gone (14 days past). Message ids are the VM's (M- + 16 hex):
   the screen reads a copy only by such an id ── */
const MEDIA_IDS = { photo: "M-00000000000000a1", pending: "M-00000000000000a2", scan: "M-00000000000000a3", big: "M-00000000000000a4", echo: "M-00000000000000a5", bad: "M-00000000000000a6", gone: "M-00000000000000a7" };
/** A real 4 × 3 JPEG (the VM's helpers/cloud-seed.ts SEED_JPEG_B64): a browser draws it. */
const PHOTO_B64 = SEED_JPEG_B64;
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
function mediaState(now = FIXTURE_NOW): CloudState {
  const st = telegramState(now);
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const tg = st.messages.messages.find((m) => m.message_id === "msg-104")!.customer;
  const item = (o: Partial<NonNullable<CloudMessage["media"]>[number]>) => ({ idx: 0, kind: "image", mime_type: "image/jpeg", size: 1_288_490, filename_redacted: null, state: "stored" as const, preview: false, preview_small: false, ...o });
  const msg = (id: string, minAgo: number, direction: string, kind: string, text: string | null, media: NonNullable<CloudMessage["media"]>, over: Partial<CloudMessage> = {}): CloudMessage => ({
    message_id: id, at: at(minAgo), direction, source: "live", channel: "telegram", customer: tg, kind, text_redacted: text, labels: [], state: direction === "in" ? "open" : "done",
    edited: false, deleted: false, sender: direction === "echo" ? "staff" : null, origin: null, dispatch_id: null, inquiry_id: null, inquiry_no: null, stage: null, media, ...over,
  });
  const extra = [
    msg(MEDIA_IDS.photo, 3, "in", "image", "engine bay, as asked", [item({ preview: true })], { labels: [{ label: "file.photo", source: "rules", confidence: 0.8 }] }),
    msg(MEDIA_IDS.pending, 7, "in", "image", null, [item({ size: 180_000, state: "pending" })]),
    msg(MEDIA_IDS.scan, 9, "in", "document", null, [item({ kind: "document", mime_type: "image/png", size: 2_400_000, filename_redacted: "[NAME] [NAME] passport.png", preview: true, preview_small: true })]),
    msg(MEDIA_IDS.big, 10, "in", "document", "price list", [item({ kind: "document", mime_type: "application/pdf", size: 25_000_000, filename_redacted: "price_list.pdf", state: "too_large" })]),
    msg(MEDIA_IDS.echo, 11, "echo", "image", null, [item({ size: 90_000, state: "skipped" })]),
    msg(MEDIA_IDS.bad, 12, "in", "image", null, [item({ size: 1000, preview: true })]),
    msg(MEDIA_IDS.gone, 13, "in", "image", null, [item({ size: 1000, preview: true })]),
    // kit 0.12.11 review: a button reply (WhatsApp's interactive / button kinds carry text) - its text alone in lists and the log
    msg("M-00000000000000b7", 14, "in", "interactive", "Yes, send the photos", [], { media: null }),
  ];
  return { ...st, messages: { ...st.messages, messages: [...extra, ...st.messages.messages] } };
}
/** The screen copies mediaState's messages name, as the VM writes them - a PNG said to be a JPEG for `bad`, none for `gone`. */
function putMediaCopies(gcs: MockGcs): void {
  const doc = (id: string, mime: string, data: string, w: number, h: number) => ({ v: 1, message_id: id, idx: 0, mime, w, h, data });
  gcs.put(`previews/${MEDIA_IDS.photo}/0.json`, doc(MEDIA_IDS.photo, "image/jpeg", PHOTO_B64, 4, 3));
  gcs.put(`previews/${MEDIA_IDS.scan}/0.json`, doc(MEDIA_IDS.scan, "image/png", PNG_1PX, 1, 1));
  gcs.put(`previews/${MEDIA_IDS.bad}/0.json`, doc(MEDIA_IDS.bad, "image/jpeg", PNG_1PX, 1, 1));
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
    message_id: id, at: at(minAgo), direction, source: "live", channel: "telegram", customer: tg, kind: "text", text_redacted: text, labels: [], state: direction === "in" ? "open" : "done", edited: false, deleted: false, sender, origin: null, ...over,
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
/* ── kit 0.10.0: the Telegram state with buyers linked - cus-1 (WhatsApp) to KZ.TEST BUYER by its number, cus-4
   (Telegram) to AE.EXAMPLE TRADING by the company account's contact, so their cards carry the whole number and
   Telegram id (Q91); deals with an ERP contract (a won deal and a dollar deal, each with a suggested stage) and one
   with contracts to link; Telegram drafts the sender took (queued · sending · sent · failed) and the company account's
   copy of the sent one (origin crm) ── */
const SENT_AT = "2026-10-11T02:45:00.000Z"; // 11:45 KST
function buyerState(opts: { telegramSend?: boolean } = {}, now = FIXTURE_NOW): CloudState {
  const st = telegramState(now);
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const send = opts.telegramSend === true;
  const link: Record<string, Partial<CloudCustomers["customers"][number]>> = {
    "cus-1": { buyer_code: KZ, buyer_how: "phone", phone_full: "+77000000101", buyer_in_erp: true },
    "cus-4": { buyer_code: AE, buyer_how: "tg_contact", tg_user_id: "7000001234", buyer_in_erp: true },
  };
  // stage hints: amount_krw is the ERP's figure; add_krw what a deal in won has not recorded yet (none for other currencies)
  const deals: CloudCustomers["deals"] = [
    ...st.customers.deals.map((d) =>
      d.deal_id === "D-0012" ? { ...d, erp_candidates: [{ no: "G9_20261005-1", kind: "contract" as const, date: "2026-10-05", model: "Kia Sorento", amount_krw: 25_000_000 }, { no: "G9_20260901-2", kind: "contract" as const, date: "2026-09-01", model: "Hyundai Tucson", amount_krw: 18_000_000 }] }
      : d.deal_id === "D-0009" ? { ...d, erp: erpDoc({ contract_no: "G9_20260712-1", received_krw: 3_000_000, unpaid_krw: 9_000_000, amount_krw: 12_000_000, date: "2026-07-12", models: ["Hyundai Tucson NX4"] }), stage_hint: { to: 7 as const, why: "입금 확인" as const, amount_krw: 3_000_000, add_krw: null, date: "2026-07-20" } }
      : d.deal_id === "D-0007" ? { ...d, erp: erpDoc({ contract_no: "G9_20260930-1", received_krw: 1_000_000, unpaid_krw: 14_000_000, amount_krw: 15_000_000, date: "2026-09-30", models: ["Hyundai Avante CN7"] }), stage_hint: { to: 7 as const, why: "입금 확인" as const, amount_krw: 1_000_000, add_krw: null, date: "2026-10-01" } }
      : d),
    {
      ...st.customers.deals[0]!, deal_id: "D-0015", customer_id: "cus-4", title: "Toyota Camry 2020", stage: 5, currency: "KRW", offer_amount: 21_000_000, pi_no: null, pi_amount: 21_000_000, terms: null, proposal: {}, updated_at: at(60), stage_at: at(60),
      erp: erpDoc({ contract_no: "G9_20260820-1", received_krw: 5_000_000, unpaid_krw: 16_000_000, amount_krw: 21_000_000, date: "2026-08-20", models: ["Toyota Camry"] }), erp_candidates: [],
      stage_hint: { to: 7, why: "입금 확인", amount_krw: 5_000_000, add_krw: 5_000_000, date: "2026-08-25" },
    },
  ];
  const tgDraft = (id: string, minAgo: number, body: string, over: Partial<CloudCustomers["dispatches"][number]>): CloudCustomers["dispatches"][number] => ({
    dispatch_id: id, customer_id: "cus-4", kind: "draft", status: "approved", created_at: at(minAgo), decided_at: at(minAgo - 1), decided_by: `apps-script:${OWNER}`, body, lots: 0, ...UNSENT, ...DISPATCH_011, ...over,
  });
  const tg = st.messages.messages.find((m) => m.message_id === "msg-104")!.customer;
  const echo: CloudMessage = { message_id: "msg-109", at: at(15), direction: "echo", source: "live", channel: "telegram", customer: tg, kind: "text", text_redacted: "The Camry is ready.", labels: [], state: "done", edited: false, deleted: false, sender: "staff", origin: "crm", dispatch_id: "draft-tg-01" };
  const buyers = syntheticBuyers(now);
  buyers.telegram.send_enabled = send;
  for (const b of buyers.buyers) {
    if (b.code === KZ) b.customers = [{ customer_id: "cus-1", channel: "whatsapp", how: "phone" }];
    if (b.code === AE) {
      b.customers = [{ customer_id: "cus-4", channel: "telegram", how: "tg_contact" }];
      b.telegram = { ...b.telegram!, customer_id: "cus-4", first_contact: false, lang: "ru" };
    }
  }
  return {
    ...st,
    messages: { ...st.messages, messages: [echo, ...st.messages.messages] },
    customers: {
      ...st.customers,
      channels: { telegram_send: send, whatsapp_send: false },
      customers: st.customers.customers.map((c) => ({ ...c, ...(link[c.customer_id] ?? {}) })),
      deals,
      dispatches: [
        tgDraft("draft-tg-04", 50, "Sorry, the price changed.", { send_state: "failed", send_error: "상대가 메시지를 받지 않습니다 (개인정보 설정)" }),
        tgDraft("draft-tg-03", 40, "The Camry leaves Incheon on Friday.", { send_state: "sending" }),
        tgDraft("draft-tg-02", 30, "Invoice attached.", { send_state: "queued" }),
        tgDraft("draft-tg-01", 20, "The Camry is ready.", { send_state: "sent", sent_at: SENT_AT }),
        ...st.customers.dispatches,
      ],
    },
    buyers,
  };
}
/* ── kit 0.12.0: state/templates.json (the active boilerplate types) and state/web_pages.json (the STUDIO pages linked to
   customers), typed against the bridge's CloudTemplates and CloudWebPages (cloud/templates.ts) and compared with its
   real export below. Synthetic texts and addresses only. ── */
type ScreenState = CloudState;
const PAGE_URL = "https://g9-promo.web.app/";
const PAGE_LIVE = "0123456789abcdef0123456789abcdef";
const PAGE_READY = "1123456789abcdef0123456789abcdef";
const PAGE_FAILED = "2123456789abcdef0123456789abcdef";
const PAGE_OLD = "3123456789abcdef0123456789abcdef";
const PAGE_BAD_URL = "4123456789abcdef0123456789abcdef";
const PAGE_WA = "5123456789abcdef0123456789abcdef";
const PAGE_BUILD = "6123456789abcdef0123456789abcdef";
const PAGE_QUEUED = "7123456789abcdef0123456789abcdef";
const TPL_VM_NOTE = "VM 이 ERP 값을 다시 읽어 만듭니다 — 보낼 글은 발송 승인 카드에 나온 글입니다";
function templatesFile(now = FIXTURE_NOW): CloudTemplates {
  // a variable as the register keeps it: its source and format from the catalogue (messages/templates.ts VARIABLES)
  const v = (name: string, required = true) => ({ name, source: VARIABLES[name]!.source, required, format: VARIABLES[name]!.format });
  const t = (type_id: string, name_ko: string, purpose: CloudTemplate["purpose"], ko: string, en: string, variables: CloudTemplate["variables"], version = 1): CloudTemplate => ({
    type_id, version, name_ko, purpose, langs: ["ko", "en"], bodies: { ko, en }, variables,
  });
  const erp = (...names: string[]) => names.map((n) => v(n));
  return {
    v: 1,
    generated_at: new Date(now.getTime() - 60_000).toISOString(),
    templates: [
      t("T01", "인사", "reply", "안녕하세요 {{buyer_name}} 님, {{company}} 입니다.", "Hello {{buyer_name}}, this is {{company}}.", [v("buyer_name"), v("company")]),
      t("T03", "P/I · 계약 진행 안내", "service", "{{buyer_name}} 님, {{model}} {{year}} (VIN …{{vin_last6}}) 계약 {{contract_no}} ({{doc_kind}}, {{contract_date}}) 을 진행합니다. {{company}}",
        "Dear {{buyer_name}}, contract {{contract_no}} ({{doc_kind}}, {{contract_date}}) for {{model}} {{year}} (VIN …{{vin_last6}}) is in progress. {{company}}",
        [v("buyer_name"), ...erp("contract_no", "doc_kind", "contract_date", "model", "year", "vin_last6"), v("company")]),
      t("T04", "송금 안내", "service", "{{buyer_name}} 님, 계약 {{contract_no}} 의 {{currency}} {{amount}} 을 아래 계좌로 보내 주세요: {{g9_bank}}",
        "Dear {{buyer_name}}, please transfer {{currency}} {{amount}} for contract {{contract_no}} to: {{g9_bank}}",
        [v("buyer_name"), ...erp("contract_no", "currency", "amount"), v("g9_bank")], 2),
      t("T08", "B/L · 선명 · ETA", "service", "{{buyer_name}} 님, {{model}} 선적: B/L {{bl_no}} · 선명 {{vessel}} · ETA {{eta}}",
        "Dear {{buyer_name}}, your {{model}} is on board: B/L {{bl_no}}, vessel {{vessel}}, ETA {{eta}}.",
        [v("buyer_name"), ...erp("model"), v("bl_no"), v("vessel"), v("eta")]),
      t("T11", "차량 사진 페이지 안내", "proposal", "{{buyer_name}} 님, 차량 사진은 이 페이지에서 보실 수 있습니다: {{page_url}}", "Dear {{buyer_name}}, the photos of the vehicles are on this page: {{page_url}}",
        [v("buyer_name"), v("page_url")]),
    ],
    erp_close_date: "2026-10-10",
    // G9's seller account as the screen gets it: the bank and the last four digits only (and its last change, if any)
    seller: { bank: "TEST BANK", account_last4: "0000", changed_at: null, previous_last4: null },
  };
}
function webPagesFile(now = FIXTURE_NOW): ScreenWebPages {
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  // kit 0.12.4: the pages here are public ones (STUDIO 0.2.x: the promo site's address) - the customer pages have their own test
  const page = (request_id: string, status: CloudWebPage["status"], minAgo: number, over: Partial<ScreenWebPage> = {}): ScreenWebPage => ({
    request_id, status, created_at: at(minAgo), updated_at: at(minAgo), steps: [{ type: "draft.request", at: at(minAgo) }], quiet_after: null, dispatches: [],
    released_at: null, live_url: null, vehicles: null, photos: null, dropped: null, failure: null, customers: ["cus-4"], sent_to: [], sendable: false, unsendable: null,
    audience: "public", page_url: null, expires_at: null, remove_at: null, removed_at: null, keep_days: null,
    // kit 0.12.11: no [사진 페이지 승인] request open, no automatic T11 link draft, no link draft waiting in 발송 승인
    approve_requested_at: null, approve_error: null, auto_link: null, link_pending: [], ...over,
  });
  // the chain as the VM's history holds it (kit 0.12.2): CRM's request, then STUDIO's answers
  const chain = (...steps: Array<[CloudWebPage["steps"][number]["type"], number]>) => steps.map(([type, minAgo]) => ({ type, at: at(minAgo) }));
  return {
    v: 1,
    generated_at: at(1),
    // a VM with customer pages on (sudo g9crm studio pages on); the kit's default (off) has its own test
    customer_pages: true,
    // kit 0.12.11: the dedicated address's [사진 페이지 승인] can go (the STUDIO 승인키 registered on the VM) - this screen has none
    studio_approve: { available: true, off: null, key: "registered" },
    pages: [
      page(PAGE_LIVE, "released", 1500, { released_at: at(1440), live_url: PAGE_URL, vehicles: 3, photos: 24, dropped: 2, sent_to: [], sendable: true }),
      page(PAGE_READY, "ready", 60, { vehicles: 2, photos: 16, dropped: 0, updated_at: at(31), steps: chain(["draft.request", 60], ["draft.started", 59], ["data.received", 52], ["draft.ready", 31]) }),
      page(PAGE_FAILED, "failed", 120, { failure: { stage: "data", code: "NO_PHOTOS" }, updated_at: at(100), steps: chain(["draft.request", 120], ["draft.started", 119], ["draft.failed", 100]) }),
      page(PAGE_OLD, "released", 30_000, { released_at: at(29_000), live_url: PAGE_URL, vehicles: 1, photos: 8, dropped: 0, sent_to: ["cus-4"], unsendable: "old" }),
      // an address the VM would never write: the screen's own check keeps it from becoming a link
      page(PAGE_BAD_URL, "released", 200, { released_at: at(190), live_url: `javascript:window.__xss=7//<img src=x onerror="window.__xss=8">`, vehicles: 1, photos: 4, dropped: 0, sendable: true }),
      page(PAGE_WA, "released", 300, { released_at: at(290), live_url: PAGE_URL, vehicles: 1, photos: 6, dropped: 0, customers: ["cus-1"], sendable: true }),
    ],
  };
}
/**
 * state/photo_info.json (kit 0.12.3): the VM can ask the collector (available) and the requests of the last hour, newest first;
 * kit 0.12.4: `thumbs` when given (a VM before 0.12.4 writes none)
 */
function photoInfoFile(requests: PhotoInfoRequest[] = [], available = true, now = FIXTURE_NOW, off: string | null = null, thumbs?: PhotoInfoFile["thumbs"]): PhotoInfoFile {
  return { v: 1, generated_at: new Date(now.getTime() - 60_000).toISOString(), available, off: available ? null : off, requests, ...(thumbs ? { thumbs } : {}) };
}
/** A photos.ready vehicle as photo_info.json carries it: answered, with its auction photos extracted, unless `over` says otherwise. */
function photoVehicle(stockId: string, over: Partial<PhotoInfoVehicle> = {}): PhotoInfoVehicle {
  return {
    stockId, site: "kcar", lots: [{ site: "kcar", photos: 30 }], auction: { sourcePhotos: 30, extracted: true, extractedPhotos: 24, extractedOn: "2026-10-10" }, g9: { photos: 6, masked: 2, cover: true },
    usable: { required: 20, notRequired: 30 }, excluded: null, ...over,
  };
}
/*
 * kit 0.12.0 on the screen: buyerState with Telegram sending on and the two new files; cus-5, a Telegram customer nobody
 * has written to or heard from (first_contact, language ko); AE.EXAMPLE TRADING (cus-4's buyer) with eleven contracts
 * (the picker takes ten); approval cards for a T04 송금 안내 with the G9 account in it, an edited T11 page link to cus-5,
 * and the vehicle proposal dsp-0001 with a K Car, a lot without VIS, a KOLON and an 오토벨 lot (dsp-0002: KOLON only);
 * customers.json dispatches with and without their template.
 */
const T04_BODY = "Dear EXAMPLE TRADING, please transfer USD 15,500.00 for contract G9_20260820-1 to: TEST BANK · 000-000-000000 · G9 AUTO TRADERS";
const T11_BODY = `Dear Nodir, the photos of the vehicles are on this page: ${PAGE_URL} - edited`;
function kit012State(now = FIXTURE_NOW): ScreenState {
  const st = buyerState({ telegramSend: true }, now);
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const cus5 = { customer_id: "cus-5", name: "Nodir", phone_last4: null, tg_last4: "5555", lang: "ko", channel: "telegram" };
  const ae = st.buyers.buyers.find((b) => b.code === AE)!;
  const base = ae.contracts[0]!;
  ae.contracts = [base, ...Array.from({ length: 10 }, (_, i) => ({ ...base, vid: `v-21${i}`, no: `G9_20260901-${i + 2}`, vin_tail: `E${String(70000 + i)}`, status: "완납" as const }))];
  const [offer1, offer2] = st.approvals.pending.filter((p) => p.kind === "offer");
  const lot = (no: number, vis: string | null, house: string | null) => ({ ...offer1!.items[0]!, no, vis, house });
  const tplCard = (dispatch_id: string, minAgo: number, customer: typeof cus5 | (typeof st.approvals.pending)[number]["customer"], body: string, over: Record<string, unknown>) => ({
    dispatch_id, kind: "draft" as const, created_at: at(minAgo), currency: null, recipients: 1, customer, inquiry_text_redacted: null, body, notes: [], items: [], ...CARD_011, ...over,
  });
  const cus4 = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0003")!.customer;
  return {
    ...st,
    approvals: {
      ...st.approvals,
      pending: [
        tplCard("draft-tpl-04", 3, cus4, T04_BODY, { subject: "송금 안내", account_included: true, template: { type_id: "T04", version: 2, name_ko: "송금 안내", lang: "en", purpose: "service", edited: false, erp_close_date: "2026-10-10" } }),
        tplCard("draft-tpl-11", 2, cus5, T11_BODY, { subject: "차량 사진 페이지 안내", first_contact: true, web_page: { live_url: PAGE_URL }, template: { type_id: "T11", version: 1, name_ko: "차량 사진 페이지 안내", lang: "en", purpose: "proposal", edited: true, erp_close_date: null } }),
        // the two vehicle proposals go to Telegram customers here: [사진 페이지 요청] is a Telegram customer's only
        ...st.approvals.pending.map((p) =>
          p === offer1 ? { ...p, customer: { ...p.customer!, channel: "telegram" }, items: [...p.items, lot(3, "KB000003", "KOLON(오토허브) · 1395회 · 1001"), lot(4, "GL000004", "글로비스(오토벨) · 1135회 · 2001")] }
          : p === offer2 ? { ...p, customer: { ...p.customer!, channel: "telegram" }, items: p.items.map((it) => ({ ...it, house: "KOLON(오토허브) · 1396회 · 1002" })) }
          : p),
      ],
    } as CloudApprovals,
    customers: {
      ...st.customers,
      customers: [...st.customers.customers, { ...cus5, country: "UZ", quote_currency: null, since: "2026-10-10T00:00:00.000Z", last_in_at: null, consent: null, counts: { in: 0, out: 0, echo: 0, open: 0, inquiries: 0, dispatches: 1 }, last_at: at(2), ...UNLINKED, first_contact: true, profile_name: null }],
      dispatches: [
        { dispatch_id: "draft-tpl-04", customer_id: "cus-4", kind: "draft", status: "pending_approval", created_at: at(3), decided_at: null, decided_by: null, body: T04_BODY, lots: 0, ...UNSENT, ...DISPATCH_011 },
        { dispatch_id: "draft-tpl-03", customer_id: "cus-4", kind: "draft", status: "approved", created_at: at(25), decided_at: at(24), decided_by: `apps-script:${OWNER}`, body: "Dear EXAMPLE TRADING, contract G9_20260820-1 is in progress.", lots: 0,
          ...UNSENT, send_state: "sent", sent_at: SENT_AT, template: { type_id: "T03", version: 1, name_ko: "P/I · 계약 진행 안내", lang: "en", purpose: "service" }, web_page: null, web_post: false },
        { dispatch_id: "draft-tpl-11", customer_id: "cus-5", kind: "draft", status: "pending_approval", created_at: at(2), decided_at: null, decided_by: null, body: T11_BODY, lots: 0, ...UNSENT, ...DISPATCH_011 },
        ...st.customers.dispatches,
      ],
    } as CloudCustomers,
    templates: templatesFile(now),
    web_pages: webPagesFile(now),
  };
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
function seed(gcs: MockGcs, st: ScreenState = syntheticState()): void {
  gcs.put("state/summary.json", st.summary);
  gcs.put("state/messages.json", st.messages);
  gcs.put("state/approvals.json", st.approvals);
  gcs.put("state/inquiries.json", st.inquiries);
  gcs.put("state/customers.json", st.customers);
  gcs.put("state/buyers.json", st.buyers);
  // kit 0.12.0: only when the state has them (a VM before 0.12.0 writes neither)
  if (st.templates) gcs.put("state/templates.json", st.templates);
  if (st.web_pages) gcs.put("state/web_pages.json", st.web_pages);
  // kit 0.12.3: likewise photo_info.json; kit 0.12.4: photo_picks.json
  if (st.photo_info) gcs.put("state/photo_info.json", st.photo_info);
  if (st.photo_picks) gcs.put("state/photo_picks.json", st.photo_picks);
  // kit 0.12.5: marks.json
  if (st.marks) gcs.put("state/marks.json", st.marks);
}
/* ── kit 0.12.4 fixtures: thumbnail jobs, their packs, saved picks (synthetic: VIS like AB123456, tiny JPEG bytes FF D8 FF … FF D9) ── */
/** A tiny synthetic JPEG (FF D8 FF … FF D9 - not a real picture) as base64; n makes each one different. */
const tinyJpeg = (n: number): string => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, n & 0xff, (n >> 8) & 0xff, 0xff, 0xd9]).toString("base64");
/** a, a + 1, …, b */
const range = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);
/**
 * A car of a thumbnail job: its lots (in the answer's order) with the photos' idx, every photo ok unless `states` says
 * otherwise, packs of `per` photos (ready unless left out of `ready`).
 */
function jobVehicle(vis: string, lots: Array<{ site: ThumbSite; idx: number[] }>, o: { states?: Record<number, ThumbPhotoState>; ready?: number[]; per?: number; total?: number } = {}): ThumbJobVehicle {
  const photos = lots.flatMap((l, i) => l.idx.map((idx) => ({ idx, lot_no: i + 1, state: o.states?.[idx] ?? ("ok" as ThumbPhotoState) })));
  const per = o.per ?? 12;
  const packs: ThumbJobVehicle["packs"] = [];
  for (let i = 0; i < photos.length; i += per) packs.push({ k: packs.length + 1, idx: photos.slice(i, i + per).map((p) => p.idx), ready: o.ready ? o.ready.includes(packs.length + 1) : true });
  const total = o.total ?? photos.length;
  return { vis, lots: lots.map((l, i) => ({ lot_no: i + 1, site: l.site, photos: l.idx.length })), shown: photos.length, total, capped: total > photos.length, photos, packs };
}
function thumbJobFile(job: string, vehicles: ThumbJobVehicle[], over: Partial<ThumbJobFile> = {}): ThumbJobFile {
  const photos = vehicles.flatMap((v) => v.photos);
  return {
    v: 1, generated_at: FIXTURE_NOW.toISOString(), job, customer_id: "cus-1", dispatch_id: "dsp-0001", state: "done", error: null, created_at: FIXTURE_NOW.toISOString(),
    expires_at: new Date(FIXTURE_NOW.getTime() + 86_400_000).toISOString(),
    progress: { photos: photos.length, done: photos.filter((p) => p.state !== "queued").length, failed: photos.filter((p) => p.state !== "ok" && p.state !== "queued").length,
      packs: vehicles.reduce((s, v) => s + v.packs.length, 0), packs_ready: vehicles.reduce((s, v) => s + v.packs.filter((p) => p.ready).length, 0) },
    vehicles, ...over,
  };
}
/** The packs of a car as the fetcher writes them: an ok photo's data, another photo's error (only the packs in `only`). */
function putPacks(gcs: MockGcs, job: string, v: ThumbJobVehicle, only?: number[]): void {
  for (const pk of v.packs) {
    if (only && !only.includes(pk.k)) continue;
    const pack: ThumbPackFile = { v: 1, job, vis: v.vis, k: pk.k, photos: pk.idx.map((idx) => {
      const p = v.photos.find((x) => x.idx === idx)!;
      return p.state === "ok" || p.state === "queued" ? { idx, lot_no: p.lot_no, data: tinyJpeg(idx) } : { idx, lot_no: p.lot_no, error: p.state };
    }) };
    gcs.put(`thumbs/${job}/${v.vis}/${pk.k}.json`, pack);
  }
}
/** state/photo_picks.json (kit 0.12.4): the VM can send photos.extract, the saves of the last 7 days. */
function photoPicksFile(picks: PhotoPick[] = [], available = true, off: string | null = null): PhotoPicksFile {
  return { v: 1, generated_at: FIXTURE_NOW.toISOString(), available, off: available ? null : off, picks };
}
/* ── kit 0.12.5 fixtures: AAA 추적 (synthetic VIS only - letters A-H J-N P R-Z and digits) ── */
/** The VIS of inq-0001's hits that have one, in the hits' order (a tenth hit has none). */
const MARK_VIS = ["KA123456", "KB200001", "KC300002", "KD400003", "KE500004", "KF600005", "KG700006", "KH800007", "KJ900008"];
/** cus-1's inquiries no longer in inquiries.json (older than its 14 days): one with a car tracked, one whose deal ended. */
const Q_OLD = "Q-20261001093000-a1b2c3";
const Q_DONE = "Q-20260915080000-d4e5f6";
const MQ_VM_OLD = "MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.5 키트로 bootstrap.sh 를 다시 실행하세요";
/**
 * state/marks.json (build spec §4): the VM can send mark requests; inq-0001 (cus-1) with a car in every state - KA123456
 * tracked since a vehicle proposal was approved, with the collector's four kinds of events (given oldest first: the
 * screen puts the newest first) and a hammer price - its last two requests answered; Q_OLD with a car tracked and a result
 * without a hammer price; Q_DONE cleared when the customer's deal ended; another customer's inquiry.
 */
function marksFile(over: Partial<CloudMarks> = {}, now = FIXTURE_NOW): CloudMarks {
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const car = (vis: string | null, status: CloudMarkCar["status"], o: Partial<CloudMarkCar> = {}): CloudMarkCar => ({
    vis, house: "K Car", status, active: false, source: "screen", since: null, until: null, ended: null, events: [], ...o,
  });
  const ev = (kind: CloudTrackEvent["kind"], minAgo: number, o: Partial<CloudTrackEvent> = {}): CloudTrackEvent => ({
    kind, at: at(minAgo), lot: null, history: null, price: null, result: null, other: null, expired: null, ...o,
  });
  const req = (kind: "set" | "clear" | "list", minAgo: number, o: Partial<CloudMarkInquiry["requests"][number]> = {}): CloudMarkInquiry["requests"][number] => ({
    kind, source: "screen", dispatch_id: null, screen_request: null, at: at(minAgo), sent: true, answered_at: at(minAgo - 1), error: null, ...o,
  });
  const relistLot = { date: "2026-10-14", site: "kcar" as const, venue: "안성", lane: "", no: "12", maker: "현대", name: "쏘나타 DN8", year: 2019, km: 64000, start_manwon: 2350 };
  return {
    v: 1,
    generated_at: at(1),
    available: true,
    off: null,
    inquiries: [
      {
        inquiry_id: "inq-0001", customer_id: "cus-1", active: 1,
        requests: [req("list", 3), req("set", 30, { screen_request: "a".repeat(32) }), req("set", 120, { source: "dispatch", dispatch_id: "dsp-0000" })],
        cars: [
          car("KA123456", "marked", { active: true, source: "dispatch", since: at(119), events: [
            ev("RELIST", 25, { lot: relistLot, history: `10/06 K Car 안성 유찰 2,450 · 09/29 오토벨 1134 유찰 2,550 ${XSS_NAME}` }),
            ev("PRICE_CHANGE", 20, { lot: relistLot, price: { old_manwon: 2350, new_manwon: 2250 } }),
            ev("RESULT", 10, { lot: relistLot, result: { status: "낙찰", hammer_manwon: 2410, reason: null } }),
            ev("CROSS_LIST", 5, { other: `10/14 오토벨 분당 A-3001 ${XSS_NAME}` }),
          ] }),
          car("KB200001", "requested"),
          car("KC300002", "marked", { since: at(30_000), until: at(100), ended: "expired", events: [ev("EXPIRED", 100, { expired: { days: 14, last_date: "2026-09-27" } })] }),
          car("KD400003", "marked", { since: at(3000), until: at(200), ended: "cleared" }),
          car("KE500004", "unmarked", { since: at(3000), until: at(300), ended: "unmarked" }),
          car("KF600005", "unknown_lot"),
          car("KG700006", "no_identity", { house: "KOLON" }),
          car("KH800007", "refused"),
        ],
      },
      {
        inquiry_id: Q_OLD, customer_id: "cus-1", active: 1,
        requests: [req("set", 14_000, { source: "dispatch", dispatch_id: "dsp-0009" })],
        cars: [car("LA123456", "already", { active: true, house: "오토벨", source: "dispatch", since: at(14_000), events: [ev("RESULT", 3000, { result: { status: "유찰", hammer_manwon: null, reason: "희망가 미달" } })] })],
      },
      {
        inquiry_id: Q_DONE, customer_id: "cus-1", active: 0,
        requests: [req("clear", 20_000, { source: "deal_end" }), req("set", 36_000, { source: "dispatch", dispatch_id: "dsp-0005" })],
        // MB000002: still asked for when the deal's end cleared the inquiry - the VM keeps its status, ended cleared
        cars: [car("MA000001", "marked", { source: "dispatch", since: at(36_000), until: at(20_000), ended: "cleared" }), car("MB000002", "requested", { source: "dispatch", until: at(20_000), ended: "cleared" })],
      },
      { inquiry_id: "inq-0002", customer_id: "cus-4", active: 1, requests: [req("set", 50)], cars: [car("NA000001", "marked", { active: true, since: at(49) })] },
    ],
    ...over,
  };
}
/**
 * The n-th hit of inq-0001's stored MQ search (the CRM's decision on it as the screen shows it): no rank - a stored search
 * keeps no order; a live dry run's hit has one (`rank`).
 */
function markHit(n: number, vis: string | null, rank: number | null = null): CloudHit {
  return {
    rank, group: "현대 쏘나타 › DN8 · LPG A/T", clusters: [], details: "현대 쏘나타 DN8 · 2019년식 · 64,000 km · LPG · 자동", vis, house: `K Car · 1004회 · ${1000 + n}`, auction_date: "2026-10-14",
    state: "예정 D-3 · 13:00 개시", score: "0.700", checks: [], judgment: null, decision: n === 1 ? "추천 1" : "추천 순위 밖", picked: n === 1, offer_price: null, currency: null, internal_price: null, internal_price_basis: null,
  };
}
/**
 * The synthetic state with inq-0001 (cus-1, WhatsApp) searched over MQ - ten hits, the last without a VIS - an inquiry with no
 * customer and the same hits (nothing to mark), and marks.json unless `marks` is null (a VM before kit 0.12.5).
 */
function markState(marks: CloudMarks | null = marksFile(), now = FIXTURE_NOW): ScreenState {
  const st = syntheticState(now);
  const hits = [...MARK_VIS.map((v, i) => markHit(i + 1, v)), markHit(10, null)];
  const inq = st.inquiries.inquiries.find((e) => e.id === "inq-0001")!;
  inq.search = { ...inq.search, at: new Date(now.getTime() - 35 * 60_000).toISOString(), backend: "mq", note: "AAA 검색 (X2 → X3)", aaa_date: "2026-10-11", x2_request: null, outcome: null, hits_total: 10, picks: 1, excluded: 0, hits };
  st.inquiries.inquiries.push({ ...inq, id: "inq-0003", at: new Date(now.getTime() - 50 * 60_000).toISOString(), source: "import", customer: null });
  return { ...st, ...(marks ? { marks } : {}) };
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
    expect(CODE).toContain("var GS_VERSION = 'crm-0.12.11';");
    const ctx = loadCode(new MockGcs());
    expect(plain(ctx.MESSAGE_LABELS)).toEqual([...MESSAGE_LABELS]);
    expect(plain(ctx.REQUEST_KINDS)).toEqual(["DISPATCH_APPROVE", "DISPATCH_REJECT", "MESSAGE_RELABEL", "MESSAGE_STATE", "MESSAGE_STAGE", "INQUIRY_TEST", "DEAL_CREATE", "DEAL_STAGE", "DEAL_EDIT", "CUSTOMER_NOTE", "MESSAGE_DRAFT",
      "BUYER_LINK", "BUYER_UNLINK", "TG_CONTACT_LINK", "TG_CONTACT_DISMISS", "BUYER_TG_DRAFT", "ERP_SYNC", "DEAL_ERP_LINK", "TEMPLATE_DRAFT", "STUDIO_REQUEST", "STUDIO_PHOTOS",
      "STUDIO_THUMBS", "STUDIO_PICKS", "MARK_SET", "MARK_CLEAR", "MARK_LIST", "INQUIRY_SEARCH", "PROPOSAL_DRAFT", "SEARCH_THUMBS", "DISPATCH_CANCEL", "STUDIO_APPROVE"]);
    // kit 0.12.6 review: the old-screen refusal of DEAL_STAGE · DEAL_CREATE is the VM's, word for word
    expect(ctx.STAGE_TABLE_OLD).toBe(STAGE_TABLE_OLD);
    // kit 0.12.9: a deal from an inquiry only, the 견적 from the ERP - the VM's refusals, word for word, and the screen's
    expect(ctx.DEAL_NEEDS_INQUIRY).toBe(DEAL_NEEDS_INQUIRY);
    expect(ctx.PI_FROM_ERP).toBe(PI_FROM_ERP);
    expect(plain(ctx.PI_FIELDS)).toEqual([...PI_FIELDS]);
    expect(INDEX).toContain(`var DEAL_NEEDS_INQUIRY = '${DEAL_NEEDS_INQUIRY}';`);
    expect(INDEX).toContain(`var PI_FROM_ERP = '${PI_FROM_ERP}';`);
    expect(plain(ctx.STATE_FILES)).toMatchObject({ buyers: "state/buyers.json", templates: "state/templates.json", web_pages: "state/web_pages.json", photo_info: "state/photo_info.json",
      photo_picks: "state/photo_picks.json", marks: "state/marks.json" });
    // the screen's rules are Code.gs's: the characters never sent, the VIS shape, the B/L shape, the vessel's length
    for (const name of ["INVISIBLE_RE", "VIS_RE", "BL_NO_RE"]) expect(INDEX, name).toContain(`var ${name} = ${String(ctx[name])};`);
    // kit 0.12.0 (SECURITY-1 · SENDING-4): the characters never sent are the VM's set, code point for code point - every
    // format character and the blank ones (CGJ, Hangul fillers, Khmer vowels, Mongolian selectors, Braille blank)
    const invisible = ctx.INVISIBLE_RE as RegExp;
    const differ: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp += 1) {
      const ch = String.fromCodePoint(cp);
      if (invisible.test(ch) !== hasInvisible(ch)) differ.push(cp.toString(16));
    }
    expect(differ).toEqual([]);
    for (const cp of [0x34f, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x180b, 0x180c, 0x180d, 0x180f, 0x2800, 0x3164, 0xffa0, 0xad, 0x200b, 0x202e, 0xfeff]) expect(invisible.test(String.fromCodePoint(cp)), cp.toString(16)).toBe(true);
    for (const s of ["Thanks 👍🏻 ✔️ 1️⃣", "안녕하세요 — Привет مرحبا", "000-000-000000"]) expect(invisible.test(s), s).toBe(false);
    // the disabled [사진 페이지 요청] says what the VM says when customer pages are off (STUDIO_CUSTOMER_PAGES) - kit 0.12.4's
    // fixed texts (STUDIO 0.3.0 · web kit 0.1.10 · collector v7.12.18; photo info and thumbnails work while off)
    expect(INDEX).toContain(`var PAGES_OFF = '${PAGES_OFF}';`);
    expect(INDEX).toContain(`var STUDIO_VIS_MAX = ${String(ctx.MAX_STUDIO_VIS)};`);
    expect(INDEX).toContain(`var PAGES_APPROVE_OFF = '${PAGES_APPROVE_OFF}';`);
    expect(INDEX).toContain(`var NO_PAGES_OFF = '${NO_PAGES_OFF}';`);
    // kit 0.12.4: the thumbnail texts and the screen's limits are Code.gs's (= the VM's)
    expect(INDEX).toContain(`var THUMBS_OFF = '${THUMBS_OFF}';`);
    expect(INDEX).toContain(`var PICKS_UNSUPPORTED = '${PICKS_UNSUPPORTED}';`);
    expect(INDEX).toContain(`var THUMB_VIS_MAX = ${String(ctx.MAX_THUMB_VIS)};`);
    expect(INDEX).toContain(`var PICK_MAX = ${String(ctx.MAX_PICKS_PER_CAR)};`);
    expect(INDEX).toContain(`var PICK_TOTAL_MAX = ${String(ctx.MAX_PICK_PHOTOS)};`);
    expect(INDEX).toContain(`var PICK_VIS_MAX = ${String(ctx.MAX_PICK_VIS)};`);
    expect(INDEX).toContain(`var THUMB_IDX_MAX = ${String(ctx.MAX_THUMB_IDX)};`);
    expect(INDEX).toContain(`var THUMB_JOB_RE = ${String(ctx.THUMB_JOB_RE)};`);
    expect([ctx.MAX_THUMB_VIS, ctx.MAX_PICK_VIS, ctx.MAX_PICKS_PER_CAR, ctx.MAX_PICK_PHOTOS, ctx.MAX_THUMB_IDX]).toEqual([10, 50, 24, 300, 48]);
    expect(INDEX).toContain(`var VESSEL_MAX = ${String(ctx.MAX_VESSEL_CHARS)};`);
    expect(INDEX).toContain(`var MAX_ERP_ROWS = ${String(ctx.MAX_ERP_VIDS)};`);
    expect(INDEX).toContain(`var WEB_DRAFT_RE = ${String(ctx.WEB_DRAFT_ID_RE)};`);
    expect(INDEX).toContain(`var TPL_ID_RE = ${String(ctx.TEMPLATE_ID_RE)};`);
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
    for (const s of ["crm-0.12.11", EXEC_URL, BUCKET, "연결됨", "state/summary.json", "state/messages.json", "state/approvals.json", "state/inquiries.json", "state/customers.json", "state/buyers.json",
      "state/templates.json", "state/web_pages.json", "state/photo_info.json", "state/photo_picks.json", "state/marks.json", "0.5.0", "처리 대기 요청: <b>1</b>건", "내부 매입 검토용 — 외부 공유 금지",
      "썸네일 읽기: 썸네일 작업 없음"]) expect(diag.content, s).toContain(s);
    expect(diag.content).not.toContain("BUCKET 을 설치 때"); // bucket was set
    // kit 0.12.5: marks.json is listed - '없음' on a VM before 0.12.5, its time once there
    expect(diag.content).toMatch(/<td>state\/marks\.json<\/td><td>없음<\/td>/u);
    gcs.put("state/marks.json", marksFile());
    expect(gs.doGet({ parameter: { diag: "" } }).content).toMatch(/<td>state\/marks\.json<\/td><td>\d{4}-\d{2}-\d{2}T[^<]+<\/td><td>2026-10-11T02:59:00\.000Z<\/td>/u);
    // kit 0.12.4: the thumbnail jobs the VM uploaded (state/thumbs/) - the place getThumbs reads
    gcs.put(`state/thumbs/${"0a".repeat(16)}.json`, { v: 1 });
    gcs.put(`state/thumbs/${"0b".repeat(16)}.json`, { v: 1 });
    expect(gs.doGet({ parameter: { diag: "" } }).content).toMatch(/썸네일 읽기: 작업 2건 · 최근 \d{4}-\d{2}-\d{2}T/u);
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
    for (const f of [() => gs.getState({}), () => gs.submitRequest({ kind: "INQUIRY_TEST", text: "쏘렌토 디젤 2016" }), () => gs.requestResult("a".repeat(32)), () => gs.getTest("a".repeat(32)),
      () => gs.getThumbs("a".repeat(32)), () => gs.getThumbPack("a".repeat(32), "LA123456", 1)]) {
      expect(f).toThrow(/BUCKET 을 설치 때 나온 버킷 이름\(예: g9-crm-data-g9auto\)/);
    }
    expect(gcs.log.length).toBe(calls);
  });

  it("getState reads the three state files with the OAuth token and sends only what changed", () => {
    const st = { ...syntheticState(), templates: templatesFile(), web_pages: webPagesFile(), photo_info: photoInfoFile() };
    seed(gcs, st);
    const first = plain(gs.getState());
    expect(first.summary).toEqual(st.summary);
    expect(first.messages).toEqual(st.messages);
    expect(first.approvals).toEqual(st.approvals);
    expect(first.inquiries).toEqual(st.inquiries);
    expect(first.customers).toEqual(st.customers);
    expect(first.buyers).toEqual(st.buyers);
    expect(first.templates).toEqual(st.templates);
    expect(first.web_pages).toEqual(st.web_pages);
    expect(first.photo_info).toEqual(st.photo_info);
    expect(first.account).toBe(OWNER);
    expect(first.gs_version).toBe("crm-0.12.11");
    expect(first.bucket).toBe(BUCKET);
    expect(first.unchanged).toEqual([]);
    const files = first.files as Record<string, { generation: string; updated: string; size: number }>;
    expect(Object.keys(files).sort()).toEqual(["approvals", "buyers", "customers", "inquiries", "marks", "messages", "photo_info", "photo_picks", "summary", "templates", "web_pages"]);
    expect([first.photo_picks, files.photo_picks]).toEqual([null, null]); // a VM before kit 0.12.4
    expect([first.marks, files.marks]).toEqual([null, null]); // a VM before kit 0.12.5
    // the screen sends back the generations it holds: nothing is downloaded again
    const have = { summary: files.summary!.generation, messages: files.messages!.generation, approvals: files.approvals!.generation, inquiries: files.inquiries!.generation, customers: files.customers!.generation,
      buyers: files.buyers!.generation, templates: files.templates!.generation, web_pages: files.web_pages!.generation, photo_info: files.photo_info!.generation };
    const before = gcs.log.length;
    const second = plain(gs.getState(have));
    expect(second.unchanged).toEqual(["summary", "messages", "approvals", "inquiries", "customers", "buyers", "templates", "web_pages", "photo_info"]);
    expect([second.summary, second.messages, second.approvals, second.inquiries, second.customers, second.buyers, second.templates, second.web_pages, second.photo_info]).toEqual([null, null, null, null, null, null, null, null, null]);
    expect(gcs.log.slice(before).filter((l) => l.path.includes("alt=media"))).toHaveLength(0);
    // one file changes on the VM: only that one comes back
    gcs.put("state/approvals.json", { ...st.approvals, pending: [] });
    const third = plain(gs.getState(have));
    expect(third.unchanged).toEqual(["summary", "messages", "inquiries", "customers", "buyers", "templates", "web_pages", "photo_info"]);
    expect((third.approvals as { pending: unknown[] }).pending).toEqual([]);
    // a new inquiries.json (a test answered on the VM) comes back alone
    gcs.put("state/inquiries.json", { ...st.inquiries, inquiries: st.inquiries.inquiries.slice(1) });
    const fourth = plain(gs.getState({ ...have, approvals: (third.files as Record<string, { generation: string }>).approvals!.generation }));
    expect(fourth.unchanged).toEqual(["summary", "messages", "approvals", "customers", "buyers", "templates", "web_pages", "photo_info"]);
    expect((fourth.inquiries as CloudInquiries).inquiries.map((e) => e.id)).toEqual(["inq-0001"]);
    // buyers.json (kit 0.10.0) changes alone after an ERP import; a VM before 0.10.0 has none: null, nothing to keep
    gcs.put("state/buyers.json", { ...st.buyers, buyers: st.buyers.buyers.slice(0, 1) });
    const fifth = plain(gs.getState(have));
    expect(fifth.unchanged).toEqual(["summary", "messages", "customers", "templates", "web_pages", "photo_info"]);
    expect((fifth.buyers as CloudBuyers).buyers.map((b) => b.code)).toEqual([KZ]);
    gcs.objects.delete("state/buyers.json");
    const sixth = plain(gs.getState(have));
    expect([sixth.buyers, (sixth.files as Record<string, unknown>).buyers]).toEqual([null, null]);
    expect(sixth.unchanged).not.toContain("buyers");
    // templates.json and web_pages.json (kit 0.12.0) the same way: a new type approved comes back alone; a VM before 0.12.0 has neither
    gcs.put("state/templates.json", { ...st.templates, templates: st.templates.templates.slice(0, 1) });
    const seventh = plain(gs.getState(have));
    expect(seventh.unchanged).toEqual(["summary", "messages", "customers", "web_pages", "photo_info"]);
    expect((seventh.templates as { templates: Array<{ type_id: string }> }).templates.map((t) => t.type_id)).toEqual(["T01"]);
    gcs.objects.delete("state/templates.json");
    gcs.objects.delete("state/web_pages.json");
    const eighth = plain(gs.getState(have));
    expect([eighth.templates, eighth.web_pages, (eighth.files as Record<string, unknown>).templates, (eighth.files as Record<string, unknown>).web_pages]).toEqual([null, null, null, null]);
    // photo_info.json (kit 0.12.3): the collector's answer comes back alone; a VM before 0.12.3 has none
    gcs.put("state/photo_info.json", photoInfoFile([], false));
    const ninth = plain(gs.getState(have));
    expect(ninth.unchanged).toEqual(["summary", "messages", "customers"]);
    expect(ninth.photo_info).toMatchObject({ v: 1, available: false, requests: [] });
    gcs.objects.delete("state/photo_info.json");
    const tenth = plain(gs.getState(have));
    expect([tenth.photo_info, (tenth.files as Record<string, unknown>).photo_info]).toEqual([null, null]);
    // photo_picks.json (kit 0.12.4) the same way: it comes back, then alone stays as it is
    gcs.put("state/photo_picks.json", photoPicksFile());
    const eleventh = plain(gs.getState(have));
    expect(eleventh.photo_picks).toEqual(photoPicksFile());
    const picksGen = (eleventh.files as Record<string, { generation: string }>).photo_picks!.generation;
    const twelfth = plain(gs.getState({ ...have, photo_picks: picksGen }));
    expect(twelfth.unchanged).toEqual(["summary", "messages", "customers", "photo_picks"]);
    expect(twelfth.photo_picks).toBeNull();
    // marks.json (kit 0.12.5) the same way: it comes back, then alone stays as it is; gone again (a VM rolled back): null
    gcs.put("state/marks.json", marksFile());
    const thirteenth = plain(gs.getState({ ...have, photo_picks: picksGen }));
    expect(thirteenth.unchanged).toEqual(["summary", "messages", "customers", "photo_picks"]);
    expect(thirteenth.marks).toEqual(marksFile());
    const marksGen = (thirteenth.files as Record<string, { generation: string }>).marks!.generation;
    const fourteenth = plain(gs.getState({ ...have, photo_picks: picksGen, marks: marksGen }));
    expect(fourteenth.unchanged).toEqual(["summary", "messages", "customers", "photo_picks", "marks"]);
    expect(fourteenth.marks).toBeNull();
    gcs.objects.delete("state/marks.json");
    const fifteenth = plain(gs.getState({ ...have, photo_picks: picksGen, marks: marksGen }));
    expect([fifteenth.marks, (fifteenth.files as Record<string, unknown>).marks]).toEqual([null, null]);
    expect(fifteenth.unchanged).not.toContain("marks");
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
    const have = { summary: files.summary!.generation, messages: files.messages!.generation, approvals: files.approvals!.generation, inquiries: files.inquiries!.generation, customers: files.customers!.generation, buyers: files.buyers!.generation };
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
    expect(second.unchanged).toEqual(["summary", "messages", "inquiries", "customers", "buyers", "approvals"]);
    expect(second.approvals).toBeNull();
    expect(second.errors).toEqual({});
    expect((second.files as Record<string, unknown>).approvals).not.toBeNull();
    // a failed read (5xx) also keeps it, with an error to show
    gcs.handle = (method, url, headers, body) => (url.includes("alt=media") ? { status: 503, body: "busy" } : handle(method, url, headers, body));
    const third = plain(gs.getState(have));
    expect(third.unchanged).toEqual(["summary", "messages", "inquiries", "customers", "buyers", "approvals"]);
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
    expect(req).toMatchObject({ schema_version: 1, id, kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", actor: OWNER, gs_version: "crm-0.12.11" });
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
    // the same kinds in the same order and the same state files: the kit 0.12.4 test below (STUDIO_THUMBS · STUDIO_PICKS · photo_picks.json)
    expect(gs.MAX_NOTE_CHARS).toBe(MAX_NOTE_CHARS);
    expect(INDEX).toContain(`var NOTE_MAX = ${MAX_NOTE_CHARS};`);
    // kit 0.12.0: the screen's limits and patterns are the VM's (types, languages, ERP rows, typed values, pages, VIS)
    expect(String(gs.TEMPLATE_ID_RE)).toBe(String(TEMPLATE_ID_RE).replace(/u$/, ""));
    expect(plain(gs.TEMPLATE_LANGS)).toEqual([...TEMPLATE_LANGS]);
    expect(gs.MAX_ERP_VIDS).toBe(MAX_ERP_ROWS);
    expect(plain(gs.MANUAL_FIELDS)).toEqual([...MANUAL_VARIABLES]);
    expect(String(gs.BL_NO_RE)).toBe(String(BL_NO_RE).replace(/u$/, ""));
    expect(String(gs.WEB_DRAFT_ID_RE)).toBe(String(STUDIO_REQUEST_ID_RE));
    expect(gs.MAX_STUDIO_VIS).toBe(MAX_PAGE_VIS);
    expect(String(gs.VIS_RE)).toBe(String(VIS_RE));
    expect(INDEX).toContain(`var PAGE_DAYS = ${WEB_PAGE_DAYS};`);
    expect(String(gs.REQUEST_ID_RE)).toBe(String(REQUEST_ID_RE));
    const ids = [
      gs.submitRequest({ kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", note: "x".repeat(MAX_NOTE_CHARS) }),
      gs.submitRequest({ kind: "DISPATCH_REJECT", dispatch_id: "dsp-0002" }),
      gs.submitRequest({ kind: "MESSAGE_RELABEL", message_id: "msg-001", labels: ["file.video", "doc.contract"] }),
      gs.submitRequest({ kind: "MESSAGE_STATE", message_id: "msg-002", state: "doing" }),
      gs.submitRequest({ kind: "INQUIRY_TEST", text: "가".repeat(MAX_INQUIRY_TEXT), date: "2026-10-06" }),
      gs.submitRequest({ kind: "DEAL_CREATE", customer_id: "cus-1", inquiry_id: "inq-0001", title: "쏘렌토 2021", stage: 1, stages: 13, currency: "USD", offer_amount: 18400, message_id: "msg-001", note: "문의" }),
      gs.submitRequest({ kind: "DEAL_CREATE", customer_id: "cus-1", inquiry_id: "inq-0001", title: "쏘렌토 2021", stages: 13 }),
      gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 7, stages: 13, amount: 5520.5, paid_on: "2026-10-11", message_id: "msg-001" }),
      gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 3, stages: 13, proposal: "price" }),
      gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0009", stage: 13, stages: 13, doc: { kind: "export_declaration", state: "sent" } }),
      gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0009", stage: 13, stages: 13 }),
      gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0009", stage: 2, stages: 13, note: "잘못 누름" }),
      gs.submitRequest({ kind: "DEAL_EDIT", deal_id: "D-0012", fields: { title: "쏘렌토", status: "hold", currency: null, offer_amount: null, terms: null, next_action: "x".repeat(120) } }),
      gs.submitRequest({ kind: "CUSTOMER_NOTE", customer_id: "cus-1", note: "가".repeat(MAX_NOTE_CHARS) }),
      gs.submitRequest({ kind: "MESSAGE_DRAFT", customer_id: "cus-1", text: "가".repeat(MAX_DRAFT_CHARS) }),
      // kit 0.10.0: buyers, Telegram contacts, the ERP
      gs.submitRequest({ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: "가".repeat(80) }),
      gs.submitRequest({ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: UZ, note: "같은 사람 확인" }),
      gs.submitRequest({ kind: "BUYER_UNLINK", customer_id: "cus-1" }),
      gs.submitRequest({ kind: "TG_CONTACT_LINK", tg_user_id: "7000000201", buyer_code: KZ }),
      gs.submitRequest({ kind: "TG_CONTACT_DISMISS", tg_user_id: 7000000202 }),
      gs.submitRequest({ kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "가".repeat(MAX_DRAFT_CHARS) }),
      gs.submitRequest({ kind: "ERP_SYNC" }),
      gs.submitRequest({ kind: "DEAL_ERP_LINK", deal_id: "D-0012", contract_no: "G9_20261005-1" }),
      // kit 0.12.0: the account check on an approval; drafts with an empty attachments list
      gs.submitRequest({ kind: "DISPATCH_APPROVE", dispatch_id: "draft-tpl-04", confirm_account: true }),
      gs.submitRequest({ kind: "MESSAGE_DRAFT", customer_id: "cus-1", text: "hello", attachments: [] }),
      // kit 0.12.6: a message's stage, the chat's inquiry flow and a search's photos
      gs.submitRequest({ kind: "MESSAGE_STAGE", message_id: "msg-001", stage: 0 }),
      gs.submitRequest({ kind: "MESSAGE_STAGE", message_id: "msg-004", stage: 13 }),
      gs.submitRequest({ kind: "INQUIRY_SEARCH", customer_id: "cus-1", inquiry_id: "inq-0001" }),
      gs.submitRequest({ kind: "PROPOSAL_DRAFT", customer_id: "cus-1", inquiry_id: "inq-0001", vis: [" ka123456 ", "LA123456"], note: "디젤만" }),
      gs.submitRequest({ kind: "SEARCH_THUMBS", inquiry_id: "inq-0001", vis: ["KA123456"] }),
      gs.submitRequest({ kind: "SEARCH_THUMBS", search_id: "tst-0001", vis: ["KA123456"] }),
      // kit 0.12.0: boilerplate drafts (ten ERP rows, typed T08 values with an edited text, a page link) and STUDIO page requests (50 VIS)
      gs.submitRequest({ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T03", version: 1, lang: "en", erp_vids: Array.from({ length: 10 }, (_, i) => `v-21${i}`) }),
      gs.submitRequest({ kind: "TEMPLATE_DRAFT", buyer_code: AE, type_id: "T08", version: 1, lang: "ko", erp_vids: ["v-201"], manual: { bl_no: "ABCD123456", vessel: "TEST CARRIER", eta: "2026-11-02" }, body: "가".repeat(MAX_DRAFT_CHARS) }),
      gs.submitRequest({ kind: "TEMPLATE_DRAFT", customer_id: "cus-5", type_id: "T11", version: 1, lang: "ko", web_draft_id: PAGE_LIVE, note: "첫 연락" }),
      gs.submitRequest({ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: Array.from({ length: 50 }, (_, i) => `LA${String(100000 + i)}`) }),
      gs.submitRequest({ kind: "STUDIO_REQUEST", customer_id: "cus-4", vis: ["GL000004"] }),
      // kit 0.12.3: photo info for a proposal's VIS (KOLON ones too), with or without the proposal
      gs.submitRequest({ kind: "STUDIO_PHOTOS", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: Array.from({ length: 50 }, (_, i) => `LA${String(100000 + i)}`) }),
      gs.submitRequest({ kind: "STUDIO_PHOTOS", customer_id: "cus-4", vis: ["KB000003", "GL000004"] }),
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
    // kit 0.12.8: the three groups (each a run of stages) and the four classes as the CRM names them; the days of 완료 · 취소 in customers.json
    const groupRows = DEAL_STAGE_GROUPS.map((g) => {
      const no = DEAL_STAGES.filter((st) => st.group === g).map((st) => st.no);
      expect(Math.max(...no) - Math.min(...no) + 1, g).toBe(no.length);
      return `['${g}', '${DEAL_STAGE_GROUP_NAMES[g]}', ${Math.min(...no)}, ${Math.max(...no)}]`;
    });
    expect(INDEX).toContain(`var STAGE_GROUPS = [${groupRows.join(", ")}];`);
    expect(INDEX).toContain(`var DEAL_STATUS = { ${DEAL_STATUSES.map((k) => `${k}: '${DEAL_STATUS_NAMES[k]}'`).join(", ")} };`);
    expect(INDEX).toContain(`var DEAL_DAYS = ${DEAL_DAYS};`);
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
      [{ kind: "DEAL_CREATE", title: "x", stages: 13 }, /고객 번호/],
      [{ kind: "DEAL_CREATE", customer_id: "c", title: " ", stages: 13 }, /차량\(거래 이름\)을 입력하세요/],
      [{ kind: "DEAL_CREATE", customer_id: "c", title: "x", stage: 0, stages: 13 }, /단계는 1 ~ 13 입니다/],
      [{ kind: "DEAL_CREATE", customer_id: "c", title: "x", currency: "won", stages: 13 }, /세 글자/],
      // kit 0.12.8: the inquiry the deal starts from is MARK_REF_RE as it is
      [{ kind: "DEAL_CREATE", customer_id: "c", title: "x", stages: 13, inquiry_id: "q 1" }, /문의 번호가 올바르지 않습니다/],
      [{ kind: "DEAL_CREATE", customer_id: "c", title: "x", stages: 13, inquiry_id: 7 }, /문의 번호가 올바르지 않습니다/],
      // kit 0.12.9 (owner: 새 거래는 문의에서만): no inquiry, no deal; the 견적 (PI number · amount) comes from the ERP
      [{ kind: "DEAL_CREATE", customer_id: "c", title: "x", stages: 13 }, /^문의\(탐색번호\)를 골라야 거래를 만들 수 있습니다$/],
      [{ kind: "DEAL_CREATE", customer_id: "c", title: "x", stages: 13, inquiry_id: "" }, /^문의\(탐색번호\)를 골라야 거래를 만들 수 있습니다$/],
      [{ kind: "DEAL_EDIT", deal_id: "D-0012", fields: { pi_no: "PI-1" } }, /^견적 번호 · 금액은 ERP 에서 옵니다$/],
      [{ kind: "DEAL_EDIT", deal_id: "D-0012", fields: { title: "x", pi_amount: 1 } }, /^견적 번호 · 금액은 ERP 에서 옵니다$/],
      [{ kind: "DEAL_STAGE", deal_id: "D-12", stage: 2, stages: 13 }, /거래 번호/],
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: "3", stages: 13 }, /단계는 1 ~ 13 입니다/],
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 7, amount: -5, stages: 13 }, /입금액/],
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 7, amount: 5, paid_on: "11/10/2026", stages: 13 }, /입금일/],
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 13, doc: { kind: "bl", state: "sent" }, stages: 13 }, /서류는/],
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 14, stages: 13 }, /단계는 1 ~ 13 입니다/],
      // kit 0.12.6 review: a 0.12.5 screen's stage numbers (14 stages, no stage-table marker) - refused before anything else
      [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 12 }, /화면이 옛 판\(14단계\)입니다/],
      [{ kind: "DEAL_CREATE", customer_id: "c", title: "x" }, /화면이 옛 판\(14단계\)입니다/],
      [{ kind: "MESSAGE_STAGE", message_id: "m", stage: 14 }, /메시지 단계는 0\(해당 없음\) ~ 13 입니다/],
      [{ kind: "MESSAGE_STAGE", message_id: "m", stage: "2" }, /메시지 단계는/],
      [{ kind: "MESSAGE_STAGE", stage: 2 }, /메시지 번호/],
      [{ kind: "INQUIRY_SEARCH", customer_id: "c", inquiry_id: "q", note: "x" }, /넣을 수 없는 값입니다: note/],
      [{ kind: "INQUIRY_SEARCH", customer_id: "c", inquiry_id: "q 1" }, /문의 번호가 올바르지 않습니다/],
      [{ kind: "PROPOSAL_DRAFT", customer_id: "c", inquiry_id: "q", vis: [] }, /제시할 차량/],
      [{ kind: "PROPOSAL_DRAFT", customer_id: "c", inquiry_id: "q", vis: Array.from({ length: 21 }, (_, i) => `ABCD${1000 + i}`) }, /제시는 한 번에 20대까지입니다/],
      [{ kind: "SEARCH_THUMBS", vis: ["KA123456"] }, /하나가 필요합니다/],
      [{ kind: "SEARCH_THUMBS", inquiry_id: "q", search_id: "tst-0001", vis: ["KA123456"] }, /하나가 필요합니다/],
      [{ kind: "SEARCH_THUMBS", search_id: "short", vis: ["KA123456"] }, /임의 검색 번호가 올바르지 않습니다/],
      [{ kind: "SEARCH_THUMBS", inquiry_id: "q", vis: ["KA123456"], customer_id: "c" }, /넣을 수 없는 값입니다: customer_id/],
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

  it("kit 0.12.6 review: DEAL_STAGE · DEAL_CREATE carry the screen's stage table (stages: 13) - without it (a 0.12.5 screen's 14-stage numbers) Code.gs refuses and writes nothing, and the VM refuses what an old Code.gs left in the bucket", () => {
    const oldScreen: Array<Record<string, unknown>> = [
      { kind: "DEAL_STAGE", deal_id: "D-0012", stage: 12 },
      { kind: "DEAL_STAGE", deal_id: "D-0012", stage: 12, stages: 14 },
      { kind: "DEAL_STAGE", deal_id: "D-0012", stage: 12, stages: "13" },
      { kind: "DEAL_STAGE", deal_id: "D-0012", stage: 12, stages: null },
      { kind: "DEAL_CREATE", customer_id: "cus-1", title: "쏘렌토 2021", stage: 12 },
      { kind: "DEAL_CREATE", customer_id: "cus-1", title: "쏘렌토 2021" },
    ];
    for (const r of oldScreen) expect(() => gs.submitRequest(r), JSON.stringify(r)).toThrow(STAGE_TABLE_OLD);
    expect(gcs.names("requests/")).toEqual([]);
    // with the marker: written as 13, and the VM takes it
    const st = gs.submitRequest({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 12, stages: 13 });
    const cr = gs.submitRequest({ kind: "DEAL_CREATE", customer_id: "cus-1", inquiry_id: "inq-0001", title: "쏘렌토 2021", stage: 1, stages: 13 });
    const reqKeys = (r: Record<string, unknown>) => Object.keys(r).filter((k) => !["actor", "at", "gs_version", "id", "schema_version"].includes(k)).sort();
    expect(reqKeys(gcs.json(`requests/${st}.json`)!)).toEqual(["deal_id", "kind", "stage", "stages"]);
    expect(gcs.json(`requests/${st}.json`)).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 12, stages: 13 });
    expect(reqKeys(gcs.json(`requests/${cr}.json`)!)).toEqual(["customer_id", "inquiry_id", "kind", "stage", "stages", "title"]);
    for (const id of [st, cr]) expect(checkRequest(gcs.json(`requests/${id}.json`), id, [OWNER])).toMatchObject({ ok: true, request: { stages: 13 } });
    // the marker belongs to those two kinds only: DEAL_EDIT · CUSTOMER_NOTE do not carry it
    const ed = gs.submitRequest({ kind: "DEAL_EDIT", deal_id: "D-0012", fields: { title: "쏘렌토" }, stages: 13 });
    const nt = gs.submitRequest({ kind: "CUSTOMER_NOTE", customer_id: "cus-1", note: "메모", stages: 13 });
    for (const id of [ed, nt]) expect(gcs.json(`requests/${id}.json`)).not.toHaveProperty("stages");
    // what a 0.12.5 Code.gs wrote (gs_version crm-0.12.5, no marker) - or a stale 0.12.5 tab through the new Code.gs
    // would have, had it got that far - the VM refuses with the same words
    for (const old of [{ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 12 }, { kind: "DEAL_CREATE", customer_id: "cus-1", title: "쏘렌토 2021", stage: 13 }]) {
      const id = randomUUID().replace(/-/g, "");
      const raw = { schema_version: 1, id, ...old, actor: OWNER, at: new Date().toISOString(), gs_version: "crm-0.12.5" };
      expect(checkRequest(raw, id, [OWNER]), JSON.stringify(old)).toEqual({ ok: false, error: STAGE_TABLE_OLD });
    }
  });

  it("kit 0.10.0 requests: buyer links, Telegram contacts, the buyer draft, ERP_SYNC and DEAL_ERP_LINK carry only their fields; bad codes, ids and numbers are refused", () => {
    const base = ["actor", "at", "gs_version", "id", "kind", "schema_version"];
    const sent: Array<[Record<string, unknown>, string[], Record<string, unknown>]> = [
      [{ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: KZ, text: "x", tg_user_id: "1", dispatch_id: "d" }, ["buyer_code", "customer_id"], { customer_id: "cus-2", buyer_code: KZ }],
      [{ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: OLD, note: "  같은 사람  " }, ["buyer_code", "customer_id", "note"], { buyer_code: OLD, note: "같은 사람" }],
      [{ kind: "BUYER_UNLINK", customer_id: "cus-1", buyer_code: KZ }, ["customer_id"], { customer_id: "cus-1" }],
      // a Telegram user id goes as digits in a string, whether the screen had a string or a number
      [{ kind: "TG_CONTACT_LINK", tg_user_id: 7000000201, buyer_code: KZ, customer_id: "c" }, ["buyer_code", "tg_user_id"], { tg_user_id: "7000000201", buyer_code: KZ }],
      [{ kind: "TG_CONTACT_DISMISS", tg_user_id: " 7000000202 ", buyer_code: KZ }, ["tg_user_id"], { tg_user_id: "7000000202" }],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "  The Camry is ready.\n  ", customer_id: "cus-4" }, ["buyer_code", "text"], { buyer_code: AE, text: "The Camry is ready." }],
      [{ kind: "ERP_SYNC", buyer_code: KZ, deal_id: "D-0012", text: "x" }, [], {}],
      // trimmed as the VM trims it (an ERP contract number has no outer spaces)
      [{ kind: "DEAL_ERP_LINK", deal_id: "D-0012", contract_no: " G9_20261005-1 ", buyer_code: KZ }, ["contract_no", "deal_id"], { deal_id: "D-0012", contract_no: "G9_20261005-1" }],
    ];
    for (const [r, keys, values] of sent) {
      const req = gcs.json(`requests/${gs.submitRequest(r)}.json`)!;
      expect(Object.keys(req).sort(), String(r.kind)).toEqual([...base, ...keys].sort());
      expect(req, String(r.kind)).toMatchObject({ kind: r.kind, actor: OWNER, gs_version: "crm-0.12.11", ...values });
    }
    const n = gcs.names("requests/").length;
    const bad: Array<[unknown, RegExp]> = [
      [{ kind: "BUYER_LINK", buyer_code: KZ }, /고객 번호/],
      [{ kind: "BUYER_LINK", customer_id: "cus-2" }, /바이어 코드가 올바르지 않습니다/],
      [{ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: "   " }, /바이어 코드가 올바르지 않습니다/],
      [{ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: "가".repeat(81) }, /바이어 코드가 올바르지 않습니다/],
      [{ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: "KZ.TEST\nBUYER" }, /바이어 코드가 올바르지 않습니다/],
      [{ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: "KZ.TEST\u0085BUYER" }, /바이어 코드가 올바르지 않습니다/],
      [{ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: 7 }, /바이어 코드가 올바르지 않습니다/],
      [{ kind: "BUYER_UNLINK" }, /고객 번호/],
      [{ kind: "TG_CONTACT_LINK", buyer_code: KZ }, /Telegram 사용자 ID/],
      [{ kind: "TG_CONTACT_LINK", tg_user_id: "07000000201", buyer_code: KZ }, /Telegram 사용자 ID/],
      [{ kind: "TG_CONTACT_LINK", tg_user_id: "@tb_almaty_test", buyer_code: KZ }, /Telegram 사용자 ID/],
      [{ kind: "TG_CONTACT_LINK", tg_user_id: "7000000201" }, /바이어 코드가 올바르지 않습니다/],
      [{ kind: "TG_CONTACT_DISMISS", tg_user_id: -5 }, /Telegram 사용자 ID/],
      [{ kind: "TG_CONTACT_DISMISS", tg_user_id: 1.5 }, /Telegram 사용자 ID/],
      [{ kind: "TG_CONTACT_DISMISS", tg_user_id: "1".repeat(21) }, /Telegram 사용자 ID/],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "  " }, /보낼 메시지를 입력하세요/],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "가".repeat(MAX_DRAFT_CHARS + 1) }, /1000자까지/],
      [{ kind: "BUYER_TG_DRAFT", text: "hi" }, /바이어 코드가 올바르지 않습니다/],
      [{ kind: "DEAL_ERP_LINK", deal_id: "D-12", contract_no: "G9_20261005-1" }, /거래 번호/],
      [{ kind: "DEAL_ERP_LINK", deal_id: "D-0012" }, /ERP 계약서 번호/],
      [{ kind: "DEAL_ERP_LINK", deal_id: "D-0012", contract_no: " " }, /ERP 계약서 번호/],
      [{ kind: "DEAL_ERP_LINK", deal_id: "D-0012", contract_no: "G".repeat(65) }, /ERP 계약서 번호/],
      [{ kind: "DEAL_ERP_LINK", deal_id: "D-0012", contract_no: "G9\t1" }, /ERP 계약서 번호/],
      [{ kind: "ERP_SYNC", note: "가".repeat(MAX_NOTE_CHARS + 1) }, /메모는 200자까지입니다/],
    ];
    for (const [req, re] of bad) expect(() => gs.submitRequest(req), JSON.stringify(req)).toThrow(re);
    expect(gcs.names("requests/")).toHaveLength(n);
  });

  it("kit 0.12.0 requests: TEMPLATE_DRAFT and STUDIO_REQUEST (kit 0.12.3: STUDIO_PHOTOS the same way) carry only their fields, DISPATCH_APPROVE its confirm_account; bad types, sizes and values, attachments and invisible characters are refused", () => {
    const base = ["actor", "at", "gs_version", "id", "kind", "schema_version"];
    const vids = Array.from({ length: 10 }, (_, i) => `v-21${i}`);
    const sent: Array<[Record<string, unknown>, string[], Record<string, unknown>]> = [
      // references only: the recipient, the type and version, the language, the ERP rows (doubles dropped) - nothing the VM reads again itself
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T03", version: 1, lang: "en", erp_vids: [...vids, "v-210"], text: "x", amount: 5, g9_bank: "000-000-000000", attachments: [] },
        ["customer_id", "erp_vids", "lang", "type_id", "version"], { customer_id: "cus-4", type_id: "T03", version: 1, lang: "en", erp_vids: vids }],
      // the buyer's Telegram customer; typed B/L · vessel · ETA trimmed; an edited text trimmed; an empty list of rows left out
      [{ kind: "TEMPLATE_DRAFT", buyer_code: AE, type_id: "T08", version: 3, lang: "ko", erp_vids: [], manual: { bl_no: " ABCD123456 ", vessel: " TEST CARRIER ", eta: "2026-11-02" }, body: "  B/L ABCD123456 …\n  " },
        ["body", "buyer_code", "lang", "manual", "type_id", "version"], { buyer_code: AE, version: 3, manual: { bl_no: "ABCD123456", vessel: "TEST CARRIER", eta: "2026-11-02" }, body: "B/L ABCD123456 …" }],
      // a page link: the STUDIO request id; empty manual values and an empty body are no values
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-5", type_id: "T11", version: 1, lang: "ko", web_draft_id: PAGE_LIVE, manual: { bl_no: "", vessel: null }, body: "" },
        ["customer_id", "lang", "type_id", "version", "web_draft_id"], { web_draft_id: PAGE_LIVE }],
      // VIS trimmed, upper-cased, doubles dropped; the proposal it came from
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: [" la123456 ", "LA123456", "GL000004"], text: "x", stockIds: ["X"] },
        ["customer_id", "dispatch_id", "vis"], { customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["LA123456", "GL000004"] }],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-4", vis: ["GL000004"], dispatch_id: "" }, ["customer_id", "vis"], { vis: ["GL000004"] }],
      // kit 0.12.3: photo info takes the same values, checked the same way (studioRequest_)
      [{ kind: "STUDIO_PHOTOS", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: [" kb000003 ", "LA123456", "KB000003"], text: "x", requestId: "f".repeat(32) },
        ["customer_id", "dispatch_id", "vis"], { customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["KB000003", "LA123456"] }],
      [{ kind: "STUDIO_PHOTOS", customer_id: "cus-4", vis: ["GL000004"], dispatch_id: null }, ["customer_id", "vis"], { vis: ["GL000004"] }],
      [{ kind: "DISPATCH_APPROVE", dispatch_id: "draft-tpl-04", confirm_account: true }, ["confirm_account", "dispatch_id"], { confirm_account: true }],
      [{ kind: "DISPATCH_APPROVE", dispatch_id: "draft-tpl-04", confirm_account: false }, ["dispatch_id"], {}],
      // a reject never carries the check
      [{ kind: "DISPATCH_REJECT", dispatch_id: "draft-tpl-04", confirm_account: true }, ["dispatch_id"], {}],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "hello", attachments: [] }, ["buyer_code", "text"], { text: "hello" }],
    ];
    for (const [r, keys, values] of sent) {
      const req = gcs.json(`requests/${gs.submitRequest(r)}.json`)!;
      expect(Object.keys(req).sort(), JSON.stringify(r)).toEqual([...base, ...keys].sort());
      expect(req, JSON.stringify(r)).toMatchObject({ kind: r.kind, actor: OWNER, gs_version: "crm-0.12.11", ...values });
    }
    const n = gcs.names("requests/").length;
    const zw = "000\u200b-000-000000";
    const bad: Array<[unknown, RegExp]> = [
      [{ kind: "TEMPLATE_DRAFT", type_id: "T01", version: 1, lang: "en" }, /받는 고객 또는 바이어 하나를 고르세요/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", buyer_code: AE, type_id: "T01", version: 1, lang: "en" }, /받는 고객 또는 바이어 하나를 고르세요/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus\n4", type_id: "T01", version: 1, lang: "en" }, /고객 번호/],
      [{ kind: "TEMPLATE_DRAFT", buyer_code: "KZ.TEST\nBUYER", type_id: "T01", version: 1, lang: "en" }, /바이어 코드가 올바르지 않습니다/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", version: 1, lang: "en" }, /정형 문구 유형/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T1", version: 1, lang: "en" }, /정형 문구 유형/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "t01", version: 1, lang: "en" }, /정형 문구 유형/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", lang: "en" }, /정형 문구 판/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: "1", lang: "en" }, /정형 문구 판/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 0, lang: "en" }, /정형 문구 판/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1.5, lang: "en" }, /정형 문구 판/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1, lang: "ru" }, /언어는 ko · en/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1 }, /언어는 ko · en/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T03", version: 1, lang: "en", erp_vids: "v-201" }, /ERP 줄이 올바르지 않습니다/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T03", version: 1, lang: "en", erp_vids: [...vids, "v-299"] }, /ERP 줄은 10개까지/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T03", version: 1, lang: "en", erp_vids: [" "] }, /ERP 줄 번호가 올바르지 않습니다/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T03", version: 1, lang: "en", erp_vids: ["v".repeat(81)] }, /ERP 줄 번호가 올바르지 않습니다/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T03", version: 1, lang: "en", erp_vids: [201] }, /ERP 줄 번호가 올바르지 않습니다/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T11", version: 1, lang: "en", web_draft_id: PAGE_LIVE.toUpperCase() }, /사진 페이지 번호/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T11", version: 1, lang: "en", web_draft_id: "abc" }, /사진 페이지 번호/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: ["ABCD123456"] }, /직접 입력 값이 올바르지 않습니다/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { amount: "5" } }, /직접 입력할 수 없는 값입니다: amount/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { bl_no: "abcd123456" } }, /B\/L 번호는/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { bl_no: "ABCD12345" } }, /B\/L 번호는/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { vessel: "TEST 123 CARRIER" } }, /선명은 60자까지/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { vessel: "V".repeat(61) } }, /선명은 60자까지/],
      // kit 0.12.0 review (SCREEN-5): each cause in its own words - a pasted soft hyphen or another format character, a control character, '{{'
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { vessel: "EVER\u00adGIVEN" } }, /^선명에 보이지 않는 글자\(제어 문자 · 폭 0 · 방향 제어 · 소프트 하이픈\)가 있습니다 — 지우고 다시 쓰세요$/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { vessel: "EVER\u0600GIVEN" } }, /^선명에 보이지 않는 글자/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { vessel: "EVER\u0007GIVEN" } }, /^선명에 보이지 않는 글자/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { vessel: "EVER {{GIVEN" } }, /^선명에 \{\{ 를 쓸 수 없습니다$/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { vessel: "  " } }, /^선명이 비어 있습니다$/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { eta: "2026-02-30" } }, /ETA 는 YYYY-MM-DD/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T08", version: 1, lang: "en", manual: { eta: 20261102 } }, /ETA 는 YYYY-MM-DD/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1, lang: "en", body: "  " }, /고친 글이 비어 있습니다/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1, lang: "en", body: "가".repeat(MAX_DRAFT_CHARS + 1) }, /1000자까지/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1, lang: "en", body: "Hello {{company}}" }, /채우지 않은 칸/],
      // {{buyer_name}} may stay for the VM (TEMPLATES-8) - any other slot beside it may not
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1, lang: "en", body: "Hello {{buyer_name}}, {{eta}}" }, /채우지 않은 칸/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1, lang: "en", body: `pay to ${zw}` }, /보이지 않는 글자/],
      [{ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1, lang: "en", attachments: [{ object: "outbound/x.pdf" }] }, /첨부 파일은 아직 보낼 수 없습니다/],
      // every draft-making kind: no attachments before kit 0.13.0, no invisible characters (soft hyphen, direction controls, BOM …)
      [{ kind: "MESSAGE_DRAFT", customer_id: "cus-4", text: "contract", attachments: "contract.pdf" }, /첨부 파일은 아직 보낼 수 없습니다/],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "contract", attachments: [{}] }, /첨부 파일은 아직 보낼 수 없습니다/],
      [{ kind: "MESSAGE_DRAFT", customer_id: "cus-4", text: "account 000\u00ad000" }, /보이지 않는 글자/],
      [{ kind: "MESSAGE_DRAFT", customer_id: "cus-4", text: "account \u202e000-000" }, /보이지 않는 글자/],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "hel\ufefflo" }, /보이지 않는 글자/],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "hello\u2066x\u2069" }, /보이지 않는 글자/],
      // kit 0.12.0 (SECURITY-1): the VM's blank characters too - Hangul fillers, the Braille blank, CGJ, a Mongolian selector, an Arabic number sign (Cf)
      ...["\u3164", "\u115f", "\uffa0", "\u2800", "\u034f", "\u180b", "\u0600"].map((ch): [unknown, RegExp] => [{ kind: "MESSAGE_DRAFT", customer_id: "cus-4", text: `account 1111222${ch}333333` }, /^보이지 않는 글자\(폭 0 · 방향 제어 · 소프트 하이픈 · 한글 채움 문자 등\)가 있습니다/]),
      [{ kind: "STUDIO_REQUEST", vis: ["LA123456"] }, /고객 번호/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1" }, /차량\(VIS\)을 하나 이상/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", vis: [] }, /차량\(VIS\)을 하나 이상/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", vis: "LA123456" }, /차량\(VIS\)을 하나 이상/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", vis: Array.from({ length: 51 }, (_, i) => `LA${String(100000 + i)}`) }, /50개까지/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", vis: ["LA12345"] }, /VIS 는 8자리/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", vis: ["LA12345O"] }, /VIS 는 8자리/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", vis: ["KMHxx41DBLA123456"] }, /VIS 는 8자리/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "d\n1", vis: ["LA123456"] }, /발송 번호/],
      [{ kind: "STUDIO_PHOTOS", vis: ["LA123456"] }, /고객 번호/],
      [{ kind: "STUDIO_PHOTOS", customer_id: "cus-1", vis: [] }, /차량\(VIS\)을 하나 이상/],
      [{ kind: "STUDIO_PHOTOS", customer_id: "cus-1", vis: Array.from({ length: 51 }, (_, i) => `LA${String(100000 + i)}`) }, /50개까지/],
      [{ kind: "STUDIO_PHOTOS", customer_id: "cus-1", vis: ["<img src=x>"] }, /VIS 는 8자리/],
      [{ kind: "STUDIO_PHOTOS", customer_id: "cus-1", dispatch_id: "d\n1", vis: ["LA123456"] }, /발송 번호/],
      [{ kind: "DISPATCH_APPROVE", dispatch_id: "draft-tpl-04", confirm_account: "true" }, /계좌 확인 값이 올바르지 않습니다/],
    ];
    for (const [req, re] of bad) expect(() => gs.submitRequest(req), JSON.stringify(req)).toThrow(re);
    expect(gcs.names("requests/")).toHaveLength(n);
    // an edit that keeps the VM's {{buyer_name}} slot goes as it is; emoji (variation selectors) stay allowed
    const slot = gs.submitRequest({ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T01", version: 1, lang: "en", body: "Hello {{buyer_name}}, see you soon 👍🏻 ✔️" });
    expect(gcs.json(`requests/${slot}.json`)).toMatchObject({ body: "Hello {{buyer_name}}, see you soon 👍🏻 ✔️" });
  });

  it("kit 0.12.11: [보내기] (send_now) is the dedicated address's - Code.gs refuses it on every kind with the VM's words and writes nothing; DISPATCH_CANCEL carries the dispatch id only", () => {
    expect(gs.SEND_NOW_WEB_ONLY).toBe(SEND_NOW_WEB_ONLY);
    const n = gcs.names("requests/").length;
    for (const r of [
      { kind: "MESSAGE_DRAFT", customer_id: "cus-4", text: "hello", send_now: true, shown_sha256: "a".repeat(64) },
      { kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "hello", send_now: true },
      { kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T04", version: 1, lang: "en", send_now: true, confirm_account: true },
      { kind: "PROPOSAL_DRAFT", customer_id: "cus-1", inquiry_id: "inq-0001", vis: ["LA123456"], send_now: "yes" },
      { kind: "MESSAGE_STATE", message_id: "msg-001", state: "done", send_now: 1 },
    ]) expect(() => gs.submitRequest(r), r.kind).toThrow(SEND_NOW_WEB_ONLY);
    expect(gcs.names("requests/")).toHaveLength(n);
    // send_now false or null: an ordinary [승인 요청], nothing of it written
    const plain = gcs.json(`requests/${gs.submitRequest({ kind: "MESSAGE_DRAFT", customer_id: "cus-4", text: "hello", send_now: false, shown_sha256: "a".repeat(64) })}.json`)!;
    expect(Object.keys(plain).sort()).toEqual(["actor", "at", "customer_id", "gs_version", "id", "kind", "schema_version", "text"]);
    const cancel = gcs.json(`requests/${gs.submitRequest({ kind: "DISPATCH_CANCEL", dispatch_id: "draft-tg-02", confirm_account: true })}.json`)!;
    expect(Object.keys(cancel).sort()).toEqual(["actor", "at", "dispatch_id", "gs_version", "id", "kind", "schema_version"]);
    expect(cancel).toMatchObject({ kind: "DISPATCH_CANCEL", dispatch_id: "draft-tg-02", actor: OWNER });
    expect(() => gs.submitRequest({ kind: "DISPATCH_CANCEL" })).toThrow(/발송/);
  });

  it("submitRequest INQUIRY_TEST writes the text and date only; getTest reads state/tests/<id>.json", () => {
    const id = gs.submitRequest({ kind: "INQUIRY_TEST", text: "  쏘렌토 2021\n디젤  ", date: " 2026-10-06 ", note: "ignored", dispatch_id: "d" });
    const req = gcs.json(`requests/${id}.json`)!;
    expect(Object.keys(req).sort()).toEqual(["actor", "at", "date", "gs_version", "id", "kind", "schema_version", "text"]);
    expect(req).toMatchObject({ kind: "INQUIRY_TEST", text: "쏘렌토 2021\n디젤", date: "2026-10-06", actor: OWNER, gs_version: "crm-0.12.11" });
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

  it("kit 0.12.4 requests: STUDIO_THUMBS (10 cars), STUDIO_PICKS (the job and the order picked only - 24 a car, 50 cars, 300 photos) and STUDIO_REQUEST's picks_request carry only their fields; bad values are refused", () => {
    const base = ["actor", "at", "gs_version", "id", "kind", "schema_version"];
    const job = "0a".repeat(16);
    const job2 = "0b".repeat(16);
    const ten = Array.from({ length: 10 }, (_, i) => `TA${String(100000 + i)}`);
    const desc = Array.from({ length: 24 }, (_, i) => 48 - i);
    const sent: Array<[Record<string, unknown>, string[], Record<string, unknown>]> = [
      // VIS trimmed, upper-cased, doubles dropped; anything else the screen might add stays out
      [{ kind: "STUDIO_THUMBS", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: [...ten.slice(0, 9), " ta100000 "], lot_key: "kcar|E1001|V1|1|0001", seqs: [1] },
        ["customer_id", "dispatch_id", "vis"], { customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ten.slice(0, 9) }],
      [{ kind: "STUDIO_THUMBS", customer_id: "cus-4", vis: ["KB000003"], dispatch_id: "" }, ["customer_id", "vis"], { vis: ["KB000003"] }],
      // the job and the order picked (the first is the cover) - never a lot key, a photo number, an address or the image
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["X"], picks: [{ vis: " la123456 ", job, idx: [3, 1, 2], seq: 5, lot_key: "kcar|E1001|V1|1|0001", data: "/9j/" }, { vis: "KB000003", job: job2, idx: desc }] },
        ["customer_id", "dispatch_id", "picks"], { picks: [{ vis: "LA123456", job, idx: [3, 1, 2] }, { vis: "KB000003", job: job2, idx: desc }] }],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["LA123456"], picks_request: "f".repeat(32) }, ["customer_id", "dispatch_id", "picks_request", "vis"], { picks_request: "f".repeat(32) }],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", vis: ["LA123456"], picks_request: "" }, ["customer_id", "vis"], {}],
      // photo info never carries it
      [{ kind: "STUDIO_PHOTOS", customer_id: "cus-1", vis: ["LA123456"], picks_request: "f".repeat(32), picks: [{ vis: "LA123456", job, idx: [1] }] }, ["customer_id", "vis"], {}],
    ];
    for (const [r, keys, values] of sent) {
      const req = gcs.json(`requests/${gs.submitRequest(r)}.json`)!;
      expect(Object.keys(req).sort(), JSON.stringify(r)).toEqual([...base, ...keys].sort());
      expect(Object.keys((req.picks as Array<Record<string, unknown>> | undefined)?.[0] ?? { vis: 1, job: 1, idx: 1 }).sort(), JSON.stringify(r)).toEqual(["idx", "job", "vis"]);
      expect(req, JSON.stringify(r)).toMatchObject({ kind: r.kind, actor: OWNER, gs_version: "crm-0.12.11", ...values });
    }
    // 50 cars of 6 photos (300 in all) is the most one save takes
    const fifty = Array.from({ length: 50 }, (_, i) => ({ vis: `TA${String(100000 + i)}`, job, idx: [6, 5, 4, 3, 2, 1] }));
    expect(gcs.json(`requests/${gs.submitRequest({ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: fifty })}.json`)).toMatchObject({ picks: fifty });
    const n = gcs.names("requests/").length;
    const pick = (over: Record<string, unknown>) => ({ vis: "LA123456", job, idx: [1], ...over });
    const bad: Array<[unknown, RegExp]> = [
      [{ kind: "STUDIO_THUMBS", customer_id: "cus-1", vis: [...ten, "TA100099"] }, /^썸네일은 한 번에 10대까지입니다$/],
      [{ kind: "STUDIO_THUMBS", customer_id: "cus-1", vis: [] }, /차량\(VIS\)을 하나 이상/],
      [{ kind: "STUDIO_THUMBS", vis: ["LA123456"] }, /고객 번호/],
      [{ kind: "STUDIO_THUMBS", customer_id: "cus-1", vis: ["<img src=x>"] }, /VIS 는 8자리/],
      [{ kind: "STUDIO_THUMBS", customer_id: "cus-1", dispatch_id: "d\n1", vis: ["LA123456"] }, /발송 번호/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1" }, /^썸네일에서 사진을 하나 이상 고르세요$/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [] }, /^썸네일에서 사진을 하나 이상 고르세요$/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: { vis: "LA123456" } }, /^썸네일에서 사진을 하나 이상 고르세요$/],
      [{ kind: "STUDIO_PICKS", picks: [pick({})] }, /고객 번호/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", dispatch_id: "d\n1", picks: [pick({})] }, /발송 번호/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [...fifty, pick({ vis: "TA100099" })] }, /한 번에 50대까지/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: ["LA123456"] }, /고른 사진 값이 올바르지 않습니다/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [[1]] }, /고른 사진 값이 올바르지 않습니다/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({ vis: "LA12345O" })] }, /VIS 는 8자리/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({}), pick({ vis: " la123456" })] }, /같은 차량\(VIS\)이 두 번 있습니다: LA123456/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({ job: job.toUpperCase() })] }, /썸네일 작업 번호가 올바르지 않습니다/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({ job: "../state/summary" })] }, /썸네일 작업 번호가 올바르지 않습니다/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({ job: undefined })] }, /썸네일 작업 번호가 올바르지 않습니다/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({ idx: [] })] }, /사진을 하나 이상 고르세요 — LA123456/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({ idx: 1 })] }, /사진을 하나 이상 고르세요 — LA123456/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({ idx: Array.from({ length: 25 }, (_, i) => i + 1) })] }, /한 차량은 24장까지 고릅니다 — LA123456/],
      ...[0, 49, 1.5, "1", -1, null, Number.NaN].map((x): [unknown, RegExp] => [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({ idx: [x] })] }, /사진 번호가 올바르지 않습니다 — LA123456/]),
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick({ idx: [2, 2] })] }, /같은 사진을 두 번 골랐습니다/],
      [{ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: Array.from({ length: 13 }, (_, i) => ({ vis: `TA${String(100000 + i)}`, job, idx: Array.from({ length: 24 }, (_, k) => k + 1) })) }, /모두 300장까지/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", vis: ["LA123456"], picks_request: "../x" }, /저장한 사진 묶음 번호가 올바르지 않습니다/],
      [{ kind: "STUDIO_REQUEST", customer_id: "cus-1", vis: ["LA123456"], picks_request: 5 }, /저장한 사진 묶음 번호가 올바르지 않습니다/],
    ];
    for (const [req, re] of bad) expect(() => gs.submitRequest(req), JSON.stringify(req)).toThrow(re);
    expect(gcs.names("requests/")).toHaveLength(n);
  });

  it("kit 0.12.4 review D3: STUDIO_PICKS takes a car as {vis, job, all: true} ([원본 받기] - every photo of its newest lot) beside picked cars - only those three fields, none of it counted in the 300; all with photo numbers, or anything but true, is refused", () => {
    const job = "0a".repeat(16);
    const id = gs.submitRequest({ kind: "STUDIO_PICKS", customer_id: "cus-1", dispatch_id: "dsp-0001", picks: [
      { vis: "LA123456", job, idx: [2, 1] }, { vis: " kb000003 ", job, all: true, lot_key: "kcar|E1001|V1||1", seq: 3 }, { vis: "GL000004", job, all: true, idx: [] }] });
    expect(gcs.json(`requests/${id}.json`)!.picks).toEqual([{ vis: "LA123456", job, idx: [2, 1] }, { vis: "KB000003", job, all: true }, { vis: "GL000004", job, all: true }]);
    // 12 cars of 24 photos (288) and 38 cars of all: within the 300
    const many = [...Array.from({ length: 12 }, (_, i) => ({ vis: `TA${String(100000 + i)}`, job, idx: range(1, 24) })), ...Array.from({ length: 38 }, (_, i) => ({ vis: `TB${String(100000 + i)}`, job, all: true }))];
    expect(gcs.json(`requests/${gs.submitRequest({ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: many })}.json`)!.picks).toEqual(many);
    const n = gcs.names("requests/").length;
    const bad: Array<[Record<string, unknown>, RegExp]> = [
      [{ vis: "LA123456", job, all: true, idx: [1] }, /^원본 받기는 사진 번호 없이 보냅니다 — LA123456$/],
      [{ vis: "LA123456", job, all: true, idx: 1 }, /^원본 받기는 사진 번호 없이 보냅니다 — LA123456$/],
      [{ vis: "LA123456", job, all: "yes" }, /^원본 받기 값이 올바르지 않습니다 — LA123456$/],
      [{ vis: "LA123456", job, all: false, idx: [1] }, /^원본 받기 값이 올바르지 않습니다 — LA123456$/],
      [{ vis: "LA123456", job: "../state/summary", all: true }, /썸네일 작업 번호가 올바르지 않습니다/],
      [{ vis: "LA12345O", job, all: true }, /VIS 는 8자리/],
    ];
    for (const [pick, re] of bad) expect(() => gs.submitRequest({ kind: "STUDIO_PICKS", customer_id: "cus-1", picks: [pick] }), JSON.stringify(pick)).toThrow(re);
    expect(gcs.names("requests/")).toHaveLength(n);
  });

  it("kit 0.12.4 getThumbs · getThumbPack: a job's state file and one pack, read (GET) by names built from checked values only; none yet → null; anything else refused before the bucket is asked", () => {
    const job = "0a".repeat(16);
    expect(gs.getThumbs(job)).toBeNull();
    expect(gs.getThumbPack(job, "LA123456", 1)).toBeNull();
    const file = thumbJobFile(job, [jobVehicle("LA123456", [{ site: "kcar", idx: [1, 2] }, { site: "kolon", idx: [3] }], { states: { 3: "expired" } })]);
    gcs.put(`state/thumbs/${job}.json`, file);
    putPacks(gcs, job, file.vehicles[0]!);
    expect(plain(gs.getThumbs(job))).toEqual(file);
    // the pack comes as its text: the screen checks it and builds the images itself
    const text = gs.getThumbPack(job, "LA123456", 1);
    expect(typeof text).toBe("string");
    expect(JSON.parse(text!)).toEqual({ v: 1, job, vis: "LA123456", k: 1, photos: [{ idx: 1, lot_no: 1, data: tinyJpeg(1) }, { idx: 2, lot_no: 1, data: tinyJpeg(2) }, { idx: 3, lot_no: 2, error: "expired" }] });
    expect(tinyJpeg(1).startsWith("/9j/")).toBe(true);
    const reads = gcs.log.filter((l) => l.path.includes("thumbs"));
    expect(reads.map((l) => [l.method, l.path.split("?")[0]])).toEqual([
      ["GET", `/storage/v1/b/${BUCKET}/o/state%2Fthumbs%2F${job}.json`],
      ["GET", `/storage/v1/b/${BUCKET}/o/thumbs%2F${job}%2FLA123456%2F1.json`],
      ["GET", `/storage/v1/b/${BUCKET}/o/state%2Fthumbs%2F${job}.json`],
      ["GET", `/storage/v1/b/${BUCKET}/o/thumbs%2F${job}%2FLA123456%2F1.json`],
    ]);
    expect(reads.every((l) => l.path.includes("alt=media"))).toBe(true);
    const before = gcs.log.length;
    for (const j of ["0A".repeat(16), "0a".repeat(15), "../state/summary", `${job}/../x`, null, 123]) expect(() => gs.getThumbs(j), String(j)).toThrow(/^썸네일 작업 번호 오류$/);
    const badPack: Array<[unknown[], RegExp]> = [
      [[job.toUpperCase(), "LA123456", 1], /^썸네일 작업 번호 오류$/],
      [["../state", "LA123456", 1], /^썸네일 작업 번호 오류$/],
      [[job, "la123456", 1], /^VIS 오류$/],
      [[job, "../../x1", 1], /^VIS 오류$/],
      [[job, "LA123456/1", 1], /^VIS 오류$/],
      [[job, "LA123456", 0], /^묶음 번호 오류$/],
      [[job, "LA123456", 49], /^묶음 번호 오류$/],
      [[job, "LA123456", "1"], /^묶음 번호 오류$/],
      [[job, "LA123456", 1.5], /^묶음 번호 오류$/],
      [[job, "LA123456", "1.json"], /^묶음 번호 오류$/],
    ];
    for (const [args, re] of badPack) expect(() => gs.getThumbPack(...(args as [unknown, unknown, unknown])), JSON.stringify(args)).toThrow(re);
    expect(gcs.log.length).toBe(before);
  });

  it("kit 0.12.11 ② getMediaPreview: one screen copy's text (previews/<message_id>/<idx>.json), read (GET) by a name built from checked values only; none (14 days past) → null; anything else refused before the bucket is asked", () => {
    const id = "M-0123456789abcdef";
    expect(gs.getMediaPreview(id, 0)).toBeNull();
    const doc = { v: 1, message_id: id, idx: 0, mime: "image/jpeg", w: 4, h: 3, data: PHOTO_B64 };
    gcs.put(`previews/${id}/0.json`, doc);
    // the copy as its text: the screen checks it and builds the image itself
    const text = gs.getMediaPreview(id, 0);
    expect(typeof text).toBe("string");
    expect(JSON.parse(text!)).toEqual(doc);
    const reads = gcs.log.filter((l) => l.path.includes("previews"));
    expect(reads.map((l) => [l.method, l.path.split("?")[0]])).toEqual([
      ["GET", `/storage/v1/b/${BUCKET}/o/previews%2F${id}%2F0.json`],
      ["GET", `/storage/v1/b/${BUCKET}/o/previews%2F${id}%2F0.json`],
    ]);
    expect(reads.every((l) => l.path.includes("alt=media"))).toBe(true);
    const before = gcs.log.length;
    const bad: Array<[unknown[], RegExp]> = [
      [["M-0123456789ABCDEF", 0], /^메시지 번호 오류$/], [["M-0123", 0], /^메시지 번호 오류$/], [[`../${id}`, 0], /^메시지 번호 오류$/], [[`${id}/0`, 0], /^메시지 번호 오류$/],
      [["msg-001", 0], /^메시지 번호 오류$/], [[null, 0], /^메시지 번호 오류$/], [[id, 10], /^첨부 번호 오류$/], [[id, -1], /^첨부 번호 오류$/], [[id, 0.5], /^첨부 번호 오류$/],
      [[id, "0"], /^첨부 번호 오류$/], [[id, "0.json"], /^첨부 번호 오류$/], [[id, null], /^첨부 번호 오류$/],
    ];
    for (const [args, re] of bad) expect(() => gs.getMediaPreview(...(args as [unknown, unknown])), JSON.stringify(args)).toThrow(re);
    expect(gcs.log.length).toBe(before);
    // the header names the prefix (what the screen may read)
    expect(CODE).toContain(" *   previews/<메시지>/<n>.json 고객이 보낸 사진의 화면 사본 하나(getMediaPreview, 키트 0.12.11 ②)");
  });

  it("kit 0.12.4: Code.gs is in step with the VM bridge - the kinds in the same order, the state files (photo_picks.json); the screen's fixed texts are studio/settings.ts's; STUDIO_THUMBS · STUDIO_PICKS · picks_request pass the bridge's checks", () => {
    // the VM side (build spec Part A · Part C) adds STUDIO_THUMBS · STUDIO_PICKS, photo_picks.json and the texts in the same kit;
    // kit 0.12.5 appends MARK_SET · MARK_CLEAR · MARK_LIST and marks.json on both sides
    expect(plain(gs.REQUEST_KINDS)).toEqual([...REQUEST_KINDS]);
    // kit 0.12.11 appends DISPATCH_CANCEL ([보내기 취소]) and STUDIO_APPROVE ([사진 페이지 승인] - known on both sides, refused by
    // Code.gs: the dedicated address's only)
    expect(plain(gs.REQUEST_KINDS).slice(-8)).toEqual(["MARK_SET", "MARK_CLEAR", "MARK_LIST", "INQUIRY_SEARCH", "PROPOSAL_DRAFT", "SEARCH_THUMBS", "DISPATCH_CANCEL", "STUDIO_APPROVE"]);
    expect(plain(gs.STATE_FILES)).toEqual({ ...STATE_FILES });
    expect(STATE_FILES.marks).toBe("state/marks.json");
    expect(CUSTOMER_PAGES_OFF_TEXT).toBe(PAGES_OFF);
    expect(CUSTOMER_PAGES_APPROVE_OFF).toBe(PAGES_APPROVE_OFF);
    const job = "0a".repeat(16);
    const fifty = Array.from({ length: 50 }, (_, i) => ({ vis: `TA${String(100000 + i)}`, job, idx: [6, 5, 4, 3, 2, 1] }));
    const reqs: Array<[string, Record<string, unknown>]> = [
      [gs.submitRequest({ kind: "STUDIO_THUMBS", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: Array.from({ length: 10 }, (_, i) => `TA${String(100000 + i)}`) }), { vis: Array.from({ length: 10 }, (_, i) => `TA${String(100000 + i)}`) }],
      [gs.submitRequest({ kind: "STUDIO_THUMBS", customer_id: "cus-4", vis: ["KB000003"] }), { customer_id: "cus-4" }],
      [gs.submitRequest({ kind: "STUDIO_PICKS", customer_id: "cus-1", dispatch_id: "dsp-0001", picks: fifty }), { picks: fifty }],
      [gs.submitRequest({ kind: "STUDIO_PICKS", customer_id: "cus-4", picks: [{ vis: "KB000003", job, idx: Array.from({ length: 24 }, (_, i) => 48 - i) }] }), { customer_id: "cus-4" }],
      // review D3: [원본 받기] - a car with all photos of its newest lot, beside one with picks
      [gs.submitRequest({ kind: "STUDIO_PICKS", customer_id: "cus-1", dispatch_id: "dsp-0001", picks: [{ vis: "LA123456", job, all: true }, { vis: "KB000003", job, idx: [2, 1] }] }), { picks: [{ vis: "LA123456", job, idx: [], all: true }, { vis: "KB000003", job, idx: [2, 1] }] }],
      [gs.submitRequest({ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["LA123456"], picks_request: "f".repeat(32) }), { picks_request: "f".repeat(32) }],
    ];
    for (const [id, values] of reqs) {
      const raw = gcs.json(`requests/${id}.json`);
      expect(checkRequest(raw, id, [OWNER]), JSON.stringify(raw)).toMatchObject({ ok: true, request: values });
    }
  });

  it("kit 0.12.5 requests: MARK_SET {customer_id, inquiry_id, vis} · MARK_CLEAR · MARK_LIST {customer_id, inquiry_id} carry exactly those fields - VIS trimmed and upper-cased (1 ~ 200), the inquiry id as it is; a bad inquiry id, a bad, doubled or missing VIS, 0 or 201 cars and any other field are refused", () => {
    const base = ["actor", "at", "gs_version", "id", "kind", "schema_version"];
    const two = Array.from({ length: 200 }, (_, i) => `TA${String(100000 + i)}`);
    const sent: Array<[Record<string, unknown>, string[], Record<string, unknown>]> = [
      [{ kind: "MARK_SET", customer_id: "cus-1", inquiry_id: "Q-20261024093000-a1b2c3", vis: [" ka123456 ", "KB200001"] },
        ["customer_id", "inquiry_id", "vis"], { customer_id: "cus-1", inquiry_id: "Q-20261024093000-a1b2c3", vis: ["KA123456", "KB200001"] }],
      // 200 cars is the most one request marks; the id's case and its . _ : - are kept
      [{ kind: "MARK_SET", customer_id: "cus-4", inquiry_id: "inq-0001", vis: two }, ["customer_id", "inquiry_id", "vis"], { vis: two }],
      [{ kind: "MARK_SET", customer_id: "cus-4", inquiry_id: `Q${"a.B_c:D-".repeat(7)}e9`, vis: ["KA123456"] }, ["customer_id", "inquiry_id", "vis"], { inquiry_id: `Q${"a.B_c:D-".repeat(7)}e9` }],
      [{ kind: "MARK_CLEAR", customer_id: "cus-1", inquiry_id: "inq-0001" }, ["customer_id", "inquiry_id"], { customer_id: "cus-1", inquiry_id: "inq-0001" }],
      [{ kind: "MARK_LIST", customer_id: "cus-1", inquiry_id: "7" }, ["customer_id", "inquiry_id"], { inquiry_id: "7" }],
    ];
    for (const [r, keys, values] of sent) {
      const id = gs.submitRequest(r);
      const req = gcs.json(`requests/${id}.json`)!;
      expect(Object.keys(req).sort(), JSON.stringify(r)).toEqual([...base, ...keys].sort());
      expect(req, JSON.stringify(r)).toMatchObject({ kind: r.kind, actor: OWNER, gs_version: "crm-0.12.11", ...values });
      // the VM part (cloud/bridge.ts) takes them too - checked here once its kinds are in (built in parallel in kit 0.12.5)
      expect(checkRequest(req, id, [OWNER]), JSON.stringify(req)).toMatchObject({ ok: true, request: values });
    }
    const n = gcs.names("requests/").length;
    const set = (over: Record<string, unknown>) => ({ kind: "MARK_SET", customer_id: "cus-1", inquiry_id: "inq-0001", vis: ["KA123456"], ...over });
    const bad: Array<[unknown, RegExp]> = [
      [set({ customer_id: undefined }), /고객 번호가 올바르지 않습니다/],
      [set({ customer_id: "cus\n1" }), /고객 번호가 올바르지 않습니다/],
      [{ kind: "MARK_CLEAR", inquiry_id: "inq-0001" }, /고객 번호가 올바르지 않습니다/],
      ...["", " inq-0001", "inq-0001 ", "-inq", ".inq", "inq 0001", "inq/0001", "inq|0001", "문의-1", "Q".repeat(65), 5, null, undefined].map((x): [unknown, RegExp] => [set({ inquiry_id: x }), /^문의 번호가 올바르지 않습니다$/]),
      [{ kind: "MARK_LIST", customer_id: "cus-1", inquiry_id: "inq\n0001" }, /^문의 번호가 올바르지 않습니다$/],
      [set({ vis: [] }), /^추적할 차량\(VIS\)을 하나 이상 고르세요$/],
      [set({ vis: "KA123456" }), /^추적할 차량\(VIS\)을 하나 이상 고르세요$/],
      [set({ vis: undefined }), /^추적할 차량\(VIS\)을 하나 이상 고르세요$/],
      [set({ vis: [...two, "TB100000"] }), /^추적은 한 번에 200대까지입니다$/],
      ...[["KA12345"], ["KA12345O"], ["KA1234567"], ["KI123456"], ["<b>x</b>"], [12345678], [null]].map((v): [unknown, RegExp] => [set({ vis: v }), /^VIS 는 8자리입니다/]),
      [set({ vis: ["KA123456", " ka123456"] }), /^같은 차량\(VIS\)이 두 번 있습니다: KA123456$/],
      // exactly the contract's fields: anything else - a note, a lot key, the collector's names - is refused, not dropped
      [set({ note: "1순위" }), /^AAA 추적 요청에 넣을 수 없는 값입니다: note$/],
      [set({ lot_key: "kcar|E1001|V1||1" }), /^AAA 추적 요청에 넣을 수 없는 값입니다: lot_key$/],
      [set({ inquiryId: "inq-0001" }), /^AAA 추적 요청에 넣을 수 없는 값입니다: inquiryId$/],
      [set({ dispatch_id: "dsp-0001" }), /^AAA 추적 요청에 넣을 수 없는 값입니다: dispatch_id$/],
      [{ kind: "MARK_CLEAR", customer_id: "cus-1", inquiry_id: "inq-0001", vis: ["KA123456"] }, /^AAA 추적 요청에 넣을 수 없는 값입니다: vis$/],
      [{ kind: "MARK_LIST", customer_id: "cus-1", inquiry_id: "inq-0001", customerRef: "cus-1" }, /^AAA 추적 요청에 넣을 수 없는 값입니다: customerRef$/],
      [{ kind: "mark_set", customer_id: "cus-1", inquiry_id: "inq-0001", vis: ["KA123456"] }, /알 수 없는 요청/],
    ];
    for (const [req, re] of bad) expect(() => gs.submitRequest(req), JSON.stringify(req)).toThrow(re);
    expect(gcs.names("requests/")).toHaveLength(n);
    // Code.gs's limits are the contract's (build spec §1: MARK_SET_MAX · MARK_REF_RE in studio/contract.ts)
    expect([gs.MAX_MARK_VIS, String(gs.MARK_REF_RE)]).toEqual([MARK_SET_MAX, String(MARK_REF_RE)]);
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
/**
 * Chromium's shared memory stays in /dev/shm when that has room: Playwright's default --disable-dev-shm-usage puts it in
 * /tmp, where a renderer that ends with the browser can leave its files behind.
 */
const SHM_ROOMY = (() => {
  try {
    const s = statfsSync("/dev/shm");
    return s.bavail * s.bsize >= 1024 ** 3;
  } catch {
    return false;
  }
})();
const LAUNCH = { headless: true, ...(SHM_ROOMY ? { ignoreDefaultArgs: ["--disable-dev-shm-usage"] } : {}), ...(PW?.executablePath ? { executablePath: PW.executablePath } : {}) };
/* the buyer list's order, a table's cells, no markup run, the 대화 tab in 바이어 mode (kit 0.10.0) */
const buyerOrder = (page: any): Promise<string[]> => page.locator("#buyerList button.contact[data-buyer]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-buyer")));
const cells = (rows: any): Promise<string[][]> => rows.evaluateAll((trs: Element[]) => trs.map((tr) => Array.from(tr.children).map((td) => td.textContent ?? "")));
const noXss = (page: any) => page.evaluate(() => ({ xss: (window as unknown as Record<string, unknown>).__xss ?? null, tags: document.querySelectorAll("main img, main script, main b").length }));
/** kit 0.12.9 (Q171): no deal number (D-0001) anywhere a person reads - the page's text, the open dialog, tooltips and labels. */
const noDealNumber = (page: any): Promise<boolean> =>
  page.evaluate(() => {
    const roots = [document.querySelector("main"), document.getElementById("dlg")].filter((r): r is HTMLElement => !!r);
    const text = roots.map((r) => `${r.innerText} ${Array.from(r.querySelectorAll("[title], [aria-label]")).map((e) => `${e.getAttribute("title") ?? ""} ${e.getAttribute("aria-label") ?? ""}`).join(" ")}`).join(" ");
    return !/D-\d{4,}/u.test(text);
  });
/** The synthetic D-0012's title: with no chain number (no ERP number, no 탐색번호) the screen names the deal by it. */
const D12_TITLE = "쏘렌토 MQ4 2.2 디젤 2021 · 52,000 km";
/** kit 0.12.9 (새 거래는 문의에서만): why [새 거래] is off - for a customer with no inquiry, for a message no inquiry came from. */
const DEAL_NO_INQ = "이 고객의 문의가 없습니다 (최근 14일) — 새 거래는 문의(탐색번호)에서만 만듭니다";
const DEAL_MSG_NO_INQ = "이 메시지의 문의가 없습니다 — 새 거래는 문의(탐색번호)에서만 만듭니다";
async function buyerMode(page: any): Promise<void> {
  await page.click('nav button[data-tab="chat"]');
  await page.click('.seg button[data-chat-mode="buyer"]');
  await page.locator("#buyerList").waitFor();
}
/** Click 새로고침 and wait until that refresh is drawn: every refresh that lands rewrites #updated, after its redraw. */
async function refreshed(page: any): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__drawn = 0;
    w.__drawObs?.disconnect();
    w.__drawObs = new MutationObserver(() => w.__drawn++);
    w.__drawObs.observe(document.querySelector("#updated"), { childList: true, characterData: true, subtree: true });
  });
  await page.click("#refresh");
  await page.waitForFunction(() => (window as unknown as Record<string, number>).__drawn > 0);
}
/* where the buyer list and the info pane are scrolled; whether a buyer's row is inside the list's visible part */
const place = (page: any): Promise<{ list: number; info: number }> =>
  page.evaluate(() => ({ list: Math.round(document.querySelector("#buyerList")!.scrollTop), info: Math.round(document.querySelector("#tab-chat aside.info")!.scrollTop) }));
const inView = (page: any, code: string): Promise<boolean> =>
  page.evaluate((c: string) => {
    const ul = document.querySelector("#buyerList")!;
    const b = Array.from(ul.querySelectorAll("button.contact")).find((e) => e.getAttribute("data-buyer") === c);
    if (!b) return false;
    const r = b.getBoundingClientRect(), u = ul.getBoundingClientRect();
    return r.top >= u.top && r.bottom <= u.bottom;
  }, code);
/* R5 M2: a buyer list longer than a page of 200 - 450 more buyers "KZ.PAGE BUYER 0000" … (one contract each; DEEP, on the
   second page, with 40 so the info pane scrolls on 계약 내역) - and 60 more WhatsApp customers, so the 대화 list scrolls.
   added: buyers "KZ.ADDED BUYER 000" … that come before all of them (a later import) */
const DEEP = "KZ.PAGE BUYER 0300";
function longState(added = 0): CloudState {
  const st = buyerState();
  const kz = st.buyers.buyers.find((b) => b.code === KZ)!;
  const extra: CloudBuyer[] = [...Array.from({ length: added }, (_, i) => `KZ.ADDED BUYER ${String(i).padStart(3, "0")}`), ...Array.from({ length: 450 }, (_, i) => `KZ.PAGE BUYER ${String(i).padStart(4, "0")}`)].map((code) => {
    const contracts = code === DEEP ? Array.from({ length: 40 }, (_, k) => ({ ...kz.contracts[0]!, vid: `vp-${k}`, no: `G9_20261005-${k + 2}` })) : kz.contracts.slice(0, 1);
    return { ...kz, code, name: code.slice(3), aliases: [], customers: [], telegram: null, contracts, totals: { ...kz.totals, contracts: contracts.length } };
  });
  const plain = st.customers.customers.find((c) => c.customer_id === "cus-2")!;
  const cards = Array.from({ length: 60 }, (_, i) => {
    const t = new Date(FIXTURE_NOW.getTime() - (600 + i) * 60_000).toISOString();
    return { ...plain, customer_id: `cus-p${String(i).padStart(2, "0")}`, name: `Page Customer ${i}`, phone_last4: String(1000 + i), last_in_at: t, last_at: t };
  });
  return { ...st, buyers: { ...st.buyers, buyers: [...st.buyers.buyers, ...extra] }, customers: { ...st.customers, customers: [...st.customers.customers, ...cards] } };
}

describe.skipIf(!PW)("Index.html in Chromium (google.script.run stub -> Code.gs -> mock GCS)", () => {
  let browser: any;
  let gcs: MockGcs;
  let gs: Gs;

  beforeAll(async () => {
    browser = await PW!.pw.chromium.launch(LAUNCH);
  });
  afterAll(async () => {
    await browser?.close();
  });
  beforeEach(() => {
    gcs = new MockGcs();
    seed(gcs);
    gs = loadCode(gcs);
  });

  /** `before` runs on the page before it loads (an extra init script). */
  async function open(width = 390, before?: (page: any) => Promise<void>) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    const problems: string[] = [];
    page.on("console", (m: any) => {
      if (m.type() === "error") problems.push(m.text());
    });
    page.on("pageerror", (e: Error) => problems.push(e.message));
    await page.exposeFunction("__gs", (name: string, argsJson: string) => {
      const fn = gs[name];
      if (typeof fn !== "function" || !/^(getState|submitRequest|requestResult|getTest|getThumbs|getThumbPack|getMediaPreview)$/.test(name)) return JSON.stringify({ error: `no function ${name}` });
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
    await before?.(page);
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
      // kit 0.12.9 (Q168): a car whose auction is under way is marked for the approver; none on the others
      expect(await card.locator("[data-auction-note]").allTextContents()).toEqual(["경매 진행 중 (오늘 18:00 마감) — 승인 전에 낙찰 여부를 확인하세요"]);
      expect(internal).toContain("경매 상태");
      expect(await first.locator("[data-auction-note]").count()).toBe(0);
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
      for (const s of ["발송 승인 대기", "오늘 메시지", "미처리", "오늘 문의", "임의 검색 (최근 20건)", "메시지 단계 (Claude · 제안만)", "Claude 2건 (오늘 2) · 담당자 1건 (Claude 와 다름 1) · 기다림 3 · 실패 0", "문의·검색", "AAA 검색: 시험 대역 — gs://g9-aaa-data-test/norm/ · 최근 2026-10-06", "crm-0.12.11", "0.5.0", BUCKET, OWNER, "만든 시각 2026-10-11 11:59"]) expect(sum, s).toContain(s);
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
      expect(req).toMatchObject({ schema_version: 1, kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0001", note: "가격 확인함", actor: OWNER, gs_version: "crm-0.12.11" });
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

  it("발송 승인 › 최근 결정 (kit 0.12.10): the recipient and the Telegram send state; [대화] opens that customer's conversation - only for one the 대화 tab has; a VM before it: the line as before", async () => {
    const st = telegramState();
    const at = (minAgo: number) => new Date(FIXTURE_NOW.getTime() - minAgo * 60_000).toISOString();
    const tg = { customer_id: "cus-4", name: TG_NAME, channel: "telegram" };
    const by = `apps-script:${OWNER}`;
    const PRIVACY = "받는 사람의 개인정보 설정 · 차단으로 보낼 수 없습니다(USER_PRIVACY_RESTRICTED)";
    seed(gcs, {
      ...st,
      approvals: {
        ...st.approvals,
        recent_decided: [
          { dispatch_id: "dsp-0010", status: "approved", decided_by: by, decided_at: at(3), customer: tg, send_state: "sent", sent_at: at(2), send_error: null, send_at: null },
          { dispatch_id: "dsp-0011", status: "approved", decided_by: by, decided_at: at(4), customer: tg, send_state: "failed", sent_at: null, send_error: PRIVACY, send_at: null },
          { dispatch_id: "dsp-0012", status: "approved", decided_by: by, decided_at: at(5), customer: tg, send_state: "queued", sent_at: null, send_error: null, send_at: at(5) },
          // a customer the 대화 tab does not have: no [대화] (it would open another customer's)
          { dispatch_id: "dsp-0013", status: "rejected", decided_by: by, decided_at: at(6), customer: { customer_id: "cus-gone", name: "Old Buyer", channel: "whatsapp" }, send_state: null, sent_at: null, send_error: null, send_at: null },
          ...st.approvals.recent_decided,
          // a VM before the review: no recipient, no send columns
          { dispatch_id: "dsp-0014", status: "approved", decided_by: by, decided_at: at(200) } as never,
        ],
      },
    });
    const { page, problems } = await open(390);
    try {
      const item = (id: string) => page.locator(`li[data-decided="${id}"]`);
      const row = (id: string) => item(id).locator(".row");
      expect(await page.locator("li[data-decided]").count()).toBe(6);
      // sent: when; failed: why (red); queued: waiting - each with the customer (Telegram chip, the name as text) and [대화]
      expect(await item("dsp-0010").getAttribute("data-send-state")).toBe("sent");
      expect(await row("dsp-0010").textContent()).toBe(`Telegram${TG_NAME}보냄 · 11:58대화`);
      expect(await row("dsp-0010").locator(".send.ok").count()).toBe(1);
      expect(await row("dsp-0011").locator(".send.bad").textContent()).toBe(`보내지 못함: ${PRIVACY}`);
      expect(await row("dsp-0012").locator(".send").textContent()).toBe("보낼 차례");
      for (const id of ["dsp-0010", "dsp-0011", "dsp-0012"]) expect(await row(id).locator('button[data-act="open-chat"]').count(), id).toBe(1);
      expect(await row("dsp-0013").textContent()).toBe("WhatsAppOld Buyer");
      expect(await item("dsp-0013").getAttribute("data-send-state")).toBeNull();
      // WhatsApp (no send columns): the customer and [대화] only - the name is text, never markup
      expect(await row("dsp-0000").textContent()).toBe(`WhatsApp${XSS_NAME}대화`);
      expect(await item("dsp-0014").locator(".row").count()).toBe(0);
      expect(await item("dsp-0014").textContent()).toBe(`승인 10-11 08:40 · ${by} · dsp-0014`);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss ?? null)).toBeNull();
      // [대화]: the 대화 tab on that customer's conversation
      await row("dsp-0011").locator('button[data-act="open-chat"]').click();
      await page.locator('section.thread[aria-label]').first().waitFor();
      expect(await page.locator("#tab-chat").isVisible()).toBe(true);
      expect(await page.locator("section.thread").getAttribute("aria-label")).toBe(`${TG_NAME} 대화`);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("요약 › Business 봇 확인 (kit 0.12.10): the VM's lines when the Business bot does not see what the company account sends - none when nothing is wrong", async () => {
    const st = buyerState();
    const checks = [
      "발송 계정(MTProto …0001)이 Business 봇을 연결한 허용 계정(…0002)이 아닙니다 — 앱에서 쓴 메시지 · 고객 답장이 들어오지 않습니다(같은 계정에 봇을 연결하거나 그 계정으로 sudo g9crm cred set tg-user)",
      "Business 봇이 보낸 메시지를 받지 못함 2건(최근 24시간) — 앱에서 쓴 메시지 · 고객 답장도 들어오지 않을 수 있음 · 봇 연결 확인",
    ];
    seed(gcs, { ...st, buyers: { ...st.buyers, telegram: { ...st.buyers.telegram, checks } } });
    const { page, problems } = await open(390);
    const dd = () => page.locator('[data-card="buyers"] dd[data-sum="tg-checks"]');
    try {
      await page.click('nav button[data-tab="summary"]');
      expect(await dd().locator("div").allTextContents()).toEqual(checks);
      expect(await dd().getAttribute("class")).toBe("bad");
      const dts = await page.locator('[data-card="buyers"] dt').allTextContents();
      expect(dts.slice(-2)).toEqual(["Telegram 발송", "Business 봇 확인"]);
      expect(await noHorizontalScroll(page)).toBe(true);
      // nothing wrong (or a VM before it: no field): no row
      for (const telegram of [{ ...st.buyers.telegram, checks: [] }, (({ checks: _c, ...t }) => t)(st.buyers.telegram)]) {
        gcs.put("state/buyers.json", { ...st.buyers, telegram });
        await refreshed(page);
        expect(await dd().count()).toBe(0);
        expect(await page.locator('[data-card="buyers"] dt').allTextContents()).not.toContain("Business 봇 확인");
      }
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("요약 › Telegram 받기 (kit 0.12.11, owner 2026-10-26 ② \"고객 메세지 수신 불가\"): summary.json telegram_receive as rows - a '!!' row with what to do on the VM for each problem, the chatbot scope under them; no card from a VM before it", async () => {
    const st = syntheticState();
    const base = st.summary.telegram_receive!;
    seed(gcs, st);
    const { page, problems } = await open(390);
    const card = () => page.locator('[data-card="tg-receive"]');
    const rows = async () => {
      const dts = await card().locator("dt").allTextContents();
      const dds = await card().locator("dd").allTextContents();
      return dts.map((k: string, i: number) => `${k}: ${dds[i]}`);
    };
    const put = async (r: Record<string, unknown> | null) => {
      const summary: Record<string, unknown> = { ...st.summary };
      if (r) summary.telegram_receive = { ...base, ...r };
      else delete summary.telegram_receive;
      gcs.put("state/summary.json", summary);
      await refreshed(page);
    };
    try {
      await page.click('nav button[data-tab="summary"]');
      // all well: plain rows, no '!!', no hint
      expect(await rows()).toEqual([
        "받기 작업 (tg-worker): 돌고 있음",
        "봇: 정상 · Business Mode 켜짐",
        "웹훅: 이 CRM 주소로 등록됨",
        "회사 계정 연결: 허용 1",
        "마지막 수신: 2026-10-11 11:55",
        "받지 못한 고객 대화: 없음 (회사 계정 대화 목록 기준)",
      ]);
      expect(await card().locator("dd.bad").count()).toBe(0);
      expect(await card().locator('[data-tgr="hint"]').count()).toBe(0);
      // the card comes right after 현황
      expect(await page.locator("#tab-summary .card h3").allTextContents()).toEqual(expect.arrayContaining(["현황", "Telegram 받기 (고객 메시지)"]));
      const order = await page.locator("#tab-summary .card h3").allTextContents();
      expect(order.indexOf("Telegram 받기 (고객 메시지)")).toBe(order.indexOf("현황") + 1);

      // everything that can go wrong at once - (review) the off connections are a stranger's (no allowed account has
      // none on): information; the attachments that failed are an all-time count: information; held updates go after
      // the worker's TG_HELD_DAYS
      await put({
        business_mode: false, webhook_error_at: "2026-10-11T02:30:00.000Z", connections: { allowed: 0, pending: 1, disabled: 2, allowed_off: 0 }, held: 3, held_days: 10, parked: 1, last_update_at: null, missed_chats: 4, media_failed: 2,
      });
      const ALLOW = "VM 에서 sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>";
      expect(await rows()).toEqual([
        "받기 작업 (tg-worker): 돌고 있음",
        "봇: !! Business Mode 꺼짐 — @BotFather › Bot Settings › Business Mode",
        "웹훅: !! 전달 실패 2026-10-11 11:30 뒤 받은 것 없음 — VM 에서 sudo g9crm log tg-webhook",
        `회사 계정 연결: !! 허용된 연결 없음 — ${ALLOW}`,
        `허용 대기: !! 1개 계정 — ${ALLOW}`,
        "꺼진 연결: 2개",
        `보류 (허용 전): !! 3건 — 10일 지나면 지움 — ${ALLOW}`,
        "처리 못 한 업데이트: !! 1건 — VM 에서 sudo g9crm log tg-worker",
        "마지막 수신: !! 아직 없음 — 다른 계정에서 회사 계정으로 시험 메시지 → VM 에서 sudo g9crm tg status",
        "받지 못한 고객 대화: !! Business 봇이 받지 못한 고객 대화 4개 — 챗봇 대화 범위(모든 1:1 대화)를 확인하세요",
        "첨부 받기 실패: 2건 (전체 기간) — 다시 받기: VM 에서 sudo g9crm tg media-retry",
      ]);
      expect(await card().locator("dd.bad").count()).toBe(8);
      expect(await card().locator('dd[data-tgr="disabled"]').getAttribute("class")).toBeNull();
      expect(await card().locator('dd[data-tgr="media"]').getAttribute("class")).toBeNull();
      expect(await card().locator('dd[data-tgr="missed"]').getAttribute("class")).toBe("bad");
      expect(await card().locator('[data-tgr="hint"]').textContent()).toBe(
        "차례대로 점검: VM 에서 sudo g9crm tg status 의 [수신 점검]. 챗봇 설정 — 대화 범위: '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가. '선택한 대화만'은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로).",
      );
      expect(await noHorizontalScroll(page)).toBe(true);
      // (review) the company account (allowed) switched its connection off: that is the '!!' - one row, the fix is to
      // switch it on again; a second allowed account still on: its own row; a worker that did not say its TG_HELD_DAYS
      await put({ connections: { allowed: 0, pending: 0, disabled: 1, allowed_off: 1 }, held: 2, held_days: null });
      let r0 = await rows();
      expect(r0).toContain("회사 계정 연결: !! 꺼짐 (허용한 계정 1) — 회사 계정의 Telegram 앱 › 비즈니스 › 챗봇에서 다시 켜기");
      expect(r0).toContain("꺼진 연결: 1개");
      expect(r0).toContain(`보류 (허용 전): !! 2건 — 허용하지 않으면 지움 — ${ALLOW}`);
      expect(r0.some((l: string) => l.startsWith("꺼진 회사 계정 연결"))).toBe(false);
      await put({ connections: { allowed: 1, pending: 0, disabled: 1, allowed_off: 1 } });
      r0 = await rows();
      expect(r0).toContain("회사 계정 연결: 허용 1");
      expect(r0).toContain("꺼진 회사 계정 연결: !! 1개 계정 — 회사 계정의 Telegram 앱 › 비즈니스 › 챗봇에서 다시 켜기");
      // a VM before the review sends no allowed_off: its off connections are information
      await put({ connections: { allowed: 1, pending: 0, disabled: 3 } });
      expect(await card().locator('dd[data-tgr="disabled"]').textContent()).toBe("3개");
      expect(await card().locator("dd.bad").count()).toBe(0);
      // no account connected yet (the chatbot step), another program's webhook, a token Telegram refuses
      await put({ connections: { allowed: 0, pending: 0, disabled: 0, allowed_off: 0 }, webhook: "other", bot_ok: false, api_error: "AUTH" });
      const r1 = await rows();
      expect(r1).toContain("봇: !! 토큰이 거절됨 — @BotFather 에서 토큰 확인 → VM 에서 sudo g9crm cred set telegram");
      expect(r1).toContain("웹훅: !! 다른 주소에 걸려 있음 — VM 에서 sudo g9crm tg status");
      expect(r1).toContain(`회사 계정 연결: !! 허용된 연결 없음 — 회사 계정 앱 › 설정 › Telegram Business › 챗봇 연결 → ${ALLOW}`);
      await put({ webhook: "none", api_error: "NETWORK" });
      expect((await rows()).slice(1, 3)).toEqual(["봇: !! Bot API 확인 실패 (NETWORK) — VM 에서 sudo g9crm log tg-worker", "웹훅: !! 등록 안 됨 — VM 에서 sudo g9crm tg webhook"]);
      // the worker stopped; its file missing on a VM that has received before
      await put({ worker: "stale", worker_at: "2026-10-11T02:40:00.000Z", bot_ok: null, business_mode: null, webhook: null });
      expect((await rows()).slice(0, 3)).toEqual(["받기 작업 (tg-worker): !! 멈춤 (마지막 기록 2026-10-11 11:40) — VM 에서 sudo g9crm log tg-worker", "봇: 확인 전", "웹훅: 확인 전"]);
      await put({ worker: "none", bot_ok: null, business_mode: null, webhook: null });
      expect((await rows())[0]).toBe("받기 작업 (tg-worker): !! 상태 파일 없음 (꺼져 있거나 시작 중) — VM 에서 sudo g9crm log tg-worker");
      // nothing set up yet (no bot token): that one row
      await put({ worker: "none", bot_ok: null, business_mode: null, webhook: null, connections: { allowed: 0, pending: 0, disabled: 0, allowed_off: 0 }, last_update_at: null, missed_chats: null });
      expect(await rows()).toEqual(["받기 작업 (tg-worker): !! 꺼짐 — 봇 토큰 없음 — VM 에서 sudo g9crm cred set telegram"]);
      // the session's count not known: no row
      await put({ missed_chats: null });
      expect((await rows()).some((l: string) => l.startsWith("받지 못한 고객 대화"))).toBe(false);
      // a VM before 0.12.11: no card
      await put(null);
      expect(await card().count()).toBe(0);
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

  it("문의·검색 (kit 0.12.6): 대화별 인쿼리 · 탐색 내역 (read only, grouped by customer, [대화에서 열기]) and 임의 검색 with its history - a row opens its result; 입력 값 and AAA 반환 값, markup as text, 390 px", async () => {
    const { page, problems } = await open();
    try {
      expect(await page.locator("nav button").first().getAttribute("data-tab")).toBe("chat");
      await page.click('nav button[data-tab="inquiries"]');
      expect(await page.locator("#tab-inquiries").isVisible()).toBe(true);
      expect(await page.locator("#testText").getAttribute("maxlength")).toBe("2000");
      expect(await page.textContent("#testBackend")).toBe("AAA 검색: 시험 대역 — gs://g9-aaa-data-test/norm/ · 최근 2026-10-06");
      expect(await page.locator("#inq-form h3").allTextContents()).toEqual(["임의 검색", "임의 검색 이력"]);
      // the real inquiries only, grouped by customer; the 임의 검색 are the history's
      expect(await page.locator("li.inq[data-inquiry]").count()).toBe(1);
      const g = page.locator('section.inq-group[data-inq-customer="cus-1"]');
      expect(await g.locator("strong").first().textContent()).toBe(`${XSS_NAME} …0101`);
      expect(await g.locator('button[data-act="open-chat"]').count()).toBe(1);
      const head = await page.textContent('li[data-inquiry="inq-0001"] .head');
      for (const s of [`${XSS_NAME} …0101`, "1 인쿼리", "반환 값 없음"]) expect(head, s).toContain(s);
      expect(await page.locator('li[data-inquiry="inq-0001"] [data-inq-step]').getAttribute("data-inq-step")).toBe("1");
      // the history: who · what · the result; a failed search says why
      expect(await page.locator("#adhocItems li[data-adhoc]").evaluateAll((els) => els.map((e) => e.getAttribute("data-adhoc")))).toEqual(["tst-0001", "tst-0000"]);
      const h1 = await page.textContent('li[data-adhoc="tst-0001"]');
      for (const s of ["owner@example.com", "검색 3 · 추천 1", XSS_TEXT]) expect(h1, s).toContain(s);
      expect(h1).not.toContain("second line");
      const h0 = await page.textContent('li[data-adhoc="tst-0000"]');
      for (const s of ["kim@example.com", "실패", "시간 안에 끝나지 않았습니다"]) expect(h0, s).toContain(s);
      // a row opens its result (one of the last 20 - in inquiries.json): both sections and the hit table, no tick (read only), [사진 보기]
      await page.click('li[data-adhoc="tst-0001"] button');
      const d = page.locator("#testOut [data-test-result]");
      await d.waitFor();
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
      expect(await d.locator("input[data-mark-vis], [data-mark-bar]").count()).toBe(0);
      expect(await d.locator('button[data-act="search-photos"]').textContent()).toBe("사진 보기 (1대)");
      expect(await page.getAttribute('li[data-adhoc="tst-0001"] button', "aria-pressed")).toBe("true");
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
      // [대화에서 열기]: the customer's conversation
      await g.locator('button[data-act="open-chat"]').click();
      expect(await page.locator("#tab-chat").isVisible()).toBe(true);
      expect(await page.locator('[data-inq-strip="inq-0001"]').count()).toBe(1);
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
      // kit 0.12.6: an 임의 검색 opens from its history row
      await page.click('li[data-adhoc="tst-0001"] button');
      const cells = await page.locator("#testOut [data-test-result] table.hits tbody tr.pick td").allTextContents();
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
      expect(await page.textContent('button.contact[data-customer="cus-1"]')).toContain("KZ · 거래 5/13 견적 전송 · 창 23시간");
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
      // kit 0.12.9 (Q171): the deal by its chain number, else its title - never its D-number (D-0012 has neither number here)
      expect(await thread.locator("[data-deal-strip] [data-deal-ref]").textContent()).toBe(D12_TITLE);
      expect(await thread.locator("[data-deal-strip]").textContent()).toContain(`${D12_TITLE}5/13 견적 전송`);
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
      expect(await assist.textContent()).toContain(`송금 알림 · 증빙 — ${XSS_TEXT} 투싼 NX4 2022 · 5 견적 전송 → 6 송금`);
      await assist.locator('[data-act="suggest-stage"]').click();
      expect(await page.locator("#stTo").inputValue()).toBe("6");
      await page.fill("#stNote", "증빙 확인");
      await page.click('[data-act="stage-save"]');
      await page.locator("#pendingReq", { hasText: "VM 처리 대기 1건" }).waitFor();
      expect(lastReq()).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0009", stage: 6, stages: 13, message_id: "msg-004", note: "증빙 확인", actor: OWNER });
      const r = await page.evaluate(() => ({ xss: (window as unknown as Record<string, unknown>).__xss ?? null, tags: document.querySelectorAll("main img, main script, main b").length }));
      expect(r).toEqual({ xss: null, tags: 0 });
      expect(await noDealNumber(page)).toBe(true);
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
      // kit 0.12.8: 진행 | 보류 | 완료 | 취소 | 전체 with their numbers, 진행 first (D-0007 is on hold)
      expect(await page.locator(".seg button[data-status]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-status"), e.textContent, e.getAttribute("aria-pressed")]))).toEqual([
        ["open", "진행2", "true"], ["hold", "보류1", "false"], ["done", "완료0", "false"], ["cancelled", "취소0", "false"], ["all", "전체3", "false"]]);
      expect(await tiles()).toEqual(["D-0012", "D-0009"]); // by customer name: <img…>Ivan, 이름 없음
      // kit 0.12.6: 인쿼리 1–3 · 계약 4–9 · 물류 10–13 (kit 0.12.8: counted in the class picked)
      expect(await page.locator(".groups button[data-group]").evaluateAll((els) => els.map((e) => e.getAttribute("data-group")))).toEqual(["inquiry", "contract", "logistics"]);
      expect(await page.locator('.groups button[data-group="inquiry"] strong').textContent()).toBe("0건");
      expect(await page.locator('.groups button[data-group="contract"] strong').textContent()).toBe("2건");
      await page.click('.groups button[data-group="contract"]');
      expect(await tiles()).toEqual(["D-0012", "D-0009"]);
      await page.click('.groups button[data-group="contract"]');
      await page.click('.seg button[data-status="hold"]');
      expect(await tiles()).toEqual(["D-0007"]);
      expect(await page.locator('.groups button[data-group="inquiry"] strong').textContent()).toBe("1건");
      await page.click('.seg button[data-status="all"]');
      expect(await tiles()).toEqual(["D-0012", "D-0007", "D-0009"]); // by customer name: <img…>Ivan, Test Buyer, 이름 없음
      await page.click('.seg button[data-status="open"]');
      await page.click('.seg button[data-mode="board"]');
      expect(await page.locator('.board .col[data-col="contract"] button.deal-tile').count()).toBe(2);
      expect(await page.textContent('button.deal-tile[data-deal="D-0009"]')).toContain(`${XSS_TEXT} 투싼 NX4 2022`);
      // the deal dialog: money, the 13 steps, the events
      await page.click('button.deal-tile[data-deal="D-0012"]');
      const dlg = page.locator("#dlg");
      expect(await dlg.locator(".money").textContent()).toBe("제시가USD 18,400PI PI-2026-0012USD 18,400받은 금액USD 0남은 금액USD 18,400");
      expect(await dlg.locator("ol.steps li").count()).toBe(13);
      expect(await dlg.locator('ol.steps li.now').getAttribute("data-step")).toBe("5");
      expect(await dlg.textContent()).toContain(`${D12_TITLE} → 3 제시 · 제시 재고 · 가격`);
      // kit 0.12.9 (Q171): the dialog's title and every line without the D-number; PI as before (no ERP 견적번호 on this deal)
      expect(await page.textContent("#dlgTitle")).toBe("거래 상세");
      expect(await noDealNumber(page)).toBe(true);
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
      expect(lastReq()).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 7, stages: 13, amount: 5520, paid_on: "2026-10-10" });
      answer(lastReq(), false, "7단계(입금 확인)에서 거래가 이미 바뀌었습니다");
      await page.locator('button.deal-tile[data-deal="D-0012"] .status.fail', { hasText: "실패: 7단계(입금 확인)에서 거래가 이미 바뀌었습니다" }).waitFor({ timeout: 5000 });
      // 수정: only the changed fields (kit 0.12.9: no PI number · amount fields - the 견적 comes from the ERP)
      await page.click('button.deal-tile[data-deal="D-0009"]');
      await dlg.locator('[data-act="deal-edit"]').click();
      expect(await page.textContent("#dlgTitle")).toBe("거래 수정");
      expect(await page.locator("#edPiNo, #edPiAmount").count()).toBe(0);
      expect(await page.textContent("#dlg [data-pi-erp]")).toBe("견적 번호 · 금액은 ERP 에서 옵니다 — 여기서 고치지 않습니다");
      await page.selectOption("#edStatus", "hold");
      await page.fill("#edTerms", "FOB 부산");
      await page.click('[data-act="edit-save"]');
      await page.locator('button.deal-tile[data-deal="D-0009"] .status.wait').waitFor();
      expect(lastReq()).toMatchObject({ kind: "DEAL_EDIT", deal_id: "D-0009", fields: { status: "hold", terms: "FOB 부산" } });
      expect(Object.keys(lastReq().fields as object).sort()).toEqual(["status", "terms"]);
      // 새 거래 - kit 0.12.9: from an inquiry only; Test Buyer has none (inquiries.json): [만들기] off and why
      await page.click('#tab-deals [data-act="new-deal"]');
      await page.selectOption("#dcCust", "cus-2");
      expect(await page.textContent("#dlg [data-need-inq]")).toBe(DEAL_NO_INQ);
      expect(await page.locator('[data-act="create-save"]').isDisabled()).toBe(true);
      expect(await page.locator("#dcInq").isDisabled()).toBe(true);
      expect(await page.locator("#dcInq option").evaluateAll((els) => els.map((e) => [(e as HTMLOptionElement).value, e.textContent]))).toEqual([["", "문의 없음 (최근 14일)"]]);
      expect(await page.locator("[data-deal-preview]").isHidden()).toBe(true);
      await page.selectOption("#dcCust", "cus-1");
      expect(await page.locator("#dlg [data-need-inq]").isHidden()).toBe(true);
      expect(await page.inputValue("#dcInq")).toBe("inq-0001");
      await page.click('[data-act="create-save"]');
      await page.locator("#dlgErr", { hasText: "차량(거래 이름)을 입력하세요" }).waitFor();
      await page.fill("#dcTitle", "포터2 2020 · 2대");
      await page.fill("#dcOffer", "24000");
      await page.click('[data-act="create-save"]');
      await page.locator("#pendingReq", { hasText: "VM 처리 대기" }).waitFor();
      expect(lastReq()).toMatchObject({ kind: "DEAL_CREATE", customer_id: "cus-1", inquiry_id: "inq-0001", title: "포터2 2020 · 2대", stage: 1, stages: 13, currency: "USD", offer_amount: 24000 });
      expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss ?? null)).toBeNull();
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("거래 진행 (kit 0.12.8, 요청 ③ ④): 진행 | 보류 | 완료 | 취소 | 전체, each group box with chips only for its stages holding deals of that class, the class chip on every tile, the board by stage; 390 px", async () => {
    // the synthetic deals plus D-0020 11 선적 대기 (진행) · D-0021 13 서류 (완료) · D-0022 6 송금 (취소) · D-0023 10 입고 (보류, with an
    // ERP suggestion an older VM sent for it); the VM's all-time numbers on top
    const st = syntheticState();
    const at = (minAgo: number) => new Date(FIXTURE_NOW.getTime() - minAgo * 60_000).toISOString();
    const base = st.customers.deals[0]!;
    const more = (over: Partial<CloudCustomers["deals"][number]> & Pick<CloudCustomers["deals"][number], "deal_id" | "customer_id" | "title" | "stage" | "status">) =>
      ({ ...base, offer_amount: null, pi_no: null, pi_amount: null, terms: null, proposal: {}, docs: {}, updated_at: at(90), stage_at: at(90), ...over });
    const deals: CloudCustomers["deals"] = [
      ...st.customers.deals,
      more({ deal_id: "D-0020", customer_id: "cus-2", title: "포터2 2020", stage: 11, status: "open", updated_at: at(30) }),
      more({ deal_id: "D-0021", customer_id: "cus-1", title: "봉고3 2019", stage: 13, status: "done", docs: { export_declaration: { state: "sent", at: at(100) } } }),
      more({ deal_id: "D-0022", customer_id: "cus-3", title: "스타렉스 2018", stage: 6, status: "cancelled", erp_facts: [{ stage: 5, what: "P/I", date: "2026-10-01" }] }),
      more({ deal_id: "D-0023", customer_id: "cus-2", title: `${XSS_TEXT} 그랜저 2020`, stage: 10, status: "hold", stage_hint: { to: 11, why: "선적 대기", amount_krw: null, add_krw: null, date: "2026-10-10" }, erp_facts: [{ stage: 10, what: "입고", date: "2026-10-05" }] }),
    ];
    const state = { ...st, summary: { ...st.summary, counts: { ...st.summary.counts, deals_active: 5, deals_by_status: { open: 3, hold: 2, done: 7, cancelled: 1 } } }, customers: { ...st.customers, deals } };
    seed(gcs, state);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="deals"]');
      const tiles = () => page.locator("button.deal-tile[data-deal]").evaluateAll((els) => els.map((e) => e.getAttribute("data-deal")));
      const seg = () => page.locator(".seg button[data-status]").evaluateAll((els) => els.map((e) => e.textContent));
      // each box: its group, the number, the chips (stage, text, count), the line shown when no stage holds a deal
      const boxes = () =>
        page.locator(".groups > div[data-group-box]").evaluateAll((els) =>
          els.map((b) => ({
            group: b.getAttribute("data-group-box"),
            n: b.querySelector("button[data-group] strong")!.textContent,
            chips: Array.from(b.querySelectorAll("button.chip[data-stage]")).map((c) => [c.getAttribute("data-stage"), c.textContent, c.querySelector(".n")!.textContent]),
            none: b.querySelector(".stagechips .none")?.textContent ?? null,
          })),
        );
      expect(await seg()).toEqual(["진행3", "보류2", "완료1", "취소1", "전체7"]);
      expect(await page.locator('.seg button[data-status="done"]').getAttribute("title")).toBe("최근 90일에 바뀐 거래");
      expect(await page.textContent("[data-deal-note]")).toBe("완료 · 취소: 최근 90일에 바뀐 거래 — 전체 기간 완료 7 · 취소 1건");
      // 진행 (the default): only the stages holding a deal in progress, a group's number the sum of its chips
      expect(await boxes()).toEqual([
        { group: "inquiry", n: "0건", chips: [], none: "진행 중인 단계 없음" },
        { group: "contract", n: "2건", chips: [["5", "5 견적 전송2", "2"]], none: null },
        { group: "logistics", n: "1건", chips: [["11", "11 선적 대기1", "1"]], none: null },
      ]);
      expect(await tiles()).toEqual(["D-0012", "D-0020", "D-0009"]);
      // the class on every tile in its own colours, the customer's unanswered messages first
      expect(await page.locator('button.deal-tile[data-deal="D-0012"] .foot .fl > *').evaluateAll((els) => els.map((e) => [e.className, e.textContent]))).toEqual([
        ["warn", "고객 메시지 미처리 1건"], ["st ds-open", "진행"]]);
      expect(await page.locator('button.deal-tile[data-deal="D-0020"] .foot .fl > *').evaluateAll((els) => els.map((e) => e.className))).toEqual(["st ds-open", ""]);
      for (const [status, want] of [
        ["hold", [{ group: "inquiry", n: "1건", chips: [["1", "1 인쿼리1", "1"]], none: null }, { group: "contract", n: "0건", chips: [], none: "보류 중인 단계 없음" }, { group: "logistics", n: "1건", chips: [["10", "10 입고1", "1"]], none: null }]],
        ["done", [{ group: "inquiry", n: "0건", chips: [], none: "완료된 거래 없음" }, { group: "contract", n: "0건", chips: [], none: "완료된 거래 없음" }, { group: "logistics", n: "1건", chips: [["13", "13 서류1", "1"]], none: null }]],
        ["cancelled", [{ group: "inquiry", n: "0건", chips: [], none: "취소된 거래 없음" }, { group: "contract", n: "1건", chips: [["6", "6 송금1", "1"]], none: null }, { group: "logistics", n: "0건", chips: [], none: "취소된 거래 없음" }]],
        ["all", [{ group: "inquiry", n: "1건", chips: [["1", "1 인쿼리1", "1"]], none: null }, { group: "contract", n: "3건", chips: [["5", "5 견적 전송2", "2"], ["6", "6 송금1", "1"]], none: null },
          { group: "logistics", n: "3건", chips: [["10", "10 입고1", "1"], ["11", "11 선적 대기1", "1"], ["13", "13 서류1", "1"]], none: null }]],
      ] as const) {
        await page.click(`.seg button[data-status="${status}"]`);
        expect(await boxes(), status).toEqual(want);
      }
      // 보류: the chip, no ERP suggestion on a deal that is paused (tile and deal dialog); 완료: the chip and [다시 진행]
      await page.click('.seg button[data-status="hold"]');
      const d23 = page.locator('button.deal-tile[data-deal="D-0023"]');
      expect(await d23.locator("[data-deal-status]").evaluate((e) => [e.className, e.textContent])).toEqual(["st ds-hold", "보류"]);
      expect(await d23.locator("[data-tile-hint]").count()).toBe(0);
      // kit 0.12.9 (Q173): a deal on hold moves by hand only - nothing says it moves by itself, the ERP's facts suggest nothing
      expect(await page.textContent('button.deal-tile[data-deal="D-0007"] .next strong')).toBe("탐색 — 대화의 [탐색] (검색 저장 · 보류 중이라 손으로 옮김)");
      await d23.click();
      expect(await page.locator("#dlg [data-deal-status]").textContent()).toBe("보류");
      expect(await page.locator("#dlg [data-stage-hint]").count()).toBe(0);
      expect(await page.textContent("#dlg [data-erp-facts] .label")).toBe("ERP 사실 — 보류 · 취소 거래는 손으로만 옮김");
      // [단계 고르기] and [다음 단계] - by hand (kit 0.12.9: [다음 단계] no longer off for 보류)
      expect(await page.locator("#dlg .dlg-foot button[data-act]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-act"), (e as HTMLButtonElement).disabled]))).toEqual([
        ["deal-chat", false], ["deal-edit", false], ["deal-pick", false], ["deal-next", false]]);
      await page.click('#dlg button[aria-label="닫기"]');
      await page.click('.seg button[data-status="done"]');
      expect(await tiles()).toEqual(["D-0021"]);
      expect(await page.locator('button.deal-tile[data-deal="D-0021"] [data-deal-status]').evaluate((e) => [e.className, e.textContent])).toEqual(["st ds-done", "완료"]);
      await page.click('button.deal-tile[data-deal="D-0021"]');
      expect(await page.locator("#dlg [data-deal-status]").evaluate((e) => [e.className, e.textContent])).toEqual(["st ds-done", "완료"]);
      expect(await page.locator('#dlg [data-act="deal-reopen"]').count()).toBe(1);
      // a finished deal does not move: no stage buttons
      expect(await page.locator('#dlg [data-act="deal-pick"], #dlg [data-act="deal-next"]').count()).toBe(0);
      await page.click('#dlg button[aria-label="닫기"]');
      // 취소 (kit 0.12.9, Q173): moved by hand only - [단계 고르기] · [다음 단계] beside [다시 진행]; the hand move keeps its status
      await page.click('.seg button[data-status="cancelled"]');
      await page.click('button.deal-tile[data-deal="D-0022"]');
      expect(await page.locator("#dlg .dlg-foot button[data-act]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-act"), (e as HTMLButtonElement).disabled]))).toEqual([
        ["deal-chat", false], ["deal-edit", false], ["deal-reopen", false], ["deal-pick", false], ["deal-next", false]]);
      expect(await page.textContent("#dlg [data-erp-facts] .label")).toBe("ERP 사실 — 보류 · 취소 거래는 손으로만 옮김");
      expect(await page.textContent("#dlgTitle")).toBe("거래 상세"); // no chain number, no D-number
      await page.click('#dlg [data-act="deal-next"]');
      expect(await page.inputValue("#stTo")).toBe("7");
      expect(await page.textContent("#dlg [data-stage-paused]")).toBe("취소 거래 — 손으로만 옮깁니다. 단계만 바뀌고 상태(취소)는 그대로입니다.");
      expect(await page.textContent("#dlg p.muted")).toBe("스타렉스 2018 — 지금 6 송금");
      await page.click('[data-act="stage-save"]');
      await page.locator('button.deal-tile[data-deal="D-0022"] .status.wait').waitFor();
      const hand = lastReq();
      expect(hand).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0022", stage: 7, stages: 13 });
      expect(checkRequest(hand, String(hand.id), [OWNER])).toMatchObject({ ok: true });
      answer(hand);
      await page.locator('button.deal-tile[data-deal="D-0022"] .status.ok').waitFor({ timeout: 5000 });
      // a chip picks its stage and its group; another class without that stage drops the stage, the group stays
      await page.click('.seg button[data-status="open"]');
      await page.click('.groups button.chip[data-stage="11"]');
      expect(await tiles()).toEqual(["D-0020"]);
      expect(await page.locator('.groups > div[data-group-box="logistics"]').getAttribute("class")).toBe("on");
      expect(await page.getAttribute('.groups button[data-group="logistics"]', "aria-pressed")).toBe("true");
      await page.click('.seg button[data-status="done"]');
      expect(await tiles()).toEqual(["D-0021"]);
      expect(await page.locator('.groups button.chip[aria-pressed="true"]').count()).toBe(0);
      // the stage picked empties (its deals moved on): the filter goes with its chip
      await page.click('.seg button[data-status="open"]');
      await page.click('.groups button[data-group="logistics"]');
      await page.click('.groups button.chip[data-stage="5"]');
      expect(await tiles()).toEqual(["D-0012", "D-0009"]);
      gcs.put("state/customers.json", { ...state.customers, deals: deals.map((d) => (d.stage === 5 ? { ...d, stage: 6, stage_at: at(1), updated_at: at(1) } : d)) });
      await refreshed(page);
      expect((await boxes())[1]).toEqual({ group: "contract", n: "2건", chips: [["6", "6 송금2", "2"]], none: null });
      expect(await page.locator('.groups button.chip[aria-pressed="true"]').count()).toBe(0);
      expect(await tiles()).toEqual(["D-0012", "D-0009"]);
      gcs.put("state/customers.json", state.customers);
      await refreshed(page);
      // 단계별: three columns, in each only the stages with deals, in order, each with its tiles under it
      await page.click('.groups button[data-group="contract"]'); // off again
      await page.click('.seg button[data-status="all"]');
      await page.click('.seg button[data-mode="board"]');
      const board = () =>
        page.locator(".board .col[data-col]").evaluateAll((cols) =>
          cols.map((c) => {
            const out: Array<[string | null, string | null, string[]]> = [];
            for (const e of Array.from(c.children)) {
              if (e.tagName === "H5") out.push([e.getAttribute("data-col-stage"), e.textContent, []]);
              else if (e.matches("button.deal-tile")) out[out.length - 1]![2].push(e.getAttribute("data-deal")!);
            }
            return [c.getAttribute("data-col"), c.querySelector("h4")!.textContent, out];
          }),
        );
      expect(await board()).toEqual([
        ["inquiry", "인쿼리1", [["1", "1 인쿼리 · 1", ["D-0007"]]]],
        ["contract", "계약3", [["5", "5 견적 전송 · 2", ["D-0012", "D-0009"]], ["6", "6 송금 · 1", ["D-0022"]]]],
        ["logistics", "물류3", [["10", "10 입고 · 1", ["D-0023"]], ["11", "11 선적 대기 · 1", ["D-0020"]], ["13", "13 서류 · 1", ["D-0021"]]]],
      ]);
      expect(await page.textContent('button.deal-tile[data-deal="D-0023"]')).toContain(`${XSS_TEXT} 그랜저 2020`);
      // the chat: the deal strip and the info card carry the same chip
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-2"]');
      expect(await page.locator('[data-deal-strip="D-0020"] [data-deal-status]').evaluate((e) => [e.className, e.textContent])).toEqual(["st ds-open", "진행"]);
      expect(await page.locator('aside.info .deal-card[data-deal="D-0023"] [data-deal-status]').textContent()).toBe("보류");
      expect(await page.locator('aside.info .deal-card[data-deal="D-0023"] [data-stage-hint]').count()).toBe(0);
      // 요약: the classes of all time
      await page.click('nav button[data-tab="summary"]');
      expect(await page.locator("#tab-summary dt", { hasText: "거래 현황" }).locator("xpath=following-sibling::dd[1]").textContent()).toBe("진행 3 · 보류 2 · 완료 7 · 취소 1");
      expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss ?? null)).toBeNull();
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
    // a phone: the three boxes one under another, no sideways scroll (the class buttons wrap when they must)
    const { page: phone, problems: phoneProblems } = await open(390);
    try {
      await phone.click('nav button[data-tab="deals"]');
      await phone.click('.seg button[data-status="all"]');
      const xs = await phone.locator(".groups > div[data-group-box]").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
      expect(new Set(xs).size).toBe(1);
      expect(await noHorizontalScroll(phone)).toBe(true);
      await phone.click('.seg button[data-mode="board"]');
      expect(await noHorizontalScroll(phone)).toBe(true);
      expect(phoneProblems).toEqual([]);
    } finally {
      await phone.close();
    }
  });

  /*
   * kit 0.12.8 ② (탐색번호 · 탐색 대상): a copy of the fixture with the VM's fields - inq-0001 INQ_261011-001 with its target
   * and AAA's group, an older inquiry inq-0002 (INQ_261010-007) of the same customer that D-0012 started from, its create
   * event naming it; optionally D-0012 done (G9 assist then offers a new deal) and msg-001 from another inquiry
   */
  const TARGET1 = "현대 쏘나타 › 8세대 쏘나타 (DN8) · LPG | 5인승";
  const TARGET2 = "기아 쏘렌토 › 4세대 쏘렌토 (MQ4) | 7인승";
  const inqState = (o: { dealDone?: boolean; msgInquiry?: { id: string; no: string } } = {}): CloudState => {
    const st = withInquiryNos(syntheticState());
    const at = (minAgo: number) => new Date(FIXTURE_NOW.getTime() - minAgo * 60_000).toISOString();
    const q1 = st.inquiries.inquiries.find((e) => e.id === "inq-0001")!;
    Object.assign(q1, { target: { label: TARGET1, node: "현대 쏘나타 › 8세대 쏘나타 (DN8) · LPG", sub: "5인승" }, target_aaa: "현대 쏘나타 › DN8 · LPG A/T › 택시" });
    st.inquiries.inquiries.push({ ...q1, id: "inq-0002", no: "INQ_261010-007", at: at(1500), text_redacted: "Sorento MQ4 7 seats", target: { label: TARGET2, node: "기아 쏘렌토 › 4세대 쏘렌토 (MQ4)", sub: "7인승" }, target_aaa: null, step: 1, offers: [] });
    Object.assign(st.customers.deals.find((d) => d.deal_id === "D-0012")!, { inquiry_id: "inq-0002", inquiry_no: "INQ_261010-007", target: TARGET2, ...(o.dealDone ? { status: "done" } : {}) });
    st.customers.events.find((e) => e.deal_id === "D-0012" && e.kind === "create")!.data = { title: "쏘렌토", inquiry_id: "inq-0002", inquiry_no: "INQ_261010-007", target: TARGET2 };
    if (o.msgInquiry) Object.assign(st.messages.messages.find((m) => m.message_id === "msg-001")!, { inquiry_id: o.msgInquiry.id, inquiry_no: o.msgInquiry.no });
    return st;
  };
  // kit 0.12.9 (Q171): the create line ends with the 탐색 대상 - no D-number after it
  const CREATED = `INQ_261010-007 새 거래 — 1 인쿼리 '${TARGET2}'`;

  it("kit 0.12.8 ② 탐색번호 · 탐색 대상: the chat strip, the create line, the 새 거래 dialog's 문의 picker (default, open-deal note, preview, title from the target), 문의·검색 rows and the input row, the deal dialog and 고객 로그", async () => {
    // the screen's 탐색번호 shape and its no-vehicle target are the VM's
    expect(INDEX).toContain(`var INQ_NO_RE = /${INQUIRY_NO_RE.source}/;`);
    expect(INDEX).toContain(`var TARGET_NONE = '${TARGET_NONE}';`);
    seed(gcs, inqState());
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const strip = page.locator('[data-inq-strip="inq-0001"]');
      expect(await strip.locator(".steps [data-inq-no]").textContent()).toBe("INQ_261011-001 · 11:20");
      expect(await strip.locator("[data-inq-target]").textContent()).toBe(`탐색 대상 ${TARGET1}`);
      // the line ends with the 탐색 대상, then who and when
      expect(await page.locator("section.thread .sys", { hasText: "새 거래" }).first().textContent()).toContain(`${CREATED} · owner@example.com · `);
      // the deal strip, the card: by the deal's chain number - its 탐색번호 (no ERP number yet)
      expect(await page.textContent('[data-deal-strip="D-0012"] [data-deal-ref]')).toBe("INQ_261010-007");
      expect(await page.textContent('aside.info .deal-card[data-deal="D-0012"] [data-deal-no]')).toBe("INQ_261010-007");
      // 새 거래 from the customer card: the customer's inquiries, newest first; the default the newest no open deal started from
      // (kit 0.12.9: no 문의 없이)
      await page.click('aside.info [data-act="new-deal"]');
      const pick = page.locator("#dcInq");
      const options = () => pick.locator("option").evaluateAll((els: Element[]) => els.map((e) => [(e as HTMLOptionElement).value, e.textContent]));
      expect(await options()).toEqual([
        ["inq-0001", `INQ_261011-001 · 10/11 11:20 · ${TARGET1}`],
        ["inq-0002", `INQ_261010-007 · 10/10 11:00 · ${TARGET2}`],
      ]);
      expect(await pick.inputValue()).toBe("inq-0001");
      const preview = page.locator("[data-deal-preview]");
      const again = page.locator("[data-deal-inq-open]");
      expect(await preview.textContent()).toBe(`INQ_261011-001 새 거래 — 1 인쿼리 '${TARGET1}'`);
      expect(await page.inputValue("#dcTitle")).toBe(TARGET1); // the title from the target while none is written
      expect(await again.isHidden()).toBe(true);
      // the inquiry D-0012 started from: said, still allowed; the title follows the target
      await page.selectOption("#dcInq", "inq-0002");
      expect(await again.isVisible()).toBe(true);
      expect(await again.textContent()).toBe(`이 문의로 진행 중인 거래가 있습니다 — ${D12_TITLE} (거래를 하나 더 만들 수도 있습니다)`);
      expect(await page.inputValue("#dcTitle")).toBe(TARGET2);
      // the preview follows the start stage; a title staff wrote stays
      await page.selectOption("#dcInq", "inq-0001");
      await page.selectOption("#dcStage", "2");
      expect(await preview.textContent()).toBe(`INQ_261011-001 새 거래 — 2 탐색 '${TARGET1}'`);
      await page.fill("#dcTitle", "쏘나타 DN8 LPG 2020");
      await page.selectOption("#dcInq", "inq-0002");
      await page.selectOption("#dcInq", "inq-0001");
      expect(await page.inputValue("#dcTitle")).toBe("쏘나타 DN8 LPG 2020");
      await page.click('[data-act="create-save"]');
      await page.locator("#pendingReq", { hasText: "VM 처리 대기" }).waitFor();
      expect(lastReq()).toMatchObject({ kind: "DEAL_CREATE", customer_id: "cus-1", inquiry_id: "inq-0001", title: "쏘나타 DN8 LPG 2020", stage: 2, stages: 13 });
      expect(lastReq().message_id).toBeUndefined();
      // 문의·검색: the number on the row, the target under the text, the input rows in the detail
      await page.click('nav button[data-tab="inquiries"]');
      const row = page.locator('li.inq[data-inquiry="inq-0001"]');
      expect(await row.locator(".line1 [data-inq-no]").textContent()).toBe("INQ_261011-001");
      expect(await row.locator(".head [data-inq-target]").textContent()).toBe(`탐색 대상 ${TARGET1}`);
      expect(await page.locator('li.inq[data-inquiry="tst-0001"] [data-inq-no], li.inq[data-inquiry="tst-0001"] [data-inq-target]').count()).toBe(0); // 임의 검색: no number
      await row.locator(".head").click();
      const sum = await row.locator("dl.sum").first().textContent();
      expect(sum).toContain(`탐색 대상 (차종·세대 | 하위군)${TARGET1}`);
      expect(sum).toContain("AAA 반환 그룹 (추천 1위)현대 쏘나타 › DN8 · LPG A/T › 택시");
      // the deal dialog: the inquiry it started from; its timeline's create line
      await page.click('nav button[data-tab="deals"]');
      await page.click('button.deal-tile[data-deal="D-0012"]');
      expect(await page.locator("#dlg [data-deal-inq]").textContent()).toBe(`INQ_261010-007 · 탐색 대상 ${TARGET2}`);
      expect(await page.locator("#dlg ul.timeline").textContent()).toContain(CREATED);
      expect(await page.textContent("#dlgTitle")).toBe("INQ_261010-007 · 거래 상세");
      // the tile names it by the same number
      expect(await page.textContent('button.deal-tile[data-deal="D-0012"] .head [data-deal-no]')).toBe("INQ_261010-007");
      expect(await page.locator('button.deal-tile[data-deal="D-0009"] .head .id').count()).toBe(0); // no number: the title alone
      expect(await noDealNumber(page)).toBe(true);
      await page.keyboard.press("Escape");
      // 고객 로그: the create line under 새 거래
      await page.click('nav button[data-tab="logs"]');
      await page.click('#logList button.contact[data-customer="cus-1"]');
      await page.click('button[data-log-filter="ev"]');
      const created = page.locator(".log-detail li.tl-item", { hasText: "새 거래" }).last();
      expect(await created.locator(".tl-text").textContent()).toContain(CREATED);
      // 고객 로그: the 탐색번호 on the inquiry entries, a dispatch of an inquiry, a message of one (review 0.12.8)
      await page.click('button[data-log-filter="inq"]');
      expect((await page.locator('.log-detail li.tl-item[data-log="inq"] .tl-top > span').allTextContents()).sort()).toEqual(["INQ_261010-007 · 탐색", "INQ_261011-001 · 탐색"]);
      await page.click('button[data-log-filter="disp"]');
      const disp = await page.locator('.log-detail li.tl-item[data-log="disp"] .tl-top > span').allTextContents();
      expect(disp.filter((t) => t.startsWith("INQ_261011-001 · "))).toHaveLength(1); // dsp-0001 (inq-0001); the direct message has none
      expect(disp.filter((t) => t.startsWith("INQ_"))).toHaveLength(1);
      await page.click('button[data-log-filter="msg"]');
      expect(await page.locator('.log-detail li.tl-item[data-log="msg"] [data-inq-no]').allTextContents()).toEqual(["INQ_261011-001"]);
      // 메시지 로그: the number on the message's first line
      await page.click('nav button[data-tab="messages"]');
      expect(await page.locator('li.msg[data-message="msg-001"] .line1 [data-inq-no]').textContent()).toBe("INQ_261011-001");
      expect(await page.locator("li.msg .line1 [data-inq-no]").count()).toBe(1);
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.8 ②: G9 assist's [새 거래] starts from the evidence message's inquiry - also one older than inquiries.json (its number from messages.json); 390 px without sideways scroll", async () => {
    seed(gcs, inqState({ dealDone: true, msgInquiry: { id: "inq-old", no: "INQ_260901-004" } }));
    const { page, problems } = await open(390);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      await page.click('[data-suggest="msg-001"] [data-act="suggest-new"]');
      expect(await page.inputValue("#dcInq")).toBe("inq-old");
      expect(await page.locator('#dcInq option[value="inq-old"]').textContent()).toBe("INQ_260901-004 · 근거 메시지의 문의");
      expect(await page.locator("[data-deal-preview]").textContent()).toBe("INQ_260901-004 새 거래 — 1 인쿼리");
      expect(await page.inputValue("#dcTitle")).toBe(""); // no target known for it
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.fill("#dcTitle", "쏘나타");
      await page.click('[data-act="create-save"]');
      // the top bar's request count is hidden at 390 px: the request itself is waited for
      await page.locator("#pendingReq", { hasText: "VM 처리 대기" }).waitFor({ state: "attached" });
      expect(lastReq()).toMatchObject({ kind: "DEAL_CREATE", customer_id: "cus-1", inquiry_id: "inq-old", message_id: "msg-001", title: "쏘나타", stage: 1 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.9 (새 거래는 문의에서만): a customer with no inquiry gets [새 거래] off with the reason - the chat's strip, the customer card, the dialog; G9 assist's [새 거래] needs its message's inquiry; 390 px without sideways scroll", async () => {
    const st = withInquiryNos(syntheticState());
    // Test Buyer (cus-2): its only deal finished, no inquiry in inquiries.json; its message asks for a car, but no inquiry came of it
    st.customers.deals.find((d) => d.deal_id === "D-0007")!.status = "done";
    Object.assign(st.messages.messages.find((m) => m.message_id === "msg-002")!, { labels: [{ label: "inquiry.stock", source: "rules", confidence: 0.9 }], inquiry_id: null, inquiry_no: null });
    seed(gcs, st);
    for (const width of [1440, 390]) {
      const { page, problems } = await open(width);
      try {
        await page.click('nav button[data-tab="chat"]');
        await page.click('button.contact[data-customer="cus-2"]');
        // the strip: no deal in progress, why none can be made, [새 거래] off
        const strip = page.locator("section.thread [data-need-inq]");
        expect(await strip.locator(".why").textContent()).toBe(DEAL_NO_INQ);
        expect(await strip.locator('[data-act="new-deal"]').isDisabled()).toBe(true);
        // G9 assist offers a new deal for the 문의 - off, with why: no inquiry came of this message
        const assist = page.locator('.assist[data-suggest="msg-002"]');
        expect(await assist.locator("p").textContent()).toBe("진행 중인 거래가 없습니다 — 이 문의로 새 거래를 만들까요?");
        expect(await assist.locator('[data-act="suggest-new"]').isDisabled()).toBe(true);
        expect(await assist.locator("[data-need-inq]").textContent()).toBe(DEAL_MSG_NO_INQ);
        expect(await noHorizontalScroll(page)).toBe(true);
        if (width === 1440) {
          // the customer card: [새 거래] off, the reason under the heading
          expect(await page.locator('aside.info [data-act="new-deal"]').isDisabled()).toBe(true);
          expect(await page.textContent("aside.info [data-need-inq]")).toBe(DEAL_NO_INQ);
          // a customer with an inquiry (cus-1): its card's [새 거래] on, no reason
          await page.click('button.contact[data-customer="cus-1"]');
          expect(await page.locator('aside.info [data-act="new-deal"]').isDisabled()).toBe(false);
          expect(await page.locator("aside.info [data-need-inq]").count()).toBe(0);
          // the 거래 진행 tab's [새 거래]: the dialog on Test Buyer says why and makes nothing
          await page.click('nav button[data-tab="deals"]');
          await page.click('#tab-deals [data-act="new-deal"]');
          await page.selectOption("#dcCust", "cus-2");
          expect(await page.textContent("#dlg [data-need-inq]")).toBe(DEAL_NO_INQ);
          expect(await page.locator('[data-act="create-save"]').isDisabled()).toBe(true);
          await page.fill("#dcTitle", "아반떼 CN7 2021");
          expect(gcs.names("requests/").filter((n) => !n.endsWith(".done.json"))).toEqual([]);
        }
        expect(problems).toEqual([]);
      } finally {
        await page.close();
      }
    }
  });

  it("kit 0.12.9 review: an inquiry inquiries.json no longer lists (it keeps the newest 300 of 14 days) still counts when the customer's messages name it - [새 거래] on in the strip and the card, the dialog offers it by its number", async () => {
    const st = withInquiryNos(syntheticState());
    st.customers.deals.find((d) => d.deal_id === "D-0007")!.status = "done";
    // Test Buyer (cus-2): no inquiry in inquiries.json, but its message came of one (an older inquiry)
    Object.assign(st.messages.messages.find((m) => m.message_id === "msg-002")!, { labels: [{ label: "inquiry.stock", source: "rules", confidence: 0.9 }], inquiry_id: "inq-old", inquiry_no: "INQ_260901-004" });
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-2"]');
      expect(await page.locator("section.thread [data-need-inq]").count()).toBe(0);
      expect(await page.locator('aside.info [data-act="new-deal"]').isDisabled()).toBe(false);
      expect(await page.locator("aside.info [data-need-inq]").count()).toBe(0);
      await page.click('aside.info [data-act="new-deal"]');
      const options = await page.locator("#dcInq option").evaluateAll((els: Element[]) => els.map((e) => [(e as HTMLOptionElement).value, (e.textContent ?? "").split(" · ")[0]]));
      expect(options).toEqual([["inq-old", "INQ_260901-004"]]);
      expect(await page.inputValue("#dcInq")).toBe("inq-old");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("고객 로그: the timeline by kind, newest first, markup as text; 390 px without sideways scroll", async () => {
    const { page, problems } = await open();
    try {
      await page.click('nav button[data-tab="logs"]');
      expect(await page.textContent("#tab-logs .stats")).toBe("3고객2미처리 메시지224시간 창 열림2발송 승인 대기2진행 거래"); // kit 0.12.8: 진행 (open) only
      await page.click('#logList button.contact[data-customer="cus-1"]');
      const detail = page.locator(".log-detail");
      expect(await detail.getAttribute("data-customer")).toBe("cus-1");
      // the deal's stage out of the 13 (kit 0.12.6 review: no '/14' left)
      expect(await detail.locator("h3 + .muted").textContent()).toContain(`${D12_TITLE} 5/13 견적 전송`); // kit 0.12.9: its title, no D-number
      expect(await detail.locator("button[data-log-filter]").allTextContents()).toEqual(["전체 기록 8", "메시지 1", "문의·검색 1", "제시·승인 2", "거래 단계 3", "메모 1"]);
      await page.click('button[data-log-filter="note"]');
      expect(await detail.locator("li.tl-item").count()).toBe(1);
      expect(await detail.locator("li.tl-item .tl-text").textContent()).toBe(`${XSS_NAME} 부산항 반입 예정\nowner@example.com`);
      await page.click('button[data-log-filter="ev"]');
      expect(await detail.locator("li.tl-item .tl-top span").allTextContents()).toEqual(["거래 단계", "거래 단계", "새 거래"]);
      expect(await detail.locator("li.tl-item .tl-text").first().textContent()).toBe(`${D12_TITLE} → 5 견적 전송\nPI 전송\nowner@example.com`);
      expect(await noDealNumber(page)).toBe(true);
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
      expect(await tgCard.locator('[data-note="telegram"]').textContent()).toBe("Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on 을 한 뒤 승인하세요 (꺼져 있는 동안 승인은 VM 이 거절, 반려는 됩니다)");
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
      expect(kv).toContain("발송꺼짐 — VM 에서 sudo g9crm tg send on");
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

  /* ── kit 0.10.0: 바이어 (ERP buyers, buyers.json) in the 대화 tab ── */
  it("kit 0.12.11 ② attachments (owner '고객이 송부한 사진 … CRM 대화창 확인 불가'): the caption AND the attachment - a customer's image a tile whose [사진 보기] reads its copy (getMediaPreview) and draws it, larger on a press; other kinds a chip (kind · name · size · state); a copy that is not the VM's or is gone says so; the list's last line and 고객 로그 name the kind before a caption", async () => {
    seed(gcs, mediaState());
    putMediaCopies(gcs);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      // the list's last line: the kind before the caption (never the caption alone)
      expect(await page.locator('button.contact[data-customer="cus-4"] .last').textContent()).toBe("사진 · engine bay, as asked");
      await page.click('button.contact[data-customer="cus-4"]');
      const row = (id: string) => page.locator(`.msgrow[data-message="${id}"]`);
      await row(MEDIA_IDS.photo).waitFor();
      expect(await row(MEDIA_IDS.photo).locator(".bubble").innerText()).toMatch(/^engine bay, as asked\s+사진 보기\s+사진 · 1\.2 MB · 저장됨$/u);
      expect(await row(MEDIA_IDS.pending).locator(".bubble").innerText()).toBe("사진 · 176 KB · 받는 중");
      // kit 0.12.11 review: a larger image file's copy is only Telegram's thumbnail - the tile says so
      expect(await row(MEDIA_IDS.scan).locator(".att-meta").allInnerTexts()).toEqual(["문서 · [NAME] [NAME] passport.png · 2.3 MB · 저장됨", "작은 미리 보기(큰 그림 파일) — 원본은 Telegram 에서"]);
      expect(await row(MEDIA_IDS.photo).locator("[data-att-small]").count()).toBe(0);
      expect(await row(MEDIA_IDS.big).locator(".bubble").innerText()).toMatch(/^price list\s+문서 · price_list\.pdf · 23\.8 MB · 20MB 넘음\(Telegram 에서 보기\)$/u);
      expect(await row(MEDIA_IDS.echo).locator(".att-chip").innerText()).toBe("사진 · 88 KB · 기록만(회사 계정이 보낸 첨부)");
      expect(await row(MEDIA_IDS.big).locator(".att-chip").getAttribute("data-att-state")).toBe("too_large");
      // nothing is read before a press; then only that copy
      const reads = () => gcs.log.filter((l) => l.path.includes("previews")).map((l) => decodeURIComponent(l.path.split("/o/")[1]!.split("?")[0]!));
      expect(reads()).toEqual([]);
      await row(MEDIA_IDS.photo).locator('[data-act="media-preview"]').click();
      const img = row(MEDIA_IDS.photo).locator(".att-pic img");
      await img.waitFor();
      expect(reads()).toEqual([`previews/${MEDIA_IDS.photo}/0.json`]);
      expect(await img.getAttribute("src")).toBe(`data:image/jpeg;base64,${PHOTO_B64}`);
      await page.waitForFunction((id: string) => (document.querySelector(`.msgrow[data-message="${id}"] .att-pic img`) as HTMLImageElement | null)?.naturalWidth === 4, MEDIA_IDS.photo);
      // a PNG copy draws as PNG
      await row(MEDIA_IDS.scan).locator('[data-act="media-preview"]').click();
      await row(MEDIA_IDS.scan).locator(".att-pic img").waitFor();
      expect(await row(MEDIA_IDS.scan).locator(".att-pic img").getAttribute("src")).toBe(`data:image/png;base64,${PNG_1PX}`);
      // a copy whose bytes are not its type, and one that is gone: said, never drawn - [다시 보기] reads again
      await row(MEDIA_IDS.bad).locator('[data-act="media-preview"]').click();
      await page.waitForFunction((id: string) => /형식이 아닙니다/.test(document.querySelector(`.msgrow[data-message="${id}"] .att-meta`)?.textContent ?? ""), MEDIA_IDS.bad);
      expect(await row(MEDIA_IDS.bad).locator("img").count()).toBe(0);
      expect(await row(MEDIA_IDS.bad).locator(".att-meta").innerText()).toBe("사진을 읽지 못했습니다 — VM 사본의 형식이 아닙니다");
      await row(MEDIA_IDS.gone).locator('[data-act="media-preview"]').click();
      await page.waitForFunction((id: string) => /14일이 지났거나/.test(document.querySelector(`.msgrow[data-message="${id}"] .att-meta`)?.textContent ?? ""), MEDIA_IDS.gone);
      expect(await row(MEDIA_IDS.gone).locator('[data-act="media-preview"]').innerText()).toBe("다시 보기");
      expect(await row(MEDIA_IDS.gone).locator(".att-meta").innerText()).toBe("사진 사본이 없습니다 — 14일이 지났거나 아직 만들지 못했습니다 (원본은 Telegram 에서)");
      // larger in a dialog on a press
      await row(MEDIA_IDS.photo).locator('[data-act="media-open"]').click();
      await page.waitForSelector("#dlg[open] img.att-big");
      expect(await page.locator("#dlgTitle").textContent()).toBe("고객이 보낸 사진");
      expect(await page.locator("#dlg .dlg-body p").textContent()).toBe("화면 사본(14일 보관) — 내려받거나 다른 곳에 올리지 마세요. 원본은 Telegram 에서 · 4×3");
      expect(await page.locator("#dlg img.att-big").getAttribute("src")).toBe(`data:image/jpeg;base64,${PHOTO_B64}`);
      await page.locator("#dlg .dlg-foot button").click();
      // a refresh draws the thread again: the pictures read stay; nothing read again
      const n = reads().length;
      await refreshed(page);
      expect(await row(MEDIA_IDS.photo).locator(".att-pic img").count()).toBe(1);
      expect(reads().length).toBe(n);
      // 고객 로그: the kind before the caption too
      await page.click('nav button[data-tab="logs"]');
      await page.click('#logList button.contact[data-customer="cus-4"]');
      await page.click('button[data-log-filter="msg"]');
      const texts = await page.locator(".log-detail li.tl-item .tl-text").allTextContents();
      expect(texts).toContain("사진 · engine bay, as asked");
      expect(texts).toContain("문서 · price list");
      expect(texts).toContain("(사진)");
      expect(texts).toContain("Yes, send the photos");
      expect(texts.some((t) => /interactive/u.test(t))).toBe(false);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.11 ② attachments on a 390 px phone: the tile and chips wrap inside the bubble, the picture fits - no sideways scroll", async () => {
    seed(gcs, mediaState());
    putMediaCopies(gcs);
    const { page, problems } = await open(390);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const row = page.locator(`.msgrow[data-message="${MEDIA_IDS.scan}"]`);
      await row.locator('[data-act="media-preview"]').click();
      await row.locator(".att-pic img").waitFor();
      expect(await noHorizontalScroll(page)).toBe(true);
      const box = await row.locator(".att-pic").boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("바이어 (kit 0.10.0): the [대화 | 바이어] switch lists every ERP buyer - code · country · name, the chips, the six sorts kept in this browser, search; markup as text", async () => {
    seed(gcs, buyerState());
    const { page, problems } = await open(1440);
    const row = (code: string) => page.locator(`#buyerList button.contact[data-buyer="${code}"]`);
    try {
      await page.click('nav button[data-tab="chat"]');
      expect(await page.locator('.seg button[data-chat-mode="chat"]').getAttribute("aria-pressed")).toBe("true");
      await buyerMode(page);
      expect(await page.locator('.seg button[data-chat-mode="buyer"]').getAttribute("aria-pressed")).toBe("true");
      expect(await page.locator("section.inbox h2").textContent()).toBe("바이어5");
      // 국가별 by default: the Korean names in Korean order, then a code with no country
      expect(await page.locator("#buyerSort").inputValue()).toBe("country");
      expect(await page.locator("#buyerSort option").allTextContents()).toEqual(["국가별", "이름 ↑", "이름 ↓", "최근 계약", "계약 금액", "장기 재고"]);
      expect(await buyerOrder(page)).toEqual([UZ, GE, KZ, AE, OLD]);
      // a row: the code, country · name, then WA · TG (dashed: a number or contact only, no customer) · 미수 · 진행 · the stock band
      expect(await row(KZ).locator(".top strong").textContent()).toBe(KZ);
      expect(await row(KZ).locator(".last").textContent()).toBe("카자흐스탄 · TEST BUYER");
      expect(await row(KZ).locator(".meta > *").allTextContents()).toEqual(["WA", "TG", "미수 15,000,000원", "진행 1", "장기 45일"]);
      expect(await row(KZ).locator('[data-chip="wa"]').getAttribute("class")).toBe("chan ch-whatsapp");
      expect(await row(KZ).locator('[data-chip="tg"]').getAttribute("class")).toBe("chan ch-telegram reach");
      expect(await row(AE).locator(".meta > *").allTextContents()).toEqual(["WA", "TG", "미수 16,000,000원", "진행 1", "악성 71일"]);
      expect(await row(AE).locator('[data-chip="wa"]').getAttribute("class")).toBe("chan ch-whatsapp reach");
      expect(await row(AE).locator('[data-chip="tg"]').getAttribute("class")).toBe("chan ch-telegram");
      expect(await row(AE).locator('[data-band="bad"]').getAttribute("title")).toBe("재고일(입고부터, 출고 전) — 관심 30일 · 장기 40일 · 악성 60일 이상");
      expect(await row(GE).locator(".meta > *").allTextContents()).toEqual(["WA", "미수 30,000,000원", "진행 1", "관심 36일"]);
      expect(await row(UZ).locator(".meta > *").allTextContents()).toEqual(["WA"]);
      expect(await row(OLD).locator(".last").textContent()).toBe("OLD BUYER 7");
      expect(await row(OLD).locator(".meta > *").count()).toBe(0);
      // the six sorts, empty values last
      for (const [sort, codes] of [
        ["name_asc", [AE, GE, KZ, OLD, UZ]], ["name_desc", [UZ, OLD, KZ, GE, AE]], ["recent", [GE, KZ, AE, OLD, UZ]],
        ["amount", [KZ, GE, AE, OLD, UZ]], ["stock", [AE, KZ, GE, OLD, UZ]], ["country", [UZ, GE, KZ, AE, OLD]],
      ] as const) {
        await page.selectOption("#buyerSort", sort);
        expect(await buyerOrder(page), sort).toEqual(codes);
      }
      // kept in this browser: after a reload the list comes back in the last order chosen
      await page.selectOption("#buyerSort", "stock");
      await page.reload();
      await page.waitForFunction(() => document.querySelector("#updated")?.textContent?.startsWith("갱신 "));
      await buyerMode(page);
      expect(await page.locator("#buyerSort").inputValue()).toBe("stock");
      expect(await buyerOrder(page)).toEqual([AE, KZ, GE, OLD, UZ]);
      // 찾기: code, name, country, a number with or without its spaces, messenger, alias
      for (const [q, codes] of [["uz.", [UZ]], ["demo", [GE]], ["카자흐", [KZ]], ["7700", [KZ]], ["+971 50", [AE]], ["@demo_motors", [GE]], ["almaty", [KZ]], ["old 7", [OLD]]] as const) {
        await page.fill("#buyerSearch", q);
        expect(await buyerOrder(page), q).toEqual(codes);
      }
      await page.fill("#buyerSearch", "nobody here");
      expect(await page.textContent("#buyerList")).toBe("조건에 맞는 바이어가 없습니다");
      await page.fill("#buyerSearch", "");
      expect(await buyerOrder(page)).toHaveLength(5);
      // back to 대화: the customers
      await page.click('.seg button[data-chat-mode="chat"]');
      expect(await page.locator("button.contact[data-customer]").count()).toBe(4);
      // 요약: the ERP mirror and the company Telegram account, and the state file
      await page.click('nav button[data-tab="summary"]');
      expect(await page.locator('[data-card="buyers"] dl > *').allTextContents()).toEqual([
        "ERP 원장", "재고관리대장_원장_마감_20261010.json · 마감 2026-10-10 · 불러온 시각 2026-10-10 18:30", "ERP 바이어 · 계약", "5명 · 6건",
        "Telegram 계정 (MTProto)", "G9 Office @g9_office_test …0001 · 연결됨", "Telegram 연락처", "맞춰 본 시각 2026-10-11 11:00 · 확인할 후보 2건", "Telegram 발송", "꺼짐 — VM 에서 sudo g9crm tg send on"]);
      expect(await page.textContent("#tab-summary")).toContain("바이어 (ERP)만든 시각 2026-10-11 11:59");
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("바이어: with the browser's storage blocked the list starts 국가별, still sorts, and nothing fails", async () => {
    seed(gcs, buyerState());
    const blocked = (p: any) => p.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("storage blocked", "SecurityError"); } });
    });
    const { page, problems } = await open(1440, blocked);
    try {
      expect(await page.evaluate(() => { try { return typeof window.localStorage; } catch { return "blocked"; } })).toBe("blocked");
      await buyerMode(page);
      expect(await page.locator("#buyerSort").inputValue()).toBe("country");
      await page.selectOption("#buyerSort", "amount");
      expect(await buyerOrder(page)).toEqual([KZ, GE, AE, OLD, UZ]);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("바이어 selected: its customers' messages merged by time with channel chips, [Telegram 에서 열기] · [WhatsApp 에서 열기] (new tab), '아직 대화가 없습니다', the composer off · no Telegram · on (BUYER_TG_DRAFT)", async () => {
    // cus-3 (WhatsApp) linked to AE by hand as well: the conversation of two channels
    const two = (send: boolean): CloudState => {
      const st = buyerState({ telegramSend: send });
      for (const b of st.buyers.buyers) if (b.code === AE) b.customers = [...b.customers, { customer_id: "cus-3", channel: "whatsapp", how: "manual" }];
      return { ...st, customers: { ...st.customers, customers: st.customers.customers.map((c) => (c.customer_id === "cus-3" ? { ...c, buyer_code: AE, buyer_how: "manual" as const, phone_full: "+996000000303", buyer_in_erp: true } : c)) } };
    };
    seed(gcs, two(false));
    const { page, problems } = await open(1440);
    const thread = page.locator("section.thread");
    const link = (open: string) => thread.locator(`.thread-head a[data-open="${open}"]`);
    try {
      await buyerMode(page);
      await page.click(`#buyerList button[data-buyer="${AE}"]`);
      expect(await thread.getAttribute("data-thread-buyer")).toBe(AE);
      expect(await thread.locator(".thread-head .who").textContent()).toBe(`${AE}EXAMPLE TRADING · UAE · 이어진 고객 2명`);
      // both customers' messages and the CRM's drafts, oldest first, each with its channel
      expect(await thread.locator("[data-message], [data-dispatch-bubble]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-message") ?? e.getAttribute("data-dispatch-bubble")))).toEqual(
        ["msg-005", "msg-004", "draft-tg-04", "draft-tg-03", "draft-tg-02", "msg-109", "msg-101", "msg-103", "msg-104", "dsp-0003"]); // draft-tg-01: its echo msg-109 stands for it
      for (const [id, chan] of [["msg-005", "WhatsApp"], ["msg-004", "WhatsApp"], ["msg-109", "Telegram"], ["msg-101", "Telegram"], ["msg-104", "Telegram"]] as const) {
        expect(await thread.locator(`[data-message="${id}"] .bmeta .chan`).textContent(), id).toBe(chan);
      }
      expect(await thread.locator('[data-dispatch-bubble="draft-tg-02"] .bmeta .chan').textContent()).toBe("Telegram");
      // the links: no username - the contact's number; WhatsApp from the ERP number; a new tab, no opener
      expect(await link("telegram").getAttribute("href")).toBe("https://t.me/+971500000001");
      expect(await link("whatsapp").getAttribute("href")).toBe("https://wa.me/971500000001");
      for (const open of ["telegram", "whatsapp"]) {
        expect(await link(open).getAttribute("target"), open).toBe("_blank");
        expect(await link(open).getAttribute("rel"), open).toBe("noopener");
      }
      expect([await link("telegram").textContent(), await link("whatsapp").textContent()]).toEqual(["Telegram 에서 열기", "WhatsApp 에서 열기"]);
      // Telegram sending is off: why, the links again, nothing to type
      const composer = page.locator('.composer[data-composer="buyer"]');
      expect(await composer.locator(".winline").getAttribute("data-why")).toBe("off");
      expect(await composer.locator(".winline").textContent()).toBe("Telegram 발송 꺼짐 — VM 에서 sudo g9crm tg send on");
      expect(await composer.locator("a[data-open]").count()).toBe(2);
      expect(await page.locator("#draftText").isDisabled()).toBe(true);
      expect(await page.locator("#draftSend").isDisabled()).toBe(true);
      // a username link
      await page.click(`#buyerList button[data-buyer="${KZ}"]`);
      expect(await link("telegram").getAttribute("href")).toBe("https://t.me/kz_test_buyer");
      expect(await link("whatsapp").getAttribute("href")).toBe("https://wa.me/77000000101");
      // no conversation yet: the same links under '아직 대화가 없습니다' (no contact: the ERP number for Telegram too)
      await page.click(`#buyerList button[data-buyer="${UZ}"]`);
      const none = thread.locator('[data-empty="buyer-thread"]');
      expect(await none.locator("div").first().textContent()).toBe("아직 대화가 없습니다");
      expect(await none.locator("a[data-open]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("href")))).toEqual(["https://t.me/+998900000001", "https://wa.me/998900000001"]);
      // no number with a country code in the ERP: nothing to open
      await page.click(`#buyerList button[data-buyer="${OLD}"]`);
      expect(await thread.locator("a[data-open]").count()).toBe(0);
      expect(await none.textContent()).toBe("아직 대화가 없습니다열 수 있는 메신저가 없습니다 — ERP 에 국가 번호가 있는 전화 · 메신저가 없음");

      // TG_SEND_ENABLED on (the VM's next files): a buyer with Telegram gets a draft box
      seed(gcs, two(true));
      await page.click("#refresh");
      await page.click(`#buyerList button[data-buyer="${UZ}"]`);
      await composer.locator('.winline[data-why="none"]').waitFor({ timeout: 5000 });
      expect(await composer.locator(".winline").textContent()).toBe("Telegram 연결 없음 — 이 바이어와 이어진 Telegram 연락처 · 고객이 없습니다");
      expect(await page.locator("#draftText").isDisabled()).toBe(true);
      await page.click(`#buyerList button[data-buyer="${KZ}"]`);
      expect(await composer.locator(".winline").textContent()).toBe("Telegram — 승인 뒤 회사 Telegram 계정으로 보냅니다 · Telegram 고객은 처음 보낼 때 만듭니다");
      await page.click(`#buyerList button[data-buyer="${AE}"]`);
      expect(await composer.locator(".winline").textContent()).toBe(`Telegram — 승인 뒤 회사 Telegram 계정으로 보냅니다 · 받는 고객 ${TG_NAME} TG …1234`);
      expect(await composer.locator("a[data-open]").count()).toBe(0);
      expect(await composer.locator(".composer-foot").textContent()).toBe(" CRM 이 쓴 메시지는 발송 승인 뒤에만 나갑니다 (Telegram 발송 켜짐)");
      // empty is refused on the page; then BUYER_TG_DRAFT, and the box empties once the VM answers
      const before = gcs.names("requests/").length;
      await page.click("#draftSend");
      await composer.locator(".status.fail", { hasText: "보낼 메시지를 입력하세요" }).waitFor();
      expect(gcs.names("requests/")).toHaveLength(before);
      await page.fill("#draftText", "  The Camry is booked for Friday's ship.  ");
      expect(await page.textContent("#draftCount")).toBe("42 / 1000자");
      await page.click("#draftSend");
      await composer.locator(".status.wait", { hasText: "VM 처리 대기" }).waitFor();
      const draft = lastReq();
      expect(draft).toMatchObject({ kind: "BUYER_TG_DRAFT", buyer_code: AE, text: "The Camry is booked for Friday's ship.", actor: OWNER });
      expect(Object.keys(draft).sort()).toEqual(["actor", "at", "buyer_code", "gs_version", "id", "kind", "schema_version", "text"]);
      answer(draft);
      await composer.locator(".status.ok", { hasText: "승인 요청을 올렸습니다 — 발송 승인에서 승인" }).waitFor({ timeout: 5000 });
      await expect.poll(() => page.inputValue("#draftText"), { timeout: 5000 }).toBe("");
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("the buyer card: 바이어 정보 | 계약 내역 | 대차 내역, read-only; 'ERP 마감 … 기준 · 불러온 시각 …' and [지금 불러오기] (ERP_SYNC); a failed import; no ERP folder", async () => {
    seed(gcs, buyerState());
    const { page, problems } = await open(1440);
    const card = page.locator(`aside.info [data-buyer-card="${KZ}"]`);
    const buttons = () => card.locator("button").evaluateAll((bs: Element[]) => bs.map((b) => b.getAttribute("data-btab") ?? b.getAttribute("data-act")));
    try {
      await buyerMode(page);
      await page.click(`#buyerList button[data-buyer="${KZ}"]`);
      expect(await card.locator("[data-erp-line]").textContent()).toBe("ERP 마감 2026-10-10 기준 · 불러온 시각 2026-10-10 18:30");
      expect(await card.locator("button[data-btab]").allTextContents()).toEqual(["바이어 정보", "계약 내역", "대차 내역"]);
      expect(await card.locator('button[data-btab="info"]').getAttribute("aria-pressed")).toBe("true");
      // 바이어 정보
      expect(await card.locator("dl[data-buyer-info] > *").allTextContents()).toEqual([
        "바이어 코드", KZ, "국가", "카자흐스탄 (KZ)", "이름", "TEST BUYER", "전화", "+7 700 000 0101", "메신저", "WhatsApp +7 700 000 0101", "이메일", "kz.buyer@example.com",
        "별칭", "TEST BUYER ALMATY", "Telegram", "ID 7000000101 · +77000000101 · CRM 고객 없음 (처음 보낼 때 만듦)"]);
      expect(await card.textContent()).toContain("계약 3 · 진행 1 · 완납 1 · 종결 1");
      expect(await card.locator('ul.linked li[data-linked="cus-1"]').textContent()).toBe(`WhatsApp${XSS_NAME} …0101전화번호로 자동대화`);
      // read-only: no field at all; the only buttons are [지금 불러오기], the tabs and the linked customer's [대화]
      expect(await card.locator("input, textarea, select").count()).toBe(0);
      expect(await buttons()).toEqual(["erp-sync", "info", "contracts", "ledger", "linked-chat"]);
      // 계약 내역: newest first; the VIN's last six only, KRW (and USD when the ERP has it), the stock days of a car not shipped
      await card.locator('button[data-btab="contracts"]').click();
      expect(await card.locator('button[data-btab="contracts"]').getAttribute("aria-pressed")).toBe("true");
      const table = card.locator('table[data-table="contracts"]');
      expect(await table.locator("th").allTextContents()).toEqual(["계약서 번호", "계약일", "차량 (모델 · 연식)", "VIN 끝 6", "금액", "받은 금액", "미수", "상태", "재고일 / 구간", "출고일"]);
      expect(await cells(table.locator("tbody tr"))).toEqual([
        ["G9_20261005-1정식 01차", "2026-10-05", "Kia Sorento · 2021", "A10001", "25,000,000원", "10,000,000원", "15,000,000원", "진행", "45일 · 장기", "—"],
        ["G9_20260901-2정식 02차", "2026-09-01", "Hyundai Tucson · 2019", "B20002", "18,000,000원USD 13,500.50", "18,000,000원", "0원", "완납", "—", "2026-09-25"],
        ["—P/I", "2026-07-15", "Hyundai Porter II · 2018", "C30003", "12,000,000원", "0원", "0원", "종결 · 파기", "—", "—"],
      ]);
      expect(await buttons()).toEqual(["erp-sync", "info", "contracts", "ledger"]);
      // 대차 내역: the totals, then only the contracts with money still owed
      await card.locator('button[data-btab="ledger"]').click();
      expect(await card.locator("[data-ledger]").textContent()).toBe("청구 합계43,000,000원입금 합계28,000,000원미수15,000,000원최근 입금일2026-10-08");
      expect(await cells(card.locator('table[data-table="unpaid"] tbody tr'))).toEqual([["G9_20261005-1", "Kia Sorento · 2021", "25,000,000원", "10,000,000원", "15,000,000원", "2026-10-08"]]);
      expect(await card.locator("input, textarea, select").count()).toBe(0);
      // a buyer with nothing owed
      await page.click(`#buyerList button[data-buyer="${OLD}"]`);
      expect(await page.textContent(`aside.info [data-buyer-card="${OLD}"] [data-btab-body]`)).toContain("미수가 없습니다");
      expect(await page.textContent(`aside.info [data-buyer-card="${OLD}"] .person`)).toContain("비표준 코드");
      await page.click(`#buyerList button[data-buyer="${KZ}"]`);

      // [지금 불러오기] → ERP_SYNC (nothing but the kind)
      await page.click("#erpSync");
      await card.locator(".erp-line .status.wait").waitFor();
      expect(await page.locator("#erpSync").isDisabled()).toBe(true);
      const req = lastReq();
      expect(Object.keys(req).sort()).toEqual(["actor", "at", "gs_version", "id", "kind", "schema_version"]);
      expect(req).toMatchObject({ kind: "ERP_SYNC", actor: OWNER });
      answer(req);
      await card.locator(".erp-line .status.ok", { hasText: "ERP 원장 불러오기를 요청했습니다 — 다음 갱신 때 반영됩니다" }).waitFor({ timeout: 5000 });
      // the VM's next file: the import failed - the reason; the mirror is still shown
      const st = buyerState();
      gcs.put("state/buyers.json", { ...st.buyers, erp: { ...st.buyers.erp, status: "failed", error: "폴더를 CRM 서비스 계정에 공유했는지 확인" } });
      await page.click("#refresh");
      await card.locator("[data-erp-error]").waitFor({ timeout: 5000 });
      expect(await card.locator("[data-erp-error]").textContent()).toBe("불러오지 못함 — 폴더를 CRM 서비스 계정에 공유했는지 확인 (이전에 불러온 원장을 보여 줍니다)");
      expect(await card.locator("[data-erp-line]").textContent()).toBe("ERP 마감 2026-10-10 기준 · 불러온 시각 2026-10-10 18:30"); // the last good mirror
      expect(await card.locator('table[data-table="unpaid"]').count()).toBe(1);
      // an import that went through but was cut to size: the VM's note
      const sizeNote = "화면에는 최근 바이어 2,000명(전체 2,104명)만 보냅니다";
      gcs.put("state/buyers.json", { ...st.buyers, erp: { ...st.buyers.erp, error: sizeNote } });
      await page.click("#refresh");
      await card.locator("[data-erp-error]", { hasText: sizeNote }).waitFor({ timeout: 5000 });
      expect(await card.locator("[data-erp-error]").textContent()).toBe(sizeNote);
      expect(await card.locator("[data-erp-error]").getAttribute("class")).toBe("note");
      // no ERP folder and no buyers: what to do on the VM, no import button
      gcs.put("state/buyers.json", { ...st.buyers, erp: { ...st.buyers.erp, configured: false, file_name: null, close_date: null, imported_at: null, status: null, buyers: 0, contracts: 0 }, buyers: [], candidates: [] });
      await page.click("#refresh");
      await page.locator('#buyerList [data-empty="buyers"]').waitFor({ timeout: 5000 });
      expect(await page.textContent('#buyerList [data-empty="buyers"]')).toBe("바이어가 없습니다 — VM 에서 sudo g9crm erp drive <폴더>");
      expect(await page.textContent("section.thread")).toBe("바이어가 없습니다 — VM 에서 sudo g9crm erp drive <폴더>");
      expect(await page.textContent('aside.info [data-erp="off"]')).toBe("ERP 원장 연결 전 — VM 에서 sudo g9crm erp drive <폴더>");
      expect(await page.locator("#erpSync").count()).toBe(0);
      expect(await page.locator("section.inbox h2").textContent()).toBe("바이어0");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("대화: a customer linked to a buyer shows the buyer card under its card and [연결 해제] (BUYER_UNLINK); an unlinked one [바이어 연결] (BUYER_LINK); the whole number or Telegram id only on a linked card (Q91)", async () => {
    seed(gcs, buyerState());
    const { page, problems } = await open(1440);
    const info = page.locator("aside.info");
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      expect(await page.locator('button.contact[data-customer="cus-1"] .bcode').textContent()).toBe(KZ);
      expect(await page.locator('div.chat[data-mode="chat"]').getAttribute("class")).toContain("wide-info");
      // linked by its number: the whole number on the card, the buyer card under the customer card (before the deals)
      expect(await info.locator("dd[data-reach]").getAttribute("data-reach")).toBe("full");
      expect(await info.locator("dd[data-reach]").textContent()).toBe("+77000000101");
      expect(await info.locator("[data-buyer-link]").textContent()).toBe(`${KZ} · 전화번호로 자동`);
      expect(await info.locator("h3").allTextContents()).toEqual(["고객 정보", "바이어 (ERP)연결 해제", "이어진 고객1", "거래1새 거래", "관계 한눈에", "고객 메모"]);
      const card = info.locator(`[data-buyer-card="${KZ}"]`);
      expect(await card.locator("[data-erp-line]").textContent()).toBe("ERP 마감 2026-10-10 기준 · 불러온 시각 2026-10-10 18:30");
      expect(await card.locator('a[data-open="telegram"]').getAttribute("href")).toBe("https://t.me/kz_test_buyer");
      expect(await card.locator('ul.linked li[data-linked="cus-1"] button').count()).toBe(0); // this customer itself
      await card.locator('button[data-btab="contracts"]').click();
      expect(await card.locator('table[data-table="contracts"] tbody tr').count()).toBe(3);
      await card.locator('button[data-btab="info"]').click();
      // [연결 해제]: asked first, then BUYER_UNLINK
      await info.locator('[data-act="buyer-unlink"]').click();
      expect(await page.textContent("#dlg p")).toBe(`${XSS_NAME} …0101 ↔ ${KZ}`);
      await page.click('[data-act="buyer-unlink-save"]');
      await info.locator(".status.wait").first().waitFor();
      expect(lastReq()).toMatchObject({ kind: "BUYER_UNLINK", customer_id: "cus-1", actor: OWNER });
      expect(Object.keys(lastReq()).sort()).toEqual(["actor", "at", "customer_id", "gs_version", "id", "kind", "schema_version"]);
      expect(await info.locator('[data-act="buyer-unlink"]').isDisabled()).toBe(true);
      // not linked: the last four digits only, no buyer card; [바이어 연결] → search → pick → BUYER_LINK
      await page.click('button.contact[data-customer="cus-2"]');
      expect(await info.locator("dd[data-reach]").textContent()).toBe("…0202");
      expect(await info.locator("dd[data-reach]").getAttribute("data-reach")).toBe("tail");
      expect(await info.locator("[data-buyer-card]").count()).toBe(0);
      expect(await page.locator('div.chat[data-mode="chat"]').getAttribute("class")).not.toContain("wide-info");
      await info.locator('[data-act="buyer-link"]').click();
      expect(await page.locator("#blList button[data-pick-buyer]").count()).toBe(5);
      expect(await page.locator('[data-act="buyer-link-save"]').isDisabled()).toBe(true);
      await page.fill("#blSearch", "998");
      expect(await page.locator("#blList button[data-pick-buyer]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-pick-buyer")))).toEqual([UZ]);
      await page.click(`#blList button[data-pick-buyer="${UZ}"]`);
      expect(await page.locator(`#blList button[data-pick-buyer="${UZ}"]`).getAttribute("aria-pressed")).toBe("true");
      await page.click('[data-act="buyer-link-save"]');
      await info.locator(".status.wait").first().waitFor();
      expect(lastReq()).toMatchObject({ kind: "BUYER_LINK", customer_id: "cus-2", buyer_code: UZ, actor: OWNER });
      // a Telegram customer linked by the company account's contact: its whole Telegram id
      await page.click('button.contact[data-customer="cus-4"]');
      expect(await info.locator("dd[data-reach]").textContent()).toBe("ID 7000001234 · Business 연결");
      expect(await info.locator("[data-buyer-link]").textContent()).toBe(`${AE} · Telegram 연락처`);
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("Telegram contacts to confirm: the banner in 바이어, the dialog (name · masked number · → buyer · score, markup as text, no username, never the whole number or the Telegram id), [연결] TG_CONTACT_LINK and [아님] TG_CONTACT_DISMISS", async () => {
    seed(gcs, buyerState());
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      expect(await page.locator('[data-act="candidates"]').count()).toBe(0);
      await buyerMode(page);
      expect(await page.textContent('[data-act="candidates"]')).toBe("Telegram 연락처 확인 2건");
      await page.click('[data-act="candidates"]');
      expect(await page.textContent("#dlgTitle")).toBe("Telegram 연락처 확인 2건");
      const first = page.locator('#dlg li[data-candidate="7000000201"]');
      const second = page.locator('#dlg li[data-candidate="7000000202"]');
      // R5 L1: an unconfirmed contact keeps the last-4 rule (Q91) - the VM's masked number, as text
      expect(await first.locator(".line1").textContent()).toBe("Test Buyer Almaty+7 … 0201");
      expect(await first.locator("[data-phone-hint]").textContent()).toBe("+7 … 0201");
      expect(await first.locator(".line2").textContent()).toBe(`→${KZ}TEST BUYER · 카자흐스탄이름 유사도 91%`);
      expect(await second.locator(".line1").textContent()).toBe(`${CAND_NAME}전화 없음`);
      expect(await second.locator(".line2").textContent()).toBe(`→${AE}EXAMPLE TRADING · UAE이름 유사도 87%`);
      for (const s of ["tb_almaty_test", "77000000201", "7000000201", "7000000202"]) expect(await page.textContent("#dlg"), s).not.toContain(s);
      // [연결] confirms the candidate for its buyer
      await first.locator('[data-act="cand-link"]').click();
      await first.locator(".status.wait").waitFor();
      const linkReq = lastReq();
      expect(linkReq).toMatchObject({ kind: "TG_CONTACT_LINK", tg_user_id: "7000000201", buyer_code: KZ, actor: OWNER });
      expect(Object.keys(linkReq).sort()).toEqual(["actor", "at", "buyer_code", "gs_version", "id", "kind", "schema_version", "tg_user_id"]);
      expect(await first.locator('[data-act="cand-dismiss"]').isDisabled()).toBe(true);
      // [아님] → TG_CONTACT_DISMISS; the VM's next file lists only the one left
      await second.locator('[data-act="cand-dismiss"]').click();
      await second.locator(".status.wait").waitFor();
      const dismiss = lastReq();
      expect(dismiss).toMatchObject({ kind: "TG_CONTACT_DISMISS", tg_user_id: "7000000202" });
      expect(dismiss).not.toHaveProperty("buyer_code");
      const st = buyerState();
      gcs.put("state/buyers.json", { ...st.buyers, candidates: st.buyers.candidates.slice(0, 1) });
      answer(dismiss);
      await page.locator("#dlgTitle", { hasText: "Telegram 연락처 확인 1건" }).waitFor({ timeout: 5000 });
      expect(await page.locator("#dlg li[data-candidate]").count()).toBe(1);
      await page.click('#dlg button[aria-label="닫기"]');
      expect(await page.textContent('[data-act="candidates"]')).toBe("Telegram 연락처 확인 1건");
      // a hint that is not masked (whole digits, or markup around them) is cut to its last four on the screen too
      gcs.put("state/buyers.json", { ...st.buyers, candidates: [{ ...st.buyers.candidates[0]!, phone_hint: "+7 700 000 0201" }, { ...st.buyers.candidates[1]!, phone_hint: "<b>+971</b> 50 000 0202" }] });
      await page.click("#refresh");
      await page.locator('[data-act="candidates"]', { hasText: "2건" }).waitFor({ timeout: 5000 });
      await page.click('[data-act="candidates"]');
      expect(await page.locator("#dlg [data-phone-hint]").allTextContents()).toEqual(["… 0201", "… 0202"]);
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("deals and the ERP (Q94, suggestions only): the badge, [ERP 계약 연결] (DEAL_ERP_LINK), the suggested stage opening the stage dialog filled for a won deal - only dated for a dollar deal", async () => {
    // kit 0.12.8: a deal on hold gets no suggestion - D-0007 in progress here
    const st = buyerState();
    seed(gcs, { ...st, customers: { ...st.customers, deals: st.customers.deals.map((d) => (d.deal_id === "D-0007" ? { ...d, status: "open" as const } : d)) } });
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const d15 = page.locator('aside.info .deal-card[data-deal="D-0015"]');
      expect(await d15.locator("[data-erp-badge]").textContent()).toBe("ERP G9_20260820-1 · 진행 · 미수 16,000,000원단계 7 입금 확인");
      expect(await d15.locator("[data-erp-badge] [data-erp-stage]").textContent()).toBe("단계 7 입금 확인");
      expect(await d15.locator("[data-stage-hint] p").textContent()).toBe("ERP: 입금 확인 — 단계 7 로?");
      expect(await d15.locator("[data-hint-facts]").textContent()).toBe("ERP 받은 금액 5,000,000원 · 입금일 2026-08-25");
      expect(await d15.locator('[data-act="erp-link"]').count()).toBe(0);
      // the suggestion fills the existing stage dialog: a won deal that recorded nothing yet gets the whole ERP figure (its add_krw) and the payment day
      await d15.locator('[data-act="hint-stage"]').click();
      expect(await page.textContent("#dlgTitle")).toBe("거래 단계 반영");
      expect([await page.inputValue("#stTo"), await page.inputValue("#stAmount"), await page.inputValue("#stPaid")]).toEqual(["7", "5000000", "2026-08-25"]);
      expect(await page.textContent("#dlg [data-erp-note]")).toBe("ERP 제안 — 입금 확인 · ERP 받은 금액 5,000,000원 · 2026-08-25 · 확인한 뒤 반영하세요");
      await page.click('[data-act="stage-save"]');
      await d15.locator(".status.wait").waitFor();
      expect(await d15.locator('[data-act="hint-stage"]').isDisabled()).toBe(true);
      const stage = lastReq();
      expect(stage).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0015", stage: 7, stages: 13, amount: 5_000_000, paid_on: "2026-08-25" });
      answer(stage, false, "7단계(입금 확인)에서 거래가 이미 바뀌었습니다");
      await d15.locator(".status.fail", { hasText: "실패: 7단계(입금 확인)에서 거래가 이미 바뀌었습니다" }).waitFor({ timeout: 5000 });
      // a dollar deal: the won amount is shown as text, not put in the dialog (which adds it to what the deal received)
      await page.click('button.contact[data-customer="cus-3"]');
      const d09 = page.locator('aside.info .deal-card[data-deal="D-0009"]');
      expect(await d09.locator("[data-erp-badge]").textContent()).toBe("ERP G9_20260712-1 · 진행 · 미수 9,000,000원단계 7 입금 확인");
      expect(await d09.locator("[data-hint-facts]").textContent()).toBe("ERP 받은 금액 3,000,000원 · 입금일 2026-07-20 — 원화 금액이라 단계 창에는 넣지 않습니다");
      await d09.locator('[data-act="hint-stage"]').click();
      expect([await page.inputValue("#stTo"), await page.inputValue("#stAmount"), await page.inputValue("#stPaid")]).toEqual(["7", "", "2026-07-20"]);
      expect(await page.textContent("#dlg [data-erp-note]")).toBe("ERP 제안 — 입금 확인 · ERP 받은 금액 3,000,000원 · 2026-07-20 — ERP 금액은 원화입니다, 거래 통화(USD)로 적으세요 · 확인한 뒤 반영하세요");
      await page.click('#dlg button[aria-label="닫기"]');
      // a deal with no currency yet is not taken for won either
      await page.click('button.contact[data-customer="cus-2"]');
      const d07 = page.locator('aside.info .deal-card[data-deal="D-0007"]');
      expect(await d07.locator("[data-hint-facts]").textContent()).toBe("ERP 받은 금액 1,000,000원 · 입금일 2026-10-01 — 원화 금액이라 단계 창에는 넣지 않습니다");
      await d07.locator('[data-act="hint-stage"]').click();
      expect([await page.inputValue("#stTo"), await page.inputValue("#stAmount"), await page.inputValue("#stPaid")]).toEqual(["7", "", "2026-10-01"]);
      expect(await page.textContent("#dlg [data-erp-note]")).toBe("ERP 제안 — 입금 확인 · ERP 받은 금액 1,000,000원 · 2026-10-01 — ERP 금액은 원화입니다, 거래 통화로 적으세요 · 확인한 뒤 반영하세요");
      await page.click('#dlg button[aria-label="닫기"]');
      // contracts of the buyer no deal holds yet: [ERP 계약 연결] → pick one → DEAL_ERP_LINK
      await page.click('button.contact[data-customer="cus-1"]');
      const d12 = page.locator('aside.info .deal-card[data-deal="D-0012"]');
      expect(await d12.locator("[data-erp-badge]").count()).toBe(0);
      expect(await d12.locator("[data-stage-hint]").count()).toBe(0);
      await d12.locator('[data-act="erp-link"]').click();
      expect(await page.locator("#dlg label[data-contract]").allTextContents()).toEqual(["G9_20261005-1 · 2026-10-05 · Kia Sorento · 25,000,000원", "G9_20260901-2 · 2026-09-01 · Hyundai Tucson · 18,000,000원"]);
      expect(await page.locator('[data-act="erp-link-save"]').isDisabled()).toBe(true);
      await page.locator('#dlg label[data-contract="G9_20260901-2"]').click();
      await page.click('[data-act="erp-link-save"]');
      await d12.locator(".status.wait").waitFor();
      const link = lastReq();
      expect(link).toMatchObject({ kind: "DEAL_ERP_LINK", deal_id: "D-0012", contract_no: "G9_20260901-2", actor: OWNER });
      expect(Object.keys(link).sort()).toEqual(["actor", "at", "contract_no", "deal_id", "gs_version", "id", "kind", "schema_version"]);
      answer(link);
      await d12.locator(".status.ok", { hasText: "ERP 계약을 거래에 연결했습니다" }).waitFor({ timeout: 5000 });
      // 거래 진행: the badge and the suggestion on the tile (text only), the deal dialog with its money line and the suggestion
      await page.click('nav button[data-tab="deals"]');
      const tile = page.locator('button.deal-tile[data-deal="D-0015"]');
      expect(await tile.locator("[data-erp-badge]").textContent()).toBe("ERP G9_20260820-1 · 진행 · 미수 16,000,000원단계 7 입금 확인");
      expect(await tile.locator("[data-tile-hint]").textContent()).toBe("ERP 제안 — 단계 7 입금 확인");
      expect(await tile.locator("button").count()).toBe(0);
      await tile.click();
      expect(await page.textContent("#dlg [data-erp-badge]")).toBe("ERP G9_20260820-1 · 진행 · 미수 16,000,000원단계 7 입금 확인받은 금액 5,000,000원 · 출고 전");
      await page.click('#dlg [data-act="hint-stage"]');
      expect(await page.inputValue("#stTo")).toBe("7");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("Telegram sending (kit 0.10.0): the drafts' send states, the CRM's own message (origin crm) shown as the CRM's; with TG_SEND_ENABLED on, the pill, composer (MESSAGE_DRAFT) and approval card allow it", async () => {
    seed(gcs, buyerState());
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const thread = page.locator("section.thread");
      const bubble = (id: string) => thread.locator(`[data-dispatch-bubble="${id}"]`);
      expect(await bubble("draft-tg-02").getAttribute("data-send-state")).toBe("queued");
      // kit 0.12.11: a queued send carries [보내기 취소] (the Apps Script screen's user is an approver)
      expect(await bubble("draft-tg-02").locator(".bmeta").textContent()).toBe("직접 작성 · 보낼 차례 · 11:30보내기 취소");
      expect(await bubble("draft-tg-02").locator('button[data-act="send-cancel"]').count()).toBe(1);
      expect(await bubble("draft-tg-03").locator(".bmeta").textContent()).toBe("직접 작성 · 보내는 중 · 11:20");
      // sent and delivered back by the Business bot: the company account's copy (msg-109) stands for it - one bubble, not two
      expect(await bubble("draft-tg-01").count()).toBe(0);
      expect(await bubble("draft-tg-04").locator(".bmeta").textContent()).toBe("직접 작성 · 보내지 못함: 상대가 메시지를 받지 않습니다 (개인정보 설정) · 11:10");
      expect(await bubble("draft-tg-04").getAttribute("class")).toBe("msgrow out approved failed");
      expect(await bubble("dsp-0003").getAttribute("data-send-state")).toBeNull();
      // the company account's copy of the sent message: the CRM's, not 'Telegram (직원)'
      const echo = thread.locator('.msgrow[data-message="msg-109"]');
      expect(await echo.getAttribute("class")).toBe("msgrow out crm");
      expect(await echo.locator(".bmeta").textContent()).toBe("CRM · 11:45단계 —"); // kit 0.12.6: its stage chip, not read yet
      await page.click('nav button[data-tab="messages"]');
      expect(await page.textContent('li.msg[data-message="msg-109"] .dir')).toBe("발신");
      await page.click('nav button[data-tab="logs"]');
      await page.click('#logList button.contact[data-customer="cus-4"]');
      const detail = page.locator(".log-detail");
      expect(await detail.locator('li.tl-item[data-log="msg"] .tl-top > span').allTextContents()).toEqual(["담당자 답장 (Telegram)", "고객 메시지", "고객 메시지", "CRM 발송"]);
      expect(await detail.locator('li.tl-item[data-log="disp"] .tl-top > span').allTextContents()).toEqual([
        "직접 작성 메시지 — 승인 대기", "직접 작성 메시지 — 보냄 · 11:45", "직접 작성 메시지 — 보낼 차례", "직접 작성 메시지 — 보내는 중", "직접 작성 메시지 — 보내지 못함: 상대가 메시지를 받지 않습니다 (개인정보 설정)"]);

      // TG_SEND_ENABLED on - only customers.json changes (channels): the approval card follows too
      await page.click('nav button[data-tab="approvals"]');
      const tgCard = page.locator('article[data-dispatch="dsp-0003"]');
      expect(await tgCard.locator('[data-note="telegram"]').textContent()).toContain("Telegram 발송이 꺼져 있습니다");
      gcs.put("state/customers.json", buyerState({ telegramSend: true }).customers);
      await page.click("#refresh");
      await tgCard.locator('[data-note="telegram"]', { hasText: "Telegram — 승인하면 회사 Telegram 계정으로 이 내용 그대로 보냅니다" }).waitFor({ timeout: 5000 });
      expect(await page.textContent("#tab-approvals .page-head")).toContain("Telegram 은 켜져 있어 승인한 메시지를 회사 Telegram 계정으로 보냅니다.");
      expect(await tgCard.locator('[data-pill="telegram"]').textContent()).toBe(TG_PILL_ON);
      await tgCard.locator('button[data-act="approve"]').click();
      await tgCard.locator(".status.wait").waitFor();
      expect(lastReq()).toMatchObject({ kind: "DISPATCH_APPROVE", dispatch_id: "dsp-0003" });
      // 대화: the pill, the box open with the Telegram line (no window), MESSAGE_DRAFT
      await page.click('nav button[data-tab="chat"]');
      expect(await thread.locator('.thread-head [data-pill="telegram"]').textContent()).toBe(TG_PILL_ON);
      expect(await page.locator("#draftText").isDisabled()).toBe(false);
      expect(await page.locator("#draftText").getAttribute("placeholder")).toBe(TG_COMPOSER_ON);
      expect(await thread.locator(".winline").textContent()).toBe(TG_COMPOSER_ON);
      expect(await thread.locator(".composer-foot").textContent()).toBe(" CRM 이 쓴 메시지는 발송 승인 뒤에만 나갑니다 (Telegram 발송 켜짐)");
      expect(await page.locator("aside.info > dl.kv").textContent()).toContain("발송승인 뒤 회사 Telegram 계정으로");
      for (const x of ["WhatsApp", "휴대폰", "템플릿", "24시간"]) expect(await thread.textContent(), x).not.toContain(x);
      await page.fill("#draftText", "Your Camry ships on Friday.");
      await page.click("#draftSend");
      await page.locator(".composer .status.wait").waitFor();
      expect(lastReq()).toMatchObject({ kind: "MESSAGE_DRAFT", customer_id: "cus-4", text: "Your Camry ships on Friday." });
      // a WhatsApp customer is as before (its 24-hour window)
      await page.click('button.contact[data-customer="cus-1"]');
      expect(await thread.locator(".winline").textContent()).toContain("24시간 창 열림 · 23시간 남음");
      expect(await thread.locator(".composer-foot").textContent()).toBe(" CRM 이 쓴 메시지는 발송 승인 뒤에만 나갑니다 (지금은 발송 꺼짐)");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("Telegram sending (kit 0.10.0): a sent draft keeps its bubble ('보냄 · hh:mm') until the company account's copy comes back", async () => {
    const st = buyerState();
    st.messages.messages = st.messages.messages.filter((m) => m.message_id !== "msg-109");
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const bubble = page.locator('section.thread [data-dispatch-bubble="draft-tg-01"]');
      expect(await bubble.getAttribute("data-send-state")).toBe("sent");
      expect(await bubble.locator(".bmeta").textContent()).toBe("직접 작성 · 보냄 · 11:45");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.11 on the Apps Script screen: no [보내기] (composers, the template dialog - two steps there); a queued Telegram send says '보낼 차례 (n초)' while its cancel window lasts and [보내기 취소] → DISPATCH_CANCEL (Code.gs) → 보내기를 취소했습니다", async () => {
    const st = kit012State();
    const at = (s: number) => new Date(FIXTURE_NOW.getTime() + s * 1000).toISOString();
    // draft-tg-02 approved 5 s ago on the dedicated address: 25 s of its window left (the page's clock stands at the fixture's time)
    const decided = { dispatch_id: "draft-tg-02", status: "approved", decided_by: `web:${OWNER}`, decided_at: at(-5), customer: { customer_id: "cus-4", name: TG_NAME, channel: "telegram" }, send_state: "queued", sent_at: null, send_error: null, send_at: at(25) } as const;
    seed(gcs, {
      ...st,
      approvals: { ...st.approvals, recent_decided: [decided, ...st.approvals.recent_decided] },
      customers: { ...st.customers, dispatches: st.customers.dispatches.map((d) => (d.dispatch_id === "draft-tg-02" ? { ...d, send_at: at(25) } : d)) },
    });
    const { page, problems } = await open(1440);
    try {
      // 최근 결정: the wait, [보내기 취소] (the Apps Script screen's user is an approver), no 'web:' made up into a name
      const item = page.locator('li[data-decided="draft-tg-02"]');
      expect(await item.locator(".send").textContent()).toBe("보낼 차례 (25초)");
      expect(await item.locator(".send").getAttribute("data-send-at")).toBe(at(25));
      expect(await item.locator('button[data-act="send-cancel"]').isVisible()).toBe(true);
      expect(await page.locator('li[data-decided] button[data-act="send-cancel"]').count()).toBe(1);
      // 대화: [승인 요청] only - in the composer and the template dialog; the queued bubble with its wait and [보내기 취소]
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const thread = page.locator("section.thread");
      expect(await thread.locator(".winline").textContent()).toBe(TG_COMPOSER_ON);
      expect(await page.locator('[data-act="send-now"]').count()).toBe(0);
      expect(await thread.locator('[data-dispatch-bubble="draft-tg-02"] .bmeta').textContent()).toBe("직접 작성 · 보낼 차례 (25초) · 11:30보내기 취소");
      await thread.locator('button[data-act="template"]').click();
      const dlg = page.locator('dialog#dlg[data-kind="template"]');
      await dlg.locator('[data-tpl="T04"] input').click();
      expect(await dlg.locator('button[data-act="tpl-send"]').count()).toBe(1);
      expect(await dlg.locator('[data-act="send-now"]').count()).toBe(0);
      expect(await dlg.locator("[data-now-account]").count()).toBe(0);
      await dlg.locator(".dlg-foot button", { hasText: "취소" }).click();
      await buyerMode(page);
      await page.click(`#buyerList button.contact[data-buyer="${AE}"]`);
      const composer = page.locator('.composer[data-composer="buyer"]');
      expect(await composer.locator('button[data-act="draft"], #draftSend').count()).toBeGreaterThan(0);
      expect(await composer.locator('[data-act="send-now"]').count()).toBe(0);
      expect(await composer.locator(".winline").textContent()).not.toContain("[보내기]");
      // [보내기 취소] from 최근 결정: DISPATCH_CANCEL with the dispatch id only, answered → the toast
      await page.click('nav button[data-tab="approvals"]');
      await item.locator('button[data-act="send-cancel"]').click();
      await item.locator(".status.wait").waitFor();
      const req = lastReq();
      expect(Object.keys(req).sort()).toEqual(["actor", "at", "dispatch_id", "gs_version", "id", "kind", "schema_version"]);
      expect(req).toMatchObject({ kind: "DISPATCH_CANCEL", dispatch_id: "draft-tg-02", actor: OWNER });
      answer(req);
      await page.waitForFunction(() => /보내기를 취소했습니다 — 보내지 않습니다/.test(document.getElementById("toast")?.textContent ?? ""), null, { timeout: 5000 });
      expect(await item.locator('button[data-act="send-cancel"]').isDisabled()).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("바이어 on a 390 px phone: the list, the conversation with its links, the buyer card over it - no sideways scroll", async () => {
    seed(gcs, buyerState());
    const { page, problems } = await open(390);
    try {
      await buyerMode(page);
      expect(await page.locator("section.thread").isVisible()).toBe(false);
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.click(`#buyerList button[data-buyer="${KZ}"]`);
      expect(await page.locator("section.inbox").isVisible()).toBe(false);
      for (const open of ["telegram", "whatsapp"]) expect(await page.locator(`section.thread .thread-head a[data-open="${open}"]`).isVisible(), open).toBe(true);
      expect(await page.locator("#draftText").isVisible()).toBe(true);
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.click('section.thread [data-act="info"]');
      await page.click('aside.info button[data-btab="contracts"]');
      expect(await page.locator('aside.info table[data-table="contracts"]').isVisible()).toBe(true);
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.click('aside.info button[data-btab="ledger"]');
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.click('aside.info button[aria-label="바이어 정보 닫기"]');
      await page.click('section.thread button[aria-label="바이어 목록으로"]');
      expect(await page.locator("#buyerList").isVisible()).toBe(true);
      // the candidates dialog fits too
      await page.click('[data-act="candidates"]');
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("바이어 links take only checked values: markup or another scheme in a username or number gives no such link; the code and name stay text", async () => {
    const st = buyerState();
    const base = st.buyers.buyers.find((b) => b.code === UZ)!;
    const evil: CloudBuyer = { ...base, code: `ZZ.<img src=x onerror="window.__xss=7">`, name: "<b>EVIL</b>", iso: null, country: null, phone: "javascript:alert(1)", whatsapp: "javascript:alert(1)", telegram: { user_id: "7000000999", username: "x/../../evil", phone: "+1 (555) <b>", customer_id: null, first_contact: true, lang: null } };
    const odd: CloudBuyer = { ...base, code: "ZZ.ODD NAME", name: "ODD NAME", iso: null, country: null, whatsapp: null, telegram: { user_id: "7000000998", username: "bad name", phone: "+7 700 000 0909", customer_id: null, first_contact: true, lang: null } };
    seed(gcs, { ...st, buyers: { ...st.buyers, buyers: [...st.buyers.buyers, evil, odd] } });
    const { page, problems } = await open(1440);
    try {
      await buyerMode(page);
      await page.locator("#buyerList button.contact", { hasText: "ZZ.<img" }).click();
      expect(await page.locator("section.thread .thread-head .who strong").textContent()).toBe(evil.code);
      expect(await page.locator("section.thread a[data-open]").count()).toBe(0);
      await page.locator("#buyerList button.contact", { hasText: "ZZ.ODD NAME" }).click();
      expect(await page.locator("section.thread .thread-head a[data-open]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("href")))).toEqual(["https://t.me/+77000000909"]);
      const hrefs: string[] = await page.locator("a[href]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("href") ?? ""));
      for (const h of hrefs) expect(h).toMatch(/^https:\/\/(t\.me\/(\+[0-9]{7,15}|[A-Za-z0-9_]{1,64})|wa\.me\/[0-9]{7,15})$/);
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("the ERP stage hint fills in only what a won deal has not recorded (add_krw) - never the ERP figure on top of an earlier deposit (R5 M1)", async () => {
    // D-0015 (won) recorded the 5,000,000 deposit at stage 7; the ERP now says the contract is paid in full: 21,000,000.
    // add_krw: what is left to add (the VM sends null when nothing is; undefined here = a hint without the field)
    const paid = (received: number, add: number | null | undefined): CloudState => {
      const st = buyerState();
      const hint = { to: 9 as const, why: "대금 완납" as const, amount_krw: 21_000_000, ...(add === undefined ? {} : { add_krw: add }), date: "2026-10-01" };
      return {
        ...st,
        customers: {
          ...st.customers,
          deals: st.customers.deals.map((d) => (d.deal_id !== "D-0015" ? d : {
            ...d, stage: 8, received_amount: received,
            erp: erpDoc({ contract_no: "G9_20260820-1", status: "완납", received_krw: 21_000_000, unpaid_krw: 0, paid_date: "2026-10-01", amount_krw: 21_000_000, date: "2026-08-20", models: ["Toyota Camry"], stage: 9, stage_name: "대금 완납" }),
            stage_hint: hint as CloudCustomers["deals"][number]["stage_hint"],
          })),
        },
      };
    };
    seed(gcs, paid(5_000_000, 16_000_000));
    const { page, problems } = await open(1440);
    const d15 = page.locator('aside.info .deal-card[data-deal="D-0015"]');
    const dialog = async () => [await page.inputValue("#stTo"), await page.inputValue("#stAmount"), await page.inputValue("#stPaid")];
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      expect(await d15.locator("[data-stage-hint] p").textContent()).toBe("ERP: 대금 완납 — 단계 9 로?");
      expect(await d15.locator("[data-hint-facts]").textContent()).toBe("ERP 받은 금액 21,000,000원 — 거래에 이미 5,000,000원 · 더할 금액 16,000,000원 · 완납일 2026-10-01");
      await d15.locator('[data-act="hint-stage"]').click();
      expect(await dialog()).toEqual(["9", "16000000", "2026-10-01"]);
      expect(await page.textContent("#dlg [data-erp-note]")).toBe("ERP 제안 — 대금 완납 · ERP 받은 금액 21,000,000원 — 거래에 이미 5,000,000원 · 더할 금액 16,000,000원 · 2026-10-01 · 확인한 뒤 반영하세요");
      await page.click('[data-act="stage-save"]');
      await d15.locator(".status.wait").waitFor();
      // the deal ends at the ERP's 21,000,000 (5,000,000 + 16,000,000), not 26,000,000
      expect(lastReq()).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0015", stage: 9, stages: 13, amount: 16_000_000, paid_on: "2026-10-01" });
      answer(lastReq());
      await d15.locator(".status.ok").waitFor({ timeout: 5000 });
      // the deal already holds the whole figure (add_krw null): nothing to add, the amount box stays empty (the VM's next
      // files; the answer's own refreshes may land first, so wait for the text)
      const facts = () => d15.locator("[data-hint-facts]").textContent();
      for (const [received, add, text] of [
        [21_000_000, null, "ERP 받은 금액 21,000,000원 — 거래에 이미 21,000,000원 · 더할 금액 없음 · 완납일 2026-10-01"],
        [22_000_000, -1_000_000, "ERP 받은 금액 21,000,000원 — 거래에 이미 22,000,000원 · 더할 금액 없음 · 완납일 2026-10-01"],
        // a hint without add_krw (another VM version): the ERP figure as text only - still never in the box
        [5_000_000, undefined, "ERP 받은 금액 21,000,000원 · 완납일 2026-10-01"],
      ] as const) {
        seed(gcs, paid(received, add));
        await page.click("#refresh");
        await expect.poll(facts, { timeout: 5000 }).toBe(text);
        await d15.locator('[data-act="hint-stage"]').click();
        expect(await dialog(), text).toEqual(["9", "", "2026-10-01"]);
        await page.click('#dlg button[aria-label="닫기"]');
      }
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("a long buyer list (R5 M2): pages of 200 with [더 보기], search and sort over every buyer, the selected buyer kept in the list; picks, card tabs and refreshes keep the list's and the info pane's place, the minute timer leaves 바이어 alone until the day turns", async () => {
    seed(gcs, longState());
    const { page, problems } = await open(1440, (p) => p.clock.install({ time: FIXTURE_NOW }));
    const rows = () => page.locator("#buyerList button.contact[data-buyer]").count();
    const more = page.locator('#buyerList [data-act="buyer-more"]');
    const same = () => page.evaluate(() => (document.querySelector("#buyerList") as unknown as Record<string, unknown>).__same === true);
    try {
      await buyerMode(page);
      expect(await page.locator("section.inbox h2").textContent()).toBe("바이어455");
      expect(await rows()).toBe(200);
      expect(await more.textContent()).toBe("더 보기 (255명 남음)");
      // search and sort are over every buyer, not only the page shown
      await page.fill("#buyerSearch", "page buyer 0420");
      expect(await buyerOrder(page)).toEqual(["KZ.PAGE BUYER 0420"]);
      await page.fill("#buyerSearch", "");
      await page.selectOption("#buyerSort", "name_desc");
      expect((await buyerOrder(page)).slice(0, 4)).toEqual([UZ, OLD, KZ, "KZ.PAGE BUYER 0449"]);
      await page.selectOption("#buyerSort", "country");
      // [더 보기]: the next page where the list is
      await more.click();
      expect(await rows()).toBe(400);
      expect(await more.textContent()).toBe("더 보기 (55명 남음)");
      // a buyer of the second page: the list does not jump back to its top - nor is it drawn again (the same rows, one marked)
      await page.locator(`#buyerList button[data-buyer="${DEEP}"]`).scrollIntoViewIfNeeded();
      const listTop = (await place(page)).list;
      expect(listTop).toBeGreaterThan(10_000);
      await page.evaluate(() => { (document.querySelector("#buyerList") as unknown as Record<string, unknown>).__same = true; });
      await page.click(`#buyerList button[data-buyer="${DEEP}"]`);
      expect(await page.locator(`#buyerList button[data-buyer="${DEEP}"]`).getAttribute("aria-pressed")).toBe("true");
      expect(await page.locator('#buyerList button.contact[aria-pressed="true"]').count()).toBe(1);
      expect((await place(page)).list).toBe(listTop);
      // the card's tab, then the pane scrolled: both kept across the VM's next files (the list drawn again for them)
      await page.click('aside.info button[data-btab="contracts"]');
      expect(await place(page)).toEqual({ list: listTop, info: 0 });
      expect(await same()).toBe(true);
      await page.evaluate(() => { document.querySelector("#tab-chat aside.info")!.scrollTop = 400; });
      seed(gcs, longState());
      await refreshed(page);
      expect(await same()).toBe(false);
      expect(await place(page)).toEqual({ list: listTop, info: 400 });
      expect(await rows()).toBe(400);
      expect(await inView(page, DEEP)).toBe(true);
      expect(await page.locator('aside.info button[data-btab="contracts"]').getAttribute("aria-pressed")).toBe("true");
      // the minute timer: nothing counts down in 바이어, so no redraw ...
      await page.evaluate(() => { (document.querySelector("#buyerList") as unknown as Record<string, unknown>).__same = true; });
      await page.clock.runFor(61_000);
      expect(await same()).toBe(true);
      // ... until the day turns (오늘 · 어제): redrawn, in the same place
      await page.clock.setFixedTime(new Date(FIXTURE_NOW.getTime() + 86_400_000));
      await page.clock.runFor(61_000);
      expect(await same()).toBe(false);
      expect(await place(page)).toEqual({ list: listTop, info: 400 });
      // a later import puts 150 buyers before the selected one (row 303 → 453, past the 400 drawn): it stays in the list
      seed(gcs, longState(150));
      await refreshed(page);
      expect(await rows()).toBe(600);
      expect(await page.locator(`#buyerList button[data-buyer="${DEEP}"]`).getAttribute("aria-pressed")).toBe("true");
      expect(await more.textContent()).toBe("더 보기 (5명 남음)");
      // another sort or search starts again at the first page, from the top (the selected buyer, row 453, comes with 더 보기)
      await page.selectOption("#buyerSort", "name_asc");
      expect((await place(page)).list).toBe(0);
      expect(await rows()).toBe(200);
      expect(await page.locator(`#buyerList button[data-buyer="${DEEP}"]`).count()).toBe(0);
      expect(await page.locator("section.thread").getAttribute("data-thread-buyer")).toBe(DEEP);
      await page.evaluate(() => { document.querySelector("#buyerList")!.scrollTop = 5000; });
      // 대화 keeps its own list's place across a refresh and the minute's redraw (its windows count down); back in 바이어, the same
      await page.click('.seg button[data-chat-mode="chat"]');
      await page.evaluate(() => { document.querySelector("#contacts")!.scrollTop = 1500; });
      const contacts = () => page.evaluate(() => Math.round(document.querySelector("#contacts")!.scrollTop));
      expect(await contacts()).toBe(1500);
      seed(gcs, longState());
      await refreshed(page);
      expect(await contacts()).toBe(1500);
      await page.evaluate(() => { (document.querySelector("#contacts") as unknown as Record<string, unknown>).__same = true; });
      await page.clock.runFor(61_000);
      expect(await page.evaluate(() => (document.querySelector("#contacts") as unknown as Record<string, unknown>).__same === true)).toBe(false);
      expect(await contacts()).toBe(1500);
      await page.click('.seg button[data-chat-mode="buyer"]');
      expect((await place(page)).list).toBe(5000);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("a long buyer list on a 390 px phone (R5 M2): back from a buyer's conversation - with a refresh there - the list is where it was; no sideways scroll", async () => {
    seed(gcs, longState());
    const { page, problems } = await open(390);
    try {
      await buyerMode(page);
      await page.evaluate(() => { document.querySelector("#buyerList")!.scrollTop = 6000; });
      const top = (await place(page)).list;
      expect(top).toBe(6000);
      expect(await noHorizontalScroll(page)).toBe(true);
      // a tap on the row at the top of the list (as it is: no scrolling it into view first)
      const code: string = await page.evaluate(() => {
        const ul = document.querySelector("#buyerList")!, r = ul.getBoundingClientRect();
        const b = document.elementFromPoint(r.left + 40, r.top + 60)!.closest("button.contact") as HTMLButtonElement;
        b.click();
        return b.getAttribute("data-buyer")!;
      });
      expect(await page.locator("section.inbox").isVisible()).toBe(false);
      seed(gcs, longState());
      await refreshed(page);
      await page.click('section.thread button[aria-label="바이어 목록으로"]');
      expect((await place(page)).list).toBe(top);
      expect(await page.evaluate(() => {
        const ul = document.querySelector("#buyerList")!, r = ul.getBoundingClientRect();
        return document.elementFromPoint(r.left + 40, r.top + 60)!.closest("button.contact")!.getAttribute("data-buyer");
      })).toBe(code);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("the ERP line (R5 L3 · L4): [지금 불러오기] only with the Drive folder (erp.folder); a failed first import speaks of no earlier ledger; no buyers.json at all (a VM before 0.10.0) says which kit lists buyers", async () => {
    const st = buyerState();
    // the mirror came from a file (sudo g9crm erp import <파일>): no folder for ERP_SYNC to read
    seed(gcs, { ...st, buyers: { ...st.buyers, erp: { ...st.buyers.erp, folder: false } } });
    const { page, problems } = await open(1440);
    const info = page.locator("aside.info");
    try {
      await buyerMode(page);
      await page.click(`#buyerList button[data-buyer="${KZ}"]`);
      expect(await info.locator("[data-erp-line]").textContent()).toBe("ERP 마감 2026-10-10 기준 · 불러온 시각 2026-10-10 18:30");
      expect(await page.locator("#erpSync").count()).toBe(0);
      expect(await info.locator('.erp-line [data-erp-folder="off"]').textContent()).toBe("Drive 폴더가 설정되어 있지 않습니다 — VM 에서 sudo g9crm erp drive <폴더 URL 또는 ID>");
      expect(await noHorizontalScroll(page)).toBe(true);
      // the folder set (the VM's next file): [지금 불러오기] and no such line
      gcs.put("state/buyers.json", st.buyers);
      await refreshed(page);
      expect(await page.locator("#erpSync").count()).toBe(1);
      expect(await info.locator("[data-erp-folder]").count()).toBe(0);
      // the first import of all failed: there is no earlier ledger to speak of
      gcs.put("state/buyers.json", { ...st.buyers, erp: { ...st.buyers.erp, file_name: null, close_date: null, imported_at: null, status: "failed", error: "폴더를 CRM 서비스 계정에 공유했는지 확인", buyers: 0, contracts: 0 }, buyers: [], candidates: [] });
      await refreshed(page);
      expect(await info.locator("[data-erp-line]").textContent()).toBe("ERP 마감 원장 없음");
      expect(await info.locator("[data-erp-error]").textContent()).toBe("불러오지 못함 — 폴더를 CRM 서비스 계정에 공유했는지 확인");
      expect(await page.locator("#erpSync").count()).toBe(1);
      // a VM before kit 0.10.0 writes no buyers.json: not a missing ERP folder
      gcs.objects.delete("state/buyers.json");
      await refreshed(page);
      expect(await page.textContent('#buyerList [data-empty="buyers"]')).toBe("VM 키트 0.10.0 이상에서 바이어 목록이 나옵니다");
      expect(await page.textContent("section.thread")).toBe("VM 키트 0.10.0 이상에서 바이어 목록이 나옵니다");
      expect(await page.textContent("aside.info")).toBe("바이어 (ERP)VM 키트 0.10.0 이상에서 바이어 목록이 나옵니다");
      expect(await page.textContent("#tab-chat")).not.toContain("erp drive");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("대화 (R5 L5): a linked buyer buyers.json does not list - gone from the ERP, or past the screen's newest buyers - and a customer unlinked by hand (no automatic link again)", async () => {
    const st = buyerState();
    const cards = st.customers.customers.map((c) =>
      c.customer_id === "cus-1" ? { ...c, buyer_code: "KZ.GONE BUYER", buyer_how: "phone" as const, buyer_in_erp: false, phone_full: null }
      : c.customer_id === "cus-3" ? { ...c, buyer_code: "KZ.OLDER BUYER", buyer_how: "manual" as const, buyer_in_erp: true, phone_full: "+996000000303" }
      : c.customer_id === "cus-2" ? { ...c, buyer_unlinked: true }
      : c);
    seed(gcs, { ...st, customers: { ...st.customers, customers: cards } });
    const { page, problems } = await open(1440);
    const info = page.locator("aside.info");
    try {
      await page.click('nav button[data-tab="chat"]');
      // the code is no longer in the ERP mirror: said so, no whole number, [연결 해제] to clear it
      await page.click('button.contact[data-customer="cus-1"]');
      expect(await info.locator("[data-buyer-link]").textContent()).toBe("KZ.GONE BUYER · 전화번호로 자동");
      expect(await info.locator("[data-buyer-missing]").getAttribute("data-buyer-missing")).toBe("erp");
      expect(await info.locator("[data-buyer-missing]").textContent()).toBe("ERP 원장에 없는 바이어 코드입니다 — ERP 에서 지웠거나 코드가 바뀌었습니다");
      expect(await info.locator("dd[data-reach]").textContent()).toBe("…0101");
      expect(await info.locator('[data-act="buyer-unlink"]').count()).toBe(1);
      expect(await info.locator("[data-buyer-card]").count()).toBe(0);
      // in the ERP but not among the buyers the screen gets (buyers.json carries the newest 2,000): not 'deleted'
      await page.click('button.contact[data-customer="cus-3"]');
      expect(await info.locator("[data-buyer-missing]").getAttribute("data-buyer-missing")).toBe("cut");
      expect(await info.locator("[data-buyer-missing]").textContent()).toBe("화면 목록(최근 바이어 5명)에 없는 바이어입니다");
      expect(await info.locator('[data-act="buyer-unlink"]').count()).toBe(1);
      // unlinked by hand: the VM will not link it again by itself - said next to [바이어 연결]
      await page.click('button.contact[data-customer="cus-2"]');
      expect(await info.locator("[data-buyer-unlinked]").textContent()).toBe("손으로 연결 해제함 — 자동 연결 안 함");
      expect(await info.locator('[data-act="buyer-link"]').isEnabled()).toBe(true);
      expect(await info.locator("[data-buyer-missing]").count()).toBe(0);
      // a customer linked to a listed buyer: its card, none of these lines
      await page.click('button.contact[data-customer="cus-4"]');
      expect(await info.locator(`[data-buyer-card="${AE}"]`).count()).toBe(1);
      expect(await info.locator("[data-buyer-missing], [data-buyer-unlinked]").count()).toBe(0);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("amounts the ERP has only in dollars: a contract in progress owes '—' in won - listed under 계약별 미수 (never '미수가 없습니다'), left out of the total - and a deal's ERP badge says 미수 —", async () => {
    const st = buyerState();
    for (const b of st.buyers.buyers) {
      if (b.code !== GE) continue;
      b.contracts = [{ ...b.contracts[0]!, amount_krw: null, amount_usd: 21_500, received_krw: 0, unpaid_krw: null }];
      b.totals = { ...b.totals, billed_krw: 0, received_krw: 0, unpaid_krw: 0 };
    }
    const deals = st.customers.deals.map((d) => (d.deal_id === "D-0007" && d.erp ? { ...d, erp: { ...d.erp, unpaid_krw: null } } : d));
    seed(gcs, { ...st, customers: { ...st.customers, deals } });
    const { page, problems } = await open(1440);
    const card = page.locator(`aside.info [data-buyer-card="${GE}"]`);
    try {
      await buyerMode(page);
      expect(await page.locator(`#buyerList button[data-buyer="${GE}"] .meta > *`).allTextContents()).toEqual(["WA", "진행 1", "관심 36일"]);
      await page.click(`#buyerList button[data-buyer="${GE}"]`);
      await card.locator('button[data-btab="contracts"]').click();
      expect(await cells(card.locator('table[data-table="contracts"] tbody tr'))).toEqual([
        ["G9_20261009-1P/I", "2026-10-09", "Hyundai Avante · 2022", "F60006", "—USD 21,500.00", "0원", "—", "진행", "36일 · 관심", "—"]]);
      await card.locator('button[data-btab="ledger"]').click();
      expect(await card.locator("[data-ledger]").textContent()).toBe("청구 합계0원입금 합계0원미수0원원화 금액 없는 계약 1건 빼고최근 입금일—");
      expect(await cells(card.locator('table[data-table="unpaid"] tbody tr'))).toEqual([["G9_20261009-1", "Hyundai Avante · 2022", "—USD 21,500.00", "0원", "—", "—"]]);
      expect(await card.textContent()).not.toContain("미수가 없습니다");
      expect(await card.textContent()).toContain("미수 — 는 원화 금액이 없는 계약(USD)이라 원화 미수를 모름");
      // a deal whose ERP contract has no won amount: 미수 —
      await page.click('.seg button[data-chat-mode="chat"]');
      await page.click('button.contact[data-customer="cus-2"]');
      expect(await page.textContent('aside.info .deal-card[data-deal="D-0007"] [data-erp-badge]')).toBe("ERP G9_20260930-1 · 진행 · 미수 —단계 7 입금 확인");
      await page.click('nav button[data-tab="deals"]');
      await page.click('.seg button[data-status="hold"]'); // kit 0.12.8: D-0007 is on hold, the tab opens on 진행
      expect(await page.textContent('button.deal-tile[data-deal="D-0007"] [data-erp-badge]')).toBe("ERP G9_20260930-1 · 진행 · 미수 —단계 7 입금 확인");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.9 ① ERP 거래: the chat's customer card and the 고객 로그 detail list the buyer's ERP documents - chain number (G9_… · PI_… · P/I (번호 전)), day, cars, status, ERP stage, [거래]; a deal on a P/I shows its 견적번호 and stage; an automatic move reads ERP 연동 (자동)", async () => {
    const st = buyerState();
    const at = (minAgo: number) => new Date(FIXTURE_NOW.getTime() - minAgo * 60_000).toISOString();
    type Doc = CloudCustomers["customers"][number]["erp_docs"][number];
    const doc = (over: Partial<Doc>): Doc => ({
      key: "", kind: "contract", contract_no: null, pi_no: null, status: "진행", close_kind: null, date: null, cars: 1, models: [], amount_krw: null, received_krw: 0, unpaid_krw: 0,
      stage: null, stage_name: null, facts: [], deal: null, ...over,
    });
    const docs = [
      doc({ key: "PI_261010-01", kind: "pi", pi_no: "PI_261010-01", status: "견적", date: "2026-10-10", cars: 2, models: ["Kia K8", `${XSS_NAME} Ray`], amount_krw: 44_000_000, stage: 5, stage_name: "견적 전송", facts: [{ stage: 5, what: "P/I PI_261010-01", date: "2026-10-10" }], deal: "D-0012" }),
      doc({ key: "vid:v-150", kind: "pi", status: "견적", date: "2026-10-09", models: ["Kia Morning"], amount_krw: 8_000_000, stage: 5, stage_name: "견적 전송" }),
      doc({ key: "G9_20261005-1", contract_no: "G9_20261005-1", date: "2026-10-05", models: ["Kia Sorento"], amount_krw: 25_000_000, received_krw: 10_000_000, unpaid_krw: 15_000_000, stage: 7, stage_name: "입금 확인" }),
      doc({ key: "G9_20260715-1", contract_no: "G9_20260715-1", status: "종결", close_kind: "terminated", date: "2026-07-15", models: ["Hyundai Porter II"] }),
    ];
    const customers = st.customers.customers.map((c) => (c.customer_id === "cus-1" ? { ...c, erp_docs: docs } : c));
    const deals = st.customers.deals.map((d) =>
      d.deal_id === "D-0012"
        ? { ...d, erp_candidates: [], erp_facts: [{ stage: 5 as const, what: "P/I PI_261010-01", date: "2026-10-10" }], erp: erpDoc({ kind: "pi", pi_no: "PI_261010-01", status: "견적", amount_krw: 44_000_000, date: "2026-10-10", cars: 2, models: ["Kia K8", "Kia Ray"], stage: 5, stage_name: "견적 전송" }) }
        // the ERP moved D-0015 to 7 by itself (actor crm:erp) - the hint is spent
        : d.deal_id === "D-0015" ? { ...d, stage: 7, received_amount: 5_000_000, stage_hint: null }
        : d,
    );
    const events = [
      { id: "31", deal_id: "D-0015", customer_id: "cus-4", at: at(30), actor: "crm:erp", kind: "stage" as const, from_stage: 5, to_stage: 7, amount: 5_000_000, paid_on: "2026-08-25", message_id: null, note: "ERP — 입금 5,000,000원", data: { currency: "KRW" } },
      ...st.customers.events,
    ];
    seed(gcs, { ...st, customers: { ...st.customers, erp_auto_stage: true, customers, deals, events } });
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const list = page.locator('aside.info ul[data-erp-docs="cus-1"]');
      expect(await page.locator("aside.info h3", { hasText: "ERP 거래" }).textContent()).toBe("ERP 거래4");
      const item = (key: string) => list.locator(`li[data-erp-doc="${key}"]`);
      const parts = async (key: string) => [
        await item(key).locator(".no").textContent(), await item(key).locator(".muted").textContent(), await item(key).locator(".st").textContent(),
        (await item(key).locator("[data-erp-stage]").count()) ? await item(key).locator("[data-erp-stage]").textContent() : null, await item(key).locator('[data-act="erp-doc-deal"]').count(),
      ];
      expect(await list.locator("li").evaluateAll((xs: Element[]) => xs.map((x) => x.getAttribute("data-erp-doc")))).toEqual(["PI_261010-01", "vid:v-150", "G9_20261005-1", "G9_20260715-1"]);
      expect(await parts("PI_261010-01")).toEqual(["PI_261010-01", `2026-10-10 · 2대 · Kia K8 · ${XSS_NAME} Ray`, "견적", "단계 5 견적 전송", 1]);
      expect(await parts("vid:v-150")).toEqual(["P/I (번호 전)", "2026-10-09 · 1대 · Kia Morning", "견적", "단계 5 견적 전송", 0]);
      expect(await parts("G9_20261005-1")).toEqual(["G9_20261005-1", "2026-10-05 · 1대 · Kia Sorento", "진행", "단계 7 입금 확인", 0]);
      expect(await parts("G9_20260715-1")).toEqual(["G9_20260715-1", "2026-07-15 · 1대 · Hyundai Porter II", "종결 · 파기", null, 0]);
      // the deal on the P/I: its 견적번호 and ERP stage on the card; [거래] on the document opens it
      const d12 = page.locator('aside.info .deal-card[data-deal="D-0012"]');
      expect(await d12.locator("[data-erp-badge]").textContent()).toBe("ERP PI_261010-01 · 견적 · 금액 44,000,000원단계 5 견적 전송");
      await item("PI_261010-01").locator('[data-act="erp-doc-deal"]').click();
      expect(await page.getAttribute("#dlg", "data-kind")).toBe("deal:D-0012");
      expect(await page.textContent("#dlg [data-erp-badge]")).toBe("ERP PI_261010-01 · 견적 · 금액 44,000,000원단계 5 견적 전송P/I 발행일 2026-10-10 · 2대 · Kia K8 · Kia Ray");
      // this VM moves open deals by the ERP (erp_auto_stage): the facts say so
      expect(await page.textContent("#dlg [data-erp-facts] .label")).toBe("ERP 가 보여 주는 단계 (진행 중인 거래는 자동 반영)");
      await page.click('#dlg button[aria-label="닫기"]');
      // the ERP's automatic move: ERP 연동 (자동) in the conversation, the deal's record and 고객 로그
      await page.click('button.contact[data-customer="cus-4"]');
      const line = page.locator(".thread .sys span", { hasText: "ERP 연동" });
      expect(await line.count()).toBe(1);
      expect(await line.textContent()).toContain("7 입금 확인");
      expect(await line.textContent()).toContain(" · ERP 연동 (자동) · ");
      await page.locator('aside.info .deal-card[data-deal="D-0015"] [data-act="deal-detail"]').click();
      const rec = page.locator("#dlg ul.timeline li", { hasText: "ERP — 입금 5,000,000원" });
      expect(await rec.count()).toBe(1);
      expect(await rec.locator(".muted").textContent()).toContain("ERP 연동 (자동)");
      await page.click('#dlg button[aria-label="닫기"]');
      await page.click('nav button[data-tab="logs"]');
      await page.click('#logList button.contact[data-customer="cus-4"]');
      expect(await page.locator('#timeline li[data-log="ev"] .tl-text', { hasText: "ERP 연동 (자동)" }).count()).toBe(1);
      // 고객 로그: the same documents in the detail
      await page.click('#logList button.contact[data-customer="cus-1"]');
      const logged = page.locator('.log-detail [data-log-erp="cus-1"]');
      expect(await logged.locator("li[data-erp-doc]").count()).toBe(4);
      expect(await logged.locator('li[data-erp-doc="vid:v-150"] .no').textContent()).toBe("P/I (번호 전)");
      // a customer without a buyer: no list
      await page.click('#logList button.contact[data-customer="cus-2"]');
      expect(await page.locator(".log-detail [data-log-erp]").count()).toBe(0);
      expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.9 ① ERP 거래: a buyer's 견적 lines (P/I-only documents) in 계약 내역 - 견적번호 or P/I (번호 전), P/I 발행일, 견적 with the ERP stage, counted apart; a template takes none of them (as the VM refuses)", async () => {
    const st = kit012State();
    const kz = st.buyers.buyers.find((b) => b.code === KZ)!;
    const quote = { ...kz.contracts[0]!, no: null, date: null, received_krw: 0, unpaid_krw: 0, last_paid_date: null, stock_days: null, band: null, status: "견적" as const, doc: "P/I", stage: 5 as const, stage_name: "견적 전송" };
    kz.contracts = [
      { ...quote, vid: "v-105", model: "Kia K8", year: 2023, vin_tail: "D10005", amount_krw: 35_000_000, pi_no: "PI_261010-01", pi_date: "2026-10-10" },
      { ...quote, vid: "v-104", model: "Kia Ray", year: 2022, vin_tail: "D10004", amount_krw: 9_000_000, pi_date: "2026-10-09" },
      ...kz.contracts,
    ];
    kz.totals = { ...kz.totals, quotes: 2 };
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await buyerMode(page);
      await page.click(`#buyerList button.contact[data-buyer="${KZ}"]`);
      const card = page.locator(`aside.info [data-buyer-card="${KZ}"]`);
      expect(await card.locator(".muted", { hasText: "계약 3 ·" }).first().textContent()).toBe("계약 3 · 진행 1 · 완납 1 · 종결 1 · 견적 2");
      await card.locator('button[data-btab="contracts"]').click();
      const rows = await cells(card.locator('table[data-table="contracts"] tbody tr'));
      expect(rows.slice(0, 2)).toEqual([
        ["PI_261010-01P/I", "P/I 2026-10-10", "Kia K8 · 2023", "D10005", "35,000,000원", "0원", "0원", "견적단계 5 견적 전송", "—", "—"],
        ["P/I (번호 전)P/I", "P/I 2026-10-09", "Kia Ray · 2022", "D10004", "9,000,000원", "0원", "0원", "견적단계 5 견적 전송", "—", "—"],
      ]);
      // nothing owed on a P/I: not under 계약별 미수
      await card.locator('button[data-btab="ledger"]').click();
      expect(await card.locator('table[data-table="unpaid"] tbody tr[data-contract="v-104"]').count()).toBe(0);
      // the template picker: a 견적 line stays off, as messages/templates.ts checkContractRows refuses it
      await page.locator('.composer[data-composer="buyer"] button[data-act="template"]').click();
      const dlg = tplDialog(page);
      await dlg.locator('[data-tpl="T03"] input').click();
      const row = (vid: string) => dlg.locator(`[data-tpl-erp] label[data-vid="${vid}"]`);
      expect(await row("v-105").locator("input").isDisabled()).toBe(true);
      expect(await row("v-105").getAttribute("title")).toBe("견적(P/I)만 — 계약이 된 뒤 쓸 수 있음");
      expect(await row("v-105").textContent()).toBe("PI_261010-01 · P/I · Kia K8 · 2023 · VIN …D10005 · 견적견적(P/I)만 — 계약이 된 뒤 쓸 수 있음");
      expect(await row("v-104").locator("strong").textContent()).toBe("P/I (번호 전)");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("요약: the company Telegram account - a service that stopped writing its status (connected null) or failed says why; '로그인 전' only with no account and no error", async () => {
    const st = buyerState();
    const account = st.buyers.telegram.account;
    seed(gcs, { ...st, buyers: { ...st.buyers, telegram: { ...st.buyers.telegram, connected: null, error: TG_STALE_ERROR } } });
    const { page, problems } = await open(1440);
    const line = () => page.locator('[data-card="buyers"] dl > *').allTextContents().then((xs: string[]) => xs[xs.indexOf("Telegram 계정 (MTProto)") + 1]);
    try {
      await page.click('nav button[data-tab="summary"]');
      expect(await line()).toBe(`G9 Office @g9_office_test …0001 — ${TG_STALE_ERROR}`);
      for (const [telegram, text] of [
        [{ connected: false, account, error: "세션이 끝났습니다 — sudo g9crm cred set tg-user" }, "G9 Office @g9_office_test …0001 · 연결 안 됨 — 세션이 끝났습니다 — sudo g9crm cred set tg-user"],
        [{ connected: true, account, error: "Telegram 이 계정의 발송을 제한했습니다 (24시간)" }, "G9 Office @g9_office_test …0001 · 연결됨 — Telegram 이 계정의 발송을 제한했습니다 (24시간)"],
        [{ connected: null, account: null, error: TG_STALE_ERROR }, TG_STALE_ERROR],
        [{ connected: null, account: null, error: null }, "로그인 전 — VM 에서 sudo g9crm cred set tg-user"],
      ] as const) {
        gcs.put("state/buyers.json", { ...st.buyers, telegram: { ...st.buyers.telegram, ...telegram } });
        await refreshed(page);
        expect(await line(), text).toBe(text);
      }
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  /* ── kit 0.12.0: 정형 문구 · [최초 연락] · the approval card's template, page link and account check · 사진 페이지 ── */
  const FIRST_TITLE = "받은 메시지도 보낸 메시지도 없는 상대 — 처음 연락합니다 (횟수 제한 없음)";
  const ACCOUNT_WARN = "입금 계좌번호가 든 글입니다 — 승인하기 전에 계좌번호가 G9 계좌(ERP 판매자 설정)와 같은지 확인하세요";
  // the document as the VM writes it in English (messages/templates.ts formatDocKind)
  const T03_EN = "Dear EXAMPLE TRADING, contract G9_20260820-1 (proforma invoice (P/I), 2026-08-20) for Toyota Camry 2020 (VIN …D40004) is in progress. G9 AUTO TRADERS";
  const tplDialog = (page: any) => page.locator('dialog#dlg[data-kind="template"]');
  const reqKeys = (r: Record<string, unknown>) => Object.keys(r).filter((k) => !["actor", "at", "gs_version", "id", "schema_version"].includes(k)).sort();

  it("정형 문구 (kit 0.12.0): [정형 문구] on a Telegram customer - the active types with their purpose, the language, the buyer's ERP rows (ten at most), the preview with missing values in red, B/L · vessel · ETA, T04's account left to the VM - and TEMPLATE_DRAFT with references only, the text only when edited", async () => {
    seed(gcs, kit012State());
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      // WhatsApp: no [정형 문구] (the VM sends nothing there)
      await page.click('button.contact[data-customer="cus-1"]');
      expect(await page.locator('.composer button[data-act="template"]').count()).toBe(0);
      await page.click('button.contact[data-customer="cus-4"]');
      const composer = page.locator("section.thread .composer");
      expect(await composer.locator('button[data-act="template"]').isDisabled()).toBe(false);
      await composer.locator('button[data-act="template"]').click();
      const dlg = tplDialog(page);
      await dlg.waitFor();
      // the active types: name · type@version · the purpose badge; nothing picked yet, so nothing to send
      expect(await dlg.locator("[data-tpl-list] label").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-tpl")))).toEqual(["T01", "T03", "T04", "T08", "T11"]);
      expect(await dlg.locator('[data-tpl="T04"]').textContent()).toBe("송금 안내 T04@2서비스");
      expect(await dlg.locator("[data-tpl] [data-purpose]").allTextContents()).toEqual(["답장", "서비스", "서비스", "서비스", "차량 제안"]);
      expect(await dlg.locator('[data-tpl-to]').textContent()).toBe(`받는 고객 ${TG_NAME} TG …1234`);
      expect(await dlg.locator('button[data-act="tpl-send"]').isDisabled()).toBe(true);

      // T03: English (the customer's language is ru), the buyer's eleven contracts, every ERP value missing - in red, refused
      await dlg.locator('[data-tpl="T03"] input').click();
      expect(await dlg.locator('[data-tpl-lang="en"]').getAttribute("aria-pressed")).toBe("true");
      expect(await dlg.locator("[data-tpl-erp] label").count()).toBe(11);
      expect(await dlg.locator(".field .lbl", { hasText: "ERP 계약" }).textContent()).toBe("ERP 계약 (10개까지) — ERP 마감 2026-10-10 기준");
      expect(await dlg.locator("[data-tpl-preview] .miss").allTextContents()).toEqual(["‹계약서 번호 없음›", "‹문서 없음›", "‹계약일 없음›", "‹차종 없음›", "‹연식 없음›", "‹VIN 끝 6 없음›"]);
      expect(await dlg.locator("[data-vm-note]").textContent()).toBe(TPL_VM_NOTE);
      await dlg.locator('button[data-act="tpl-send"]').click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe("빈 값이 있습니다: 계약서 번호 · 문서 · 계약일 · 차종 · 연식 · VIN 끝 6 — ERP 계약 · 직접 입력 · 사진 페이지를 채우세요");
      expect(gcs.names("requests/")).toEqual([]);
      // one row: the preview and the text to send are filled in
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe(T03_EN);
      expect(await dlg.locator("[data-tpl-preview] .miss").count()).toBe(0);
      expect(await page.locator("#tplText").inputValue()).toBe(T03_EN);
      expect(await dlg.locator("[data-edited]").isHidden()).toBe(true);
      // ten rows at most: the eleventh is off until one is taken out
      for (let i = 0; i < 9; i++) await dlg.locator(`[data-tpl-erp] label[data-vid="v-21${i}"] input`).click();
      expect(await dlg.locator('[data-tpl-erp] label[data-vid="v-219"] input').isDisabled()).toBe(true);
      expect(await dlg.locator('[data-tpl-erp] label[data-vid="v-219"]').getAttribute("class")).toBe("off");
      for (let i = 0; i < 9; i++) await dlg.locator(`[data-tpl-erp] label[data-vid="v-21${i}"] input`).click();
      expect(await dlg.locator('[data-tpl-erp] label[data-vid="v-219"] input').isDisabled()).toBe(false);
      // Korean, then back
      await dlg.locator('[data-tpl-lang="ko"]').click();
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe("EXAMPLE TRADING 님, Toyota Camry 2020 (VIN …D40004) 계약 G9_20260820-1 (P/I, 2026-08-20) 을 진행합니다. G9 AUTO TRADERS");
      await dlg.locator('[data-tpl-lang="en"]').click();
      // not edited: the references only - the VM makes the text again from its own ERP rows
      await dlg.locator('button[data-act="tpl-send"]').click();
      await composer.locator(".status.wait", { hasText: "VM 처리 대기" }).waitFor();
      expect(await page.locator("dialog#dlg").evaluate((d: HTMLDialogElement) => d.open)).toBe(false);
      let req = lastReq();
      expect(reqKeys(req)).toEqual(["customer_id", "erp_vids", "kind", "lang", "type_id", "version"]);
      expect(req).toMatchObject({ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T03", version: 1, lang: "en", erp_vids: ["v-201"], actor: OWNER });
      answer(req);
      await composer.locator(".status.ok", { hasText: "승인 요청을 올렸습니다 — 발송 승인에서 승인" }).waitFor({ timeout: 5000 });

      // edited: marked, a '{{' or an invisible character refused here, the edited text sent as body
      await composer.locator('button[data-act="template"]').click();
      await dlg.locator('[data-tpl="T03"] input').click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      await page.fill("#tplText", `${T03_EN} {{eta}}`);
      expect(await dlg.locator("[data-edited]").isVisible()).toBe(true);
      await dlg.locator('button[data-act="tpl-send"]').click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe("채우지 않은 칸({{ … }})이 남아 있습니다");
      await page.fill("#tplText", `${T03_EN} Account 000\u200b-000-000000`);
      await dlg.locator('button[data-act="tpl-send"]').click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe("보이지 않는 글자(폭 0 · 방향 제어 · 소프트 하이픈 · 한글 채움 문자 등)가 있습니다 — 지우고 다시 쓰세요");
      // kit 0.12.0 (SECURITY-1): the VM's blank characters too - a Hangul filler, the Braille blank, a combining grapheme joiner
      for (const ch of ["ㅤ", "⠀", "͏"]) {
        await page.fill("#tplText", `${T03_EN} Account 000${ch}000000000`);
        await dlg.locator('button[data-act="tpl-send"]').click();
        expect(await dlg.locator("#dlgErr").textContent()).toBe("보이지 않는 글자(폭 0 · 방향 제어 · 소프트 하이픈 · 한글 채움 문자 등)가 있습니다 — 지우고 다시 쓰세요");
      }
      await page.fill("#tplText", `  ${T03_EN}\nThank you.  `);
      await dlg.locator('button[data-act="tpl-send"]').click();
      await composer.locator(".status.wait").waitFor();
      req = lastReq();
      expect(reqKeys(req)).toEqual(["body", "customer_id", "erp_vids", "kind", "lang", "type_id", "version"]);
      expect(req.body).toBe(`${T03_EN}\nThank you.`);
      answer(req);
      await composer.locator(".status.ok").waitFor({ timeout: 5000 });

      // T08: B/L · vessel · ETA typed and checked here (the VM checks them again), the model from the ERP row
      await composer.locator('button[data-act="template"]').click();
      await dlg.locator('[data-tpl="T08"] input').click();
      await page.fill("#tplM-bl_no", "abcd12");
      expect(await dlg.locator('[data-help="bl_no"]').getAttribute("class")).toBe("help bad");
      expect(await dlg.locator('[data-help="bl_no"]').textContent()).toBe("B/L 번호는 영문 대문자 4자 + 숫자 6 ~ 12자입니다");
      await dlg.locator('button[data-act="tpl-send"]').click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe("B/L 번호는 영문 대문자 4자 + 숫자 6 ~ 12자입니다");
      await page.fill("#tplM-bl_no", "ABCD123456");
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("tplM-bl_no");   // typing goes on in the same box
      await page.fill("#tplM-vessel", "TEST 123 CARRIER");
      expect(await dlg.locator('[data-help="vessel"]').textContent()).toBe("선명은 60자까지, 숫자 3자리 연속 없이 적으세요");
      await page.fill("#tplM-vessel", "TEST CARRIER");
      await page.fill("#tplM-eta", "2026-11-02");
      expect(await dlg.locator("[data-tpl-preview] .miss").allTextContents()).toEqual(["‹차종 없음›"]);
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe("Dear EXAMPLE TRADING, your Toyota Camry is on board: B/L ABCD123456, vessel TEST CARRIER, ETA 2026-11-02.");
      await dlg.locator('button[data-act="tpl-send"]').click();
      await composer.locator(".status.wait").waitFor();
      req = lastReq();
      expect(reqKeys(req)).toEqual(["customer_id", "erp_vids", "kind", "lang", "manual", "type_id", "version"]);
      expect(req.manual).toEqual({ bl_no: "ABCD123456", vessel: "TEST CARRIER", eta: "2026-11-02" });
      answer(req);
      await composer.locator(".status.ok").waitFor({ timeout: 5000 });

      // T04: the G9 account is never on the screen - the VM puts it in, so this type is not edited here
      await composer.locator('button[data-act="template"]').click();
      await dlg.locator('[data-tpl="T04"] input').click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe("Dear EXAMPLE TRADING, please transfer KRW 21,000,000 for contract G9_20260820-1 to: ‹G9 계좌 TEST BANK …0000 — VM 이 넣음›");
      expect(await dlg.locator('[data-tpl-preview] .vm[data-slot="g9_bank"]').count()).toBe(1);
      expect(await page.locator("#tplText").count()).toBe(0);
      expect(await dlg.locator("[data-tpl-fixed]").isVisible()).toBe(true);
      expect(await dlg.locator("[data-tpl-bank]").textContent()).toContain("G9 계좌는 VM 이 ERP 판매자 설정(settings.seller)에서 넣습니다");
      await dlg.locator('button[data-act="tpl-send"]').click();
      await composer.locator(".status.wait").waitFor();
      req = lastReq();
      expect(reqKeys(req)).toEqual(["customer_id", "erp_vids", "kind", "lang", "type_id", "version"]);
      expect(req).toMatchObject({ type_id: "T04", version: 2, erp_vids: ["v-201"] });
      answer(req);
      await composer.locator(".status.ok").waitFor({ timeout: 5000 });
      // the ERP has no seller account (templates.json seller: null): T04's account slot is missing - in red, nothing sent
      const st = kit012State();
      gcs.put("state/templates.json", { ...st.templates!, seller: null });
      await refreshed(page);
      await composer.locator('button[data-act="template"]').click();
      await dlg.locator('[data-tpl="T04"] input').click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      expect(await dlg.locator("[data-tpl-preview] .miss").allTextContents()).toEqual(["‹G9 계좌 없음›"]);
      const sent = gcs.names("requests/").length;
      await dlg.locator('button[data-act="tpl-send"]').click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe("ERP 판매자 계좌가 없습니다 — ERP 원장의 판매자 설정(settings.seller) 은행 · 계좌를 확인하고 다시 불러오세요");
      expect(gcs.names("requests/")).toHaveLength(sent);
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("[최초 연락] (Q111): marked - never refused - in the chat header, the composer, the template dialog and the approval card of a customer nobody has heard from or written to, and in the buyer composer of a contact with no customer yet ([정형 문구] goes with the buyer code); the dialog starts in the customer's language when it is ko", async () => {
    seed(gcs, kit012State());
    const { page, problems } = await open(1440);
    try {
      const t11 = page.locator('article[data-dispatch="draft-tpl-11"]');
      expect(await t11.locator("[data-first-contact]").textContent()).toBe("최초 연락");
      expect(await t11.locator("[data-first-contact]").getAttribute("title")).toBe(FIRST_TITLE);
      expect(await page.locator('article[data-dispatch="draft-tpl-04"] [data-first-contact]').count()).toBe(0);
      expect(await t11.locator('button[data-act="approve"]').isDisabled()).toBe(false);

      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-5"]');
      const thread = page.locator("section.thread");
      expect(await thread.locator(".thread-head [data-first-contact]").textContent()).toBe("최초 연락");
      expect(await thread.locator(".composer-marks [data-first-contact]").count()).toBe(1);
      expect(await thread.locator(".winline").textContent()).toBe(TG_COMPOSER_ON);
      expect(await page.locator("#draftText").isDisabled()).toBe(false);
      await thread.locator('button[data-act="template"]').click();
      const dlg = tplDialog(page);
      expect(await dlg.locator("[data-tpl-to]").textContent()).toBe("받는 고객 Nodir TG …5555 최초 연락");
      // kit 0.12.0 (TEMPLATES-9): T01 · T02 answer the customer's message - off for a first contact, with why (the VM refuses them too)
      const answerWhy = "처음 연락하는 고객 — 고객이 보낸 메시지에 답하는 문구라 쓸 수 없습니다 (T10 감사 · 서비스 유형 · 직접 작성)";
      expect(await dlg.locator('[data-tpl="T01"] input').isDisabled()).toBe(true);
      expect(await dlg.locator('[data-tpl="T01"]').getAttribute("title")).toBe(answerWhy);
      expect(await dlg.locator('[data-tpl="T01"] .w').textContent()).toBe(answerWhy);
      expect(await dlg.locator('[data-tpl="T03"] input').isDisabled()).toBe(false);
      // T11 for a customer with no page: said, and nothing to send; no ERP buyer and the customer never wrote: no name of
      // their own yet (the VM never takes a saved contact name) - in red
      await dlg.locator('[data-tpl="T11"] input').click();
      expect(await dlg.locator('[data-tpl-lang="ko"]').getAttribute("aria-pressed")).toBe("true");
      expect(await dlg.locator('[data-tpl-page="none"]').count()).toBe(1);
      expect(await dlg.locator("[data-tpl-preview] .miss").allTextContents()).toEqual(["‹바이어 이름 없음›", "‹사진 페이지 주소 없음›"]);
      await dlg.locator(".dlg-foot button", { hasText: "취소" }).click();
      await page.click('button.contact[data-customer="cus-4"]');
      expect(await thread.locator("[data-first-contact]").count()).toBe(0);

      // 바이어: KZ.TEST BUYER's Telegram contact has no CRM customer yet (the first draft makes one) - a first contact
      await buyerMode(page);
      await page.click(`#buyerList button.contact[data-buyer="${KZ}"]`);
      const composer = page.locator('.composer[data-composer="buyer"]');
      expect(await composer.locator(".winline").textContent()).toBe("Telegram — 승인 뒤 회사 Telegram 계정으로 보냅니다 · Telegram 고객은 처음 보낼 때 만듭니다");
      expect(await composer.locator(".composer-marks [data-first-contact]").count()).toBe(1);
      await composer.locator('button[data-act="template"]').click();
      expect(await dlg.locator("[data-tpl-to]").textContent()).toBe(`받는 고객 ${KZ} — Telegram 고객 (처음 보낼 때 만듦) 최초 연락`);
      expect(await dlg.locator('[data-tpl="T01"] input').isDisabled()).toBe(true);
      await dlg.locator('[data-tpl="T03"] input').click();
      expect(await dlg.locator('[data-tpl-lang="en"]').getAttribute("aria-pressed")).toBe("true");
      await dlg.locator('[data-tpl-erp] label[data-vid="v-103"] input').click();
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe(
        "Dear TEST BUYER, contract G9_20261005-1 (sales contract (revision 01), 2026-10-05) for Kia Sorento 2021 (VIN …A10001) is in progress. G9 AUTO TRADERS",
      );
      await dlg.locator('button[data-act="tpl-send"]').click();
      await composer.locator(".status.wait").waitFor();
      const req = lastReq();
      expect(reqKeys(req)).toEqual(["buyer_code", "erp_vids", "kind", "lang", "type_id", "version"]);
      expect(req).toMatchObject({ kind: "TEMPLATE_DRAFT", buyer_code: KZ, type_id: "T03", version: 1, lang: "en", erp_vids: ["v-103"] });
      // AE.EXAMPLE TRADING: its Telegram customer cus-4 has written - no mark
      await page.click(`#buyerList button.contact[data-buyer="${AE}"]`);
      expect(await composer.locator("[data-first-contact]").count()).toBe(0);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("the approval card (kit 0.12.0): type@version · purpose · language · 고친 문구 · 'ERP 마감 … 기준' · the page link chip; a text with the G9 account is approved only with '입금 계좌 = G9 계좌 확인' (confirm_account); a direct draft stays 직접 작성", async () => {
    seed(gcs, kit012State());
    const { page, problems } = await open(1440);
    try {
      const t04 = page.locator('article[data-dispatch="draft-tpl-04"]');
      expect(await t04.locator("[data-kind-tag]").textContent()).toBe("송금 안내 · EN");
      expect(await t04.locator("[data-template-ref]").textContent()).toBe("정형 문구 T04@2 · 서비스 · 영어");
      expect(await t04.locator("[data-erp-close]").textContent()).toBe("ERP 마감 2026-10-10 기준");
      expect(await t04.locator("[data-edited]").count()).toBe(0);
      expect(await t04.locator("[data-body]").textContent()).toBe(T04_BODY);
      expect(await t04.locator("[data-account] > div").first().textContent()).toBe(ACCOUNT_WARN);
      expect(await t04.locator("[data-account] label").textContent()).toBe("입금 계좌 = G9 계좌 확인");
      expect(await t04.locator("[data-page-link]").count()).toBe(0);
      // not ticked: refused here with the VM's words, nothing written
      await t04.locator('button[data-act="approve"]').click();
      await t04.locator(".status.fail", { hasText: "실패: 계좌 확인 체크가 필요합니다 — 입금 계좌 = G9 계좌 확인" }).waitFor();
      expect(gcs.names("requests/")).toEqual([]);
      await t04.locator("[data-confirm-account]").check();
      await t04.locator('button[data-act="approve"]').click();
      await t04.locator(".status.wait").waitFor();
      expect(lastReq()).toMatchObject({ kind: "DISPATCH_APPROVE", dispatch_id: "draft-tpl-04", confirm_account: true });
      expect(await t04.locator("[data-confirm-account]").isDisabled()).toBe(true);

      const t11 = page.locator('article[data-dispatch="draft-tpl-11"]');
      expect(await t11.locator("[data-kind-tag]").textContent()).toBe("차량 사진 페이지 안내 · EN");
      expect(await t11.locator("[data-template-ref]").textContent()).toBe("정형 문구 T11@1 · 차량 제안 · 영어");
      expect(await t11.locator("[data-edited]").textContent()).toBe("고친 문구");
      expect(await t11.locator("[data-erp-close]").count()).toBe(0);
      expect(await t11.locator("[data-account]").count()).toBe(0);
      const link = t11.locator("a[data-page-link]");
      expect([await link.getAttribute("href"), await link.getAttribute("target"), await link.getAttribute("rel"), await link.textContent()]).toEqual([PAGE_URL, "_blank", "noopener noreferrer", "사진 페이지"]);
      expect(await t11.locator("[data-web-page] .url-text").textContent()).toBe(PAGE_URL);
      await t11.locator('button[data-act="approve"]').click();
      await t11.locator(".status.wait").waitFor();
      const req = lastReq();
      expect(req).toMatchObject({ kind: "DISPATCH_APPROVE", dispatch_id: "draft-tpl-11" });
      expect(req).not.toHaveProperty("confirm_account");

      // a draft typed by staff, and a vehicle proposal: as before
      const typed = page.locator('article[data-dispatch="dsp-0003"]');
      expect(await typed.locator("[data-kind-tag]").textContent()).toBe("직접 작성");
      expect(await typed.locator("[data-template]").count()).toBe(0);
      expect(await page.locator('article[data-dispatch="dsp-0001"] [data-kind-tag]').textContent()).toBe("차량 제시 4대");
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("[사진 페이지 요청] (kit 0.12.0 · 0.12.3): a vehicle proposal's lots with a VIS - KOLON lots too (owner 2026-10-19), a lot without VIS off - go as STUDIO_REQUEST {customer_id, dispatch_id, vis}; a proposal of KOLON lots only can go; drafts have none; a VM before 0.12.3 (no photo_info.json) asks no photo info", async () => {
    seed(gcs, kit012State());
    const { page, problems } = await open(390);
    try {
      expect(await page.locator('article[data-dispatch="draft-tpl-04"] [data-act="studio"]').count()).toBe(0);
      const kolonOnly = page.locator('article[data-dispatch="dsp-0002"] button[data-act="studio"]');
      expect(await kolonOnly.isDisabled()).toBe(false);
      expect(await kolonOnly.getAttribute("title")).toBeNull();
      const card = page.locator('article[data-dispatch="dsp-0001"]');
      await card.locator('button[data-act="studio"]').click();
      const dlg = page.locator('dialog#dlg[data-kind="studio"]');
      const lots = dlg.locator("[data-studio-lots] label");
      expect(await lots.count()).toBe(4);
      expect(await dlg.locator('label[data-lot="KB000003"]').getAttribute("title")).toBeNull();
      expect(await dlg.locator('label[data-lot="KB000003"] input').isDisabled()).toBe(false);
      expect(await dlg.locator('label[data-lot="KB000003"] input').isChecked()).toBe(true);
      expect(await lots.nth(1).getAttribute("title")).toBe("VIS 없음 — 사진 페이지에 넣을 수 없음");
      expect(await lots.nth(1).locator("input").isDisabled()).toBe(true);
      expect(await dlg.locator('label[data-lot="LA123456"] input').isChecked()).toBe(true);
      expect(await dlg.locator('label[data-lot="GL000004"] input').isChecked()).toBe(true);
      // no photo_info.json (a VM before kit 0.12.3): ① says so and nothing is asked; ② goes as before
      expect(await dlg.locator("[data-photo-wait]").textContent()).toBe("VM 키트 0.12.3 이상에서 사진 정보를 확인할 수 있습니다");
      expect(await dlg.locator("[data-photo-line]:not([hidden])").count()).toBe(0);
      expect(gcs.names("requests/")).toEqual([]);
      expect(await noHorizontalScroll(page)).toBe(true);
      // none picked: refused here
      await dlg.locator('label[data-lot="LA123456"] input').uncheck();
      await dlg.locator('label[data-lot="KB000003"] input').uncheck();
      await dlg.locator('label[data-lot="GL000004"] input').uncheck();
      await dlg.locator('button[data-act="studio-save"]').click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe("차량을 하나 이상 고르세요");
      await dlg.locator('label[data-lot="LA123456"] input').check();
      await dlg.locator('button[data-act="studio-save"]').click();
      await card.locator(".status.wait", { hasText: "사진 페이지 요청" }).waitFor();
      const req = lastReq();
      expect(reqKeys(req)).toEqual(["customer_id", "dispatch_id", "kind", "vis"]);
      expect(req).toMatchObject({ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["LA123456"] });
      expect(await card.locator('button[data-act="studio"]').isDisabled()).toBe(true);
      // the approval itself is not held up
      expect(await card.locator('button[data-act="approve"]').isDisabled()).toBe(false);
      answer(req);
      await card.locator(".status.ok", { hasText: "사진 페이지를 요청했습니다" }).waitFor({ timeout: 5000 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("사진 페이지 (kit 0.12.0): the customer's STUDIO pages newest first with status and counts, the released page's address (new tab) and [링크 보내기] - T11 with that page, TEMPLATE_DRAFT {web_draft_id}; off for a page older than 14 days, without an https address, or for a WhatsApp customer", async () => {
    seed(gcs, kit012State());
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const info = page.locator("aside.info");
      expect(await info.locator("h3", { hasText: "사진 페이지" }).textContent()).toBe("사진 페이지5");
      expect(await info.locator("li[data-page]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-page")))).toEqual([PAGE_READY, PAGE_FAILED, PAGE_BAD_URL, PAGE_LIVE, PAGE_OLD]);
      const row = (id: string) => info.locator(`li[data-page="${id}"]`);
      expect(await row(PAGE_READY).locator("[data-page-status]").textContent()).toBe("시안 준비 — 승인 대기");
      expect(await row(PAGE_READY).locator('[data-act="page-send"], a').count()).toBe(0);
      expect(await row(PAGE_FAILED).locator("[data-page-status]").textContent()).toBe("시안 실패");
      expect(await row(PAGE_LIVE).locator("[data-page-status]").textContent()).toBe("배포됨");
      expect(await row(PAGE_LIVE).locator(".muted").textContent()).toBe("10-10 12:00 · 차량 3 · 사진 24 · 뺀 사진 2");
      const open1 = row(PAGE_LIVE).locator("a[data-page-link]");
      expect([await open1.getAttribute("href"), await open1.getAttribute("target"), await open1.getAttribute("rel")]).toEqual([PAGE_URL, "_blank", "noopener noreferrer"]);
      expect(await row(PAGE_OLD).locator("[data-page-sent]").textContent()).toBe("보냄");
      expect(await row(PAGE_OLD).locator('[data-act="page-send"]').isDisabled()).toBe(true);
      expect(await row(PAGE_OLD).locator('[data-act="page-send"]').getAttribute("title")).toBe("배포된 지 14일이 지났습니다 — 차량 제시에서 다시 요청하세요");
      // an address that is not https never becomes a link
      expect(await row(PAGE_BAD_URL).locator("a").count()).toBe(0);
      expect(await row(PAGE_BAD_URL).locator('[data-act="page-send"]').getAttribute("title")).toBe("https 주소가 없습니다");
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      // the VM's sendable: false within 14 days - the site was released again since, so the address shows another page
      const st = kit012State();
      gcs.put("state/web_pages.json", { ...st.web_pages!, pages: st.web_pages!.pages.map((p) => (p.request_id === PAGE_LIVE ? { ...p, sendable: false, unsendable: "newer" } : p)) });
      await refreshed(page);
      expect(await row(PAGE_LIVE).locator('[data-act="page-send"]').isDisabled()).toBe(true);
      expect(await row(PAGE_LIVE).locator('[data-act="page-send"]').getAttribute("title")).toBe("이 사이트에 더 새 배포가 있어 이 주소의 내용이 바뀌었습니다 — 새 사진 페이지로 다시 만드세요");
      // kit 0.12.0 review: a page without a single photo (a VIS request gets G9's own photos only) says so
      gcs.put("state/web_pages.json", { ...st.web_pages!, pages: st.web_pages!.pages.map((p) => (p.request_id === PAGE_LIVE ? { ...p, photos: 0, sendable: false, unsendable: "no_photos" } : p)) });
      await refreshed(page);
      expect(await row(PAGE_LIVE).locator('[data-act="page-send"]').isDisabled()).toBe(true);
      expect(await row(PAGE_LIVE).locator('[data-act="page-send"]').getAttribute("title")).toBe("사진이 한 장도 없는 페이지라 보낼 수 없습니다 — [사진 페이지 요청]의 사진 정보에서 사진이 있는 차를 고르세요");
      gcs.put("state/web_pages.json", st.web_pages!);
      await refreshed(page);

      await row(PAGE_LIVE).locator('[data-act="page-send"]').click();
      const dlg = tplDialog(page);
      expect(await dlg.locator('[data-tpl="T11"] input').isChecked()).toBe(true);
      expect(await page.locator("#tplPage option").evaluateAll((els: HTMLOptionElement[]) => els.map((o) => o.value))).toEqual([PAGE_LIVE]);
      expect(await page.locator("#tplPage").inputValue()).toBe(PAGE_LIVE);
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe(`Dear EXAMPLE TRADING, the photos of the vehicles are on this page: ${PAGE_URL}`);
      await dlg.locator('button[data-act="tpl-send"]').click();
      await page.locator("section.thread .composer .status.wait").waitFor();
      const req = lastReq();
      expect(reqKeys(req)).toEqual(["customer_id", "kind", "lang", "type_id", "version", "web_draft_id"]);
      expect(req).toMatchObject({ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T11", version: 1, lang: "en", web_draft_id: PAGE_LIVE });

      // a WhatsApp customer's page: shown, never sent from here
      await page.click('button.contact[data-customer="cus-1"]');
      expect(await row(PAGE_WA).locator("[data-page-status]").textContent()).toBe("배포됨");
      expect(await row(PAGE_WA).locator('[data-act="page-send"]').isDisabled()).toBe(true);
      expect(await row(PAGE_WA).locator('[data-act="page-send"]').getAttribute("title")).toBe("Telegram 고객에게만 보냅니다");
      // a customer with none
      await page.click('button.contact[data-customer="cus-2"]');
      expect(await info.locator('[data-pages="none"]').textContent()).toBe("사진 페이지가 없습니다 — 발송 승인의 차량 제시에서 [사진 페이지 요청]");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.2: a vehicle proposal's approval card lists the STUDIO pages requested from it, newest first - the admin page's words, the chain's steps with their times, '마지막 소식 n분 전' and past STUDIO's limit '소식 없음 n분' (a timer counts on without a redraw), a released one's address; the customer card's 사진 페이지 shows the same with a failure's stage and code and what to do next", async () => {
    const st = kit012State();
    const at = (minAgo: number) => new Date(FIXTURE_NOW.getTime() - minAgo * 60_000).toISOString();
    const base = st.web_pages!.pages.find((p) => p.request_id === PAGE_READY)!;
    const forCard = { customers: ["cus-1"], dispatches: ["dsp-0001"], vehicles: null, photos: null, dropped: null };
    st.web_pages!.pages = [
      ...st.web_pages!.pages.map((p) => (p.request_id === PAGE_WA ? { ...p, dispatches: ["dsp-0001"] } : p.request_id === PAGE_FAILED ? { ...p, failure: { stage: "data", code: `<img src=x onerror="window.__xss=9">` } } : p)),
      // STUDIO building, past its 35 minutes; a request STUDIO has not started yet, within its 15 minutes
      { ...base, ...forCard, request_id: PAGE_BUILD, status: "data_received", created_at: at(50), updated_at: at(45), quiet_after: at(10),
        steps: [{ type: "draft.request", at: at(50) }, { type: "draft.started", at: at(49) }, { type: "data.received", at: at(45) }] },
      { ...base, ...forCard, request_id: PAGE_QUEUED, status: "requested", created_at: at(5), updated_at: at(5), quiet_after: at(-10), steps: [{ type: "draft.request", at: at(5) }] },
    ];
    seed(gcs, st);
    const { page, problems } = await open(1440, (p) => p.clock.install({ time: FIXTURE_NOW }));
    try {
      const card = page.locator('article.card[data-dispatch="dsp-0001"] [data-card-pages]');
      expect(await card.locator(".label").textContent()).toBe("사진 페이지 — 이 차량 제시에서 요청");
      expect(await card.locator("li[data-page]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-page")))).toEqual([PAGE_QUEUED, PAGE_BUILD, PAGE_WA]);
      const row = (id: string) => card.locator(`li[data-page="${id}"]`);
      expect(await row(PAGE_QUEUED).locator("[data-page-status]").textContent()).toBe("요청함 — STUDIO 시작 전");
      expect(await row(PAGE_BUILD).locator("[data-page-status]").textContent()).toBe("자료 받음 — 시안 만드는 중");
      expect(await row(PAGE_BUILD).locator("[data-page-steps] li").allTextContents()).toEqual(["10-11 11:10CRM 요청", "10-11 11:11STUDIO 시안 생성 시작", "10-11 11:15STUDIO 자료 수령 확인"]);
      const quiet = (id: string) => row(id).locator("[data-page-quiet]");
      expect(await quiet(PAGE_BUILD).textContent()).toBe("소식 없음 45분 — STUDIO 한계 35분 넘음 · STUDIO VM · 수집기 · MQ 를 확인하세요 (VM 관리 화면 웹 시안에 자세히)");
      expect(await quiet(PAGE_BUILD).getAttribute("class")).toBe("page-quiet over");
      expect(await quiet(PAGE_QUEUED).textContent()).toBe("마지막 소식 5분 전 · STUDIO 한계 15분");
      expect(await quiet(PAGE_QUEUED).getAttribute("class")).toBe("page-quiet");
      // a released page: its address, and where its link goes out from; no silence to count
      expect(await row(PAGE_WA).locator("a[data-page-link]").getAttribute("href")).toBe(PAGE_URL);
      expect(await row(PAGE_WA).locator("[data-page-next]").textContent()).toBe("고객 정보의 사진 페이지에서 [링크 보내기]");
      expect(await quiet(PAGE_WA).count()).toBe(0);
      // the other proposal (and the drafts) requested none
      expect(await page.locator('article.card[data-dispatch="dsp-0002"] [data-card-pages]').count()).toBe(0);
      expect(await page.locator("[data-card-pages]").count()).toBe(1);
      // eleven minutes on, no new files: the timer counts on - the request STUDIO has not started is now past its 15 minutes
      await page.clock.setFixedTime(new Date(FIXTURE_NOW.getTime() + 11 * 60_000));
      await page.clock.runFor(31_000);
      expect(await quiet(PAGE_QUEUED).textContent()).toBe("소식 없음 16분 — STUDIO 한계 15분 넘음 · STUDIO VM · 수집기 · MQ 를 확인하세요 (VM 관리 화면 웹 시안에 자세히)");
      expect(await quiet(PAGE_QUEUED).getAttribute("class")).toBe("page-quiet over");
      expect(await quiet(PAGE_BUILD).textContent()).toContain("소식 없음 56분 — ");
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.setViewportSize({ width: 1440, height: 844 });

      // the customer cards: the same progress, a failure's stage and code (as text), what to do next
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const info = page.locator("aside.info");
      const mine = (id: string) => info.locator(`li[data-page="${id}"]`);
      expect(await mine(PAGE_BUILD).locator("[data-page-steps] li").count()).toBe(3);
      expect(await mine(PAGE_BUILD).locator("[data-page-quiet]").textContent()).toContain("소식 없음 56분 — ");
      expect(await mine(PAGE_WA).locator("[data-page-next]").count()).toBe(0);
      await page.click('button.contact[data-customer="cus-4"]');
      expect(await mine(PAGE_FAILED).locator("[data-page-failure]").textContent()).toBe(`실패 단계 수집기 자료 · 코드 <img src=x onerror="window.__xss=9">`);
      expect(await mine(PAGE_FAILED).locator("[data-page-next]").textContent()).toBe("차량 제시에서 다시 요청하세요");
      expect(await mine(PAGE_FAILED).locator("[data-page-steps] li").allTextContents()).toEqual(["10-11 10:00CRM 요청", "10-11 10:01STUDIO 시안 생성 시작", "10-11 10:20STUDIO 시안 실패"]);
      expect(await mine(PAGE_READY).locator("[data-page-next]").textContent()).toBe("전용 주소(g9-crm.web.app)의 [사진 페이지 승인] 또는 VM 관리 화면 [웹 시안]에서 승인하면 배포됩니다");
      expect(await mine(PAGE_READY).locator("[data-page-steps] li").last().textContent()).toBe("10-11 11:29STUDIO 시안 생성 완료");
      expect(await mine(PAGE_READY).locator("[data-page-quiet]").count()).toBe(0);
      // customer pages off on the VM (the kit's default): the admin page will not approve a customer's draft - the next step says so
      gcs.put("state/web_pages.json", { ...st.web_pages!, customer_pages: false });
      await refreshed(page);
      expect(await mine(PAGE_READY).locator("[data-page-next]").textContent()).toBe(PAGES_APPROVE_OFF);
      expect(await mine(PAGE_FAILED).locator("[data-page-next]").textContent()).toBe("차량 제시에서 다시 요청하세요");
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("정형 문구 on a 390 px phone: the composer's [정형 문구], the dialog with its preview and the 사진 페이지 rows fit without sideways scroll", async () => {
    seed(gcs, kit012State());
    const { page, problems } = await open(390);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      expect(await page.locator('section.thread .composer button[data-act="template"]').isVisible()).toBe(true);
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.click('section.thread button[data-act="info"]');
      await page.locator('aside.info li[data-page]').first().waitFor();
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.locator(`aside.info li[data-page="${PAGE_LIVE}"] [data-act="page-send"]`).click();
      const dlg = tplDialog(page);
      await dlg.locator("[data-tpl-preview]").waitFor();
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await dlg.evaluate((d: HTMLElement) => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
      await dlg.locator('[data-tpl="T03"] input').click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      expect(await dlg.evaluate((d: HTMLElement) => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.0 labels: a boilerplate dispatch is named by its type and language on the bubble and in the log (from customers.json, else its pending card), a typed one stays 직접 작성; 요약 lists the active types, the pages by status and the two new files", async () => {
    seed(gcs, kit012State());
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const bubble = (id: string) => page.locator(`section.thread [data-dispatch-bubble="${id}"]`);
      expect(await bubble("draft-tpl-03").locator(".bmeta").textContent()).toBe("P/I · 계약 진행 안내 · EN · 보냄 · 11:45");
      expect(await bubble("draft-tpl-04").locator(".bmeta").textContent()).toContain("송금 안내 · EN · 승인 대기 · 11:57");
      expect(await bubble("dsp-0003").locator(".bmeta").textContent()).toContain("직접 작성 · 승인 대기");
      await page.click('nav button[data-tab="logs"]');
      await page.click('#logList button.contact[data-customer="cus-4"]');
      const titles = await page.locator('.log-detail li.tl-item[data-log="disp"] .tl-top > span').allTextContents();
      for (const t of ["정형 문구 · 송금 안내 · EN — 승인 대기", "정형 문구 · P/I · 계약 진행 안내 · EN — 보냄 · 11:45", "직접 작성 메시지 — 승인 대기"]) expect(titles, t).toContain(t);
      await page.click('nav button[data-tab="summary"]');
      const card = page.locator('[data-card="templates"]');
      expect(await card.locator('[data-sum="templates"]').textContent()).toBe("5종 — T01 인사 · T03 P/I · 계약 진행 안내 · T04 송금 안내 · T08 B/L · 선명 · ETA · T11 차량 사진 페이지 안내");
      expect(await card.locator('[data-sum="pages"]').textContent()).toBe("배포됨 4 · 시안 준비 — 승인 대기 1 · 시안 실패 1");
      const sum = await page.textContent("#tab-summary");
      for (const s of ["정형 문구만든 시각 2026-10-11 11:59", "사진 페이지만든 시각 2026-10-11 11:59"]) expect(sum, s).toContain(s);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.0 review (SCREEN-1 · TEMPLATES-8): {{buyer_name}} on the screen is the ERP buyer's name only - without one the slot is the VM's (it puts in the customer's own profile name), never the stored name, which for a customer made from a contact is the one staff saved; an edited text keeps the slot for the VM", async () => {
    const st = kit012State();
    const at = (minAgo: number) => new Date(FIXTURE_NOW.getTime() - minAgo * 60_000).toISOString();
    const tgCard = (customer_id: string, name: string, tg_last4: string, minAgo: number, profile_name: string | null) => ({
      customer_id, name, phone_last4: null, tg_last4, country: "KZ", lang: "en", channel: "telegram", quote_currency: null, since: "2026-10-01T00:00:00.000Z", last_in_at: at(minAgo), consent: null,
      counts: { in: 2, out: 0, echo: 0, open: 1, inquiries: 0, dispatches: 0 }, last_at: at(minAgo), ...UNLINKED, buyer_unlinked: true, first_contact: false, profile_name,
    });
    // made from the company account's contacts (stored under the name staff saved), unlinked later; both have written
    st.customers.customers.push(tgCard("cus-6", "Ivan SAVED BY STAFF", "6666", 30, "Ivan Petrov"), tgCard("cus-7", "Olga SAVED BY STAFF", "7777", 40, null));
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-6"]');
      await page.locator('section.thread button[data-act="template"]').click();
      const dlg = tplDialog(page);
      await dlg.locator('[data-tpl="T01"] input').click();
      // no ERP buyer: the slot is the VM's - neither the saved name nor the profile name the screen holds goes in
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe("Hello ‹바이어 이름 — VM 이 넣음›, this is G9 AUTO TRADERS.");
      expect(await dlg.locator('[data-tpl-preview] .vm[data-slot="buyer_name"]').getAttribute("title")).toBe("ERP 바이어 이름이 없어 VM 이 고객 본인의 프로필 이름을 넣습니다");
      expect(await dlg.locator("[data-tpl-name-slot]").textContent()).toBe("고칠 때 {{buyer_name}} 은 그대로 두세요 — VM 이 고객 본인의 프로필 이름을 넣습니다");
      expect(await page.inputValue("#tplText")).toBe("Hello {{buyer_name}}, this is G9 AUTO TRADERS.");
      // edited with the slot kept: the slot goes as it is (the VM fills it in); another '{{' is still refused here
      await page.fill("#tplText", "Hello {{buyer_name}}, this is G9 AUTO TRADERS. {{eta}}");
      await dlg.locator('button[data-act="tpl-send"]').click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe("채우지 않은 칸({{ … }})이 남아 있습니다");
      await page.fill("#tplText", "Hello {{buyer_name}}, this is G9 AUTO TRADERS. We are glad to help.");
      await dlg.locator('button[data-act="tpl-send"]').click();
      await page.locator("section.thread .status.wait").waitFor();
      const req = lastReq();
      expect(req).toMatchObject({ kind: "TEMPLATE_DRAFT", customer_id: "cus-6", type_id: "T01", body: "Hello {{buyer_name}}, this is G9 AUTO TRADERS. We are glad to help." });
      expect(JSON.stringify(req)).not.toContain("SAVED BY STAFF");
      expect(JSON.stringify(req)).not.toContain("Ivan");
      // written, but no name of their own the VM would take: missing - in red - never the stored name
      await page.click('button.contact[data-customer="cus-7"]');
      await page.locator('section.thread button[data-act="template"]').click();
      await dlg.locator('[data-tpl="T01"] input').click();
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe("Hello ‹바이어 이름 없음›, this is G9 AUTO TRADERS.");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.0 (SECURITY-3): G9's seller account beside '입금 계좌 = G9 계좌 확인' - a change within 7 days in red with when and the old last four digits (card and T04 dialog), an older change or none in plain words", async () => {
    const st = kit012State();
    // (the page runs at the fixture's time - page.clock)
    const recent = new Date(FIXTURE_NOW.getTime() - 2 * 86_400_000).toISOString();
    const t04 = st.approvals.pending.find((p) => p.dispatch_id === "draft-tpl-04")!;
    t04.seller = { bank: "TEST BANK", account_last4: "0000", changed_at: recent, previous_last4: "3333" };
    st.templates!.seller = { bank: "TEST BANK", account_last4: "0000", changed_at: recent, previous_last4: "3333" };
    seed(gcs, st);
    const { page, problems } = await open(390);
    try {
      const card = page.locator('article[data-dispatch="draft-tpl-04"]');
      const mark = card.locator("[data-account] [data-seller-change]");
      const text = (await mark.textContent()) as string;
      expect(text).toBe("ERP 판매자 계좌 TEST BANK …0000 — 최근 바뀜 2026-10-09 12:00 KST (이전 …3333): ERP 판매자 정보를 바꾼 사람에게 확인한 뒤 승인하세요");
      expect(text).not.toContain("000-000-000000");
      // red, right above the box
      expect(await mark.evaluate((e: Element) => getComputedStyle(e).color)).toBe(await card.locator("[data-account]").evaluate((e: Element) => getComputedStyle(e).color));
      expect(await mark.evaluate((e: Element) => getComputedStyle(e).fontWeight)).toBe("700");
      expect(await card.locator("[data-account] > *").evaluateAll((els: Element[]) => els.map((e) => (e.hasAttribute("data-seller-change") ? "change" : e.tagName.toLowerCase())))).toEqual(["div", "change", "label"]);
      // the T04 dialog says it too
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      await page.locator('section.thread button[data-act="template"]').click();
      const dlg = tplDialog(page);
      await dlg.locator('[data-tpl="T04"] input').click();
      expect(await dlg.locator("[data-tpl-bank] [data-seller-change]").textContent()).toBe(text);
      await dlg.locator(".dlg-foot button", { hasText: "취소" }).click();
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
    // a change older than 7 days, or none: the account in plain words, nothing in red
    const old = kit012State();
    old.approvals.pending.find((p) => p.dispatch_id === "draft-tpl-04")!.seller = { bank: "TEST BANK", account_last4: "0000", changed_at: new Date(FIXTURE_NOW.getTime() - 8 * 86_400_000).toISOString(), previous_last4: "3333" };
    seed(gcs, old);
    const again = await open(1440);
    try {
      const card = again.page.locator('article[data-dispatch="draft-tpl-04"]');
      expect(await card.locator("[data-seller-change]").count()).toBe(0);
      expect(await card.locator("[data-account] [data-seller]").textContent()).toBe("ERP 판매자 계좌 TEST BANK …0000");
      expect(again.problems).toEqual([]);
    } finally {
      await again.page.close();
    }
  });

  it("kit 0.12.0 (TEMPLATES-3 · TEMPLATES-4): the preview's amount in the contract's own currency (buyers.json currency) - an EUR contract has none, never its won conversion; a type with the contract amount takes every line of a contract together", async () => {
    const st = kit012State();
    const ae = st.buyers.buyers.find((b) => b.code === AE)!;
    const base = ae.contracts[0]!;
    // G9_20260820-1 is two vehicles: v-201 and v-202, both still owing; G9_20260901-2 (v-210) a dollar contract; v-211 euros
    ae.contracts = [
      { ...base, amount_usd: null },
      { ...base, vid: "v-202", vin_tail: "D40005", amount_krw: 19_000_000, received_krw: 0, unpaid_krw: 19_000_000 },
      { ...ae.contracts[1]!, vid: "v-210", status: "진행", amount_krw: 20_000_000, amount_usd: 15_000, unpaid_krw: 20_000_000, currency: "USD" },
      { ...ae.contracts[2]!, vid: "v-211", status: "진행", amount_krw: 29_700_000, amount_usd: null, unpaid_krw: 29_700_000, currency: "EUR" },
    ];
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      await page.locator('section.thread button[data-act="template"]').click();
      const dlg = tplDialog(page);
      await dlg.locator('[data-tpl="T04"] input').click();
      expect(await dlg.locator("[data-tpl-whole]").textContent()).toBe("계약 금액이 든 유형 — 한 계약의 차량 줄을 모두 함께 고릅니다");
      // one line of a two-vehicle contract: both lines go together (the VM refuses a part) - the amount is the two summed
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      expect(await dlg.locator('[data-tpl-erp] label[data-vid="v-202"] input').isChecked()).toBe(true);
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toContain("please transfer KRW 40,000,000 for contract G9_20260820-1 to:");
      await dlg.locator('[data-tpl-erp] label[data-vid="v-202"] input').click();
      expect(await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').isChecked()).toBe(false);
      // the dollar contract (its document says USD): USD; the euro contract: no amount and no currency - in red
      await dlg.locator('[data-tpl-erp] label[data-vid="v-210"] input').click();
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toContain("please transfer USD 15,000 for contract G9_20260901-2 to:");
      await dlg.locator('[data-tpl-erp] label[data-vid="v-210"] input').click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-211"] input').click();
      expect(await dlg.locator("[data-tpl-preview] .miss").allTextContents()).toEqual(["‹통화 없음›", "‹금액 없음›"]);
      // a won and a dollar contract together: no common currency - nothing summed across them
      await dlg.locator('[data-tpl-erp] label[data-vid="v-211"] input').click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-210"] input').click();
      expect(await dlg.locator("[data-tpl-preview] .miss").allTextContents()).toEqual(["‹통화 없음›", "‹금액 없음›"]);
      // a type without the amount (T03) takes lines one by one
      await dlg.locator('[data-tpl="T03"] input').click();
      expect(await dlg.locator("[data-tpl-whole]").count()).toBe(0);
      for (const v of ["v-201", "v-202", "v-210"]) if (await dlg.locator(`[data-tpl-erp] label[data-vid="${v}"] input`).isChecked()) await dlg.locator(`[data-tpl-erp] label[data-vid="${v}"] input`).click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      expect(await dlg.locator('[data-tpl-erp] label[data-vid="v-202"] input').isChecked()).toBe(false);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.0: customer pages off (web_pages.json customer_pages false - the VM's default) and no photo info (a VM before 0.12.3): [사진 페이지 요청] off with the VM's reason, the 사진 페이지 panel says so, released pages keep [링크 보내기]; no web_pages.json (a VM before 0.12.0): off too", async () => {
    const st = kit012State();
    st.web_pages!.customer_pages = false;
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      const btn = page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]');
      expect(await btn.isDisabled()).toBe(true);
      expect(await btn.getAttribute("title")).toBe(PAGES_OFF);
      await page.click('nav button[data-tab="chat"]');
      // a customer without pages: why there are none; a customer with a released page: its [링크 보내기] as before
      await page.click('button.contact[data-customer="cus-5"]');
      expect(await page.locator('aside.info [data-pages="none"]').textContent()).toBe(NO_PAGES_OFF);
      await page.click('button.contact[data-customer="cus-4"]');
      expect(await page.locator(`aside.info li[data-page="${PAGE_LIVE}"] [data-act="page-send"]`).isDisabled()).toBe(false);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
    const before = kit012State();
    delete before.web_pages;
    gcs = new MockGcs();
    seed(gcs, before);
    gs = loadCode(gcs);
    const old = await open(1440);
    try {
      const btn = old.page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]');
      expect(await btn.isDisabled()).toBe(true);
      expect(await btn.getAttribute("title")).toBe("VM 키트 0.12.0 이상에서 사진 페이지를 요청할 수 있습니다");
      expect(old.problems).toEqual([]);
    } finally {
      await old.page.close();
    }
  });

  it("kit 0.12.0 review (SCREEN-2): the buyer's Telegram customer quiet for more than 14 days (not in customers.json) - its [최초 연락] mark and language from buyers.json, its pages offered for T11, never '처음 보낼 때 만듦'", async () => {
    const st = kit012State();
    const kz = st.buyers.buyers.find((b) => b.code === KZ)!;
    kz.telegram = { ...kz.telegram!, customer_id: "cus-q", first_contact: false, lang: "ko" };
    kz.customers = [...kz.customers, { customer_id: "cus-q", channel: "telegram", how: "tg_contact" }];
    const quietPage = "6123456789abcdef0123456789abcdef";
    st.web_pages!.pages.push({ ...st.web_pages!.pages[0]!, request_id: quietPage, customers: ["cus-q"], sent_to: [] });
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await buyerMode(page);
      await page.click(`#buyerList button.contact[data-buyer="${KZ}"]`);
      const composer = page.locator('.composer[data-composer="buyer"]');
      const to = `${KZ} — Telegram 고객 TG …0101 (최근 14일 대화 없음)`;
      expect(await composer.locator(".winline").textContent()).toBe(`Telegram — 승인 뒤 회사 Telegram 계정으로 보냅니다 · 받는 고객 ${to}`);
      expect(await composer.locator("[data-first-contact]").count()).toBe(0);
      await composer.locator('button[data-act="template"]').click();
      const dlg = tplDialog(page);
      expect(await dlg.locator("[data-tpl-to]").textContent()).toBe(`받는 고객 ${to}`);
      await dlg.locator('[data-tpl="T01"] input').click();
      expect(await dlg.locator('[data-tpl-lang="ko"]').getAttribute("aria-pressed")).toBe("true");
      await dlg.locator('[data-tpl="T11"] input').click();
      expect(await dlg.locator("#tplPage option").evaluateAll((els: Element[]) => els.map((e) => (e as HTMLOptionElement).value))).toEqual([quietPage]);
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe(`TEST BUYER 님, 차량 사진은 이 페이지에서 보실 수 있습니다: ${PAGE_URL}`);
      await dlg.locator('button[data-act="tpl-send"]').click();
      await composer.locator(".status.wait").waitFor();
      expect(lastReq()).toMatchObject({ kind: "TEMPLATE_DRAFT", buyer_code: KZ, type_id: "T11", lang: "ko", web_draft_id: quietPage });
      // the same quiet customer that nobody has heard from or written to: marked
      kz.telegram = { ...kz.telegram, first_contact: true };
      gcs.put("state/buyers.json", st.buyers);
      await refreshed(page);
      expect(await composer.locator(".composer-marks [data-first-contact]").count()).toBe(1);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.0 review (SCREEN-3): the ERP row picker as the VM takes rows - a terminated line reads 파기 and stays off; T04 only lines still owing, T06 only paid ones (rows picked for another type let go)", async () => {
    // the screen's conditions are the VM's (messages/templates.ts ROW_CONDITIONS)
    expect(INDEX).toContain(`var TPL_ROW_COND = { ${Object.entries(ROW_CONDITIONS).map(([k, v]) => `${k}: '${v}'`).join(", ")} };`);
    const st = kit012State();
    const t03 = st.templates!.templates.find((t) => t.type_id === "T03")!;
    const pick = (...names: string[]) => names.map((n) => t03.variables.find((x) => x.name === n) ?? { name: n, source: VARIABLES[n]!.source, required: true, format: VARIABLES[n]!.format });
    st.templates!.templates.push({ type_id: "T06", version: 1, name_ko: "완납 확인", purpose: "service", langs: ["ko", "en"], bodies: { ko: "{{buyer_name}} 님, 계약 {{contract_no}} 완납({{paid_date}}). {{company}}", en: "Dear {{buyer_name}}, contract {{contract_no}} is paid in full ({{paid_date}}). {{company}}" },
      variables: pick("buyer_name", "contract_no", "paid_date", "company") });
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await buyerMode(page);
      await page.click(`#buyerList button.contact[data-buyer="${KZ}"]`);
      await page.locator('.composer[data-composer="buyer"] button[data-act="template"]').click();
      const dlg = tplDialog(page);
      const row = (vid: string) => dlg.locator(`[data-tpl-erp] label[data-vid="${vid}"]`);
      await dlg.locator('[data-tpl="T03"] input').click();
      expect(await row("v-101").locator("input").isDisabled()).toBe(true);
      expect(await row("v-101").getAttribute("title")).toBe("파기된 계약 — 쓸 수 없음");
      expect(await row("v-101").textContent()).toBe("번호 없음 · P/I · Hyundai Porter II · 2018 · VIN …C30003 · 파기파기된 계약 — 쓸 수 없음");
      expect(await row("v-102").textContent()).toBe("G9_20260901-2 · 정식 02차 · Hyundai Tucson · 2019 · VIN …B20002 · 완납");
      await row("v-103").locator("input").click();
      await row("v-102").locator("input").click();
      // T04: the paid line is let go and off; the owing one stays
      await dlg.locator('[data-tpl="T04"] input').click();
      expect(await row("v-102").locator("input").isDisabled()).toBe(true);
      expect(await row("v-102").locator("input").isChecked()).toBe(false);
      expect(await row("v-102").getAttribute("title")).toBe("대금이 남은 계약(진행)이 아님 — 송금 안내는 진행 중 계약에만");
      expect(await row("v-103").locator("input").isChecked()).toBe(true);
      // T06: the line in progress is let go and off; the paid one can be picked
      await dlg.locator('[data-tpl="T06"] input').click();
      expect(await row("v-103").locator("input").isDisabled()).toBe(true);
      expect(await row("v-103").locator("input").isChecked()).toBe(false);
      expect(await row("v-103").getAttribute("title")).toBe("완납한 계약이 아님 — 완납 확인은 완납 계약에만");
      await row("v-102").locator("input").click();
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe("Dear TEST BUYER, contract G9_20260901-2 is paid in full (2026-09-20). G9 AUTO TRADERS");
      await dlg.locator('button[data-act="tpl-send"]').click();
      await page.locator('.composer[data-composer="buyer"] .status.wait').waitFor();
      expect(lastReq()).toMatchObject({ kind: "TEMPLATE_DRAFT", buyer_code: KZ, type_id: "T06", erp_vids: ["v-102"] });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.0 review (SCREEN-4): [사진 페이지 요청] has one box per vehicle - the same VIS in two rounds or houses is one choice, unticking it leaves it out; a vehicle with a KOLON lot and another house's lot can go", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    offer.items = [...offer.items, { ...first, no: 9, house: "글로비스(오토벨) · 1136회 · 3001" }, { ...first, no: 10, vis: "KB000003", house: "K Car · 1004회 · 1009" }];
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      const card = page.locator('article[data-dispatch="dsp-0001"]');
      await card.locator('button[data-act="studio"]').click();
      const dlg = page.locator('dialog#dlg[data-kind="studio"]');
      expect(await dlg.locator("[data-studio-lots] label").count()).toBe(4);
      expect(await dlg.locator('label[data-lot="LA123456"]').count()).toBe(1);
      expect(await dlg.locator('label[data-lot="LA123456"] strong').textContent()).toBe("#1 #9 LA123456");
      expect(await dlg.locator('label[data-lot="LA123456"] .muted').textContent()).toContain("글로비스(오토벨) · 1136회 · 3001");
      // KOLON and K Car lots of one car: it can go (kit 0.12.3: a KOLON-only car too)
      expect(await dlg.locator('label[data-lot="KB000003"] input').isDisabled()).toBe(false);
      expect(await dlg.locator('label[data-lot="KB000003"] input').isChecked()).toBe(true);
      await dlg.locator('label[data-lot="LA123456"] input').uncheck();
      await dlg.locator('button[data-act="studio-save"]').click();
      await card.locator(".status.wait").waitFor();
      expect(lastReq()).toMatchObject({ kind: "STUDIO_REQUEST", dispatch_id: "dsp-0001", vis: ["KB000003", "GL000004"] });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.0 review (SCREEN-5): a vessel name with a pasted soft hyphen or '{{' is caught in the dialog with its own words - the dialog stays open, nothing is sent", async () => {
    seed(gcs, kit012State());
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      await page.locator('section.thread button[data-act="template"]').click();
      const dlg = tplDialog(page);
      await dlg.locator('[data-tpl="T08"] input').click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-201"] input').click();
      await page.fill("#tplM-bl_no", "ABCD123456");
      await page.fill("#tplM-eta", "2026-11-02");
      await page.fill("#tplM-vessel", `EVER${String.fromCharCode(0xad)}GIVEN`);
      const invisible = "선명에 보이지 않는 글자(제어 문자 · 폭 0 · 방향 제어 · 소프트 하이픈)가 있습니다 — 지우고 다시 쓰세요";
      expect(await dlg.locator('[data-help="vessel"]').textContent()).toBe(invisible);
      expect(await dlg.locator('[data-help="vessel"]').getAttribute("class")).toBe("help bad");
      expect(await dlg.locator("[data-tpl-preview] .miss").allTextContents()).toEqual(["‹선명 없음›"]);
      const sent = gcs.names("requests/").length;
      await dlg.locator('button[data-act="tpl-send"]').click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe(invisible);
      expect(await page.locator("dialog#dlg").evaluate((d: HTMLDialogElement) => d.open)).toBe(true);
      await page.fill("#tplM-vessel", "EVER {{GIVEN");
      expect(await dlg.locator('[data-help="vessel"]').textContent()).toBe("선명에 {{ 를 쓸 수 없습니다");
      await page.fill("#tplM-vessel", "EVER GIVEN");
      expect(await dlg.locator('[data-help="vessel"]').getAttribute("class")).toBe("help");
      expect(gcs.names("requests/")).toHaveLength(sent);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.0 review (SCREEN-6): a web post notice (web_post) is named 웹 게시 안내 on its approval card, its bubble, a rejected one's line and the log - never 차량 제시", async () => {
    const st = kit012State();
    const at = (minAgo: number) => new Date(FIXTURE_NOW.getTime() - minAgo * 60_000).toISOString();
    const body = "[Ad] G9 AUTO TRADERS\nNew arrivals\nhttps://g9-promo.web.app/\nReply STOP to unsubscribe.";
    const customer = { customer_id: "cus-2", name: "Test Buyer", phone_last4: "0202", tg_last4: null, lang: "en", channel: "whatsapp" };
    st.approvals.pending.push({ dispatch_id: "web-0001", kind: "offer", created_at: at(4), subject: "[Ad] New arrivals", currency: null, recipients: 1, customer, inquiry_text_redacted: null, body,
      notes: ["웹 게시 인계 — 사이트 g9-promo · 릴리스 r1 · 게시 p1 (웹 승인키로 공개된 페이지, 문의 없음)"], items: [], ...CARD_011, web_post: true });
    const disp = (dispatch_id: string, status: string, minAgo: number) => ({ dispatch_id, customer_id: "cus-2", kind: "offer" as const, status, created_at: at(minAgo), decided_at: status === "rejected" ? at(minAgo - 1) : null,
      decided_by: status === "rejected" ? `apps-script:${OWNER}` : null, body, lots: 0, ...UNSENT, ...DISPATCH_011, web_post: true });
    st.customers.dispatches.push(disp("web-0001", "pending_approval", 4), disp("web-0002", "rejected", 300));
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      const card = page.locator('article[data-dispatch="web-0001"]');
      expect(await card.locator("[data-kind-tag]").textContent()).toBe("웹 게시 안내");
      expect(await card.locator('button[data-act="studio"]').count()).toBe(0);
      expect(await page.locator('article[data-dispatch="dsp-0002"] [data-kind-tag]').textContent()).toBe("차량 제시 1대");
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-2"]');
      expect(await page.locator('section.thread [data-dispatch-bubble="web-0001"] .bmeta').textContent()).toContain("웹 게시 안내 · 승인 대기");
      expect(await page.locator("section.thread .sys", { hasText: "발송 반려 · 웹 게시 안내" }).count()).toBe(1);
      expect(await page.textContent("section.thread")).not.toContain("차량 제시 · 승인 대기");
      await page.click('nav button[data-tab="logs"]');
      await page.click('#logList button.contact[data-customer="cus-2"]');
      const titles = await page.locator('.log-detail li.tl-item[data-log="disp"] .tl-top > span').allTextContents();
      for (const t of ["웹 게시 안내 — 승인 대기", "웹 게시 안내 — 반려"]) expect(titles, t).toContain(t);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  /* ── kit 0.12.3: [사진 페이지 요청] in two steps - ① 사진 정보 (STUDIO_PHOTOS → photo_info.json), ② the page request ── */
  const photoDialog = (page: any) => page.locator('dialog#dlg[data-kind="studio"]');
  const photoWait = (dlg: any): Promise<string | null> => dlg.locator("[data-photo-wait]").textContent();
  /** The screen's requests that are not answers, oldest first. */
  const screenReqs = () => gcs.names("requests/").filter((n) => !n.endsWith(".done.json")).map((n) => gcs.json(n)!).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  /** photo_info.json's entry for a STUDIO_PHOTOS the VM took: answered by the collector unless `over` says otherwise. */
  const photoAnswered = (req: Record<string, unknown>, vehicles: PhotoInfoVehicle[], missing: string[], over: Partial<PhotoInfoRequest> = {}): PhotoInfoRequest => ({
    request: String(req.id), customer_id: String(req.customer_id), dispatch_id: typeof req.dispatch_id === "string" ? req.dispatch_id : null, vis: req.vis as string[],
    requested_at: FIXTURE_NOW.toISOString(), sent: true, error: null, answered_at: new Date(FIXTURE_NOW.getTime() + 5_000).toISOString(), vehicles, missing, ...over,
  });
  const ticks = (dlg: any): Promise<Record<string, boolean>> =>
    dlg.locator("[data-studio-lots] label[data-lot] input").evaluateAll((els: HTMLInputElement[]) => Object.fromEntries(els.filter((e) => e.value).map((e) => [e.value, e.checked])));
  // kit 0.12.4: without thumbnails (a VM before 0.12.4 here) the note says how to extract; with them, to pick and save
  const PHOTO_NOTE = "추출 안 됨 — 수집기 출품 리스트에서 [사진 추출] 뒤 다시 확인";
  const PHOTO_NOTE_PICK = "추출 안 됨 — 썸네일에서 골라 [고른 사진 저장]을 하면 수집기가 고른 사진을 추출합니다 (썸네일 보관 기간이 지났으면 [원본 받기])";
  const TG_ONLY = "사진 페이지 링크는 Telegram 고객에게만 보냅니다 — 바이어의 Telegram 고객 화면에서 요청하세요";

  it("kit 0.12.3 [사진 페이지 요청] ①: on open STUDIO_PHOTOS with every VIS of the card (KOLON too), '사진 정보 확인 중 (n초)', then the collector's answer from photo_info.json in place - an answered car, a car not extracted with its note, an excluded KOLON car, a missing car, markup as text - and the default ticks; ② [요청] sends the ticked cars; 390 px without sideways scroll", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    offer.items = [...offer.items, { ...first, no: 5, vis: "HA000005", house: "K Car · 1004회 · 1005" }, { ...first, no: 6, vis: "MS000006", house: "K Car · 1004회 · 1006" },
      { ...first, no: 7, vis: "XS000007", house: XSS_NAME }];
    seed(gcs, { ...st, photo_info: photoInfoFile() });
    const { page, problems } = await open(390);
    try {
      const card = page.locator('article[data-dispatch="dsp-0001"]');
      await card.locator('button[data-act="studio"]').click();
      const dlg = photoDialog(page);
      // ① asked on open: every VIS of the card in its order (the lot without VIS has none), nothing for the customer
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(1);
      const req = screenReqs()[0]!;
      expect(reqKeys(req)).toEqual(["customer_id", "dispatch_id", "kind", "vis"]);
      expect(req).toMatchObject({ kind: "STUDIO_PHOTOS", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["LA123456", "KB000003", "GL000004", "HA000005", "MS000006", "XS000007"] });
      expect(await photoWait(dlg)).toMatch(/^사진 정보 확인 중 \(\d+초\)$/);
      expect(await dlg.locator("[data-photo-wait]").getAttribute("class")).toBe("status wait");
      expect(await dlg.locator("[data-photo-line]:not([hidden])").count()).toBe(0);
      // before the answer every car with a VIS is ticked; ② is on (customer pages on, a Telegram customer)
      expect(await ticks(dlg)).toEqual({ LA123456: true, KB000003: true, GL000004: true, HA000005: true, MS000006: true, XS000007: true });
      expect(await dlg.locator('button[data-act="studio-save"]').isDisabled()).toBe(false);
      expect(await dlg.locator("[data-studio-off]").isHidden()).toBe(true);
      await page.evaluate(() => ((document.querySelector("[data-studio-lots]") as unknown as Record<string, number>).__kept = 1));
      // the VM took it, asked the collector and got its answer (photos.ready) in the same pass
      const xss = `<img src=x onerror="window.__xss=11">`;
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(req, [
        photoVehicle("LA123456"),
        photoVehicle("KB000003", { site: "kolon", auction: null, g9: null, usable: null, excluded: "kolon" }),
        photoVehicle("GL000004", { site: "glovis", auction: { sourcePhotos: 18, extracted: false, extractedPhotos: 0, extractedOn: null }, g9: { photos: 0, masked: 0, cover: false }, usable: { required: 0, notRequired: 0 } }),
        photoVehicle("HA000005", { auction: { sourcePhotos: 25, extracted: false, extractedPhotos: null, extractedOn: null }, g9: { photos: 4, masked: 0, cover: true }, usable: { required: 4, notRequired: 4 } }),
        photoVehicle("XS000007", { site: null, excluded: xss }),
        // a car the screen did not ask for is not shown
        photoVehicle("ZZ000009"),
      ], ["MS000006"])]));
      answer(req);
      const line = (vis: string) => dlg.locator(`[data-photo-line="${vis}"]`);
      await line("LA123456").waitFor({ timeout: 5000 });
      expect(await photoWait(dlg)).toBe("사진 정보를 받았습니다 — 수집기 답 10-11 12:00");
      expect(await dlg.locator("[data-photo-wait]").getAttribute("class")).toBe("status ok");
      expect(await line("LA123456").textContent()).toBe("경매장 사진 30장 · 추출됨 24장 (10-10) · G9 촬영 6장 · 페이지에 들어갈 사진 30장 (가림 필수면 20장)");
      expect(await line("KB000003").textContent()).toBe("넣을 수 없음 — KOLON 출품 (이 수집기는 KOLON 사진을 내주지 않음 — 수집기 v7.12.18 부터)");
      expect(await line("KB000003").getAttribute("class")).toBe("photo-line bad");
      expect(await line("GL000004").textContent()).toBe("경매장 사진 18장 · 추출 안 됨 · G9 촬영 0장 · 페이지에 들어갈 사진 0장");
      expect(await line("HA000005").textContent()).toBe("경매장 사진 25장 · 추출 안 됨 · G9 촬영 4장 · 페이지에 들어갈 사진 4장");
      expect(await line("MS000006").textContent()).toBe("수집기 자료에 없음");
      expect(await line("XS000007").textContent()).toBe(`넣을 수 없음 — ${xss}`);
      expect(await dlg.locator("[data-photo-line]").count()).toBe(6);
      // the not-extracted cars say what to do; the others have no note
      expect(await dlg.locator("[data-photo-note]:not([hidden])").evaluateAll((els: Element[]) => els.map((e) => [e.getAttribute("data-photo-note"), e.textContent])))
        .toEqual([["GL000004", PHOTO_NOTE], ["HA000005", PHOTO_NOTE]]);
      // default ticks once answered: not excluded and at least one photo for the page
      expect(await ticks(dlg)).toEqual({ LA123456: true, KB000003: false, GL000004: false, HA000005: true, MS000006: false, XS000007: false });
      // painted in place: the list is the one drawn on open, no markup ran
      expect(await page.evaluate(() => (document.querySelector("[data-studio-lots]") as unknown as Record<string, number>).__kept)).toBe(1);
      expect(await page.evaluate(() => ({ xss: (window as unknown as Record<string, unknown>).__xss ?? null, tags: document.querySelectorAll("dialog img, dialog script, dialog b").length }))).toEqual({ xss: null, tags: 0 });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await page.evaluate(() => { const d = document.querySelector("dialog#dlg")!; return d.scrollWidth <= d.clientWidth; })).toBe(true);
      // ② the ticks are the user's: a car without photos added by hand goes too
      await dlg.locator('label[data-lot="GL000004"] input').check();
      await dlg.locator('button[data-act="studio-save"]').click();
      await card.locator(".status.wait", { hasText: "사진 페이지 요청" }).waitFor();
      const page2 = lastReq();
      expect(reqKeys(page2)).toEqual(["customer_id", "dispatch_id", "kind", "vis"]);
      expect(page2).toMatchObject({ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["LA123456", "GL000004", "HA000005"] });
      expect(await page.locator("dialog#dlg").evaluate((d: HTMLDialogElement) => d.open)).toBe(false);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.3: customer pages off - the dialog still opens for photo info, ② [요청] off with the VM's words; a refused STUDIO_PHOTOS (or one the VM could not send) shows its error; pages on → ② on; a WhatsApp customer gets photo info, ② off; photo info off on the VM (available false) says so and asks nothing", async () => {
    const st = kit012State();
    st.web_pages!.customer_pages = false;
    // dsp-0002 (its KOLON car) goes to a WhatsApp customer here
    const offer2 = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0002")!;
    offer2.customer = { ...offer2.customer!, channel: "whatsapp" };
    seed(gcs, { ...st, photo_info: photoInfoFile() });
    const { page, problems } = await open(1440);
    try {
      const btn = page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]');
      expect(await btn.isDisabled()).toBe(false);
      expect(await btn.getAttribute("title")).toBe(PAGES_OFF);
      expect(await btn.getAttribute("data-pages-off")).toBe("");
      await btn.click();
      const dlg = photoDialog(page);
      const save = dlg.locator('button[data-act="studio-save"]');
      const cancel = dlg.locator(".dlg-foot button.ghost");
      expect(await save.isDisabled()).toBe(true);
      expect(await save.getAttribute("title")).toBe(PAGES_OFF);
      expect(await save.getAttribute("data-pages-off")).toBe("");
      expect(await dlg.locator("[data-studio-off]").textContent()).toBe(PAGES_OFF);
      expect(await dlg.locator("[data-studio-off]").isVisible()).toBe(true);
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(1);
      const r1 = screenReqs()[0]!;
      expect(r1).toMatchObject({ kind: "STUDIO_PHOTOS", customer_id: "cus-1", dispatch_id: "dsp-0001" });
      // the VM refuses it - an MQ VM without the photos.* bindings returns the message: its words in ①, no photo lines
      const oldMq = "MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.3 키트로 bootstrap.sh 를 다시 실행하세요";
      answer(r1, false, oldMq);
      await expect.poll(() => photoWait(dlg), { timeout: 5000 }).toBe(`실패: ${oldMq}`);
      expect(await dlg.locator("[data-photo-wait]").getAttribute("class")).toBe("status fail");
      expect(await dlg.locator("[data-photo-line]:not([hidden])").count()).toBe(0);
      await cancel.click();
      // `sudo g9crm studio pages on`: ② turns on; opened again, ① asks again - this time the VM took it but could not send it
      gcs.put("state/web_pages.json", { ...st.web_pages!, customer_pages: true });
      await refreshed(page);
      expect(await btn.getAttribute("title")).toBeNull();
      expect(await btn.getAttribute("data-pages-off")).toBeNull();
      await btn.click();
      expect(await save.isDisabled()).toBe(false);
      expect(await save.getAttribute("title")).toBeNull();
      expect(await dlg.locator("[data-studio-off]").isHidden()).toBe(true);
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(2);
      const r2 = screenReqs()[1]!;
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r2, [], [], { sent: false, error: "MQ 에 보내지 못했습니다 — 잠시 뒤 다시 확인하세요", answered_at: null })]));
      answer(r2);
      await expect.poll(() => photoWait(dlg), { timeout: 8000 }).toBe("실패: MQ 에 보내지 못했습니다 — 잠시 뒤 다시 확인하세요");
      await cancel.click();
      // a WhatsApp customer: photo info (any channel), ② off - the page link goes to Telegram customers only
      const wa = page.locator('article[data-dispatch="dsp-0002"] button[data-act="studio"]');
      expect(await wa.isDisabled()).toBe(false);
      expect(await wa.getAttribute("title")).toBe(TG_ONLY);
      await wa.click();
      expect(await save.isDisabled()).toBe(true);
      expect(await dlg.locator("[data-studio-off]").textContent()).toBe(TG_ONLY);
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(3);
      expect(screenReqs()[2]).toMatchObject({ kind: "STUDIO_PHOTOS", customer_id: "cus-2", dispatch_id: "dsp-0002", vis: ["KA000001"] });
      expect(await save.getAttribute("title")).toBe(TG_ONLY);
      expect(screenReqs()).toHaveLength(3);
      await cancel.click();
      // no /studio publisher on the VM (available false): ① says so and asks nothing; ② as before
      gcs.put("state/photo_info.json", photoInfoFile([], false));
      await refreshed(page);
      expect(await wa.isDisabled()).toBe(true);
      await btn.click();
      expect(await photoWait(dlg)).toBe("사진 정보를 확인할 수 없습니다 — 이 VM 에 MQ(/studio) 접속 정보가 없습니다 (VM 에서 sudo g9crm status 의 [STUDIO] 줄 확인)");
      expect(await dlg.locator("[data-photo-wait]").getAttribute("class")).toBe("note none");
      expect(await save.isDisabled()).toBe(false);
      await page.waitForTimeout(300);
      expect(screenReqs()).toHaveLength(3);
      await cancel.click();
      // pages off again without photo info: nothing the dialog could do - the button is off with the VM's words
      gcs.put("state/web_pages.json", { ...st.web_pages!, customer_pages: false });
      await refreshed(page);
      expect(await btn.isDisabled()).toBe(true);
      expect(await btn.getAttribute("title")).toBe(PAGES_OFF);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.3: while ① waits the screen reads the state every 3 s by itself until the answer is there; with no answer for 90 s it says '수집기 답이 없습니다' and stops - ② still goes without photo info; 요약 shows photo info and its file", async () => {
    seed(gcs, { ...kit012State(), photo_info: photoInfoFile() });
    const { page, problems } = await open(1440);
    try {
      const dlg = photoDialog(page);
      const pending = () => page.waitForFunction(() => document.querySelector<HTMLElement>("#pendingReq")!.hidden, null, { timeout: 5000 });
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(1);
      const r1 = screenReqs()[0]!;
      // the VM took it and asked the collector; the answer is not there yet
      answer(r1);
      await pending();
      // past the result's own two reads (now and 4 s later): from here only ①'s 3-second refresh reads the state
      await page.clock.runFor(5_000);
      const [, secs] = /^사진 정보 확인 중 \((\d+)초\)$/.exec((await photoWait(dlg)) ?? "") ?? [];
      expect(Number(secs)).toBeGreaterThanOrEqual(5);
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, [photoVehicle("LA123456")], ["KB000003", "GL000004"])]));
      await dlg.locator('[data-photo-line="LA123456"]').waitFor({ timeout: 8000 });
      expect(await photoWait(dlg)).toBe("사진 정보를 받았습니다 — 수집기 답 10-11 12:00");
      expect(await dlg.locator('[data-photo-line="KB000003"]').textContent()).toBe("수집기 자료에 없음");
      await dlg.locator(".dlg-foot button.ghost").click();
      // dsp-0002: no answer at all - 90 s later ① gives up and stops reading; the cars stay ticked
      await page.locator('article[data-dispatch="dsp-0002"] button[data-act="studio"]').click();
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(2);
      const r2 = screenReqs()[1]!;
      expect(r2).toMatchObject({ kind: "STUDIO_PHOTOS", dispatch_id: "dsp-0002", vis: ["KA000001"] });
      answer(r2);
      await pending();
      await page.clock.fastForward(91_000);
      await expect.poll(() => photoWait(dlg), { timeout: 5000 }).toBe("수집기 답이 없습니다 — 사진 정보 없이 요청할 수 있습니다");
      expect(await dlg.locator("[data-photo-wait]").getAttribute("class")).toBe("status fail");
      await page.waitForTimeout(500);
      const reads = () => gcs.log.filter((l) => l.path.includes("photo_info.json") && l.path.includes("fields=")).length;
      const before = reads();
      await page.clock.runFor(9_000);
      await page.waitForTimeout(500);
      expect(reads()).toBe(before);
      expect(await ticks(dlg)).toEqual({ KA000001: true });
      await dlg.locator('button[data-act="studio-save"]').click();
      await page.locator('article[data-dispatch="dsp-0002"] .status.wait', { hasText: "사진 페이지 요청" }).waitFor();
      expect(lastReq()).toMatchObject({ kind: "STUDIO_REQUEST", customer_id: "cus-2", dispatch_id: "dsp-0002", vis: ["KA000001"] });
      // 요약: photo info on, the requests of the last hour, and the file among the state files
      await page.click('nav button[data-tab="summary"]');
      expect(await page.locator('[data-sum="photo-info"]').textContent()).toBe("켜짐 — 최근 60분 요청 1건");
      expect(await page.textContent("#tab-summary")).toContain("사진 정보");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.3 review: a box changed while ① waits keeps the user's choice when the answer comes (the default ticks are for untouched boxes), also a late answer after '수집기 답이 없습니다'; photo info off on the VM shows the VM's own reason (photo_info.json off)", async () => {
    seed(gcs, { ...kit012State(), photo_info: photoInfoFile() });
    const { page, problems } = await open(1440);
    try {
      const dlg = photoDialog(page);
      const pending = () => page.waitForFunction(() => document.querySelector<HTMLElement>("#pendingReq")!.hidden, null, { timeout: 5000 });
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(1);
      const r1 = screenReqs()[0]!;
      // the customer does not want LA123456: unticked while ① waits; the answer would tick it (30 photos for the page)
      await dlg.locator('label[data-lot="LA123456"] input').uncheck();
      answer(r1);
      await pending();
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, [photoVehicle("LA123456"), photoVehicle("KB000003", { site: "kolon", excluded: "kolon" }),
        photoVehicle("GL000004", { usable: { required: 0, notRequired: 0 } })], [])]));
      await dlg.locator('[data-photo-line="LA123456"]').waitFor({ timeout: 8000 });
      // LA123456 stays as the user left it; the untouched ones take the default (excluded / no photo for the page: off)
      expect(await ticks(dlg)).toEqual({ LA123456: false, KB000003: false, GL000004: false });
      await dlg.locator(".dlg-foot button.ghost").click();
      // dsp-0002: no answer for 90 s, the user unticks the car, then the collector's late answer comes with a later refresh
      await page.locator('article[data-dispatch="dsp-0002"] button[data-act="studio"]').click();
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(2);
      const r2 = screenReqs()[1]!;
      answer(r2);
      await pending();
      await page.clock.fastForward(91_000);
      await expect.poll(() => photoWait(dlg), { timeout: 5000 }).toBe("수집기 답이 없습니다 — 사진 정보 없이 요청할 수 있습니다");
      await dlg.locator('label[data-lot="KA000001"] input').uncheck();
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r2, [photoVehicle("KA000001")], [])]));
      // the screen's own refresh (G9_REFRESH_MS here 60 s) brings it while the dialog stays open
      await page.clock.runFor(61_000);
      await dlg.locator('[data-photo-line="KA000001"]').waitFor({ timeout: 8000 });
      expect(await photoWait(dlg)).toBe("사진 정보를 받았습니다 — 수집기 답 10-11 12:00");
      expect(await ticks(dlg)).toEqual({ KA000001: false });
      await dlg.locator(".dlg-foot button.ghost").click();
      // sending switched off on the VM (CRM_STUDIO_ENABLED=0): ① and 요약 say the VM's reason, not 'no MQ settings'
      const off = "웹 시안 보내기가 꺼져 있습니다 (CRM_STUDIO_ENABLED=0) — 요청 · 배포 알림을 MQ 로 보내지 않습니다";
      gcs.put("state/photo_info.json", photoInfoFile([], false, FIXTURE_NOW, off));
      await refreshed(page);
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      expect(await photoWait(dlg)).toBe(off);
      expect(await dlg.locator("[data-photo-wait]").getAttribute("class")).toBe("note none");
      await page.waitForTimeout(300);
      expect(screenReqs()).toHaveLength(2);
      await dlg.locator(".dlg-foot button.ghost").click();
      await page.click('nav button[data-tab="summary"]');
      expect(await page.locator('[data-sum="photo-info"]').textContent()).toBe(off);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  /* ── kit 0.12.4: thumbnails (STUDIO_THUMBS → state/thumbs/<job>.json → packs), picks (STUDIO_PICKS → photo_picks.json), ③ with picks_request ── */
  const THUMBS_ON = { available: true, off: null };
  const JOB_A = "0a".repeat(16);
  const JOB_B = "0b".repeat(16);
  const JOB_C = "0c".repeat(16);
  // review D2: no [사진 추출] advice where it cannot help (a car with no lot or no photo at all)
  const THUMB_NONE = "썸네일 없음 — 수집기에 이 차의 출품 사진이 없습니다";
  const THUMB_EXPIRED = "썸네일 보관 기간이 지났습니다 — [원본 받기]를 누르면 수집기가 최근 출품(출품 1)의 사진을 모두 추출합니다";
  // review F1b: the open car's [썸네일 ▴] only closes it (E7) - the advice to ask again says to close it first
  const THUMB_PENDING = "썸네일 준비 중 — 잠시 뒤 닫고 [썸네일 ▾]를 다시 누르세요";
  const THUMB_FAILED = "썸네일을 읽지 못했습니다 — 닫고 [썸네일 ▾]를 다시 누르세요";
  const THUMB_CAP = "한 번에 받을 수 있는 양을 넘었습니다 — 닫고 [썸네일 ▾]를 다시 누르세요";
  const THUMB_REQ_LIMIT = "썸네일 요청은 대화 상자를 한 번 열 때 5번까지입니다 — 대화 상자를 다시 여세요";
  const THUMB_LATE = "썸네일 답이 없습니다 — 대화 상자를 다시 여세요";
  const PICKS_UNSAVED = "고른 사진을 아직 저장하지 않았습니다 — [고른 사진 저장]이 끝난 뒤 요청하세요. 고른 사진 없이 요청하려면 [요청]을 한 번 더 누르세요";
  // review D14: ③ after a save that failed or was never answered
  const PICKS_SAVE_FAILED = "고른 사진 저장이 실패했습니다 — 다시 저장하거나, 고른 사진 없이 요청하려면 [요청]을 한 번 더 누르세요";
  /** The VM's answer to STUDIO_THUMBS: the job's state file. */
  const doneWith = (req: Record<string, unknown>, result: string) => gcs.put(`requests/${String(req.id)}.done.json`, { schema_version: 1, id: req.id, ok: true, result, at: new Date().toISOString() });
  const thumbBtn = (dlg: any, vis: string) => dlg.locator(`[data-thumbs="${vis}"] button[data-act="thumbs"]`);
  const grid = (dlg: any, vis: string) => dlg.locator(`[data-thumb-grid="${vis}"]`);
  const tile = (dlg: any, vis: string, idx: number) => dlg.locator(`[data-thumb-grid="${vis}"] button.thumb[data-idx="${idx}"]`);
  const imgs = (dlg: any, vis: string): Promise<number> => dlg.locator(`[data-thumb-grid="${vis}"] img`).count();
  /** A car's picks as the screen shows them: the tiles by their number, and the one marked 대표. */
  const picked = (dlg: any, vis: string): Promise<{ order: number[]; cover: number[] }> =>
    grid(dlg, vis).evaluate((g: Element) => {
      const on = Array.from(g.querySelectorAll('button.thumb[aria-pressed="true"]'));
      const order = on.map((t) => [Number(t.querySelector(".ord")!.textContent), Number(t.getAttribute("data-idx"))] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      const cover = Array.from(g.querySelectorAll("button.thumb")).filter((t) => !(t.querySelector(".cover") as HTMLElement).hidden).map((t) => Number(t.getAttribute("data-idx")));
      return { order, cover };
    });
  /** Reads through Code.gs of the packs (thumbs/<job>/<VIS>/<k>.json) and of the jobs' state files. */
  const packReads = () => gcs.log.filter((l) => l.path.includes("/o/thumbs%2F")).length;
  const jobReads = () => gcs.log.filter((l) => l.path.includes("/o/state%2Fthumbs%2F")).length;
  const kindReqs = (kind: string) => screenReqs().filter((r) => r.kind === kind);
  /** photo_picks.json's entry for a STUDIO_PICKS the VM took: answered with every photo extracted unless `over` says otherwise. */
  const pickEntry = (req: Record<string, unknown>, over: Partial<PhotoPick> = {}): PhotoPick => ({
    request: String(req.id), customer_id: String(req.customer_id), dispatch_id: typeof req.dispatch_id === "string" ? req.dispatch_id : null, requested_at: FIXTURE_NOW.toISOString(),
    sent: true, error: null, answered_at: new Date(FIXTURE_NOW.getTime() + 5_000).toISOString(), collector_error: null, used_at: null,
    vehicles: (req.picks as Array<{ vis: string; job: string; idx?: number[]; all?: boolean }>).map((p) => ({ ...p, idx: p.idx ?? [], total: p.idx?.length ?? 0, extracted: p.idx?.length ?? 0, failed: 0 })),
    missing: [], ...over,
  });
  /** No markup ran in the dialog, and every image in it is a data:image/jpeg of a JPEG. */
  const dialogSafe = (page: any) =>
    page.evaluate(() => ({
      xss: (window as unknown as Record<string, unknown>).__xss ?? null,
      tags: document.querySelectorAll("dialog script, dialog b").length,
      imgs: Array.from(document.querySelectorAll("dialog img")).every((i) => (i.getAttribute("src") ?? "").startsWith("data:image/jpeg;base64,/9j/")),
    }));

  it("kit 0.12.4 thumbnails at 390 px: [썸네일 ▾] sends STUDIO_THUMBS (the car and the other ticked cars with thumbnails); the job's tiles by lot from its packs one at a time - grey until shown, 3 a row; one car open (a closed car's images let go, read again on opening); picks in order with 대표, one lot per car (asked), 24 per car; ② [고른 사진 저장] = STUDIO_PICKS with the job and the order only, its progress per car; ③ carries picks_request; never rebuilt, no sideways scroll", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    offer.items = [...offer.items, { ...first, no: 5, vis: "HA000005", house: "K Car · 1004회 · 1005" }, { ...first, no: 6, vis: "MS000006", house: "K Car · 1004회 · 1006" }];
    seed(gcs, { ...st, photo_info: photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON), photo_picks: photoPicksFile() });
    const { page, problems } = await open(390);
    try {
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      const dlg = photoDialog(page);
      // review D13: KOLON needs STUDIO 0.3.1; D10: customer pages of several customers go side by side (no refusal promised)
      expect(await dlg.locator('[data-studio-note="photos"]').textContent()).toContain("KOLON 은 STUDIO 0.3.1 부터 — 그 전 STUDIO 는 KOLON 폴더 요청을 거절하고 VIS 요청의 KOLON 차량은 빠짐");
      const siteNote = await dlg.locator('[data-studio-note="site"]').textContent();
      expect(siteNote).toContain("고객 페이지는 고객마다 따로 만들어져 여러 고객의 요청이 함께 진행될 수 있습니다(공개 홍보 사이트 시안만 사이트 하나에 한 번에 하나)");
      expect(siteNote).not.toContain("거절");
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(1);
      const r1 = screenReqs()[0]!;
      // nothing to show before ① is answered
      expect(await dlg.locator("[data-thumbs]:not([hidden])").count()).toBe(0);
      expect(await dlg.locator("[data-picks]").isHidden()).toBe(true);
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, [
        photoVehicle("LA123456", { lots: [{ site: "kcar", photos: 26 }, { site: "kcar", photos: 2 }] }),
        photoVehicle("KB000003", { site: "kolon", lots: [{ site: "kolon", photos: 3 }] }),
        photoVehicle("GL000004", { site: "glovis", lots: [], auction: { sourcePhotos: 18, extracted: false, extractedPhotos: 0, extractedOn: null }, usable: { required: 0, notRequired: 0 } }),
        photoVehicle("HA000005", { lots: [{ site: "kcar", photos: 4 }] }),
      ], ["MS000006"], { thumbs_supported: true })], true, FIXTURE_NOW, null, THUMBS_ON));
      answer(r1);
      await thumbBtn(dlg, "LA123456").waitFor({ timeout: 8000 });
      expect(await dlg.locator('[data-thumb-lots="LA123456"]').textContent()).toBe("K Car 26장 · K Car 2장");
      expect(await dlg.locator('[data-thumb-lots="KB000003"]').textContent()).toBe("KOLON 3장");
      expect(await thumbBtn(dlg, "LA123456").textContent()).toBe("썸네일 ▾");
      // no lot for a car: said, no button; a car the collector does not know has no thumbnail part; nothing is off
      expect(await thumbBtn(dlg, "GL000004").isHidden()).toBe(true);
      expect(await dlg.locator('[data-thumb-why="GL000004"]').textContent()).toBe(THUMB_NONE);
      expect(await dlg.locator('[data-thumbs="MS000006"]').isHidden()).toBe(true);
      expect(await dlg.locator("[data-thumbs-off]").isHidden()).toBe(true);
      // review D2: nothing to pick from for that car - the note says to extract on the collector, not to pick
      expect(await dlg.locator('[data-photo-note="GL000004"]').textContent()).toBe(PHOTO_NOTE);
      // ② is there, off until a photo is picked
      const savePicks = dlg.locator('button[data-act="picks-save"]');
      expect(await savePicks.isVisible()).toBe(true);
      expect(await savePicks.isDisabled()).toBe(true);
      expect(await savePicks.getAttribute("title")).toBe("썸네일에서 사진을 고르세요 (고른 차량의 사진만 저장합니다)");
      expect(await ticks(dlg)).toEqual({ LA123456: true, KB000003: true, GL000004: false, HA000005: true, MS000006: false });
      await page.evaluate(() => ((document.querySelector("[data-studio-lots]") as unknown as Record<string, number>).__kept = 1));

      // [썸네일 ▾] on LA123456: STUDIO_THUMBS with it and the other ticked cars with thumbnails
      await thumbBtn(dlg, "LA123456").click();
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(2);
      const r2 = screenReqs()[1]!;
      expect(reqKeys(r2)).toEqual(["customer_id", "dispatch_id", "kind", "vis"]);
      expect(r2).toMatchObject({ kind: "STUDIO_THUMBS", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["LA123456", "KB000003", "HA000005"] });
      expect(await thumbBtn(dlg, "LA123456").textContent()).toBe("썸네일 ▴");
      expect(await dlg.locator('[data-thumb-status="LA123456"]').textContent()).toMatch(/^(썸네일 요청 보내는 중…|VM 처리 대기 — 썸네일 작업 \(\d+초\))$/u);
      await page.evaluate(() => ((document.querySelector('[data-thumb-grid="LA123456"]') as unknown as Record<string, number>).__kept = 2));
      // the VM's job: LA123456's two lots (the second still being fetched), KOLON's photos pending at the collector, HA000005's four
      const la = jobVehicle("LA123456", [{ site: "kcar", idx: range(1, 26) }, { site: "kcar", idx: [27, 28] }], { states: { 25: "queued", 26: "queued", 27: "queued", 28: "queued" }, ready: [1, 2] });
      const kb = jobVehicle("KB000003", [{ site: "kolon", idx: [1, 2, 3] }], { states: { 1: "pending", 2: "pending", 3: "pending" } });
      const ha = jobVehicle("HA000005", [{ site: "kcar", idx: [1, 2, 3, 4] }]);
      gcs.put(`state/thumbs/${JOB_A}.json`, thumbJobFile(JOB_A, [la, kb, ha], { state: "fetch" }));
      putPacks(gcs, JOB_A, la, [1, 2]);
      putPacks(gcs, JOB_A, kb);
      putPacks(gcs, JOB_A, ha);
      doneWith(r2, `state/thumbs/${JOB_A}.json`);
      await expect.poll(() => imgs(dlg, "LA123456"), { timeout: 10_000 }).toBe(24);
      // kit 0.12.5: the older lot says it is an older round - its photos can be picked too (one lot per car)
      expect(await grid(dlg, "LA123456").locator(".thumb-lot-head").allTextContents()).toEqual(["출품 1 · K Car · 26장", "출품 2 · K Car · 2장 · 이전 회차"]);
      expect(await tile(dlg, "LA123456", 1).getAttribute("data-shown")).toBe("");
      expect(await tile(dlg, "LA123456", 25).getAttribute("class")).toBe("thumb ph");
      expect(await tile(dlg, "LA123456", 25).textContent()).toBe("받는 중");
      expect(await dlg.locator('[data-thumb-status="LA123456"]').textContent()).toBe("썸네일 받는 중 24/28장");
      // images only as data:image/jpeg of the pack's checked base64; 3 a row on a phone
      expect(await grid(dlg, "LA123456").locator("img").first().getAttribute("src")).toBe(`data:image/jpeg;base64,${tinyJpeg(1)}`);
      expect(await grid(dlg, "LA123456").locator(".thumb-tiles").first().evaluate((e: Element) => getComputedStyle(e).gridTemplateColumns.split(" ").length)).toBe(3);
      // the next read (every 3 s): the rest of the second lot, one photo of it expired
      const la2 = jobVehicle("LA123456", [{ site: "kcar", idx: range(1, 26) }, { site: "kcar", idx: [27, 28] }], { states: { 28: "expired" } });
      gcs.put(`state/thumbs/${JOB_A}.json`, thumbJobFile(JOB_A, [la2, kb, ha]));
      putPacks(gcs, JOB_A, la2, [3]);
      await expect.poll(() => imgs(dlg, "LA123456"), { timeout: 10_000 }).toBe(27);
      expect(await tile(dlg, "LA123456", 28).textContent()).toBe("만료");
      expect(await dlg.locator('[data-thumb-status="LA123456"]').textContent()).toBe("썸네일 27장");
      // one pack at a time, the open car's only
      expect(packReads()).toBe(3);

      // picks: the order pressed is the page's order, the first is 대표; pressed again it is let go
      for (const i of [3, 1, 2]) await tile(dlg, "LA123456", i).click();
      expect(await picked(dlg, "LA123456")).toEqual({ order: [3, 1, 2], cover: [3] });
      expect(await dlg.locator('[data-pick-count="LA123456"]').textContent()).toBe("고른 사진 3/24장");
      await tile(dlg, "LA123456", 1).click();
      expect(await picked(dlg, "LA123456")).toEqual({ order: [3, 2], cover: [3] });
      await tile(dlg, "LA123456", 3).click();
      expect(await picked(dlg, "LA123456")).toEqual({ order: [2], cover: [2] });
      // an expired photo cannot be picked
      await tile(dlg, "LA123456", 28).click();
      expect(await picked(dlg, "LA123456")).toEqual({ order: [2], cover: [2] });
      // kit 0.12.5: another lot of the same car (출품 2, an older round) - asked first: kept, then switched, then back
      const ask = dlg.locator('[data-pick-ask="LA123456"]');
      await tile(dlg, "LA123456", 27).click();
      expect(await ask.locator("span").textContent()).toBe("한 차량은 한 출품(회차)의 사진만 고를 수 있습니다 — 출품 1에서 고른 1장을 지우고 출품 2에서 고를까요?");
      expect(await ask.locator("button").allTextContents()).toEqual(["지우고 고르기", "그대로 두기"]);
      expect(await picked(dlg, "LA123456")).toEqual({ order: [2], cover: [2] });
      await ask.locator('button[data-act="pick-keep"]').click();
      expect(await ask.isHidden()).toBe(true);
      expect(await picked(dlg, "LA123456")).toEqual({ order: [2], cover: [2] });
      expect(await tile(dlg, "LA123456", 27).getAttribute("aria-pressed")).toBe("false");
      await tile(dlg, "LA123456", 27).click();
      await ask.locator('button[data-act="pick-switch"]').click();
      expect(await ask.isHidden()).toBe(true);
      expect(await picked(dlg, "LA123456")).toEqual({ order: [27], cover: [27] });
      expect(await dlg.locator('[data-pick-count="LA123456"]').textContent()).toBe("고른 사진 1/24장");
      // back to 출품 1: asked again (출품 2 → 출품 1)
      await tile(dlg, "LA123456", 1).click();
      expect(await ask.locator("span").textContent()).toBe("한 차량은 한 출품(회차)의 사진만 고를 수 있습니다 — 출품 2에서 고른 1장을 지우고 출품 1에서 고를까요?");
      await ask.locator('button[data-act="pick-switch"]').click();
      expect(await picked(dlg, "LA123456")).toEqual({ order: [1], cover: [1] });
      // 24 a car
      for (let i = 2; i <= 24; i += 1) await tile(dlg, "LA123456", i).click();
      expect(await picked(dlg, "LA123456")).toEqual({ order: range(1, 24), cover: [1] });
      await tile(dlg, "LA123456", 25).click();
      expect(await ask.textContent()).toBe("한 차량은 24장까지 고릅니다");
      expect((await picked(dlg, "LA123456")).order).toHaveLength(24);
      expect(await dlg.locator('[data-pick-count="LA123456"]').textContent()).toBe("고른 사진 24/24장");

      // one car open: HA000005 opens, LA123456 closes and lets its images go (its picks stay)
      await thumbBtn(dlg, "HA000005").click();
      expect(await grid(dlg, "LA123456").isHidden()).toBe(true);
      expect(await imgs(dlg, "LA123456")).toBe(0);
      expect(await thumbBtn(dlg, "LA123456").textContent()).toBe("썸네일 ▾");
      await expect.poll(() => imgs(dlg, "HA000005"), { timeout: 5000 }).toBe(4);
      for (const i of [2, 1]) await tile(dlg, "HA000005", i).click();
      // KOLON's photos are still pending at the collector: the car says so without opening, its tiles too - its own
      // [썸네일 ▾] would ask again (review D2); pending only: no [원본 받기] (D3 is for thumbnails past their keeping)
      expect(await dlg.locator('[data-thumb-why="KB000003"]').textContent()).toBe(THUMB_PENDING);
      expect(await grid(dlg, "KB000003").locator("button.thumb").allTextContents()).toEqual(["준비 중", "준비 중", "준비 중"]);
      expect(await grid(dlg, "KB000003").locator(".thumb-lot-head").allTextContents()).toEqual(["출품 1 · KOLON · 3장"]);
      expect(await dlg.locator('[data-thumbs="KB000003"] button[data-act="pick-all"]').isHidden()).toBe(true);
      // LA123456 again: HA000005 closes and lets its images go; LA123456's packs read again, its 24 picks as they were
      const before = packReads();
      await thumbBtn(dlg, "LA123456").click();
      expect(await imgs(dlg, "HA000005")).toBe(0);
      await expect.poll(() => imgs(dlg, "LA123456"), { timeout: 10_000 }).toBe(27);
      expect(packReads() - before).toBe(3);
      expect(await picked(dlg, "LA123456")).toEqual({ order: range(1, 24), cover: [1] });

      // ② [고른 사진 저장]: the ticked cars' picks - the job and the order, nothing else
      expect(await savePicks.isDisabled()).toBe(false);
      await savePicks.click();
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(3);
      const r3 = screenReqs()[2]!;
      expect(reqKeys(r3)).toEqual(["customer_id", "dispatch_id", "kind", "picks"]);
      expect(r3).toMatchObject({ kind: "STUDIO_PICKS", customer_id: "cus-1", dispatch_id: "dsp-0001" });
      expect(r3.picks).toEqual([{ vis: "LA123456", job: JOB_A, idx: range(1, 24) }, { vis: "HA000005", job: JOB_A, idx: [2, 1] }]);
      expect(JSON.stringify(r3)).not.toMatch(/data:|base64|\|/u);
      const ps = dlg.locator("[data-picks-status]");
      expect(await ps.textContent()).toMatch(/^(저장 요청 보내는 중…|VM 처리 대기 — 고른 사진 저장)$/u);
      expect(await savePicks.isDisabled()).toBe(true);
      // the VM sent photos.extract; the collector extracts, then answers (photos.extracted)
      answer(r3);
      gcs.put("state/photo_picks.json", photoPicksFile([pickEntry(r3, { answered_at: null })]));
      await expect.poll(() => ps.textContent(), { timeout: 10_000 }).toMatch(/^저장 중 \(\d+초\)$/u);
      expect(await ps.getAttribute("class")).toBe("status wait");
      // review D6: the collector's total is the lot's whole photo list (26 · 4), the screen counts out of the photos picked
      gcs.put("state/photo_picks.json", photoPicksFile([pickEntry(r3, {
        vehicles: [{ vis: "LA123456", job: JOB_A, idx: range(1, 24), picked: 24, total: 26, extracted: 24, failed: 0 }, { vis: "HA000005", job: JOB_A, idx: [2, 1], picked: 2, total: 4, extracted: 1, failed: 1 }],
      })]));
      await expect.poll(() => ps.textContent(), { timeout: 10_000 }).toBe("저장됨 — 수집기 답 10-11 12:00");
      expect(await ps.getAttribute("class")).toBe("status ok");
      expect(await dlg.locator('[data-pick-line="LA123456"]').textContent()).toBe("저장됨 — 추출 24/24장");
      expect(await dlg.locator('[data-pick-line="HA000005"]').textContent()).toBe("저장됨 — 추출 1/2장 · 실패 1장");
      expect(await dlg.locator('[data-pick-line="KB000003"]').isHidden()).toBe(true);
      // refreshed in place all along: the list and the grid drawn on open
      expect(await page.evaluate(() => (document.querySelector("[data-studio-lots]") as unknown as Record<string, number>).__kept)).toBe(1);
      expect(await page.evaluate(() => (document.querySelector('[data-thumb-grid="LA123456"]') as unknown as Record<string, number>).__kept)).toBe(2);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await page.evaluate(() => { const d = document.querySelector("dialog#dlg")!; return d.scrollWidth <= d.clientWidth; })).toBe(true);
      expect(await dialogSafe(page)).toEqual({ xss: null, tags: 0, imgs: true });
      // ③ [요청] with the saved picks
      await dlg.locator('button[data-act="studio-save"]').click();
      await page.locator('article[data-dispatch="dsp-0001"] .status.wait', { hasText: "사진 페이지 요청" }).waitFor();
      const r4 = lastReq();
      expect(reqKeys(r4)).toEqual(["customer_id", "dispatch_id", "kind", "picks_request", "vis"]);
      expect(r4).toMatchObject({ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["LA123456", "KB000003", "HA000005"], picks_request: r3.id });
      expect(await page.locator("dialog#dlg").evaluate((d: HTMLDialogElement) => d.open)).toBe(false);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.4 thumbnails, the hard cases: 10 cars a request and 5 requests a dialog; a refused request, a failed job, a pack that is not a JPEG or not there ('불러오지 못함 — 다시', read again on a press) - markup as text; a save refused, not sent, failed at the collector, answered with an unknown token, changed after, unanswered for 30 minutes; ③ with unsaved picks asks once, then goes without them", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    const cars = Array.from({ length: 12 }, (_, i) => `TA${String(100001 + i)}`);
    offer.items = cars.map((vis, i) => ({ ...first, no: i + 1, vis, house: `K Car · 1004회 · ${2001 + i}` }));
    seed(gcs, { ...st, photo_info: photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON), photo_picks: photoPicksFile() });
    const { page, problems } = await open(1440);
    try {
      const dlg = photoDialog(page);
      const status = (vis: string) => dlg.locator(`[data-thumb-status="${vis}"]`);
      let asked = 0;
      const askPhotos = async () => {
        await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
        await expect.poll(() => kindReqs("STUDIO_PHOTOS").length, { timeout: 5000 }).toBe(++asked);
        const r = kindReqs("STUDIO_PHOTOS").at(-1)!;
        gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r, cars.map((v) => photoVehicle(v, { lots: [{ site: "kcar", photos: 2 }] })), [], { thumbs_supported: true })], true, FIXTURE_NOW, null, THUMBS_ON));
        answer(r);
        await thumbBtn(dlg, cars[0]!).waitFor({ timeout: 8000 });
      };
      const xss = `<img src=x onerror="window.__xss=21">`;
      await askPhotos();
      // 10 cars a request: the car pressed and the next nine ticked
      await thumbBtn(dlg, cars[0]!).click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(1);
      expect(kindReqs("STUDIO_THUMBS")[0]!.vis).toEqual(cars.slice(0, 10));
      // refused by the VM: its words as text on each car of the request
      answer(kindReqs("STUDIO_THUMBS")[0]!, false, `썸네일 요청이 너무 많습니다 — 잠시 뒤 다시 ${xss}`);
      await expect.poll(() => status(cars[3]!).textContent(), { timeout: 5000 }).toBe(`실패: 썸네일 요청이 너무 많습니다 — 잠시 뒤 다시 ${xss}`);
      expect(await status(cars[3]!).getAttribute("class")).toBe("thumb-status bad");
      expect(await status(cars[11]!).isHidden()).toBe(true);
      // another car: the car pressed first, then only the ticked ones with no job yet - a refused car is asked again from its
      // own button only (review D15)
      await thumbBtn(dlg, cars[11]!).click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(2);
      const t2 = kindReqs("STUDIO_THUMBS")[1]!;
      expect(t2.vis).toEqual([cars[11], cars[10]]);
      expect(await status(cars[3]!).textContent()).toBe(`실패: 썸네일 요청이 너무 많습니다 — 잠시 뒤 다시 ${xss}`);
      // the job failed on the VM: its error as text
      gcs.put(`state/thumbs/${JOB_B}.json`, thumbJobFile(JOB_B, [], { state: "failed", error: `시간 초과 — 대화 상자를 다시 여세요 ${xss}` }));
      doneWith(t2, `state/thumbs/${JOB_B}.json`);
      await expect.poll(() => status(cars[11]!).textContent(), { timeout: 10_000 }).toBe(`썸네일을 받지 못했습니다 — 시간 초과 — 대화 상자를 다시 여세요 ${xss}`);
      // three more, refused (the refused car alone, from its own button): then a sixth in the same dialog is not sent - the
      // car asked again is open, so its [썸네일 ▴] closes it first and asks nothing (review E7)
      for (let i = 3; i <= 5; i += 1) {
        if (i > 3) {
          expect(await thumbBtn(dlg, cars[0]!).textContent()).toBe("썸네일 ▴");
          await thumbBtn(dlg, cars[0]!).click();
          expect(await thumbBtn(dlg, cars[0]!).textContent()).toBe("썸네일 ▾");
          expect(kindReqs("STUDIO_THUMBS")).toHaveLength(i - 1);
        }
        await thumbBtn(dlg, cars[0]!).click();
        await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(i);
        expect(kindReqs("STUDIO_THUMBS")[i - 1]!.vis).toEqual([cars[0]]);
        answer(kindReqs("STUDIO_THUMBS")[i - 1]!, false, `거절 ${i}`);
        await expect.poll(() => status(cars[0]!).textContent(), { timeout: 5000 }).toBe(`실패: 거절 ${i}`);
      }
      await thumbBtn(dlg, cars[0]!).click();
      expect(await thumbBtn(dlg, cars[0]!).textContent()).toBe("썸네일 ▾");
      await thumbBtn(dlg, cars[0]!).click();
      expect(await status(cars[0]!).textContent()).toBe("썸네일 요청은 대화 상자를 한 번 열 때 5번까지입니다 — 대화 상자를 다시 여세요");
      await page.waitForTimeout(300);
      expect(kindReqs("STUDIO_THUMBS")).toHaveLength(5);
      expect(await dialogSafe(page)).toEqual({ xss: null, tags: 0, imgs: true });
      await dlg.locator(".dlg-foot button.ghost").click();

      // opened again: a job whose first pack is not what the VM writes (markup for data, PNG bytes) and a car whose pack is not there
      await askPhotos();
      await thumbBtn(dlg, cars[0]!).click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(6);
      const v1 = jobVehicle(cars[0]!, [{ site: "kcar", idx: [1, 2] }]);
      const v2 = jobVehicle(cars[1]!, [{ site: "glovis", idx: [1] }]);
      gcs.put(`state/thumbs/${JOB_C}.json`, thumbJobFile(JOB_C, [v1, v2]));
      gcs.put(`thumbs/${JOB_C}/${cars[0]}/1.json`, { v: 1, job: JOB_C, vis: cars[0], k: 1, photos: [
        { idx: 1, lot_no: 1, data: `"><img src=x onerror="window.__xss=22">` }, { idx: 2, lot_no: 1, data: Buffer.from("\x89PNG\r\n\x1a\n0000").toString("base64") }] });
      doneWith(kindReqs("STUDIO_THUMBS")[5]!, `state/thumbs/${JOB_C}.json`);
      await expect.poll(() => tile(dlg, cars[0]!, 1).textContent(), { timeout: 10_000 }).toBe("불러오지 못함 — 다시");
      expect(await tile(dlg, cars[0]!, 2).textContent()).toBe("불러오지 못함 — 다시");
      expect(await tile(dlg, cars[0]!, 2).getAttribute("class")).toBe("thumb fail");
      expect(await imgs(dlg, cars[0]!)).toBe(0);
      // a press reads the pack again - now as the VM writes it
      putPacks(gcs, JOB_C, v1);
      const before = packReads();
      await tile(dlg, cars[0]!, 2).click();
      await expect.poll(() => imgs(dlg, cars[0]!), { timeout: 5000 }).toBe(2);
      expect(packReads() - before).toBe(1);
      // the other car's pack is not there (404)
      await thumbBtn(dlg, cars[1]!).click();
      await expect.poll(() => tile(dlg, cars[1]!, 1).textContent(), { timeout: 5000 }).toBe("불러오지 못함 — 다시");
      expect(await grid(dlg, cars[1]!).locator(".thumb-lot-head").textContent()).toBe("출품 1 · 오토벨 · 1장");
      // the cars of the request the job has nothing for
      expect(await dlg.locator(`[data-thumb-why="${cars[5]}"]`).textContent()).toBe("수집기 자료에 없음");
      expect(await dialogSafe(page)).toEqual({ xss: null, tags: 0, imgs: true });

      // ② saves that do not work out
      await thumbBtn(dlg, cars[0]!).click();
      await expect.poll(() => imgs(dlg, cars[0]!), { timeout: 5000 }).toBe(2);
      await tile(dlg, cars[0]!, 2).click();
      const savePicks = dlg.locator('button[data-act="picks-save"]');
      const ps = dlg.locator("[data-picks-status]");
      const save = async (n: number) => {
        await savePicks.click();
        await expect.poll(() => kindReqs("STUDIO_PICKS").length, { timeout: 5000 }).toBe(n);
        return kindReqs("STUDIO_PICKS")[n - 1]!;
      };
      // refused by the VM (its words as text)
      const p1 = await save(1);
      expect(p1.picks).toEqual([{ vis: cars[0], job: JOB_C, idx: [2] }]);
      answer(p1, false, `썸네일이 만료되었습니다 — 대화 상자를 다시 열어 주세요 ${xss}`);
      await expect.poll(() => ps.textContent(), { timeout: 5000 }).toBe(`실패: 썸네일이 만료되었습니다 — 대화 상자를 다시 열어 주세요 ${xss}`);
      expect(await ps.getAttribute("class")).toBe("status fail");
      // taken, but photos.extract could not be sent
      const p2 = await save(2);
      gcs.put("state/photo_picks.json", photoPicksFile([pickEntry(p2, { sent: false, error: `MQ 에 보내지 못했습니다 ${xss}`, answered_at: null })]));
      answer(p2);
      await expect.poll(() => ps.textContent(), { timeout: 10_000 }).toBe(`실패: MQ 에 보내지 못했습니다 ${xss}`);
      // the collector found nothing (bad-ref)
      const p3 = await save(3);
      // (a VM without `picked`: out of the idx sent - total is the lot's whole count, review D6)
      gcs.put("state/photo_picks.json", photoPicksFile([pickEntry(p3, { collector_error: "bad-ref", vehicles: [{ vis: cars[0]!, job: JOB_C, idx: [2], total: 2, extracted: 0, failed: 1 }] })]));
      answer(p3);
      await expect.poll(() => ps.textContent(), { timeout: 10_000 }).toBe("고른 사진 저장이 실패했습니다 — 다시 고르고 저장하세요 (수집기가 출품 · 사진을 찾지 못했습니다)");
      expect(await dlg.locator(`[data-pick-line="${cars[0]}"]`).textContent()).toBe("저장 안 됨 — 추출 0/1장 · 실패 1장");
      expect(await dlg.locator(`[data-pick-line="${cars[0]}"]`).getAttribute("class")).toBe("pick-line bad");
      // ③ after the failed save: says it failed (review D14), not 'not saved yet'
      const studioSave = dlg.locator('button[data-act="studio-save"]');
      await studioSave.click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe(PICKS_SAVE_FAILED);
      expect(await page.locator("dialog#dlg").evaluate((d: HTMLDialogElement) => d.open)).toBe(true);
      // saved, with a token the screen does not know (shown as it is) and a car the collector has nothing for
      const p4 = await save(4);
      gcs.put("state/photo_picks.json", photoPicksFile([pickEntry(p4, { collector_error: xss, missing: [cars[9]!] })]));
      answer(p4);
      await expect.poll(() => ps.textContent(), { timeout: 10_000 }).toBe(`저장됨 — 수집기 답 10-11 12:00 · ${xss}`);
      expect(await dlg.locator(`[data-pick-line="${cars[0]}"]`).textContent()).toBe("저장됨 — 추출 1/1장");
      expect(await dlg.locator(`[data-pick-line="${cars[9]}"]`).textContent()).toBe("저장 안 됨 — 수집기 자료에 없음");
      // changed after the save: said; ③ asks first
      await tile(dlg, cars[0]!, 1).click();
      expect(await ps.textContent()).toBe(`저장됨 — 수집기 답 10-11 12:00 · ${xss} · 그 뒤 고른 사진이 바뀌었습니다 — 다시 저장하세요`);
      await studioSave.click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe(PICKS_UNSAVED);
      expect(await page.locator("dialog#dlg").evaluate((d: HTMLDialogElement) => d.open)).toBe(true);
      // saved again, never answered: 30 minutes later '저장 답 없음'
      const p5 = await save(5);
      expect(p5.picks).toEqual([{ vis: cars[0], job: JOB_C, idx: [2, 1] }]);
      answer(p5);
      await expect.poll(() => ps.textContent(), { timeout: 10_000 }).toMatch(/^저장 중 \(\d+초\)$/u);
      await page.clock.fastForward(1_801_000);
      await expect.poll(() => ps.textContent(), { timeout: 5000 }).toBe("저장 답 없음 — 수집기 출품 리스트 확인");
      // ③: the save timed out - said once more (D14), then it goes without the picks
      await studioSave.click();
      expect(await dlg.locator("#dlgErr").textContent()).toBe(PICKS_SAVE_FAILED);
      await studioSave.click();
      await page.locator('article[data-dispatch="dsp-0001"] .status.wait', { hasText: "사진 페이지 요청" }).waitFor();
      const req = lastReq();
      expect(reqKeys(req)).toEqual(["customer_id", "dispatch_id", "kind", "vis"]);
      expect(req).toMatchObject({ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: cars });
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.4 review D2 · D3 · D15: a car past D+2 (its lot listed, no thumbnail kept) gets [썸네일 ▾] when it has extracted originals or auction photos - a car with no lot does not and is told to extract; the newest lot's thumbnails past their keeping → [원본 받기] = STUDIO_PICKS {vis, job, all: true} at once with the other picks, saved '원본 추출 n/t장', ③ carries it; a car with nothing to show asks again from its own button; another car's [썸네일 ▾] leaves a failed car and its picks alone", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    const cars = ["PA000001", "PB000002", "PC000003", "PD000004", "PE000005"];
    offer.items = cars.map((vis, i) => ({ ...first, no: i + 1, vis, house: `K Car · 1004회 · ${3001 + i}` }));
    seed(gcs, { ...st, photo_info: photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON), photo_picks: photoPicksFile() });
    const { page, problems } = await open(390);
    try {
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      const dlg = photoDialog(page);
      await expect.poll(() => kindReqs("STUDIO_PHOTOS").length, { timeout: 5000 }).toBe(1);
      const r1 = kindReqs("STUDIO_PHOTOS")[0]!;
      const notExtracted = { sourcePhotos: 18, extracted: false, extractedPhotos: 0, extractedOn: null };
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, [
        // past D+2: nothing in the thumbs store for its lot, the originals extracted
        photoVehicle("PA000001", { lots: [{ site: "kcar", photos: 0 }] }),
        // past D+2, not extracted: the auction house's photos are listed
        photoVehicle("PB000002", { site: "glovis", lots: [{ site: "glovis", photos: 0 }], auction: notExtracted }),
        // no lot of the car on the collector
        photoVehicle("PC000003", { lots: [], auction: notExtracted }),
        photoVehicle("PD000004", { lots: [{ site: "kcar", photos: 2 }] }),
        // not ticked by default (no photo for a page yet)
        photoVehicle("PE000005", { lots: [{ site: "kcar", photos: 2 }], usable: { required: 0, notRequired: 0 } }),
      ], [], { thumbs_supported: true })], true, FIXTURE_NOW, null, THUMBS_ON));
      answer(r1);
      await thumbBtn(dlg, "PA000001").waitFor({ timeout: 8000 });
      expect(await thumbBtn(dlg, "PB000002").isVisible()).toBe(true);
      expect(await dlg.locator('[data-thumb-lots="PA000001"]').textContent()).toBe("K Car 보관 썸네일 없음");
      expect(await dlg.locator('[data-thumb-lots="PB000002"]').textContent()).toBe("오토벨 보관 썸네일 없음");
      expect(await dlg.locator('[data-photo-note="PA000001"]').isHidden()).toBe(true);
      expect(await dlg.locator('[data-photo-note="PB000002"]').textContent()).toBe(PHOTO_NOTE_PICK);
      expect(await thumbBtn(dlg, "PC000003").isHidden()).toBe(true);
      expect(await dlg.locator('[data-thumb-why="PC000003"]').textContent()).toBe(THUMB_NONE);
      expect(await dlg.locator('[data-photo-note="PC000003"]').textContent()).toBe(PHOTO_NOTE);
      expect(await ticks(dlg)).toEqual({ PA000001: true, PB000002: true, PC000003: true, PD000004: true, PE000005: false });

      // [썸네일 ▾] on PA000001: with the other ticked cars that can show photos (not PC000003; PE000005 is not ticked)
      await thumbBtn(dlg, "PA000001").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(1);
      const t1 = kindReqs("STUDIO_THUMBS")[0]!;
      expect(t1.vis).toEqual(["PA000001", "PB000002", "PD000004"]);
      // X5 serves PA000001's extracted originals and answers per photo for the others: PB000002 expired, PD000004 pending
      const pa = jobVehicle("PA000001", [{ site: "kcar", idx: [1, 2, 3] }]);
      const pb = jobVehicle("PB000002", [{ site: "glovis", idx: [1, 2, 3] }], { states: { 1: "expired", 2: "expired", 3: "expired" } });
      const pd = jobVehicle("PD000004", [{ site: "kcar", idx: [1, 2] }], { states: { 1: "pending", 2: "pending" } });
      gcs.put(`state/thumbs/${JOB_A}.json`, thumbJobFile(JOB_A, [pa, pb, pd]));
      for (const v of [pa, pb, pd]) putPacks(gcs, JOB_A, v);
      doneWith(t1, `state/thumbs/${JOB_A}.json`);
      await expect.poll(() => imgs(dlg, "PA000001"), { timeout: 10_000 }).toBe(3);
      const allBtn = (vis: string) => dlg.locator(`[data-thumbs="${vis}"] button[data-act="pick-all"]`);
      await expect.poll(() => dlg.locator('[data-thumb-why="PB000002"]').textContent(), { timeout: 5000 }).toBe(THUMB_EXPIRED);
      expect(await allBtn("PB000002").isVisible()).toBe(true);
      expect(await allBtn("PB000002").textContent()).toBe("원본 받기");
      // pending only: wait and ask again - no [원본 받기]; nor for a car with photos shown
      expect(await dlg.locator('[data-thumb-why="PD000004"]').textContent()).toBe(THUMB_PENDING);
      expect(await allBtn("PD000004").isHidden()).toBe(true);
      expect(await allBtn("PA000001").isHidden()).toBe(true);
      // never [사진 추출] advice under a car's thumbnails
      for (const t of await dlg.locator("[data-thumb-why]:not([hidden])").allTextContents()) expect(t).not.toContain("[사진 추출]");

      // D2: a car with nothing to show asks again from its own button - alone (the other ticked cars are in a job)
      await thumbBtn(dlg, "PD000004").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(2);
      const t2 = kindReqs("STUDIO_THUMBS")[1]!;
      expect(t2.vis).toEqual(["PD000004"]);
      // that job fails part way: the photos it got are shown and can be picked
      const pd2 = jobVehicle("PD000004", [{ site: "kcar", idx: [1, 2] }]);
      const X5_DOWN = "X5 에 연결하지 못했습니다 — 잠시 뒤 대화 상자를 다시 여세요";
      gcs.put(`state/thumbs/${JOB_B}.json`, thumbJobFile(JOB_B, [pd2], { state: "failed", error: X5_DOWN }));
      putPacks(gcs, JOB_B, pd2);
      doneWith(t2, `state/thumbs/${JOB_B}.json`);
      await expect.poll(() => imgs(dlg, "PD000004"), { timeout: 10_000 }).toBe(2);
      expect(await dlg.locator('[data-thumb-status="PD000004"]').textContent()).toBe(`썸네일을 받지 못했습니다 — ${X5_DOWN}`);
      await tile(dlg, "PD000004", 2).click();
      expect(await dlg.locator('[data-pick-count="PD000004"]').textContent()).toBe("고른 사진 1/24장");
      // D15: another car's [썸네일 ▾] asks for that car only - the failed car keeps its job, photos and pick
      await thumbBtn(dlg, "PE000005").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(3);
      expect(kindReqs("STUDIO_THUMBS")[2]!.vis).toEqual(["PE000005"]);
      expect(await dlg.locator('[data-pick-count="PD000004"]').textContent()).toBe("고른 사진 1/24장");
      expect(await dlg.locator('[data-thumb-status="PD000004"]').textContent()).toBe(`썸네일을 받지 못했습니다 — ${X5_DOWN}`);

      // D3: a photo of PA000001 picked, then [원본 받기] on PB000002 - STUDIO_PICKS at once with every pick (③ names one save)
      await thumbBtn(dlg, "PA000001").click();
      await expect.poll(() => imgs(dlg, "PA000001"), { timeout: 10_000 }).toBe(3);
      await tile(dlg, "PA000001", 2).click();
      await allBtn("PB000002").click();
      await expect.poll(() => kindReqs("STUDIO_PICKS").length, { timeout: 5000 }).toBe(1);
      const p1 = kindReqs("STUDIO_PICKS")[0]!;
      expect(reqKeys(p1)).toEqual(["customer_id", "dispatch_id", "kind", "picks"]);
      expect(p1.picks).toEqual([{ vis: "PA000001", job: JOB_A, idx: [2] }, { vis: "PB000002", job: JOB_A, all: true }, { vis: "PD000004", job: JOB_B, idx: [2] }]);
      expect(await allBtn("PB000002").isHidden()).toBe(true);
      expect(await dlg.locator('[data-pick-count="PB000002"]').textContent()).toBe("원본 전부 (출품 1)");
      answer(p1);
      gcs.put("state/photo_picks.json", photoPicksFile([pickEntry(p1, { vehicles: [
        { vis: "PA000001", job: JOB_A, idx: [2], picked: 1, total: 30, extracted: 1, failed: 0 },
        { vis: "PB000002", job: JOB_A, idx: [], all: true, picked: null, total: 18, extracted: 17, failed: 1 },
        { vis: "PD000004", job: JOB_B, idx: [2], picked: 1, total: 30, extracted: 1, failed: 0 }] })]));
      const ps = dlg.locator("[data-picks-status]");
      await expect.poll(() => ps.textContent(), { timeout: 10_000 }).toBe("저장됨 — 수집기 답 10-11 12:00");
      expect(await dlg.locator('[data-pick-line="PB000002"]').textContent()).toBe("저장됨 — 원본 추출 17/18장 · 실패 1장");
      expect(await dlg.locator('[data-pick-line="PA000001"]').textContent()).toBe("저장됨 — 추출 1/1장");
      expect(await dialogSafe(page)).toEqual({ xss: null, tags: 0, imgs: true });
      expect(await noHorizontalScroll(page)).toBe(true);
      // ③ with that save
      await dlg.locator('button[data-act="studio-save"]').click();
      await page.locator('article[data-dispatch="dsp-0001"] .status.wait', { hasText: "사진 페이지 요청" }).waitFor();
      expect(lastReq()).toMatchObject({ kind: "STUDIO_REQUEST", customer_id: "cus-1", dispatch_id: "dsp-0001", vis: ["PA000001", "PB000002", "PC000003", "PD000004"], picks_request: p1.id });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.4 review E6 · E7: past D+2 a newest lot an earlier pick extracted only some of shows all its photos - the extracted ones, the rest 만료 - with how many are gone and [원본 받기]; the reason for that button only where it is (older lots only: '최근 출품 사진 없음', a failed newest lot: ask again); once pressed the car's save line says how the save goes; the open car's [썸네일 ▴] only closes it - a closed car asks again only when its newest lot is pending or failed or it has no photo row, never for photos past their keeping or with picks", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    const cars = ["RA000001", "RB000002", "RC000003", "RD000004", "RE000005"];
    offer.items = cars.map((vis, i) => ({ ...first, no: i + 1, vis, house: `K Car · 1004회 · ${4001 + i}` }));
    seed(gcs, { ...st, photo_info: photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON), photo_picks: photoPicksFile() });
    const { page, problems } = await open(390);
    try {
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      const dlg = photoDialog(page);
      await expect.poll(() => kindReqs("STUDIO_PHOTOS").length, { timeout: 5000 }).toBe(1);
      const r1 = kindReqs("STUDIO_PHOTOS")[0]!;
      const pastKeeping = { lots: [{ site: "kcar" as const, photos: 0 }] };
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, [
        // an earlier customer's page extracted 5 of the newest lot's 30 photos
        photoVehicle("RA000001", { ...pastKeeping, auction: { sourcePhotos: 30, extracted: true, extractedPhotos: 5, extractedOn: "2026-10-11" } }),
        photoVehicle("RB000002", { lots: [{ site: "kcar", photos: 0 }, { site: "kcar", photos: 0 }] }),
        photoVehicle("RC000003", { lots: [{ site: "kcar", photos: 0 }, { site: "kcar", photos: 0 }] }),
        photoVehicle("RD000004", { site: "glovis", lots: [{ site: "glovis", photos: 0 }], auction: { sourcePhotos: 18, extracted: false, extractedPhotos: 0, extractedOn: null } }),
        photoVehicle("RE000005", pastKeeping),
      ], [], { thumbs_supported: true })], true, FIXTURE_NOW, null, THUMBS_ON));
      answer(r1);
      await thumbBtn(dlg, "RD000004").waitFor({ timeout: 8000 });
      await thumbBtn(dlg, "RD000004").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(1);
      const t1 = kindReqs("STUDIO_THUMBS")[0]!;
      expect(t1.vis).toEqual(["RD000004", "RA000001", "RB000002", "RC000003", "RE000005"]);
      const extracted = [3, 7, 11, 15, 19];
      const gone = (idx: number[], state: ThumbPhotoState = "expired"): Record<number, ThumbPhotoState> => Object.fromEntries(idx.map((i) => [i, state]));
      // the VM (review E1): all of QA's newest lot - X5 serves the extracted five, the rest past their keeping
      const qa = jobVehicle("RA000001", [{ site: "kcar", idx: range(1, 30) }], { states: gone(range(1, 30).filter((i) => !extracted.includes(i))) });
      // none of the newest lot at the collector, the older lot past its keeping
      const qb = jobVehicle("RB000002", [{ site: "kcar", idx: [] }, { site: "kcar", idx: [1, 2] }], { states: gone([1, 2]) });
      // the newest lot could not be read, the older one past its keeping
      const qc = jobVehicle("RC000003", [{ site: "kcar", idx: [1, 2] }, { site: "kcar", idx: [3, 4] }], { states: { ...gone([1, 2], "failed"), ...gone([3, 4]) } });
      const qd = jobVehicle("RD000004", [{ site: "glovis", idx: [1, 2, 3] }], { states: gone([1, 2, 3]) });
      // no photo row planned for the car
      const qe = jobVehicle("RE000005", []);
      gcs.put(`state/thumbs/${JOB_A}.json`, thumbJobFile(JOB_A, [qa, qb, qc, qd, qe]));
      for (const v of [qa, qb, qc, qd]) putPacks(gcs, JOB_A, v);
      doneWith(t1, `state/thumbs/${JOB_A}.json`);
      const why = (vis: string) => dlg.locator(`[data-thumb-why="${vis}"]`);
      const allBtn = (vis: string) => dlg.locator(`[data-thumbs="${vis}"] button[data-act="pick-all"]`);
      await expect.poll(() => why("RD000004").textContent(), { timeout: 10_000 }).toBe(THUMB_EXPIRED);
      expect(await allBtn("RD000004").isVisible()).toBe(true);
      // E6: a newest lot partly past its keeping - [원본 받기] with how many are gone, the lot's whole count
      expect(await why("RA000001").textContent()).toBe("보관 기간이 지난 사진 25장 — [원본 받기]로 받을 수 있습니다");
      expect(await allBtn("RA000001").isVisible()).toBe(true);
      expect(await dlg.locator('[data-thumb-status="RA000001"]').textContent()).toBe("썸네일 5장");
      // the reason for [원본 받기] only where it is: older lots only (kit 0.12.5: their photos can be picked - here past their
      // keeping, so it says they cannot), a newest lot not read, no photo row
      expect(await why("RB000002").textContent()).toBe("최근 출품 사진 없음 — 이전 회차 사진은 보관 기간이 지나 고를 수 없습니다");
      expect(await why("RC000003").textContent()).toBe(THUMB_FAILED);
      expect(await why("RE000005").textContent()).toBe(THUMB_NONE);
      for (const vis of ["RB000002", "RC000003", "RE000005"]) expect(await allBtn(vis).isHidden()).toBe(true);
      for (const vis of cars) if (await allBtn(vis).isHidden()) expect(await why(vis).textContent()).not.toContain("[원본 받기]");

      // E7: the open car's [썸네일 ▴] only closes it - its photos are all past their keeping: opened again, never asked again
      expect(await thumbBtn(dlg, "RD000004").textContent()).toBe("썸네일 ▴");
      await thumbBtn(dlg, "RD000004").click();
      expect(await thumbBtn(dlg, "RD000004").textContent()).toBe("썸네일 ▾");
      expect(await grid(dlg, "RD000004").isHidden()).toBe(true);
      await thumbBtn(dlg, "RD000004").click();
      expect(await thumbBtn(dlg, "RD000004").textContent()).toBe("썸네일 ▴");
      expect(await grid(dlg, "RD000004").isVisible()).toBe(true);
      await page.waitForTimeout(300);
      expect(kindReqs("STUDIO_THUMBS")).toHaveLength(1);
      // QA opens (QD closes): every photo of the newest lot, the extracted five shown and picked, the others 만료
      await thumbBtn(dlg, "RA000001").click();
      await expect.poll(() => imgs(dlg, "RA000001"), { timeout: 10_000 }).toBe(5);
      expect(await grid(dlg, "RA000001").locator(".thumb-lot-head").allTextContents()).toEqual(["출품 1 · K Car · 30장"]);
      expect(await tile(dlg, "RA000001", 1).textContent()).toBe("만료");
      for (const i of [7, 3, 1]) await tile(dlg, "RA000001", i).click();
      expect(await picked(dlg, "RA000001")).toEqual({ order: [7, 3], cover: [7] });
      // closed and opened again: no new job, the picks kept
      await thumbBtn(dlg, "RA000001").click();
      expect(await grid(dlg, "RA000001").isHidden()).toBe(true);
      await thumbBtn(dlg, "RA000001").click();
      await expect.poll(() => imgs(dlg, "RA000001"), { timeout: 10_000 }).toBe(5);
      expect(await picked(dlg, "RA000001")).toEqual({ order: [7, 3], cover: [7] });
      // a closed car whose newest lot failed asks again (alone); once that job is done the open car's ▴ closes it, ▾ asks again
      await thumbBtn(dlg, "RC000003").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(2);
      const t2 = kindReqs("STUDIO_THUMBS")[1]!;
      expect(t2.vis).toEqual(["RC000003"]);
      gcs.put(`state/thumbs/${JOB_B}.json`, thumbJobFile(JOB_B, [qc]));
      putPacks(gcs, JOB_B, qc);
      doneWith(t2, `state/thumbs/${JOB_B}.json`);
      await expect.poll(() => why("RC000003").textContent(), { timeout: 10_000 }).toBe(THUMB_FAILED);
      expect(await thumbBtn(dlg, "RC000003").textContent()).toBe("썸네일 ▴");
      await thumbBtn(dlg, "RC000003").click();
      expect(await thumbBtn(dlg, "RC000003").textContent()).toBe("썸네일 ▾");
      await page.waitForTimeout(300);
      expect(kindReqs("STUDIO_THUMBS")).toHaveLength(2);
      await thumbBtn(dlg, "RC000003").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(3);
      expect(kindReqs("STUDIO_THUMBS")[2]!.vis).toEqual(["RC000003"]);
      // a car with no photo row asks again; one with older lots only opens and asks nothing
      await thumbBtn(dlg, "RE000005").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(4);
      expect(kindReqs("STUDIO_THUMBS")[3]!.vis).toEqual(["RE000005"]);
      await thumbBtn(dlg, "RB000002").click();
      expect(await thumbBtn(dlg, "RB000002").textContent()).toBe("썸네일 ▴");
      expect(await grid(dlg, "RB000002").locator(".thumb-lot-head").allTextContents()).toEqual(["출품 2 · K Car · 2장 · 이전 회차"]);
      await page.waitForTimeout(300);
      expect(kindReqs("STUDIO_THUMBS")).toHaveLength(4);

      // E6: [원본 받기] on QA (its picks give way) - the advice goes, the car's save line says how the save goes
      await allBtn("RA000001").click();
      await expect.poll(() => kindReqs("STUDIO_PICKS").length, { timeout: 5000 }).toBe(1);
      const p1 = kindReqs("STUDIO_PICKS")[0]!;
      expect(p1.picks).toEqual([{ vis: "RA000001", job: JOB_A, all: true }]);
      expect(await allBtn("RA000001").isHidden()).toBe(true);
      expect(await why("RA000001").isHidden()).toBe(true);
      expect(await dlg.locator('[data-pick-count="RA000001"]').textContent()).toBe("원본 전부 (출품 1)");
      const line = dlg.locator('[data-pick-line="RA000001"]');
      expect(await line.textContent()).toMatch(/^원본 받기 — (저장 요청 보내는 중…|VM 처리 대기 — 고른 사진 저장)$/u);
      answer(p1);
      gcs.put("state/photo_picks.json", photoPicksFile([pickEntry(p1, { answered_at: null })]));
      await expect.poll(() => line.textContent(), { timeout: 10_000 }).toMatch(/^원본 받기 — 저장 중 \(\d+초\)$/u);
      expect(await line.getAttribute("class")).toBe("pick-line");
      gcs.put("state/photo_picks.json", photoPicksFile([pickEntry(p1, { vehicles: [{ vis: "RA000001", job: JOB_A, idx: [], all: true, picked: null, total: 30, extracted: 30, failed: 0 }] })]));
      await expect.poll(() => line.textContent(), { timeout: 10_000 }).toBe("저장됨 — 원본 추출 30/30장");
      expect(await why("RA000001").isHidden()).toBe(true);
      // the other car past its keeping still offers it, with its advice
      expect(await why("RD000004").textContent()).toBe(THUMB_EXPIRED);
      expect(await dialogSafe(page)).toEqual({ xss: null, tags: 0, imgs: true });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.4 review F1 · F1b · F5: a closed car asks again only when it has no picks and its job failed, or its newest lot has nothing to show and is pending, failed or over the job's limit (said why), or it has no photo row - a newest lot with ok photos beside pending or failed ones just opens, a car with picks opens even from a failed job; the 5 requests are counted only when asking - past them a car with photo rows still opens, the limit said on it; the advice says to close first; a lot X5 could not list: '장수 모름'", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    const cars = ["RF000001", "RG000002", "RH000003", "RJ000004", "RK000005", "RL000006"];
    offer.items = cars.map((vis, i) => ({ ...first, no: i + 1, vis, house: `K Car · 1004회 · ${5001 + i}` }));
    seed(gcs, { ...st, photo_info: photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON), photo_picks: photoPicksFile() });
    const { page, problems } = await open(390);
    try {
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      const dlg = photoDialog(page);
      await expect.poll(() => kindReqs("STUDIO_PHOTOS").length, { timeout: 5000 }).toBe(1);
      const r1 = kindReqs("STUDIO_PHOTOS")[0]!;
      const twoLots = { lots: [{ site: "kcar" as const, photos: 0 }, { site: "kcar" as const, photos: 2 }] };
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, cars.map((vis) => photoVehicle(vis, vis === "RJ000004" || vis === "RL000006" ? twoLots : { lots: [{ site: "kcar", photos: 6 }] })), [],
        { thumbs_supported: true })], true, FIXTURE_NOW, null, THUMBS_ON));
      answer(r1);
      await thumbBtn(dlg, "RF000001").waitFor({ timeout: 8000 });
      await thumbBtn(dlg, "RF000001").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(1);
      const t1 = kindReqs("STUDIO_THUMBS")[0]!;
      // the VM (review E1): X5 counts 6 of RF's newest lot and keeps 4 so far - the other two pending; one of RG's not read
      const rf = jobVehicle("RF000001", [{ site: "kcar", idx: range(1, 6) }], { states: { 5: "pending", 6: "pending" } });
      const rg = jobVehicle("RG000002", [{ site: "kcar", idx: [1, 2, 3] }], { states: { 3: "failed" } });
      // the request's other cars used up what one job takes: all of RH's newest lot 'cap'
      const rh = jobVehicle("RH000003", [{ site: "kcar", idx: [1, 2, 3] }], { states: { 1: "cap", 2: "cap", 3: "cap" } });
      // review F5: X5 could not list RJ's newest lot - one placeholder row, its count not known (photos null, out of total)
      const rj0 = jobVehicle("RJ000004", [{ site: "kcar", idx: [1] }, { site: "kcar", idx: [2, 3] }], { states: { 1: "failed" } });
      // as the VM writes it: the older lot counts 3 and shows 2 - shown and total leave the placeholder out, capped
      const rj: ThumbJobVehicle = { ...rj0, lots: rj0.lots.map((l) => (l.lot_no === 1 ? { ...l, photos: null } : { ...l, photos: 3 })), shown: 2, total: 3, capped: true };
      const rk = jobVehicle("RK000005", [{ site: "kcar", idx: [1, 2] }], { states: { 1: "failed", 2: "failed" } });
      // RL's newest lot still pending at the collector, an older lot shown
      const rl = jobVehicle("RL000006", [{ site: "kcar", idx: [1, 2] }, { site: "kcar", idx: [3] }], { states: { 1: "pending", 2: "pending" } });
      gcs.put(`state/thumbs/${JOB_A}.json`, thumbJobFile(JOB_A, [rf, rg, rh, rj, rk, rl]));
      for (const v of [rf, rg, rh, rj, rk, rl]) putPacks(gcs, JOB_A, v);
      doneWith(t1, `state/thumbs/${JOB_A}.json`);
      await expect.poll(() => imgs(dlg, "RF000001"), { timeout: 10_000 }).toBe(4);
      const why = (vis: string) => dlg.locator(`[data-thumb-why="${vis}"]`);
      const status = (vis: string) => dlg.locator(`[data-thumb-status="${vis}"]`);
      // F1b: why a newest lot has nothing to show - over the job's limit, not read, pending - each says to close first
      expect(await why("RH000003").textContent()).toBe(THUMB_CAP);
      expect(await why("RJ000004").textContent()).toBe(THUMB_FAILED);
      expect(await why("RL000006").textContent()).toBe(THUMB_PENDING);
      // F5: the lot X5 could not list - its count not known, never '0장' nor the one placeholder tile
      expect(await grid(dlg, "RJ000004").locator(".thumb-lot-head").allTextContents()).toEqual(["출품 1 · K Car · 장수 모름", "출품 2 · K Car · 3장 (2장 표시) · 이전 회차"]);
      // the cap note counts what the VM shows (2), not the rows with the placeholder (3)
      expect(await status("RJ000004").textContent()).toBe("썸네일 2장 — 전체 3장 중 2장만 보여 줍니다");

      // F1: a newest lot with ok photos beside pending or failed ones just opens - RG (RF closes), RF again, RF closed and opened
      await thumbBtn(dlg, "RG000002").click();
      await expect.poll(() => imgs(dlg, "RG000002"), { timeout: 10_000 }).toBe(2);
      expect(await tile(dlg, "RG000002", 3).textContent()).toBe("실패");
      await thumbBtn(dlg, "RF000001").click();
      await expect.poll(() => imgs(dlg, "RF000001"), { timeout: 10_000 }).toBe(4);
      await thumbBtn(dlg, "RF000001").click();
      await thumbBtn(dlg, "RF000001").click();
      await expect.poll(() => imgs(dlg, "RF000001"), { timeout: 10_000 }).toBe(4);
      expect(await tile(dlg, "RF000001", 5).textContent()).toBe("준비 중");
      await page.waitForTimeout(300);
      expect(kindReqs("STUDIO_THUMBS")).toHaveLength(1);

      // RK's newest lot not read: asked again, alone; that job fails part way - RK's photos shown, one picked
      await thumbBtn(dlg, "RK000005").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(2);
      const t2 = kindReqs("STUDIO_THUMBS")[1]!;
      expect(t2.vis).toEqual(["RK000005"]);
      const rk2 = jobVehicle("RK000005", [{ site: "kcar", idx: [1, 2] }]);
      const X5_DOWN = "X5 에 연결하지 못했습니다 — 잠시 뒤 대화 상자를 다시 여세요";
      gcs.put(`state/thumbs/${JOB_B}.json`, thumbJobFile(JOB_B, [rk2], { state: "failed", error: X5_DOWN }));
      putPacks(gcs, JOB_B, rk2);
      doneWith(t2, `state/thumbs/${JOB_B}.json`);
      await expect.poll(() => imgs(dlg, "RK000005"), { timeout: 10_000 }).toBe(2);
      await tile(dlg, "RK000005", 2).click();
      // F1 (review E7-2): closed (RF opens) and opened again - a car with picks never asks again, even from a failed job
      await thumbBtn(dlg, "RF000001").click();
      await thumbBtn(dlg, "RK000005").click();
      await expect.poll(() => imgs(dlg, "RK000005"), { timeout: 10_000 }).toBe(2);
      await page.waitForTimeout(300);
      expect(kindReqs("STUDIO_THUMBS")).toHaveLength(2);
      expect(await picked(dlg, "RK000005")).toEqual({ order: [2], cover: [2] });
      expect(await dlg.locator('[data-pick-count="RK000005"]').textContent()).toBe("고른 사진 1/24장");

      // F1 (review E7-3): a newest lot all over the job's limit asks again, alone - fetched within what one job takes
      await thumbBtn(dlg, "RH000003").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(3);
      const t3 = kindReqs("STUDIO_THUMBS")[2]!;
      expect(t3.vis).toEqual(["RH000003"]);
      const rh2 = jobVehicle("RH000003", [{ site: "kcar", idx: [1, 2, 3] }]);
      gcs.put(`state/thumbs/${JOB_C}.json`, thumbJobFile(JOB_C, [rh2]));
      putPacks(gcs, JOB_C, rh2);
      doneWith(t3, `state/thumbs/${JOB_C}.json`);
      await expect.poll(() => imgs(dlg, "RH000003"), { timeout: 10_000 }).toBe(3);
      expect(await why("RH000003").isHidden()).toBe(true);

      // two more, refused (RJ from its own button), then the 5 requests are used
      for (const n of [4, 5]) {
        if (n > 4) await thumbBtn(dlg, "RJ000004").click();
        await thumbBtn(dlg, "RJ000004").click();
        await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(n);
        answer(kindReqs("STUDIO_THUMBS")[n - 1]!, false, `거절 ${n}`);
        await expect.poll(() => status("RJ000004").textContent(), { timeout: 5000 }).toBe(`실패: 거절 ${n}`);
      }
      // F1 (review E1 · X1): past the 5 requests a car that needs no new job opens as ever; one that would be asked again
      // still opens its grid - its older lot's photo, its pending tiles - with the limit said on it
      await thumbBtn(dlg, "RF000001").click();
      await expect.poll(() => imgs(dlg, "RF000001"), { timeout: 10_000 }).toBe(4);
      expect(await status("RF000001").textContent()).toBe("썸네일 4장");
      await thumbBtn(dlg, "RL000006").click();
      expect(await thumbBtn(dlg, "RL000006").textContent()).toBe("썸네일 ▴");
      expect(await grid(dlg, "RL000006").isVisible()).toBe(true);
      await expect.poll(() => imgs(dlg, "RL000006"), { timeout: 10_000 }).toBe(1);
      expect(await grid(dlg, "RL000006").locator("button.thumb").allTextContents()).toEqual(["준비 중", "준비 중", ""]);
      expect(await status("RL000006").textContent()).toBe(THUMB_REQ_LIMIT);
      await page.waitForTimeout(300);
      expect(kindReqs("STUDIO_THUMBS")).toHaveLength(5);
      expect(await dialogSafe(page)).toEqual({ xss: null, tags: 0, imgs: true });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.4 review G1: a job the VM holds but has not planned a car of says '썸네일 준비 중 (n초)'; the screen reads a job the VM holds past 5 minutes (every 15 s) up to 35 (the VM ends it at 30) - its advice to ask again waits for the job's end; then '썸네일 답이 없습니다' on a car still waiting or asking again, asked again from its own button with the cars of that job that would be too; a car with photos, or a newest lot past its keeping, just opens", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    const cars = ["RM000007", "RN000008", "RP000009", "RS000010", "RT000011"];
    offer.items = cars.map((vis, i) => ({ ...first, no: i + 1, vis, house: `K Car · 1004회 · ${6001 + i}` }));
    seed(gcs, { ...st, photo_info: photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON), photo_picks: photoPicksFile() });
    const { page, problems } = await open(390);
    try {
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      const dlg = photoDialog(page);
      await expect.poll(() => kindReqs("STUDIO_PHOTOS").length, { timeout: 5000 }).toBe(1);
      const r1 = kindReqs("STUDIO_PHOTOS")[0]!;
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, cars.map((vis) => photoVehicle(vis, { lots: [{ site: "kcar", photos: 6 }] })), [], { thumbs_supported: true })], true, FIXTURE_NOW, null, THUMBS_ON));
      answer(r1);
      await thumbBtn(dlg, "RM000007").waitFor({ timeout: 8000 });
      await thumbBtn(dlg, "RM000007").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(1);
      const t1 = kindReqs("STUDIO_THUMBS")[0]!;
      expect(t1.vis).toEqual(cars);
      const status = (vis: string) => dlg.locator(`[data-thumb-status="${vis}"]`);
      const why = (vis: string) => dlg.locator(`[data-thumb-why="${vis}"]`);
      // the bridge's first file: the job queued, no row of any car yet
      const none = (vis: string): ThumbJobVehicle => ({ vis, lots: [], shown: 0, total: 0, capped: false, photos: [], packs: [] });
      gcs.put(`state/thumbs/${JOB_A}.json`, thumbJobFile(JOB_A, cars.map(none), { state: "queued" }));
      doneWith(t1, `state/thumbs/${JOB_A}.json`);
      await expect.poll(() => status("RM000007").textContent(), { timeout: 10_000 }).toMatch(/^썸네일 준비 중 \(\d+초\)$/u);
      // the fetcher has planned: RM nothing yet; RN's newest lot pending at the collector; RP's two photos in; RS's newest
      // lot past its keeping; RT one photo in, one still coming
      const rn = jobVehicle("RN000008", [{ site: "kcar", idx: [1, 2] }], { states: { 1: "pending", 2: "pending" } });
      const rp = jobVehicle("RP000009", [{ site: "kcar", idx: [1, 2] }]);
      const rs = jobVehicle("RS000010", [{ site: "kcar", idx: [1, 2] }], { states: { 1: "expired", 2: "expired" } });
      const rt = jobVehicle("RT000011", [{ site: "kcar", idx: [1, 2] }], { states: { 2: "queued" } });
      for (const v of [rp, rt]) putPacks(gcs, JOB_A, v);
      gcs.put(`state/thumbs/${JOB_A}.json`, thumbJobFile(JOB_A, [none("RM000007"), rn, rp, rs, rt], { state: "fetch" }));
      await expect.poll(() => status("RP000009").textContent(), { timeout: 10_000 }).toBe("썸네일 2장");
      // while the VM holds the job its button only opens a car: the advice waits for the job's end
      expect(await why("RN000008").textContent()).toBe("썸네일 준비 중 — 이 작업이 끝난 뒤 닫고 [썸네일 ▾]를 다시 누르세요");
      expect(await why("RS000010").textContent()).toBe(THUMB_EXPIRED);
      // past 5 minutes the VM still holds it: not '답이 없습니다' - read on, every 15 s
      await page.clock.fastForward(301_000);
      await page.clock.runFor(2_000);
      expect(await status("RM000007").textContent()).toMatch(/^썸네일 준비 중 \(\d+초\)$/u);
      const reads = jobReads();
      await page.clock.runFor(16_000);
      await expect.poll(() => jobReads(), { timeout: 5000 }).toBeGreaterThan(reads);
      expect(kindReqs("STUDIO_THUMBS").length).toBe(1);
      // past 35 minutes and still not ended (the VM down): said on a car still waiting (RT) or asking again (RM, RN)
      await page.clock.fastForward(1_800_000);
      await expect.poll(() => status("RM000007").textContent(), { timeout: 5000 }).toBe(THUMB_LATE);
      await expect.poll(() => status("RN000008").textContent(), { timeout: 5000 }).toBe(THUMB_LATE);
      expect(await status("RT000011").textContent()).toBe(THUMB_LATE);
      expect(await why("RN000008").textContent()).toBe(THUMB_PENDING);
      expect(await status("RP000009").textContent()).toBe("썸네일 2장");
      expect(await status("RS000010").textContent()).toBe("");
      expect(await why("RS000010").textContent()).toBe(THUMB_EXPIRED);
      // RP (its photos in), RT (one in) and RS (past its keeping - [원본 받기]) just open - nothing asked
      for (const vis of ["RP000009", "RT000011", "RS000010"]) {
        await thumbBtn(dlg, vis).click();
        expect(await thumbBtn(dlg, vis).textContent()).toBe("썸네일 ▴");
      }
      await expect.poll(() => imgs(dlg, "RS000010"), { timeout: 5000 }).toBe(0);
      expect(kindReqs("STUDIO_THUMBS").length).toBe(1);
      // RM (closed, nothing to show) asks again - with RN of the same job that would too, not RP · RS · RT
      await thumbBtn(dlg, "RM000007").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(2);
      expect(kindReqs("STUDIO_THUMBS")[1]!.vis).toEqual(["RM000007", "RN000008"]);
      expect(await status("RP000009").textContent()).toBe("썸네일 2장");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.4 review G1: a request the VM never answered in 5 minutes - '썸네일 답이 없습니다' on its cars; one asked again from its own button takes the job's other cars along (the VM can hand back the job it made of the late request)", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    const cars = ["RU000012", "RV000013"];
    offer.items = cars.map((vis, i) => ({ ...first, no: i + 1, vis, house: `K Car · 1004회 · ${6101 + i}` }));
    seed(gcs, { ...st, photo_info: photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON), photo_picks: photoPicksFile() });
    const { page, problems } = await open(390);
    try {
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      const dlg = photoDialog(page);
      await expect.poll(() => kindReqs("STUDIO_PHOTOS").length, { timeout: 5000 }).toBe(1);
      const r1 = kindReqs("STUDIO_PHOTOS")[0]!;
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, cars.map((vis) => photoVehicle(vis, { lots: [{ site: "kcar", photos: 6 }] })), [], { thumbs_supported: true })], true, FIXTURE_NOW, null, THUMBS_ON));
      answer(r1);
      await thumbBtn(dlg, "RU000012").waitFor({ timeout: 8000 });
      await thumbBtn(dlg, "RU000012").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(1);
      expect(kindReqs("STUDIO_THUMBS")[0]!.vis).toEqual(cars);
      const status = (vis: string) => dlg.locator(`[data-thumb-status="${vis}"]`);
      // the sync stalled: no answer, no state file
      await page.clock.fastForward(301_000);
      await expect.poll(() => status("RU000012").textContent(), { timeout: 5000 }).toBe(THUMB_LATE);
      await expect.poll(() => status("RV000013").textContent(), { timeout: 5000 }).toBe(THUMB_LATE);
      // RU is open: ▴ closes it, ▾ asks again - RV of the same job goes along
      await thumbBtn(dlg, "RU000012").click();
      await thumbBtn(dlg, "RU000012").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(2);
      expect(kindReqs("STUDIO_THUMBS")[1]!.vis).toEqual(cars);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.4: thumbnails off on this VM (photo_info.json thumbs off - the VM's words), a collector that gives none (thumbs_supported false), a VM before 0.12.4 - said once, no [썸네일 ▾], no ②; a job file that never comes: read every 3 s, after 5 minutes '썸네일 답이 없습니다' and no more reads; 요약 says it", async () => {
    seed(gcs, { ...kit012State(), photo_info: photoInfoFile([], true, FIXTURE_NOW, null, { available: false, off: THUMBS_OFF }) });
    const { page, problems } = await open(1440);
    try {
      const dlg = photoDialog(page);
      const note = dlg.locator("[data-thumbs-off]");
      let n = 0;
      const askPhotos = async (supported: boolean | null | undefined, thumbs: PhotoInfoFile["thumbs"], over: Partial<PhotoInfoRequest> = {}) => {
        await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
        await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(++n);
        const r = screenReqs()[n - 1]!;
        const vs = [photoVehicle("LA123456"), photoVehicle("KB000003", { site: "kolon", lots: [{ site: "kolon", photos: 3 }] }),
          photoVehicle("GL000004", { auction: { sourcePhotos: 18, extracted: false, extractedPhotos: 0, extractedOn: null } })];
        gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r, vs, [], { ...(supported === undefined ? {} : { thumbs_supported: supported }), ...over })], true, FIXTURE_NOW, null, thumbs));
        answer(r);
        await dlg.locator("[data-photo-wait].ok").waitFor({ timeout: 8000 });
      };
      const cancel = () => dlg.locator(".dlg-foot button.ghost").click();
      const none = async () => {
        expect(await dlg.locator('button[data-act="thumbs"]:visible').count()).toBe(0);
        expect(await dlg.locator("[data-thumbs]:not([hidden])").count()).toBe(0);
        expect(await dlg.locator("[data-picks]").isHidden()).toBe(true);
      };
      // no X5 on this VM (or CRM_THUMBS=off): the VM's words
      await askPhotos(true, { available: false, off: THUMBS_OFF });
      expect(await note.textContent()).toBe(THUMBS_OFF);
      await none();
      // the not-extracted note says how to extract (no picking here)
      expect(await dlg.locator('[data-photo-note="GL000004"]').textContent()).toBe(PHOTO_NOTE);
      await cancel();
      // the collector does not give thumbnails yet
      await askPhotos(false, THUMBS_ON);
      expect(await note.textContent()).toBe(PICKS_UNSUPPORTED);
      await none();
      await cancel();
      // review D5: not known (thumbs_supported null) - an answer with no vehicles, or a collector error: its reason, never the
      // version text
      await askPhotos(null, THUMBS_ON, { vehicles: [], missing: ["LA123456", "KB000003", "GL000004", "TA100001"] });
      expect(await note.textContent()).toBe("썸네일 정보를 받지 못했습니다 — 수집기 자료에 있는 차량이 없습니다");
      await none();
      await cancel();
      await askPhotos(null, THUMBS_ON, { vehicles: [], missing: [], collector_error: "too-large" });
      expect(await note.textContent()).toBe("썸네일 정보를 받지 못했습니다 — 요청이 너무 큽니다");
      await none();
      await cancel();
      await askPhotos(null, THUMBS_ON);
      expect(await note.textContent()).toBe("썸네일 정보를 받지 못했습니다");
      await none();
      await cancel();
      // a VM before kit 0.12.4: no thumbs in photo_info.json
      await askPhotos(undefined, undefined);
      expect(await note.textContent()).toBe("VM 키트 0.12.4 이상에서 썸네일을 보고 사진을 고를 수 있습니다");
      await none();
      await cancel();
      // on, but the job's file never comes
      await askPhotos(true, THUMBS_ON);
      expect(await note.isHidden()).toBe(true);
      expect(await dlg.locator('[data-photo-note="GL000004"]').textContent()).toBe(PHOTO_NOTE_PICK);
      await thumbBtn(dlg, "LA123456").click();
      await expect.poll(() => screenReqs().length, { timeout: 5000 }).toBe(++n);
      const t = screenReqs()[n - 1]!;
      expect(t).toMatchObject({ kind: "STUDIO_THUMBS", vis: ["LA123456", "KB000003", "GL000004"] });
      doneWith(t, `state/thumbs/${JOB_A}.json`);
      await expect.poll(() => jobReads(), { timeout: 8000 }).toBeGreaterThan(0);
      expect(await dlg.locator('[data-thumb-status="LA123456"]').textContent()).toMatch(/^썸네일 준비 중 \(\d+초\)$/u);
      await page.clock.fastForward(301_000);
      await expect.poll(() => dlg.locator('[data-thumb-status="LA123456"]').textContent(), { timeout: 5000 }).toBe("썸네일 답이 없습니다 — 대화 상자를 다시 여세요");
      await page.waitForTimeout(300);
      const reads = jobReads();
      await page.clock.runFor(9_000);
      await page.waitForTimeout(300);
      expect(jobReads()).toBe(reads);
      await cancel();
      // 요약: thumbnails on (no photo_picks.json yet), the file listed
      await page.click('nav button[data-tab="summary"]');
      expect(await page.locator('[data-sum="thumbs"]').textContent()).toBe("켜짐");
      expect(await page.textContent("#tab-summary")).toContain("고른 사진 저장");
      gcs.put("state/photo_info.json", photoInfoFile([], true, FIXTURE_NOW, null, { available: false, off: THUMBS_OFF }));
      gcs.put("state/photo_picks.json", photoPicksFile());
      await refreshed(page);
      expect(await page.locator('[data-sum="thumbs"]').textContent()).toBe(THUMBS_OFF);
      gcs.put("state/photo_info.json", photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON));
      await refreshed(page);
      expect(await page.locator('[data-sum="thumbs"]').textContent()).toBe("켜짐 — 최근 7일 저장 0건");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.4 (STUDIO 0.3.0) 사진 페이지: a customer page shows its own address (…/p/<id>/), '보관 MM-DD까지' and '삭제 예정 MM-DD (거래 종료 + n일)', a removed one '삭제됨' - [열기] and T11 take page_url; a removed or expired page's link does not go; public pages as before; customer pages off and none: NO_PAGES_OFF", async () => {
    const st = kit012State();
    const at = (min: number) => new Date(FIXTURE_NOW.getTime() + min * 60_000).toISOString();
    const CUST_URL = "https://g9-pages.web.app/p/0123456789ab/";
    const base = st.web_pages!.pages.find((p) => p.request_id === PAGE_LIVE)!;
    const cust = (request_id: string, over: Partial<ScreenWebPage>): ScreenWebPage => ({
      ...base, request_id, audience: "customer", live_url: null, page_url: CUST_URL, released_at: at(-60), created_at: at(-90), updated_at: at(-60), sendable: true, unsendable: null, sent_to: [], ...over,
    });
    const PAGE_CUST = "8123456789abcdef0123456789abcdef";
    const PAGE_GONE = "9123456789abcdef0123456789abcdef";
    const PAGE_EXP = "a123456789abcdef0123456789abcdef";
    const PAGE_NO_KEEP = "b123456789abcdef0123456789abcdef";
    const PAGE_DUE = "c123456789abcdef0123456789abcdef";
    st.web_pages = { ...st.web_pages!, keep_days: 15, pages: [
      // review D12: removal due (the deal's end + 15 days passed), not taken down yet - still live
      cust(PAGE_DUE, { page_url: "https://g9-pages.web.app/p/0123456789ae/", released_at: at(-20_000), expires_at: at(7 * 1440), remove_at: at(-60), removed_at: null, sendable: false, unsendable: "remove_due" }),
      cust(PAGE_CUST, { expires_at: at(7 * 1440), remove_at: at(12 * 1440) }),
      cust(PAGE_GONE, { page_url: "https://g9-pages.web.app/p/0123456789ac/", released_at: at(-3000), expires_at: at(5 * 1440), removed_at: at(-120), sendable: false }),
      cust(PAGE_EXP, { page_url: "https://g9-pages.web.app/p/0123456789ad/", released_at: at(-30_000), expires_at: at(-1440), sendable: false }),
      // an address the VM would never write: never a link
      cust(PAGE_NO_KEEP, { page_url: `javascript:window.__xss=31//<b>x</b>`, released_at: at(-400) }),
      ...st.web_pages!.pages] };
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const info = page.locator("aside.info");
      const row = (id: string) => info.locator(`li[data-page="${id}"]`);
      expect(await row(PAGE_CUST).locator("[data-page-life]").textContent()).toBe("주소 …/p/0123456789ab/ · 보관 10-18까지 · 삭제 예정 10-23 (거래 종료 + 15일)");
      expect(await row(PAGE_CUST).locator("[data-page-address]").getAttribute("title")).toBe(CUST_URL);
      const open1 = row(PAGE_CUST).locator("a[data-page-link]");
      expect([await open1.getAttribute("href"), await open1.getAttribute("target"), await open1.getAttribute("rel")]).toEqual([CUST_URL, "_blank", "noopener noreferrer"]);
      expect(await row(PAGE_CUST).locator('[data-act="page-send"]').isDisabled()).toBe(false);
      // removed: '삭제됨', no [열기], the link refused
      expect(await row(PAGE_GONE).locator("[data-page-life]").textContent()).toBe("주소 …/p/0123456789ac/ · 삭제됨 10-11");
      expect(await row(PAGE_GONE).locator("a[data-page-link]").count()).toBe(0);
      expect(await row(PAGE_GONE).locator('[data-act="page-send"]').isDisabled()).toBe(true);
      expect(await row(PAGE_GONE).locator('[data-act="page-send"]').getAttribute("title")).toBe("삭제된 사진 페이지입니다 — 차량 제시에서 다시 요청하세요");
      // removal due, the page still live: [열기] stays, the VM's own words on the link - never '삭제된'
      expect(await row(PAGE_DUE).locator("[data-page-life]").textContent()).toBe("주소 …/p/0123456789ae/ · 보관 10-18까지 · 삭제 예정 10-11 (거래 종료 + 15일) — 지울 차례");
      expect(await row(PAGE_DUE).locator("a[data-page-link]").getAttribute("href")).toBe("https://g9-pages.web.app/p/0123456789ae/");
      expect(await row(PAGE_DUE).locator('[data-act="page-send"]').isDisabled()).toBe(true);
      expect(await row(PAGE_DUE).locator('[data-act="page-send"]').getAttribute("title")).toBe("거래가 끝나 지울 사진 페이지입니다 — 링크를 보내지 않습니다. 새 페이지는 차량 제시에서 다시 요청하세요");
      // past STUDIO's own keeping: '(지남)', the link refused
      expect(await row(PAGE_EXP).locator("[data-page-life]").textContent()).toBe("주소 …/p/0123456789ad/ · 보관 10-10까지 (지남)");
      expect(await row(PAGE_EXP).locator('[data-act="page-send"]').getAttribute("title")).toBe("보관 기간이 지난 사진 페이지입니다 — 차량 제시에서 다시 요청하세요");
      // not an https address: no address shown, no link
      expect(await row(PAGE_NO_KEEP).locator("[data-page-life]").count()).toBe(0);
      expect(await row(PAGE_NO_KEEP).locator("a").count()).toBe(0);
      expect(await row(PAGE_NO_KEEP).locator('[data-act="page-send"]').getAttribute("title")).toBe("https 주소가 없습니다");
      // a public page as before
      expect(await row(PAGE_LIVE).locator("[data-page-life]").count()).toBe(0);
      expect(await row(PAGE_LIVE).locator("a[data-page-link]").getAttribute("href")).toBe(PAGE_URL);
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      // T11 with the customer page: its own address in the picker and the preview
      await row(PAGE_CUST).locator('[data-act="page-send"]').click();
      const dlg = tplDialog(page);
      expect(await page.locator("#tplPage option").evaluateAll((els: HTMLOptionElement[]) => els.map((o) => o.value))).toEqual([PAGE_CUST, PAGE_LIVE]);
      expect(await page.locator("#tplPage option").first().textContent()).toContain(CUST_URL);
      expect(await page.locator("#tplPage").inputValue()).toBe(PAGE_CUST);
      expect(await dlg.locator("[data-tpl-preview]").textContent()).toBe(`Dear EXAMPLE TRADING, the photos of the vehicles are on this page: ${CUST_URL}`);
      await dlg.locator('button[data-act="tpl-send"]').click();
      await page.locator("section.thread .composer .status.wait").waitFor();
      expect(lastReq()).toMatchObject({ kind: "TEMPLATE_DRAFT", customer_id: "cus-4", type_id: "T11", web_draft_id: PAGE_CUST });
      // no keep days from the VM: '(거래 종료 뒤)'
      gcs.put("state/web_pages.json", { ...st.web_pages, keep_days: undefined });
      await refreshed(page);
      expect(await row(PAGE_CUST).locator("[data-page-remove]").textContent()).toBe("삭제 예정 10-23 (거래 종료 뒤)");
      // customer pages off and no page: the VM's words
      gcs.put("state/web_pages.json", { ...st.web_pages, customer_pages: false, pages: [] });
      await refreshed(page);
      expect(await info.locator('[data-pages="none"]').textContent()).toBe(NO_PAGES_OFF);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.11 사진 페이지 on the Apps Script screen: no [사진 페이지 승인] (the dedicated address's - the next step names both ways), '승인 중' while the dedicated address's request is open, why the last one did not go nowhere here; the automatic T11 link draft (4-1) and a link draft waiting in 발송 승인 - [링크 보내기] makes no second one", async () => {
    const st = kit012State();
    const at = (min: number) => new Date(FIXTURE_NOW.getTime() + min * 60_000).toISOString();
    const base = st.web_pages!.pages.find((p) => p.request_id === PAGE_LIVE)!;
    const cust = (request_id: string, id12: string, over: Partial<ScreenWebPage>): ScreenWebPage => ({
      ...base, request_id, audience: "customer", live_url: null, page_url: `https://g9-pages.web.app/p/${id12}/`, released_at: at(-60), created_at: at(-90), updated_at: at(-60), sendable: true, unsendable: null, sent_to: [],
      expires_at: at(7 * 1440), ...over,
    });
    const READY = "d123456789abcdef0123456789abcdef";
    const ASKED = "e123456789abcdef0123456789abcdef";
    const AUTO = "f123456789abcdef0123456789abcdef";
    const HAND = "a223456789abcdef0123456789abcdef";
    const SKIP = "b223456789abcdef0123456789abcdef";
    st.web_pages = { ...st.web_pages!, pages: [
      cust(READY, "d12345678900", { status: "ready", released_at: null, sendable: false, vehicles: 2, photos: 9 }),
      cust(ASKED, "e12345678900", { status: "ready", released_at: null, sendable: false, vehicles: 1, photos: 4, approve_requested_at: at(-1), created_at: at(-80) }),
      cust(AUTO, "f12345678900", { auto_link: { state: "drafted", reason: null }, link_pending: ["cus-4"], created_at: at(-70) }),
      cust(HAND, "a22345678900", { auto_link: { state: "skipped", reason: "배포 뒤 자동 링크 초안이 꺼져 있습니다 — [링크 보내기]로 만드세요 (켜기: sudo g9crm studio pages link on)" }, link_pending: ["cus-4"], created_at: at(-75) }),
      cust(SKIP, "b22345678900", { auto_link: { state: "skipped", reason: "수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다" }, created_at: at(-85) }),
    ] };
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const info = page.locator("aside.info");
      const row = (id: string) => info.locator(`li[data-page="${id}"]`);
      await row(READY).waitFor();
      // the Apps Script screen: nothing to approve with - the VM admin page or the dedicated address
      expect(await info.locator("[data-page-approve], [data-act=\"page-approve\"], [data-act=\"page-preview\"], [data-plate-check]").count()).toBe(0);
      expect(await row(READY).locator("[data-page-status]").textContent()).toBe("시안 준비 — 승인 대기");
      expect(await row(READY).locator("[data-page-next]").textContent()).toBe("전용 주소(g9-crm.web.app)의 [사진 페이지 승인] 또는 VM 관리 화면 [웹 시안]에서 승인하면 배포됩니다");
      // the dedicated address's request open: '승인 중' for everyone
      expect(await row(ASKED).locator("[data-page-status]").textContent()).toBe("승인 중");
      // released: the automatic link draft waiting in 발송 승인 - no second one from here
      expect(await row(AUTO).locator("[data-page-auto-link]").textContent()).toBe("링크 초안이 발송 승인에 있습니다 (배포 뒤 자동) — 발송 승인에서 승인하면 보냅니다");
      expect(await row(AUTO).locator('[data-act="page-send"]').isDisabled()).toBe(true);
      expect(await row(AUTO).locator('[data-act="page-send"]').getAttribute("title")).toBe("링크 초안이 발송 승인에 있습니다");
      // one made with [링크 보내기] (the switch was off): the same
      expect(await row(HAND).locator("[data-page-link-pending]").textContent()).toBe("링크 초안이 발송 승인에 있습니다 — 발송 승인에서 승인하면 보냅니다");
      expect(await row(HAND).locator("[data-page-auto-link]").count()).toBe(0);
      expect(await row(HAND).locator('[data-act="page-send"]').isDisabled()).toBe(true);
      // skipped: why, and [링크 보내기] makes it by hand
      expect(await row(SKIP).locator("[data-page-auto-link]").textContent()).toBe("자동 링크 초안 없음 — 수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다");
      expect(await row(SKIP).locator('[data-act="page-send"]').isDisabled()).toBe(false);
      // the draft approved and sent: neither line any more
      gcs.put("state/web_pages.json", { ...st.web_pages, pages: st.web_pages.pages.map((p) => (p.request_id === AUTO ? { ...p, link_pending: [], sent_to: ["cus-4"] } : p.request_id === SKIP ? { ...p, sent_to: ["cus-4"] } : p)) });
      await refreshed(page);
      expect(await row(AUTO).locator("[data-page-auto-link]").textContent()).toBe("배포 뒤 링크 초안을 자동으로 만들었습니다");
      expect(await row(AUTO).locator('[data-act="page-send"]').isDisabled()).toBe(false);
      expect(await row(SKIP).locator("[data-page-auto-link]").count()).toBe(0);
      // the plate box's words are the admin page's (studio/settings.ts PLATE_CHECK_LABEL)
      expect(INDEX).toContain(`var PLATE_LABEL = '${PLATE_CHECK_LABEL}';`);
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  /* ── kit 0.12.5: AAA 추적 (state/marks.json · MARK_SET · MARK_CLEAR · MARK_LIST) and picks from an older round ── */
  const HIT_HEAD = ["순위", "차종·세대 › 하위군", "차량 (9종)", "점수/기준", "확인", "CRM 판단", "제시 가격"];
  const MARK_NONE = "추적할 차량을 고르세요 — VIS 가 있는 차만";
  const MARK_LIVE = "추적은 저장된 검색 결과에서만 — 이 결과는 미리 보기입니다 (문의가 검색되면 그 결과로)";
  const MARK_TEST = "문의 시험은 추적할 수 없습니다";
  const MARK_OFF = "AAA 추적 요청을 보낼 수 없습니다 — 이 VM 에 MQ(/studio) 접속 정보가 없습니다 (VM 에서 sudo g9crm status 의 [STUDIO] 줄 확인)";
  const MARK_LATE = "수집기 답이 없습니다 — 수집기 v7.12.21 이상인지 확인하세요 (수집기 VM: sudo g9 status)";
  const MARK_HAMMER = "낙찰가는 내부 확인용 — 고객에게 보내지 않음";
  const TRACK_NONE = "AAA 추적 없음 — 차량 제시를 승인하면 그 차들이, 문의·검색에서는 검색 결과에서 고른 차가 추적됩니다";
  const ago = (min: number) => new Date(FIXTURE_NOW.getTime() - min * 60_000).toISOString();
  /** A marks.json request entry (a set the screen asked for, sent and answered unless `over` says otherwise). */
  const markReq = (minAgo: number, over: Partial<CloudMarkInquiry["requests"][number]> = {}): CloudMarkInquiry["requests"][number] => ({
    kind: "set", source: "screen", dispatch_id: null, screen_request: "b".repeat(32), at: ago(minAgo), sent: true, answered_at: ago(minAgo - 1), error: null, ...over,
  });
  /** Each hit row of an open inquiry: its tick's VIS, its chip's state and words (null: none). */
  const markRows = (d: any): Promise<Array<[string | null, string | null, string | null]>> =>
    d.locator("table.hits tbody tr").evaluateAll((trs: Element[]) => trs.map((tr) => {
      const td = tr.querySelector("td.mk");
      const chip = td?.querySelector("[data-mark-state]");
      return [td?.querySelector("input")?.getAttribute("data-mark-vis") ?? null, chip?.getAttribute("data-mark-state") ?? null, chip?.textContent ?? null];
    }));
  const ticked = (d: any): Promise<string[]> => d.locator("input[data-mark-vis]:checked").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-mark-vis")));
  /** inq-0001's first words as the customer card and the [추적 끝] question name it. */
  const INQ1 = `문의 10-11 11:20 — ${XSS_TEXT.slice(0, 60)}…`;

  it("kit 0.12.5 AAA 추적 — kit 0.12.6: in the chat's inquiry strip at 390 px: a real inquiry's hits with a VIS get a tick and their car's chip from marks.json (every state); [AAA 추적 시작 (n대)] sends MARK_SET with exactly {kind, customer_id, inquiry_id, vis} - off with its reason when nothing is ticked or marks.json is off; 문의·검색 is read only (no ticks, no bar - an 임의 검색 and an inquiry with no customer neither); the ticks outlive a refresh and go once the VM took them; [추적 끝] asks, then MARK_CLEAR; [추적 새로 고침] = MARK_LIST; a set unanswered for 10 minutes, a request's error", async () => {
    seed(gcs, markState());
    const { page, problems } = await open(390);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const d = page.locator('[data-inq-strip="inq-0001"]');
      // a tick column first ('선택' - for 제시, 추적 and 사진); a tick per hit with a VIS, the chip of its car in marks.json - none for a car not marked, nothing for a hit without a VIS
      expect(await d.locator("table.hits th").allTextContents()).toEqual(["선택", ...HIT_HEAD]);
      expect(await markRows(d)).toEqual([
        ["KA123456", "active", "추적 중"],
        ["KB200001", "requested", "추적 요청 중"],
        ["KC300002", "expired", "추적 끝 — 14일 재출품 없음"],
        ["KD400003", "cleared", "추적 끝"],
        ["KE500004", "unmarked", "추적 해제"],
        ["KF600005", "unknown_lot", "수집기에 없는 출품"],
        ["KG700006", "no_identity", "식별 불가 — VIN · 차량번호 없음"],
        ["KH800007", "refused", "거절됨"],
        ["KJ900008", null, null],
        [null, null, null],
      ]);
      expect(await d.locator("table.hits tbody tr").last().locator("td.mk").textContent()).toBe("—");
      expect(await d.locator('[data-mark-state="active"]').getAttribute("class")).toBe("pill ok");
      expect(await d.locator('[data-mark-state="refused"]').getAttribute("class")).toBe("pill bad");
      // nothing ticked: [AAA 추적 시작 (0대)] off and why; [추적 끝] (a car tracked) and [추적 새로 고침] on
      const bar = d.locator('[data-mark-bar="inq-0001"]');
      const start = bar.locator('button[data-act="mark-set"]');
      expect(await bar.locator("button").allTextContents()).toEqual(["AAA 추적 시작 (0대)", "추적 끝", "추적 새로 고침"]);
      expect(await start.isDisabled()).toBe(true);
      expect(await start.getAttribute("title")).toBe(MARK_NONE);
      expect(await bar.locator("[data-mark-why]").textContent()).toBe(MARK_NONE);
      expect(await bar.locator('button[data-act="mark-clear"]').isDisabled()).toBe(false);
      expect(await bar.locator('button[data-act="mark-list"]').isDisabled()).toBe(false);
      expect(await bar.locator("[data-mark-news], .status").count()).toBe(0);
      // two ticked: on, the count on it; a new marks.json redraws the list - the ticks stay
      await d.locator('[data-mark-vis="KJ900008"]').check();
      await d.locator('[data-mark-vis="KC300002"]').check();
      expect(await start.textContent()).toBe("AAA 추적 시작 (2대)");
      expect(await start.isDisabled()).toBe(false);
      expect(await start.getAttribute("title")).toBeNull();
      expect(await bar.locator("[data-mark-why]").isHidden()).toBe(true);
      await d.locator('[data-mark-vis="KA123456"]').check();
      await d.locator('[data-mark-vis="KA123456"]').uncheck();
      gcs.put("state/marks.json", marksFile());
      await refreshed(page);
      expect(await ticked(d)).toEqual(["KC300002", "KJ900008"]);
      expect(await start.textContent()).toBe("AAA 추적 시작 (2대)");

      // MARK_SET: the customer, the inquiry and the ticked VIS in the hits' order - nothing else (no lot key)
      await start.click();
      await expect.poll(() => kindReqs("MARK_SET").length, { timeout: 5000 }).toBe(1);
      const r1 = kindReqs("MARK_SET")[0]!;
      expect(reqKeys(r1)).toEqual(["customer_id", "inquiry_id", "kind", "vis"]);
      expect(r1).toMatchObject({ kind: "MARK_SET", customer_id: "cus-1", inquiry_id: "inq-0001", vis: ["KC300002", "KJ900008"] });
      expect(JSON.stringify(r1)).not.toContain("|");
      // waiting for the VM: the request's state under the buttons, all three off
      await bar.locator(".status.wait", { hasText: "VM 처리 대기 — AAA 추적 시작" }).waitFor();
      for (const act of ["mark-set", "mark-clear", "mark-list"]) expect(await bar.locator(`button[data-act="${act}"]`).isDisabled(), act).toBe(true);
      // the VM took it (its own words on what it left out): the cars sent are let go
      gcs.put(`requests/${String(r1.id)}.done.json`, { schema_version: 1, id: r1.id, ok: true, result: "1대는 검색 결과에서 찾지 못해 뺐습니다", at: new Date().toISOString() });
      await bar.locator(".status.ok").waitFor({ timeout: 5000 });
      expect(await bar.locator(".status.ok").textContent()).toBe("VM 이 수집기에 AAA 추적을 요청했습니다 — 1대는 검색 결과에서 찾지 못해 뺐습니다 — 다음 갱신 때 반영됩니다");
      expect(await ticked(d)).toEqual([]);
      expect(await start.textContent()).toBe("AAA 추적 시작 (0대)");

      // the VM sent mark.set and the collector has not answered for 11 minutes; the car asked for shows it
      const m = marksFile();
      const q = m.inquiries[0]!;
      q.requests = [markReq(11, { screen_request: String(r1.id), answered_at: null }), ...q.requests];
      q.cars = [...q.cars, { vis: "KJ900008", house: "K Car", status: "requested", active: false, source: "screen", since: null, until: null, ended: null, events: [] }];
      gcs.put("state/marks.json", m);
      await refreshed(page);
      expect(await bar.locator('[data-mark-news="late"]').textContent()).toBe(MARK_LATE);
      expect(await bar.locator('[data-mark-news="late"]').getAttribute("class")).toBe("status fail");
      expect((await markRows(d))[8]).toEqual(["KJ900008", "requested", "추적 요청 중"]);
      // 9 minutes: not yet; answered: nothing; a request that failed: the VM's words
      q.requests[0] = markReq(9, { answered_at: null });
      gcs.put("state/marks.json", m);
      await refreshed(page);
      expect(await bar.locator("[data-mark-news]").count()).toBe(0);
      q.requests[0] = markReq(11);
      gcs.put("state/marks.json", m);
      await refreshed(page);
      expect(await bar.locator("[data-mark-news]").count()).toBe(0);
      q.requests[0] = markReq(11, { sent: false, answered_at: null, error: MQ_VM_OLD });
      gcs.put("state/marks.json", m);
      await refreshed(page);
      expect(await bar.locator('[data-mark-news="error"]').textContent()).toBe(`실패: ${MQ_VM_OLD}`);

      // [추적 새로 고침] = MARK_LIST {customer_id, inquiry_id}
      await bar.locator('button[data-act="mark-list"]').click();
      await expect.poll(() => kindReqs("MARK_LIST").length, { timeout: 5000 }).toBe(1);
      const r2 = kindReqs("MARK_LIST")[0]!;
      expect(reqKeys(r2)).toEqual(["customer_id", "inquiry_id", "kind"]);
      expect(r2).toMatchObject({ kind: "MARK_LIST", customer_id: "cus-1", inquiry_id: "inq-0001" });
      answer(r2);
      await bar.locator(".status.ok", { hasText: "VM 이 수집기에 추적 상태를 물었습니다 — 다음 갱신 때 반영됩니다" }).waitFor({ timeout: 5000 });
      // [추적 끝]: asked first - 취소 sends nothing; 추적 끝 = MARK_CLEAR {customer_id, inquiry_id}
      await bar.locator('button[data-act="mark-clear"]').click();
      const ask = page.locator('dialog#dlg[data-kind="mark-clear"]');
      expect(await ask.locator("#dlgTitle").textContent()).toBe("AAA 추적 끝");
      expect(await ask.locator("[data-mark-ask]").textContent()).toBe("이 문의의 AAA 추적을 모두 끝냅니다");
      expect(await ask.locator("p.muted").textContent()).toBe(`${XSS_NAME} …0101 · ${INQ1} · 추적 중 1대 · 추적 요청 중 2대`);
      await ask.locator(".dlg-foot button.ghost").click();
      await page.waitForTimeout(300);
      expect(kindReqs("MARK_CLEAR")).toHaveLength(0);
      await bar.locator('button[data-act="mark-clear"]').click();
      await ask.locator('button[data-act="mark-clear-ok"]').click();
      await expect.poll(() => kindReqs("MARK_CLEAR").length, { timeout: 5000 }).toBe(1);
      const r3 = kindReqs("MARK_CLEAR")[0]!;
      expect(reqKeys(r3)).toEqual(["customer_id", "inquiry_id", "kind"]);
      expect(r3).toMatchObject({ kind: "MARK_CLEAR", customer_id: "cus-1", inquiry_id: "inq-0001" });
      expect(await page.locator("dialog#dlg").evaluate((dl: HTMLDialogElement) => dl.open)).toBe(false);
      await bar.locator(".status.wait", { hasText: "VM 처리 대기 — 추적 끝" }).waitFor();
      answer(r3);
      await bar.locator(".status.ok", { hasText: "VM 이 수집기에 AAA 추적 끝을 요청했습니다" }).waitFor({ timeout: 5000 });

      // marks.json off: the VM's words on the three buttons (ticks or not); none given: the screen's
      gcs.put("state/marks.json", { ...marksFile(), available: false, off: "AAA 추적 꺼짐 — 시험용 이유" });
      await refreshed(page);
      await d.locator('[data-mark-vis="KJ900008"]').check();
      expect(await start.textContent()).toBe("AAA 추적 시작 (1대)");
      for (const act of ["mark-set", "mark-clear", "mark-list"]) {
        expect(await bar.locator(`button[data-act="${act}"]`).isDisabled(), act).toBe(true);
        expect(await bar.locator(`button[data-act="${act}"]`).getAttribute("title"), act).toBe("AAA 추적 꺼짐 — 시험용 이유");
      }
      expect(await bar.locator("[data-mark-why]").textContent()).toBe("AAA 추적 꺼짐 — 시험용 이유");
      gcs.put("state/marks.json", { ...marksFile(), available: false, off: null });
      await refreshed(page);
      expect(await start.getAttribute("title")).toBe(MARK_OFF);
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });

      // 문의·검색 is read only (kit 0.12.6): the inquiry's hits with no tick and no bar; an 임의 검색 and an inquiry with no customer neither
      await page.click('nav button[data-tab="inquiries"]');
      await page.click('li[data-inquiry="inq-0001"] .head');
      const ro = page.locator('li[data-inquiry="inq-0001"] .detail');
      expect(await ro.locator("table.hits th").allTextContents()).toEqual(HIT_HEAD);
      expect(await ro.locator("[data-mark-vis], [data-mark-bar]").count()).toBe(0);
      await page.click('li[data-adhoc="tst-0001"] button');
      const t = page.locator("#testOut [data-test-result]");
      expect(await t.locator("table.hits th").allTextContents()).toEqual(HIT_HEAD);
      expect(await t.locator("[data-mark-vis], [data-mark-state], [data-mark-bar]").count()).toBe(0);
      await page.click('li[data-inquiry="inq-0003"] .head');
      const n = page.locator('li[data-inquiry="inq-0003"] .detail');
      expect(await n.locator("table.hits tbody tr").count()).toBe(10);
      expect(await n.locator("[data-mark-vis], [data-mark-bar], [data-mark-state]").count()).toBe(0);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.5 AAA 추적: hits of a search the VM did not store (a live MQ or norm/ dry run - with a rank) get no tick, only their car's chip - the VM finds a car's lot in the stored search only; the bar says why", async () => {
    const st = markState();
    const inq = st.inquiries.inquiries.find((e) => e.id === "inq-0001")!;
    inq.search = { ...inq.search, hits: inq.search.hits.map((x, i) => ({ ...x, rank: i + 1 })) };
    seed(gcs, st);
    const { page, problems } = await open(390);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const d = page.locator('[data-inq-strip="inq-0001"]');
      expect(await d.locator("input[data-mark-vis]").count()).toBe(0);
      const rows = await markRows(d);
      expect(rows[0]).toEqual([null, "active", "추적 중"]);
      expect(rows[8]).toEqual([null, null, null]);
      const live = d.locator("table.hits tbody tr").nth(8).locator("td.mk");
      expect(await live.textContent()).toBe("—");
      expect(await live.getAttribute("title")).toBe(MARK_LIVE);
      const bar = d.locator('[data-mark-bar="inq-0001"]');
      expect(await bar.locator('button[data-act="mark-set"]').isDisabled()).toBe(true);
      expect(await bar.locator('button[data-act="mark-set"]').getAttribute("title")).toBe(MARK_LIVE);
      expect(await bar.locator("[data-mark-why]").textContent()).toBe(MARK_LIVE);
      // [추적 끝] and [추적 새로 고침] of the inquiry's cars stay
      expect(await bar.locator('button[data-act="mark-clear"]').isDisabled()).toBe(false);
      // a stored search whose cars have no VIS: nothing to tick - not a preview
      inq.search = { ...inq.search, hits: inq.search.hits.map((x) => ({ ...x, rank: null, vis: null })) };
      gcs.put("state/inquiries.json", st.inquiries);
      await refreshed(page);
      expect(await bar.locator('button[data-act="mark-set"]').getAttribute("title")).toBe(MARK_NONE);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.5 고객 정보 AAA 추적: the cars tracked now in the head; per inquiry of the customer (newest activity first, named by its time and words, else its number) its cars - VIS · house · chip · since - with the collector's events newest first in their words and a relisting's earlier lots; the hammer price said to be internal; [추적 끝] only where a car is tracked or asked for - asked, then MARK_CLEAR, the VM's refusal on it; another customer's inquiries not there; none · off; markup as text", async () => {
    seed(gcs, markState());
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const info = page.locator("aside.info");
      // after the customer's details (사진 페이지 when there are any), before 거래: the cars tracked now in all its inquiries
      const heads: string[] = await info.locator("h3").allTextContents();
      expect(heads.indexOf("AAA 추적2")).toBeGreaterThan(0);
      expect(heads.indexOf("AAA 추적2")).toBeLessThan(heads.findIndex((x) => x.startsWith("거래")));
      expect(await info.locator("[data-track-inquiry]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-track-inquiry")))).toEqual(["inq-0001", Q_OLD, Q_DONE]);
      const q1 = info.locator('[data-track-inquiry="inq-0001"]');
      expect(await q1.locator(".track-q-head .muted").textContent()).toBe(INQ1);
      expect(await info.locator(`[data-track-inquiry="${Q_OLD}"] .track-q-head .muted`).textContent()).toBe(`문의 ${Q_OLD}`);
      // the cars as the file lists them, each with its chip
      expect(await q1.locator("li[data-track-car]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-track-car")))).toEqual(MARK_VIS.slice(0, 8));
      expect(await q1.locator("li[data-track-car] [data-mark-state]").allTextContents()).toEqual(["추적 중", "추적 요청 중", "추적 끝 — 14일 재출품 없음", "추적 끝", "추적 해제", "수집기에 없는 출품", "식별 불가 — VIN · 차량번호 없음", "거절됨"]);
      const car = (vis: string) => q1.locator(`li[data-track-car="${vis}"]`);
      expect(await car("KA123456").locator(".track-car").textContent()).toBe("KA123456K Car추적 중10-11 10:01 부터");
      expect(await car("KB200001").locator("[data-track-since]").count()).toBe(0);
      expect(await car("KG700006").locator(".track-car").textContent()).toBe("KG700006KOLON식별 불가 — VIN · 차량번호 없음");
      // the collector's events, newest first (the file gave them oldest first), in their words - times in KST
      const kinds = (vis: string) => car(vis).locator("[data-track-event]").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-track-event")));
      expect(await kinds("KA123456")).toEqual(["CROSS_LIST", "RESULT", "PRICE_CHANGE", "RELIST"]);
      expect(await car("KA123456").locator("[data-event-text]").allTextContents()).toEqual([
        `다른 경매장 동시 출품 — 10/14 오토벨 분당 A-3001 ${XSS_NAME}`,
        "결과 — 낙찰 · 낙찰 2,410만원",
        "시작가 변경 — 2,350 → 2,250만원",
        "재출품 — 2026-10-14 K Car 안성 12번 · 시작 2,350만원",
      ]);
      expect(await car("KA123456").locator("[data-track-event] .t").allTextContents()).toEqual(["10-11 11:55", "10-11 11:50", "10-11 11:40", "10-11 11:35"]);
      expect(await car("KA123456").locator('[data-track-event="RELIST"] [data-event-history]').textContent()).toBe(`10/06 K Car 안성 유찰 2,450 · 09/29 오토벨 1134 유찰 2,550 ${XSS_NAME}`);
      expect(await car("KA123456").locator("[data-event-history]").count()).toBe(1);
      expect(await car("KC300002").locator("[data-event-text]").textContent()).toBe("추적 끝 — 14일 동안 재출품 없음 (마지막 경매 2026-09-27)");
      expect(await car("KD400003").locator("[data-track-event]").count()).toBe(0);
      // a result without a hammer price, with its reason
      expect(await info.locator(`[data-track-inquiry="${Q_OLD}"] [data-event-text]`).textContent()).toBe("결과 — 유찰 (희망가 미달)");
      expect(await info.locator(`[data-track-inquiry="${Q_OLD}"] .track-car`).textContent()).toBe("LA123456오토벨추적 중10-01 18:40 부터");
      // a hammer price on the card: said once, under the section
      expect(await info.locator("[data-track-hammer]").textContent()).toBe(MARK_HAMMER);
      // [추적 끝] where a car is tracked or asked for (Q_DONE's ended with the deal); another customer's inquiry is not here
      expect(await info.locator('[data-track-inquiry] button[data-act="track-clear"]').count()).toBe(2);
      expect(await info.locator(`[data-track-inquiry="${Q_DONE}"] button`).count()).toBe(0);
      expect(await info.locator(`[data-track-inquiry="${Q_DONE}"] [data-mark-state]`).allTextContents()).toEqual(["추적 끝", "추적 끝"]);
      expect(await info.locator('[data-track-inquiry="inq-0002"]').count()).toBe(0);
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });

      // [추적 끝] on Q_OLD: asked, then MARK_CLEAR for that inquiry; the VM's refusal shows on it
      const old = info.locator(`[data-track-inquiry="${Q_OLD}"]`);
      await old.locator('button[data-act="track-clear"]').click();
      const dlg = page.locator('dialog#dlg[data-kind="mark-clear"]');
      expect(await dlg.locator("[data-mark-ask]").textContent()).toBe("이 문의의 AAA 추적을 모두 끝냅니다");
      expect(await dlg.locator("p.muted").textContent()).toBe(`${XSS_NAME} …0101 · 문의 ${Q_OLD} · 추적 중 1대`);
      await dlg.locator('button[data-act="mark-clear-ok"]').click();
      await expect.poll(() => kindReqs("MARK_CLEAR").length, { timeout: 5000 }).toBe(1);
      const r = kindReqs("MARK_CLEAR")[0]!;
      expect(reqKeys(r)).toEqual(["customer_id", "inquiry_id", "kind"]);
      expect(r).toMatchObject({ kind: "MARK_CLEAR", customer_id: "cus-1", inquiry_id: Q_OLD });
      await old.locator(".status.wait", { hasText: "VM 처리 대기 — 추적 끝" }).waitFor();
      expect(await old.locator('button[data-act="track-clear"]').isDisabled()).toBe(true);
      expect(await q1.locator('button[data-act="track-clear"]').isDisabled()).toBe(false);
      answer(r, false, "이 문의에 추적 중인 차량이 없습니다");
      await old.locator(".status.fail").waitFor({ timeout: 5000 });
      expect(await old.locator(".status.fail").textContent()).toBe("실패: 이 문의에 추적 중인 차량이 없습니다");
      // what marks.json says of an inquiry's requests shows on the card too
      const m = marksFile();
      m.inquiries[0]!.requests.unshift(markReq(12, { answered_at: null }));
      gcs.put("state/marks.json", m);
      await refreshed(page);
      expect(await q1.locator('[data-mark-news="late"]').textContent()).toBe(MARK_LATE);
      // marks.json off: the VM's words, [추적 끝] off
      gcs.put("state/marks.json", { ...marksFile(), available: false, off: "AAA 추적 꺼짐 — 시험용 이유" });
      await refreshed(page);
      expect(await info.locator("[data-track-off]").textContent()).toBe("AAA 추적 꺼짐 — 시험용 이유");
      expect(await q1.locator('button[data-act="track-clear"]').isDisabled()).toBe(true);
      expect(await q1.locator('button[data-act="track-clear"]').getAttribute("title")).toBe("AAA 추적 꺼짐 — 시험용 이유");
      // a customer with no marked car: none, 0
      await page.click('button.contact[data-customer="cus-2"]');
      expect(await info.locator("h3", { hasText: "AAA 추적" }).textContent()).toBe("AAA 추적0");
      expect(await info.locator('[data-track="none"]').textContent()).toBe(TRACK_NONE);
      expect(await info.locator("[data-track-hammer]").count()).toBe(0);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.5: a set the collector has not answered says so once its 10 minutes are up, without a new state file - the inquiry list and the customer card are drawn again then", async () => {
    const m = marksFile();
    m.inquiries[0]!.requests.unshift(markReq(9, { answered_at: null }));
    seed(gcs, markState(m));
    const { page, problems } = await open(1440, (p) => p.clock.install({ time: FIXTURE_NOW }));
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const bar = page.locator('[data-inq-strip="inq-0001"] [data-mark-bar="inq-0001"]');
      await bar.waitFor();
      expect(await bar.locator("[data-mark-news]").count()).toBe(0);
      await page.clock.setFixedTime(new Date(FIXTURE_NOW.getTime() + 2 * 60_000));
      await page.clock.runFor(61_000);
      await expect.poll(() => bar.locator('[data-mark-news="late"]').count(), { timeout: 5000 }).toBe(1);
      expect(await bar.locator('[data-mark-news="late"]').textContent()).toBe(MARK_LATE);
      expect(await page.locator('aside.info [data-track-inquiry="inq-0001"] [data-mark-news="late"]').textContent()).toBe(MARK_LATE);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.5: no marks.json (a VM before 0.12.5) - the hits as before (no tick column, no bar - a 문의 시험 neither), no AAA 추적 on the customer card, 요약 lists the file as 없음, no console errors; marks.json appearing turns them on", async () => {
    seed(gcs, markState(null));
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="inquiries"]');
      await page.click('li[data-inquiry="inq-0001"] .head');
      const d = page.locator('li[data-inquiry="inq-0001"] .detail');
      expect(await d.locator("table.hits th").allTextContents()).toEqual(HIT_HEAD);
      expect(await d.locator("table.hits tbody tr").first().locator("td").count()).toBe(7);
      expect(await page.locator("[data-mark-vis], [data-mark-bar], [data-mark-state], [data-mark-news]").count()).toBe(0);
      await page.click('li[data-adhoc="tst-0001"] button');
      expect(await page.locator("#testOut [data-test-result] table.hits").count()).toBe(1);
      expect(await page.locator("[data-mark-bar]").count()).toBe(0);
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      // the chat's inquiry strip without marks.json: no tick column, no bar
      expect(await page.locator('[data-inq-strip="inq-0001"] table.hits th').allTextContents()).toEqual(HIT_HEAD);
      expect(await page.locator('[data-inq-strip="inq-0001"] [data-mark-bar]').count()).toBe(0);
      expect(await page.locator("aside.info h3", { hasText: "AAA 추적" }).count()).toBe(0);
      expect(await page.locator("[data-track-inquiry], [data-track], [data-track-count]").count()).toBe(0);
      await page.click('nav button[data-tab="summary"]');
      const files = () => page.locator("#tab-summary .card", { hasText: "상태 파일" }).locator("dt, dd").allTextContents();
      expect((await files()).slice(-2)).toEqual(["AAA 추적", "없음"]);
      // the VM is updated to 0.12.5: its marks.json turns it all on
      gcs.put("state/marks.json", marksFile());
      await refreshed(page);
      const last = (await files()).slice(-2);
      expect(last[0]).toBe("AAA 추적");
      expect(last[1]).toMatch(/^만든 시각 2026-10-11 11:59 · 올린 시각 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u);
      await page.click('nav button[data-tab="chat"]');
      expect(await page.locator("aside.info h3", { hasText: "AAA 추적" }).textContent()).toBe("AAA 추적2");
      expect(await page.locator('[data-inq-strip="inq-0001"] [data-mark-bar="inq-0001"]').count()).toBe(1);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.6 대화 › 인쿼리 단계 at 390 px: the strip's steps (인쿼리 → 탐색 → 제시); [탐색] = INQUIRY_SEARCH {customer_id, inquiry_id}; [차량 제시 (n대)] off until a search is stored and a pick ticked, then PROPOSAL_DRAFT {customer_id, inquiry_id, vis} of the ticked picks only - they are let go once the VM took it; the offer on the strip and on 문의·검색's step pill; [사진 보기 (n대)] = SEARCH_THUMBS of the ticked cars (else the first 10 shown), the view job's photos read through getThumbs · getThumbPack", async () => {
    const st = markState();
    seed(gcs, st);
    const ago = (m: number) => new Date(FIXTURE_NOW.getTime() - m * 60_000).toISOString();
    const JOB_V = "0d".repeat(16);
    const { page, problems } = await open(390);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const d = page.locator('[data-inq-strip="inq-0001"]');
      const search = d.locator('button[data-act="inq-search"]');
      const propose = d.locator('button[data-act="inq-propose"]');
      const photos = d.locator('button[data-act="inq-photos"]');
      // 1 인쿼리: nothing stored yet - [탐색] the next step, 제시 off with why, 사진 of the first 10 shown (9 with a VIS)
      expect(await d.getAttribute("data-step")).toBe("1");
      expect(await d.locator('.steps [aria-current="step"]').textContent()).toBe("1 인쿼리");
      expect(await d.locator("[data-inq-search]").textContent()).toBe("미리 보기 (저장 전) · 검색 10 · 추천 1 · 제외 0");
      expect(await search.textContent()).toBe("탐색 (검색 저장)");
      expect(await search.isDisabled()).toBe(false);
      expect(await propose.textContent()).toBe("차량 제시 (0대)");
      expect(await propose.isDisabled()).toBe(true);
      expect(await propose.getAttribute("title")).toBe("먼저 [탐색]으로 검색을 저장하세요");
      expect(await photos.textContent()).toBe("사진 보기 (9대)");
      await search.click();
      await expect.poll(() => kindReqs("INQUIRY_SEARCH").length, { timeout: 5000 }).toBe(1);
      const r1 = kindReqs("INQUIRY_SEARCH")[0]!;
      expect(reqKeys(r1)).toEqual(["customer_id", "inquiry_id", "kind"]);
      expect(r1).toMatchObject({ kind: "INQUIRY_SEARCH", customer_id: "cus-1", inquiry_id: "inq-0001" });
      doneWith(r1, "검색 10대 · 추천 1대 저장 — 거래는 탐색 이후 단계라 그대로");
      await d.locator(".status.ok").waitFor({ timeout: 5000 });

      // 2 탐색: the VM stored the search - a car not a pick ticked: 제시 still off (why), 사진 of the ticked car
      const inq = st.inquiries.inquiries.find((e) => e.id === "inq-0001")!;
      inq.search = { ...inq.search, stored: true };
      inq.step = 2;
      gcs.put("state/inquiries.json", st.inquiries);
      await refreshed(page);
      expect(await d.getAttribute("data-step")).toBe("2");
      expect(await d.locator('.steps [aria-current="step"]').textContent()).toBe("2 탐색");
      expect(await d.locator(".steps span.done").allTextContents()).toEqual(["1 인쿼리"]);
      expect(await d.locator("[data-inq-search]").textContent()).toBe("탐색 저장 11:25 · 검색 10 · 추천 1 · 제외 0");
      expect(await search.textContent()).toBe("다시 탐색");
      await d.locator('[data-mark-vis="KC300002"]').check();
      expect(await propose.textContent()).toBe("차량 제시 (0대)");
      expect(await propose.isDisabled()).toBe(true);
      expect(await propose.getAttribute("title")).toBe("제시할 추천 차를 고르세요 (CRM 판단이 추천인 차)");
      expect(await photos.textContent()).toBe("사진 보기 (1대)");
      await d.locator('[data-mark-vis="KA123456"]').check();
      expect(await propose.textContent()).toBe("차량 제시 (1대)");
      expect(await propose.isDisabled()).toBe(false);
      await propose.click();
      await expect.poll(() => kindReqs("PROPOSAL_DRAFT").length, { timeout: 5000 }).toBe(1);
      const r2 = kindReqs("PROPOSAL_DRAFT")[0]!;
      expect(reqKeys(r2)).toEqual(["customer_id", "inquiry_id", "kind", "vis"]);
      expect(r2).toMatchObject({ kind: "PROPOSAL_DRAFT", customer_id: "cus-1", inquiry_id: "inq-0001", vis: ["KA123456"] });
      doneWith(r2, "dsp-0100");
      await d.locator(".status.ok").waitFor({ timeout: 5000 });
      // the pick sent is let go; the other tick stays
      expect(await d.locator('[data-mark-vis="KA123456"]').isChecked()).toBe(false);
      expect(await d.locator('[data-mark-vis="KC300002"]').isChecked()).toBe(true);
      expect(await propose.textContent()).toBe("차량 제시 (0대)");

      // 3 제시: the offer on the strip, and on 문의·검색 (read only) - its step pill and the offer line
      inq.step = 3;
      inq.offers = [{ dispatch_id: "dsp-0100", status: "pending_approval", at: ago(5), decided_at: null, cars: 1, vis: ["KA123456"], send_state: null }];
      gcs.put("state/inquiries.json", st.inquiries);
      await refreshed(page);
      expect(await d.getAttribute("data-step")).toBe("3");
      expect(await d.locator(".steps span.done").allTextContents()).toEqual(["1 인쿼리", "2 탐색"]);
      expect(await d.locator("[data-inq-offers]").textContent()).toBe("제시 1대 · 승인 대기 · 11:55");
      expect(await noHorizontalScroll(page)).toBe(true);

      // [사진 보기 (1대)]: SEARCH_THUMBS of the ticked car, the VM's view job, its photos as data:image/jpeg only
      await photos.click();
      const dlg = page.locator('dialog#dlg[data-kind="search-photos"]');
      await dlg.waitFor();
      expect(await dlg.locator("#dlgTitle").textContent()).toBe(`사진 보기 — ${XSS_NAME} …0101 · ${INQ1}`);
      await expect.poll(() => kindReqs("SEARCH_THUMBS").length, { timeout: 5000 }).toBe(1);
      const r3 = kindReqs("SEARCH_THUMBS")[0]!;
      expect(reqKeys(r3)).toEqual(["inquiry_id", "kind", "vis"]);
      expect(r3).toMatchObject({ kind: "SEARCH_THUMBS", inquiry_id: "inq-0001", vis: ["KC300002"] });
      expect(await dlg.locator(".status.wait").textContent()).toBe("VM 이 썸네일 작업을 만드는 중… (5초마다 확인)");
      const kc = jobVehicle("KC300002", [{ site: "kcar", idx: [1, 2, 3] }]);
      gcs.put(`state/thumbs/${JOB_V}.json`, thumbJobFile(JOB_V, [kc], { customer_id: null, dispatch_id: null } as unknown as Partial<ThumbJobFile>));
      putPacks(gcs, JOB_V, kc);
      doneWith(r3, `state/thumbs/${JOB_V}.json`);
      await expect.poll(() => dlg.locator('[data-photo-car="KC300002"] img').count(), { timeout: 10_000 }).toBe(3);
      expect(await dlg.locator('[data-photo-car="KC300002"] .label').textContent()).toBe("VIS KC300002 · 3장");
      expect(await dialogSafe(page)).toEqual({ xss: null, tags: 0, imgs: true });
      expect(await dlg.textContent()).toContain("내부 확인용 — 경매장 사진은 고객에게 보내지 않습니다");
      await dlg.locator(".dlg-foot button", { hasText: "닫기" }).click();

      // 문의·검색: read only - the step pill and the offer, no [탐색] · [차량 제시] · ticks there
      await page.click('nav button[data-tab="inquiries"]');
      const li = page.locator('li[data-inquiry="inq-0001"]');
      expect(await li.locator("[data-inq-step]").textContent()).toBe("3 제시");
      expect(await li.locator("[data-inq-offers]").textContent()).toBe("제시 1대 · 승인 대기 · 11:55");
      await li.locator(".head").click();
      expect(await li.locator('[data-act="inq-search"], [data-act="inq-propose"], [data-mark-vis]').count()).toBe(0);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.10 ③ 자동 탐색 at 390 px: a search the VM ran by itself as the inquiry came in reads '자동 탐색 hh:mm' and its picks say what to do with them (고르고 [차량 제시] → 발송 승인 → AAA 추적); an inquiry not stored yet says it waits, failed (again at its time, or use [탐색]) or was skipped and why; each tracked car's newest event under its chip; 문의·검색 and a deal at 1 of an inquiry say 자동 탐색", async () => {
    const st = markState();
    const at = (m: number) => new Date(FIXTURE_NOW.getTime() - m * 60_000).toISOString();
    const inq = st.inquiries.inquiries.find((e) => e.id === "inq-0001")!;
    inq.search = { ...inq.search, stored: true, auto: true };
    inq.step = 2;
    st.inquiries.auto_search = true;
    // three more inquiries of cus-1 with nothing stored: waiting, failed (again later · given up), skipped
    const bare = (id: string, min: number, auto_search: CloudInquiry["auto_search"]): CloudInquiry => ({
      ...inq, id, no: null, at: at(min), step: 1, offers: [], auto_search,
      search: { ...inq.search, stored: false, auto: false, backend: "mq", hits: [], hits_total: 0, picks: 0, excluded: 0, at: null },
    });
    st.inquiries.inquiries.push(
      bare("inq-0101", 4, { state: "waiting", at: null, attempts: 0, next_at: null, reason: null }),
      bare("inq-0102", 6, { state: "failed", at: at(6), attempts: 1, next_at: new Date(FIXTURE_NOW.getTime() + 4 * 60_000).toISOString(), reason: "AAA 검색 대신 norm/ 자료로 찾지 못했습니다" }),
      bare("inq-0103", 8, { state: "failed", at: at(8), attempts: 3, next_at: null, reason: "AAA 검색 대신 norm/ 자료로 찾지 못했습니다" }),
      bare("inq-0104", 9, { state: "skipped", at: at(9), attempts: 1, next_at: null, reason: AUTO_SEARCH_WITHDRAWN }),
      // its next try is due (the next pass takes it)
      bare("inq-0105", 12, { state: "failed", at: at(12), attempts: 1, next_at: at(2), reason: "AAA 검색 대신 norm/ 자료로 찾지 못했습니다" }),
      // stored, its pick without a VIS (AAA files before enc-2.3.0): nothing to tick
      { ...inq, id: "inq-0106", no: null, at: at(14), step: 2, offers: [], auto_search: null,
        search: { ...inq.search, stored: true, auto: true, hits_total: 1, picks: 1, excluded: 0, hits: [{ ...inq.search.hits[0]!, vis: null }] } },
    );
    // a deal of cus-1 at 1 from an inquiry: its next step is the inquiry's automatic search
    const d7 = st.customers.deals.find((x) => x.deal_id === "D-0007")!;
    st.customers.deals.push({ ...d7, deal_id: "D-0031", customer_id: "cus-1", title: "쏘렌토 자동 탐색", status: "open", stage: 1, inquiry_id: "inq-0101", inquiry_no: null });
    // one of an inquiry the VM gave up on: the plain [탐색] step
    st.customers.deals.push({ ...d7, deal_id: "D-0032", customer_id: "cus-1", title: "쏘렌토 탐색 실패", status: "open", stage: 1, inquiry_id: "inq-0103", inquiry_no: null });
    seed(gcs, st);
    const { page, problems } = await open(390, (p) => p.clock.setFixedTime(FIXTURE_NOW));
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const d = page.locator('[data-inq-strip="inq-0001"]');
      expect(await d.locator("[data-inq-search]").textContent()).toBe("자동 탐색 11:25 · 검색 10 · 추천 1 · 제외 0");
      expect(await d.locator("[data-inq-rec]").evaluate((e) => [e.getAttribute("data-inq-rec"), e.className, e.textContent])).toEqual(["1", "note",
        "추천 1대 — 고를 차에 표시하고 [차량 제시] → 발송 승인 → AAA 추적(마킹) · 추적 사건은 각 차의 선택 칸에"]);
      expect(await d.locator("[data-inq-auto]").count()).toBe(0);
      // the tracked cars' newest event under their chips (the customer card lists them all)
      const ka = d.locator("tr", { has: page.locator('[data-mark-vis="KA123456"]') });
      expect(await ka.locator("[data-mark-last]").getAttribute("data-mark-last")).toBe("CROSS_LIST");
      expect(await ka.locator("[data-mark-last]").textContent()).toBe(`다른 경매장 동시 출품 — 10/14 오토벨 분당 A-3001 ${XSS_NAME} · 10-11 11:55`);
      const kc = d.locator("tr", { has: page.locator('[data-mark-vis="KC300002"]') });
      expect(await kc.locator("[data-mark-last]").textContent()).toBe("추적 끝 — 14일 동안 재출품 없음 (마지막 경매 2026-09-27) · 10-11 10:20");
      expect(await d.locator("tr", { has: page.locator('[data-mark-vis="KB200001"]') }).locator("[data-mark-last]").count()).toBe(0);
      // the inquiries not stored yet
      const auto = (id: string) => page.locator(`[data-inq-strip="${id}"] [data-inq-auto]`).evaluate((e) => [e.getAttribute("data-inq-auto"), e.className, e.textContent]);
      expect(await auto("inq-0101")).toEqual(["waiting", "muted", "자동 탐색 대기 — 곧 이 문의의 조건으로 AAA 검색을 돌려 저장합니다 (보내는 것 없음)"]);
      expect(await auto("inq-0102")).toEqual(["failed", "note bad", "자동 탐색 실패 1번 — AAA 검색 대신 norm/ 자료로 찾지 못했습니다 · 12:04 에 다시"]);
      expect(await auto("inq-0103")).toEqual(["failed", "note bad", "자동 탐색 실패 3번 — AAA 검색 대신 norm/ 자료로 찾지 못했습니다 · [탐색] 으로 다시 검색하세요"]);
      expect(await auto("inq-0104")).toEqual(["skipped", "muted", `자동 탐색 안 함 — ${AUTO_SEARCH_WITHDRAWN}`]);
      expect(await auto("inq-0105")).toEqual(["failed", "note bad", "자동 탐색 실패 1번 — AAA 검색 대신 norm/ 자료로 찾지 못했습니다 · 곧 다시"]);
      // a pick without a VIS cannot be ticked: the hint says so instead of asking for it
      expect(await page.locator('[data-inq-strip="inq-0106"] [data-inq-rec]').evaluate((e) => [e.getAttribute("data-inq-rec"), e.className, e.textContent])).toEqual(["0", "muted",
        "추천 1대 — VIS 가 없어 고를 수 없음 ([다시 탐색] — AAA 자료에 VIS 가 생기면)"]);
      for (const id of ["inq-0101", "inq-0102", "inq-0103", "inq-0104", "inq-0105"]) expect(await page.locator(`[data-inq-strip="${id}"] [data-inq-rec]`).count(), id).toBe(0);
      expect(await page.locator('[data-inq-strip="inq-0101"] button[data-act="inq-search"]').isDisabled()).toBe(false);
      expect(await noHorizontalScroll(page)).toBe(true);
      // 문의·검색: the list says 자동 탐색, the search's time too
      await page.click('nav button[data-tab="inquiries"]');
      const li = page.locator('li[data-inquiry="inq-0001"]');
      expect(await li.locator(".head .be").textContent()).toBe("자동 탐색 · 검색 10 · 추천 1");
      await li.locator(".head").click();
      const when = await li.locator("dl.sum dt").evaluateAll((els) => els.filter((e) => e.textContent === "검색 시각").map((e) => e.nextElementSibling?.textContent ?? null));
      expect(when).toHaveLength(1);
      expect(when[0]).toMatch(/ · 자동 탐색 \(문의가 들어올 때 CRM 이 저절로\)$/);
      // the deal at 1 of an inquiry: its next step is the automatic search
      await page.click('nav button[data-tab="deals"]');
      expect(await page.textContent('button.deal-tile[data-deal="D-0031"] .next strong')).toBe("탐색 — 문의의 자동 탐색 저장 (아니면 대화의 [탐색], 자동으로 넘어감)");
      expect(await page.textContent('button.deal-tile[data-deal="D-0032"] .next strong')).toBe("탐색 — 대화의 [탐색] (검색 저장, 자동으로 넘어감)");
      // switched off (or a VM before 0.12.10): the plain [탐색] step
      st.inquiries.auto_search = false;
      gcs.put("state/inquiries.json", st.inquiries);
      await refreshed(page);
      expect(await page.textContent('button.deal-tile[data-deal="D-0031"] .next strong')).toBe("탐색 — 대화의 [탐색] (검색 저장, 자동으로 넘어감)");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.6 메시지 단계 · ERP 단계: each bubble's stage chip (Claude's reading with its sureness and reasons, staff's with Claude's when they differ, none yet) opens the stage picker - 0 해당 없음 and the 13 stages - and [저장] sends MESSAGE_STAGE {message_id, stage}; a message's stage above the open deal's is the assist's suggestion; the deal dialog lists what the ERP shows per stage (erp_facts), the deal's own marked", async () => {
    const st = syntheticState();
    const m1 = st.messages.messages.find((x) => x.message_id === "msg-001")!;
    const d12 = st.customers.deals.find((x) => x.deal_id === "D-0012")!;
    d12.erp_facts = [{ stage: 5, what: "P/I PI-2026-0012", date: "2026-10-01" }, { stage: 7, what: "입금 5,520 USD", date: "2026-10-08" }];
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const chip = page.locator('[data-message="msg-001"] .stage-chip');
      expect(await chip.textContent()).toBe("1 인쿼리");
      expect(await chip.getAttribute("data-by")).toBe("claude");
      expect(await chip.getAttribute("title")).toBe(`Claude 가 읽음 · 확신 82% · 근거: ${XSS_NAME} — 눌러서 고치기`);
      // at the deal's stage 5 a message read as 1 suggests nothing
      expect(await page.locator('.assist[data-suggest="msg-001"]').count()).toBe(0);
      await chip.click();
      const dlg = page.locator('dialog#dlg[data-kind="msg-stage"]');
      await dlg.waitFor();
      const opts = await dlg.locator("select option").evaluateAll((els) => els.map((e) => [(e as HTMLOptionElement).value, (e as HTMLOptionElement).selected]));
      expect(opts.map((o) => o[0])).toEqual(["0", ...Array.from({ length: 13 }, (_, i) => String(i + 1))]);
      expect(opts.filter((o) => o[1]).map((o) => o[0])).toEqual(["1"]);
      expect(await dlg.locator("[data-msg-stage-now]").textContent()).toBe(`Claude 가 읽음 · 확신 82% · 근거: ${XSS_NAME} — 지금: 1 인쿼리`);
      await dlg.locator("select").selectOption("9");
      await dlg.locator('button[data-act="msg-stage-save"]').click();
      await expect.poll(() => screenReqs().filter((r) => r.kind === "MESSAGE_STAGE").length, { timeout: 5000 }).toBe(1);
      const r = screenReqs().find((x) => x.kind === "MESSAGE_STAGE")!;
      expect(reqKeys(r)).toEqual(["kind", "message_id", "stage"]);
      expect(r).toMatchObject({ kind: "MESSAGE_STAGE", message_id: "msg-001", stage: 9 });

      // staff's stage, Claude's beside it; a message with none yet
      await page.click('button.contact[data-customer="cus-3"]');
      const c4 = page.locator('[data-message="msg-004"] .stage-chip');
      expect(await c4.textContent()).toBe("6 송금");
      expect(await c4.getAttribute("class")).toBe("stage-chip staff");
      expect(await c4.getAttribute("title")).toBe("담당자가 정함 (Claude: 7 입금 확인) — 눌러서 고치기");
      await page.click('button.contact[data-customer="cus-2"]');
      const none = page.locator("[data-message] .stage-chip.none").first();
      expect(await none.textContent()).toBe("단계 —");
      expect(await none.getAttribute("title")).toBe("단계를 아직 읽지 않았습니다 — 눌러서 정하기");

      // Claude read msg-001 as 6 송금 (above the deal's 5): the assist suggests the move, staff decides
      m1.stage = { no: 6, by: "claude", claude_no: 6, conf: 0.82, why: [] };
      gcs.put("state/messages.json", st.messages);
      await refreshed(page);
      await page.click('button.contact[data-customer="cus-1"]');
      const assist = page.locator('.assist[data-suggest="msg-001"]');
      expect(await assist.locator("p").textContent()).toBe(`대화 단계 (Claude 82%) — ${D12_TITLE} · 5 견적 전송 → 6 송금`);
      expect(await assist.locator('button[data-act="suggest-stage"]').textContent()).toBe("단계 반영");

      // the deal dialog: what the ERP shows per stage, the deal's own (5) marked done
      await page.click('[data-deal-strip="D-0012"]');
      const facts = page.locator("dialog#dlg [data-erp-facts]");
      expect(await facts.locator(".label").textContent()).toBe("ERP 가 보여 주는 단계 (제안만 — 담당자가 반영)");
      expect(await facts.locator("li").evaluateAll((els) => els.map((e) => [e.getAttribute("data-fact"), e.className, e.textContent]))).toEqual([
        ["5", "done", "5견적 전송 — P/I PI-2026-0012 · 2026-10-01 ✓"],
        ["7", "", "7입금 확인 — 입금 5,520 USD · 2026-10-08"],
      ]);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.6 review: a message nobody has read opens the stage picker on '— 단계를 고르세요 —', never 0 해당 없음 - [저장] there says so and sends nothing; 0 picked on purpose still goes", async () => {
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-2"]');
      const chip = page.locator('[data-message="msg-002"] .stage-chip');
      expect(await chip.getAttribute("class")).toBe("stage-chip none");
      await chip.click();
      const dlg = page.locator('dialog#dlg[data-kind="msg-stage"]');
      await dlg.waitFor();
      const opts = await dlg.locator("select option").evaluateAll((els) => els.map((e) => [(e as HTMLOptionElement).value, (e as HTMLOptionElement).selected, (e as HTMLOptionElement).disabled]));
      expect(opts[0]).toEqual(["", true, true]);
      expect(opts.slice(1).map((o) => o[0])).toEqual(["0", ...Array.from({ length: 13 }, (_, i) => String(i + 1))]);
      expect(opts.slice(1).some((o) => o[1])).toBe(false);
      expect(await dlg.locator("select").inputValue()).toBe("");
      expect(await dlg.locator("select option:checked").textContent()).toBe("— 단계를 고르세요 —");
      // [저장] on the placeholder: the dialog stays, says why, nothing written (Number('') would have been 0)
      await dlg.locator('button[data-act="msg-stage-save"]').click();
      await dlg.locator("#dlgErr", { hasText: "단계를 고르세요" }).waitFor();
      expect(await dlg.isVisible()).toBe(true);
      expect(screenReqs().filter((r) => r.kind === "MESSAGE_STAGE")).toEqual([]);
      // 0 해당 없음 picked on purpose is a staff label like any other
      await dlg.locator("select").selectOption("0");
      await dlg.locator('button[data-act="msg-stage-save"]').click();
      await expect.poll(() => screenReqs().filter((r) => r.kind === "MESSAGE_STAGE").length, { timeout: 5000 }).toBe(1);
      const r = screenReqs().find((x) => x.kind === "MESSAGE_STAGE")!;
      expect(reqKeys(r)).toEqual(["kind", "message_id", "stage"]);
      expect(r).toMatchObject({ kind: "MESSAGE_STAGE", message_id: "msg-002", stage: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.6 review: the stage dialog to 13 서류 records a document only when one is picked - an ERP hint to 13 and a message's stage 13 open on '— (기록 안 함)' and send DEAL_STAGE {stage, stages} with no doc; a doc.* label preselects its document; 서류 기록 at 13 with none picked asks for one ('기록할 서류를 고르세요'), other same-stage picks stay '이미 N단계입니다'", async () => {
    const st = syntheticState();
    const m1 = st.messages.messages.find((x) => x.message_id === "msg-001")!;
    const d12 = st.customers.deals.find((x) => x.deal_id === "D-0012")!;
    d12.stage = 12;
    d12.stage_hint = { to: 13, why: "서류", amount_krw: null, add_krw: null, date: "2026-10-20" };
    m1.stage = { no: 13, by: "claude", claude_no: 13, conf: 0.9, why: [] };
    seed(gcs, st);
    const { page, problems } = await open(1440);
    const card = page.locator('aside.info .deal-card[data-deal="D-0012"]');
    const docs = async () => [await page.inputValue("#stDoc"), await page.inputValue("#stDocState"), await page.locator("#stDocState").isDisabled()];
    const saved = async (n: number) => {
      await expect.poll(() => kindReqs("DEAL_STAGE").length, { timeout: 5000 }).toBe(n);
      const r = kindReqs("DEAL_STAGE")[n - 1]!;
      answer(r);
      // answered: the deal's request is no longer pending (the next dialog's request would be dropped while it is)
      await expect.poll(() => card.locator(".status.wait").count(), { timeout: 5000 }).toBe(0);
      expect(await card.locator(".status.ok").count()).toBe(1);
      return r;
    };
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      // the ERP's 말소 fact: no document is said to be asked for
      expect(await card.locator("[data-stage-hint] p").textContent()).toBe("ERP: 서류 — 단계 13 로?");
      await card.locator('[data-act="hint-stage"]').click();
      expect(await page.inputValue("#stTo")).toBe("13");
      expect(await page.locator("#stDoc option").evaluateAll((els) => els.map((e) => [(e as HTMLOptionElement).value, e.textContent]))).toEqual([["", "— (기록 안 함)"], ["export_declaration", "수출신고필증 (수출 면장)"], ["deregistration", "말소증"]]);
      expect(await docs()).toEqual(["", "requested", true]);
      await page.click('[data-act="stage-save"]');
      const r1 = await saved(1);
      expect(reqKeys(r1)).toEqual(["deal_id", "kind", "stage", "stages"]);
      expect(r1).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 13, stages: 13 });

      // the message read as 13: the assist's suggestion, no document either
      const assist = page.locator('.assist[data-suggest="msg-001"]');
      expect(await assist.locator("p").textContent()).toBe(`대화 단계 (Claude 90%) — ${D12_TITLE} · 12 출고 → 13 서류`);
      await assist.locator('[data-act="suggest-stage"]').click();
      expect(await docs()).toEqual(["", "requested", true]);
      await page.click('[data-act="stage-save"]');
      const r2 = await saved(2);
      expect(reqKeys(r2)).toEqual(["deal_id", "kind", "message_id", "stage", "stages"]);
      expect(r2).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 13, stages: 13, message_id: "msg-001" });

      // a customer asking for the 말소증 (doc.deregistration): the dialog starts on that document, asked for
      m1.labels = [...m1.labels, { label: "doc.deregistration", source: "rules", confidence: 0.9 }];
      gcs.put("state/messages.json", st.messages);
      await refreshed(page);
      expect(await assist.locator("p").textContent()).toBe(`서류 요청 — ${D12_TITLE} · 12 출고 → 13 서류 (말소증 요청)`);
      await assist.locator('[data-act="suggest-stage"]').click();
      expect(await docs()).toEqual(["deregistration", "requested", false]);
      await page.click('[data-act="stage-save"]');
      const r3 = await saved(3);
      expect(r3).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 13, stages: 13, doc: { kind: "deregistration", state: "requested" }, message_id: "msg-001" });

      // below 13, the same stage picked again with nothing to record is still '이미 N단계입니다'
      await page.click('[data-deal-strip="D-0012"]');
      await page.click('#dlg [data-act="deal-pick"]');
      expect(await page.inputValue("#stTo")).toBe("12");
      await page.click('[data-act="stage-save"]');
      await page.locator("#dlgErr", { hasText: "이미 12단계입니다 — 다른 단계를 고르세요" }).waitFor();
      await page.locator("#dlg .dlg-foot button", { hasText: "취소" }).click();
      expect(kindReqs("DEAL_STAGE")).toHaveLength(3);

      // at 13: 서류 기록 with no document picked asks for the document (13 is the last stage); a picked one goes
      d12.stage = 13;
      d12.stage_hint = null;
      m1.labels = m1.labels.filter((l) => l.label !== "doc.deregistration");
      gcs.put("state/customers.json", st.customers);
      gcs.put("state/messages.json", st.messages);
      await refreshed(page);
      await page.click('[data-deal-strip="D-0012"]');
      const next = page.locator('#dlg [data-act="deal-next"]');
      expect(await next.textContent()).toBe("서류 기록");
      await next.click();
      expect([await page.inputValue("#stTo"), ...(await docs())]).toEqual(["13", "", "requested", true]);
      await page.click('[data-act="stage-save"]');
      await page.locator("#dlgErr", { hasText: "기록할 서류를 고르세요" }).waitFor();
      expect(await page.locator("#dlgErr").textContent()).toBe("기록할 서류를 고르세요");
      expect(kindReqs("DEAL_STAGE")).toHaveLength(3);
      await page.selectOption("#stDoc", "export_declaration");
      expect(await page.locator("#stDocState").isDisabled()).toBe(false);
      await page.selectOption("#stDocState", "sent");
      await page.click('[data-act="stage-save"]');
      const r4 = await saved(4);
      expect(r4).toMatchObject({ kind: "DEAL_STAGE", deal_id: "D-0012", stage: 13, stages: 13, doc: { kind: "export_declaration", state: "sent" } });
      // every one of them passes the VM's checks
      for (const r of [r1, r2, r3, r4]) expect(checkRequest(r, String(r.id), [OWNER]), JSON.stringify(r)).toMatchObject({ ok: true });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.6 review: a rejected offer reads 반려 on the chat's inquiry strip and in 문의·검색 - never the raw status", async () => {
    const st = syntheticState();
    const inq = st.inquiries.inquiries.find((e) => e.id === "inq-0001")!;
    inq.offers = [{ dispatch_id: "dsp-0100", status: "rejected", at: new Date(FIXTURE_NOW.getTime() - 5 * 60_000).toISOString(), decided_at: new Date(FIXTURE_NOW.getTime() - 2 * 60_000).toISOString(), cars: 1, vis: ["KA123456"], send_state: null }];
    seed(gcs, st);
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      expect(await page.locator('[data-inq-strip="inq-0001"] [data-inq-offers]').textContent()).toBe("제시 1대 · 반려 · 11:55");
      await page.click('nav button[data-tab="inquiries"]');
      expect(await page.locator('li[data-inquiry="inq-0001"] [data-inq-offers]').textContent()).toBe("제시 1대 · 반려 · 11:55");
      expect(await page.locator("main").textContent()).not.toContain("rejected");
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.6 review: a second [사진 보기] of the same inquiry takes over the first - a late answer to the first request is dropped, the dialog follows the second's view job only", async () => {
    const st = markState();
    const inq = st.inquiries.inquiries.find((e) => e.id === "inq-0001")!;
    inq.search = { ...inq.search, stored: true };
    inq.step = 2;
    seed(gcs, st);
    const JOB_A = "0a".repeat(16), JOB_B = "0b".repeat(16);
    // submitRequest's answers held back while __holdSubmit is on, handed over by the test in any order
    const { page, problems } = await open(1440, (p) =>
      p.addInitScript(() => {
        const w = window as unknown as Record<string, any>;
        const base = w.google.script.run;
        w.__held = [];
        w.__holdSubmit = false;
        const runner = (h: { ok?: (v: unknown) => void; fail?: (e: Error) => void }): unknown =>
          new Proxy(
            {},
            {
              get(_t, prop: string) {
                if (prop === "withSuccessHandler") return (fn: (v: unknown) => void) => runner({ ...h, ok: fn });
                if (prop === "withFailureHandler") return (fn: (e: Error) => void) => runner({ ...h, fail: fn });
                return (...args: unknown[]) => {
                  const later = (f: () => void) => (prop === "submitRequest" && w.__holdSubmit ? w.__held.push(f) : f());
                  base.withSuccessHandler((v: unknown) => later(() => h.ok?.(v))).withFailureHandler((e: Error) => later(() => h.fail?.(e)))[prop](...args);
                };
              },
            },
          );
        w.google = { script: { run: runner({}) } };
      }),
    );
    const held = (): Promise<number> => page.evaluate(() => (window as unknown as Record<string, unknown[]>).__held.length);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-1"]');
      const d = page.locator('[data-inq-strip="inq-0001"]');
      const photos = d.locator('button[data-act="inq-photos"]');
      const dlg = page.locator('dialog#dlg[data-kind="search-photos"]');
      await page.evaluate(() => { (window as unknown as Record<string, boolean>).__holdSubmit = true; });
      // A: every car shown; closed before its request is answered
      expect(await photos.textContent()).toBe("사진 보기 (9대)");
      await photos.click();
      await dlg.waitFor();
      await expect.poll(held, { timeout: 5000 }).toBe(1);
      await dlg.locator(".dlg-foot button", { hasText: "닫기" }).click();
      // B: one ticked car
      await d.locator('[data-mark-vis="KC300002"]').check();
      expect(await photos.textContent()).toBe("사진 보기 (1대)");
      await photos.click();
      await dlg.waitFor();
      await expect.poll(held, { timeout: 5000 }).toBe(2);
      const [ra, rb] = kindReqs("SEARCH_THUMBS");
      expect((ra!.vis as string[]).length).toBe(9);
      expect(rb!.vis).toEqual(["KC300002"]);
      // B's answer first, A's after it
      await page.evaluate(() => { const w = window as unknown as Record<string, any>; w.__holdSubmit = false; w.__held[1](); w.__held[0](); });
      const ka = jobVehicle("KA123456", [{ site: "kcar", idx: [1, 2] }]);
      const kc = jobVehicle("KC300002", [{ site: "kcar", idx: [1, 2, 3] }]);
      for (const [job, v] of [[JOB_A, ka], [JOB_B, kc]] as const) {
        gcs.put(`state/thumbs/${job}.json`, thumbJobFile(job, [v], { customer_id: null, dispatch_id: null } as unknown as Partial<ThumbJobFile>));
        putPacks(gcs, job, v);
      }
      doneWith(ra!, `state/thumbs/${JOB_A}.json`);
      doneWith(rb!, `state/thumbs/${JOB_B}.json`);
      await expect.poll(() => dlg.locator('[data-photo-car="KC300002"] img').count(), { timeout: 10_000 }).toBe(3);
      expect(await dlg.locator('[data-photo-car="KA123456"]').count()).toBe(0);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.8 at 390 px: a search without a date says its scope (AAA 범위 · the backend line), each hit its photo reference from X5 (counts or why - VIN-less lots too, markup as text), and [사진 보기] says why a car shows fewer photos than it has", async () => {
    const st = markState();
    const inq = st.inquiries.inquiries.find((e) => e.id === "inq-0001")!;
    const at = "2026-10-11T02:03:00.000Z"; // 11:03 KST
    const ph = (state: string, count: number | null = null, kept = 0, extracted = 0) => ({ count, kept, extracted, state, at });
    const photos = [ph("ok", 12, 12, 0), ph("expired", 8), ph("unknown_lot"), ph("unsupported"), ph("off"), ph("error"), ph("pending", 5), ph("none", 0), null, ph("ok", null, 2, 1)];
    // kit 0.12.9 (Q169): the scope of the window asked of AAA is open-ended
    inq.search = { ...inq.search, aaa_date: null, aaa_scope: "진행 중 · 예정 전체 (10-11 ~)", hits: inq.search.hits.map((h, i) => ({ ...h, photos: photos[i] ?? null })) } as typeof inq.search;
    // a state the screen does not know (markup) shows no line
    st.inquiries.inquiries.find((e) => e.id === "inq-0003")!.search.hits[0]!.photos = { ...ph("ok", 1, 1, 0), state: `<img src=x onerror="window.__xss=81">` } as never;
    st.inquiries.backend = { ...st.inquiries.backend, kind: "aaa-norm", bucket: "g9-aaa-data-test", dates: ["2026-10-06", "2026-10-11", "2026-10-16"], latest: "2026-10-16", scope: "진행 중 · 예정 전체 (10-11 ~ 10-16)", error: null } as typeof st.inquiries.backend;
    seed(gcs, st);
    const JOB = "0e".repeat(16);
    const { page, problems } = await open(390);
    try {
      await page.click('nav button[data-tab="inquiries"]');
      // the form: what an empty date means (kit 0.12.9 - Q169 · Q68); the backend line: the days read, not the newest day
      expect(await page.textContent('label[for="testDate"]')).toBe("AAA 날짜(비우면 경매 예정 · 진행 중 전체 + 회차 마감 전 유찰 · 고르면 그날 그대로)");
      expect(await page.textContent("#testBackend")).toBe("AAA 검색: 시험 대역 — gs://g9-aaa-data-test/norm/ · 진행 중 · 예정 전체 (10-11 ~ 10-16)");
      await page.click('li[data-inquiry="inq-0001"] .head');
      const d = page.locator('li[data-inquiry="inq-0001"] .detail');
      expect(await d.textContent()).toContain("AAA 범위진행 중 · 예정 전체 (10-11 ~)");
      expect(await d.textContent()).not.toContain("AAA 날짜");
      const lines = await d.locator("table.hits tbody tr").evaluateAll((trs: Element[]) => trs.map((tr) => {
        const el = tr.querySelector("[data-hit-photos]");
        return el ? [el.getAttribute("data-hit-photos"), el.textContent] : null;
      }));
      expect(lines).toEqual([
        ["ok", "사진 12장 · 보관 12 · 추출 0 (10-11 11:03 확인)"],
        ["expired", "사진 8장 · 보관 기간 지남 — 원본 없음 (10-11 11:03 확인)"],
        ["unknown_lot", "수집기에 없는 출품 (10-11 11:03 확인)"],
        ["unsupported", "수집기 판이 낮음 — 사진 조회 안 됨 (10-11 11:03 확인)"],
        ["off", "X5 꺼짐 — 사진 확인 안 함"],
        ["error", "확인 실패 (10-11 11:03 확인)"],
        ["pending", "사진 5장 · 아직 보관 전 — 경매 전후에 보관 (10-11 11:03 확인)"],
        ["none", "사진 없음 — 수집기 목록 0장 (10-11 11:03 확인)"],
        null, // a search before kit 0.12.8 (or a dry run): no line
        ["ok", "사진 장수 모름 · 보관 2 · 추출 1 (10-11 11:03 확인)"], // the hit without a VIS has its photo reference too
      ]);
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.click('li[data-inquiry="inq-0003"] .head');
      expect(await page.locator('li[data-inquiry="inq-0003"] .detail [data-hit-photos]').count()).toBe(0);
      await page.click('li[data-inquiry="inq-0001"] .head');
      // [사진 보기]: per car what came and why not - the job's photo states, a pack's own error over them, a lot X5 could not list
      await d.locator('button[data-act="search-photos"]').click();
      const dlg = page.locator('dialog#dlg[data-kind="search-photos"]');
      await dlg.waitFor();
      await expect.poll(() => kindReqs("SEARCH_THUMBS").length, { timeout: 5000 }).toBe(1);
      const req = kindReqs("SEARCH_THUMBS")[0]!;
      expect(req).toMatchObject({ kind: "SEARCH_THUMBS", inquiry_id: "inq-0001" });
      const ka = jobVehicle("KA123456", [{ site: "kcar", idx: [1, 2, 3] }], { states: { 2: "expired", 3: "expired" } });
      const kb: ThumbJobVehicle = { vis: "KB200001", lots: [{ lot_no: 1, site: "kcar", photos: null }], shown: 0, total: 0, capped: false, photos: [{ idx: 1, lot_no: 1, state: "failed" }], packs: [{ k: 1, idx: [1], ready: true }] };
      const kc: ThumbJobVehicle = { vis: "KC300002", lots: [{ lot_no: 1, site: "kolon", photos: 0 }], shown: 0, total: 0, capped: false, photos: [], packs: [] };
      const kd = jobVehicle("KD400003", [{ site: "glovis", idx: [1, 2] }], { states: { 1: "pending", 2: "pending" } });
      const ke = jobVehicle("KE500004", [{ site: "kcar", idx: [1, 2] }]);
      // a car the job never planned (no lot listed - a job failed before its plan): no 'the collector lists none'
      const kf: ThumbJobVehicle = { vis: "KF600005", lots: [], shown: 0, total: 0, capped: false, photos: [], packs: [] };
      gcs.put(`state/thumbs/${JOB}.json`, thumbJobFile(JOB, [ka, kb, kc, kd, ke, kf], { customer_id: null, dispatch_id: null } as unknown as Partial<ThumbJobFile>));
      for (const v of [ka, kb, kd]) putPacks(gcs, JOB, v);
      // the pack of KE500004 says photo 2 is gone though the state file was written before it
      putPacks(gcs, JOB, jobVehicle("KE500004", [{ site: "kcar", idx: [1, 2] }], { states: { 2: "missing" } }));
      doneWith(req, `state/thumbs/${JOB}.json`);
      await expect.poll(() => dlg.locator('[data-photo-car="KE500004"] img').count(), { timeout: 10_000 }).toBe(1);
      await expect.poll(() => dlg.locator('[data-photo-car="KA123456"] img').count(), { timeout: 10_000 }).toBe(1);
      const why = (vis: string) => dlg.locator(`[data-photo-car="${vis}"] [data-photo-why]`).textContent();
      expect(await why("KA123456")).toBe("만료 2장 — 보관 기간 지남(경매 다음 날까지 보관) — 원본은 발송 승인 카드의 [사진 페이지 요청] → [원본 받기]");
      expect(await dlg.locator('[data-photo-car="KB200001"] .label').textContent()).toBe("VIS KB200001 · 사진 없음");
      expect(await why("KB200001")).toBe("수집기가 사진 목록을 주지 않음 — 수집기 v7.12.18 전이거나 X5 연결 실패");
      expect(await why("KC300002")).toBe("수집기 사진 목록에 이 출품의 사진이 없습니다");
      expect(await why("KD400003")).toBe("준비 중 2장 — 아직 보관 전 — 경매 전후에 보관됨");
      expect(await why("KE500004")).toBe("없음 1장 — 수집기 목록에 없는 사진");
      expect(await dlg.locator('[data-photo-car="KF600005"]').count()).toBe(1);
      expect(await dlg.locator('[data-photo-car="KF600005"] [data-photo-why]').count()).toBe(0);
      expect(await dialogSafe(page)).toEqual({ xss: null, tags: 0, imgs: true });
      expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss ?? null)).toBeNull();
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.6 review: opening a failed 임의 검색 row while a [검색] waits leaves that request alone - the row's own line says '실패한 검색 — 결과를 보관하지 않습니다', [검색] stays off, the new search's result still comes; a row opened or [검색] pressed clears the line", async () => {
    const { page, problems } = await open();
    try {
      await page.click('nav button[data-tab="inquiries"]');
      const out = page.locator("#testOut");
      await page.fill("#testText", "쏘렌토 디젤 2020");
      await page.click("#testGo");
      await out.locator(".status.wait", { hasText: "VM 처리 대기 — 임의 검색" }).waitFor();
      await expect.poll(() => kindReqs("INQUIRY_TEST").length, { timeout: 5000 }).toBe(1);
      const req = kindReqs("INQUIRY_TEST")[0]!;
      // the refused search of the history has no result file
      await page.click('li[data-adhoc="tst-0000"] button');
      await out.locator("[data-test-err]").waitFor();
      expect(await out.locator("[data-test-err]").textContent()).toBe("실패한 검색 — 결과를 보관하지 않습니다");
      expect(await out.locator(".status.wait").textContent()).toBe("VM 처리 대기 — 임의 검색 (5초마다 확인)");
      expect(await page.locator("#testGo").isDisabled()).toBe(true);
      expect(await page.textContent("#pendingReq")).toBe("VM 처리 대기 1건");
      // another row (in inquiries.json) clears the line; the request still waits
      await page.click('li[data-adhoc="tst-0001"] button');
      await out.locator("[data-test-result]").waitFor();
      expect(await out.locator("[data-test-err]").count()).toBe(0);
      expect(await out.locator(".status.wait").count()).toBe(1);
      // the VM answers: its result is loaded over the open row
      gcs.put(`state/tests/${String(req.id)}.json`, { schema_version: 1, id: req.id, generated_at: FIXTURE_NOW.toISOString(), inquiry: { ...syntheticState().inquiries.inquiries[0]!, id: String(req.id), text_redacted: "쏘렌토 디젤 2020" } });
      answer(req);
      await out.locator(".status.ok").waitFor({ timeout: 5000 });
      await out.locator("[data-test-result] .box", { hasText: "쏘렌토 디젤 2020" }).waitFor({ timeout: 5000 });
      expect(await page.locator("#testGo").isDisabled()).toBe(false);
      // the failed row again, then [검색]: the line goes with the new request
      await page.click('li[data-adhoc="tst-0000"] button');
      await out.locator("[data-test-err]").waitFor();
      await page.click("#testGo");
      await expect.poll(() => kindReqs("INQUIRY_TEST").length, { timeout: 5000 }).toBe(2);
      expect(await out.locator("[data-test-err]").count()).toBe(0);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.5 older rounds only, none to pick: a car with no row of its newest lot says why its older photos cannot be picked - not at the collector (수집기 자료에 없음), or still pending: its [썸네일 ▾] asks again (STUDIO_THUMBS of that car)", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    const cars = ["SD000004", "SE000005"];
    offer.items = cars.map((vis, i) => ({ ...first, no: i + 1, vis, house: `K Car · 1004회 · ${5101 + i}` }));
    seed(gcs, { ...st, photo_info: photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON), photo_picks: photoPicksFile() });
    const { page, problems } = await open(390);
    try {
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      const dlg = photoDialog(page);
      await expect.poll(() => kindReqs("STUDIO_PHOTOS").length, { timeout: 5000 }).toBe(1);
      const r1 = kindReqs("STUDIO_PHOTOS")[0]!;
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, [
        photoVehicle("SD000004", { lots: [{ site: "kcar", photos: 0 }, { site: "kcar", photos: 2 }] }),
        photoVehicle("SE000005", { lots: [{ site: "kcar", photos: 0 }, { site: "kcar", photos: 2 }] }),
      ], [], { thumbs_supported: true })], true, FIXTURE_NOW, null, THUMBS_ON));
      answer(r1);
      await thumbBtn(dlg, "SD000004").waitFor({ timeout: 8000 });
      await thumbBtn(dlg, "SD000004").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(1);
      const t1 = kindReqs("STUDIO_THUMBS")[0]!;
      expect(t1.vis).toEqual(cars);
      const sd = jobVehicle("SD000004", [{ site: "kcar", idx: [] }, { site: "kcar", idx: [1, 2] }], { states: { 1: "missing", 2: "missing" } });
      const se = jobVehicle("SE000005", [{ site: "kcar", idx: [] }, { site: "kcar", idx: [3, 4] }], { states: { 3: "pending", 4: "pending" } });
      gcs.put(`state/thumbs/${JOB_A}.json`, thumbJobFile(JOB_A, [sd, se]));
      doneWith(t1, `state/thumbs/${JOB_A}.json`);
      const why = (vis: string) => dlg.locator(`[data-thumb-why="${vis}"]`);
      await expect.poll(() => why("SD000004").textContent(), { timeout: 10_000 }).toBe("수집기 자료에 없음");
      // SE: still pending at the collector - its line says to ask again, and its [썸네일 ▾] does: the car alone (SD's
      // photos are not there - nothing more to show)
      expect(await why("SE000005").textContent()).toBe("썸네일 준비 중 — 잠시 뒤 닫고 [썸네일 ▾]를 다시 누르세요");
      await thumbBtn(dlg, "SE000005").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(2);
      expect(kindReqs("STUDIO_THUMBS")[1]!.vis).toEqual(["SE000005"]);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.5 picks from an older round (collector v7.12.20): a car whose newest lot has nothing to show says '최근 출품 사진 없음 — 이전 회차 사진을 고를 수 있습니다' and its 출품 2 ('· 이전 회차') is picked like 출품 1 - no question while the car has no other lot's picks; another car's 출품 2 asks before its 출품 1 picks give way; [원본 받기] stays the newest lot's; ② STUDIO_PICKS carries the job and the idx of each car's lot", async () => {
    const st = kit012State();
    const offer = st.approvals.pending.find((p) => p.dispatch_id === "dsp-0001")!;
    const first = offer.items[0]!;
    const cars = ["SA000001", "SB000002", "SC000003"];
    offer.items = cars.map((vis, i) => ({ ...first, no: i + 1, vis, house: `K Car · 1004회 · ${5001 + i}` }));
    seed(gcs, { ...st, photo_info: photoInfoFile([], true, FIXTURE_NOW, null, THUMBS_ON), photo_picks: photoPicksFile() });
    const { page, problems } = await open(390);
    try {
      await page.locator('article[data-dispatch="dsp-0001"] button[data-act="studio"]').click();
      const dlg = photoDialog(page);
      expect(await dlg.locator("p.muted").first().textContent()).toContain("차마다 한 출품(최근 출품 또는 이전 회차)에서 24장까지 고릅니다");
      await expect.poll(() => kindReqs("STUDIO_PHOTOS").length, { timeout: 5000 }).toBe(1);
      const r1 = kindReqs("STUDIO_PHOTOS")[0]!;
      gcs.put("state/photo_info.json", photoInfoFile([photoAnswered(r1, [
        photoVehicle("SA000001", { lots: [{ site: "kcar", photos: 0 }, { site: "kcar", photos: 3 }] }),
        photoVehicle("SB000002", { lots: [{ site: "kcar", photos: 3 }, { site: "kcar", photos: 2 }] }),
        photoVehicle("SC000003", { lots: [{ site: "kcar", photos: 0 }, { site: "kcar", photos: 2 }] }),
      ], [], { thumbs_supported: true })], true, FIXTURE_NOW, null, THUMBS_ON));
      answer(r1);
      await thumbBtn(dlg, "SA000001").waitFor({ timeout: 8000 });
      await thumbBtn(dlg, "SA000001").click();
      await expect.poll(() => kindReqs("STUDIO_THUMBS").length, { timeout: 5000 }).toBe(1);
      const t1 = kindReqs("STUDIO_THUMBS")[0]!;
      expect(t1.vis).toEqual(cars);
      // SA: no row of its newest lot, its 출품 2 ok; SB: both lots ok; SC: its newest lot past its keeping, its 출품 2 ok
      const sa = jobVehicle("SA000001", [{ site: "kcar", idx: [] }, { site: "kcar", idx: [1, 2, 3] }]);
      const sb = jobVehicle("SB000002", [{ site: "kcar", idx: [1, 2, 3] }, { site: "kcar", idx: [4, 5] }]);
      const sc = jobVehicle("SC000003", [{ site: "kcar", idx: [1, 2] }, { site: "kcar", idx: [3, 4] }], { states: { 1: "expired", 2: "expired" } });
      gcs.put(`state/thumbs/${JOB_A}.json`, thumbJobFile(JOB_A, [sa, sb, sc]));
      for (const v of [sa, sb, sc]) putPacks(gcs, JOB_A, v);
      doneWith(t1, `state/thumbs/${JOB_A}.json`);
      const why = (vis: string) => dlg.locator(`[data-thumb-why="${vis}"]`);
      await expect.poll(() => imgs(dlg, "SA000001"), { timeout: 10_000 }).toBe(3);
      expect(await grid(dlg, "SA000001").locator(".thumb-lot-head").allTextContents()).toEqual(["출품 2 · K Car · 3장 · 이전 회차"]);
      expect(await why("SA000001").textContent()).toBe("최근 출품 사진 없음 — 이전 회차 사진을 고를 수 있습니다");
      // its 출품 2 picked as 출품 1 would be: in the order pressed, the first 대표, no question
      for (const i of [3, 1]) await tile(dlg, "SA000001", i).click();
      expect(await picked(dlg, "SA000001")).toEqual({ order: [3, 1], cover: [3] });
      expect(await dlg.locator('[data-pick-ask="SA000001"]').isHidden()).toBe(true);
      expect(await dlg.locator('[data-pick-count="SA000001"]').textContent()).toBe("고른 사진 2/24장");
      // SB: a photo of 출품 1, then one of its 출품 2 - asked; switched, the 출품 2 photo alone, then another of 출품 2 with no question
      await thumbBtn(dlg, "SB000002").click();
      await expect.poll(() => imgs(dlg, "SB000002"), { timeout: 10_000 }).toBe(5);
      expect(await grid(dlg, "SB000002").locator(".thumb-lot-head").allTextContents()).toEqual(["출품 1 · K Car · 3장", "출품 2 · K Car · 2장 · 이전 회차"]);
      const ask = dlg.locator('[data-pick-ask="SB000002"]');
      await tile(dlg, "SB000002", 2).click();
      await tile(dlg, "SB000002", 5).click();
      expect(await ask.locator("span").textContent()).toBe("한 차량은 한 출품(회차)의 사진만 고를 수 있습니다 — 출품 1에서 고른 1장을 지우고 출품 2에서 고를까요?");
      expect(await picked(dlg, "SB000002")).toEqual({ order: [2], cover: [2] });
      await ask.locator('button[data-act="pick-switch"]').click();
      await tile(dlg, "SB000002", 4).click();
      expect(await ask.isHidden()).toBe(true);
      expect(await picked(dlg, "SB000002")).toEqual({ order: [5, 4], cover: [5] });
      // SC: [원본 받기] stays the newest lot's; its 출품 2 can be picked instead
      await thumbBtn(dlg, "SC000003").click();
      await expect.poll(() => imgs(dlg, "SC000003"), { timeout: 10_000 }).toBe(2);
      expect(await why("SC000003").textContent()).toBe(THUMB_EXPIRED);
      const allBtn = dlg.locator('[data-thumbs="SC000003"] button[data-act="pick-all"]');
      expect(await allBtn.isVisible()).toBe(true);
      expect(await allBtn.getAttribute("title")).toBe("수집기가 이 차의 최근 출품(출품 1) 사진을 모두 추출합니다 — 저장되면 [요청]에 그 사진이 들어갑니다");
      await tile(dlg, "SC000003", 3).click();
      expect(await picked(dlg, "SC000003")).toEqual({ order: [3], cover: [3] });
      // ② the job and each car's idx - the VM finds the lot of them (one lot per car)
      await dlg.locator('button[data-act="picks-save"]').click();
      await expect.poll(() => kindReqs("STUDIO_PICKS").length, { timeout: 5000 }).toBe(1);
      const p1 = kindReqs("STUDIO_PICKS")[0]!;
      expect(reqKeys(p1)).toEqual(["customer_id", "dispatch_id", "kind", "picks"]);
      expect(p1.picks).toEqual([{ vis: "SA000001", job: JOB_A, idx: [3, 1] }, { vis: "SB000002", job: JOB_A, idx: [5, 4] }, { vis: "SC000003", job: JOB_A, idx: [3] }]);
      expect(await dialogSafe(page)).toEqual({ xss: null, tags: 0, imgs: true });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("a VM before kit 0.12.0 (no templates.json · web_pages.json): [정형 문구] off saying which kit has it, no 사진 페이지; the files appearing turn them on, an empty list says how to approve the types", async () => {
    seed(gcs, buyerState({ telegramSend: true }));
    const { page, problems } = await open(1440);
    try {
      await page.click('nav button[data-tab="chat"]');
      await page.click('button.contact[data-customer="cus-4"]');
      const btn = page.locator('section.thread .composer button[data-act="template"]');
      expect(await btn.isDisabled()).toBe(true);
      expect(await btn.getAttribute("title")).toBe("VM 키트 0.12.0 이상에서 정형 문구를 쓸 수 있습니다");
      expect(await page.locator("aside.info h3", { hasText: "사진 페이지" }).count()).toBe(0);
      gcs.put("state/templates.json", { ...templatesFile(), templates: [] });
      gcs.put("state/web_pages.json", { ...webPagesFile(), pages: [] });
      await refreshed(page);
      expect(await btn.getAttribute("title")).toBe("사용 중인 정형 문구가 없습니다 — VM 에서 sudo g9crm templates 로 읽고 sudo g9crm templates approve all");
      expect(await btn.isDisabled()).toBe(true);
      expect(await page.locator('aside.info [data-pages="none"]').count()).toBe(1);
      gcs.put("state/templates.json", templatesFile());
      await refreshed(page);
      expect(await btn.isDisabled()).toBe(false);
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });
});

/* ── the screen fed by the VM bridge's real export (PGlite -> CloudBridge -> mock GCS over HTTP -> Code.gs) ── */
const BRIDGE_NOW = new Date("2026-10-11T03:00:00.000Z");
const XSS_CUSTOMER = `Aziz <img src=x onerror="window.__xss=3">`;

/* ── kit 0.10.0: an ERP day-close import as the mirror holds it (migration 011's tables), the company Telegram account's
   stored contacts and session status, then the automatic links (buyers/link.ts): seedCloud's C1 (WhatsApp, SEED_PHONE)
   is UZ.TEST AZIZ by its number; one contact matches AE.EXAMPLE TRADING by phone, another is a name candidate for UZ.
   Call seedCloud first. Synthetic data only. ── */
const ERP_UZ = "UZ.TEST AZIZ";
const ERP_AE = "AE.EXAMPLE TRADING";
async function seedErp(db: Db, now = BRIDGE_NOW): Promise<void> {
  await new MessageRepository(db).linkIdentity("wa_id", SEED_PHONE.slice(1), "C1", "2026-10-11T01:00:00Z");
  const { rows } = await db.query<{ import_id: string }>(
    `INSERT INTO crm_erp_imports (source, file_name, close_date, imported_at, status, buyers, contracts)
     VALUES ('file', '재고관리대장_원장_마감_20261010.json', '2026-10-10', '2026-10-10T09:30:00Z', 'ok', 2, 2) RETURNING import_id::text AS import_id`,
  );
  const imp = rows[0]!.import_id;
  await db.query(
    `INSERT INTO crm_erp_buyers (code, iso, name, phone, messenger, email, phones, aliases, legacy, import_id) VALUES
       ($1, 'UZ', 'TEST AZIZ', '+998 00 000 4567', NULL, 'aziz.test@example.com', $2::text[], '["AZIZ T"]'::jsonb, false, $5),
       ($3, 'AE', 'EXAMPLE TRADING', '+971 50 000 0001', 'Telegram', NULL, $4::text[], '[]'::jsonb, false, $5)`,
    [ERP_UZ, [SEED_PHONE.slice(1)], ERP_AE, ["971500000001"], imp],
  );
  await db.query(
    `INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, vin_tail, amount_krw, amount_usd, received_krw, last_paid_date,
                                    status, close_kind, paid_date, in_date, out_date, shipped, doc, import_id) VALUES
       ('v-1', $1, 'G9_20261001-1', '2026-10-01', 'Kia Sorento', 2021, 'A10001', 25000000, NULL, 10000000, '2026-10-05', '진행', NULL, NULL, '2026-08-27', NULL, false, '정식 01차', $3),
       ('v-2', $2, 'G9_20260901-1', '2026-09-01', 'Toyota Camry', 2020, 'B20002', 21000000, 15500.00, 21000000, '2026-09-20', '완납', NULL, '2026-09-20', '2026-08-20', '2026-09-25', true, 'P/I', $3)`,
    [ERP_UZ, ERP_AE, imp],
  );
  await db.query(
    `INSERT INTO crm_tg_account_contacts (user_id, access_hash, phone_e164, first_name, last_name, username, mutual, seen_at) VALUES
       ('7000000301', '-1234567890123', '971500000001', 'Example', 'Trading', 'example_trading_test', true, $1),
       ('7000000302', '-1234567890124', '998000000302', 'Test', 'Aziz', NULL, false, $1)`,
    [now.toISOString()],
  );
  await db.query("INSERT INTO crm_tg_account_status (id, data) VALUES (1, $1::jsonb)", [
    JSON.stringify({ connected: true, account: { first_name: "G9 Office", username: "g9_office_test", user_id_last4: "0001" }, contacts_synced_at: now.toISOString(), error: null }),
  ]);
  await relinkBuyers(db, now);
}

/*
 * kit 0.12.8 ② (탐색번호 · 탐색 대상): the fields the VM adds - messages.json and customers.json dispatches inquiry_no, a
 * deal's inquiry_id · inquiry_no · target, inquiries.json no · target · target_aaa, marks.json inquiry_no - put on a copy of a
 * hand-written fixture. The fixtures above are shared: the shape checks against the real export compare this copy, and the
 * screen tests of the numbers derive their state from it. An inquiry's number follows the order its id is first met.
 */
function withInquiryNos<T extends Partial<Pick<CloudState, "messages" | "customers" | "inquiries">> & { marks?: CloudMarks }>(st: T): T {
  const out = JSON.parse(JSON.stringify(st)) as T;
  const nos = new Map<string, string>();
  const no = (id: unknown): string | null => {
    if (typeof id !== "string" || !id) return null;
    if (!nos.has(id)) nos.set(id, `INQ_261011-${String(nos.size + 1).padStart(3, "0")}`);
    return nos.get(id)!;
  };
  const rec = (x: unknown) => x as Record<string, unknown>;
  for (const e of out.inquiries?.inquiries ?? []) {
    const x = rec(e);
    x.no = x.source === "test" ? null : no(x.id);
    x.target ??= { label: "현대 쏘나타 › 전 세대", node: "현대 쏘나타 › 전 세대", sub: null };
    x.target_aaa ??= null;
  }
  for (const m of out.messages?.messages ?? []) rec(m).inquiry_no = no(rec(m).inquiry_id);
  for (const d of out.customers?.dispatches ?? []) rec(d).inquiry_no = no(rec(d).inquiry_id);
  for (const d of out.customers?.deals ?? []) Object.assign(rec(d), { inquiry_id: rec(d).inquiry_id ?? null, inquiry_no: rec(d).inquiry_no ?? null, target: rec(d).target ?? null });
  for (const q of out.marks?.inquiries ?? []) rec(q).inquiry_no = no(rec(q).inquiry_id);
  return out;
}

describe("the bridge's real export", () => {
  let db: Db;
  beforeAll(async () => {
    db = await openTestDb();
  });
  afterAll(async () => db?.close());

  it("kit 0.12.11 ②: messages.json media as the bridge writes it has the fixture's fields (mediaState) - per message and per attachment", async () => {
    await resetTestDb(db);
    await seedCloud(db);
    await seedTelegram(db);
    const seeded = await seedTelegramMedia(db);
    const real = await buildCloudState(db, { now: () => BRIDGE_NOW });
    const keys = (xs: readonly object[]) => [...new Set(xs.flatMap((x) => Object.keys(x)))].sort();
    const realItems = real.messages.messages.flatMap((m) => m.media ?? []);
    const fakeItems = mediaState().messages.messages.flatMap((m) => m.media ?? []);
    expect(realItems.length).toBe(5);
    expect(keys(fakeItems)).toEqual(keys(realItems));
    expect(keys(mediaState().messages.messages)).toEqual(keys(real.messages.messages));
    // the states and kinds the fixture uses are ones the bridge writes
    expect([...new Set(realItems.map((x) => x.state))].sort()).toEqual([...new Set(fakeItems.map((x) => x.state))].sort());
    expect(real.messages.messages.find((m) => m.message_id === seeded.photo)!.media).toEqual([fakeItems[0]]);
  });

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
    // kit 0.12.0: the v1 types approved, G9's seller account, a released and a failed STUDIO page made for C1
    await new TemplateRepository(db).seed("2026-10-10T00:00:00Z");
    await new TemplateRepository(db).approve("all", "Owner Test", "2026-10-10T01:00:00Z");
    await db.query("INSERT INTO crm_erp_seller (id, name, bank, account, beneficiary, account_digits) VALUES (true, 'G9 TEST', 'TEST BANK', '000-000-000000', 'G9 TEST', '000000000000')");
    for (const [rid, status, extra] of [[PAGE_LIVE, "released", { live_url: "https://g9-promo.web.app", approved_at: "2026-10-11T02:00:00Z" }], [PAGE_FAILED, "failed", { failure_stage: "data", failure_code: "NO_PHOTOS" }]] as const) {
      await db.query(
        `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, failure_stage, failure_code, counts, events, created_at, updated_at)
         VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["NA123456"]}', 'test', $2, $3, $4, $5, $6, '{"vehicles": 1, "photos": 8, "photosDropped": {"plateMasking": 1, "missing": 0}}',
                 '[{"type": "draft.request", "at": "2026-10-11T01:00:00Z"}, {"type": "draft.started", "at": "2026-10-11T01:01:00Z"}]', '2026-10-11T01:00:00Z', '2026-10-11T02:00:00Z')`,
        [rid, status, "live_url" in extra ? extra.live_url : null, "approved_at" in extra ? extra.approved_at : null, "failure_stage" in extra ? extra.failure_stage : null, "failure_code" in extra ? extra.failure_code : null],
      );
      await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'C1', 'test')", [rid]);
    }
    // kit 0.12.5: marks.json - a car of C1's inquiry Q1 marked from the screen, the collector's answer and a RESULT of it
    const markFlow = new MarkFlow(db, { publisher: { publish: async () => {} }, now: () => new Date("2026-10-11T02:30:00Z"), log: () => {} });
    const markSet = "ab".repeat(16);
    await markFlow.set({ requestId: markSet, source: "screen", screenRequest: "mark-req-0001", inquiryId: "Q1", customerId: "C1", country: null, vehicles: [{ lot_key: "kcar|E1001|ANSEONG||7", vis: "NA123456" }], by: "kim" });
    const fromAaa = (type: string, body: Record<string, unknown>) => {
      const parsed = parseCrmInbound({ content: Buffer.from(JSON.stringify({ kind: "g9-studio/1", type, siteId: "g9-promo", from: "aaa", ...body })), fields: { routingKey: type }, properties: {} });
      if (!parsed.ok) throw new Error(parsed.why);
      return parsed as Parameters<MarkFlow["handle"]>[0];
    };
    await markFlow.handle(fromAaa("mark.result", { requestId: markSet, at: "2026-10-11T02:30:05Z", inquiryId: "Q1", customerRef: "C1", vehicles: [{ lot_key: "kcar|E1001|ANSEONG||7", vis: "NA123456", status: "marked", markId: 4121 }] }));
    await markFlow.handle(fromAaa("track.event", { requestId: "cd".repeat(16), at: "2026-10-11T02:50:00Z", inquiryId: "Q1", customerRef: "C1", events: [
      { kind: "RESULT", at: "2026-10-11T02:49:00Z", lot_key: "kcar|E1001|ANSEONG||7", vis: "NA123456", markId: 4121, lot: { date: "2026-10-11", site: "kcar", venue: "안성", lane: "", no: "7", maker: "현대", name: "쏘나타 DN8", year: 2019, km: 64000, start_manwon: 2350 }, result: { status: "낙찰", hammer_manwon: 2410 } },
    ] }));
    const real = await buildCloudState(db, { now: () => BRIDGE_NOW });
    const fake = withInquiryNos(syntheticState());
    // kit 0.12.8: the shared fixture's summary is a file of a VM before 0.12.8 (no deals_by_status — the 요약 row's
    // '진행 · 보류 거래'); the field itself is the four classes, shown from a derived state in the 0.12.8 거래 진행 test
    const { deals_by_status: byStatus, ...counts } = real.summary.counts;
    expect(Object.keys(byStatus ?? {})).toEqual([...DEAL_STATUSES]);
    expect(shape(fake.summary)).toEqual(shape({ ...real.summary, counts }));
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
    const tg = withInquiryNos(telegramState());
    expect(shape(tg.messages)).toEqual(shape(real.messages));
    expect(shape(tg.approvals)).toEqual(shape(real.approvals));
    expect(keys(tg.customers.customers)).toEqual(keys(real.customers.customers));
    // kit 0.12.0: templates.json and web_pages.json - the fixture's are the real export's, down to the variables, the
    // seller (bank and last four digits only) and a page's failure; the approval card and dispatch fields with values
    const f011 = kit012State();
    expect(Object.keys(f011.templates!).sort()).toEqual(Object.keys(real.templates).sort());
    expect(real.templates.templates.map((t) => t.type_id)).toEqual(["T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10", "T11"]);
    expect(keys(f011.templates!.templates)).toEqual(keys(real.templates.templates));
    expect(keys(f011.templates!.templates.flatMap((t) => t.variables))).toEqual(keys(real.templates.templates.flatMap((t) => t.variables)));
    expect(keys([f011.templates!.templates[0]!.bodies])).toEqual(keys([real.templates.templates[0]!.bodies]));
    expect(real.templates.seller).toEqual({ bank: "TEST BANK", account_last4: "0000", changed_at: null, previous_last4: null });
    expect(Object.keys(f011.templates!.seller!).sort()).toEqual(Object.keys(real.templates.seller!).sort());
    // the screen's preview sorts the variables as the VM's catalogue does: from the ERP rows, typed by hand, filled by the VM only - each with a name
    expect(INDEX).toContain(`var TPL_ERP_VARS = [${ERP_VARIABLES.map((n) => `'${n}'`).join(", ")}];`);
    expect(INDEX).toContain(`var TPL_VM_VARS = [${Object.keys(VARIABLES).filter((n) => VARIABLES[n]!.source === "erp_seller").map((n) => `'${n}'`).join(", ")}];`);
    for (const n of MANUAL_VARIABLES) expect(INDEX, n).toContain(`['${n}', `);
    for (const n of new Set(real.templates.templates.flatMap((t) => t.variables.map((v) => v.name)))) expect(INDEX, n).toMatch(new RegExp(`[{ ]${n}: '`, "u"));
    // every web draft status the VM writes has a label on the screen (PAGE_STATUS)
    for (const s of DRAFT_STATUSES) expect(INDEX, s).toMatch(new RegExp(`[{ ]${s}: \\['`, "u"));
    expect(Object.keys(f011.web_pages!).sort()).toEqual(Object.keys(real.web_pages).sort());
    expect(real.web_pages.pages.map((p) => [p.request_id, p.status, p.sendable])).toEqual([[PAGE_LIVE, "released", true], [PAGE_FAILED, "failed", false]]);
    expect(keys(f011.web_pages!.pages.flatMap((p) => (p.failure ? [p.failure] : [])))).toEqual(keys(real.web_pages.pages.flatMap((p) => (p.failure ? [p.failure] : []))));
    // kit 0.12.2: a page's steps as the VM writes them, and the screen's words for a status, a step and a failure's stage are
    // the VM admin page's (web drafts)
    expect(keys(f011.web_pages!.pages.flatMap((p) => p.steps))).toEqual(keys(real.web_pages.pages.flatMap((p) => p.steps)));
    expect(real.web_pages.pages.every((p) => p.steps[0]?.type === "draft.request")).toBe(true);
    for (const st of DRAFT_STATUSES) expect(INDEX, st).toMatch(new RegExp(`[{ ]${st}: \\['${STATUS_TEXT[st]}', `, "u"));
    for (const t of WEB_PAGE_STEPS) expect(INDEX, t).toMatch(new RegExp(`[{ ]'?${t.replace(".", "\\.")}'?: '${EVENT_TEXT[t]}'`, "u"));
    for (const st of FAILURE_STAGES) expect(INDEX, st).toMatch(new RegExp(`[{ ]${st}: '${STAGE_TEXT[st]}'`, "u"));
    expect(JSON.stringify(real.templates)).not.toContain("000-000-000000");
    const realTg = real.messages.messages.find((m) => m.channel === "telegram")!;
    expect(realTg.customer).toMatchObject({ phone_last4: null, tg_last4: "1234", channel: "telegram" });
    expect(real.customers.customers.find((c) => c.channel === "telegram")).toMatchObject({ phone_last4: null, tg_last4: "1234" });
    // a page's fields - kit 0.12.4 (build spec Part C): audience, page_url, expires_at, remove_at, removed_at, keep_days as the fixture has them
    expect(keys(f011.web_pages!.pages)).toEqual(keys(real.web_pages.pages));
    // kit 0.12.5: marks.json - the fixture's fields are the real export's at every level; no lot key in it
    const fm = withInquiryNos({ marks: marksFile() }).marks!;
    expect(Object.keys(fm).sort()).toEqual(Object.keys(real.marks).sort());
    expect(real.marks.inquiries.map((q) => [q.inquiry_id, q.customer_id, q.active])).toEqual([["Q1", "C1", 1]]);
    const realCars = real.marks.inquiries.flatMap((q) => q.cars);
    expect(realCars.map((c) => [c.vis, c.house, c.status, c.active, c.source])).toEqual([["NA123456", "K Car", "marked", true, "screen"]]);
    expect(keys(fm.inquiries)).toEqual(keys(real.marks.inquiries));
    expect(keys(fm.inquiries.flatMap((q) => q.requests))).toEqual(keys(real.marks.inquiries.flatMap((q) => q.requests)));
    expect(keys(fm.inquiries.flatMap((q) => q.cars))).toEqual(keys(realCars));
    const fakeEvents = fm.inquiries.flatMap((q) => q.cars.flatMap((c) => c.events));
    const realEvents = realCars.flatMap((c) => c.events);
    expect(realEvents.map((e) => [e.kind, e.result])).toEqual([["RESULT", { status: "낙찰", hammer_manwon: 2410, reason: null }]]);
    expect(keys(fakeEvents)).toEqual(keys(realEvents));
    expect(keys(fakeEvents.flatMap((e) => (e.lot ? [e.lot] : [])))).toEqual(keys(realEvents.flatMap((e) => (e.lot ? [e.lot] : []))));
    expect(keys(fakeEvents.flatMap((e) => (e.result ? [e.result] : [])))).toEqual(keys(realEvents.flatMap((e) => (e.result ? [e.result] : []))));
    expect(JSON.stringify(real.marks)).not.toContain("kcar|E1001");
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
      const test = (await exporter.runTest("tst-real-001", "쏘렌토 디젤 2020년식 이상 예산 4000만원", null, BRIDGE_NOW, AgentConfig.parse({}))).inquiry;
      const real = (await buildCloudState(db, { now: () => BRIDGE_NOW, inquiries: exporter, tests: [test] })).inquiries;
      const none = (await buildCloudState(db, { now: () => BRIDGE_NOW })).inquiries;
      const base = withInquiryNos(syntheticState()).inquiries;
      // kit 0.12.8 (owner ① · ⑥): the backend's scope, a search's aaa_scope and a hit's photos - added to a copy here, the shared
      // fixture left as it is (several kit 0.12.8 branches change it; folded in when they are merged)
      const fake = {
        ...base,
        backend: { ...base.backend, scope: null },
        inquiries: base.inquiries.map((e) => ({ ...e, search: { ...e.search, aaa_scope: null, hits: e.search.hits.map((h) => ({ ...h, photos: null })) } })),
      };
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

  it("buyers.json and the 0.10.0 fields of customers.json: the fixture's are the real export's; only a linked card carries the whole number (Q91)", async () => {
    await resetTestDb(db);
    await seedCloud(db);
    await seedTelegram(db);
    await seedErp(db);
    await new DealRepository(db).create({ customer_id: "C1", title: "쏘렌토", by: "kim", at: "2026-10-11T00:30:00Z" });
    const real = await buildCloudState(db, { now: () => BRIDGE_NOW, telegramSend: true });
    const fake = withInquiryNos(buyerState({ telegramSend: true }));
    const keys = (xs: readonly unknown[]) => [...new Set(xs.flatMap((x) => (x && typeof x === "object" ? Object.keys(x) : [])))].sort();
    expect(Object.keys(fake.buyers).sort()).toEqual(Object.keys(real.buyers).sort());
    for (const k of ["erp", "telegram"] as const) expect(Object.keys(fake.buyers[k]).sort(), k).toEqual(Object.keys(real.buyers[k]).sort());
    expect(keys([fake.buyers.erp.age_bands])).toEqual(keys([real.buyers.erp.age_bands]));
    expect(keys([fake.buyers.telegram.account])).toEqual(keys([real.buyers.telegram.account]));
    for (const [name, f, r] of [
      ["buyers", fake.buyers.buyers, real.buyers.buyers],
      ["contracts", fake.buyers.buyers.flatMap((b) => b.contracts), real.buyers.buyers.flatMap((b) => b.contracts)],
      ["totals", fake.buyers.buyers.map((b) => b.totals), real.buyers.buyers.map((b) => b.totals)],
      ["linked customers", fake.buyers.buyers.flatMap((b) => b.customers), real.buyers.buyers.flatMap((b) => b.customers)],
      ["telegram", fake.buyers.buyers.map((b) => b.telegram), real.buyers.buyers.map((b) => b.telegram)],
      ["candidates", fake.buyers.candidates, real.buyers.candidates],
      ["cards", fake.customers.customers, real.customers.customers],
      ["deals", fake.customers.deals, real.customers.deals],
      ["dispatches", fake.customers.dispatches, real.customers.dispatches],
    ] as const) {
      expect(keys(r).length, name).toBeGreaterThan(0);
      expect(keys(f), name).toEqual(keys(r));
    }
    expect(Object.keys(fake.customers).sort()).toEqual(Object.keys(real.customers).sort());
    expect(real.customers.channels).toEqual({ telegram_send: true, whatsapp_send: false });
    // what the screen shows from it: C1 linked by its number with its whole number, the Telegram customer not linked (last four only)
    expect(real.buyers.buyers.map((b) => b.code)).toEqual([ERP_AE, ERP_UZ]);
    expect(real.customers.customers.find((c) => c.customer_id === "C1")).toMatchObject({ buyer_code: ERP_UZ, buyer_how: "phone", phone_full: SEED_PHONE, tg_user_id: null });
    expect(real.customers.customers.find((c) => c.customer_id === SEED_TG.customer_id)).toMatchObject({ buyer_code: null, buyer_how: null, phone_full: null, tg_user_id: null, tg_last4: "1234" });
    expect(real.buyers.candidates.map((c) => [c.tg_user_id, c.buyer_code])).toEqual([["7000000302", ERP_UZ]]);
    expect(real.buyers.erp).toMatchObject({ configured: true, close_date: "2026-10-10", status: "ok" });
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
    browser = await PW!.pw.chromium.launch(LAUNCH);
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
      if (!/^(getState|submitRequest|requestResult|getTest|getThumbs|getThumbPack)$/.test(name)) return JSON.stringify({ error: `no function ${name}` });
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
    const pass = await bridge.runOnce();
    expect(pass).toMatchObject({ pending_approvals: 1, messages: 2 });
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
      // the state files the pass uploaded, in order - kit 0.12.4: photo_picks.json before the summary (build spec Part A §7); kit 0.12.5: marks.json after it
      expect(pass.uploaded).toEqual(["approvals", "messages", "inquiries", "customers", "buyers", "templates", "web_pages", "photo_info", "photo_picks", "marks", "summary"]);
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
      const relabeled = await bridge.runOnce();
      expect(relabeled).toMatchObject({ requests: 1, ok: 1 });
      expect(relabeled.uploaded).toEqual(["messages"]);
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
    const pass = await vmBridge.runOnce();
    expect(pass).toMatchObject({ inquiries: 2 });
    expect(pass.uploaded).toEqual(["approvals", "messages", "inquiries", "customers", "buyers", "templates", "web_pages", "photo_info", "photo_picks", "marks", "summary"]);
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
      const tested = await vmBridge.runOnce();
      expect(tested).toMatchObject({ requests: 1, ok: 1 });
      expect(tested.uploaded).toEqual(["inquiries", "summary"]);
      await page.locator("#testOut [data-test-result]").waitFor({ timeout: 5000 });
      expect(await page.textContent("#testOut .status.ok")).toBe("검색했습니다 — 결과는 아래, 목록에는 다음 갱신 때 들어갑니다");
      const out = page.locator("#testOut [data-test-result]");
      expect(await out.locator(".box").textContent()).toBe(`쏘렌토 디젤 2020년식 이상 예산 4000만원 <img src=x onerror="window.__xss=4"> [PHONE]`);
      expect(await out.locator(".note").textContent()).toContain("시험 대역 T(문장 임베딩 아님)");
      const text = await out.textContent();
      // kit 0.12.8 (owner ①): no date - every norm/ day from today, its scope instead of one AAA day
      for (const s of ["입력 값", "AAA 반환 값", "차종 sorento", AAA_LIVE_DATE, "AAA 범위진행 중 · 예정 전체 (10-12)", `trial-live-${AAA_LIVE_DATE}_${AAA_LIVE_DATE}-v6 · 6.0.0`, "검색 1대 · 추천 1대 · 제외 0대 — 추천 1대", "출품 창: 진행 중 · 예정(출품 확정 전체) · 회차 마감 전 유찰 · 차 1대씩"]) expect(text, s).toContain(s);
      expect(text).not.toContain("AAA 날짜");
      const pick = out.locator("table.hits tbody tr.pick");
      expect(await pick.count()).toBe(1);
      const cells = await pick.locator("td").allTextContents();
      expect(cells[1]).toBe("기아 쏘렌토 › MQ4 · 디젤 A/T › 구동 미상 · 7인승 · 2.2");
      // the place line carries the 출품 상태 at the search (§3 D19): the auction is tomorrow; kit 0.12.8: the photo line - this
      // VM has no X5, so the photos were not asked
      expect(cells[2]).toBe(`기아 쏘렌토 MQ4 시그니처 · 2021년식 · 45,000 km · 디젤 · 2,151cc · 자동 · 7인승K Car · 1004회 · 2001 · ${AAA_LIVE_DATE} · 예정 D-1X5 꺼짐 — 사진 확인 안 함`);
      expect(cells.slice(5)).toEqual(["추천 1", "39,880,000원내부 31,900,000원 (예측 낙찰가)"]);
      // the typed text left the bucket once answered; the next refresh lists the search in the history (kit 0.12.6: 임의 검색 이력 -
      // who ran it, the redacted text), not among the conversations' inquiries
      expect(gcs.names("requests/").filter((n) => !n.endsWith(".done.json"))).toEqual([]);
      await page.click("#refresh");
      await page.waitForFunction(() => document.querySelectorAll("#adhocItems li[data-adhoc]").length === 1, null, { timeout: 5000 });
      expect(await page.locator("li.inq[data-inquiry]").count()).toBe(2);
      const hist = await page.locator("#adhocItems li[data-adhoc]").first().textContent();
      // kit 0.12.10: the stand-in's 출품 창 leaves out the day's sold lot (it was an excluded hit)
      for (const s of [OWNER, "검색 1 · 추천 1", "[PHONE]"]) expect(hist, s).toContain(s);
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
    // the inquiry stored from the message (kit 0.12.9: G9 assist's [새 거래] starts from the message's own inquiry)
    await db.query("UPDATE crm_messages SET inquiry_id = 'Q1' WHERE message_id = $1", [inbound]);
    await bridge.runOnce();
    const later = (min: number) => new CloudBridge(db, { store: crmStore, approvers: [OWNER], now: () => new Date(BRIDGE_NOW.getTime() + min * 60_000), heartbeatSeconds: 0, log: () => {} });
    const { page, problems } = await openPage(1440);
    try {
      // 대화 opens on the customer; no deal yet: the 문의 suggests a new one, the message is its evidence
      expect(await page.locator("section.thread").getAttribute("aria-label")).toBe(`${XSS_CUSTOMER} 대화`);
      const assist = page.locator(`.assist[data-suggest="${inbound}"]`);
      expect(await assist.textContent()).toContain("진행 중인 거래가 없습니다 — 이 문의로 새 거래를 만들까요?");
      await assist.locator('[data-act="suggest-new"]').click();
      expect(await page.inputValue("#dcInq")).toBe("Q1");
      await page.fill("#dcTitle", "쏘렌토 MQ4 2021");
      await page.fill("#dcOffer", "28,000");
      await page.click('[data-act="create-save"]');
      await page.locator("#pendingReq", { hasText: "VM 처리 대기 1건" }).waitFor();
      expect(await bridge.runOnce()).toMatchObject({ requests: 1, ok: 1, deals: 1 });
      await page.click("#refresh"); // the pass wrote the answer before the state files: read them now
      await page.locator('[data-deal-strip="D-0001"]').waitFor({ timeout: 5000 });
      // kit 0.12.10: Q1 was searched (S1) before the deal was made - at 탐색 by the end of the pass
      expect(await page.textContent('[data-deal-strip="D-0001"]')).toContain("2/13 탐색");
      await page.waitForFunction((id: string) => !document.querySelector(`.assist[data-suggest="${id}"]`), inbound, { timeout: 5000 }); // the message was handled
      expect((await new MessageRepository(db).getMessage(inbound))!.state).toBe("done");
      expect(await new DealRepository(db).getDeal("D-0001")).toMatchObject({ customer_id: "C1", title: "쏘렌토 MQ4 2021", stage: 2, currency: "USD", offer_amount: 28000 });
      // kit 0.12.8 ②: the dialog took the evidence message's inquiry (Q1, unparsed in the seed: no vehicle named), the VM
      // kept it with its 탐색번호 and the create line reads by it (kit 0.12.9: no D-number after it, nor on the strip)
      expect(await new DealRepository(db).getDeal("D-0001")).toMatchObject({ inquiry_id: "Q1", inquiry_no: "INQ_261011-001", target: "차종 지정 없음" });
      expect(await page.locator("section.thread .sys", { hasText: "새 거래" }).first().textContent()).toContain("INQ_261011-001 새 거래 — 1 인쿼리 '차종 지정 없음' · ");
      expect(await page.textContent('[data-deal-strip="D-0001"] [data-deal-ref]')).toBe("INQ_261011-001");
      expect(await noDealNumber(page)).toBe(true);

      // the offer is approved: 제시 by itself (PRD Q73)
      await page.click('nav button[data-tab="approvals"]');
      await page.locator('article[data-dispatch="D1"] button[data-act="approve"]').click();
      await page.locator('article[data-dispatch="D1"] .status.wait').waitFor();
      expect(await later(1).runOnce()).toMatchObject({ requests: 1, ok: 1, auto_moves: 1 });
      await page.click("#refresh");
      await page.click('nav button[data-tab="deals"]');
      await page.locator('button.deal-tile[data-deal="D-0001"]', { hasText: "3/13" }).waitFor({ timeout: 5000 });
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
      await page.locator('button.deal-tile[data-deal="D-0001"]', { hasText: "7/13" }).waitFor({ timeout: 5000 });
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
      // kit 0.12.10: with the move to 탐색 by itself (Q1 was searched before the deal)
      expect(await page.locator("button[data-log-filter]").allTextContents()).toEqual(["전체 기록 10", "메시지 2", "문의·검색 1", "제시·승인 2", "거래 단계 4", "메모 1"]);
      const main = await page.textContent("main");
      for (const s of [SEED_PHONE, SEED_PHONE.slice(1), SEED_EMAIL]) expect(main, s).not.toContain(s);
      expect(await page.evaluate(() => ({ xss: (window as unknown as Record<string, unknown>).__xss ?? null, tags: document.querySelectorAll("main img, main script, main b").length }))).toEqual({ xss: null, tags: 0 });
      expect(await noDealNumber(page)).toBe(true); // kit 0.12.9 (Q171): the log names the deal by its 탐색번호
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
      expect(await thread.locator(".winline").textContent()).toBe(TG_COMPOSER);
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
      expect(gcs.json(`requests/${id}.done.json`)).toMatchObject({ ok: false, error: TG_REFUSED });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("kit 0.12.10 (TG>고객 발송 메세지>고객 대화 확인 불가): Telegram sends from the company account - the bot never delivered them back - are in the conversation at their send, once each (a dispatch's bubble gives way), in the contact list's last line and in 메시지 로그; 최근 결정 says sent with [대화]; 요약 says the bot did not deliver them", async () => {
    await seedCloud(db);
    await seedTelegram(db);
    const C = SEED_TG.customer_id;
    const crm = new CrmRepository(db);
    // one drafted 15 days ago (customers.json keeps 14 days of a customer's dispatches), one an hour ago; both approved now
    const drafts = [["draft-tgOld0001", "2026-09-26T03:00:00Z", "We have the Camry 2020 for you."], ["draft-tgNew0001", "2026-10-11T02:00:00Z", "Price is 9,800 USD."]] as const;
    for (const [id, created, body] of drafts) {
      await crm.recordDispatch({ dispatch_id: id, inquiry_id: null, channel: "telegram", created_at: created, kind: "draft", subject: "직접 작성", body, recipient_ids: [C], lot_keys: [], drafted_by: `apps-script:${OWNER}` });
    }
    await db.query("UPDATE crm_dispatches SET status = 'approved', decided_by = $1, decided_at = '2026-10-11T02:45:00Z', send_state = 'queued', next_send_at = '2026-10-11T02:45:00Z' WHERE channel = 'telegram'", [`apps-script:${OWNER}`]);
    // the tg-user sender at 11:50 KST (no Business bot sees the chat: nothing comes back)
    let next = 700;
    const account: TgUserApi = {
      me: async () => ({ user_id: String(SEED_TG.owner_user_id), first_name: "G9 Test", last_name: null, username: null, phone_last4: "0001" }),
      contacts: async () => [],
      resolveUser: async () => "-1234567890123",
      sendText: async () => String(next++),
      logout: async () => {},
      close: async () => {},
    };
    const sentAt = new Date("2026-10-11T02:50:00Z");
    expect(await new TgSender(db, account, { minGapSeconds: 0, dailyMax: 10, now: () => sentAt, log: () => {}, sleep: async () => {} }).run(String(SEED_TG.owner_user_id))).toMatchObject({ sent: 2 });
    // the service's status: its account …0001 has no Business connection recorded
    await writeTgAccountStatus(db, {
      connected: true, account: { first_name: "G9 Test", username: null, user_id_last4: "0001" }, business: { state: "none", others_last4: [] }, contacts_synced_at: null, contacts: null,
      send_enabled: true, sent_today: 2, queued: 0, failed_24h: 0, stopped_until: null, error: null, at: BRIDGE_NOW.toISOString(),
    });
    const tgBridge = new CloudBridge(db, { store: crmStore, approvers: [OWNER], now: () => BRIDGE_NOW, heartbeatSeconds: 0, log: () => {}, telegramSend: true });
    await tgBridge.runOnce();
    const ids = new Map((await db.query<{ message_id: string; dispatch_id: string }>("SELECT message_id, dispatch_id FROM crm_messages WHERE data->>'logged_by' = 'tg-user'")).rows.map((r) => [r.dispatch_id, r.message_id]));
    expect([...ids.keys()].sort()).toEqual(["draft-tgNew0001", "draft-tgOld0001"]);
    const { page, problems } = await openPage(1440);
    try {
      // the contact list: the newest is the CRM's message
      const contact = page.locator(`button.contact[data-customer="${C}"]`);
      expect(await contact.locator(".last").textContent()).toMatch(/^CRM: (We have the Camry 2020 for you\.|Price is 9,800 USD\.)$/u);
      await contact.click();
      const thread = page.locator("section.thread");
      // each send once, as the CRM's message at 11:50 - the newer draft's bubble gives way to its message
      for (const [id, , body] of drafts) {
        const bubble = thread.locator(`.msgrow[data-message="${ids.get(id)}"]`);
        expect(await bubble.count(), id).toBe(1);
        expect(await bubble.locator(".bubble").textContent(), id).toBe(body);
        expect(await bubble.locator(".bmeta").textContent(), id).toBe("CRM · 11:50단계 —");
        expect(await thread.locator(`[data-dispatch-bubble="${id}"]`).count(), id).toBe(0);
        expect(await thread.locator(".bubble", { hasText: body }).count(), id).toBe(1);
      }
      expect(await thread.locator(".msgrow.crm").count()).toBe(2);
      // 메시지 로그: both, as 발신
      await page.click('nav button[data-tab="messages"]');
      for (const [id] of drafts) expect(await page.locator(`li.msg[data-message="${ids.get(id)}"] .dir`).textContent(), id).toBe("발신");
      // 발송 승인 › 최근 결정: sent at 11:50, the customer, [대화] back to the conversation
      await page.click('nav button[data-tab="approvals"]');
      const decided = page.locator('li[data-decided="draft-tgOld0001"]');
      expect(await decided.getAttribute("data-send-state")).toBe("sent");
      expect(await decided.locator(".row").textContent()).toBe("TelegramRustam Testov보냄 · 11:50대화");
      await decided.locator('button[data-act="open-chat"]').click();
      await page.waitForFunction(() => document.querySelector("section.thread")?.getAttribute("aria-label") === "Rustam Testov 대화");
      // 요약: the account has no Business connection, and the bot never delivered the two sends back (10 minutes on)
      await page.click('nav button[data-tab="summary"]');
      expect(await page.locator('[data-card="buyers"] dd[data-sum="tg-checks"] div').allTextContents()).toEqual([
        "발송 계정(MTProto …0001)에 Business 봇이 연결되어 있지 않습니다 — 앱에서 쓴 메시지 · 고객 답장이 들어오지 않습니다(회사 계정 앱 › 설정 › Telegram Business › 챗봇)",
        "Business 봇이 보낸 메시지를 받지 못함 2건(최근 24시간) — 앱에서 쓴 메시지 · 고객 답장도 들어오지 않을 수 있음 · 봇 연결 확인",
      ]);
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

  it("바이어 from the VM export (kit 0.10.0): list, card and conversation; a contact's [연결], [바이어 연결] and the buyer's Telegram draft through the VM, its send state back on the bubble; without an ERP folder no [지금 불러오기] but the command to set one", async () => {
    await seedCloud(db, { name: XSS_CUSTOMER });
    await seedTelegram(db);
    await seedErp(db);
    const vm = new CloudBridge(db, { store: crmStore, approvers: [OWNER], now: () => BRIDGE_NOW, heartbeatSeconds: 0, log: () => {}, telegramSend: true, relinkMinutes: 0 });
    expect(await vm.runOnce()).toMatchObject({ buyers: 2 });
    const { page, problems } = await openPage(1440);
    const C = SEED_TG.customer_id;
    const info = page.locator("aside.info");
    try {
      // 바이어: the mirror's two buyers, 국가별 (the Korean name first)
      await page.click('.seg button[data-chat-mode="buyer"]');
      expect(await buyerOrder(page)).toEqual([ERP_UZ, ERP_AE]);
      expect(await page.locator(`#buyerList button[data-buyer="${ERP_UZ}"] .meta > *`).allTextContents()).toEqual(["WA", "미수 15,000,000원", "진행 1", "장기 44일"]);
      expect(await page.locator(`#buyerList button[data-buyer="${ERP_AE}"] .meta > *`).allTextContents()).toEqual(["WA", "TG"]);
      // UZ.TEST AZIZ: C1's conversation with its channel, the link from its ERP number, its contract as the VM exported it
      await page.click(`#buyerList button[data-buyer="${ERP_UZ}"]`);
      const thread = page.locator("section.thread");
      expect(await thread.locator("[data-message] .bmeta .chan").allTextContents()).toEqual(["WhatsApp", "WhatsApp"]);
      expect(await thread.locator('.thread-head a[data-open="whatsapp"]').getAttribute("href")).toBe(`https://wa.me/${SEED_PHONE.slice(1)}`);
      const card = info.locator(`[data-buyer-card="${ERP_UZ}"]`);
      expect(await card.locator("[data-erp-line]").textContent()).toBe("ERP 마감 2026-10-10 기준 · 불러온 시각 2026-10-10 18:30");
      await card.locator('button[data-btab="contracts"]').click();
      // kit 0.12.9: the line's status with the ERP stage of its document (정식 01차 · money received: 8 계약 체결)
      expect(await cells(card.locator('table[data-table="contracts"] tbody tr'))).toEqual([["G9_20261001-1정식 01차", "2026-10-01", "Kia Sorento · 2021", "A10001", "25,000,000원", "10,000,000원", "15,000,000원", "진행단계 8 계약 체결", "44일 · 장기", "—"]]);
      // the contact whose name looks like the buyer's: [연결] → the VM confirms it → nothing left to confirm
      expect(await page.textContent('[data-act="candidates"]')).toBe("Telegram 연락처 확인 1건");
      await page.click('[data-act="candidates"]');
      const cand = page.locator('#dlg li[data-candidate="7000000302"]');
      expect(await cand.locator(".line2").textContent()).toBe(`→${ERP_UZ}TEST AZIZ · 우즈베키스탄이름 유사도 100%`);
      // the contact is not confirmed yet: its number masked by the VM (calling code · last four), never the whole one
      expect(await cand.locator("[data-phone-hint]").textContent()).toMatch(/^\+\d{1,3} … 0302$/);
      expect(await page.textContent("#dlg")).not.toContain("998000000302");
      await cand.locator('[data-act="cand-link"]').click();
      await cand.locator(".status.wait").waitFor();
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      await page.locator("#dlgTitle", { hasText: "Telegram 연락처 확인 0건" }).waitFor({ timeout: 5000 });
      expect((await db.query<{ match: string; buyer_code: string }>("SELECT match, buyer_code FROM crm_tg_account_contacts WHERE user_id = '7000000302'")).rows).toEqual([{ match: "manual", buyer_code: ERP_UZ }]);
      await page.click('#dlg button[aria-label="닫기"]');
      expect(await page.locator('[data-act="candidates"]').count()).toBe(0);

      // 대화: C1 linked by its number shows its whole number (Q91); the Telegram customer, not linked, its last four
      await page.click('.seg button[data-chat-mode="chat"]');
      await page.click('button.contact[data-customer="C1"]');
      expect(await info.locator("dd[data-reach]").textContent()).toBe(SEED_PHONE);
      expect(await info.locator("[data-buyer-link]").textContent()).toBe(`${ERP_UZ} · 전화번호로 자동`);
      await page.click(`button.contact[data-customer="${C}"]`);
      expect(await info.locator("dd[data-reach]").textContent()).toBe("TG …1234 · Business 연결");
      // [바이어 연결] → AE.EXAMPLE TRADING → the VM links it by hand → the whole Telegram id on the card
      await info.locator('[data-act="buyer-link"]').click();
      await page.fill("#blSearch", "trading");
      await page.click(`#blList button[data-pick-buyer="${ERP_AE}"]`);
      await page.click('[data-act="buyer-link-save"]');
      await info.locator(".status.wait").first().waitFor();
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      await info.locator("[data-buyer-link]", { hasText: `${ERP_AE} · 직접 연결` }).waitFor({ timeout: 5000 });
      expect(await info.locator("dd[data-reach]").textContent()).toBe(`ID ${SEED_TG.user_id} · Business 연결`);
      expect((await db.query<{ buyer_code: string; how: string }>("SELECT buyer_code, how FROM crm_buyer_links WHERE customer_id = $1", [C])).rows).toEqual([{ buyer_code: ERP_AE, how: "manual" }]);

      // the buyer's Telegram draft (sending on): BUYER_TG_DRAFT → the VM drafts to the linked Telegram customer → 발송 승인 → approved: 보낼 차례
      await page.click('.seg button[data-chat-mode="buyer"]');
      await page.click(`#buyerList button[data-buyer="${ERP_AE}"]`);
      expect(await page.textContent('.composer[data-composer="buyer"] .winline')).toBe("Telegram — 승인 뒤 회사 Telegram 계정으로 보냅니다 · 받는 고객 Rustam Testov TG …1234");
      await page.fill("#draftText", "The Camry is ready.");
      await page.click("#draftSend");
      await page.locator('.composer[data-composer="buyer"] .status.wait').waitFor();
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1, pending_approvals: 2 });
      await page.click('nav button[data-tab="approvals"]');
      const draft = page.locator("article.card[data-dispatch^='draft-']");
      await draft.waitFor({ timeout: 5000 });
      expect(await draft.locator("[data-body]").textContent()).toBe("The Camry is ready.");
      expect(await draft.locator(".chan").textContent()).toBe("Telegram");
      expect(await draft.locator('[data-note="telegram"]').textContent()).toBe("Telegram — 승인하면 회사 Telegram 계정으로 이 내용 그대로 보냅니다");
      await draft.locator('button[data-act="approve"]').click();
      await draft.locator(".status.wait").waitFor();
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      await page.click('nav button[data-tab="chat"]');
      const queued = page.locator('section.thread [data-dispatch-bubble][data-send-state="queued"]');
      await queued.waitFor({ timeout: 5000 });
      expect(await queued.locator(".bmeta").textContent()).toContain("직접 작성 · 보낼 차례");
      expect((await db.query<{ send_state: string }>("SELECT send_state FROM crm_dispatches WHERE status = 'approved'")).rows).toEqual([{ send_state: "queued" }]);

      // a VM without an ERP folder (the mirror came from a file): no [지금 불러오기] - the VM would refuse ERP_SYNC - but what to set
      expect(await info.locator(".erp-line [data-erp-line]").textContent()).toBe("ERP 마감 2026-10-10 기준 · 불러온 시각 2026-10-10 18:30");
      expect(await page.locator("#erpSync").count()).toBe(0);
      expect(await info.locator('.erp-line [data-erp-folder="off"]').textContent()).toBe("Drive 폴더가 설정되어 있지 않습니다 — VM 에서 sudo g9crm erp drive <폴더 URL 또는 ID>");
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });

  /*
   * Kit 0.12.0 end to end - the screen, Code.gs, the VM bridge and its dispatch, one request kind after another: the
   * v1 types approved, the Telegram customer linked to AE.EXAMPLE TRADING (its one contract v-2), G9's seller account
   * in the mirror, a vehicle proposal to that customer with a K Car and a KOLON lot, a stand-in /studio publisher.
   */
  it("kit 0.12.0 end to end: [정형 문구] → TEMPLATE_DRAFT (Code.gs) → the VM's draft is the screen's preview → its card → approved; T04 from the buyer composer with G9's account → approved only with '입금 계좌 = G9 계좌 확인' (confirm_account); [사진 페이지 요청] → STUDIO_REQUEST → /studio request and link; released → [링크 보내기] → T11 → approved", async () => {
    await seedCloud(db);
    await seedTelegram(db);
    await seedErp(db);
    const C = SEED_TG.customer_id;
    const crm = new CrmRepository(db);
    await linkCustomer(db, C, ERP_AE, "test", BRIDGE_NOW);
    await new TemplateRepository(db).seed("2026-10-10T00:00:00Z");
    await new TemplateRepository(db).approve("all", "Owner Test", "2026-10-10T01:00:00Z");
    await db.query(
      "INSERT INTO crm_erp_seller (id, name, bank, account, beneficiary, swift, account_digits) VALUES (true, 'G9 TEST', 'TEST BANK', '000-000-000000', 'G9 TEST', 'TESTKRSE', '000000000000')",
    );
    const KCAR = "kcar|R1004|172|B|2002", KOLON = "kolon|R1396|01|A|0001";
    for (const [key, house, vis] of [[KCAR, "K Car", "AB123456"], [KOLON, "KOLON", "KL123456"]] as const) {
      await crm.upsertLot({ vehicle_id: key, lot_key: key, make: "toyota", model: "camry", year: 2020, mileage_km: 61_000, price: 21_000_000, auction_result: "upcoming", auction_house: house, lot_no: "2002", auction_date: "2026-10-13", vis });
    }
    await crm.recordDispatch({ dispatch_id: "D-tg-offer", inquiry_id: "QTG1", channel: "telegram", created_at: "2026-10-11T02:50:00Z", subject: "[문의 QTG1] 2대", currency: "USD", body: "Dear Rustam,\n1. Toyota Camry 2020\n2. Toyota Camry 2020", recipient_ids: [C], lot_keys: [KCAR, KOLON] });
    // the same K Car lot proposed to a WhatsApp customer: no page request there (the link goes only as T11 on Telegram)
    await crm.recordDispatch({ dispatch_id: "D-wa-offer", inquiry_id: "Q1", channel: "whatsapp", created_at: "2026-10-11T02:51:00Z", subject: "[문의 Q1] 1대", currency: "USD", body: "Dear Test Buyer,\n1. Toyota Camry 2020", recipient_ids: ["C1"], lot_keys: [KCAR] });
    const published: Array<{ type: string; id: string; body: Record<string, unknown> }> = [];
    // kit 0.12.3: the stand-in collector answers photos.info as the studio service would apply it (photos.ready parsed by
    // the contract and handed to the flow) - the K Car car has photos for a page, the KOLON car too (owner 2026-10-19)
    const photoReady = (stockId: string, site: string, usable: number) => ({
      stockId, site, lots: 1, auction: { sourcePhotos: usable + 2, extracted: true, extractedPhotos: usable, extractedOn: "2026-10-12" },
      g9: { photos: 0, masked: 0, cover: false }, usable: { required: 0, notRequired: usable }, excluded: null,
    });
    // customer pages (STUDIO_CUSTOMER_PAGES) off first - the kit's default -, turned on below as `sudo g9crm studio pages on` does
    const bridge = (customerPages: boolean) => {
      const flow: WebDraftFlow = new WebDraftFlow(db, {
        publisher: {
          publish: async (type, id, body) => {
            published.push({ type, id, body: JSON.parse(body.toString("utf8")) as Record<string, unknown> });
            if (type !== "photos.info") return;
            const msg = { kind: "g9-studio/1", type: "photos.ready", requestId: id, siteId: "g9-promo", from: "aaa", at: BRIDGE_NOW.toISOString(), vehicles: [photoReady("AB123456", "kcar", 12), photoReady("KL123456", "kolon", 8)], missing: [] };
            const parsed = parseCrmInbound({ content: Buffer.from(JSON.stringify(msg)), fields: { routingKey: "photos.ready" }, properties: { correlationId: id, appId: "aaa", contentType: "application/json", type: "photos.ready" } });
            if (!parsed.ok) throw new Error(`photos.ready refused: ${parsed.why}`);
            setTimeout(() => void flow.handle(parsed), 5);
          },
        },
        approver: null, customerPages, now: () => BRIDGE_NOW, log: () => {},
      });
      return new CloudBridge(db, { store: crmStore, approvers: [OWNER], now: () => BRIDGE_NOW, heartbeatSeconds: 0, log: () => {}, telegramSend: true, photoWaitMs: 2000, studio: flow });
    };
    let vm = bridge(false);
    expect((await vm.runOnce()).uploaded).toEqual(["approvals", "messages", "inquiries", "customers", "buyers", "templates", "web_pages", "photo_info", "photo_picks", "marks", "summary"]);
    /** The requests in the bucket the VM has not answered yet (no <id>.done.json next to them). */
    const unanswered = (): string[] => {
      const names = gcs.names("requests/");
      return names.filter((n) => !n.endsWith(".done.json") && !names.includes(n.replace(/\.json$/u, ".done.json")));
    };
    /** The one request waiting for the VM. */
    const waiting = (): Record<string, unknown> & { id: string } => {
      const open = unanswered();
      expect(open).toHaveLength(1);
      return gcs.json(open[0]!) as Record<string, unknown> & { id: string };
    };
    const answer = (id: string) => gcs.json(`requests/${id}.done.json`) as { ok: boolean; error?: string };
    /** A dispatch as stored (its data merged in) with its send state, which is a column of its own. */
    const dispatch = async (id: string) => {
      const d = (await crm.getDispatch(id)) as unknown as Record<string, unknown> & { body: string };
      const { rows } = await db.query<{ send_state: string | null }>("SELECT send_state FROM crm_dispatches WHERE dispatch_id = $1", [id]);
      return { ...d, send_state: rows[0]?.send_state ?? null };
    };
    const { page, problems } = await openPage(1440);
    const dlg = page.locator('dialog#dlg[data-kind="template"]');
    try {
      // T03 from the customer's composer: English (the customer writes Russian), AE's contract; references only
      await page.click('nav button[data-tab="chat"]');
      await page.click(`button.contact[data-customer="${C}"]`);
      const composer = page.locator("section.thread .composer");
      await composer.locator('button[data-act="template"]').click();
      await dlg.locator('[data-tpl="T03"] input').click();
      expect(await dlg.locator('[data-tpl-lang="en"]').getAttribute("aria-pressed")).toBe("true");
      await dlg.locator('[data-tpl-erp] label[data-vid="v-2"] input').click();
      expect(await dlg.locator("[data-tpl-preview] .miss").count()).toBe(0);
      const p03 = await page.locator("#tplText").inputValue();
      await dlg.locator('button[data-act="tpl-send"]').click();
      await composer.locator(".status.wait").waitFor();
      const r03 = waiting();
      expect(r03).toMatchObject({ kind: "TEMPLATE_DRAFT", customer_id: C, type_id: "T03", version: 1, lang: "en", erp_vids: ["v-2"], actor: OWNER });
      expect(r03).not.toHaveProperty("body");
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      await composer.locator(".status.ok", { hasText: "승인 요청을 올렸습니다" }).waitFor({ timeout: 5000 });
      // the VM read the ERP row again and rendered the same text the screen previewed
      const d03 = await dispatch(`draft-${r03.id}`);
      expect(d03.body).toBe(p03);
      expect(d03.body).toContain("We are proceeding with the proforma invoice (P/I) for the contract below.\n\nContract No.: G9_20260901-1\nContract date: 2026-09-01\nVehicle: Toyota Camry (2020)\nVIN (last 6): B20002");
      expect(d03).toMatchObject({ kind: "draft", status: "pending_approval", subject: "P/I · 계약 진행 안내", buyer_code: ERP_AE, account_included: false, first_contact: false,
        template: { type_id: "T03", version: 1, lang: "en", purpose: "service", erp_vids: ["v-2"], edited: false, erp_close_date: "2026-10-10" } });
      await page.click('nav button[data-tab="approvals"]');
      const c03 = page.locator(`article.card[data-dispatch="draft-${r03.id}"]`);
      await c03.waitFor({ timeout: 5000 });
      expect(await c03.locator("[data-body]").textContent()).toBe(p03);
      expect(await c03.locator("[data-kind-tag]").textContent()).toBe("P/I · 계약 진행 안내 · EN");
      expect(await c03.locator("[data-template-ref]").textContent()).toBe("정형 문구 T03@1 · 서비스 · 영어");
      expect(await c03.locator("[data-erp-close]").textContent()).toBe("ERP 마감 2026-10-10 기준");
      expect([await c03.locator("[data-first-contact]").count(), await c03.locator("[data-account]").count(), await c03.locator("[data-edited]").count()]).toEqual([0, 0, 0]);
      await c03.locator('button[data-act="approve"]').click();
      await c03.locator(".status.wait").waitFor();
      expect(waiting()).toMatchObject({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r03.id}` });
      expect(waiting()).not.toHaveProperty("confirm_account");
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      expect(await dispatch(`draft-${r03.id}`)).toMatchObject({ status: "approved" });

      // T04 from the buyer composer (buyer_code): the screen never has the account - the VM puts the seller's in. The
      // VM takes T04 only for a contract still owing, with its amount in the document's currency (kit 0.12.0 review):
      // the ERP now holds v-2 as a dollar contract with a balance
      await db.query("UPDATE crm_erp_contracts SET status = '진행', received_krw = 10000000, paid_date = NULL, currency = 'USD' WHERE erp_vid = 'v-2'");
      // the screen gets the new mirror (buyers.json) - its picker, like the VM, offers T04 only lines still owing (SCREEN-3)
      expect(await vm.runOnce()).toMatchObject({ requests: 0 });
      await refreshed(page);
      await page.click('nav button[data-tab="chat"]');
      await page.click('.seg button[data-chat-mode="buyer"]');
      await page.click(`#buyerList button[data-buyer="${ERP_AE}"]`);
      const bcomp = page.locator('.composer[data-composer="buyer"]');
      await bcomp.locator('button[data-act="template"]').click();
      await dlg.locator('[data-tpl="T04"] input').click();
      await dlg.locator('[data-tpl-erp] label[data-vid="v-2"] input').click();
      const slot = "‹G9 계좌 TEST BANK …0000 — VM 이 넣음›";
      expect(await dlg.locator('[data-tpl-preview] .vm[data-slot="g9_bank"]').textContent()).toBe(slot);
      const p04 = (await dlg.locator("[data-tpl-preview]").textContent()) as string;
      await dlg.locator('button[data-act="tpl-send"]').click();
      await bcomp.locator(".status.wait").waitFor();
      const r04 = waiting();
      expect(r04).toMatchObject({ kind: "TEMPLATE_DRAFT", buyer_code: ERP_AE, type_id: "T04", version: 1, lang: "en", erp_vids: ["v-2"] });
      expect(r04).not.toHaveProperty("customer_id");
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      const d04 = await dispatch(`draft-${r04.id}`);
      expect(d04.body).toBe(p04.replace(slot, "Bank: TEST BANK\nAccount No.: 000-000-000000\nBeneficiary: G9 TEST\nSWIFT: TESTKRSE"));
      expect(d04.body).toContain("Contract amount: USD 15,500");
      expect(d04).toMatchObject({ recipient_ids: [C], account_included: true, buyer_code: ERP_AE, template: { type_id: "T04", erp_vids: ["v-2"] } });
      // an approval without the check (written through Code.gs as any screen would) is refused by the VM
      const bare = gs.submitRequest({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r04.id}` });
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 0, rejected: 1 });
      expect(answer(bare)).toMatchObject({ ok: false, error: expect.stringContaining("계좌 확인 체크가 필요합니다") });
      // the card: the warning and the box; [승인] without it stays on the screen, with it the VM approves
      await page.click('nav button[data-tab="approvals"]');
      const c04 = page.locator(`article.card[data-dispatch="draft-${r04.id}"]`);
      await c04.waitFor({ timeout: 5000 });
      expect(await c04.locator("[data-body]").textContent()).toBe(d04.body);
      expect(await c04.locator("[data-account]").textContent()).toContain("입금 계좌 = G9 계좌 확인");
      await c04.locator('button[data-act="approve"]').click();
      await c04.locator(".status.fail", { hasText: "계좌 확인 체크가 필요합니다" }).waitFor();
      expect(unanswered()).toEqual([]);
      await c04.locator("[data-confirm-account]").check();
      await c04.locator('button[data-act="approve"]').click();
      await c04.locator(".status.wait").waitFor();
      expect(waiting()).toMatchObject({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r04.id}`, confirm_account: true });
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      expect(await dispatch(`draft-${r04.id}`)).toMatchObject({ status: "approved", send_state: "queued" });

      // [사진 페이지 요청] on the vehicle proposal (kit 0.12.3: two steps). Customer pages off (the default): the button opens
      // the dialog for ① the photo info only - STUDIO_PHOTOS with every VIS of the card (the KOLON car too, owner 2026-10-19)
      // -> photos.info on /studio -> the collector's answer in photo_info.json -> a photo line per car; ② [요청] stays off
      // with the VM's own words, and a STUDIO_REQUEST written anyway (Code.gs cannot know the switch) is refused by the VM
      const offStudio = page.locator('article.card[data-dispatch="D-tg-offer"] button[data-act="studio"]');
      expect(await offStudio.isDisabled()).toBe(false);
      expect(await offStudio.getAttribute("title")).toBe(PAGES_OFF);
      expect(await offStudio.getAttribute("data-pages-off")).toBe("");
      const offReq = gs.submitRequest({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-tg-offer", vis: ["AB123456"] });
      expect(await vm.runOnce()).toMatchObject({ requests: 1, rejected: 1 });
      expect(answer(offReq)).toMatchObject({ ok: false, error: CUSTOMER_PAGES_OFF_TEXT });
      expect(published).toEqual([]);
      expect((await db.query("SELECT count(*)::int AS n FROM crm_web_draft_links")).rows[0]).toEqual({ n: 0 });
      const offer = page.locator('article.card[data-dispatch="D-tg-offer"]');
      const sdlg = page.locator('dialog#dlg[data-kind="studio"]');
      const askPhotos = async () => {
        await offer.locator('button[data-act="studio"]').click();
        await sdlg.locator('[data-photo-wait].status').waitFor();
        await page.waitForFunction(() => /사진 정보 확인 중/u.test(document.querySelector("dialog#dlg [data-photo-wait]")?.textContent ?? "") && !!document.querySelector("dialog#dlg [data-photo-wait].wait"));
        // the VM takes the request once Code.gs wrote it (the screen's request id in photo_info.json)
        await expect.poll(() => unanswered().length, { timeout: 5000 }).toBe(1);
        const req = waiting();
        expect(req).toMatchObject({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-tg-offer", vis: ["AB123456", "KL123456"] });
        expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
        // the dialog refreshes the state itself while ① waits (every 3 s) and fills the lines in place
        await sdlg.locator('[data-photo-wait].ok').waitFor({ timeout: 15_000 });
        return req;
      };
      const r1 = await askPhotos();
      expect(published.map((p) => [p.type, p.body.ref])).toEqual([["photos.info", { stockIds: ["AB123456", "KL123456"] }]]);
      expect((gcs.json("state/photo_info.json") as { requests: Array<{ request: string }> }).requests.map((x) => x.request)).toEqual([r1.id]);
      expect(await sdlg.locator('[data-photo-line="AB123456"]').textContent()).toContain("페이지에 들어갈 사진 12장");
      expect(await sdlg.locator('[data-photo-line="KL123456"]').textContent()).toContain("페이지에 들어갈 사진 8장");
      expect(await sdlg.locator('button[data-act="studio-save"]').isDisabled()).toBe(true);
      expect(await sdlg.locator('button[data-act="studio-save"]').getAttribute("title")).toBe(PAGES_OFF);
      // kit 0.12.4 (owner 2026-10-19): the picked auction (K Car · 오토벨 · KOLON) and G9 photos; plate · VIN label checked, masking a choice
      expect(await sdlg.locator('[data-studio-note="photos"]').textContent()).toContain("경매장 사진(K Car · 오토벨 · KOLON)과 G9 가 찍은 사진 중 고른 사진이 들어갑니다");
      expect(await sdlg.locator('[data-studio-note="photos"]').textContent()).toContain("승인자가 번호판 · VIN 라벨을 확인하고(확인 체크) 승인하며, 가림은 고를 때만");
      // STUDIO 0.3.0: a customer page has its own address on the pages site, never posted - the promo site stays as it is
      expect(await sdlg.locator('[data-studio-note="site"]').textContent()).toContain("고객 전용 주소(…/p/<번호>/)에 배포되고 Facebook · Instagram 에 게시되지 않습니다");
      expect(await sdlg.locator('[data-studio-note="site"]').textContent()).toContain("거래가 끝나고 정한 날 수(기본 15일)가 지나면 지워집니다");
      await sdlg.locator("button", { hasText: "취소" }).click();
      // `sudo g9crm studio pages on`: the bridge starts again with it, and the screen's next refresh turns ② on
      vm = bridge(true);
      await vm.runOnce();
      await refreshed(page);
      expect(await offStudio.isDisabled()).toBe(false);
      expect(await offStudio.getAttribute("data-pages-off")).toBeNull();
      expect(await offStudio.getAttribute("title")).toBeNull();
      // a WhatsApp customer's card: ① works (it is information), ② does not (the page link goes only as T11 on Telegram)
      const waStudio = page.locator('article.card[data-dispatch="D-wa-offer"] button[data-act="studio"]');
      expect(await waStudio.isDisabled()).toBe(false);
      expect(await waStudio.getAttribute("title")).toContain("Telegram 고객에게만 보냅니다");
      published.length = 0;
      await askPhotos();
      // the default ticks after the answer: both cars have photos for the page - the KOLON car can go too (owner 2026-10-19)
      expect(await sdlg.locator('label[data-lot="KL123456"] input').isDisabled()).toBe(false);
      expect(await sdlg.locator('label[data-lot="KL123456"] input').isChecked()).toBe(true);
      expect(await sdlg.locator('label[data-lot="AB123456"] input').isChecked()).toBe(true);
      expect(await sdlg.locator('button[data-act="studio-save"]').isDisabled()).toBe(false);
      // the K Car car alone here
      await sdlg.locator('label[data-lot="KL123456"] input').uncheck();
      published.length = 0;
      await sdlg.locator('button[data-act="studio-save"]').click();
      await offer.locator(".status.wait", { hasText: "사진 페이지 요청" }).waitFor();
      expect(waiting()).toMatchObject({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-tg-offer", vis: ["AB123456"] });
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      await offer.locator(".status.ok", { hasText: "사진 페이지를 요청했습니다" }).waitFor({ timeout: 5000 });
      // a customer's request: audience "customer" (kit 0.12.3 - STUDIO 0.2.x ignores it)
      expect(published.map((p) => [p.type, p.body.reason, p.body.ref, p.body.audience])).toEqual([["draft.request", "manual", { stockIds: ["AB123456"] }, "customer"]]);
      const rid = published[0]!.id;
      expect((await db.query("SELECT request_id, customer_id, dispatch_id, created_by FROM crm_web_draft_links")).rows).toEqual([{ request_id: rid, customer_id: C, dispatch_id: "D-tg-offer", created_by: `apps-script:${OWNER}` }]);
      // (a KOLON car is no longer refused - owner 2026-10-19; template-drafts.test.ts sends one through the VM)

      // released on the VM admin page (approval key - not on this screen) - first without a single photo (the car was not
      // shot by G9): [링크 보내기] stays off and says why
      await db.query(
        `UPDATE crm_web_drafts SET status = 'released', live_url = 'https://g9-promo.web.app', approved_at = $2, approved_by = 'approver@example.test',
                counts = '{"vehicles": 1, "photos": 0, "photosDropped": {"plateMasking": 0, "missing": 0}}' WHERE request_id = $1`,
        [rid, new Date(BRIDGE_NOW.getTime() - 3_600_000).toISOString()],
      );
      await vm.runOnce();
      await page.click('nav button[data-tab="chat"]');
      await page.click('.seg button[data-chat-mode="chat"]');
      await refreshed(page);
      await page.click(`button.contact[data-customer="${C}"]`);
      const nophoto = page.locator(`aside.info li[data-page="${rid}"] [data-act="page-send"]`);
      await nophoto.waitFor({ timeout: 5000 });
      expect(await nophoto.isDisabled()).toBe(true);
      expect(await nophoto.getAttribute("title")).toContain("사진이 한 장도 없는 페이지라 보낼 수 없습니다");
      // with its photos: the customer's 사진 페이지 → [링크 보내기] → T11
      await db.query(`UPDATE crm_web_drafts SET counts = '{"vehicles": 1, "photos": 12, "photosDropped": {"plateMasking": 1, "missing": 0}}' WHERE request_id = $1`, [rid]);
      await vm.runOnce();
      await refreshed(page);
      await page.click(`button.contact[data-customer="${C}"]`);
      const prow = page.locator(`aside.info li[data-page="${rid}"]`);
      await prow.waitFor({ timeout: 5000 });
      expect(await prow.locator("[data-page-status]").textContent()).toBe("배포됨");
      expect(await prow.locator(".muted").textContent()).toBe("10-11 11:00 · 차량 1 · 사진 12 · 뺀 사진 1");
      await prow.locator('[data-act="page-send"]').click();
      expect(await dlg.locator('[data-tpl="T11"] input').isChecked()).toBe(true);
      const p11 = await page.locator("#tplText").inputValue();
      expect(p11).toContain("\nhttps://g9-promo.web.app\n");
      await dlg.locator('button[data-act="tpl-send"]').click();
      await composer.locator(".status.wait").waitFor();
      const r11 = waiting();
      expect(r11).toMatchObject({ kind: "TEMPLATE_DRAFT", customer_id: C, type_id: "T11", version: 1, lang: "en", web_draft_id: rid });
      expect(r11).not.toHaveProperty("body");
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      const d11 = await dispatch(`draft-${r11.id}`);
      expect(d11.body).toBe(p11);
      expect(d11).toMatchObject({ subject: "차량 사진 페이지 안내", web_page: { request_id: rid, live_url: "https://g9-promo.web.app" }, template: { type_id: "T11", purpose: "proposal" } });
      await page.click('nav button[data-tab="approvals"]');
      const c11 = page.locator(`article.card[data-dispatch="draft-${r11.id}"]`);
      await c11.waitFor({ timeout: 5000 });
      expect(await c11.locator("[data-web-page] a[data-page-link]").getAttribute("href")).toBe("https://g9-promo.web.app");
      await c11.locator('button[data-act="approve"]').click();
      await c11.locator(".status.wait").waitFor();
      expect(await vm.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      expect(await dispatch(`draft-${r11.id}`)).toMatchObject({ status: "approved", send_state: "queued" });
      expect(await noXss(page)).toEqual({ xss: null, tags: 0 });
      expect(problems).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
