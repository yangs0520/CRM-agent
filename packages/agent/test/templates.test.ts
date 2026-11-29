/**
 * Boilerplate types (정형 문구, kit 0.12.0, messages/templates.ts · templates-seed.ts): the v1 seed texts (both languages,
 * every slot from the catalogue, nothing that promises a file, the account only in T04, T11's page link and opt-out
 * line), the rendering rules (a missing value named, "{{" never left, 1-1,000 characters, a value never read as a slot),
 * the value formats and sources (ERP rows joined and summed, KRW-only received / unpaid, paid and release dates, the
 * seller block, the typed T08 values, the buyer's name - never a name the company saved), the row conditions of T06 /
 * T07, the fingerprint, the register (seed, approve, retire, one active version per type) and `crm templates`.
 * Synthetic data only.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { MAX_DRAFT_CHARS } from "../src/cloud/bridge.js";
import type { ContractRow } from "../src/erp/buyers.js";
import { classifyMessage } from "../src/messages/classify.js";
import { SEED_TEMPLATES } from "../src/messages/templates-seed.js";
import {
  bankBlock,
  buyerNameFor,
  checkContractRows,
  checkManual,
  COMPANY_NAME,
  contractRows,
  erpValues,
  formatAmount,
  formatDocKind,
  MAX_TEMPLATE_CHARS,
  QUOTE_ROW_REFUSED,
  renderTemplate,
  TemplateError,
  templateFingerprint,
  templateProblem,
  TemplateRepository,
  templatesCommand,
  templateVariables,
  VARIABLES,
} from "../src/messages/templates.js";
import { CrmRepository, MessageRepository, type Db } from "../src/storage/index.js";
import { TelegramRepository } from "../src/storage/telegram.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => resetTestDb(db));
afterAll(async () => db?.close());

const KZ = "KZ.TEST BUYER";
const row = (o: Partial<ContractRow> = {}): ContractRow => ({
  erp_vid: "V1", buyer_code: KZ, contract_no: "G9_20261001-1", contract_date: "2026-10-01", model: "Kia Sorento", year: 2021, vin_tail: "A12345",
  amount_krw: 30_000_000, amount_usd: null, received_krw: 10_000_000, last_paid_date: "2026-10-03", status: "진행", close_kind: null, paid_date: null,
  in_date: "2026-08-28", out_date: null, shipped: false, doc: "P/I", currency: null, dereg_date: null, pi_date: null, final_date: null, pi_no: null, doc_vid: null, ...o,
});
const SELLER = { bank: "TEST BANK", account: "000-000-000000", beneficiary: "G9 TEST", swift: "TESTKRSE" };
const seed = (id: string) => SEED_TEMPLATES.find((s) => s.type_id === id)!;
const asRow = (id: string) => ({ type_id: id, bodies: seed(id).bodies, variables: templateVariables(seed(id).bodies) });
/** Every value a body can ask for (a long one per slot when `long`). */
function allValues(lang: "ko" | "en", rows: ContractRow[] = [row()]): Record<string, string | null> {
  return {
    buyer_name: "TEST BUYER", company: COMPANY_NAME, ...erpValues(rows, lang).values, paid_date: "2026-10-03", release_date: "2026-10-09",
    g9_bank: bankBlock(SELLER, lang), bl_no: "ABCD123456", vessel: "TEST VESSEL", eta: "2026-11-20", page_url: "https://g9-promo.web.app",
  };
}

async function erpImport(): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO crm_erp_imports (source, file_name, close_date, status) VALUES ('file', '재고관리대장_원장_마감_20261015.json', '2026-10-15', 'ok') RETURNING import_id::text AS id",
  );
  return rows[0]!.id;
}
async function erpRow(importId: string, r: ContractRow): Promise<void> {
  await db.query(
    `INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, vin_tail, amount_krw, amount_usd, received_krw, last_paid_date,
       status, close_kind, paid_date, in_date, out_date, shipped, doc, import_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
    [r.erp_vid, r.buyer_code, r.contract_no, r.contract_date, r.model, r.year, r.vin_tail, r.amount_krw, r.amount_usd, r.received_krw, r.last_paid_date, r.status, r.close_kind, r.paid_date, r.in_date, r.out_date, r.shipped, r.doc, importId],
  );
}

describe("the v1 texts (templates-seed.ts, Q107 · Q108 · Q109)", () => {
  it("T01-T11 with the purposes of the spec, Korean names of ≤ 40 characters, valid as the register checks them", () => {
    expect(SEED_TEMPLATES.map((s) => [s.type_id, s.version, s.purpose, s.name_ko])).toEqual([
      ["T01", 1, "reply", "인사"],
      ["T02", 1, "reply", "문의 접수"],
      ["T03", 1, "service", "P/I · 계약 진행 안내"],
      ["T04", 1, "service", "송금 안내"],
      ["T05", 1, "service", "입금 확인"],
      ["T06", 1, "service", "완납 확인"],
      ["T07", 1, "service", "출고 · 선적 대기"],
      ["T08", 1, "service", "B/L · 선명 · ETA"],
      ["T09", 1, "service", "서류 준비 · 발송 안내"],
      ["T10", 1, "reply", "감사"],
      ["T11", 1, "proposal", "차량 사진 페이지 안내"],
    ]);
    for (const s of SEED_TEMPLATES) expect(templateProblem({ ...s, variables: templateVariables(s.bodies) }), s.type_id).toBeNull();
    expect(MAX_TEMPLATE_CHARS).toBe(MAX_DRAFT_CHARS);
  });

  it("no emoji or sales talk, no promise of a file; the account only in T04 with its warning; T11's page once and its opt-out line; ERP slots only in service types", () => {
    const slots = (id: string) => templateVariables(seed(id).bodies).map((v) => v.name);
    for (const s of SEED_TEMPLATES) {
      for (const lang of ["ko", "en"] as const) {
        const b = s.bodies[lang];
        expect(b, `${s.type_id} ${lang}`).not.toMatch(/\p{Extended_Pictographic}/u);
        expect(b, `${s.type_id} ${lang}`).not.toMatch(/attach|첨부|enclosed|!|best price|최저가|special offer|특가/iu);
      }
      const vars = slots(s.type_id);
      expect(vars.includes("g9_bank"), s.type_id).toBe(s.type_id === "T04");
      expect(vars.includes("page_url"), s.type_id).toBe(s.type_id === "T11");
      if (s.purpose !== "service") expect(vars.filter((v) => VARIABLES[v]!.source === "erp"), s.type_id).toEqual([]);
      expect(vars.slice(0, 2).sort(), s.type_id).toEqual(["buyer_name", "company"]);
    }
    expect(seed("T04").bodies.en).toContain("never changes its bank details by message");
    expect(seed("T04").bodies.ko).toContain("계좌 변경을 메시지로 안내하지 않습니다");
    // kit 0.12.0 review: the opt-out line asks for an offers-only reply - the classifier reads it as a marketing
    // withdrawal; a bare STOP / 수신거부 would withdraw from every message (the buyer's contract updates too)
    expect(seed("T11").bodies.en).toMatch(/reply "no more offers"\.$/u);
    expect(seed("T11").bodies.ko).toContain("'광고 수신거부'라고 답장해 주세요");
    for (const reply of ["no more offers", "광고 수신거부"]) {
      expect(classifyMessage({ text: reply }).labels.find((h) => h.label === "other.opt_out"), reply).toMatchObject({ opt_out_scope: "marketing" });
    }
    expect(seed("T11").bodies.en).not.toMatch(/\bSTOP\b/u);
    expect(seed("T11").bodies.ko).not.toContain("'수신거부'");
    expect(slots("T08")).toEqual(expect.arrayContaining(["bl_no", "vessel", "eta", "contract_no"]));
  });

  it("render in both languages with real-shaped values: every slot filled, nothing left of {{, within 1,000 characters - also with 10 contract lines", () => {
    const ten = Array.from({ length: 10 }, (_, i) => row({ erp_vid: `V${i}`, contract_no: `G9_20261001-${i + 1}`, model: "Hyundai Grand Starex Urban Exclusive", vin_tail: `A1234${i}` }));
    for (const s of SEED_TEMPLATES) {
      for (const lang of ["ko", "en"] as const) {
        for (const rows of [[row()], ten]) {
          const text = renderTemplate(asRow(s.type_id), lang, allValues(lang, rows));
          expect(text, `${s.type_id} ${lang}`).not.toContain("{{");
          expect([...text].length, `${s.type_id} ${lang}`).toBeLessThanOrEqual(1000);
        }
      }
    }
    expect(renderTemplate(asRow("T05"), "en", allValues("en"))).toBe(
      "Hello TEST BUYER,\n\nThis is G9 AUTO TRADERS. We confirm that we have received your payment for the contract below (payment date: 2026-10-03). Thank you.\n\n" +
        "Contract No.: G9_20261001-1\nVehicle: Kia Sorento (2021)\nVIN (last 6): A12345\n\nWe will keep you updated on the next steps.",
    );
    expect(renderTemplate(asRow("T04"), "ko", allValues("ko"))).toBe(
      "TEST BUYER님, 안녕하세요. G9 AUTO TRADERS입니다.\n아래 계약의 대금을 보내실 계좌를 안내드립니다.\n\n계약 번호: G9_20261001-1\n계약 금액: KRW 30,000,000\n\n" +
        "은행: TEST BANK\n계좌번호: 000-000-000000\n예금주: G9 TEST\nSWIFT: TESTKRSE\n\n송금하실 때 송금 메모에 계약 번호를 적어 주세요.\n" +
        "G9 AUTO TRADERS는 계좌 변경을 메시지로 안내하지 않습니다. 다른 계좌로 보내 달라는 연락을 받으시면 송금하기 전에 반드시 저희에게 확인해 주세요.",
    );
    expect(renderTemplate(asRow("T03"), "en", allValues("en"))).toContain("We are proceeding with the proforma invoice (P/I) for the contract below.");
  });
});

describe("renderTemplate", () => {
  const t = { type_id: "T99", bodies: { ko: "{{a}}님 {{b}}", en: "Dear {{a}}, {{b}}{{c}}" }, variables: [
    { name: "a", source: "constant" as const, required: true, format: "text" },
    { name: "b", source: "constant" as const, required: true, format: "text" },
    { name: "c", source: "constant" as const, required: false, format: "text" },
  ] };

  it("fills each slot once, names a missing required variable (with its label), leaves an optional one empty", () => {
    expect(renderTemplate(t, "en", { a: "X", b: "Y" })).toBe("Dear X, Y");
    expect(renderTemplate(t, "en", { a: "X", b: "Y", c: "!" })).toBe("Dear X, Y!");
    expect(() => renderTemplate(t, "ko", { a: "X" })).toThrow("정형 문구에 넣을 값이 없습니다: {{b}}");
    expect(() => renderTemplate(t, "ko", { a: "", b: null })).toThrow(/\{\{a\}\}, \{\{b\}\}/u);
    expect(() => renderTemplate(asRow("T05"), "en", { ...allValues("en"), paid_date: null })).toThrow("정형 문구에 넣을 값이 없습니다: {{paid_date}} (입금일 · 완납일)");
    // a slot the variables do not list is required
    expect(() => renderTemplate({ ...t, variables: [] }, "en", { b: "Y" })).toThrow(/\{\{a\}\}/u);
  });

  it("never reads a value as a slot, refuses anything left of {{ and a text outside 1-1,000 characters", () => {
    expect(() => renderTemplate(t, "en", { a: "{{b}}", b: "Y" })).toThrow("정형 문구에 채우지 못한 자리({{)가 남았습니다 — 보내지 않습니다");
    expect(() => renderTemplate(t, "en", { a: "x".repeat(995), b: "Y" })).toThrow("메시지는 1 ~ 1,000자입니다 (지금 1,003자)");
    expect(() => renderTemplate({ ...t, bodies: { ko: "{{c}}", en: " " } }, "ko", {})).toThrow(/메시지는 1 ~ 1,000자/u);
    expect(() => renderTemplate({ ...t, bodies: { ko: "x", en: "" } }, "en", {})).toThrow("T99 에 영어 문구가 없습니다");
  });

  it("templateProblem: unknown or unlisted variables, different variables per language, an unclosed {{, invisible characters", () => {
    const base = { type_id: "T12", name_ko: "시험", purpose: "reply" as const, bodies: { ko: "{{company}}", en: "{{company}}" }, variables: templateVariables({ ko: "{{company}}", en: "" }) };
    expect(templateProblem(base)).toBeNull();
    expect(templateProblem({ ...base, bodies: { ko: "{{nope}}", en: "{{nope}}" } })).toBe("T12: 모르는 변수 {{nope}}");
    expect(templateProblem({ ...base, bodies: { ko: "{{company}} {{buyer_name}}", en: "{{company}} {{buyer_name}}" } })).toBe("T12: 변수 목록에 없는 변수 {{buyer_name}}");
    expect(templateProblem({ ...base, bodies: { ko: "{{company}}", en: "hi" } })).toBe("T12: 한국어 · 영어 문구의 변수가 다릅니다");
    expect(templateProblem({ ...base, bodies: { ko: "{{company}} {{x", en: "{{company}}" } })).toBe("T12: ko 문구에 닫히지 않은 {{ 가 있습니다");
    expect(templateProblem({ ...base, bodies: { ko: "{{company}}​", en: "{{company}}" } })).toBe("T12: ko 문구에 제어 · 보이지 않는 글자가 있습니다");
    expect(templateProblem({ ...base, type_id: "X1" })).toBe("유형 번호는 T01 같은 모양입니다");
    expect(templateProblem({ ...base, name_ko: "가".repeat(41) })).toBe("T12: 이름은 1 ~ 40자입니다");
  });
});

describe("values and their sources", () => {
  it("formats: amounts with commas (dollar cents only when there are), documents per language, the seller block", () => {
    expect([formatAmount(30_000_000, "KRW"), formatAmount(18_000.5, "USD"), formatAmount(18_000, "USD"), formatAmount(999, "KRW")]).toEqual(["30,000,000", "18,000.50", "18,000", "999"]);
    expect([formatDocKind("P/I", "ko"), formatDocKind("P/I", "en"), formatDocKind("정식 02차", "ko"), formatDocKind("정식 02차", "en"), formatDocKind("정식", "en"), formatDocKind(null, "en")]).toEqual([
      "P/I", "proforma invoice (P/I)", "정식 계약서(02차)", "sales contract (revision 02)", "sales contract", null,
    ]);
    expect(bankBlock(SELLER, "en")).toBe("Bank: TEST BANK\nAccount No.: 000-000-000000\nBeneficiary: G9 TEST\nSWIFT: TESTKRSE");
    expect(bankBlock({ ...SELLER, beneficiary: null, swift: null }, "ko")).toBe("은행: TEST BANK\n계좌번호: 000-000-000000");
    expect([bankBlock(null, "en"), bankBlock({ ...SELLER, account: null }, "en"), bankBlock({ ...SELLER, account: "none" }, "en"), bankBlock({ ...SELLER, bank: null }, "en")]).toEqual([null, null, null, null]);
  });

  it("ERP rows: vehicle values per row in order, contract values once each, amounts summed in the common currency, received / unpaid in KRW only, dates only when every row has one", () => {
    const two = [row(), row({ erp_vid: "V2", model: "Kia Carnival", year: 2022, vin_tail: "B23456", amount_krw: 20_000_000, received_krw: 0, last_paid_date: null, paid_date: "2026-10-05", doc: "P/I" })];
    expect(erpValues(two, "en").values).toEqual({
      contract_no: "G9_20261001-1", contract_date: "2026-10-01", doc_kind: "proforma invoice (P/I)", model: "Kia Sorento, Kia Carnival", year: "2021, 2022", vin_last6: "A12345, B23456",
      amount: "50,000,000", currency: "KRW", received: "10,000,000", unpaid: "40,000,000", paid_date: "2026-10-05", release_date: null,
    });
    expect(erpValues(two, "en").amounts).toEqual(["50,000,000", "10,000,000", "40,000,000"]);
    // USD when every row's document is in dollars: received and unpaid (won only) are missing
    const usd = erpValues([row({ amount_usd: 18_000.5, currency: "USD" }), row({ erp_vid: "V2", amount_usd: 2_000, currency: "USD" })], "ko").values;
    expect([usd.currency, usd.amount, usd.received, usd.unpaid]).toEqual(["USD", "20,000.50", null, null]);
    // mixed: no common currency
    expect(erpValues([row({ amount_krw: null, amount_usd: 1, currency: "USD" }), row({ erp_vid: "V2", amount_usd: null })], "en").values.currency).toBeNull();
    // kit 0.12.0 review: the document's currency decides - an EUR contract has no amount (never its won conversion as
    // KRW); dollars without a document currency are not known; a KRW document uses the won amount even with dollars
    const eur = erpValues([row({ currency: "EUR", amount_usd: 20_000 })], "en").values;
    expect([eur.currency, eur.amount]).toEqual([null, null]);
    expect([erpValues([row({ amount_usd: 20_000 })], "en").values.amount, erpValues([row({ amount_usd: 20_000, currency: "KRW" })], "en").values.amount]).toEqual([null, "30,000,000"]);
    expect(erpValues([row({ currency: "USD" })], "en").values.amount).toBeNull();
    // a row without a payment, a number or a release: that value is missing
    const lacking = erpValues([row({ last_paid_date: null }), row({ erp_vid: "V2", contract_no: null })], "en").values;
    expect([lacking.paid_date, lacking.contract_no, lacking.release_date]).toEqual([null, null, null]);
    expect(erpValues([row({ shipped: true, out_date: "2026-10-09" }), row({ erp_vid: "V2", shipped: true, out_date: "2026-10-11" })], "en").values.release_date).toBe("2026-10-11");
    // in progress without a won amount: unpaid unknown
    expect(erpValues([row({ amount_krw: null, amount_usd: null })], "en").values.unpaid).toBeNull();
  });

  it("checkContractRows: every row found, the buyer's, none terminated; T06 only paid in full, T07 only shipped", () => {
    expect(() => checkContractRows([row()], ["V1", "V9"], KZ, "T05")).toThrow("ERP 계약 줄 1개를 찾지 못했습니다");
    expect(() => checkContractRows([row({ buyer_code: "KZ.OTHER BUYER" })], ["V1"], KZ, "T05")).toThrow("이 고객의 바이어 계약이 아닌 줄이 있습니다");
    expect(() => checkContractRows([row({ status: "종결", close_kind: "terminated" })], ["V1"], KZ, "T03")).toThrow("파기된 계약 줄은 쓸 수 없습니다");
    // kit 0.12.9: a vehicle of a P/I-only document (견적) is no contract - no 계약번호 for the text
    expect(() => checkContractRows([row({ status: "견적", contract_no: null, contract_date: null, pi_no: "PI_261010-01", doc_vid: "V1" })], ["V1"], KZ, "T03")).toThrow(QUOTE_ROW_REFUSED);
    expect(QUOTE_ROW_REFUSED).toBe("견적(P/I)만 있는 줄은 쓸 수 없습니다 — ERP 에서 계약이 된 뒤 고르세요");
    expect(() => checkContractRows([row()], ["V1"], KZ, "T06")).toThrow(/완납이 아닌 계약 줄/u);
    expect(() => checkContractRows([row({ status: "완납" }), row({ erp_vid: "V2", status: "종결", close_kind: "final" })], ["V1", "V2"], KZ, "T06")).not.toThrow();
    expect(() => checkContractRows([row({ shipped: true }), row({ erp_vid: "V2" })], ["V1", "V2"], KZ, "T07")).toThrow(/출고되지 않은 계약 줄/u);
    expect(() => checkContractRows([row()], ["V1"], KZ, "T05")).not.toThrow();
    // kit 0.12.0 review: T04 송금 안내 only for a contract still owing
    expect(() => checkContractRows([row()], ["V1"], KZ, "T04")).not.toThrow();
    expect(() => checkContractRows([row({ status: "완납" })], ["V1"], KZ, "T04")).toThrow(/T04 송금 안내는 대금이 남은 계약/u);
    expect(() => checkContractRows([row({ status: "종결", close_kind: "final" })], ["V1"], KZ, "T04")).toThrow(/완납 · 종결된 계약 줄/u);
    expect(() => checkContractRows([row({ received_krw: 30_000_000 })], ["V1"], KZ, "T04")).toThrow(/완납 · 종결된 계약 줄/u);
    expect(() => checkContractRows([row({ amount_krw: null, amount_usd: 20_000 })], ["V1"], KZ, "T04")).not.toThrow();
  });

  it("checkManual: B/L ^[A-Z]{4}[0-9]{6,12}$, a vessel of ≤ 60 characters without three digits in a row, an ISO ETA; empty ones left out", () => {
    expect(checkManual({ bl_no: " ABCD123456 ", vessel: "TEST VESSEL 2", eta: "2026-11-20" })).toEqual({ ok: true, manual: { bl_no: "ABCD123456", vessel: "TEST VESSEL 2", eta: "2026-11-20" } });
    expect(checkManual({ bl_no: "", vessel: null })).toEqual({ ok: true, manual: {} });
    expect(checkManual(undefined)).toEqual({ ok: true, manual: {} });
    expect(checkManual({ bl_no: "ABC123456" })).toMatchObject({ ok: false, error: expect.stringMatching(/^B\/L 번호는/u) });
    expect(checkManual({ bl_no: "abcd123456" })).toMatchObject({ ok: false });
    expect(checkManual({ bl_no: "ABCD1234567890123" })).toMatchObject({ ok: false });
    expect(checkManual({ vessel: "TEST 123" })).toMatchObject({ ok: false, error: expect.stringMatching(/^선박 이름은/u) });
    expect(checkManual({ vessel: "V".repeat(61) })).toMatchObject({ ok: false });
    expect(checkManual({ vessel: "TEST​VESSEL" })).toMatchObject({ ok: false });
    expect(checkManual({ eta: "2026-02-30" })).toEqual({ ok: false, error: "도착 예정일(ETA)은 YYYY-MM-DD 로 적으세요" });
    expect(checkManual({ eta: "20/11/2026" })).toMatchObject({ ok: false });
    expect(checkManual({ other: "x" })).toEqual({ ok: false, error: "직접 입력할 수 없는 항목입니다: other" });
    expect(checkManual("x")).toMatchObject({ ok: false });
  });

  it("buyer_name: the ERP buyer's name; else the customer's own Telegram name once they wrote (a contact's saved name before), the WhatsApp profile name - never the stored name", async () => {
    const crm = new CrmRepository(db);
    const messages = new MessageRepository(db);
    const tg = new TelegramRepository(db);
    const importId = await erpImport();
    await db.query("INSERT INTO crm_erp_buyers (code, iso, name, phones, aliases, import_id) VALUES ($1, 'KZ', 'TEST BUYER', '{}', '[]', $2)", [KZ, importId]);
    await crm.upsertCustomer({ customer_id: "CTG-name0001", name: "Stored Name", channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    await tg.upsertTgContact({ customer_id: "CTG-name0001", tg_user_id: "7000000201", first_name: "Saved", last_name: "Contact" });
    expect(await buyerNameFor(db, "CTG-name0001", KZ)).toEqual({ name: "TEST BUYER", source: "erp" });
    expect(await buyerNameFor(db, "CTG-name0001", null)).toEqual({ name: null, source: null });
    await tg.upsertTgContact({ customer_id: "CTG-name0001", tg_user_id: "7000000201", first_name: "Aidar", last_name: "Testov" });
    await tg.touchTgInbound("CTG-name0001", "2026-10-10T00:00:00Z");
    expect(await buyerNameFor(db, "CTG-name0001", null)).toEqual({ name: "Aidar Testov", source: "profile" });
    await crm.upsertCustomer({ customer_id: "CWA-name0002", name: "Stored Name", channel: "whatsapp", phone: "+77000000002", created_at: "2026-10-01T00:00:00Z" });
    expect(await buyerNameFor(db, "CWA-name0002", null)).toEqual({ name: null, source: null });
    await messages.touchWindow("CWA-name0002", "2026-10-10T00:00:00Z", "Aliya {{x}}");
    expect(await buyerNameFor(db, "CWA-name0002", null)).toEqual({ name: null, source: null }); // never a name with {{
    await messages.touchWindow("CWA-name0002", "2026-10-10T01:00:00Z", "Aliya Profile");
    expect(await buyerNameFor(db, "CWA-name0002", null)).toEqual({ name: "Aliya Profile", source: "profile" });
    expect(await buyerNameFor(db, "C-none", null)).toEqual({ name: null, source: null });
  });

  it("the fingerprint follows the ERP values used, not the import id; the seller account when g9_bank is used; the ERP buyer's name; a vanished row", async () => {
    const a = await erpImport();
    await erpRow(a, row());
    await db.query("INSERT INTO crm_erp_buyers (code, iso, name, phones, aliases, import_id) VALUES ($1, 'KZ', 'TEST BUYER', '{}', '[]', $2)", [KZ, a]);
    await db.query("INSERT INTO crm_erp_seller (id, bank, account, account_digits) VALUES (true, 'TEST BANK', '000-000-000000', '000000000000')");
    const input = { erp_vids: ["V1"], vars: ["buyer_name", "contract_no", "g9_bank"], buyer_code: KZ };
    const fp = await templateFingerprint(db, input);
    expect(fp).toMatch(/^[0-9a-f]{64}$/u);
    expect((await contractRows(db, ["V9", "V1"])).map((r) => r.erp_vid)).toEqual(["V1"]);
    // the same values from another import: the same fingerprint
    const b = await erpImport();
    await db.query("UPDATE crm_erp_contracts SET import_id = $1", [b]);
    expect(await templateFingerprint(db, input)).toBe(fp);
    // a payment recorded: only a text with an amount received, a balance or a payment day changes (kit 0.12.0 review)
    const received = await templateFingerprint(db, { ...input, vars: ["received"] });
    await db.query("UPDATE crm_erp_contracts SET received_krw = 15000000");
    expect(await templateFingerprint(db, input)).toBe(fp);
    expect(await templateFingerprint(db, { ...input, vars: ["received"] })).not.toBe(received);
    await db.query("UPDATE crm_erp_contracts SET contract_no = 'G9_20261001-2'");
    const paid = await templateFingerprint(db, input);
    expect(paid).not.toBe(fp);
    // the seller account (only when g9_bank is used)
    await db.query("UPDATE crm_erp_seller SET account = '1111-222-333333', account_digits = '1111222333333'");
    expect(await templateFingerprint(db, input)).not.toBe(paid);
    expect(await templateFingerprint(db, { ...input, vars: ["contract_no"] })).toBe(await templateFingerprint(db, { ...input, vars: ["contract_no"] }));
    const noBank = await templateFingerprint(db, { ...input, vars: ["contract_no"] });
    await db.query("UPDATE crm_erp_seller SET account = '000-000-000000', account_digits = '000000000000'");
    expect(await templateFingerprint(db, { ...input, vars: ["contract_no"] })).toBe(noBank);
    // the buyer's ERP name
    const named = await templateFingerprint(db, input);
    await db.query("UPDATE crm_erp_buyers SET name = 'TEST BUYER LLC'");
    expect(await templateFingerprint(db, input)).not.toBe(named);
    // the row gone
    const before = await templateFingerprint(db, { ...input, vars: ["contract_no"] });
    await db.query("DELETE FROM crm_erp_contracts");
    expect(await templateFingerprint(db, { ...input, vars: ["contract_no"] })).not.toBe(before);
  });
});

describe("the register (crm_templates)", () => {
  it("seeds the v1 rows once (proposed), approves the newest proposed version (the older active one retired), retires, keeps one active version per type", async () => {
    const repo = new TemplateRepository(db);
    expect(await repo.seed("2026-10-17T00:00:00Z")).toHaveLength(11);
    expect(await repo.seed()).toEqual([]);
    expect(await repo.counts()).toEqual({ active: 0, proposed: 11 });
    expect(await repo.active()).toEqual([]);
    expect(await repo.approve("T01", "Owner Test", "2026-10-17T01:00:00Z")).toEqual([{ type_id: "T01", version: 1, retired: null }]);
    expect(await repo.get("T01", 1)).toMatchObject({ status: "active", decided_by: "Owner Test", decided_at: "2026-10-17T01:00:00.000Z", purpose: "reply", name_ko: "인사" });
    await expect(repo.approve("T01", "Owner Test")).rejects.toThrow("승인할 정형 문구(승인 대기)가 없습니다 — T01");
    expect((await repo.approve("all", "Owner Test")).map((d) => d.type_id)).toEqual(["T02", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10", "T11"]);
    expect(await repo.counts()).toEqual({ active: 11, proposed: 0 });
    // a v2 of T03 (a later kit): approved, v1 retired
    const v2 = { ...seed("T03").bodies, en: seed("T03").bodies.en.replace("If you have any questions", "For any questions") };
    await db.query("INSERT INTO crm_templates (type_id, version, status, purpose, name_ko, bodies, variables) VALUES ('T03', 2, 'proposed', 'service', 'P/I · 계약 진행 안내', $1, $2)", [
      JSON.stringify(v2), JSON.stringify(templateVariables(v2)),
    ]);
    expect(await repo.counts()).toEqual({ active: 11, proposed: 1 });
    expect(await repo.approve("T03", "Owner Test")).toEqual([{ type_id: "T03", version: 2, retired: 1 }]);
    expect((await repo.list()).filter((t) => t.type_id === "T03").map((t) => [t.version, t.status])).toEqual([[2, "active"]]);
    expect((await repo.list({ all: true })).filter((t) => t.type_id === "T03").map((t) => [t.version, t.status])).toEqual([[1, "retired"], [2, "active"]]);
    // one active version per type, whatever writes it
    await expect(db.query("UPDATE crm_templates SET status = 'active' WHERE type_id = 'T03' AND version = 1")).rejects.toThrow();
    expect(await repo.retire("T05", "Owner Test")).toEqual({ type_id: "T05", version: 1 });
    await expect(repo.retire("T05", "Owner Test")).rejects.toThrow("사용 중인 판이 없습니다 — T05");
    // kit 0.12.0 review: a retired type comes back with approve (its newest retired version), "all" leaves it out
    await expect(repo.approve("all", "Owner Test")).rejects.toThrow("승인할 정형 문구(승인 대기)가 없습니다");
    expect(await repo.approve("T05", "Owner Test", "2026-10-17T02:00:00Z")).toEqual([{ type_id: "T05", version: 1, retired: null, restored: true }]);
    expect(await repo.get("T05", 1)).toMatchObject({ status: "active", decided_by: "Owner Test" });
    await expect(repo.approve("T05", "Owner Test")).rejects.toThrow("승인할 정형 문구(승인 대기)가 없습니다 — T05");
    expect(await repo.retire("T05", "Owner Test")).toEqual({ type_id: "T05", version: 1 });
    await expect(repo.approve("T1", "x")).rejects.toThrow(TemplateError);
    await expect(repo.approve("T01", " ")).rejects.toThrow("승인자 이름을 적으세요 (--by, 80자까지)");
    // a broken proposed version is never approved
    await db.query("INSERT INTO crm_templates (type_id, version, status, purpose, name_ko, bodies, variables) VALUES ('T10', 2, 'proposed', 'reply', '감사', $1, '[]')", [JSON.stringify({ ko: "{{nope}}", en: "{{nope}}" })]);
    await expect(repo.approve("T10", "Owner Test")).rejects.toThrow("승인할 수 없습니다 — T10: 모르는 변수 {{nope}}");
    expect((await repo.get("T10", 1))!.status).toBe("active");
  });

  it("crm templates seed | list | approve | retire (Korean output; bad input exits 2 with the reason)", async () => {
    const out: string[] = [];
    const deps = { openDb: async () => ({ ...db, close: async () => {} }), out: (l: string) => void out.push(l), now: () => new Date("2026-10-17T03:00:00Z") };
    expect(await templatesCommand("seed", [], {}, deps)).toBe(0);
    expect(out).toEqual([
      "정형 문구 시드: 새로 넣음 T01 v1, T02 v1, T03 v1, T04 v1, T05 v1, T06 v1, T07 v1, T08 v1, T09 v1, T10 v1, T11 v1 — 승인 대기 (문구를 읽고 sudo g9crm templates approve <T01|all>)",
      "정형 문구: 사용 중 0종 · 승인 대기 11종",
    ]);
    out.length = 0;
    expect(await templatesCommand("seed", [], {}, deps)).toBe(0);
    expect(out[0]).toBe("정형 문구 시드: 이미 있음 — 새로 넣은 것 없음");
    out.length = 0;
    expect(await templatesCommand("list", [], { brief: true }, deps)).toBe(0);
    expect(out).toEqual(["정형 문구: 사용 중 0종 · 승인 대기 11종"]);
    out.length = 0;
    expect(await templatesCommand("list", [], {}, deps)).toBe(0);
    expect(out.slice(0, 4)).toEqual(["정형 문구: 사용 중 0종 · 승인 대기 11종", "T01 v1 · 인사 · 답장 · 승인 대기", "  변수: buyer_name(바이어 이름), company(회사 이름)", "  [ko]"]);
    expect(out).toContain('    If you would rather not receive vehicle offers like this, please reply "no more offers".');
    out.length = 0;
    expect(await templatesCommand("approve", ["all"], { by: "Owner Test" }, deps)).toBe(0);
    expect(out.at(-1)).toBe("정형 문구: 사용 중 11종 · 승인 대기 0종");
    out.length = 0;
    expect(await templatesCommand("retire", ["T09"], { by: "Owner Test" }, deps)).toBe(0);
    expect(out).toEqual(["사용 중지: T09 v1 — 지난 판 (이미 만든 초안의 문구는 그대로 · 다시 쓰려면 sudo g9crm templates approve T09)", "정형 문구: 사용 중 10종 · 승인 대기 0종 · 사용 중지 1종"]);
    out.length = 0;
    await templatesCommand("list", [], { all: true }, deps);
    expect(out).toContain("T09 v1 · 서류 준비 · 발송 안내 · 서비스 · 지난 판 (결정 Owner Test · 2026-10-17 12:00 KST)");
    expect(out).toContain("T01 v1 · 인사 · 답장 · 사용 중 (승인 Owner Test · 2026-10-17 12:00 KST)");
    // kit 0.12.0 review (OPERATIONS-2): every type retired is told apart from none seeded - the summary counts them, the
    // list names them and how one comes back, `approve all` points to the one-by-one restore, and approve <Txx> restores
    for (const t of ["T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "T10", "T11"]) await templatesCommand("retire", [t], { by: "Owner Test" }, deps);
    out.length = 0;
    expect(await templatesCommand("list", [], {}, deps)).toBe(0);
    expect(out).toEqual([
      "정형 문구: 사용 중 0종 · 승인 대기 0종 · 사용 중지 11종",
      "사용 중지: T01, T02, T03, T04, T05, T06, T07, T08, T09, T10, T11 — 다시 쓰려면 sudo g9crm templates approve <유형> (예: T01, 하나씩 · 지난 판 보기: sudo g9crm templates list --all)",
    ]);
    out.length = 0;
    expect(await templatesCommand("seed", [], {}, deps)).toBe(0);
    expect(out).toEqual(["정형 문구 시드: 이미 있음 — 새로 넣은 것 없음", "정형 문구: 사용 중 0종 · 승인 대기 0종 · 사용 중지 11종"]);
    await expect(templatesCommand("approve", ["all"], { by: "Owner Test" }, deps)).rejects.toThrow(
      "승인할 정형 문구(승인 대기)가 없습니다 — 사용 중지한 유형(T01, T02, T03, T04, T05, T06, T07, T08, T09, T10, T11)은 하나씩 다시 씁니다: sudo g9crm templates approve T01",
    );
    out.length = 0;
    expect(await templatesCommand("approve", ["T04"], { by: "Owner Test" }, deps)).toBe(0);
    expect(out).toEqual(["다시 씀: T04 v1 — 사용 중 (사용 중지했던 판)", "정형 문구: 사용 중 1종 · 승인 대기 0종 · 사용 중지 10종"]);
    out.length = 0;
    expect(await templatesCommand("list", [], { brief: true }, deps)).toBe(0);
    expect(out).toEqual(["정형 문구: 사용 중 1종 · 승인 대기 0종 · 사용 중지 10종"]);
    for (const [sub, args, values, error] of [
      [undefined, [], {}, /templates 다음에 seed · list · approve · retire/u],
      ["approve", [], { by: "x" }, /유형 하나를 적으세요/u],
      ["approve", ["T01"], {}, /승인자 이름을 적으세요/u],
      ["list", ["T01"], {}, /유형을 받지 않습니다/u],
    ] as const) {
      await expect(templatesCommand(sub, args, values, deps)).rejects.toThrow(error);
    }
  });

  it("through main(): seed, list --brief, approve all --by, retire; bad input exits 2 with the Korean reason", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-templates-"));
    const out: string[] = [];
    const err: string[] = [];
    const saved = { log: console.log, error: console.error };
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    console.error = (...a: unknown[]) => void err.push(a.join(" "));
    try {
      const db = join(dir, "db");
      expect(await main(["--pglite", db, "templates", "seed"], {})).toBe(0);
      expect(await main(["--pglite", db, "templates", "list", "--brief"], {})).toBe(0);
      expect(out.at(-1)).toBe("정형 문구: 사용 중 0종 · 승인 대기 11종");
      expect(await main(["--pglite", db, "templates", "approve", "all"], {})).toBe(2);
      expect(err.at(-1)).toBe("crm: 승인자 이름을 적으세요 (--by, 80자까지)");
      expect(await main(["--pglite", db, "templates", "approve", "all", "--by", "Owner Test"], {})).toBe(0);
      expect(await main(["--pglite", db, "templates", "retire", "T11", "--by", "Owner Test"], {})).toBe(0);
      expect(await main(["--pglite", db, "templates", "list", "--brief"], {})).toBe(0);
      expect(out.at(-1)).toBe("정형 문구: 사용 중 10종 · 승인 대기 0종 · 사용 중지 1종");
      expect(await main(["--pglite", db, "templates", "retire", "T11", "--by", "Owner Test"], {})).toBe(2);
      expect(err.at(-1)).toBe("crm: 사용 중인 판이 없습니다 — T11");
      // kit 0.12.0 review (OPERATIONS-2 · 3): a retired type comes back with approve <Txx>; g9crm hands the typed name on
      // as --by=<name>, so a name starting with '-' reaches crm (as a separate argument parseArgs refuses it in English)
      expect(await main(["--pglite", db, "templates", "approve", "T11", "--by", "-Kim"], {})).toBe(2);
      expect(err.at(-1)).toContain("--by");
      expect(await main(["--pglite", db, "templates", "approve", "T11", "--by=-Kim"], {})).toBe(0);
      expect(out.slice(-2)).toEqual(["다시 씀: T11 v1 — 사용 중 (사용 중지했던 판)", "정형 문구: 사용 중 11종 · 승인 대기 0종"]);
      expect(await main(["--pglite", db, "templates"], {})).toBe(2);
    } finally {
      console.log = saved.log;
      console.error = saved.error;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
