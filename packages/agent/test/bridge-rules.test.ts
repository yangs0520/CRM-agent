/**
 * The bucket bridge's send rules after the kit 0.10.0 review (fixer F4), against a local GCS mock and PGlite: the
 * draft's opt-out rule is one function for the draft, its approval and the tg-user sender, whatever the dispatch's
 * times (an opt-out typed before a draft but logged after it still stops the approval); a buyer is one person across
 * channels (BUYER_TG_DRAFT and the approval of a draft to a buyer are refused when any customer linked to the buyer
 * opted out - a STOP on WhatsApp too); DEAL_ERP_LINK never on a cancelled deal; and `crm cloud-sync` with a bad
 * erp.env value runs on with the ERP sync off (one line naming the variable). Synthetic data only.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { relinkBuyers } from "../src/buyers/link.js";
import { main } from "../src/cli.js";
import { CloudBridge, sendNowHeld, STATE_FILES, type CloudBridgeOptions } from "../src/cloud/bridge.js";
import type { CloudBuyers } from "../src/cloud/buyers.js";
import { GcsClient, metadataTokenProvider } from "../src/cloud/gcs.js";
import { CrmRepository, DealRepository, MessageRepository, type Db } from "../src/storage/index.js";
import { TelegramRepository } from "../src/storage/telegram.js";
import { BUYER_LINK_CHANGED } from "../src/messages/gates.js";
import { BUYER_WITHDRAWN } from "../src/v6/approvals.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { startGcsMock, type GcsMock } from "./helpers/gcs-mock.js";

const NOW = new Date("2026-10-11T03:00:00.000Z"); // 12:00 KST
const APPROVER = "owner@example.com";
const KZ = "KZ.TEST BUYER";
/** The buyer's WhatsApp customer (its number is the buyer's) and its Telegram customer (the matched contact). */
const KZ_WA = "CWA-kz0001";
const KZ_TG = "CTG-kz0001";
const KZ_TG_USER = "7000000001";

let db: Db;
let gcs: GcsMock;
let crm: CrmRepository;
let messages: MessageRepository;

beforeAll(async () => {
  db = await openTestDb();
  crm = new CrmRepository(db);
  messages = new MessageRepository(db);
});
beforeEach(async () => {
  await resetTestDb(db);
  gcs = await startGcsMock();
});
afterEach(async () => gcs.close());
afterAll(async () => db?.close());

const client = () => new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: metadataTokenProvider({ url: gcs.tokenUrl }), retryDelaysMs: [1, 1] });
const pass = (o: Partial<CloudBridgeOptions> = {}) =>
  new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, telegramSend: true, ...o }).runOnce();
const request = (id: string, body: Record<string, unknown>) => gcs.put(`requests/${id}.json`, { schema_version: 1, id, actor: APPROVER, at: NOW.toISOString(), gs_version: "crm-0.4.0", ...body });
const done = (id: string) => gcs.json(`requests/${id}.done.json`) as { ok: boolean; error?: string } | null;
const answer = (id: string) => (done(id) === null ? "(none)" : done(id)!.ok ? "ok" : done(id)!.error);
const stop = (customerId: string, channel: string, at: string, evidence: string) =>
  messages.addConsent({ customer_id: customerId, channel, purpose: "all", status: "revoked", method: "opt_out_keyword", evidence, recorded_by: "worker", at });

/** A Telegram customer of the company account who last wrote at `lastInbound`. */
async function tgCustomer(id: string, userId: string, lastInbound: string): Promise<void> {
  const tg = new TelegramRepository(db);
  await crm.upsertCustomer({ customer_id: id, name: `Customer ${id}`, channel: "telegram", phone: null, country: null, created_at: "2026-10-01T00:00:00Z" });
  await messages.linkIdentity("tg_user_id", userId, id, "2026-10-01T00:00:00Z");
  await tg.upsertTgContact({ customer_id: id, tg_user_id: userId, first_name: `Customer ${id}` });
  await tg.touchTgInbound(id, lastInbound);
}

/** The ERP buyer, a contract of it, its WhatsApp customer (by phone) and its Telegram customer (a phone-matched contact), linked by relinkBuyers. */
async function seedBuyer(): Promise<void> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO crm_erp_imports (source, file_name, close_date, status, buyers, contracts) VALUES ('drive', '재고관리대장_원장_마감_20261010.json', '2026-10-10', 'ok', 1, 1) RETURNING import_id::text AS id",
  );
  const importId = rows[0]!.id;
  await db.query("INSERT INTO crm_erp_buyers (code, iso, name, phone, phones, import_id) VALUES ($1, 'KZ', 'TEST BUYER', '+7 700 000 0001', '{77000000001}', $2)", [KZ, importId]);
  await db.query(
    `INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, amount_krw, received_krw, status, import_id)
     VALUES ('V1', $1, 'G9_20261001-1', '2026-10-01', 'Kia Sorento', 2021, 30000000, 0, '진행', $2)`,
    [KZ, importId],
  );
  await crm.upsertCustomer({ customer_id: KZ_WA, name: "Kazakh Test", channel: "whatsapp", phone: "+77000000001", country: "KZ", created_at: "2026-10-01T00:00:00Z" });
  await messages.linkIdentity("wa_id", "77000000001", KZ_WA, "2026-10-01T00:00:00Z");
  await messages.touchWindow(KZ_WA, "2026-10-11T02:40:00Z", null);
  await tgCustomer(KZ_TG, KZ_TG_USER, "2026-10-11T02:30:00Z");
  await db.query("INSERT INTO crm_tg_account_contacts (user_id, access_hash, phone_e164, first_name, seen_at) VALUES ($1, '-1234567890123', '77000000001', 'Kazakh', $2)", [KZ_TG_USER, NOW.toISOString()]);
  await relinkBuyers(db, NOW);
  expect((await db.query("SELECT customer_id, buyer_code, how FROM crm_buyer_links ORDER BY customer_id")).rows).toEqual([
    { customer_id: KZ_TG, buyer_code: KZ, how: "tg_contact" },
    { customer_id: KZ_WA, buyer_code: KZ, how: "phone" },
  ]);
}

describe("drafts: one opt-out rule for the draft, its approval and the sender", () => {
  it("an opt-out typed before the draft but logged after it stops the approval - whatever the times", async () => {
    await tgCustomer("CTG-test0001", "7000000101", "2026-10-11T02:00:00Z");
    // 12:00:00 KST the draft is written: no opt-out in the database yet
    request("draftRace001", { kind: "MESSAGE_DRAFT", customer_id: "CTG-test0001", text: "Hello from G9" });
    await pass();
    expect(answer("draftRace001")).toBe("ok");
    // then the worker logs the customer's /stop, typed at 11:59:59 (the consent's time is the message's)
    await stop("CTG-test0001", "telegram", "2026-10-11T02:59:59Z", "m-stop");
    request("apprRace0001", { kind: "DISPATCH_APPROVE", dispatch_id: "draft-draftRace001" });
    await pass();
    expect(answer("apprRace0001")).toBe("받는 사람이 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요");
    expect((await crm.listDispatches()).find((d) => d.dispatch_id === "draft-draftRace001")).toMatchObject({ status: "pending_approval" });
    // a new draft is refused too; once the customer writes again, a draft is made and approved
    request("draftRace002", { kind: "MESSAGE_DRAFT", customer_id: "CTG-test0001", text: "Hello?" });
    await pass();
    expect(answer("draftRace002")).toBe("수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다");
    await new TelegramRepository(db).touchTgInbound("CTG-test0001", "2026-10-11T03:00:00Z");
    request("draftRace003", { kind: "MESSAGE_DRAFT", customer_id: "CTG-test0001", text: "Welcome back" });
    request("apprRace0003", { kind: "DISPATCH_APPROVE", dispatch_id: "draft-draftRace003" });
    await pass();
    expect([answer("draftRace003"), answer("apprRace0003")]).toEqual(["ok", "ok"]);
  });
});

describe("a buyer is one person across channels", () => {
  it("BUYER_TG_DRAFT is refused while the buyer's WhatsApp customer is opted out, and so is the approval of a draft to the buyer", async () => {
    await seedBuyer();
    // STOP on WhatsApp after their last message there
    await stop(KZ_WA, "whatsapp", "2026-10-11T02:45:00Z", "wamid.STOP1");
    request("buyerDraft01", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "Hello from G9" });
    await pass();
    expect(answer("buyerDraft01")).toBe(BUYER_WITHDRAWN);
    expect(BUYER_WITHDRAWN).toBe("이 바이어(다른 채널의 고객)가 수신을 거부했습니다 — 보내지 않습니다");
    expect((await crm.listDispatches()).map((d) => d.dispatch_id)).toEqual([]);
    // they write on WhatsApp again: the buyer may be written to
    await messages.touchWindow(KZ_WA, "2026-10-11T02:50:00Z", null);
    request("buyerDraft02", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "Hello from G9" });
    await pass();
    expect(answer("buyerDraft02")).toBe("ok");
    expect((await crm.listDispatches()).find((d) => d.dispatch_id === "draft-buyerDraft02")).toMatchObject({ buyer_code: KZ, recipient_ids: [KZ_TG], status: "pending_approval" });
    // a second STOP before the approval: the draft to the buyer is not approved
    await stop(KZ_WA, "whatsapp", "2026-10-11T02:55:00Z", "wamid.STOP2");
    request("buyerAppr001", { kind: "DISPATCH_APPROVE", dispatch_id: "draft-buyerDraft02" });
    await pass();
    expect(answer("buyerAppr001")).toBe("이 바이어(다른 채널의 고객)가 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요");
    // kit 0.12.0: a draft straight to the Telegram customer carries its buyer's code too - the buyer-wide opt-out applies
    request("plainDraft01", { kind: "MESSAGE_DRAFT", customer_id: KZ_TG, text: "Hello" });
    await pass();
    expect(answer("plainDraft01")).toBe(BUYER_WITHDRAWN);
    // they write on WhatsApp again: the draft goes, with the buyer's code on it
    await messages.touchWindow(KZ_WA, "2026-10-11T02:58:00Z", null);
    request("plainDraft02", { kind: "MESSAGE_DRAFT", customer_id: KZ_TG, text: "Hello" });
    await pass();
    expect(answer("plainDraft02")).toBe("ok");
    expect((await crm.listDispatches()).find((d) => d.dispatch_id === "draft-plainDraft02")).toMatchObject({ buyer_code: KZ, recipient_ids: [KZ_TG] });
    expect((gcs.json(STATE_FILES.buyers) as CloudBuyers).buyers.map((b) => b.code)).toEqual([KZ]);
  });
});

describe("kit 0.12.11 [보내기] (send_now): the buyer as one person, the buyer link", () => {
  const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
  const text = "Your Sorento is ready.";
  /** The dedicated address's [보내기] request. */
  const sendNow = (id: string, body: Record<string, unknown>) => request(id, { via: "web", send_now: true, shown_sha256: sha(text), text, ...body });
  /** A draft an earlier pass of the same [보내기] made before it stopped (its approval not done). */
  const madeBefore = (id: string) =>
    crm.recordDispatch({
      dispatch_id: `draft-${id}`, inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "draft", subject: "직접 작성", body: text,
      recipient_ids: [KZ_TG], lot_keys: [], items: [], currency: null, drafted_by: `web:${APPROVER}`, buyer_code: KZ, screen_sha256: sha(text),
    });
  const status = async (id: string) => (await crm.getDispatch(id))?.status ?? null;

  it("the buyer-wide opt-out refuses [보내기] before its draft; a buyer opted out or a buyer link changed after the draft was made leaves it unapproved - the request done with why", async () => {
    await seedBuyer();
    await stop(KZ_WA, "whatsapp", "2026-10-11T02:45:00Z", "wamid.STOP1");
    sendNow("sendNowBw001", { kind: "BUYER_TG_DRAFT", buyer_code: KZ });
    sendNow("sendNowBw002", { kind: "MESSAGE_DRAFT", customer_id: KZ_TG });
    await pass();
    expect([answer("sendNowBw001"), answer("sendNowBw002")]).toEqual([BUYER_WITHDRAWN, BUYER_WITHDRAWN]);
    expect(await crm.listDispatches()).toEqual([]);
    // they write on WhatsApp again; a draft made, then a second STOP before its approval
    await messages.touchWindow(KZ_WA, "2026-10-11T02:50:00Z", null);
    await madeBefore("sendNowOp001");
    await stop(KZ_WA, "whatsapp", "2026-10-11T02:55:00Z", "wamid.STOP2");
    sendNow("sendNowOp001", { kind: "BUYER_TG_DRAFT", buyer_code: KZ });
    await pass();
    expect(done("sendNowOp001")).toMatchObject({ ok: true, result: sendNowHeld("이 바이어(다른 채널의 고객)가 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요") });
    expect(await status("draft-sendNowOp001")).toBe("pending_approval");
    // they write again; a draft made, then a person unlinks the Telegram customer from the buyer (a manual row without one)
    await messages.touchWindow(KZ_WA, "2026-10-11T02:58:00Z", null);
    await madeBefore("sendNowLk001");
    await db.query("UPDATE crm_buyer_links SET buyer_code = NULL, how = 'manual' WHERE customer_id = $1", [KZ_TG]);
    sendNow("sendNowLk001", { kind: "MESSAGE_DRAFT", customer_id: KZ_TG });
    await pass();
    expect(done("sendNowLk001")).toMatchObject({ ok: true, result: sendNowHeld(BUYER_LINK_CHANGED) });
    expect(await status("draft-sendNowLk001")).toBe("pending_approval");
    // nothing went to the send queue
    expect((await db.query("SELECT 1 FROM crm_dispatches WHERE send_state IS NOT NULL")).rows).toEqual([]);
  });
});

describe("DEAL_ERP_LINK", () => {
  it("never links an ERP contract to a cancelled deal", async () => {
    await seedBuyer();
    const deals = new DealRepository(db);
    const at = "2026-10-11T02:00:00.000Z";
    await deals.create({ customer_id: KZ_WA, title: "쏘렌토 2021", by: "kim", at }); // D-0001
    await deals.edit({ deal_id: "D-0001", changes: { status: "cancelled" }, note: null, by: "kim", at });
    const erpRef = async () => (await db.query<{ erp_ref: string | null }>("SELECT erp_ref FROM crm_deals WHERE deal_id = 'D-0001'")).rows[0]!.erp_ref;
    request("dErpCancel01", { kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: "G9_20261001-1" });
    await pass();
    expect(answer("dErpCancel01")).toBe("취소한 거래에는 ERP 계약을 연결하지 않습니다");
    expect(await erpRef()).toBeNull();
    // open again: linked
    await deals.edit({ deal_id: "D-0001", changes: { status: "open" }, note: null, by: "kim", at });
    request("dErpCancel02", { kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: "G9_20261001-1" });
    await pass();
    expect(answer("dErpCancel02")).toBe("ok");
    expect(await erpRef()).toBe("G9_20261001-1");
  });
});

describe("crm cloud-sync with a bad erp.env value", () => {
  it("runs on with the ERP sync off: one line naming the variable, never its value", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-f4-sync-"));
    const out: string[] = [];
    const err: string[] = [];
    const log = console.log;
    const error = console.error;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    console.error = (...a: unknown[]) => void err.push(a.join(" "));
    try {
      const env = { CRM_GCS_API_BASE: gcs.base, CRM_GCE_METADATA_URL: gcs.tokenUrl, CRM_CLOUD_APPROVERS: APPROVER, ERP_DRIVE_FOLDER: "1TestFolder0000000000-not-real" };
      expect(await main(["--pglite", dir, "cloud-sync", "--bucket", gcs.bucket, "--once"], { ...env, ERP_DRIVE_INTERVAL_MIN: "99999" })).toBe(0);
      expect(err).toContain("ERP 원장: 설정 오류 — 자동 읽기 꺼짐 (ERP_DRIVE_INTERVAL_MIN)");
      expect(out.at(-1)).toMatch(/^cloud-sync requests=0 ok=0 rejected=0 deferred=0 uploaded=/u);
      expect((gcs.json(STATE_FILES.buyers) as CloudBuyers).erp.configured).toBe(false);
      expect(await main(["--pglite", dir, "cloud-sync", "--bucket", gcs.bucket, "--once"], { ...env, ERP_DRIVE_FOLDER: "not a folder: secret-ish value" })).toBe(0);
      expect(err).toContain("ERP 원장: 설정 오류 — 자동 읽기 꺼짐 (ERP_DRIVE_FOLDER)");
      expect([...out, ...err].join("\n")).not.toMatch(/99999|secret-ish/u);
    } finally {
      console.log = log;
      console.error = error;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
