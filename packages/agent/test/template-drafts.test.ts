/**
 * Kit 0.12.0 end to end on the VM (cloud/bridge.ts against a GCS mock and PGlite): TEMPLATE_DRAFT (the VM fills a type
 * from its sources and renders it - the screen sends references only; edits are checked like the render), the gates of
 * every draft (consent, buyer-wide, proposals, the bank account check, first contact), DISPATCH_APPROVE with
 * confirm_account, the ERP freshness check at approval and in the Telegram sender, MESSAGE_DRAFT's buyer_code,
 * STUDIO_REQUEST over a stand-in /studio publisher (unknown VIS refused, KOLON taken since kit 0.12.3, idempotent
 * request ids, the link row, audience customer), T11 page links, the new state files (templates.json, web_pages.json)
 * and the card fields, and the VM admin page's account checkbox. Kit 0.12.3: STUDIO_PHOTOS through the bridge with a
 * stand-in publisher that answers photos.info as the collector would (a parsed photos.ready handed to the flow, as the
 * studio service does) and state/photo_info.json. Kit 0.12.4: STUDIO_THUMBS · STUDIO_PICKS · STUDIO_REQUEST
 * picks_request end to end - a stand-in collector answering photos.info with thumbs and photos.extract with
 * photos.extracted, the thumbnail fetcher with a stand-in X5 source, state/thumbs/<job>.json and state/photo_picks.json.
 * Synthetic data only.
 */
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { request as httpRequest, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAdminServer } from "../src/admin/server.js";
import { ACCOUNT_NOTE, FIRST_CONTACT_NOTE } from "../src/admin/approvals.js";
import {
  ATTACHMENTS_REFUSED,
  checkRequest,
  CloudBridge,
  PHOTO_WAIT_MS,
  PICK_JOB_EXPIRED,
  PICK_JOB_MISSING,
  PICK_JOB_OTHER,
  PICK_VIS_NOT_IN_JOB,
  pickNoLot,
  pickNotSeen,
  PICKS_FAILED,
  PICKS_NONE,
  PICKS_OLD,
  PICKS_OTHER,
  PICKS_PENDING,
  PICKS_USED,
  PICKS_VIS_MISMATCH,
  pickTwoLots,
  SEND_NOW_DIFFERS,
  SEND_NOW_HELD,
  SEND_NOW_MAX_AGE_MS,
  SEND_NOW_NOTE,
  SEND_NOW_STALE,
  sendNowHeld,
  MARK_INQUIRY_MISSING,
  MARK_INQUIRY_OTHER,
  markNotFound,
  STATE_FILES,
  STUDIO_NOT_CONFIGURED,
  THUMBS_COLLECTOR_OLD,
  THUMBS_NEED_INFO,
  THUMBS_TOO_MANY,
  THUMBS_TOO_OFTEN,
  thumbsInfoFailed,
  type CloudApprovals,
  type CloudBridgeOptions,
} from "../src/cloud/bridge.js";
import type { CloudPhotoInfo, CloudPhotoPicks } from "../src/cloud/photo-info.js";
import { buildMarks, MARK_BAD_REF_OWN, markRequestError, type CloudMarks } from "../src/cloud/marks.js";
import { MarkRepository } from "../src/storage/marks.js";
import { MARK_NO_LOTS, MARKS_OFF_TEXT } from "../src/studio/marks.js";
import { ThumbFetcher, THUMBS_OFF, type CloudThumbState } from "../src/cloud/thumbs.js";
import { PhotoPickRepository } from "../src/storage/photo-picks.js";
import { ThumbJobRepository } from "../src/storage/photo-thumbs.js";
import type { ThumbList, ThumbSource } from "../src/x5/thumbs.js";
import type { CloudCustomers } from "../src/cloud/customers.js";
import { MAX_WEB_PAGES, type CloudTemplates, type CloudWebPages } from "../src/cloud/templates.js";
import { GcsClient, metadataTokenProvider } from "../src/cloud/gcs.js";
import {
  ACCOUNT_CONFIRM_REQUIRED,
  ACCOUNT_MISMATCH,
  BUYER_LINK_CHANGED,
  draftGates,
  ERP_CHANGED,
  INVISIBLE_REFUSED,
  PAGE_EXPIRED,
  PAGE_NO_PHOTOS,
  PAGE_REMOVE_DUE,
  PAGE_REMOVED,
  PROPOSAL_WITHDRAWN,
  SELLER_CHANGED,
  STUDIO_LINK_OTHER,
  STUDIO_LINK_REFUSED,
} from "../src/messages/gates.js";
import { AMOUNT_UNKNOWN, CONTRACT_LINES_MISSING, TemplateRepository } from "../src/messages/templates.js";
import { CrmRepository, MessageRepository, SettingsStore, type Db } from "../src/storage/index.js";
import { TelegramRepository, tgExternalId } from "../src/storage/telegram.js";
import { CUSTOMER_PAGES_OFF_TEXT, STUDIO_OFF_TEXT } from "../src/studio/settings.js";
import { MqError } from "../src/mq/client.js";
import { MQ_VM_OLD, MQ_VM_OLD_0125 } from "../src/studio/client.js";
import { parseCrmInbound, type StudioType } from "../src/studio/contract.js";
import { WebDraftFlow } from "../src/studio/flow.js";
import { PhotoInfoRepository } from "../src/storage/photo-info.js";
import { othersInProgress } from "../src/admin/web-drafts.js";
import { studioQuietLimitMs, WebDraftRepository } from "../src/storage/web-drafts.js";
import type { TgUserApi, TgUserContact, TgUserMe } from "../src/telegram/user/api.js";
import { TgSender } from "../src/telegram/user/sender.js";
import { BUYER_WITHDRAWN, DispatchApprovals } from "../src/v6/approvals.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { startGcsMock, type GcsMock } from "./helpers/gcs-mock.js";

const NOW = new Date("2026-10-17T03:00:00.000Z"); // 12:00 KST
const APPROVER = "owner@example.com";
const BY = `apps-script:${APPROVER}`;
const KZ = "KZ.TEST BUYER";
const OTHER = "KZ.OTHER BUYER";
/** The Kazakh buyer's Telegram customer (linked, wrote this morning). */
const C = "CTG-kz000001";
const C_USER = "7000000501";
const ACCOUNT = "000-000-000000";
const TG_SEND_REFUSED = "Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on";

let db: Db;
let gcs: GcsMock;
let published: Array<{ type: string; id: string; body: Record<string, unknown> }>;

beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
  gcs = await startGcsMock();
  published = [];
});
afterEach(async () => gcs.close());
afterAll(async () => db?.close());

const crm = () => new CrmRepository(db);
const client = () => new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: metadataTokenProvider({ url: gcs.tokenUrl }), retryDelaysMs: [1, 1] });
// customer pages on here (STUDIO_CUSTOMER_PAGES=true) unless a test turns them off: the page tests below need them; the
// kit's default (off) has its own test
const studio = (o: { publisher?: boolean; off?: string | null; pages?: boolean } = {}) =>
  new WebDraftFlow(db, {
    publisher: o.publisher === false ? null : { publish: async (type, id, body) => void published.push({ type, id, body: JSON.parse(body.toString("utf8")) as Record<string, unknown> }) },
    publisherOff: o.off ?? null,
    customerPages: o.pages !== false,
    approver: null,
    now: () => NOW,
    log: () => {},
  });
const makeBridge = (o: Partial<CloudBridgeOptions> = {}) =>
  new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, telegramSend: true, studio: studio(), ...o });
const pass = (o: Partial<CloudBridgeOptions> = {}) => makeBridge(o).runOnce();
let seq = 0;
/** A screen request (unique id) and its answer after one pass. */
async function ask(body: Record<string, unknown>, o: Partial<CloudBridgeOptions> = {}): Promise<{ id: string; ok: boolean; error?: string }> {
  const id = `req-0011-${String((seq += 1)).padStart(4, "0")}`;
  gcs.put(`requests/${id}.json`, { schema_version: 1, id, actor: APPROVER, at: NOW.toISOString(), gs_version: "crm-0.12.0", ...body });
  await pass(o);
  const done = gcs.json(`requests/${id}.done.json`) as { ok: boolean; error?: string } | null;
  return { id, ...(done ?? { ok: false, error: "(no answer)" }) };
}
/** The draft dispatch of a request, with its send columns (not part of the stored data). */
async function dispatchOf(requestId: string): Promise<Record<string, unknown> | null> {
  const d = await crm().getDispatch(`draft-${requestId}`);
  if (!d) return null;
  const { rows } = await db.query<{ send_state: string | null; send_error: string | null }>("SELECT send_state, send_error FROM crm_dispatches WHERE dispatch_id = $1", [d.dispatch_id]);
  return { ...d, ...rows[0] };
}
const approvalsFile = () => gcs.json(STATE_FILES.approvals) as CloudApprovals;
const card = (requestId: string) => approvalsFile().pending.find((p) => p.dispatch_id === `draft-${requestId}`)!;

/** The ERP mirror: KZ (two lines and a terminated one), OTHER (one line); close date 2026-10-15. */
async function seedErp(): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO crm_erp_imports (source, file_name, close_date, imported_at, status, buyers, contracts)
     VALUES ('drive', '재고관리대장_원장_마감_20261015.json', '2026-10-15', '2026-10-16T00:30:00Z', 'ok', 2, 4) RETURNING import_id::text AS id`,
  );
  const id = rows[0]!.id;
  await db.query("INSERT INTO crm_erp_buyers (code, iso, name, phone, phones, aliases, import_id) VALUES ($1, 'KZ', 'TEST BUYER', '+7 700 000 0001', ARRAY['77000000001'], '[]', $2)", [KZ, id]);
  await db.query("INSERT INTO crm_erp_buyers (code, iso, name, phones, aliases, import_id) VALUES ($1, 'KZ', 'OTHER BUYER', ARRAY['77000000003'], '[]', $2)", [OTHER, id]);
  const line = (vid: string, buyer: string, v: Record<string, unknown>) =>
    db.query(
      `INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, vin_tail, amount_krw, amount_usd, received_krw, last_paid_date,
         status, close_kind, paid_date, out_date, shipped, doc, import_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [vid, buyer, v.no, v.date, v.model, v.year, v.vin, v.krw ?? null, v.usd ?? null, v.received ?? 0, v.lastPaid ?? null, v.status, v.close ?? null, v.paid ?? null, v.out ?? null, v.shipped ?? false, v.doc ?? null, id],
    );
  await line("V1", KZ, { no: "G9_20261001-1", date: "2026-10-01", model: "Kia Sorento", year: 2021, vin: "A12345", krw: 30_000_000, received: 10_000_000, lastPaid: "2026-10-03", status: "진행", doc: "P/I" });
  await line("V2", KZ, { no: "G9_20260915-2", date: "2026-09-15", model: "Hyundai Porter 2", year: 2020, vin: "B23456", krw: 20_000_000, received: 20_000_000, lastPaid: "2026-10-08", status: "완납", paid: "2026-10-08", out: "2026-10-09", shipped: true, doc: "정식 01차" });
  await line("V3", KZ, { no: "G9_20260801-1", date: "2026-08-01", model: "Kia Morning", year: 2019, vin: "C34567", krw: 15_000_000, received: 1_000_000, status: "종결", close: "terminated" });
  await line("V5", OTHER, { no: "G9_20261008-1", date: "2026-10-08", model: "Kia K5", year: 2021, vin: "E56789", krw: 18_000_000, received: 18_000_000, status: "완납", paid: "2026-10-09" });
  return id;
}

/** A Telegram customer; `wrote`: a message from them this morning (else made from a contact - never in touch). */
async function tgCustomer(id: string, userId: string, name: string, o: { wrote?: boolean; buyer?: string } = {}): Promise<void> {
  const messages = new MessageRepository(db);
  const tg = new TelegramRepository(db);
  await crm().upsertCustomer({ customer_id: id, name, channel: "telegram", created_at: "2026-10-05T00:00:00Z" });
  await messages.linkIdentity("tg_user_id", userId, id, "2026-10-05T00:00:00Z");
  await tg.upsertTgContact({ customer_id: id, tg_user_id: userId, first_name: name });
  if (o.wrote !== false) {
    await messages.insertMessage({ channel: "telegram", external_id: tgExternalId(7000000001, userId, 1), direction: "in", source: "live", customer_id: id, type: "text", sent_at: "2026-10-17T01:00:00Z", text: "Hello" });
    await tg.touchTgInbound(id, "2026-10-17T01:00:00Z");
  }
  if (o.buyer) await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ($1, $2, 'manual', 'test')", [id, o.buyer]);
}

const seller = (account = ACCOUNT) =>
  db.query(
    `INSERT INTO crm_erp_seller (id, name, bank, account, beneficiary, swift, account_digits) VALUES (true, 'G9 TEST TRADERS', 'TEST BANK', $1, 'G9 TEST', 'TESTKRSE', $2)
     ON CONFLICT (id) DO UPDATE SET account = EXCLUDED.account, account_digits = EXCLUDED.account_digits`,
    [account, account.replace(/\D/gu, "")],
  );

async function world(): Promise<void> {
  await seedErp();
  await tgCustomer(C, C_USER, "Aidar", { buyer: KZ });
  await new TemplateRepository(db).seed("2026-10-16T00:00:00Z");
  await new TemplateRepository(db).approve("all", "Owner Test", "2026-10-16T01:00:00Z");
}

const T = (type: string, o: Record<string, unknown> = {}) => ({ kind: "TEMPLATE_DRAFT", customer_id: C, type_id: type, version: 1, lang: "en", ...o });

describe("TEMPLATE_DRAFT", () => {
  it("T05: the VM renders the active version from the ERP rows the screen names; the dispatch keeps references and a fingerprint; the card and customers.json say which type", async () => {
    await world();
    const r = await ask(T("T05", { erp_vids: ["V2"] }));
    expect(r).toMatchObject({ ok: true });
    const d = (await dispatchOf(r.id))!;
    expect(d).toMatchObject({
      kind: "draft", channel: "telegram", subject: "입금 확인", recipient_ids: [C], lot_keys: [], buyer_code: KZ, first_contact: false, account_included: false, drafted_by: BY,
      body:
        "Hello TEST BUYER,\n\nThis is G9 AUTO TRADERS. We confirm that we have received your payment for the contract below (payment date: 2026-10-08). Thank you.\n\n" +
        "Contract No.: G9_20260915-2\nVehicle: Hyundai Porter 2 (2020)\nVIN (last 6): B23456\n\nWe will keep you updated on the next steps.",
    });
    expect(d.template).toEqual({
      type_id: "T05", version: 1, name_ko: "입금 확인", lang: "en", purpose: "service", vars: ["buyer_name", "company", "paid_date", "contract_no", "model", "year", "vin_last6"],
      erp_vids: ["V2"], fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/u), edited: false, erp_close_date: "2026-10-15",
    });
    // no copy of an ERP value outside the body
    expect(JSON.stringify(d.template)).not.toMatch(/Porter|B23456|2026-10-08|20,000,000/u);
    const c = card(r.id);
    expect(c).toMatchObject({ kind: "draft", template: { type_id: "T05", version: 1, name_ko: "입금 확인", lang: "en", purpose: "service", edited: false, erp_close_date: "2026-10-15" }, first_contact: false, account_included: false, web_page: null });
    expect(c.notes).toEqual([`정형 문구 T05 v1 · 입금 확인 · 서비스 · EN · ERP 마감 2026-10-15 기준 — 담당자가 고른 정형 문구 (${BY})`]);
    const customers = gcs.json(STATE_FILES.customers) as CloudCustomers;
    expect(customers.dispatches.find((x) => x.dispatch_id === `draft-${r.id}`)).toMatchObject({ kind: "draft", template: { type_id: "T05", version: 1, name_ko: "입금 확인", lang: "en", purpose: "service" }, web_page: null });
    expect(customers.customers.find((x) => x.customer_id === C)).toMatchObject({ first_contact: false });
    // Korean, several lines: vehicles per line, the contract numbers once each
    const ko = await ask(T("T07", { lang: "ko", erp_vids: ["V2"] }));
    expect((await dispatchOf(ko.id))!.body).toContain("출고일: 2026-10-09\n상태: 선적 대기");
    const t03 = await ask(T("T03", { erp_vids: ["V1", "V2"] }));
    expect((await dispatchOf(t03.id))!.body).toContain(
      "We are proceeding with the proforma invoice (P/I), sales contract (revision 01) for the contract below.\n\nContract No.: G9_20261001-1, G9_20260915-2\nContract date: 2026-10-01, 2026-09-15\nVehicle: Kia Sorento, Hyundai Porter 2 (2021, 2020)",
    );
    // approved like any draft
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: true });
    expect((await dispatchOf(r.id))!).toMatchObject({ status: "approved", send_state: "queued" });
  });

  it("refusals: sending off, a version not active, a non-Telegram customer, ERP rows not the buyer's · terminated · not paid · not shipped, values missing (named), no buyer link, attachments", async () => {
    await world();
    await tgCustomer("CTG-free0001", "7000000502", "Free");
    await crm().upsertCustomer({ customer_id: "CWA-0001", name: "WhatsApp Test", channel: "whatsapp", phone: "+77000000009", created_at: "2026-10-05T00:00:00Z" });
    const cases: Array<[Record<string, unknown>, string | RegExp, Partial<CloudBridgeOptions>?]> = [
      [T("T05", { erp_vids: ["V2"] }), TG_SEND_REFUSED, { telegramSend: false }],
      [T("T05", { version: 2, erp_vids: ["V2"] }), "정형 문구 T05 v2 은(는) 지금 쓰는 판이 아닙니다 — 화면을 새로 고친 뒤 다시 고르세요"],
      [T("T01", { customer_id: "CWA-0001" }), "정형 문구는 Telegram 고객에게만 보냅니다 (WhatsApp 발송기 전)"],
      [T("T05", { erp_vids: ["V5"] }), "이 고객의 바이어 계약이 아닌 줄이 있습니다 — 그 바이어의 계약 줄만 고르세요"],
      [T("T03", { erp_vids: ["V3"] }), "파기된 계약 줄은 쓸 수 없습니다"],
      [T("T06", { erp_vids: ["V1"] }), "ERP 에서 완납이 아닌 계약 줄이 있습니다 — T06 완납 확인은 완납한 계약에만 씁니다"],
      [T("T07", { erp_vids: ["V1"] }), "ERP 에서 출고되지 않은 계약 줄이 있습니다 — T07 는 출고한 차량에만 씁니다"],
      [T("T05"), "ERP 계약 줄을 하나 이상 고르세요"],
      [T("T05", { erp_vids: ["V9"] }), /^ERP 계약 줄 1개를 찾지 못했습니다/u],
      [T("T08", { erp_vids: ["V2"] }), "정형 문구에 넣을 값이 없습니다: {{bl_no}} (B/L 번호), {{vessel}} (선박), {{eta}} (도착 예정일(ETA))"],
      [T("T05", { customer_id: "CTG-free0001", erp_vids: ["V2"] }), "이 고객은 ERP 바이어에 연결되어 있지 않습니다 — 먼저 [바이어 연결] 후 그 바이어의 계약 줄을 고르세요"],
      [T("T04", { erp_vids: ["V1"] }), "ERP 판매자 계좌가 없습니다 — ERP 원장의 판매자 설정(settings.seller) 은행 · 계좌를 확인하고 다시 불러오세요"],
      [T("T11"), "보낼 사진 페이지를 고르세요"],
      [T("T01", { attachments: [{ kind: "document" }] }), ATTACHMENTS_REFUSED],
      [{ kind: "MESSAGE_DRAFT", customer_id: C, text: "hi", attachments: ["x"] }, ATTACHMENTS_REFUSED],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "hi", attachments: {} }, ATTACHMENTS_REFUSED],
    ];
    for (const [body, error, o] of cases) {
      const r = await ask(body, o);
      expect(r.ok, JSON.stringify(body)).toBe(false);
      if (typeof error === "string") expect(r.error, JSON.stringify(body)).toBe(error);
      else expect(r.error, JSON.stringify(body)).toMatch(error);
    }
    expect(await crm().listDispatches()).toEqual([]);
    // an empty attachments list is no attachment
    expect(await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: "hi", attachments: [] })).toMatchObject({ ok: true });
  });

  it("checks the request before anything touches the database", () => {
    const base = { schema_version: 1, id: "req-check-0001", actor: APPROVER, kind: "TEMPLATE_DRAFT" };
    const check = (o: Record<string, unknown>) => checkRequest({ ...base, ...o }, base.id, [APPROVER]);
    expect(check({ customer_id: C, type_id: "T05", version: 1, lang: "ko", erp_vids: ["V1"], manual: { bl_no: "ABCD123456", eta: "" }, body: " Hi\r\nthere ", web_draft_id: "a".repeat(32) })).toEqual({
      ok: true,
      request: { schema_version: 1, id: base.id, kind: "TEMPLATE_DRAFT", actor: APPROVER, customer_id: C, type_id: "T05", version: 1, lang: "ko", erp_vids: ["V1"], manual: { bl_no: "ABCD123456" }, body: "Hi\nthere", web_draft_id: "a".repeat(32) },
    });
    expect(check({ buyer_code: KZ, type_id: "T01", version: 1, lang: "en" })).toMatchObject({ ok: true, request: { buyer_code: KZ } });
    for (const [o, error] of [
      [{ type_id: "T01", version: 1, lang: "en" }, "받는 사람은 고객 번호 또는 바이어 코드 중 하나입니다"],
      [{ customer_id: C, buyer_code: KZ, type_id: "T01", version: 1, lang: "en" }, "받는 사람은 고객 번호 또는 바이어 코드 중 하나입니다"],
      [{ customer_id: C, type_id: "T1", version: 1, lang: "en" }, "정형 문구 유형(T01 …)을 고르세요"],
      [{ customer_id: C, type_id: "T01", version: 0, lang: "en" }, "정형 문구 판 번호가 잘못되었습니다"],
      [{ customer_id: C, type_id: "T01", version: 1, lang: "ru" }, "언어는 ko 또는 en 입니다"],
      [{ customer_id: C, type_id: "T05", version: 1, lang: "en", erp_vids: Array.from({ length: 11 }, (_, i) => `V${i}`) }, "ERP 계약 줄은 10개까지입니다"],
      [{ customer_id: C, type_id: "T05", version: 1, lang: "en", erp_vids: ["V1", "V1"] }, "같은 ERP 계약 줄이 두 번 있습니다"],
      [{ customer_id: C, type_id: "T05", version: 1, lang: "en", erp_vids: ["V​1"] }, "ERP 계약 줄 번호가 잘못되었습니다"],
      [{ customer_id: C, type_id: "T11", version: 1, lang: "en", web_draft_id: "not-hex" }, "사진 페이지 번호가 잘못되었습니다"],
      [{ customer_id: C, type_id: "T08", version: 1, lang: "en", manual: { vessel: "MSC 1234" } }, "선박 이름은 60자까지, 숫자 3자리가 이어지지 않게 적으세요"],
      [{ customer_id: C, type_id: "T01", version: 1, lang: "en", body: "x".repeat(1001) }, "메시지는 1000자까지입니다"],
      [{ customer_id: C, type_id: "T01", version: 1, lang: "en", body: "  " }, "보낼 메시지를 입력하세요"],
    ] as const) {
      expect(check(o as Record<string, unknown>), JSON.stringify(o)).toEqual({ ok: false, error });
    }
    expect(checkRequest({ ...base, kind: "DISPATCH_APPROVE", dispatch_id: "draft-x", confirm_account: true }, base.id, [APPROVER])).toMatchObject({ ok: true, request: { confirm_account: true } });
    expect(checkRequest({ ...base, kind: "DISPATCH_APPROVE", dispatch_id: "draft-x", confirm_account: false }, base.id, [APPROVER])).toEqual({ ok: true, request: { schema_version: 1, id: base.id, kind: "DISPATCH_APPROVE", actor: APPROVER, dispatch_id: "draft-x" } });
    expect(checkRequest({ ...base, kind: "DISPATCH_APPROVE", dispatch_id: "draft-x", confirm_account: "yes" }, base.id, [APPROVER])).toEqual({ ok: false, error: "계좌 확인 값이 잘못되었습니다" });
    expect(checkRequest({ ...base, kind: "STUDIO_REQUEST", customer_id: C, vis: ["ab123456", "AB123457"], dispatch_id: "D1" }, base.id, [APPROVER])).toMatchObject({ ok: true, request: { vis: ["AB123456", "AB123457"], dispatch_id: "D1" } });
    // kit 0.12.3: STUDIO_PHOTOS takes the same fields with the same checks
    expect(checkRequest({ ...base, kind: "STUDIO_PHOTOS", customer_id: C, vis: ["ab123456", "AB123457"], dispatch_id: "D1" }, base.id, [APPROVER])).toEqual({
      ok: true,
      request: { schema_version: 1, id: base.id, kind: "STUDIO_PHOTOS", actor: APPROVER, customer_id: C, dispatch_id: "D1", vis: ["AB123456", "AB123457"] },
    });
    for (const kind of ["STUDIO_REQUEST", "STUDIO_PHOTOS"]) {
      for (const [vis, error] of [
        [[], "사진 페이지에 넣을 차량(VIS)을 하나 이상 고르세요"],
        [Array.from({ length: 51 }, (_, i) => `AB1234${String(i).padStart(2, "0")}`), "차량은 한 페이지에 50대까지입니다"],
        [["AB12345O"], "VIS 는 VIN 10 ~ 17번째 8자리입니다 (영문 대문자 · 숫자, I · O · Q 없음)"],
        [["AB123456", "ab123456"], "같은 VIS 가 두 번 있습니다"],
        ["AB123456", "사진 페이지에 넣을 차량(VIS)을 하나 이상 고르세요"],
      ] as const) {
        expect(checkRequest({ ...base, kind, customer_id: C, vis }, base.id, [APPROVER]), `${kind} ${JSON.stringify(vis)}`).toEqual({ ok: false, error });
      }
      expect(checkRequest({ ...base, kind, vis: ["AB123456"] }, base.id, [APPROVER])).toEqual({ ok: false, error: "고객 번호가 없습니다" });
      expect(checkRequest({ ...base, kind, customer_id: C, vis: ["AB123456"], dispatch_id: "x".repeat(201) }, base.id, [APPROVER])).toEqual({ ok: false, error: "발송 번호가 잘못되었습니다" });
    }
  });

  it("an edited text: data.template.edited, the same checks (no {{, no invisible character, no foreign account); the same text is no edit", async () => {
    await world();
    const rendered = "Hello TEST BUYER,\n\nThis is G9 AUTO TRADERS. Thank you for doing business with G9 AUTO TRADERS. If you have any questions, please feel free to contact us here at any time.";
    const same = await ask(T("T10", { body: rendered.replace("This is G9 AUTO TRADERS. ", "") }));
    expect((await dispatchOf(same.id))!.template).toMatchObject({ edited: false });
    const edited = await ask(T("T10", { body: "Hello TEST BUYER, thank you again - see you next season." }));
    expect(await dispatchOf(edited.id)).toMatchObject({ body: "Hello TEST BUYER, thank you again - see you next season.", subject: "감사", template: { edited: true } });
    expect(card(edited.id).notes[0]).toBe(`정형 문구 T10 v1 · 감사 · 답장 · EN · 고친 문구 — 담당자가 고른 정형 문구 (${BY})`);
    expect(await ask(T("T10", { body: "Hello {{contract_no}}" }))).toMatchObject({ ok: false, error: "고친 문구에 채우지 않은 자리({{)가 있습니다" });
    expect(await ask(T("T10", { body: "Hello {{buyer_name}}, {{company}} here" }))).toMatchObject({ ok: false, error: "고친 문구에 채우지 않은 자리({{)가 있습니다" });
    // kit 0.12.0 (TEMPLATES-8): the screen leaves {{buyer_name}} to the VM - an edit that keeps the slot gets the VM's name
    const slot = await ask(T("T10", { body: "Hello {{buyer_name}}, thank you again." }));
    expect(await dispatchOf(slot.id)).toMatchObject({ body: "Hello TEST BUYER, thank you again.", template: { edited: true } });
    // the slot kept and nothing else changed is no edit
    const vmText = rendered.replace("This is G9 AUTO TRADERS. ", "");
    const kept = await ask(T("T10", { body: vmText.replace("TEST BUYER", "{{buyer_name}}") }));
    expect(await dispatchOf(kept.id)).toMatchObject({ body: vmText, template: { edited: false } });
    expect(await ask(T("T10", { body: "Hello​there" }))).toMatchObject({ ok: false, error: INVISIBLE_REFUSED });
    expect(await ask(T("T10", { body: "Please pay to account 1111-222-333333" }))).toMatchObject({ ok: false, error: ACCOUNT_MISMATCH });
  });

  it("T04: G9's seller account (ERP) in the text - account_included; approval only with confirm_account; a typed foreign account is refused", async () => {
    await world();
    await seller();
    const r = await ask(T("T04", { erp_vids: ["V1"] }));
    expect(r).toMatchObject({ ok: true });
    const d = (await dispatchOf(r.id))!;
    expect(d.body).toContain("Contract No.: G9_20261001-1\nContract amount: KRW 30,000,000\n\nBank: TEST BANK\nAccount No.: 000-000-000000\nBeneficiary: G9 TEST\nSWIFT: TESTKRSE");
    expect(d).toMatchObject({ account_included: true, template: { type_id: "T04", vars: expect.arrayContaining(["g9_bank", "amount", "currency"]) } });
    expect(card(r.id)).toMatchObject({ account_included: true });
    expect(card(r.id).notes).toContain(ACCOUNT_NOTE);
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: false, error: ACCOUNT_CONFIRM_REQUIRED });
    expect((await dispatchOf(r.id))!.status).toBe("pending_approval");
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}`, confirm_account: true })).toMatchObject({ ok: true });
    expect((await dispatchOf(r.id))!).toMatchObject({ status: "approved", send_state: "queued" });
    // templates.json shows the seller's bank and last four digits only
    const templates = gcs.json(STATE_FILES.templates) as CloudTemplates;
    expect(templates).toMatchObject({ v: 1, erp_close_date: "2026-10-15", seller: { bank: "TEST BANK", account_last4: "0000" } });
    expect(templates.templates.map((t) => t.type_id)).toEqual(["T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10", "T11"]);
    expect(templates.templates[3]).toMatchObject({ version: 1, name_ko: "송금 안내", purpose: "service", langs: ["ko", "en"], variables: expect.arrayContaining([{ name: "g9_bank", source: "erp_seller", required: true, format: "bank_block" }]) });
    expect(JSON.stringify(templates)).not.toContain(ACCOUNT);
  });

  it("ERP freshness: values changed after the draft refuse its approval and its send ('ERP 값이 바뀜'); the same values from a later import do not", async () => {
    await world();
    await seller();
    const r = await ask(T("T05", { erp_vids: ["V1"] }));
    // a later import with the same values: no change
    const { rows } = await db.query<{ id: string }>("INSERT INTO crm_erp_imports (source, file_name, close_date, status) VALUES ('drive', 'x.json', '2026-10-16', 'ok') RETURNING import_id::text AS id");
    await db.query("UPDATE crm_erp_contracts SET import_id = $1", [rows[0]!.id]);
    // a payment recorded since: the text would be stale
    await db.query("UPDATE crm_erp_contracts SET last_paid_date = '2026-10-16', received_krw = 15000000 WHERE erp_vid = 'V1'");
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: false, error: ERP_CHANGED });
    await db.query("UPDATE crm_erp_contracts SET last_paid_date = '2026-10-03', received_krw = 10000000 WHERE erp_vid = 'V1'");
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: true });
    // T04 approved, then the seller account changes before the send
    const t04 = await ask(T("T04", { erp_vids: ["V1"] }));
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${t04.id}`, confirm_account: true })).toMatchObject({ ok: true });
    // the payment day changes again after approval: the sender refuses the T05; the account change the T04, saying so
    await db.query("UPDATE crm_erp_contracts SET last_paid_date = '2026-10-17' WHERE erp_vid = 'V1'");
    await seller("1111-222-333333");
    const api = new FakeApi();
    const logs: string[] = [];
    const sender = new TgSender(db, api, { minGapSeconds: 0, dailyMax: 100, now: () => new Date(NOW.getTime() + 60_000), log: (l) => logs.push(l), sleep: async () => {} });
    expect(await sender.run("7000000001")).toMatchObject({ sent: 0, failed: 2 });
    expect(api.sent).toEqual([]);
    expect(await dispatchOf(r.id)).toMatchObject({ send_state: "failed", send_error: ERP_CHANGED });
    expect(await dispatchOf(t04.id)).toMatchObject({ send_state: "failed", send_error: SELLER_CHANGED });
    for (const l of logs) expect(l).not.toMatch(/000-000|1111-222|Sorento|TEST BUYER/u);
  });

  it("kit 0.12.0 review: a payment recorded on the contract does not stale a text without amounts (T03 · T05 fingerprint only their own columns)", async () => {
    await world();
    const t03 = await ask(T("T03", { erp_vids: ["V1"] }));
    expect(t03).toMatchObject({ ok: true });
    // the day-close import records a deposit: received and the last payment day move, the T03 text does not
    await db.query("UPDATE crm_erp_contracts SET received_krw = 15000000, last_paid_date = '2026-10-16' WHERE erp_vid = 'V1'");
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${t03.id}` })).toMatchObject({ ok: true });
  });

  it("the sender sends an approved draft whose gates still hold - exactly the approved text", async () => {
    await world();
    const r = await ask(T("T05", { erp_vids: ["V2"] }));
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: true });
    const api = new FakeApi();
    const sender = new TgSender(db, api, { minGapSeconds: 0, dailyMax: 100, now: () => new Date(NOW.getTime() + 60_000), log: () => {}, sleep: async () => {} });
    expect(await sender.run("7000000001")).toMatchObject({ sent: 1, failed: 0 });
    expect(api.sent).toEqual([{ userId: C_USER, text: (await dispatchOf(r.id))!.body }]);
    expect(await dispatchOf(r.id)).toMatchObject({ send_state: "sent" });
  });
});

describe("kit 0.12.11 [보내기] (send_now from the dedicated address): a boilerplate as the screen showed it", () => {
  const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
  const BANK = "Bank: TEST BANK\nAccount No.: 000-000-000000\nBeneficiary: G9 TEST\nSWIFT: TESTKRSE";
  /** The approver's [보내기]: the dedicated address's request with the fingerprint of the text the screen showed. */
  const now = (body: Record<string, unknown>, shown: string, o: Record<string, unknown> = {}) => ({ ...body, via: "web", send_now: true, shown_sha256: sha(shown), ...o });
  const count = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_dispatches")).rows[0]!.n;
  const result = (r: Record<string, unknown>) => r.result;

  it("T04 (G9's account): without the tick refused before any draft; pressed again with it, one draft approved at once (web:<address>, the note, queued); the screen's form keeps the VM's {{g9_bank}} slot naming the account's last four digits - the account itself is not what the screen showed", async () => {
    await world();
    await seller();
    // the VM's text through [승인 요청]; the screen shows it with the slot where the VM puts the account, and its fingerprint
    // names the account the screen showed (kit 0.12.11 review: {{g9_bank:<last 4>}} - templates.json seller.account_last4)
    const plain = await ask(T("T04", { erp_vids: ["V1"] }));
    const vmText = String((await dispatchOf(plain.id))!.body);
    expect(vmText).toContain(BANK);
    const shown = vmText.replace(BANK, "{{g9_bank:0000}}");
    const n = await count();
    const noTick = await ask(now(T("T04", { erp_vids: ["V1"] }), shown));
    expect(noTick).toMatchObject({ ok: false, error: ACCOUNT_CONFIRM_REQUIRED });
    expect(await dispatchOf(noTick.id)).toBeNull();
    expect(await count()).toBe(n);
    const ticked = await ask(now(T("T04", { erp_vids: ["V1"] }), shown, { confirm_account: true }));
    expect([ticked.ok, result(ticked)]).toEqual([true, undefined]);
    expect(await dispatchOf(ticked.id)).toMatchObject({
      body: vmText, account_included: true, drafted_by: `web:${APPROVER}`, status: "approved", decided_by: `web:${APPROVER}`, decision_note: SEND_NOW_NOTE, send_state: "queued",
    });
    // the fingerprint of the text with the account in it is not the screen's form: held on the card
    const vmForm = await ask(now(T("T04", { erp_vids: ["V1"] }), vmText, { confirm_account: true }));
    expect([vmForm.ok, result(vmForm)]).toEqual([true, SEND_NOW_DIFFERS]);
    expect(await dispatchOf(vmForm.id)).toMatchObject({ status: "pending_approval", send_state: null });
    expect(card(vmForm.id)).toMatchObject({ account_included: true });
    // the state files and the answer carry no fingerprint (the card shows the text it approves, as for [승인 요청]); the answer no account
    for (const f of [STATE_FILES.approvals, STATE_FILES.customers, `requests/${ticked.id}.done.json`]) expect([f, JSON.stringify(gcs.json(f)).includes(sha(shown))]).toEqual([f, false]);
    expect(JSON.stringify(gcs.json(`requests/${ticked.id}.done.json`))).not.toContain("000-000-000000");
  });

  it("kit 0.12.11 review (L6): an ERP import that changed G9's account after the screen read it holds the T04 [보내기] on the card - the account the screen showed is in the fingerprint; the slot without its digits (a screen before the review) is held too", async () => {
    await world();
    await seller();
    const plain = await ask(T("T04", { erp_vids: ["V1"] }));
    const shown = String((await dispatchOf(plain.id))!.body).replace(BANK, "{{g9_bank:0000}}");
    // the screen read templates.json (account …0000); the day-close import changed the account before the pass
    await seller("1111-222-333333");
    const r = await ask(now(T("T04", { erp_vids: ["V1"] }), shown, { confirm_account: true }));
    expect([r.ok, result(r)]).toEqual([true, SEND_NOW_DIFFERS]);
    const d = (await dispatchOf(r.id))!;
    expect(d).toMatchObject({ status: "pending_approval", send_state: null });
    expect(String(d.body)).toContain("1111-222-333333");
    expect(card(r.id)).toMatchObject({ account_included: true });
    // the bare slot: held as well
    const bare = await ask(now(T("T04", { erp_vids: ["V1"] }), shown.replace("{{g9_bank:0000}}", "{{g9_bank}}"), { confirm_account: true }));
    expect([bare.ok, result(bare)]).toEqual([true, SEND_NOW_DIFFERS]);
    // shown with the account the VM puts in now (the screen read again): approved at once
    const fresh = await ask(now(T("T04", { erp_vids: ["V1"] }), shown.replace("{{g9_bank:0000}}", "{{g9_bank:3333}}"), { confirm_account: true }));
    expect([fresh.ok, result(fresh)]).toEqual([true, undefined]);
    expect(await dispatchOf(fresh.id)).toMatchObject({ status: "approved", decided_by: `web:${APPROVER}`, send_state: "queued" });
    // the bucket's files carry no more of the account than templates.json's last four digits
    for (const f of [STATE_FILES.approvals, STATE_FILES.customers, `requests/${fresh.id}.done.json`]) expect([f, JSON.stringify(gcs.json(f)).includes("1111222333333")]).toEqual([f, false]);
  });

  it("kit 0.12.11 review (L5): a [보내기] the VM reaches more than 2 minutes after the press (req.at, the web API's time) is not approved - the draft waits on the card with why; within 2 minutes it goes", async () => {
    await world();
    const text = String((await dispatchOf((await ask(T("T05", { erp_vids: ["V2"] }))).id))!.body);
    const late = await ask(now(T("T05", { erp_vids: ["V2"] }), text, { at: new Date(NOW.getTime() - SEND_NOW_MAX_AGE_MS - 1000).toISOString() }));
    expect([late.ok, result(late)]).toEqual([true, sendNowHeld(SEND_NOW_STALE)]);
    expect(await dispatchOf(late.id)).toMatchObject({ status: "pending_approval", drafted_by: `web:${APPROVER}`, send_state: null });
    expect(approvalsFile().pending.map((p) => p.dispatch_id)).toContain(`draft-${late.id}`);
    // its answer lost: said again from the draft - still not approved
    gcs.objects.delete(`requests/${late.id}.done.json`);
    await pass();
    expect(gcs.json(`requests/${late.id}.done.json`)).toMatchObject({ ok: true, result: SEND_NOW_HELD });
    const inTime = await ask(now(T("T05", { erp_vids: ["V2"] }), text, { at: new Date(NOW.getTime() - SEND_NOW_MAX_AGE_MS + 1000).toISOString() }));
    expect([inTime.ok, result(inTime)]).toEqual([true, undefined]);
    expect(await dispatchOf(inTime.id)).toMatchObject({ status: "approved", decided_by: `web:${APPROVER}` });
  });

  it("an ERP value read anew after the screen showed the text: the fingerprint differs - no approval, the draft waits on the 발송 승인 card; the card's [승인] still decides it", async () => {
    await world();
    const plain = await ask(T("T05", { erp_vids: ["V1"] }));
    const shown = String((await dispatchOf(plain.id))!.body);
    expect(shown).toContain("2026-10-03");
    // the screen opened before the day-close import that recorded another payment
    await db.query("UPDATE crm_erp_contracts SET last_paid_date = '2026-10-16', received_krw = 15000000 WHERE erp_vid = 'V1'");
    const r = await ask(now(T("T05", { erp_vids: ["V1"] }), shown));
    expect([r.ok, result(r)]).toEqual([true, SEND_NOW_DIFFERS]);
    const d = (await dispatchOf(r.id))!;
    expect(d).toMatchObject({ status: "pending_approval", drafted_by: `web:${APPROVER}`, send_state: null });
    expect(String(d.body)).toContain("2026-10-16");
    expect(approvalsFile().pending.map((p) => p.dispatch_id)).toContain(`draft-${r.id}`);
    // the same request again (its answer lost): no second draft, the same answer
    gcs.objects.delete(`requests/${r.id}.done.json`);
    await db.query("DELETE FROM crm_cloud_requests WHERE request_id = $1", [r.id]);
    const n = await count();
    await pass();
    expect(gcs.json(`requests/${r.id}.done.json`)).toMatchObject({ ok: true, result: SEND_NOW_DIFFERS });
    expect(await count()).toBe(n);
    // the text the VM reads now, shown: approved at once
    const fresh = await ask(now(T("T05", { erp_vids: ["V1"] }), String(d.body)));
    expect([fresh.ok, result(fresh)]).toEqual([true, undefined]);
    expect(await dispatchOf(fresh.id)).toMatchObject({ status: "approved", decided_by: `web:${APPROVER}` });
    // the held one is the card's to decide
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: true });
  });

  it("{{buyer_name}} without an ERP buyer is the VM's slot on the screen too (the customer's own profile name); a typed edit is its own text", async () => {
    await world();
    await tgCustomer("CTG-np000001", "7000000601", "Zarina");
    const plain = await ask(T("T10", { customer_id: "CTG-np000001" }));
    expect(plain).toMatchObject({ ok: true });
    const vmText = String((await dispatchOf(plain.id))!.body);
    expect(vmText).toContain("Zarina");
    const r = await ask(now(T("T10", { customer_id: "CTG-np000001" }), vmText.replaceAll("Zarina", "{{buyer_name}}")));
    expect([r.ok, result(r)]).toEqual([true, undefined]);
    expect(await dispatchOf(r.id)).toMatchObject({ body: vmText, status: "approved" });
    // the edit as the screen sends it (the slot kept): its own text is the fingerprint
    const edit = "Thank you, {{buyer_name}}! See you soon.";
    const e = await ask(now(T("T10", { customer_id: "CTG-np000001", body: edit }), edit));
    expect([e.ok, result(e)]).toEqual([true, undefined]);
    expect(await dispatchOf(e.id)).toMatchObject({ body: "Thank you, Zarina! See you soon.", status: "approved", template: { edited: true } });
  });

  it("T11 (a page link) through the same gates: not released - refused, nothing made; released for this customer - approved at once; a WhatsApp customer gets nothing", async () => {
    await world();
    await lots();
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"] })).toMatchObject({ ok: true });
    const rid = published[0]!.id;
    const text =
      "TEST BUYER님, 안녕하세요. G9 AUTO TRADERS입니다.\n소개해 드릴 차량의 사진과 정보를 아래 페이지에 정리했습니다.\nhttps://g9-promo.web.app\n\n관심 있는 차량이 있으면 이 대화로 알려 주세요.\n이런 차량 안내를 더 받지 않으시려면 '광고 수신거부'라고 답장해 주세요.";
    const n = await count();
    expect(await ask(now(T("T11", { web_draft_id: rid, lang: "ko" }), text))).toMatchObject({ ok: false, error: "사진 페이지가 아직 배포되지 않았습니다 — 전용 주소 [사진 페이지 승인] 또는 VM 관리 화면 [웹 시안]에서 배포한 뒤 보내세요" });
    expect(await count()).toBe(n);
    await db.query(
      `UPDATE crm_web_drafts SET status = 'released', live_url = 'https://g9-promo.web.app', approved_at = $2, approved_by = 'approver@example.test',
              counts = '{"vehicles": 1, "photos": 12}' WHERE request_id = $1`,
      [rid, new Date(NOW.getTime() - 3_600_000).toISOString()],
    );
    const r = await ask(now(T("T11", { web_draft_id: rid, lang: "ko" }), text));
    expect([r.ok, result(r)]).toEqual([true, undefined]);
    expect(await dispatchOf(r.id)).toMatchObject({ body: text, web_page: { request_id: rid }, status: "approved", decided_by: `web:${APPROVER}`, send_state: "queued" });
    // a WhatsApp customer: no sender - refused before anything is looked up
    await crm().upsertCustomer({ customer_id: "CWA-np000001", name: "Wa Customer", channel: "whatsapp" });
    expect(await ask(now(T("T01", { customer_id: "CWA-np000001" }), "x"))).toMatchObject({ ok: false, error: "WhatsApp 은 발송기가 없습니다 — [승인 요청]으로 올리세요" });
  });
});

describe("every draft: buyer_code, the buyer as one person, the account check, first contact", () => {
  it("MESSAGE_DRAFT carries the linked buyer's code: a withdrawal of the buyer's other customer stops the draft, its approval and its send", async () => {
    await world();
    const r = await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: "Your car is ready." });
    expect(await dispatchOf(r.id)).toMatchObject({ subject: "직접 작성", buyer_code: KZ, first_contact: false, account_included: false });
    expect(card(r.id)).toMatchObject({ template: null, first_contact: false, account_included: false, web_page: null });
    expect(card(r.id).notes).toEqual([`담당자가 CRM 화면에서 쓴 메시지 — 차량 · 사진 없음 (${BY})`]);
    // the buyer's WhatsApp customer says STOP
    const messages = new MessageRepository(db);
    await crm().upsertCustomer({ customer_id: "CWA-kz0001", name: "KZ WhatsApp", channel: "whatsapp", phone: "+77000000001", created_at: "2026-10-05T00:00:00Z" });
    // a person's link (the relink of every pass keeps it; an automatic one needs the customer's WhatsApp identity)
    await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ('CWA-kz0001', $1, 'manual', 'test')", [KZ]);
    await messages.addConsent({ customer_id: "CWA-kz0001", channel: "whatsapp", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: "wamid.STOP", recorded_by: "test", at: "2026-10-17T02:00:00Z" });
    expect(await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: "Another one." })).toMatchObject({ ok: false, error: BUYER_WITHDRAWN });
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: false, error: "이 바이어(다른 채널의 고객)가 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요" });
    expect(await ask(T("T01"))).toMatchObject({ ok: false, error: BUYER_WITHDRAWN });
  });

  it("the account check on typed drafts: a foreign account or an invisible character refused; G9's account flagged and confirmed at approval", async () => {
    await world();
    await seller();
    expect(await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: "Please transfer to account 1111-222-333333" })).toMatchObject({ ok: false, error: ACCOUNT_MISMATCH });
    expect(await ask({ kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "계좌 1111-222-333333 으로 보내 주세요" })).toMatchObject({ ok: false, error: ACCOUNT_MISMATCH });
    expect(await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: "Hi‮there" })).toMatchObject({ ok: false, error: INVISIBLE_REFUSED });
    const r = await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: "Our account: 000-000-000000 (TEST BANK). Contract G9_20261001-1, call +7 700 000 0001." });
    expect(await dispatchOf(r.id)).toMatchObject({ account_included: true });
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: false, error: ACCOUNT_CONFIRM_REQUIRED });
    // the seller account changed before approval: the account in the text is no longer G9's
    await seller("1111-222-333333");
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}`, confirm_account: true })).toMatchObject({ ok: false, error: ACCOUNT_MISMATCH });
  });

  it("[최초 연락]: a buyer's contact never in touch - marked on the dispatch, the card and customers.json, never refused; gone once a message is sent", async () => {
    await world();
    await db.query("INSERT INTO crm_tg_account_contacts (user_id, access_hash, phone_e164, first_name, last_name, buyer_code, match, score, seen_at) VALUES ('7000000601', '-1234567890123', '77000000003', 'Other', 'Contact', $1, 'phone', 1, $2)", [OTHER, NOW.toISOString()]);
    const r = await ask({ kind: "BUYER_TG_DRAFT", buyer_code: OTHER, text: "Hello from G9" });
    expect(r).toMatchObject({ ok: true });
    const d = (await dispatchOf(r.id))!;
    expect(d).toMatchObject({ buyer_code: OTHER, first_contact: true });
    const to = (d.recipient_ids as string[])[0]!;
    expect(card(r.id)).toMatchObject({ first_contact: true });
    expect(card(r.id).notes).toContain(FIRST_CONTACT_NOTE);
    expect((gcs.json(STATE_FILES.customers) as CloudCustomers).customers.find((x) => x.customer_id === to)).toMatchObject({ first_contact: true });
    // a type that answers the customer's message is not for a first contact (kit 0.12.0 review)
    expect(await ask(T("T01", { customer_id: undefined, buyer_code: OTHER }))).toMatchObject({ ok: false, error: expect.stringMatching(/^처음 연락하는 고객입니다 — T01 인사/u) });
    expect(await ask(T("T02", { customer_id: undefined, buyer_code: OTHER }))).toMatchObject({ ok: false, error: expect.stringMatching(/^처음 연락하는 고객입니다 — T02/u) });
    // the contact's saved name is never buyer_name: the ERP buyer's name is
    const t01 = await ask(T("T10", { customer_id: undefined, buyer_code: OTHER }));
    expect((await dispatchOf(t01.id))!.body).toMatch(/^Hello OTHER BUYER,/u);
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: true });
    await db.query("UPDATE crm_dispatches SET send_state = 'sent', sent_at = now() WHERE dispatch_id = $1", [`draft-${r.id}`]);
    await pass();
    expect(card(t01.id)).toMatchObject({ first_contact: false });
  });
});

/** Lots of K Car, 오토벨 and KOLON (KL123456 KOLON only; MX123456 relisted from KOLON to K Car). */
async function lots(): Promise<void> {
  const lot = (id: string, key: string, house: string, vis: string) =>
    crm().upsertLot({ vehicle_id: id, lot_key: key, make: "kia", model: "sorento", year: 2021, mileage_km: 52_000, price: 30_800_000, auction_result: "upcoming", auction_house: house, lot_no: "2001", auction_date: "2026-10-20", vis });
  await lot("kcar|R1004|172|B|2001", "kcar|R1004|172|B|2001", "K Car", "AB123456");
  await lot("glovis|R1135|01|A|0101", "glovis|R1135|01|A|0101", "글로비스", "GL123456");
  await lot("kolon|R1396|01|A|0001", "kolon|R1396|01|A|0001", "KOLON", "KL123456");
  await lot("kolon|R1396|01|A|0002", "kolon|R1396|01|A|0002", "KOLON", "MX123456");
  await lot("kcar|R1005|172|B|2002", "kcar|R1005|172|B|2002", "K Car", "MX123456");
}

describe("STUDIO_REQUEST and T11 page links (Q104 · Q105)", () => {
  it("kit 0.12.0: customer pages off (STUDIO_CUSTOMER_PAGES, the default) - STUDIO_REQUEST refused with why, before anything is looked up, recorded or published; web_pages.json customer_pages says so; a page released before keeps its T11 link", async () => {
    await world();
    await lots();
    const off = { studio: studio({ pages: false }) };
    const req = { kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"] };
    const r = await ask(req, off);
    expect(r).toMatchObject({ ok: false, error: CUSTOMER_PAGES_OFF_TEXT });
    for (const s of ["STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에", "홍보 사이트를 덮어쓰고 자동 게시됩니다", "설치 뒤 sudo g9crm studio pages on", "사진 정보 · 썸네일은 꺼져 있어도 됩니다"]) expect(r.error).toContain(s);
    // the switch is read before anything else (an unknown VIS or another customer's dispatch is not even looked at)
    expect(await ask({ ...req, vis: ["ZZ999999"], dispatch_id: "D-none" }, off)).toMatchObject({ ok: false, error: CUSTOMER_PAGES_OFF_TEXT });
    // the switch off with MQ missing too: the switch is what the screen says first
    expect(await ask(req, { studio: studio({ pages: false, publisher: false }) })).toMatchObject({ ok: false, error: CUSTOMER_PAGES_OFF_TEXT });
    expect(published).toEqual([]);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_web_drafts")).rows[0]).toEqual({ n: 0 });
    expect((await db.query("SELECT count(*)::int AS n FROM crm_web_draft_links")).rows[0]).toEqual({ n: 0 });
    // the screen gets the switch with the pages: off here, on with the switch on; a bridge without the studio chain says off
    await pass(off);
    expect((gcs.json("state/web_pages.json") as CloudWebPages).customer_pages).toBe(false);
    await pass();
    expect((gcs.json("state/web_pages.json") as CloudWebPages).customer_pages).toBe(true);
    await pass({ studio: null });
    expect((gcs.json("state/web_pages.json") as CloudWebPages).customer_pages).toBe(false);
    // a page requested and released while it was on: its T11 link keeps its own checks (pageLink) with the switch off
    expect(await ask(req)).toMatchObject({ ok: true });
    const rid = published[0]!.id;
    await db.query(
      `UPDATE crm_web_drafts SET status = 'released', live_url = 'https://g9-promo.web.app', approved_at = $2, approved_by = 'approver@example.test', counts = '{"vehicles": 1, "photos": 4}' WHERE request_id = $1`,
      [rid, new Date(NOW.getTime() - 3_600_000).toISOString()],
    );
    expect(await ask(T("T11", { web_draft_id: rid }), off)).toMatchObject({ ok: true });
    expect((gcs.json("state/web_pages.json") as CloudWebPages).pages[0]).toMatchObject({ request_id: rid, sendable: true });
  });

  it("refused without MQ /studio or with sending off; unknown VIS refused by count (KOLON vehicles taken since kit 0.12.3); a dispatch of another customer refused", async () => {
    await world();
    await lots();
    const req = { kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"] };
    expect(await ask(req, { studio: null })).toMatchObject({ ok: false, error: STUDIO_NOT_CONFIGURED });
    expect(await ask(req, { studio: studio({ publisher: false, off: STUDIO_OFF_TEXT }) })).toMatchObject({ ok: false, error: STUDIO_OFF_TEXT });
    expect(await ask(req, { studio: studio({ publisher: false }) })).toMatchObject({ ok: false, error: STUDIO_NOT_CONFIGURED });
    expect(await ask({ ...req, vis: ["AB123456", "ZZ999999", "ZZ999998"] })).toMatchObject({ ok: false, error: "CRM 출품 자료에 없는 VIS 2개 — 검색 · 제시에 나온 차량의 VIS 만 요청할 수 있습니다" });
    await crm().recordDispatch({ dispatch_id: "D-other", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: ["CTG-someone"] });
    expect(await ask({ ...req, dispatch_id: "D-other" })).toMatchObject({ ok: false, error: "그 발송은 이 고객의 발송이 아닙니다" });
    expect(await ask({ ...req, customer_id: "C-none" })).toMatchObject({ ok: false, error: "고객이 없습니다" });
    expect(published).toEqual([]);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_web_drafts")).rows[0]).toEqual({ n: 0 });
  });

  it("a request of K Car · 오토벨 · KOLON vehicles (kit 0.12.3): draft.request {stockIds} (reason manual, audience customer), the row and its link; the request id comes from the screen's, so the same request makes one page", async () => {
    await world();
    await lots();
    await crm().recordDispatch({ dispatch_id: "D-card", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: [C] });
    const r = await ask({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-card", vis: ["AB123456", "GL123456", "MX123456", "KL123456"] });
    expect(r).toMatchObject({ ok: true });
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ type: "draft.request", body: { kind: "g9-studio/1", type: "draft.request", reason: "manual", ref: { stockIds: ["AB123456", "GL123456", "MX123456", "KL123456"] }, from: "crm", audience: "customer" } });
    const rid = published[0]!.id;
    expect(rid).toMatch(/^[0-9a-f]{32}$/u);
    const { rows } = await db.query<{ request_id: string; reason: string; requested_by: string; status: string }>("SELECT request_id, reason, requested_by, status FROM crm_web_drafts");
    expect(rows).toEqual([{ request_id: rid, reason: "manual", requested_by: BY, status: "requested" }]);
    expect((await db.query("SELECT request_id, customer_id, dispatch_id, created_by FROM crm_web_draft_links")).rows).toEqual([{ request_id: rid, customer_id: C, dispatch_id: "D-card", created_by: BY }]);
    // the same request applied again (a pass that died before answering): the same page, nothing published twice
    const flow = studio();
    const again = await flow.request({ reason: "manual", ref: { stockIds: ["AB123456"] }, requestedBy: BY, requestId: rid });
    expect(again).toMatchObject({ row: { request_id: rid }, sent: true });
    expect(published).toHaveLength(1);
    // web_pages.json: the page, its customer, no preview address or approver
    const pages = gcs.json(STATE_FILES.web_pages) as CloudWebPages;
    expect(pages).toMatchObject({ v: 1, pages: [{ request_id: rid, status: "requested", live_url: null, released_at: null, customers: [C], sent_to: [], sendable: false, failure: null }] });
  });

  it("kit 0.12.2: web_pages.json carries each page's progress - the chain's steps with their times (unknown or undated ones left out, the newest 12), the last change, when STUDIO's silence passes its limit (15 minutes · 10 + 30 for each other draft in progress + 5 · 35; none when it is not STUDIO's turn) and the proposal it was requested from", async () => {
    await world();
    await lots();
    await crm().recordDispatch({ dispatch_id: "D-card", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: [C] });
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"] })).toMatchObject({ ok: true });
    const rid = published[0]!.id;
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
    const page = () => (gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages.find((p) => p.request_id === rid)!;
    expect(page()).toMatchObject({ status: "requested", updated_at: NOW.toISOString(), steps: [{ type: "draft.request", at: NOW.toISOString() }], quiet_after: at(15), dispatches: ["D-card"] });
    const move = async (status: string, events: Array<{ type: string; at: string }>, updated: string, more = "") => {
      await db.query(`UPDATE crm_web_drafts SET status = $2, events = $3::jsonb, updated_at = $4${more} WHERE request_id = $1`, [rid, status, JSON.stringify(events), updated]);
      await pass();
    };
    // two other drafts: one STUDIO is on (an admin request, no customer) - a build that may go before this one - and one
    // quiet for 4 hours (past OPEN_BUILD_MS: not in STUDIO's queue any more)
    for (const [id, status, updated] of [["a".repeat(32), "data_received", at(-10)], ["b".repeat(32), "started", at(-240)]] as const) {
      await db.query(
        `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, created_at, updated_at) VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["GL123456"]}', 'test', $2, $3, $3)`,
        [id, status, updated],
      );
    }
    const started = [{ type: "draft.request", at: NOW.toISOString() }, { type: "draft.started", at: at(2) }];
    await move("started", [...started, { type: "x.unknown", at: at(3) }, { type: "data.received", at: "not a time" }], at(2));
    expect(page()).toMatchObject({ status: "started", updated_at: at(2), steps: started, quiet_after: at(2 + 10 + 30 + 5) });
    // the VM admin page (/web-drafts) counts the others by the same rule, so it gives this draft the same limit (kit 0.12.2 review)
    const others = othersInProgress(await new WebDraftRepository(db).list(50), rid, NOW);
    expect(others).toBe(1);
    expect(studioQuietLimitMs("started", others)).toBe(Date.parse(page().quiet_after!) - Date.parse(page().updated_at));
    await move("data_received", [...started, { type: "data.received", at: at(9) }], at(9));
    expect(page()).toMatchObject({ status: "data_received", steps: [...started, { type: "data.received", at: at(9) }], quiet_after: at(9 + 35) });
    const built = [...started, { type: "data.received", at: at(9) }, { type: "draft.ready", at: at(30) }];
    await move("ready", built, at(30));
    expect(page()).toMatchObject({ status: "ready", steps: built, quiet_after: null, failure: null });
    await move("failed", [...built.slice(0, 3), { type: "draft.failed", at: at(31) }], at(31), ", failure_stage = 'build', failure_code = 'BUILD_TIMEOUT'");
    expect(page()).toMatchObject({ status: "failed", quiet_after: null, failure: { stage: "build", code: "BUILD_TIMEOUT" } });
    expect(page().steps.map((x) => x.type)).toEqual(["draft.request", "draft.started", "data.received", "draft.failed"]);
    // a long history: the newest 12
    const many = Array.from({ length: 14 }, (_, i) => ({ type: i % 2 ? "draft.started" : "draft.request", at: at(i) }));
    await move("requested", many, at(14));
    expect(page().steps).toEqual(many.slice(-12));
    // the admin requests (no customer) are not listed
    expect((gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages.map((p) => p.request_id)).toEqual([rid]);
  });

  it("T11: a released page made for the customer - the link once in the text; marketing withdrawal, another customer's page, a newer release, an edit without the link refused; sent_to after the send", async () => {
    await world();
    await lots();
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"] })).toMatchObject({ ok: true });
    const rid = published[0]!.id;
    expect(await ask(T("T11", { web_draft_id: rid }))).toMatchObject({ ok: false, error: "사진 페이지가 아직 배포되지 않았습니다 — 전용 주소 [사진 페이지 승인] 또는 VM 관리 화면 [웹 시안]에서 배포한 뒤 보내세요" });
    await db.query(
      `UPDATE crm_web_drafts SET status = 'released', live_url = 'https://g9-promo.web.app', approved_at = $2, approved_by = 'approver@example.test',
              preview_url = 'https://g9-promo--crm-preview.web.app', counts = '{"vehicles": 1, "photos": 12, "photosDropped": {"plateMasking": 2, "missing": 1}}' WHERE request_id = $1`,
      [rid, new Date(NOW.getTime() - 3_600_000).toISOString()],
    );
    const r = await ask(T("T11", { web_draft_id: rid, lang: "ko" }));
    expect(r).toMatchObject({ ok: true });
    const d = (await dispatchOf(r.id))!;
    expect(d).toMatchObject({ subject: "차량 사진 페이지 안내", web_page: { request_id: rid, live_url: "https://g9-promo.web.app" }, template: { type_id: "T11", purpose: "proposal", erp_vids: [], erp_close_date: null } });
    expect(d.body).toBe(
      "TEST BUYER님, 안녕하세요. G9 AUTO TRADERS입니다.\n소개해 드릴 차량의 사진과 정보를 아래 페이지에 정리했습니다.\nhttps://g9-promo.web.app\n\n관심 있는 차량이 있으면 이 대화로 알려 주세요.\n이런 차량 안내를 더 받지 않으시려면 '광고 수신거부'라고 답장해 주세요.",
    );
    expect(card(r.id)).toMatchObject({ web_page: { live_url: "https://g9-promo.web.app" }, template: { type_id: "T11", purpose: "proposal" } });
    expect(card(r.id).notes).toContain("사진 페이지: https://g9-promo.web.app (STUDIO 에서 배포한 페이지 — 주소만 보냄)");
    // the screen's state: the page, sendable, counts - no preview address, approver or key
    const pages = gcs.json(STATE_FILES.web_pages) as CloudWebPages;
    expect(pages.pages[0]).toEqual({
      request_id: rid, status: "released", created_at: NOW.toISOString(), updated_at: NOW.toISOString(), steps: [{ type: "draft.request", at: NOW.toISOString() }], quiet_after: null,
      dispatches: [], released_at: new Date(NOW.getTime() - 3_600_000).toISOString(), live_url: "https://g9-promo.web.app",
      vehicles: 1, photos: 12, dropped: 3, failure: null, customers: [C], sent_to: [], sendable: true, unsendable: null,
      // kit 0.12.4: a public page (STUDIO before 0.3.0 put a customer's page on the promo site) - none of the page fields
      audience: "public", page_url: null, expires_at: null, remove_at: null, keep_days: null, removed_at: null,
      // kit 0.12.11: no request of the dedicated address, no automatic link draft (a public page) - the T11 draft just made waits
      approve_requested_at: null, approve_error: null, auto_link: null, link_pending: [C],
    });
    expect(JSON.stringify(pages)).not.toMatch(/preview|approver@|approved_by/u);
    // an edit that drops the link; another customer; marketing withdrawn
    expect(await ask(T("T11", { web_draft_id: rid, body: "Hello, see our cars." }))).toMatchObject({ ok: false, error: "본문에 사진 페이지 주소가 정확히 한 번 있어야 합니다" });
    await tgCustomer("CTG-kz000002", "7000000503", "Second", { buyer: KZ });
    expect(await ask(T("T11", { web_draft_id: rid, customer_id: "CTG-kz000002" }))).toMatchObject({ ok: false, error: "이 고객을 위해 요청한 사진 페이지가 아닙니다" });
    await new MessageRepository(db).addConsent({ customer_id: "CTG-kz000002", channel: "telegram", purpose: "marketing", status: "revoked", method: "opt_out_keyword", evidence: "m-ads", recorded_by: "test", at: "2026-10-17T02:00:00Z" });
    await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'CTG-kz000002', 'test')", [rid]);
    // the buyer is one person: the marketing withdrawal of its second customer stops proposals to the first too
    expect(await ask(T("T11", { web_draft_id: rid, customer_id: "CTG-kz000002" }))).toMatchObject({ ok: false, error: PROPOSAL_WITHDRAWN });
    expect(await ask(T("T11", { web_draft_id: rid }))).toMatchObject({ ok: false, error: "이 바이어(다른 채널의 고객)가 광고(차량 제안) 수신을 거부했습니다 — 차량 사진 페이지 · 차량 제안은 보낼 수 없습니다" });
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: false, error: "이 바이어(다른 채널의 고객)가 광고(차량 제안) 수신을 거부했습니다 — 차량 사진 페이지 · 차량 제안은 보낼 수 없습니다" });
    await new MessageRepository(db).addConsent({ customer_id: "CTG-kz000002", channel: "telegram", purpose: "marketing", status: "granted", method: "verbal_logged", evidence: "m-ok", recorded_by: "test", at: "2026-10-17T02:30:00Z" });
    // a newer release of the site changes what the address shows: no approval
    await db.query(
      `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, created_at, updated_at)
       VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["GL123456"]}', 'test', 'released', 'https://g9-promo.web.app', $2, $2, $2)`,
      ["f".repeat(32), new Date(NOW.getTime() - 60_000).toISOString()],
    );
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: false, error: "이 사이트에 더 새 배포가 있어 이 주소의 내용이 바뀌었습니다 — 새 사진 페이지로 다시 만드세요" });
    expect((gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages.find((p) => p.request_id === rid)).toMatchObject({ sendable: false, unsendable: "newer" });
    await db.query("DELETE FROM crm_web_drafts WHERE request_id = $1", ["f".repeat(32)]);
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: true });
    await db.query("UPDATE crm_dispatches SET send_state = 'sent', sent_at = now() WHERE dispatch_id = $1", [`draft-${r.id}`]);
    await pass();
    expect((gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages[0]).toMatchObject({ customers: [C, "CTG-kz000002"], sent_to: [C] });
  });

  it("kit 0.12.4 (STUDIO 0.3.0): a customer page - web_pages.json gives its own address, STUDIO's expiry and the removal at the deal's end (with its keep days); T11 links page_url, no newer-release rule; removed, due or expired: not sendable, T11 refused", async () => {
    await world();
    await lots();
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"] })).toMatchObject({ ok: true });
    const rid = published[0]!.id;
    const PAGE = `https://g9-pages-test.web.app/p/${rid.slice(0, 12)}/`;
    // draft.ready of STUDIO 0.3.0: a customer page with its address (before the release the screen may show it)
    await db.query("UPDATE crm_web_drafts SET status = 'ready', audience = 'customer', page_id = $2, page_url = $3, preview_page_url = $4, counts = '{\"vehicles\": 1, \"photos\": 9}' WHERE request_id = $1", [
      rid,
      rid.slice(0, 12),
      PAGE,
      `https://g9-pages-test--c-x.web.app/p/${rid.slice(0, 12)}/`,
    ]);
    await pass();
    expect((gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages[0]).toMatchObject({ status: "ready", audience: "customer", page_url: PAGE, live_url: null, expires_at: null, remove_at: null, removed_at: null, sendable: false, unsendable: null });
    // released 20 days ago (past the public 14 days), kept by STUDIO for 2 more days
    const released = new Date(NOW.getTime() - 20 * 86_400_000).toISOString();
    const expires = new Date(NOW.getTime() + 2 * 86_400_000).toISOString();
    await db.query("UPDATE crm_web_drafts SET status = 'released', live_url = $2, approved_at = $3, approved_by = 'approver@example.test', page_expires_at = $4 WHERE request_id = $1", [rid, PAGE, released, expires]);
    // a newer public release of the site does not change what the page's own address shows
    await db.query(
      `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, created_at, updated_at)
       VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["GL123456"]}', 'test', 'released', 'https://g9-promo.web.app', $2, $2, $2)`,
      ["f".repeat(32), new Date(NOW.getTime() - 60_000).toISOString()],
    );
    const r = await ask(T("T11", { web_draft_id: rid }));
    expect(r).toMatchObject({ ok: true });
    const d = (await dispatchOf(r.id))!;
    expect(d).toMatchObject({ web_page: { request_id: rid, live_url: PAGE } });
    expect(String(d.body)).toContain(`\n${PAGE}\n`);
    let page = (gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages.find((p) => p.request_id === rid)!;
    expect(page).toMatchObject({ status: "released", audience: "customer", page_url: PAGE, live_url: PAGE, expires_at: expires, remove_at: null, keep_days: null, removed_at: null, sendable: true, unsendable: null });
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${r.id}` })).toMatchObject({ ok: true });
    // the deal ended: removal due in 15 days (keep_days with it) - still sendable until then
    const removeAt = new Date(NOW.getTime() + 13 * 86_400_000).toISOString();
    await db.query("UPDATE crm_web_drafts SET remove_at = $2, remove_keep_days = 15 WHERE request_id = $1", [rid, removeAt]);
    await pass();
    page = (gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages.find((p) => p.request_id === rid)!;
    expect(page).toMatchObject({ remove_at: removeAt, keep_days: 15, sendable: true });
    // STUDIO's expiry passed: not sendable (expired), T11 refused
    await db.query("UPDATE crm_web_drafts SET page_expires_at = $2 WHERE request_id = $1", [rid, new Date(NOW.getTime() - 60_000).toISOString()]);
    expect(await ask(T("T11", { web_draft_id: rid }))).toMatchObject({ ok: false, error: PAGE_EXPIRED });
    expect((gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages.find((p) => p.request_id === rid)).toMatchObject({ sendable: false, unsendable: "expired" });
    // the removal due, then done: not sendable (removed), T11 refused with why
    await db.query("UPDATE crm_web_drafts SET page_expires_at = $2, remove_at = $3 WHERE request_id = $1", [rid, expires, new Date(NOW.getTime() - 60_000).toISOString()]);
    expect(await ask(T("T11", { web_draft_id: rid }))).toMatchObject({ ok: false, error: PAGE_REMOVE_DUE });
    const removedAt = new Date(NOW.getTime() - 30_000).toISOString();
    await db.query("UPDATE crm_web_drafts SET removed_at = $2 WHERE request_id = $1", [rid, removedAt]);
    expect(await ask(T("T11", { web_draft_id: rid }))).toMatchObject({ ok: false, error: PAGE_REMOVED });
    page = (gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages.find((p) => p.request_id === rid)!;
    expect(page).toMatchObject({ removed_at: removedAt, sendable: false, unsendable: "removed" });
    // the approved draft is not sent any more either (the sender's gates, against the database now)
    const sent = await db.query<{ data: Record<string, unknown> }>("SELECT data FROM crm_dispatches WHERE dispatch_id = $1", [`draft-${r.id}`]);
    await expect(draftGates(db, sent.rows[0]!.data, { now: NOW })).rejects.toThrow(PAGE_REMOVED);
    expect(JSON.stringify(gcs.json(STATE_FILES.web_pages))).not.toMatch(/preview|approver@|approved_by/u);
  });

  it("kit 0.12.0 review (STUDIO-1): a released page without a single photo (a VIS request gets G9's own photos only) - not sendable, T11 refused", async () => {
    await world();
    await lots();
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456", "GL123456"] })).toMatchObject({ ok: true });
    const rid = published[0]!.id;
    await db.query(
      `UPDATE crm_web_drafts SET status = 'released', live_url = 'https://g9-promo.web.app', approved_at = $2, approved_by = 'approver@example.test',
              counts = '{"vehicles": 2, "photos": 0, "photosDropped": {"plateMasking": 0, "missing": 0}}' WHERE request_id = $1`,
      [rid, new Date(NOW.getTime() - 3_600_000).toISOString()],
    );
    expect(await ask(T("T11", { web_draft_id: rid }))).toMatchObject({ ok: false, error: PAGE_NO_PHOTOS });
    expect((gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages[0]).toMatchObject({ request_id: rid, status: "released", vehicles: 2, photos: 0, sendable: false, unsendable: "no_photos" });
  });

  it("kit 0.12.4 review: web_pages.json - a customer page whose removal is due but not done is 'remove_due' (still on the web: the VM's PAGE_REMOVE_DUE), not 'removed'; a released customer page still kept stays listed past the 30 days, one taken down or past STUDIO's expiry and an old public page do not", async () => {
    await world();
    await lots();
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"] })).toMatchObject({ ok: true });
    const rid = published[0]!.id;
    const PAGE = `https://g9-pages-test.web.app/p/${rid.slice(0, 12)}/`;
    const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();
    const pages = () => (gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages;
    // requested 40 days ago and approved 33 days ago (STUDIO's retention 60 days), the deal still open
    await db.query(
      `UPDATE crm_web_drafts SET status = 'released', audience = 'customer', page_id = $2, page_url = $3, live_url = $3, approved_at = $4, approved_by = 'approver@example.test',
              page_expires_at = $5, created_at = $6, updated_at = $4, counts = '{"vehicles": 1, "photos": 9}' WHERE request_id = $1`,
      [rid, rid.slice(0, 12), PAGE, days(-33), days(27), days(-40)],
    );
    // a public page of the same age (its link went for 14 days only): not listed
    await db.query(
      `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, created_at, updated_at, counts)
       VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["GL123456"]}', 'test', 'released', 'https://g9-promo.web.app', $2, $3, $2, '{"vehicles": 1, "photos": 4}')`,
      ["e".repeat(32), days(-33), days(-40)],
    );
    await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by, created_at) VALUES ($1, $2, 'test', $3)", ["e".repeat(32), C, days(-40)]);
    await pass();
    expect(pages().map((p) => p.request_id)).toEqual([rid]);
    expect(pages()[0]).toMatchObject({ status: "released", audience: "customer", page_url: PAGE, expires_at: days(27), removed_at: null, sendable: true, unsendable: null });
    expect(await ask(T("T11", { web_draft_id: rid }))).toMatchObject({ ok: true });
    // the removal at the deal's end is due but not done (no web.env, or the web busy): the page is still on the web
    await db.query("UPDATE crm_web_drafts SET remove_at = $2, remove_keep_days = 15, remove_error = 'busy' WHERE request_id = $1", [rid, days(-1)]);
    expect(await ask(T("T11", { web_draft_id: rid }))).toMatchObject({ ok: false, error: PAGE_REMOVE_DUE });
    expect(pages()).toHaveLength(1);
    expect(pages()[0]).toMatchObject({ remove_at: days(-1), keep_days: 15, removed_at: null, sendable: false, unsendable: "remove_due" });
    // taken down: no longer listed past the 30 days (within them it is listed as removed)
    await db.query("UPDATE crm_web_drafts SET removed_at = $2 WHERE request_id = $1", [rid, days(0)]);
    await pass();
    expect(pages()).toEqual([]);
    await db.query("UPDATE crm_web_drafts SET created_at = $2 WHERE request_id = $1", [rid, days(-20)]);
    await pass();
    expect(pages()[0]).toMatchObject({ request_id: rid, removed_at: days(0), sendable: false, unsendable: "removed" });
    // past STUDIO's expiry (STUDIO took it down): not listed past the 30 days either
    await db.query("UPDATE crm_web_drafts SET removed_at = NULL, remove_at = NULL, remove_keep_days = NULL, page_expires_at = $2, created_at = $3 WHERE request_id = $1", [rid, days(-1), days(-40)]);
    await pass();
    expect(pages()).toEqual([]);
    // no expiry from STUDIO: kept 14 days after the approval (customerPageGone's rule)
    await db.query("UPDATE crm_web_drafts SET page_expires_at = NULL, approved_at = $2 WHERE request_id = $1", [rid, days(-10)]);
    await pass();
    expect(pages().map((p) => [p.request_id, p.sendable])).toEqual([[rid, true]]);
  });

  it("kit 0.12.4 second review: web_pages.json never cuts a released customer page still kept by its 200 (MAX_WEB_PAGES) - those count the 30 days' newest requests only; a kept page within the 30 days is listed once", async () => {
    await world();
    await lots();
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"] })).toMatchObject({ ok: true });
    const rid = published[0]!.id;
    const PAGE = `https://g9-pages-test.web.app/p/${rid.slice(0, 12)}/`;
    const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();
    const pages = () => (gcs.json(STATE_FILES.web_pages) as CloudWebPages).pages;
    // requested 40 days ago, approved 33 days ago, still on the web (STUDIO's retention 60 days, the deal open)
    await db.query(
      `UPDATE crm_web_drafts SET status = 'released', audience = 'customer', page_id = $2, page_url = $3, live_url = $3, approved_at = $4, approved_by = 'approver@example.test',
              page_expires_at = $5, created_at = $6, updated_at = $4, counts = '{"vehicles": 1, "photos": 9}' WHERE request_id = $1`,
      [rid, rid.slice(0, 12), PAGE, days(-33), days(27), days(-40)],
    );
    // a busy month: MAX_WEB_PAGES + 1 customer requests of the last 30 days (failed ones count too), each linked to the customer
    await db.query(
      `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, failure_stage, failure_code, created_at, updated_at)
       SELECT md5('busy-' || i), 'g9-promo', 'manual', '{"stockIds":["GL123456"]}', 'test', 'failed', 'build', 'timeout',
              $1::timestamptz - make_interval(mins => i), $1::timestamptz - make_interval(mins => i)
         FROM generate_series(1, $2::int) AS i`,
      [days(-1), MAX_WEB_PAGES + 1],
    );
    await db.query(
      `INSERT INTO crm_web_draft_links (request_id, customer_id, created_by, created_at)
       SELECT md5('busy-' || i), $1, 'test', $2::timestamptz FROM generate_series(1, $3::int) AS i`,
      [C, days(-1), MAX_WEB_PAGES + 1],
    );
    await pass();
    const listed = pages();
    // the newest 200 of the 30 days and the kept page besides them; the oldest busy request is the one cut
    expect(listed).toHaveLength(MAX_WEB_PAGES + 1);
    expect(listed.at(-1)).toMatchObject({ request_id: rid, status: "released", audience: "customer", page_url: PAGE, sendable: true, unsendable: null });
    expect(listed.filter((p) => p.request_id !== rid).every((p) => p.status === "failed")).toBe(true);
    const { rows: oldest } = await db.query<{ id: string }>("SELECT md5('busy-' || $1::text) AS id", [MAX_WEB_PAGES + 1]);
    expect(listed.map((p) => p.request_id)).not.toContain(oldest[0]!.id);
    // the link still goes, as the screen offers it
    expect(await ask(T("T11", { web_draft_id: rid }))).toMatchObject({ ok: true });
    // within the 30 days a kept page is one of the newest 200 - listed once
    await db.query("UPDATE crm_web_drafts SET created_at = $2 WHERE request_id = $1", [rid, days(0)]);
    await pass();
    expect(pages()).toHaveLength(MAX_WEB_PAGES);
    expect(pages().filter((p) => p.request_id === rid)).toHaveLength(1);
    expect(pages()[0]!.request_id).toBe(rid);
  });

  /** An admin / CLI request behind a customer's draft the web holds as a public one (kit 0.12.4 review). */
  const PUBLIC_BEHIND_BUILT =
    "고객 사진 페이지 시안이 아직 끝나지 않았습니다(10-17 12:00 KST 요청) — 고객 전용 주소가 아닌 공개 시안으로 만든 시안이라(STUDIO 0.3.0 전 방식) 지금 시안을 요청하면 그 고객의 시안이 대체됩니다(웹은 사이트마다 공개 CRM 시안을 하나만 승인받음). 그 시안이 배포 · 실패되거나 미리보기 기간이 지난 뒤 다시 요청하세요 (VM 관리 화면 [웹 시안])";
  const PUBLIC_BEHIND_BUILDING =
    "고객 사진 페이지 요청이 아직 만들어지는 중입니다(10-17 12:00 KST 요청) — 고객 사진 페이지가 꺼져 있어 그 시안이 공개 시안이 될 수 있고, 그러면 지금 요청한 시안과 서로 대체됩니다(웹은 사이트마다 공개 CRM 시안을 하나만 승인받음). 그 요청이 고객 페이지 시안으로 준비되거나 배포 · 실패된 뒤 다시 요청하세요 (VM 관리 화면 [웹 시안])";
  const admin = (o: { pages?: boolean } = {}) => studio(o).request({ reason: "manual", ref: { stockIds: ["GL123456"] }, requestedBy: "Owner Test" });

  it("kit 0.12.4 review (STUDIO 0.3.0): customer pages side by side - another customer's request goes while one is building or waiting for approval, and an admin / CLI request goes behind them; each customer page is a draft of its own page", async () => {
    await world();
    await lots();
    await tgCustomer("CTG-kz000003", "7000000504", "Third");
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"] })).toMatchObject({ ok: true });
    const a = published[0]!.id;
    // another customer while the first is still building, then while it waits for approval as a customer page: goes
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: "CTG-kz000003", vis: ["GL123456"] })).toMatchObject({ ok: true });
    await db.query("UPDATE crm_web_drafts SET status = 'ready', audience = 'customer', expire_time = $2 WHERE request_id = $1", [a, new Date(NOW.getTime() + 7 * 86_400_000).toISOString()]);
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: "CTG-kz000003", vis: ["AB123456"] })).toMatchObject({ ok: true });
    expect(published.map((p) => p.type)).toEqual(["draft.request", "draft.request", "draft.request"]);
    expect((await db.query("SELECT customer_id FROM crm_web_draft_links ORDER BY created_at, customer_id")).rows).toEqual([{ customer_id: C }, { customer_id: "CTG-kz000003" }, { customer_id: "CTG-kz000003" }]);
    // an admin / CLI draft supersedes no customer page (building or ready): goes; and a customer request goes behind it
    expect((await admin()).sent).toBe(true);
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, vis: ["GL123456"] })).toMatchObject({ ok: true });
    // an admin / CLI request behind another admin / CLI one: the newer replaces the older on the web, as before
    expect((await admin()).sent).toBe(true);
    expect(published).toHaveLength(6);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_web_drafts")).rows[0]).toEqual({ n: 6 });
  });

  it("kit 0.12.4 review: an admin / CLI request is refused behind a customer's draft the web holds as a public one (built before STUDIO 0.3.0), or one still building while customer pages are off - customer requests are never refused for it", async () => {
    await world();
    await lots();
    await tgCustomer("CTG-kz000003", "7000000504", "Third");
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"] })).toMatchObject({ ok: true });
    const a = published[0]!.id;
    // still building: customer pages on (STUDIO 0.3.0 installed) - it becomes a customer page, the admin request goes
    expect((await admin()).sent).toBe(true);
    await db.query("DELETE FROM crm_web_drafts WHERE request_id <> $1", [a]);
    // customer pages off: it may come back a public draft - refused, nothing written or published
    published.length = 0;
    await expect(admin({ pages: false })).rejects.toThrow(PUBLIC_BEHIND_BUILDING);
    // built as a public draft (draft.ready without audience "customer"): refused whatever the switch says
    await db.query("UPDATE crm_web_drafts SET status = 'ready', expire_time = $2 WHERE request_id = $1", [a, new Date(NOW.getTime() + 86_400_000).toISOString()]);
    for (const pages of [true, false]) await expect(admin({ pages })).rejects.toThrow(PUBLIC_BEHIND_BUILT);
    await db.query("UPDATE crm_web_drafts SET status = 'approve_failed', approve_error = 'bad-key' WHERE request_id = $1", [a]);
    await expect(admin()).rejects.toThrow(PUBLIC_BEHIND_BUILT);
    expect(published).toHaveLength(0);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_web_drafts")).rows[0]).toEqual({ n: 1 });
    // another customer's request is its own page on STUDIO 0.3.0: goes
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: "CTG-kz000003", vis: ["GL123456"] })).toMatchObject({ ok: true });
    await db.query("DELETE FROM crm_web_drafts WHERE request_id <> $1", [a]);
    // once it is released, failed or past its preview, the admin request goes
    await db.query("UPDATE crm_web_drafts SET expire_time = $2 WHERE request_id = $1", [a, new Date(NOW.getTime() - 60_000).toISOString()]);
    expect((await admin()).sent).toBe(true);
  });
});

describe("STUDIO_PHOTOS - the photo info step (kit 0.12.3)", () => {
  /** What the stand-in collector answers to a photos.info (its VIS in, the photos.ready payload out); null = silent. */
  type Answer = (vis: string[]) => Record<string, unknown> | null;
  const KCAR = (stockId: string) => ({
    stockId,
    site: "kcar",
    lots: 1,
    auction: { sourcePhotos: 24, extracted: true, extractedPhotos: 20, extractedOn: "2026-10-16" },
    g9: { photos: 0, masked: 0, cover: false },
    usable: { required: 12, notRequired: 20 },
    excluded: null,
  });
  const KOLON = (stockId: string) => ({ stockId, site: "kolon", lots: 1, auction: { sourcePhotos: 15, extracted: false, extractedPhotos: 0, extractedOn: null }, usable: { required: 0, notRequired: 0 }, excluded: "not-extracted" });
  const errors: unknown[] = [];
  /**
   * A /studio flow whose stand-in publisher records what goes out and answers photos.info as the collector would: a
   * photos.ready message, parsed by the contract (parseCrmInbound) and handed to the flow as the studio service does - a
   * moment after the broker's confirm, so the bridge's wait is what picks it up. `fail` refuses every publish.
   */
  const collector = (answer: Answer, o: { pages?: boolean; fail?: Error } = {}) => {
    const flow: WebDraftFlow = new WebDraftFlow(db, {
      publisher: {
        publish: async (type: StudioType, id: string, body: Buffer) => {
          if (o.fail) throw o.fail;
          const b = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
          published.push({ type, id, body: b });
          if (type !== "photos.info") return;
          const payload = answer((b.ref as { stockIds: string[] }).stockIds);
          if (!payload) return;
          const msg = { kind: "g9-studio/1", type: "photos.ready", requestId: id, siteId: "g9-promo", from: "aaa", at: "2026-10-17T03:00:01.000Z", ...payload };
          const parsed = parseCrmInbound({ content: Buffer.from(JSON.stringify(msg)), fields: { routingKey: "photos.ready" }, properties: { correlationId: id, appId: "aaa", contentType: "application/json", type: "photos.ready" } });
          if (!parsed.ok) throw new Error(`stand-in answer refused: ${parsed.why}`);
          setTimeout(() => void flow.handle(parsed).catch((e: unknown) => errors.push(e)), 30);
        },
      },
      customerPages: o.pages === true,
      approver: null,
      now: () => NOW,
      log: () => {},
    });
    return flow;
  };
  const photoInfo = () => gcs.json(STATE_FILES.photo_info) as CloudPhotoInfo;
  const photoId = (screen: string) => createHash("sha256").update(`crm-photos-info:${screen}`).digest("hex").slice(0, 32);

  it("photos.info for the card's vehicles (KOLON too, customer pages off, any channel) - the collector's answer is in the same pass's photo_info.json; no draft, no page", async () => {
    await world();
    await lots();
    await crm().recordDispatch({ dispatch_id: "D-card", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: [C] });
    // the first car K Car (extracted), the second KOLON (not extracted), the rest unknown to the collector - and a car
    // nobody asked for, and a field the contract does not have
    const studio = collector((vis) => ({ vehicles: [...vis.slice(0, 2).map((v, i) => (i ? KOLON(v) : KCAR(v))), KCAR("ZZ000001")], missing: vis.slice(2), extra: { note: "ignored" } }));
    expect(studio.customerPages).toBe(false);
    const t0 = Date.now();
    const r = await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456", "KL123456", "MX123456"] }, { studio });
    expect(Date.now() - t0).toBeLessThan(PHOTO_WAIT_MS);
    expect(r).toMatchObject({ ok: true });
    expect(errors).toEqual([]);
    // photos.info only (the collector's), its request id from the screen's
    expect(published.map((x) => x.type)).toEqual(["photos.info"]);
    expect(published[0]).toEqual({
      type: "photos.info",
      id: photoId(r.id),
      body: { kind: "g9-studio/1", type: "photos.info", requestId: photoId(r.id), siteId: "g9-promo", from: "crm", at: NOW.toISOString(), ref: { stockIds: ["AB123456", "KL123456", "MX123456"] } },
    });
    expect((await db.query("SELECT count(*)::int AS n FROM crm_web_drafts")).rows[0]).toEqual({ n: 0 });
    // the state file: the screen's request id, the answer (only the VIS asked for), field by field in the contract's order
    expect(photoInfo()).toEqual({
      v: 1,
      generated_at: NOW.toISOString(),
      available: true,
      off: null,
      // kit 0.12.4: thumbnails off on this bridge (no fetcher), and a collector before v7.12.18 (no thumbs key)
      thumbs: { available: false, off: THUMBS_OFF },
      requests: [
        {
          request: r.id,
          customer_id: C,
          dispatch_id: "D-card",
          vis: ["AB123456", "KL123456", "MX123456"],
          requested_at: NOW.toISOString(),
          sent: true,
          error: null,
          answered_at: NOW.toISOString(),
          thumbs_supported: false,
          collector_error: null,
          vehicles: [{ ...KCAR("AB123456"), lots: [] }, { ...KOLON("KL123456"), g9: null, lots: [] }],
          missing: ["MX123456"],
        },
      ],
    });
    expect(Object.keys(photoInfo().requests[0]!.vehicles[1]!)).toEqual(["stockId", "site", "lots", "auction", "g9", "usable", "excluded"]);
    // a WhatsApp customer may ask too (it is information, not a page link)
    await crm().upsertCustomer({ customer_id: "CWA-0002", name: "WhatsApp Test", channel: "whatsapp", phone: "+77000000008", created_at: "2026-10-05T00:00:00Z" });
    const wa = await ask({ kind: "STUDIO_PHOTOS", customer_id: "CWA-0002", vis: ["GL123456"] }, { studio });
    expect(wa.error).toBeUndefined();
    expect(wa).toMatchObject({ ok: true });
    // (both made at the same fixed time here: compared without their order)
    expect(photoInfo().requests.map((q) => [q.customer_id, q.vis, q.answered_at !== null]).sort()).toEqual([
      [C, ["AB123456", "KL123456", "MX123456"], true],
      ["CWA-0002", ["GL123456"], true],
    ]);
    expect(JSON.stringify(photoInfo())).not.toMatch(/https?:|gs:\/\/|photos\/|note|ignored|ZZ000001/u);
  });

  it("no answer within the wait: answered ok, listed as sent and unanswered; a later answer reaches the next pass's file; only the last hour (newest first, 50 at most) is listed", async () => {
    await world();
    await lots();
    let silent = true;
    const studio = collector((vis) => (silent ? null : { vehicles: [KCAR(vis[0]!)], missing: [] }));
    const r = await ask({ kind: "STUDIO_PHOTOS", customer_id: C, vis: ["AB123456"] }, { studio, photoWaitMs: 150 });
    expect(r).toMatchObject({ ok: true });
    expect(photoInfo().requests).toEqual([expect.objectContaining({ request: r.id, sent: true, error: null, answered_at: null, vehicles: [], missing: [] })]);
    // the collector answers late (the studio service applies it whenever it comes)
    silent = false;
    const id = photoId(r.id);
    const late = parseCrmInbound({
      content: Buffer.from(JSON.stringify({ kind: "g9-studio/1", type: "photos.ready", requestId: id, siteId: "g9-promo", from: "aaa", at: "2026-10-17T03:00:30.000Z", vehicles: [KCAR("AB123456")], missing: [] })),
      fields: { routingKey: "photos.ready" },
      properties: {},
    });
    if (!late.ok) throw new Error(late.why);
    expect(await studio.handle(late)).toBe("applied");
    await pass({ studio });
    expect(photoInfo().requests).toEqual([expect.objectContaining({ request: r.id, answered_at: NOW.toISOString(), vehicles: [{ ...KCAR("AB123456"), lots: [] }] })]);
    // older than an hour: not listed (the studio service deletes it after 24 h); 50 at most, newest first
    const repo = new PhotoInfoRepository(db);
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
    await repo.create({ request_id: "a".repeat(32), screen_request: "req-old-0001", customer_id: C, dispatch_id: null, vis: ["AB123456"], requested_by: BY, at: at(-61) });
    for (let i = 0; i < 52; i++) await repo.create({ request_id: i.toString(16).padStart(32, "b"), screen_request: `req-many-${String(i).padStart(4, "0")}`, customer_id: C, dispatch_id: null, vis: ["AB123456"], requested_by: BY, at: at(-59 + i) });
    await pass({ studio });
    const listed = photoInfo().requests.map((q) => q.request);
    expect(listed).toHaveLength(50);
    expect(listed.slice(0, 3)).toEqual([r.id, "req-many-0051", "req-many-0050"]);
    expect(listed.at(-1)).toBe("req-many-0003");
    expect(listed).not.toContain("req-old-0001");
  });

  it("the pass's photo requests wait together (one photoWaitMs for all, after the other requests), and the stop signal ends the wait", async () => {
    await world();
    await lots();
    const logs: string[] = [];
    const studio = collector(() => null);
    // four dialogs opened in one pass, the collector silent (the installed one does not answer photos.info), a message
    // draft filed behind them: the pass waits about one photoWaitMs, not four
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const id = `req-0011-w${String(i).padStart(3, "0")}`;
      gcs.put(`requests/${id}.json`, { schema_version: 1, id, actor: APPROVER, at: NOW.toISOString(), gs_version: "crm-0.12.3", kind: "STUDIO_PHOTOS", customer_id: C, vis: ["AB123456"] });
      ids.push(id);
    }
    const draft = "req-0011-w999";
    gcs.put(`requests/${draft}.json`, { schema_version: 1, id: draft, actor: APPROVER, at: NOW.toISOString(), gs_version: "crm-0.12.3", kind: "MESSAGE_DRAFT", customer_id: C, text: "Your car is ready." });
    const t0 = Date.now();
    await pass({ studio, photoWaitMs: 400, log: (l) => logs.push(l) });
    const spent = Date.now() - t0;
    expect(spent).toBeGreaterThanOrEqual(350);
    expect(spent).toBeLessThan(1_400);
    for (const id of [...ids, draft]) expect(gcs.json(`requests/${id}.done.json`)).toMatchObject({ ok: true });
    expect(published.filter((x) => x.type === "photos.info")).toHaveLength(4);
    expect(photoInfo().requests).toHaveLength(4);
    expect(logs.filter((l) => l.includes("sent, no answer yet"))).toHaveLength(4);
    expect(logs.join("\n")).not.toMatch(/AB123456|CTG-/u);
    // SIGTERM (the loop's stop signal) during the wait: the pass goes on to its state files at once
    const stop = new AbortController();
    const id = "req-0011-w100";
    gcs.put(`requests/${id}.json`, { schema_version: 1, id, actor: APPROVER, at: NOW.toISOString(), gs_version: "crm-0.12.3", kind: "STUDIO_PHOTOS", customer_id: C, vis: ["AB123456"] });
    setTimeout(() => stop.abort(), 50);
    const t1 = Date.now();
    await pass({ studio, photoWaitMs: 5_000, signal: stop.signal });
    expect(Date.now() - t1).toBeLessThan(2_000);
    expect(gcs.json(`requests/${id}.done.json`)).toMatchObject({ ok: true });
    expect(photoInfo().requests.map((q) => q.request)).toContain(id);
    expect(errors).toEqual([]);
  });

  it("refusals: no MQ /studio, sending off, an unknown customer, another customer's dispatch, VIS the lot data does not know, a publish the MQ VM refuses (named when it predates 0.12.3); available says whether it can ask", async () => {
    await world();
    await lots();
    const req = { kind: "STUDIO_PHOTOS", customer_id: C, vis: ["AB123456"] };
    expect(await ask(req, { studio: null })).toMatchObject({ ok: false, error: STUDIO_NOT_CONFIGURED });
    // off: the refusal the screen's request would get, so the screen shows the VM's own reason
    expect(photoInfo()).toMatchObject({ available: false, off: STUDIO_NOT_CONFIGURED, requests: [] });
    const noMq = new WebDraftFlow(db, { publisher: null, publisherOff: STUDIO_OFF_TEXT, approver: null, now: () => NOW, log: () => {} });
    expect(await ask(req, { studio: noMq })).toMatchObject({ ok: false, error: STUDIO_OFF_TEXT });
    expect(photoInfo()).toMatchObject({ available: false, off: STUDIO_OFF_TEXT });
    expect(await ask(req, { studio: new WebDraftFlow(db, { publisher: null, approver: null, now: () => NOW, log: () => {} }) })).toMatchObject({ ok: false, error: STUDIO_NOT_CONFIGURED });
    expect(photoInfo()).toMatchObject({ available: false, off: STUDIO_NOT_CONFIGURED });
    const studio = collector(() => ({ vehicles: [], missing: [] }));
    expect(await ask({ ...req, customer_id: "C-none" }, { studio })).toMatchObject({ ok: false, error: "고객이 없습니다" });
    await crm().recordDispatch({ dispatch_id: "D-other", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: ["CTG-someone"] });
    expect(await ask({ ...req, dispatch_id: "D-other" }, { studio })).toMatchObject({ ok: false, error: "그 발송은 이 고객의 발송이 아닙니다" });
    expect(await ask({ ...req, dispatch_id: "D-none" }, { studio })).toMatchObject({ ok: false, error: "그 발송은 이 고객의 발송이 아닙니다" });
    expect(await ask({ ...req, vis: ["AB123456", "ZZ999999"] }, { studio })).toMatchObject({ ok: false, error: "CRM 출품 자료에 없는 VIS 1개 — 검색 · 제시에 나온 차량의 VIS 만 요청할 수 있습니다" });
    expect(published).toEqual([]);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_photo_info")).rows[0]).toEqual({ n: 0 });
    expect(photoInfo()).toMatchObject({ available: true, off: null });
    // an MQ VM set up before 0.12.3 refuses photos.info: the screen gets why, the file lists the request unsent
    const old = collector(() => null, { fail: new MqError("ACCESS_REFUSED", `${MQ_VM_OLD} (photos.info 쓰기 권한 없음)`) });
    const r = await ask(req, { studio: old });
    expect(r).toMatchObject({ ok: false, error: `${MQ_VM_OLD} (photos.info 쓰기 권한 없음)` });
    expect(photoInfo().requests).toEqual([expect.objectContaining({ request: r.id, sent: false, error: `${MQ_VM_OLD} (photos.info 쓰기 권한 없음)`, answered_at: null })]);
    expect(errors).toEqual([]);
  });
});

describe("STUDIO_THUMBS · STUDIO_PICKS · STUDIO_REQUEST picks_request - thumbnails and picks (kit 0.12.4)", () => {
  // the lots of the cars as the collector keys them (synthetic): AB123456 a K Car lot and an 오토벨 one, KL123456 KOLON;
  // the 오토벨 and KOLON lots without a lane (the collector's auc.auction_lot lane DEFAULT '' - kit 0.12.4 review)
  const K1 = "kcar|R1004|172|B|2001";
  const G1 = "glovis|R1135|01||0101";
  const KO = "kolon|R1396|01||0001";
  const THUMBS: Record<string, Array<{ lot_key: string; seqs: number[] }>> = {
    AB123456: [{ lot_key: K1, seqs: [6, 5, 4, 3, 2, 1] }, { lot_key: G1, seqs: [2] }],
    KL123456: [{ lot_key: KO, seqs: [1, 2, 3] }],
    GL123456: [],
  };
  const on = { thumbs: { available: true } } as const;
  const errors: unknown[] = [];
  /** A synthetic JPEG whose filler is the photo number. */
  const jpeg = (seq: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, seq), Buffer.from([0xff, 0xd9])]);
  /** GET /x5/thumbs answers a test sets per lot key; any other lot is not listed (the answer's list is kept). */
  const LISTS: Record<string, ThumbList> = {};
  /** The collector's X5 thumbnails: every photo there except K1's 5 (its thumbnail expired). */
  const source: ThumbSource = {
    list: async (lot) => LISTS[lot] ?? { ok: false, kind: "not_supported" },
    photo: async (lot, seq) => (lot === K1 && seq === 5 ? { ok: false, kind: "expired" } : { ok: true, bytes: jpeg(seq) }),
  };
  const fetch = () => new ThumbFetcher(db, { store: client(), source, now: () => NOW, log: () => {}, ratePerSecond: 10_000 }).tick();
  const sha = (prefix: string, id: string) => createHash("sha256").update(`${prefix}:${id}`).digest("hex").slice(0, 32);
  /**
   * A /studio flow whose stand-in publisher answers as the collector v7.12.18 would: photos.info with photos.ready (with
   * thumbs, unless `old`), photos.extract with photos.extracted (`extracted` decides the answer; null = silent) - each
   * parsed by the contract and handed to the flow a moment after the broker's confirm, as the studio service does.
   */
  const collector = (o: { old?: boolean; pages?: boolean; ready?: (vis: string[]) => Record<string, unknown>; extracted?: ((v: Array<{ stockId: string; lot_key: string; seqs: number[] }>) => Record<string, unknown> | null) | null; fail?: Error } = {}) => {
    const answer = (type: "photos.ready" | "photos.extracted", id: string, payload: Record<string, unknown>) => {
      const msg = { kind: "g9-studio/1", type, requestId: id, siteId: "g9-promo", from: "aaa", at: "2026-10-17T03:00:01.000Z", ...payload };
      const parsed = parseCrmInbound({ content: Buffer.from(JSON.stringify(msg)), fields: { routingKey: type }, properties: { correlationId: id, appId: "aaa", contentType: "application/json", type } });
      if (!parsed.ok) throw new Error(`stand-in answer refused: ${parsed.why}`);
      setTimeout(() => void flow.handle(parsed).catch((e: unknown) => errors.push(e)), 20);
    };
    const flow: WebDraftFlow = new WebDraftFlow(db, {
      publisher: {
        publish: async (type: StudioType, id: string, body: Buffer) => {
          if (o.fail) throw o.fail;
          const b = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
          published.push({ type, id, body: b });
          if (type === "photos.info") {
            const vis = (b.ref as { stockIds: string[] }).stockIds;
            const vehicles = vis.filter((v) => v in THUMBS).map((v) => ({ stockId: v, site: v === "KL123456" ? "kolon" : "kcar", lots: THUMBS[v]!.length, ...(o.old ? {} : { thumbs: THUMBS[v] }) }));
            answer("photos.ready", id, o.ready ? o.ready(vis) : { vehicles, missing: vis.filter((v) => !(v in THUMBS)) });
          }
          if (type === "photos.extract") {
            const vs = b.vehicles as Array<{ stockId: string; lot_key: string; seqs: number[] }>;
            const payload = o.extracted === undefined ? { vehicles: vs.map((v) => ({ ...v, total: v.seqs.length, extracted: v.seqs.length, failed: 0 })), missing: [] } : o.extracted?.(vs) ?? null;
            if (payload) answer("photos.extracted", id, payload);
          }
        },
      },
      customerPages: o.pages === true,
      approver: null,
      now: () => NOW,
      log: () => {},
    });
    return flow;
  };
  const settle = () => new Promise((r) => setTimeout(r, 80));
  const photoInfo = () => gcs.json(STATE_FILES.photo_info) as CloudPhotoInfo;
  const photoPicks = () => gcs.json(STATE_FILES.photo_picks) as CloudPhotoPicks;
  const thumbState = (job: string) => gcs.json(`state/thumbs/${job}.json`) as CloudThumbState;
  async function card(): Promise<void> {
    await world();
    await lots();
    await crm().recordDispatch({ dispatch_id: "D-card", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: [C] });
  }
  /** The dialog's ① photo info and the thumbnails of its cars, fetched: the job id. */
  async function thumbnails(studio: WebDraftFlow, vis = ["AB123456", "KL123456"]): Promise<string> {
    expect(await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis }, { studio, ...on })).toMatchObject({ ok: true });
    const t = await ask({ kind: "STUDIO_THUMBS", customer_id: C, dispatch_id: "D-card", vis }, { studio, ...on });
    expect(t).toMatchObject({ ok: true });
    const job = sha("crm-photos-thumbs", t.id);
    expect((gcs.json(`requests/${t.id}.done.json`) as { result?: string }).result).toBe(`state/thumbs/${job}.json`);
    await fetch();
    return job;
  }

  it("end to end: photo info with the collector's lots, a thumbnail job answered with its state file, the fetched packs, the picks as photos.extract, photos.extracted in photo_picks.json, the page asked with the picks' draft id - no lot key or photo number in any state file", async () => {
    await card();
    const studio = collector({ pages: true });
    // ① photo info: each car's lots by house and count (thumbnails shown on this VM, the collector serves them)
    expect(await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456", "KL123456"] }, { studio, ...on })).toMatchObject({ ok: true });
    expect(photoInfo()).toMatchObject({ available: true, off: null, thumbs: { available: true, off: null } });
    expect(photoInfo().requests[0]).toMatchObject({
      thumbs_supported: true,
      vehicles: [
        { stockId: "AB123456", lots: [{ site: "kcar", photos: 6 }, { site: "glovis", photos: 1 }] },
        { stockId: "KL123456", lots: [{ site: "kolon", photos: 3 }] },
      ],
    });
    expect(Object.keys(photoInfo().requests[0]!.vehicles[0]!)).toEqual(["stockId", "site", "lots", "auction", "g9", "usable", "excluded"]);
    // the thumbnails: a job of the two cars, answered at once with its state file (queued), no MQ
    const before = published.length;
    const t = await ask({ kind: "STUDIO_THUMBS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456", "KL123456"] }, { studio, ...on });
    const job = sha("crm-photos-thumbs", t.id);
    expect(gcs.json(`requests/${t.id}.done.json`)).toMatchObject({ ok: true, result: `state/thumbs/${job}.json` });
    expect(published.length).toBe(before);
    expect(thumbState(job)).toMatchObject({ job, customer_id: C, dispatch_id: "D-card", state: "queued", progress: { photos: 0 } });
    // the fetcher beside the loop fills it: lots in the answer's order, numbers ascending; K1's 5 expired
    await fetch();
    const st = thumbState(job);
    expect(st).toMatchObject({ state: "done", progress: { photos: 10, done: 10, failed: 1, packs: 2, packs_ready: 2 } });
    expect(st.vehicles.map((v) => [v.vis, v.lots, v.photos.map((p) => `${p.idx}:${p.lot_no}:${p.state}`)])).toEqual([
      ["AB123456", [{ lot_no: 1, site: "kcar", photos: 6 }, { lot_no: 2, site: "glovis", photos: 1 }], ["1:1:ok", "2:1:ok", "3:1:ok", "4:1:ok", "5:1:expired", "6:1:ok", "7:2:ok"]],
      ["KL123456", [{ lot_no: 1, site: "kolon", photos: 3 }], ["1:1:ok", "2:1:ok", "3:1:ok"]],
    ]);
    expect((gcs.json(`thumbs/${job}/AB123456/1.json`) as { photos: Array<{ idx: number; data?: string }> }).photos[2]).toEqual({ idx: 3, lot_no: 1, data: jpeg(3).toString("base64") });
    // the same cars again within the hour (the dialog opened again): the job had a photo that did not come (K1's 5
    // expired), so it is not reused - asking again fetches again (kit 0.12.4 review); its photos can still be picked
    const again = await ask({ kind: "STUDIO_THUMBS", customer_id: C, dispatch_id: "D-card", vis: ["KL123456", "AB123456"] }, { studio, ...on });
    const job2 = sha("crm-photos-thumbs", again.id);
    expect(job2).not.toBe(job);
    expect(gcs.json(`requests/${again.id}.done.json`)).toMatchObject({ ok: true, result: `state/thumbs/${job2}.json` });
    expect((await db.query("SELECT count(*)::int AS n FROM crm_thumb_jobs")).rows[0]).toEqual({ n: 2 });
    // ② the picks (job and idx only): photos.extract with the lot and photo numbers from the job's rows, in page order
    const p = await ask({ kind: "STUDIO_PICKS", customer_id: C, dispatch_id: "D-card", picks: [{ vis: "AB123456", job, idx: [3, 1] }, { vis: "KL123456", job, idx: [2] }] }, { studio, ...on });
    expect(p).toMatchObject({ ok: true });
    const pickId = sha("crm-photos-extract", p.id);
    const draftId = sha("crm-photos-page", p.id);
    const sent = published.filter((x) => x.type === "photos.extract");
    expect(sent).toEqual([
      {
        type: "photos.extract",
        id: pickId,
        body: {
          kind: "g9-studio/1", type: "photos.extract", requestId: pickId, siteId: "g9-promo", from: "crm", at: NOW.toISOString(),
          vehicles: [{ stockId: "AB123456", lot_key: K1, seqs: [3, 1] }, { stockId: "KL123456", lot_key: KO, seqs: [2] }],
          draftRequestId: draftId,
        },
      },
    ]);
    await settle();
    await pass({ studio, ...on });
    expect(errors).toEqual([]);
    expect(photoPicks()).toEqual({
      v: 1,
      generated_at: NOW.toISOString(),
      available: true,
      off: null,
      picks: [
        {
          request: p.id, customer_id: C, dispatch_id: "D-card", requested_at: NOW.toISOString(), sent: true, error: null, answered_at: NOW.toISOString(), collector_error: null, used_at: null,
          vehicles: [{ vis: "AB123456", job, idx: [3, 1], all: false, picked: 2, total: 2, extracted: 2, failed: 0 }, { vis: "KL123456", job, idx: [2], all: false, picked: 1, total: 1, extracted: 1, failed: 0 }],
          missing: [],
        },
      ],
    });
    // ③ the page: draft.request with the picks' draft id (the collector keys the saved photos by it), the pick used
    const page = await ask({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-card", vis: ["AB123456", "KL123456"], picks_request: p.id }, { studio, ...on });
    expect(page).toMatchObject({ ok: true });
    expect(published.filter((x) => x.type === "draft.request")).toEqual([expect.objectContaining({ id: draftId, body: expect.objectContaining({ requestId: draftId, ref: { stockIds: ["AB123456", "KL123456"] }, audience: "customer" }) })]);
    expect(await new PhotoPickRepository(db).get(pickId)).toMatchObject({ used_by_request: page.id, used_at: NOW.toISOString() });
    expect(photoPicks().picks[0]).toMatchObject({ used_at: NOW.toISOString() });
    // another page request with the same picks: refused (one page per pick); without picks: as 0.12.3
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-card", vis: ["AB123456", "KL123456"], picks_request: p.id }, { studio, ...on })).toMatchObject({ ok: false, error: PICKS_USED });
    // no lot key, photo number list, address or object name in any state file
    for (const [name, o] of gcs.objects) {
      if (!name.startsWith("state/")) continue;
      const text = o.body.toString("utf8");
      for (const s of [K1, G1, KO, "lot_key", "seqs", "thumbs/", "https://"]) expect(text, `${name} ${s}`).not.toContain(s);
    }
  });

  it("STUDIO_THUMBS refusals in order: thumbnails off on this VM, the customer, another customer's dispatch, VIS the lot data does not know, no photo info of the last hour, a collector without thumbnails; 10 cars at most; 10 jobs a dialog and 60 a day (a reused job is no new one)", async () => {
    await card();
    const studio = collector();
    const req = { kind: "STUDIO_THUMBS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"] };
    expect(await ask(req, { studio })).toMatchObject({ ok: false, error: THUMBS_OFF });
    expect(photoInfo().thumbs).toEqual({ available: false, off: THUMBS_OFF });
    expect(await ask(req, { studio, thumbs: { available: false, off: "썸네일 꺼짐 (시험)" } })).toMatchObject({ ok: false, error: "썸네일 꺼짐 (시험)" });
    expect(await ask({ ...req, customer_id: "C-none" }, { studio, ...on })).toMatchObject({ ok: false, error: "고객이 없습니다" });
    await crm().recordDispatch({ dispatch_id: "D-other", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: ["CTG-someone"] });
    expect(await ask({ ...req, dispatch_id: "D-other" }, { studio, ...on })).toMatchObject({ ok: false, error: "그 발송은 이 고객의 발송이 아닙니다" });
    expect(await ask({ ...req, vis: ["AB123456", "ZZ999999"] }, { studio, ...on })).toMatchObject({ ok: false, error: "CRM 출품 자료에 없는 VIS 1개 — 검색 · 제시에 나온 차량의 VIS 만 요청할 수 있습니다" });
    expect(await ask(req, { studio, ...on })).toMatchObject({ ok: false, error: THUMBS_NEED_INFO });
    // photo info of another dispatch (the dialog of another card) does not count
    await ask({ kind: "STUDIO_PHOTOS", customer_id: C, vis: ["AB123456"] }, { studio, ...on });
    expect(await ask(req, { studio, ...on })).toMatchObject({ ok: false, error: THUMBS_NEED_INFO });
    // a collector before v7.12.18 (photos.ready without thumbs)
    const old = collector({ old: true });
    const asked = await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"] }, { studio: old, ...on });
    expect(photoInfo().requests.find((q) => q.request === asked.id)).toMatchObject({ thumbs_supported: false, vehicles: [{ stockId: "AB123456", lots: [] }] });
    expect(await ask(req, { studio: old, ...on })).toMatchObject({ ok: false, error: THUMBS_COLLECTOR_OLD });
    expect((await db.query("SELECT count(*)::int AS n FROM crm_thumb_jobs")).rows[0]).toEqual({ n: 0 });
    // the shape: 1-10 cars
    const eleven = Array.from({ length: 11 }, (_, i) => `PA${String(i).padStart(6, "0")}`);
    expect(checkRequest({ schema_version: 1, id: "req-0124-0001", actor: APPROVER, kind: "STUDIO_THUMBS", customer_id: C, vis: eleven }, "req-0124-0001", [APPROVER])).toEqual({ ok: false, error: THUMBS_TOO_MANY });
    expect(checkRequest({ schema_version: 1, id: "req-0124-0001", actor: APPROVER, kind: "STUDIO_THUMBS", customer_id: C, vis: eleven.slice(0, 10).map((v) => v.toLowerCase()) }, "req-0124-0001", [APPROVER])).toMatchObject({ ok: true, request: { vis: eleven.slice(0, 10) } });
    // the day's limits: 10 jobs of this customer / dispatch (a job of the same cars is reused, not counted); the photo
    // info of the new collector only (the clock stands still here: one answer per card)
    await db.query("DELETE FROM crm_photo_info");
    await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456", "KL123456", "GL123456"] }, { studio, ...on });
    const jobs = new ThumbJobRepository(db);
    for (let i = 0; i < 9; i++) await jobs.create({ job_id: String(i).repeat(32), screen_request: `req-x-${i}`, customer_id: C, dispatch_id: "D-card", vis: [`PA00000${i}`], requested_by: BY, at: NOW.toISOString() });
    const tenth = await ask({ ...req, vis: ["KL123456"] }, { studio, ...on });
    expect(tenth).toMatchObject({ ok: true });
    expect(await ask(req, { studio, ...on })).toMatchObject({ ok: false, error: THUMBS_TOO_OFTEN });
    const reused = await ask({ ...req, vis: ["KL123456"] }, { studio, ...on });
    expect(reused).toMatchObject({ ok: true });
    const file = `state/thumbs/${sha("crm-photos-thumbs", tenth.id)}.json`;
    expect([gcs.json(`requests/${tenth.id}.done.json`), gcs.json(`requests/${reused.id}.done.json`)]).toEqual([expect.objectContaining({ result: file }), expect.objectContaining({ result: file })]);
    // ... and 60 in all
    await db.query("DELETE FROM crm_thumb_jobs");
    await crm().upsertCustomer({ customer_id: "CTG-other", name: "Other", channel: "telegram", created_at: "2026-10-05T00:00:00Z" });
    for (let i = 0; i < 60; i++) await jobs.create({ job_id: i.toString(16).padStart(32, "c"), screen_request: `req-y-${i}`, customer_id: "CTG-other", dispatch_id: null, vis: ["PA000001"], requested_by: BY, at: NOW.toISOString() });
    expect(await ask(req, { studio, ...on })).toMatchObject({ ok: false, error: THUMBS_TOO_OFTEN });
    // a day later the limits are clear (and the photo info must be new)
    await db.query("UPDATE crm_thumb_jobs SET created_at = created_at - interval '25 hours'");
    expect(await ask(req, { studio, ...on })).toMatchObject({ ok: true });
  });

  it("STUDIO_PICKS refusals: no MQ, sending off, the customer, another customer's dispatch, a job missing · of another dispatch · over 24 hours old, a car not in the job, a photo not seen (expired, not fetched), two lots of a car, the publish refused; the request's shape checked first", async () => {
    await card();
    const studio = collector();
    const job = await thumbnails(studio, ["AB123456", "KL123456"]);
    const req = (picks: unknown, o: Record<string, unknown> = {}) => ({ kind: "STUDIO_PICKS", customer_id: C, dispatch_id: "D-card", picks, ...o });
    const ok = [{ vis: "AB123456", job, idx: [1] }];
    expect(await ask(req(ok), { studio: null, ...on })).toMatchObject({ ok: false, error: STUDIO_NOT_CONFIGURED });
    const noMq = new WebDraftFlow(db, { publisher: null, publisherOff: STUDIO_OFF_TEXT, approver: null, now: () => NOW, log: () => {} });
    expect(await ask(req(ok), { studio: noMq, ...on })).toMatchObject({ ok: false, error: STUDIO_OFF_TEXT });
    expect(photoPicks()).toMatchObject({ available: false, off: STUDIO_OFF_TEXT, picks: [] });
    expect(await ask(req(ok, { customer_id: "C-none" }), { studio, ...on })).toMatchObject({ ok: false, error: "고객이 없습니다" });
    await crm().recordDispatch({ dispatch_id: "D-other", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: ["CTG-someone"] });
    expect(await ask(req(ok, { dispatch_id: "D-other" }), { studio, ...on })).toMatchObject({ ok: false, error: "그 발송은 이 고객의 발송이 아닙니다" });
    expect(await ask(req([{ vis: "AB123456", job: "e".repeat(32), idx: [1] }]), { studio, ...on })).toMatchObject({ ok: false, error: PICK_JOB_MISSING });
    // the same customer's job of another card (dispatch)
    await crm().recordDispatch({ dispatch_id: "D-card2", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: [C] });
    expect(await ask(req(ok, { dispatch_id: "D-card2" }), { studio, ...on })).toMatchObject({ ok: false, error: PICK_JOB_OTHER });
    expect(await ask(req(ok, { dispatch_id: null }), { studio, ...on })).toMatchObject({ ok: false, error: PICK_JOB_OTHER });
    expect(await ask(req([{ vis: "GL123456", job, idx: [1] }]), { studio, ...on })).toMatchObject({ ok: false, error: PICK_VIS_NOT_IN_JOB });
    expect(await ask(req([{ vis: "AB123456", job, idx: [1, 5] }]), { studio, ...on })).toMatchObject({ ok: false, error: pickNotSeen("AB123456") });
    expect(await ask(req([{ vis: "KL123456", job, idx: [4] }]), { studio, ...on })).toMatchObject({ ok: false, error: pickNotSeen("KL123456") });
    // kit 0.12.5: an older round's photos go (the next test) - with the newest round's, two lots of one car are refused
    expect(await ask(req([{ vis: "AB123456", job, idx: [1, 7] }]), { studio, ...on })).toMatchObject({ ok: false, error: pickTwoLots("AB123456") });
    expect(await ask(req([{ vis: "AB123456", job, idx: [7, 2] }]), { studio, ...on })).toMatchObject({ ok: false, error: pickTwoLots("AB123456") });
    expect(pickTwoLots("AB123456")).toBe("한 차량은 한 출품(회차)의 사진만 고를 수 있습니다 — AB123456");
    expect(published.filter((x) => x.type === "photos.extract")).toEqual([]);
    // a job over 24 hours old
    await db.query("UPDATE crm_thumb_jobs SET created_at = created_at - interval '25 hours'");
    expect(await ask(req(ok), { studio, ...on })).toMatchObject({ ok: false, error: PICK_JOB_EXPIRED });
    await db.query("UPDATE crm_thumb_jobs SET created_at = created_at + interval '25 hours'");
    // the MQ VM refuses the publish: refused with its reason, the pick listed unsent
    const refusing = collector({ fail: new MqError("ACCESS_REFUSED", `${MQ_VM_OLD} (photos.extract 쓰기 권한 없음)`) });
    const r = await ask(req(ok), { studio: refusing, ...on });
    expect(r).toMatchObject({ ok: false, error: `${MQ_VM_OLD} (photos.extract 쓰기 권한 없음)` });
    expect(photoPicks().picks).toEqual([expect.objectContaining({ request: r.id, sent: false, error: `${MQ_VM_OLD} (photos.extract 쓰기 권한 없음)`, answered_at: null, vehicles: [{ vis: "AB123456", job, idx: [1], all: false, picked: 1, total: null, extracted: null, failed: null }] })]);
    // the shape: job and idx only - 1-50 cars, 1-24 photos (idx 1-48, no repeat) each, 300 in all, one entry per car
    const check = (picks: unknown) => checkRequest({ schema_version: 1, id: "req-0124-0002", actor: APPROVER, kind: "STUDIO_PICKS", customer_id: C, picks }, "req-0124-0002", [APPROVER]);
    expect(check([{ vis: " ab123456 ", job, idx: [2, 1], lot_key: K1, seqs: [9] }])).toEqual({ ok: true, request: { schema_version: 1, id: "req-0124-0002", kind: "STUDIO_PICKS", actor: APPROVER, customer_id: C, picks: [{ vis: "AB123456", job, idx: [2, 1] }] } });
    const car = (i: number, n: number) => ({ vis: `PA${String(i).padStart(6, "0")}`, job, idx: Array.from({ length: n }, (_, j) => j + 1) });
    expect(check(Array.from({ length: 13 }, (_, i) => car(i, i === 12 ? 12 : 24)))).toMatchObject({ ok: true });
    for (const [picks, error] of [
      [[], "고른 사진이 없습니다 — 썸네일에서 사진을 고르세요"],
      ["AB123456", "고른 사진이 없습니다 — 썸네일에서 사진을 고르세요"],
      [Array.from({ length: 51 }, (_, i) => car(i, 1)), "사진은 50대까지 고를 수 있습니다"],
      [[{ vis: "AB12345O", job, idx: [1] }], "VIS 는 VIN 10 ~ 17번째 8자리입니다 (영문 대문자 · 숫자, I · O · Q 없음)"],
      [[{ vis: "AB123456", job: "J1", idx: [1] }], "썸네일 작업 번호가 잘못되었습니다"],
      [[{ vis: "AB123456", job, idx: [] }], "한 차량에 사진을 1 ~ 24장 고르세요"],
      [[car(1, 25)], "한 차량에 사진을 1 ~ 24장 고르세요"],
      [[{ vis: "AB123456", job, idx: [0] }], "고른 사진 번호가 잘못되었습니다"],
      [[{ vis: "AB123456", job, idx: [49] }], "고른 사진 번호가 잘못되었습니다"],
      [[{ vis: "AB123456", job, idx: [2, 2] }], "고른 사진 번호가 잘못되었습니다"],
      [[{ vis: "AB123456", job, idx: [1.5] }], "고른 사진 번호가 잘못되었습니다"],
      [[{ vis: "AB123456", job, idx: [1] }, { vis: "ab123456", job, idx: [2] }], "같은 VIS 가 두 번 있습니다"],
      [Array.from({ length: 13 }, (_, i) => car(i, i === 12 ? 13 : 24)), "고른 사진은 모두 300장까지입니다"],
    ] as const) {
      expect(check(picks), JSON.stringify(picks).slice(0, 80)).toEqual({ ok: false, error });
    }
    expect(errors).toEqual([]);
  });

  it("kit 0.12.5 (collector v7.12.20): a car's picks may come from an older round - all of one lot, sent with that lot's key and photo numbers; [원본 받기] (all) stays the newest lot", async () => {
    await card();
    // the collector saves what was asked: the photos picked, or all 3 of KL123456's lot
    const studio = collector({ pages: true, extracted: (vs) => ({ vehicles: vs.map((v) => (v.seqs ? { ...v, total: 1, extracted: v.seqs.length, failed: 0 } : { ...v, total: 3, extracted: 3, failed: 0, seqs: [1, 2, 3] })), missing: [] }) });
    const job = await thumbnails(studio, ["AB123456", "KL123456"]);
    // AB123456's 출품 2 (the 오토벨 lot G1, photo 2 = idx 7) alone, KL123456 all of its newest lot
    const p = await ask({ kind: "STUDIO_PICKS", customer_id: C, dispatch_id: "D-card", picks: [{ vis: "AB123456", job, idx: [7] }, { vis: "KL123456", job, all: true }] }, { studio, ...on });
    expect(p).toMatchObject({ ok: true });
    const pickId = sha("crm-photos-extract", p.id);
    expect(published.filter((x) => x.type === "photos.extract")).toEqual([
      expect.objectContaining({ id: pickId, body: expect.objectContaining({ vehicles: [{ stockId: "AB123456", lot_key: G1, seqs: [2] }, { stockId: "KL123456", lot_key: KO }] }) }),
    ]);
    expect((await new PhotoPickRepository(db).get(pickId))!.vehicles).toEqual([
      { stockId: "AB123456", lot_key: G1, seqs: [2], job, idx: [7] },
      { stockId: "KL123456", lot_key: KO, seqs: [], job, idx: [], all: true },
    ]);
    // the saved photos make the page like the newest round's
    await settle();
    await pass({ studio, ...on });
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-card", vis: ["AB123456", "KL123456"], picks_request: p.id }, { studio, ...on })).toMatchObject({ ok: true });
    expect(photoPicks().picks[0]).toMatchObject({ request: p.id, vehicles: [{ vis: "AB123456", idx: [7], all: false, picked: 1, extracted: 1 }, { vis: "KL123456", all: true }] });
    expect(errors).toEqual([]);
  });

  it("STUDIO_REQUEST picks_request refusals in order: no such pick, another dispatch's, cars not in the request, not answered yet (or never sent), nothing saved (or bad-ref · internal), answered over 7 days ago, used by another page request; a retry of the same request goes; a timeout with photos saved goes", async () => {
    await card();
    // the collector saves nothing, then everything (with a timeout), then answers bad-ref
    let mode: "none" | "silent" | "all" | "bad-ref" = "none";
    const studio = collector({
      pages: true,
      extracted: (vs) =>
        mode === "silent" ? null : { vehicles: vs.map((v) => ({ ...v, total: v.seqs.length, extracted: mode === "none" ? 0 : v.seqs.length, failed: mode === "none" ? v.seqs.length : 0 })), missing: [], ...(mode === "all" ? { error: "timeout" } : mode === "bad-ref" ? { error: "bad-ref" } : {}) },
    });
    const job = await thumbnails(studio, ["AB123456", "KL123456"]);
    const pick = async (m: typeof mode, picks = [{ vis: "AB123456", job, idx: [2, 1] }]) => {
      mode = m;
      const r = await ask({ kind: "STUDIO_PICKS", customer_id: C, dispatch_id: "D-card", picks }, { studio, ...on });
      expect(r).toMatchObject({ ok: true });
      await settle();
      return r.id;
    };
    const page = (picks_request: string, o: Record<string, unknown> = {}) => ask({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"], picks_request, ...o }, { studio, ...on });
    expect(checkRequest({ schema_version: 1, id: "req-0124-0003", actor: APPROVER, kind: "STUDIO_REQUEST", customer_id: C, vis: ["AB123456"], picks_request: "bad id!" }, "req-0124-0003", [APPROVER])).toEqual({ ok: false, error: "사진 묶음 번호가 잘못되었습니다" });
    expect(await page("req-none-0001")).toMatchObject({ ok: false, error: PICKS_NONE });
    const saved0 = await pick("none");
    await crm().recordDispatch({ dispatch_id: "D-card2", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "offer", body: "x", recipient_ids: [C] });
    expect(await page(saved0, { dispatch_id: "D-card2" })).toMatchObject({ ok: false, error: PICKS_OTHER });
    expect(await page(saved0, { vis: ["KL123456"] })).toMatchObject({ ok: false, error: PICKS_VIS_MISMATCH });
    expect(await page(saved0)).toMatchObject({ ok: false, error: PICKS_FAILED });
    const silent = await pick("silent", [{ vis: "AB123456", job, idx: [3] }]);
    expect(await page(silent)).toMatchObject({ ok: false, error: PICKS_PENDING });
    const badRef = await pick("bad-ref", [{ vis: "AB123456", job, idx: [4] }]);
    expect(await page(badRef)).toMatchObject({ ok: false, error: PICKS_FAILED });
    // a pick whose photos.extract never went (the MQ VM refused it) is a failed one, not one in progress
    const refusing = collector({ fail: new MqError("ACCESS_REFUSED", "MQ 거절 (시험)") });
    const unsent = await ask({ kind: "STUDIO_PICKS", customer_id: C, dispatch_id: "D-card", picks: [{ vis: "AB123456", job, idx: [6] }] }, { studio: refusing, ...on });
    expect(unsent).toMatchObject({ ok: false });
    expect(await page(unsent.id)).toMatchObject({ ok: false, error: PICKS_FAILED });
    // saved (with a timeout - what was saved counts): the page goes with the pick's draft id, and the pick is used
    const good = await pick("all", [{ vis: "AB123456", job, idx: [2, 1] }, { vis: "KL123456", job, idx: [1] }]);
    expect(await page(good)).toMatchObject({ ok: false, error: PICKS_VIS_MISMATCH });
    const first = await page(good, { vis: ["KL123456", "AB123456", "GL123456"] });
    expect(first).toMatchObject({ ok: true });
    expect(published.filter((x) => x.type === "draft.request").map((x) => x.id)).toEqual([sha("crm-photos-page", good)]);
    expect(await page(good, { vis: ["KL123456", "AB123456"] })).toMatchObject({ ok: false, error: PICKS_USED });
    // the same screen request again (its claim lost before the answer): taken as a retry, no second page
    const pickRow = (await new PhotoPickRepository(db).getByScreen(good))!;
    expect(await new PhotoPickRepository(db).markUsed(pickRow.pick_id, first.id, NOW.toISOString())).toBe(true);
    expect(published.filter((x) => x.type === "draft.request")).toHaveLength(1);
    // answered over 7 days ago
    const late = await pick("all", [{ vis: "AB123456", job, idx: [6] }]);
    await db.query("UPDATE crm_photo_picks SET answered_at = answered_at - interval '8 days' WHERE screen_request = $1", [late]);
    expect(await page(late)).toMatchObject({ ok: false, error: PICKS_OLD });
    // without picks_request: exactly 0.12.3 (the request id from the screen's; the customer's newer page replaces theirs)
    const plain = await ask({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-card", vis: ["GL123456"] }, { studio, ...on });
    expect(plain).toMatchObject({ ok: true });
    expect(published.filter((x) => x.type === "draft.request").map((x) => x.id)).toEqual([sha("crm-photos-page", good), sha("crm-cloud-request", plain.id)]);
    expect(errors).toEqual([]);
  });

  it("kit 0.12.4 review: `all` for a car - every photo of its newest lot (photos.extract without seqs, the lot key from the job's rows or else the photo info); photo_picks.json all · picked; a pick of cars all `all` has its draft id and makes a page", async () => {
    await card();
    // GL123456: an 오토벨 lot without a lane, nothing kept or listed (no photo row of it) - its key from the photo info
    const GL = "glovis|1136|1100||0101";
    THUMBS.GL123456 = [{ lot_key: GL, seqs: [] }];
    // X5 lists none of it and counts none (a lot X5 cannot list gets a row marked failed - kit 0.12.4 second review)
    LISTS[GL] = { ok: true, seqs: [], photos: 0, where: null };
    try {
      const studio = collector({
        pages: true,
        // the collector's answer: total = the lot's whole photo list (6 for a whole lot, 3 for KL123456's)
        extracted: (vs) => ({ vehicles: vs.map((v) => (v.seqs ? { ...v, total: 3, extracted: v.seqs.length, failed: 0 } : { ...v, total: 6, extracted: 6, failed: 0, seqs: [1, 2, 3, 4, 5, 6] })), missing: [] }),
      });
      const job = await thumbnails(studio, ["AB123456", "KL123456", "GL123456"]);
      expect(thumbState(job).vehicles.find((v) => v.vis === "GL123456")).toMatchObject({ lots: [{ lot_no: 1, site: "glovis", photos: 0 }], shown: 0 });
      const p = await ask({ kind: "STUDIO_PICKS", customer_id: C, dispatch_id: "D-card", picks: [{ vis: "AB123456", job, all: true }, { vis: "KL123456", job, idx: [2] }, { vis: "GL123456", job, all: true, idx: [] }] }, { studio, ...on });
      expect(p).toMatchObject({ ok: true });
      const pickId = sha("crm-photos-extract", p.id);
      expect(published.filter((x) => x.type === "photos.extract")).toEqual([
        expect.objectContaining({ id: pickId, body: expect.objectContaining({ vehicles: [{ stockId: "AB123456", lot_key: K1 }, { stockId: "KL123456", lot_key: KO, seqs: [2] }, { stockId: "GL123456", lot_key: GL }], draftRequestId: sha("crm-photos-page", p.id) }) }),
      ]);
      await settle();
      await pass({ studio, ...on });
      expect(errors).toEqual([]);
      expect(photoPicks().picks[0]!.vehicles).toEqual([
        { vis: "AB123456", job, idx: [], all: true, picked: null, total: 6, extracted: 6, failed: 0 },
        { vis: "KL123456", job, idx: [2], all: false, picked: 1, total: 3, extracted: 1, failed: 0 },
        { vis: "GL123456", job, idx: [], all: true, picked: null, total: 6, extracted: 6, failed: 0 },
      ]);
      // the stored pick: seqs and idx [] for a whole lot, nothing more
      expect((await new PhotoPickRepository(db).get(pickId))!.vehicles[0]).toEqual({ stockId: "AB123456", lot_key: K1, seqs: [], job, idx: [], all: true });
      // a pick of whole lots only: its own draft id, and the page made with it
      const only = await ask({ kind: "STUDIO_PICKS", customer_id: C, dispatch_id: "D-card", picks: [{ vis: "KL123456", job, all: true }] }, { studio, ...on });
      expect(only).toMatchObject({ ok: true });
      expect(published.filter((x) => x.type === "photos.extract").at(-1)!.body).toMatchObject({ vehicles: [{ stockId: "KL123456", lot_key: KO }], draftRequestId: sha("crm-photos-page", only.id) });
      await settle();
      const page = await ask({ kind: "STUDIO_REQUEST", customer_id: C, dispatch_id: "D-card", vis: ["KL123456"], picks_request: only.id }, { studio, ...on });
      expect(page).toMatchObject({ ok: true });
      expect(published.filter((x) => x.type === "draft.request").map((x) => x.id)).toEqual([sha("crm-photos-page", only.id)]);
      // no newest lot to name (the photo info gone, no photo row of the car): refused with why
      await db.query("DELETE FROM crm_photo_info");
      expect(await ask({ kind: "STUDIO_PICKS", customer_id: C, dispatch_id: "D-card", picks: [{ vis: "GL123456", job, all: true }] }, { studio, ...on })).toMatchObject({ ok: false, error: pickNoLot("GL123456") });
      // the request's shape: all is true or absent, with no idx
      const check = (picks: unknown) => checkRequest({ schema_version: 1, id: "req-0124-0004", actor: APPROVER, kind: "STUDIO_PICKS", customer_id: C, picks }, "req-0124-0004", [APPROVER]);
      expect(check([{ vis: "ab123456", job, all: true }])).toMatchObject({ ok: true, request: { picks: [{ vis: "AB123456", job, idx: [], all: true }] } });
      expect(check([{ vis: "AB123456", job, all: false, idx: [1] }])).toMatchObject({ ok: true, request: { picks: [{ vis: "AB123456", job, idx: [1] }] } });
      expect(check([{ vis: "AB123456", job, all: true, idx: [1] }])).toEqual({ ok: false, error: "사진 전부(all)를 고른 차량에는 고른 사진 번호를 함께 보내지 않습니다" });
      expect(check([{ vis: "AB123456", job, all: "yes" }])).toEqual({ ok: false, error: "사진 전부(all) 값이 잘못되었습니다" });
      expect(check([{ vis: "AB123456", job, all: true }, { vis: "AB123456", job, idx: [1] }])).toEqual({ ok: false, error: "같은 VIS 가 두 번 있습니다" });
      expect(check([{ vis: "AB123456", job }])).toEqual({ ok: false, error: "한 차량에 사진을 1 ~ 24장 고르세요" });
    } finally {
      THUMBS.GL123456 = [];
      delete LISTS[GL];
    }
  });

  it("kit 0.12.4 review: photo info that cannot tell whether the collector serves thumbnails (every VIS missing) is not 'install v7.12.18'; an error answer gives its token - in photo_info.json (thumbs_supported null, collector_error) and STUDIO_THUMBS", async () => {
    await card();
    // G9 stock with no auction record: vehicles [] and every VIS missing
    const missing = collector({ ready: (vis) => ({ vehicles: [], missing: vis }) });
    const m = await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"] }, { studio: missing, ...on });
    expect(photoInfo().requests.find((q) => q.request === m.id)).toMatchObject({ thumbs_supported: null, collector_error: null, vehicles: [], missing: ["AB123456"] });
    const t = await ask({ kind: "STUDIO_THUMBS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"] }, { studio: missing, ...on });
    expect(t).toMatchObject({ ok: true });
    expect(t.error).not.toBe(THUMBS_COLLECTOR_OLD);
    // the collector failed to build the answer: its token, and STUDIO_THUMBS says so (not the version text)
    await db.query("DELETE FROM crm_photo_info");
    const failing = collector({ ready: () => ({ vehicles: [], missing: [], error: "internal" }) });
    const f = await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis: ["KL123456"] }, { studio: failing, ...on });
    expect(photoInfo().requests.find((q) => q.request === f.id)).toMatchObject({ thumbs_supported: null, collector_error: "internal", vehicles: [], missing: [] });
    expect(await ask({ kind: "STUDIO_THUMBS", customer_id: C, dispatch_id: "D-card", vis: ["KL123456"] }, { studio: failing, ...on })).toMatchObject({ ok: false, error: thumbsInfoFailed("internal") });
    // a request not answered yet: not known either
    const silent = new WebDraftFlow(db, { publisher: { publish: async () => {} }, approver: null, now: () => NOW, log: () => {} });
    const s = await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis: ["GL123456"] }, { studio: silent, photoWaitMs: 50, ...on });
    expect(photoInfo().requests.find((q) => q.request === s.id)).toMatchObject({ answered_at: null, thumbs_supported: null, collector_error: null });
    expect(errors).toEqual([]);
  });

  it("kit 0.12.4 review: an answered STUDIO_THUMBS whose done file was lost is answered again with its state file - its own job, or the job it reused - not a bare ok", async () => {
    await card();
    const studio = collector();
    expect(await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"] }, { studio, ...on })).toMatchObject({ ok: true });
    const t = await ask({ kind: "STUDIO_THUMBS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"] }, { studio, ...on });
    const job = sha("crm-photos-thumbs", t.id);
    expect(gcs.json(`requests/${t.id}.done.json`)).toMatchObject({ ok: true, result: `state/thumbs/${job}.json` });
    // the same cars again: the queued job reused
    const reused = await ask({ kind: "STUDIO_THUMBS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"] }, { studio, ...on });
    expect(gcs.json(`requests/${reused.id}.done.json`)).toMatchObject({ ok: true, result: `state/thumbs/${job}.json` });
    // both done files lost after the claims were finished (the bucket failing, a stop in between)
    gcs.objects.delete(`requests/${t.id}.done.json`);
    gcs.objects.delete(`requests/${reused.id}.done.json`);
    await pass({ studio, ...on });
    expect(gcs.json(`requests/${t.id}.done.json`)).toMatchObject({ ok: true, result: `state/thumbs/${job}.json` });
    expect(gcs.json(`requests/${reused.id}.done.json`)).toMatchObject({ ok: true, result: `state/thumbs/${job}.json` });
    expect((await db.query("SELECT count(*)::int AS n FROM crm_thumb_jobs")).rows[0]).toEqual({ n: 1 });
    // its own job answers even when its photo info has gone since (nothing asked again)
    await db.query("DELETE FROM crm_photo_info");
    gcs.objects.delete(`requests/${t.id}.done.json`);
    await pass({ studio, ...on });
    expect(gcs.json(`requests/${t.id}.done.json`)).toMatchObject({ ok: true, result: `state/thumbs/${job}.json` });
    // another kind answered before keeps its bare answer
    const photos = await ask({ kind: "STUDIO_PHOTOS", customer_id: C, dispatch_id: "D-card", vis: ["AB123456"] }, { studio, ...on });
    gcs.objects.delete(`requests/${photos.id}.done.json`);
    await pass({ studio, ...on });
    expect(gcs.json(`requests/${photos.id}.done.json`)).toEqual({ schema_version: 1, id: photos.id, ok: true, at: NOW.toISOString() });
    expect(errors).toEqual([]);
  });
});

describe("MARK_SET · MARK_CLEAR · MARK_LIST and state/marks.json - AAA inquiry marking and per-customer tracking (kit 0.12.5)", () => {
  const INQ = "Q-20261017020000-a1b2c3";
  // lots() keys: AB123456 K Car, GL123456 오토벨, KL123456 KOLON, MX123456 KOLON then K Car (relisted)
  const KAB = "kcar|R1004|172|B|2001";
  const KGL = "glovis|R1135|01|A|0101";
  const KKL = "kolon|R1396|01|A|0001";
  const KMX_KOLON = "kolon|R1396|01|A|0002";
  const KMX_KCAR = "kcar|R1005|172|B|2002";
  const LATER = "2026-10-17T03:00:01.000Z";
  const marksFile = () => gcs.json(STATE_FILES.marks) as CloudMarks;
  const sha = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);
  const errors: unknown[] = [];
  /**
   * A /studio flow whose stand-in publisher answers as the collector v7.12.21 would, a moment after the broker's confirm
   * (each answer parsed by the contract and handed to the flow, as the studio service does): mark.set with mark.result
   * (every car marked, mark ids from 4121), mark.clear with mark.result {cleared}, mark.list with mark.state (`state`).
   */
  const aaa = (o: { fail?: Error; state?: () => unknown[]; pages?: boolean; at?: () => string } = {}) => {
    let next = 4121;
    const answer = (type: string, id: string, payload: Record<string, unknown>) => {
      const m = { kind: "g9-studio/1", type, requestId: id, siteId: "g9-promo", from: "aaa", at: o.at?.() ?? LATER, ...payload };
      const parsed = parseCrmInbound({ content: Buffer.from(JSON.stringify(m)), fields: { routingKey: type }, properties: { correlationId: id, appId: "aaa", contentType: "application/json", type } });
      if (!parsed.ok) throw new Error(`stand-in answer refused: ${parsed.why}`);
      setTimeout(() => void flow.handle(parsed).catch((e: unknown) => errors.push(e)), 20);
    };
    const flow: WebDraftFlow = new WebDraftFlow(db, {
      publisher: {
        publish: async (type: StudioType, id: string, body: Buffer) => {
          if (o.fail) throw o.fail;
          const b = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
          published.push({ type, id, body: b });
          if (type === "mark.set") {
            const vs = b.vehicles as Array<{ lot_key: string; vis?: string }>;
            answer("mark.result", id, { inquiryId: b.inquiryId, customerRef: b.customerRef, country: b.country ?? null, vehicles: vs.map((v) => ({ lot_key: v.lot_key, vis: v.vis ?? null, status: "marked", markId: next++ })) });
          }
          if (type === "mark.clear") answer("mark.result", id, { cleared: 3 });
          if (type === "mark.list") answer("mark.state", id, { inquiryId: b.inquiryId, vehicles: o.state?.() ?? [] });
        },
      },
      customerPages: o.pages !== false,
      approver: null,
      now: () => NOW,
      log: () => {},
    });
    return flow;
  };
  const settle = () => new Promise((r) => setTimeout(r, 80));
  /** The customer, the lots, the inquiry and its stored search (picks AB123456 and MX123456's K Car lot, GL123456 excluded). */
  async function inquiry(): Promise<void> {
    await world();
    await lots();
    // MX123456: its K Car lot is the newer, but the search named it - either way the K Car lot
    await db.query("UPDATE crm_lots SET updated_at = $2 WHERE lot_key = $1", [KMX_KOLON, "2026-10-17T02:00:00Z"]);
    await db.query("UPDATE crm_lots SET updated_at = $2 WHERE lot_key = $1", [KMX_KCAR, "2026-10-16T02:00:00Z"]);
    await db.query("INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data) VALUES ($1, $2, '2026-10-17T02:00:00Z', 'open', 'telegram', '{}')", [INQ, C]);
    await db.query(
      "INSERT INTO crm_searches (search_id, inquiry_id, customer_id, release_id, created_at, data) VALUES ('S-old', $1, $2, 'r1', '2026-10-17T01:00:00Z', $3), ('S-new', $1, $2, 'r1', '2026-10-17T02:30:00Z', $4)",
      [
        INQ,
        C,
        JSON.stringify({ lots: [{ lot_key: KMX_KOLON, vis: "MX123456" }], excluded: [] }),
        JSON.stringify({ lots: [{ lot_key: KAB, vis: "AB123456" }, { lot_key: KMX_KCAR, vis: null }], excluded: [{ lot_key: KGL, reason: "CONSTRAINTS" }, { lot_key: 7 }] }),
      ],
    );
  }
  const MARK = (o: Record<string, unknown> = {}) => ({ kind: "MARK_SET", customer_id: C, inquiry_id: INQ, vis: ["AB123456", "MX123456", "GL123456", "KL123456", "ZZ999999"], ...o });

  it("end to end: MARK_SET finds each VIS's lot (the inquiry's newest search first, else the newest stored lot), marks the found ones and says what it left out; marks.json shows the cars, their events (a hammer price for the owner) and requests; MARK_LIST and MARK_CLEAR follow the collector's answers - never a lot key in a state file", async () => {
    await inquiry();
    let state: unknown[] = [];
    let answerAt = LATER;
    const studio = aaa({ state: () => state, at: () => answerAt });
    const r = await ask(MARK(), { studio });
    expect(r).toMatchObject({ ok: true });
    expect(gcs.json(`requests/${r.id}.done.json`)).toMatchObject({ ok: true, result: "AAA 추적 요청 4대 · 뺀 차량 1대 — 검색 결과에서 찾지 못한 차량 1대 (VIS ZZ999999)" });
    const setId = sha(`crm-mark-set:${r.id}`);
    expect(published).toEqual([
      {
        type: "mark.set",
        id: setId,
        body: {
          kind: "g9-studio/1", type: "mark.set", requestId: setId, siteId: "g9-promo", from: "crm", at: NOW.toISOString(), inquiryId: INQ, customerRef: C, by: BY,
          vehicles: [{ lot_key: KAB, vis: "AB123456" }, { lot_key: KMX_KCAR, vis: "MX123456" }, { lot_key: KGL, vis: "GL123456" }, { lot_key: KKL, vis: "KL123456" }],
        },
      },
    ]);
    await settle();
    // the collector tracks a car the CRM holds no row of under another mark: a car of its own; events of the CRM's cars
    const event = (o: Record<string, unknown>) => ({ kind: "RELIST", at: "2026-10-20T01:00:00Z", lot_key: KAB, vis: "AB123456", markId: 4121, lot: null, ...o });
    const lotOf = { date: "2026-10-24", site: "kcar", venue: "안성", lane: "", no: "2001", maker: "기아", name: "쏘렌토 MQ4", year: 2021, km: 52000, start_manwon: 3080 };
    const track = parseCrmInbound({
      content: Buffer.from(JSON.stringify({ kind: "g9-studio/1", type: "track.event", requestId: "e".repeat(32), siteId: "g9-promo", from: "aaa", at: "2026-10-24T05:00:00Z", inquiryId: INQ, customerRef: C, events: [
        event({ lot: lotOf, history: "10/20 K Car 안성 유찰 3,150" }),
        event({ kind: "RESULT", at: "2026-10-24T05:00:00Z", lot: lotOf, result: { status: "낙찰", hammer_manwon: 3010 } }),
        event({ kind: "CROSS_LIST", at: "2026-10-21T00:00:00Z", markId: 4999, vis: "PA000001", lot_key: "glovis|1137|1100||0303", other: "10/22 글로비스 분당 A-3001" }),
      ] })),
      fields: { routingKey: "track.event" },
      properties: { appId: "aaa", contentType: "application/json", type: "track.event" },
    });
    expect(track.ok).toBe(true);
    if (track.ok) await studio.handle(track);
    await pass({ studio });
    expect(errors).toEqual([]);
    const req = (o: Record<string, unknown>) => ({ kind: "set", source: "screen", dispatch_id: null, screen_request: r.id, at: NOW.toISOString(), sent: true, answered_at: NOW.toISOString(), error: null, ...o });
    const car = (vis: string, house: string, o: Record<string, unknown> = {}) => ({ vis, house, status: "marked", active: true, source: "screen", since: LATER, until: null, ended: null, events: [], ...o });
    const evOut = (o: Record<string, unknown>) => ({ kind: "RELIST", at: "2026-10-20T01:00:00.000Z", lot: null, history: null, price: null, result: null, other: null, expired: null, ...o });
    const lotOut = { date: "2026-10-24", site: "kcar", venue: "안성", lane: "", no: "2001", maker: "기아", name: "쏘렌토 MQ4", year: 2021, km: 52000, start_manwon: 3080 };
    expect(marksFile()).toEqual({
      v: 1,
      generated_at: NOW.toISOString(),
      available: true,
      off: null,
      inquiries: [
        {
          inquiry_id: INQ,
          inquiry_no: "INQ_261017-001", // kit 0.12.8: the inquiry's 탐색번호
          customer_id: C,
          active: 5,
          requests: [req({})],
          cars: [
            car("PA000001", "오토벨", { since: "2026-10-21T00:00:00.000Z", events: [evOut({ kind: "CROSS_LIST", at: "2026-10-21T00:00:00.000Z", other: "10/22 글로비스 분당 A-3001" })] }),
            car("GL123456", "오토벨"),
            car("AB123456", "K Car", {
              events: [evOut({ kind: "RESULT", at: "2026-10-24T05:00:00.000Z", lot: lotOut, result: { status: "낙찰", hammer_manwon: 3010, reason: null } }), evOut({ lot: lotOut, history: "10/20 K Car 안성 유찰 3,150" })],
            }),
            car("MX123456", "K Car"),
            car("KL123456", "KOLON"),
          ],
        },
      ],
    });
    expect(Object.keys(marksFile().inquiries[0]!.cars[2]!)).toEqual(["vis", "house", "status", "active", "source", "since", "until", "ended", "events"]);
    expect(Object.keys(marksFile().inquiries[0]!.cars[2]!.events[0]!)).toEqual(["kind", "at", "lot", "history", "price", "result", "other", "expired"]);

    // MARK_LIST: the collector's marks now - AB123456 stopped without a reason the CRM knows (expired)
    state = [{ lot_key: KAB, vis: "AB123456", markId: 4121, active: false, since: LATER, until: "2026-11-07T00:00:00Z", inquiryId: INQ, customerRef: C }];
    const l = await ask({ kind: "MARK_LIST", customer_id: C, inquiry_id: INQ }, { studio });
    expect(l).toMatchObject({ ok: true });
    expect(published.at(-1)).toEqual({ type: "mark.list", id: sha(`crm-mark-list:${l.id}`), body: expect.objectContaining({ type: "mark.list", inquiryId: INQ }) });
    await settle();
    await pass({ studio });
    // (both requests made at the same instant here: their order is the request ids')
    expect(marksFile().inquiries[0]).toMatchObject({ active: 4 });
    expect(marksFile().inquiries[0]!.requests).toEqual(expect.arrayContaining([req({ kind: "list", screen_request: l.id }), req({})]));
    expect(marksFile().inquiries[0]!.requests).toHaveLength(2);
    expect(marksFile().inquiries[0]!.cars.find((x) => x.vis === "AB123456")).toMatchObject({ active: false, until: "2026-11-07T00:00:00.000Z", ended: "expired" });

    // MARK_CLEAR: every car the collector tracks for the inquiry ends
    const c = await ask({ kind: "MARK_CLEAR", customer_id: C, inquiry_id: INQ }, { studio });
    expect(c).toMatchObject({ ok: true });
    expect(published.at(-1)).toEqual({ type: "mark.clear", id: sha(`crm-mark-clear:${c.id}`), body: { kind: "g9-studio/1", type: "mark.clear", requestId: sha(`crm-mark-clear:${c.id}`), siteId: "g9-promo", from: "crm", at: NOW.toISOString(), inquiryId: INQ } });
    await settle();
    await pass({ studio });
    const after = marksFile().inquiries[0]!;
    expect(after.active).toBe(1);
    expect(after.cars.filter((x) => x.ended === "cleared").map((x) => x.vis)).toEqual(["GL123456", "MX123456", "KL123456"]);
    // the car of its own (events only): the collector sends nothing for a mark a clear ended, so a clear it did after
    // the car's newest event ends it (as an EXPIRED does) - this one's event is newer than that clear's answer
    expect(after.cars[0]).toMatchObject({ vis: "PA000001", active: true });
    // [추적 끝] again: it always goes (the CRM's view can be behind the collector's); answered after the event, it ends it
    answerAt = "2026-10-24T06:00:00Z";
    const c2 = await ask({ kind: "MARK_CLEAR", customer_id: C, inquiry_id: INQ }, { studio });
    expect(c2).toMatchObject({ ok: true });
    expect(published.at(-1)).toMatchObject({ type: "mark.clear", id: sha(`crm-mark-clear:${c2.id}`), body: { inquiryId: INQ } });
    await settle();
    await pass({ studio });
    const ended = marksFile().inquiries[0]!;
    expect(ended.active).toBe(0);
    expect(ended.cars.find((x) => x.vis === "PA000001")).toMatchObject({ active: false, until: "2026-10-24T06:00:00.000Z", ended: "cleared" });
    expect(errors).toEqual([]);
    // no lot key in any state file (nor a done file); VIS and the inquiry's ids only
    for (const [name, o] of gcs.objects) {
      if (!name.startsWith("state/") && !name.endsWith(".done.json")) continue;
      for (const k of [KAB, KGL, KKL, KMX_KCAR, KMX_KOLON, "glovis|1137", "lot_key", "markId", "mark_id"]) expect(o.body.toString("utf8"), `${name} ${k}`).not.toContain(k);
    }
  });

  it("marks.json: a car marked again after a clear (a new mark at the collector) - the old mark's events are a car of their own that the clear ended, the new mark is the tracked car; an inquiry with only a request the CRM never sent is listed with why (no lots, its own bad-ref - not the collector's)", async () => {
    await inquiry();
    const repo = new MarkRepository(db);
    const t = (h: number) => new Date(Date.parse("2026-10-20T00:00:00Z") + h * 3_600_000).toISOString();
    const ok = { inquiryId: INQ, customerRef: C, country: null, cleared: null, error: null };
    const make = async (id: string, kind: "set" | "clear", at: string) => {
      await repo.createRequest({ request_id: id, kind, source: "screen", screen_request: null, dispatch_id: null, inquiry_id: INQ, customer_id: C, country: null, vehicles: kind === "set" ? [{ lot_key: KAB, vis: "AB123456" }] : [], requested_by: BY, at });
      await repo.markSent(id, at);
    };
    const event = (markId: number, at: string) =>
      repo.addEvents({ inquiryId: INQ, customerRef: C, events: [{ kind: "PRICE_CHANGE", at, lotKey: KAB, vis: "AB123456", markId, lot: null, history: null, price: { old_manwon: 3100, new_manwon: 3000 }, result: null, other: null, expired: null }] }, sha(`ev-${markId}`), at);
    await make(sha("set-1"), "set", t(0));
    await repo.answerResult(sha("set-1"), { ...ok, vehicles: [{ lotKey: KAB, status: "marked", markId: 4121, vis: "AB123456" }] }, t(0), t(0));
    await event(4121, t(1));
    await make(sha("clear-1"), "clear", t(2));
    await repo.answerResult(sha("clear-1"), { ...ok, vehicles: [], cleared: 1 }, t(2), t(2));
    await make(sha("set-2"), "set", t(3));
    await repo.answerResult(sha("set-2"), { ...ok, vehicles: [{ lotKey: KAB, status: "marked", markId: 4200, vis: "AB123456" }] }, t(3), t(3));
    await event(4200, t(4));
    const q = (await buildMarks(db, new Date(t(5)), { available: true })).inquiries.find((x) => x.inquiry_id === INQ)!;
    expect(q.active).toBe(1);
    expect(q.cars.map((c) => [c.vis, c.active, c.ended, c.until, c.events.map((e) => e.at)])).toEqual([
      ["AB123456", true, null, null, [t(4)]],
      ["AB123456", false, "cleared", t(2), [t(1)]],
    ]);
    // a proposal the CRM did not send: no lots the collector takes, or its own ids not of the contract's shape
    const Q2 = "Q-20261017030000-b2c3d4";
    const Q3 = "Q-20261017040000-c3d4e5";
    for (const [inquiryId, error] of [[Q2, "no-lots"], [Q3, "bad-ref"]] as const) {
      await repo.createRequest({ request_id: sha(`dispatch-${error}`), kind: "set", source: "dispatch", screen_request: null, dispatch_id: `D-${error}`, inquiry_id: inquiryId, customer_id: C, country: null, vehicles: [], requested_by: "dispatch-approval", at: t(1), error });
    }
    const all = await buildMarks(db, new Date(t(5)), { available: true });
    expect(all.inquiries.find((x) => x.inquiry_id === Q2)).toMatchObject({ active: 0, cars: [], requests: [{ kind: "set", source: "dispatch", dispatch_id: "D-no-lots", sent: false, error: MARK_NO_LOTS }] });
    expect(all.inquiries.find((x) => x.inquiry_id === Q3)!.requests[0]!.error).toBe(MARK_BAD_REF_OWN);
    expect(markRequestError({ sent_at: t(1), send_error: null, error: "bad-ref" })).toBe("수집기가 요청 모양을 받지 않았습니다 (bad-ref)");
  });

  it("refusals in order: no /studio flow or sending off (marks.json says why), the inquiry unknown, another customer's, no VIS found (the first five named), none of the lots the collector takes, the publish refused (the request kept for the studio service, marks.json shows it unsent); the request's shape checked first", async () => {
    await inquiry();
    expect(await ask(MARK(), { studio: null })).toMatchObject({ ok: false, error: MARKS_OFF_TEXT });
    expect(marksFile()).toMatchObject({ available: false, off: MARKS_OFF_TEXT, inquiries: [] });
    const noMq = new WebDraftFlow(db, { publisher: null, publisherOff: STUDIO_OFF_TEXT, approver: null, now: () => NOW, log: () => {} });
    expect(await ask(MARK(), { studio: noMq })).toMatchObject({ ok: false, error: STUDIO_OFF_TEXT });
    expect(marksFile()).toMatchObject({ available: false, off: STUDIO_OFF_TEXT });
    const studio = aaa();
    expect(await ask(MARK({ inquiry_id: "Q-20261017000000-ffffff" }), { studio })).toMatchObject({ ok: false, error: MARK_INQUIRY_MISSING });
    await tgCustomer("CTG-kz000002", "7000000502", "Other");
    expect(await ask(MARK({ customer_id: "CTG-kz000002" }), { studio })).toMatchObject({ ok: false, error: MARK_INQUIRY_OTHER });
    expect(await ask(MARK({ customer_id: "C-none" }), { studio })).toMatchObject({ ok: false, error: MARK_INQUIRY_OTHER });
    const unknown = ["ZZ999991", "ZZ999992", "ZZ999993", "ZZ999994", "ZZ999995", "ZZ999996"];
    expect(await ask(MARK({ vis: unknown }), { studio })).toMatchObject({ ok: false, error: "검색 결과에서 찾지 못한 차량입니다 (VIS ZZ999991 ZZ999992 ZZ999993 ZZ999994 ZZ999995 외 1대)" });
    expect(markNotFound(["ZZ999991"])).toBe("검색 결과에서 찾지 못한 차량입니다 (VIS ZZ999991)");
    // a car whose only stored lot is not of the collector's shape
    await crm().upsertLot({ vehicle_id: "dashboard|R1|V|1|2", lot_key: "dashboard|R1|V|1|2", make: "kia", model: "k5", year: 2020, mileage_km: 1, price: 1, auction_result: "upcoming", auction_house: "K Car", lot_no: "1", auction_date: "2026-10-20", vis: "PA000002" });
    expect(await ask(MARK({ vis: ["PA000002"] }), { studio })).toMatchObject({ ok: false, error: MARK_NO_LOTS });
    expect(published).toEqual([]);
    // the MQ VM refuses the publish: refused with its reason; the request and its cars are kept (the studio service sends it again)
    const refusing = aaa({ fail: new MqError("ACCESS_REFUSED", `${MQ_VM_OLD_0125} (mark.set 쓰기 권한 없음)`) });
    const r = await ask(MARK({ vis: ["AB123456", "PA000002"] }), { studio: refusing });
    expect(r).toMatchObject({ ok: false, error: `${MQ_VM_OLD_0125} (mark.set 쓰기 권한 없음)` });
    expect(marksFile().inquiries).toEqual([
      {
        inquiry_id: INQ,
        inquiry_no: "INQ_261017-001",
        customer_id: C,
        active: 0,
        requests: [{ kind: "set", source: "screen", dispatch_id: null, screen_request: r.id, at: NOW.toISOString(), sent: false, answered_at: null, error: `${MQ_VM_OLD_0125} (mark.set 쓰기 권한 없음)` }],
        cars: [{ vis: "AB123456", house: "K Car", status: "requested", active: false, source: "screen", since: null, until: null, ended: null, events: [] }],
      },
    ]);
    // the shape: the customer, the inquiry (the CRM's id as the collector takes it), 1-200 VIS for MARK_SET
    const check = (o: Record<string, unknown>) => checkRequest({ schema_version: 1, id: "req-0125-0001", actor: APPROVER, ...o }, "req-0125-0001", [APPROVER]);
    expect(check({ kind: "MARK_SET", customer_id: ` ${C} `, inquiry_id: ` ${INQ} `, vis: [" ab123456 ", "MX123456"], note: "x" })).toEqual({
      ok: true,
      request: { schema_version: 1, id: "req-0125-0001", kind: "MARK_SET", actor: APPROVER, note: "x", customer_id: C, inquiry_id: INQ, vis: ["AB123456", "MX123456"] },
    });
    expect(check({ kind: "MARK_CLEAR", customer_id: C, inquiry_id: INQ, vis: ["junk"] })).toEqual({ ok: true, request: { schema_version: 1, id: "req-0125-0001", kind: "MARK_CLEAR", actor: APPROVER, customer_id: C, inquiry_id: INQ } });
    expect(check({ kind: "MARK_LIST", customer_id: C, inquiry_id: INQ })).toMatchObject({ ok: true, request: { kind: "MARK_LIST", inquiry_id: INQ } });
    const twoHundredOne = Array.from({ length: 201 }, (_, i) => `PA${String(i).padStart(6, "0")}`);
    expect(check({ kind: "MARK_SET", customer_id: C, inquiry_id: INQ, vis: twoHundredOne.slice(0, 200) })).toMatchObject({ ok: true });
    for (const [o, error] of [
      [{ kind: "MARK_SET", inquiry_id: INQ, vis: ["AB123456"] }, "고객 번호가 없습니다"],
      [{ kind: "MARK_CLEAR", customer_id: C }, "문의 번호가 없습니다"],
      [{ kind: "MARK_LIST", customer_id: C, inquiry_id: "Q 1" }, "문의 번호가 잘못되었습니다"],
      [{ kind: "MARK_LIST", customer_id: C, inquiry_id: `Q${"1".repeat(64)}` }, "문의 번호가 잘못되었습니다"],
      [{ kind: "MARK_SET", customer_id: C, inquiry_id: INQ }, "추적할 차량(VIS)을 하나 이상 고르세요"],
      [{ kind: "MARK_SET", customer_id: C, inquiry_id: INQ, vis: [] }, "추적할 차량(VIS)을 하나 이상 고르세요"],
      [{ kind: "MARK_SET", customer_id: C, inquiry_id: INQ, vis: twoHundredOne }, "추적은 한 번에 200대까지입니다"],
      [{ kind: "MARK_SET", customer_id: C, inquiry_id: INQ, vis: ["AB12345O"] }, "VIS 는 VIN 10 ~ 17번째 8자리입니다 (영문 대문자 · 숫자, I · O · Q 없음)"],
      [{ kind: "MARK_SET", customer_id: C, inquiry_id: INQ, vis: ["AB123456", "ab123456"] }, "같은 VIS 가 두 번 있습니다"],
    ] as const) {
      expect(check(o), JSON.stringify(o).slice(0, 80)).toEqual({ ok: false, error });
    }
    expect(errors).toEqual([]);
  });
});

describe("kit 0.12.0 review: the buyer link, STUDIO addresses, the seller account, ERP amounts and edits", () => {
  const approve = (id: string, o: Record<string, unknown> = {}) => ask({ kind: "DISPATCH_APPROVE", dispatch_id: `draft-${id}`, ...o });
  const sender = () => new TgSender(db, new FakeApi(), { minGapSeconds: 0, dailyMax: 100, now: () => new Date(NOW.getTime() + 60_000), log: () => {}, sleep: async () => {} });

  it("the recipient's buyer link is checked again at approval and send: a link made, moved or removed since refuses the draft", async () => {
    await world();
    await tgCustomer("CTG-free0001", "7000000502", "Free");
    // a late link: drafted while unlinked, linked to KZ before approval
    const late = await ask({ kind: "MESSAGE_DRAFT", customer_id: "CTG-free0001", text: "Your car is ready." });
    expect(await dispatchOf(late.id)).not.toHaveProperty("buyer_code");
    await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ('CTG-free0001', $1, 'manual', 'test')", [KZ]);
    expect(await approve(late.id)).toMatchObject({ ok: false, error: BUYER_LINK_CHANGED });
    // a relink: a T05 of KZ's row, the customer moved to OTHER
    const t05 = await ask(T("T05", { erp_vids: ["V2"] }));
    const typed = await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: "Your car is ready." });
    await db.query("UPDATE crm_buyer_links SET buyer_code = $2 WHERE customer_id = $1", [C, OTHER]);
    expect(await approve(t05.id)).toMatchObject({ ok: false, error: BUYER_LINK_CHANGED });
    expect(await approve(typed.id)).toMatchObject({ ok: false, error: BUYER_LINK_CHANGED });
    // back to KZ: approved; then unlinked before the send - the sender refuses it
    await db.query("UPDATE crm_buyer_links SET buyer_code = $2 WHERE customer_id = $1", [C, KZ]);
    expect(await approve(t05.id)).toMatchObject({ ok: true });
    expect(await ask({ kind: "BUYER_UNLINK", customer_id: C })).toMatchObject({ ok: true });
    expect(await sender().run("7000000001")).toMatchObject({ sent: 0, failed: 1 });
    expect(await dispatchOf(t05.id)).toMatchObject({ send_state: "failed", send_error: BUYER_LINK_CHANGED });
  });

  it("a STUDIO page address goes only in a T11 page link (and only its own) - typed drafts, other types and stored drafts are refused at draft, approval and send", async () => {
    await world();
    expect(await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: "Hello, photos of the cars we suggest: https://g9-promo.web.app" })).toMatchObject({ ok: false, error: STUDIO_LINK_REFUSED });
    expect(await ask({ kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "see g9-promo.firebaseapp.com" })).toMatchObject({ ok: false, error: STUDIO_LINK_REFUSED });
    expect(await ask(T("T10", { body: "Hello TEST BUYER, thank you. Our cars: https://g9-promo.web.app" }))).toMatchObject({ ok: false, error: STUDIO_LINK_REFUSED });
    // a draft stored with an address (an earlier kit): refused at approval as well
    await crm().recordDispatch({ dispatch_id: "draft-stored-0001", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "draft", body: "Photos: https://g9-promo.web.app", recipient_ids: [C], buyer_code: KZ });
    expect(await ask({ kind: "DISPATCH_APPROVE", dispatch_id: "draft-stored-0001" })).toMatchObject({ ok: false, error: STUDIO_LINK_REFUSED });
    // T11: its own address once - no second STUDIO address beside it
    const rid = "e".repeat(32);
    await db.query(
      `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, counts, created_at, updated_at)
       VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["AB123456"]}', 'test', 'released', 'https://g9-promo.web.app', $2, '{"vehicles": 1, "photos": 8}', $2, $2)`,
      [rid, new Date(NOW.getTime() - 3_600_000).toISOString()],
    );
    await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, $2, 'test')", [rid, C]);
    const ok = await ask(T("T11", { web_draft_id: rid }));
    expect(ok).toMatchObject({ ok: true });
    const body = String((await dispatchOf(ok.id))!.body);
    expect(await ask(T("T11", { web_draft_id: rid, body: `${body}\nOlder page: https://g9-promo--crm-old.web.app` }))).toMatchObject({ ok: false, error: STUDIO_LINK_OTHER });
  });

  it("T04: the text is the VM's (no edit); G9's account is always flagged; a seller change refuses it with its own message and shows on the card, the state file and the admin page", async () => {
    await world();
    await seller();
    const r = await ask(T("T04", { erp_vids: ["V1"] }));
    const rendered = String((await dispatchOf(r.id))!.body);
    // an edit that swaps in another account (split by a non-breaking hyphen) or anything else: refused
    const swapped = rendered.replace("000-000-000000", "9999‑888‑777777");
    expect(await ask(T("T04", { erp_vids: ["V1"], body: swapped }))).toMatchObject({ ok: false, error: "G9 계좌가 든 유형은 고칠 수 없습니다 — VM 이 만든 글 그대로 보냅니다" });
    expect(await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: swapped })).toMatchObject({ ok: false, error: ACCOUNT_MISMATCH });
    // the seller account changed by an ERP import: a distinct refusal, and the change on what the approver sees
    await db.query("UPDATE crm_erp_seller SET account = '1111-222-333333', account_digits = '1111222333333', changed_at = $1, previous_last4 = '0000'", [new Date(NOW.getTime() - 3_600_000).toISOString()]);
    expect(await approve(r.id, { confirm_account: true })).toMatchObject({ ok: false, error: SELLER_CHANGED });
    const again = await ask(T("T04", { erp_vids: ["V1"] }));
    expect(card(again.id)).toMatchObject({ account_included: true, seller: { bank: "TEST BANK", account_last4: "3333", changed_at: new Date(NOW.getTime() - 3_600_000).toISOString(), previous_last4: "0000" } });
    expect(card(again.id).notes).toContain("ERP 판매자 계좌 TEST BANK …3333 — 최근 바뀜 2026-10-17 11:00 KST (이전 …0000): ERP 판매자 정보를 바꾼 사람에게 확인한 뒤 승인하세요");
    expect((gcs.json(STATE_FILES.templates) as CloudTemplates).seller).toEqual({ bank: "TEST BANK", account_last4: "3333", changed_at: new Date(NOW.getTime() - 3_600_000).toISOString(), previous_last4: "0000" });
    expect(card(r.id)).toMatchObject({ seller: { account_last4: "3333" } });
    // a typed draft never carries the seller block
    const typed = await ask({ kind: "MESSAGE_DRAFT", customer_id: C, text: "Your car is ready." });
    expect(card(typed.id)).toMatchObject({ account_included: false, seller: null });
    // the account itself only in the body the customer gets - never in the card's seller block or templates.json
    expect(JSON.stringify([card(again.id).seller, card(again.id).notes, gcs.json(STATE_FILES.templates)])).not.toMatch(/1111-222-333333|1111222333333/u);
  });

  it("T04's amount: still owing, every line of the contract, in the contract's own currency (an EUR contract never as its won conversion)", async () => {
    await world();
    await seller();
    const { rows } = await db.query<{ id: string }>("SELECT import_id::text AS id FROM crm_erp_imports LIMIT 1");
    const line = (vid: string, no: string, o: Record<string, unknown>) =>
      db.query(
        `INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, vin_tail, amount_krw, amount_usd, received_krw, status, currency, import_id)
         VALUES ($1, $2, $3, '2026-10-10', 'Kia K5', 2021, $4, $5, $6, 0, '진행', $7, $8)`,
        [vid, KZ, no, `Z${vid}`, o.krw ?? null, o.usd ?? null, o.currency ?? null, rows[0]!.id],
      );
    expect(await ask(T("T04", { erp_vids: ["V2"] }))).toMatchObject({ ok: false, error: "ERP 에서 완납 · 종결된 계약 줄이 있습니다 — T04 송금 안내는 대금이 남은 계약(진행)에만 씁니다" });
    await line("V6", "G9_20261010-1", { krw: 29_700_000, currency: "EUR" });
    expect(await ask(T("T04", { erp_vids: ["V6"] }))).toMatchObject({ ok: false, error: AMOUNT_UNKNOWN });
    await line("V7", "G9_20261010-2", { krw: 25_000_000, usd: 18_000.5, currency: "USD" });
    const usd = await ask(T("T04", { erp_vids: ["V7"] }));
    expect((await dispatchOf(usd.id))!.body).toContain("Contract amount: USD 18,000.50");
    // a T04 of one line; a second vehicle of the same contract appears in the ERP: approval refused
    const one = await ask(T("T04", { erp_vids: ["V1"] }));
    expect(one).toMatchObject({ ok: true });
    await line("V8", "G9_20261001-1", { krw: 20_000_000 });
    expect(await approve(one.id, { confirm_account: true })).toMatchObject({ ok: false, error: ERP_CHANGED });
    // now the contract has two lines: one alone is refused, both together give the contract amount
    expect(await ask(T("T04", { erp_vids: ["V1"] }))).toMatchObject({ ok: false, error: CONTRACT_LINES_MISSING });
    const both = await ask(T("T04", { erp_vids: ["V1", "V8"] }));
    expect((await dispatchOf(both.id))!.body).toContain("Contract No.: G9_20261001-1\nContract amount: KRW 50,000,000");
  });

  it("values the VM put in are not account numbers (a name with digits); an edit keeps the ERP values the VM reads now", async () => {
    await world();
    await tgCustomer("CTG-digits01", "7000000504", "Aibek 87000000001");
    const t10 = await ask(T("T10", { customer_id: "CTG-digits01" }));
    expect(t10).toMatchObject({ ok: true });
    expect((await dispatchOf(t10.id))!.body).toMatch(/^Hello Aibek 87000000001,/u);
    expect(await approve(t10.id)).toMatchObject({ ok: true });
    // T03 rendered, then an edit with an old contract date (a screen opened before the day-close import)
    const t03 = await ask(T("T03", { erp_vids: ["V1"] }));
    const rendered = String((await dispatchOf(t03.id))!.body);
    const stale = await ask(T("T03", { erp_vids: ["V1"], body: rendered.replace("Contract date: 2026-10-01", "Contract date: 2026-09-30").replace("If you have", "Should you have") }));
    expect(stale).toMatchObject({ ok: false, error: "고친 문구에 VM 이 ERP 에서 읽은 값이 없습니다(계약일) — 화면을 새로 고친 뒤 다시 만드세요 (ERP 값을 빼려면 직접 작성으로 쓰세요)" });
    const fine = await ask(T("T03", { erp_vids: ["V1"], body: rendered.replace("If you have", "Should you have") }));
    expect(await dispatchOf(fine.id)).toMatchObject({ template: { edited: true } });
  });

  it("STUDIO_REQUEST only for a Telegram customer (the page link can go to no one else)", async () => {
    await world();
    await crm().upsertCustomer({ customer_id: "CWA-0001", name: "WhatsApp Test", channel: "whatsapp", phone: "+77000000009", created_at: "2026-10-05T00:00:00Z" });
    expect(await ask({ kind: "STUDIO_REQUEST", customer_id: "CWA-0001", vis: ["AB123456"] })).toMatchObject({
      ok: false, error: "사진 페이지 링크는 Telegram 고객에게만 보냅니다 — 이 고객에게는 보낼 수 없어 요청하지 않습니다 (바이어의 Telegram 고객 화면에서 요청하세요)",
    });
    expect(published).toEqual([]);
  });
});

describe("the VM admin page (발송 승인)", () => {
  let server: Server;
  afterEach(async () => {
    if (server) await new Promise((r) => server.close(r));
  });

  function call(method: string, path: string, body?: string): Promise<{ status: number; text: string }> {
    const { port } = server.address() as AddressInfo;
    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
      if (body !== undefined) Object.assign(headers, { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(Buffer.byteLength(body)) });
      const req = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
      });
      req.on("error", reject);
      req.end(body);
    });
  }

  it("a draft's card: its type, [최초 연락], the account warning and the checkbox without which approval is refused", async () => {
    await world();
    await seller();
    const r = await ask(T("T04", { erp_vids: ["V1"] }));
    await db.query("DELETE FROM crm_messages");
    await db.query("UPDATE crm_tg_contacts SET last_inbound_at = NULL");
    // an account change marked on the card (the account itself the same again: the draft still holds)
    await db.query("UPDATE crm_erp_seller SET changed_at = $1, previous_last4 = '3333'", [new Date(NOW.getTime() - 3_600_000).toISOString()]);
    server = await startAdminServer(new SettingsStore(db, "postgresql://db.internal:5432/crm"), { port: 0, approvals: new DispatchApprovals(crm(), () => NOW.toISOString(), { telegramSend: true }) });
    let page = await call("GET", "/approvals");
    expect(page.status).toBe(200);
    expect(page.text).toContain("정형 문구 T04 v1 · 송금 안내 · 서비스 · EN · ERP 마감 2026-10-15 기준");
    expect(page.text).toContain('<span class="chip w">[최초 연락]</span>');
    expect(page.text).toContain('name="confirm_account" value="1"');
    expect(page.text).toContain("입금 계좌 포함");
    expect(page.text).toContain("ERP 판매자 계좌 TEST BANK …0000 — 최근 바뀜 2026-10-17 11:00 KST (이전 …3333)");
    const csrf = /name="csrf" value="([^"]+)"/u.exec(page.text)![1]!;
    const form = (o: Record<string, string>) => new URLSearchParams({ csrf, dispatch_id: `draft-${r.id}`, decision: "approve", by: "Owner Test", ...o }).toString();
    page = await call("POST", "/approvals/decide", form({}));
    expect(page.status).toBe(400);
    expect(page.text).toContain(ACCOUNT_CONFIRM_REQUIRED);
    expect((await dispatchOf(r.id))!.status).toBe("pending_approval");
    page = await call("POST", "/approvals/decide", form({ confirm_account: "1" }));
    expect(page.status).toBe(303);
    expect(await dispatchOf(r.id)).toMatchObject({ status: "approved", decided_by: "Owner Test", send_state: "queued" });
  });
});

// ------------------------------------------------------------------ a stand-in for the company account

class FakeApi implements TgUserApi {
  sent: Array<{ userId: string; text: string }> = [];
  async me(): Promise<TgUserMe> {
    return { user_id: "7000000001", first_name: "G9 Test", last_name: null, username: null, phone_last4: "0001" };
  }
  async contacts(): Promise<TgUserContact[]> {
    return [];
  }
  async resolveUser(): Promise<string | null> {
    return "-1234567890123";
  }
  async sendText(userId: string, _hash: string, text: string): Promise<string | null> {
    this.sent.push({ userId, text });
    return String(100 + this.sent.length);
  }
  async logout(): Promise<void> {}
  async close(): Promise<void> {}
}
