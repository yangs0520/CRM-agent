/**
 * The ERP day-close ledger (kit 0.10.0, docs/BUYER_LINK_REVIEW.md §4.3, Q89 · Q90) and its import into the read-only
 * mirror: every rule of the parser (kit spec §5) on synthetic ledgers - envelope or bare state, standard and legacy
 * buyer codes, codes found only on contracts, status and closing through ctRef, shipped vehicles and stock bands in KST,
 * P/I and 정식 documents, the VIN's last 6, phones written with their country code, the last payment of uncut 입금
 * vouchers - and the import: one transaction, the mirror replaced as a whole, failures recorded once, and none of what
 * the CRM must not hold (plate numbers, purchasing staff, memos, notes, vendors, costs, voucher amounts and accounts,
 * the full VIN) in any table or in the extract. Synthetic data only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErpBuyerRepository, ErpImportError, type ErpImportMeta } from "../src/erp/buyers.js";
import {
  ageBand,
  contractDoc,
  DEFAULT_AGE_BANDS,
  ErpLedgerError,
  krwAmount,
  kstDay,
  ledgerDate,
  ledgerPhones,
  parseBuyerCode,
  parseErpLedger,
  stockDays,
  usdAmount,
  vinTail,
  type ErpContract,
} from "../src/erp/ledger.js";
import type { Db } from "../src/storage/index.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { LEDGER_SECRETS, ledgerFile, SYNTHETIC_LEDGER } from "./helpers/drive-mock.js";

/** 12:00 KST on the close day. */
const NOW = new Date("2026-10-15T03:00:00Z");
const META: ErpImportMeta = {
  source: "drive",
  file_id: "fileTest0001",
  file_name: "재고관리대장_원장_마감_20261015.json",
  close_date: "2026-10-15",
  md5: "0123456789abcdef0123456789abcdef",
  modified_at: "2026-10-15T08:59:00Z",
  at: NOW.toISOString(),
};

/** A ledger exercising every rule; the comments give what the CRM must make of each row. */
const RULES = {
  customers: [
    {
      id: "c1", code: "KZ.TEST BUYER", iso: "KZ", name: "Test Buyer", phone: "+7 700 000 0001", email: "kz.buyer@example.com",
      messenger: "WhatsApp +7 700 000 0002 · @kz_test_buyer", memo: "MEMO-SENTINEL", aliases: ["KZ.TEST BUYER OLD", "KZ.TEST BUYER", " KZ.TEST BUYER OLD "],
      legacy: false, createdAt: "2025-01-02",
    },
    // ISO and name from the standard code; the 00 prefix is a country code
    { id: "c2", code: "AE.EXAMPLE TRADING", iso: "", name: "", phone: "00971 50 000 0001", email: "", messenger: "" },
    // legacy code; a number without a country code is kept as written but not matchable
    { id: "c3", code: "테스트상사", name: "테스트 상사", phone: "010-0000-0001", messenger: "+82 10-0000-0001", legacy: true },
    { id: "c4", code: "", name: "no code" },
    { id: "c5", code: "KZ.TEST BUYER", name: "the same code again" },
  ],
  vehicles: [
    // sold, paid, shipped with an out date: 완납, no stock days; 정식 2nd revision
    {
      id: "v1", status: "판매완료", customer: "KZ.TEST BUYER", contractDate: "2026-09-01", contractNo: "G9_20260901-1", model: "기아 쏘렌토", year: 2021,
      vin: "TESTVIN0000A12345", salesKrw: 25_000_000, salesUsd: 18_000.5, received: 25_000_000, paidDate: "2026-09-20", inDate: "2026-08-20",
      outDate: "2026-10-01", outStatus: "출고완료", ctDoc: { type: "contract", rev: 2 }, carNo: "12가3456", buyer: "PURCHASER-KIM-SENTINEL",
      note: "NOTE-SENTINEL", bidPrice: 31_415_926, fee: 2_718_281,
    },
    // contracted, P/I, in stock since 08-01: 75 days on 10-15 → bad; amounts as text
    {
      id: "v2", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-09-10", contractNo: "", model: "현대 투싼", year: "2020",
      vin: "abc-12", salesKrw: "30,000,000", received: "5,000,000", inDate: "2026-08-01", outStatus: "입고요청", ctDoc: { type: "PI" }, carNo: "34나5678",
    },
    // closed through the vehicle its contract is under (ctRef → v4, terminated); 35 days → watch; bad amounts
    {
      id: "v3", status: "계약완료", customer: "AE.EXAMPLE TRADING", contractDate: "2026-10-01", contractNo: "G9_20261001-2", salesKrw: -5, salesUsd: "x",
      received: -1, inDate: "2026-09-10", outStatus: "출고요청", ctRef: "v4",
    },
    // its own close: terminated → 종결 although 판매완료; not shipped: 44 days → long
    {
      id: "v4", status: "판매완료", customer: "AE.EXAMPLE TRADING", contractDate: "2026-09-15", contractNo: "G9_20260915-1", model: "기아 K5", year: 2018,
      vin: "TESTVIN0000D00004", salesKrw: 12_000_000, salesUsd: 8_999.999, received: 12_000_000, paidDate: "2026-09-30", inDate: "2026-09-01",
      outStatus: "입고요청", ctClose: { kind: "terminated", date: "2026-10-02" },
    },
    // stock, not a contract (even with a contract date), and contracted without a date: neither is a contract
    { id: "v5", status: "미판매", customer: "KZ.TEST BUYER", contractDate: "2026-10-01", carNo: "56다7890", vin: "TESTVIN0000C00001" },
    { id: "v6", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "" },
    // a code that is only on a contract (standard); shipped by its status without an out date
    {
      id: "v7", status: "계약완료", customer: "UZ.CONTRACT ONLY", contractDate: "2026-10-10", contractNo: "G9_20261010-1", model: "쉐보레 스파크", year: 2017,
      vin: "TESTVIN0000E00007", salesKrw: 5_000_000, received: 5_000_000, inDate: "2026-09-30", outStatus: "출고완료",
    },
    // a legacy code only on a contract; closed (final); 정식 without a revision; no in date
    { id: "v8", status: "계약완료", customer: "legacy buyer 7", contractDate: "2026-08-15", ctClose: { kind: "final" }, ctDoc: { type: "contract" } },
    // left out: no buyer code, a repeated id, no id
    { id: "v9", status: "판매완료", customer: "", contractDate: "2026-09-02" },
    { id: "v1", status: "판매완료", customer: "KZ.TEST BUYER", contractDate: "2026-09-03" },
    // another close kind: 종결 without a close_kind; dates written as 2026.10.05 and 20260905; 40 days → long
    {
      id: "v11", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026.10.05", contractNo: "G9_20261005-1", model: "기아 모닝", year: 2022,
      vin: "TESTVIN0000F00011", salesKrw: 8_000_000, salesUsd: 6_000, inDate: "20260905", ctClose: { kind: "other" },
    },
    { status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-09-04" },
  ],
  vouchers: [
    { id: "p1", type: "입금", vid: "v1", date: "2026-09-05", amount: 13_579_246, account: "ACCOUNT-SENTINEL", method: "송금" },
    { id: "p2", type: "입금", vid: "v1", date: "2026-09-20", amount: 11_420_754, account: "ACCOUNT-SENTINEL" },
    // a cut voucher and a 출금 never count
    { id: "p3", type: "입금", vid: "v1", date: "2026-09-25", amount: 1, cut: true },
    { id: "p4", type: "출금", vid: "v1", date: "2026-09-28", amount: 2 },
    // an ISO time with a zone: its KST date (2026-09-13 00:30 KST)
    { id: "p5", type: "입금", vid: "v2", date: "2026-09-12T15:30:00Z", amount: 5_000_000 },
    { id: "p6", type: "원가", vid: "v1", date: "2026-08-20", amount: 31_415_926, vendor: "VENDOR-SENTINEL" },
  ],
  settings: { ageBands: { watch: 30, long: 40, bad: 60 } },
};

/** The contracts the CRM must make of RULES (vehicle order). */
const CONTRACTS: ErpContract[] = [
  {
    erp_vid: "v1", buyer_code: "KZ.TEST BUYER", contract_no: "G9_20260901-1", contract_date: "2026-09-01", model: "기아 쏘렌토", year: 2021, vin_tail: "A12345",
    amount_krw: 25_000_000, amount_usd: 18_000.5, received_krw: 25_000_000, last_paid_date: "2026-09-20", status: "완납", close_kind: null, paid_date: "2026-09-20",
    in_date: "2026-08-20", out_date: "2026-10-01", shipped: true, doc: "정식 02차", stock_days: null, band: null,
  },
  {
    erp_vid: "v2", buyer_code: "KZ.TEST BUYER", contract_no: null, contract_date: "2026-09-10", model: "현대 투싼", year: 2020, vin_tail: "ABC12",
    amount_krw: 30_000_000, amount_usd: null, received_krw: 5_000_000, last_paid_date: "2026-09-13", status: "진행", close_kind: null, paid_date: null,
    in_date: "2026-08-01", out_date: null, shipped: false, doc: "P/I", stock_days: 75, band: "bad",
  },
  {
    erp_vid: "v3", buyer_code: "AE.EXAMPLE TRADING", contract_no: "G9_20261001-2", contract_date: "2026-10-01", model: null, year: null, vin_tail: null,
    amount_krw: null, amount_usd: null, received_krw: 0, last_paid_date: null, status: "종결", close_kind: "terminated", paid_date: null,
    in_date: "2026-09-10", out_date: null, shipped: false, doc: null, stock_days: 35, band: "watch",
  },
  {
    erp_vid: "v4", buyer_code: "AE.EXAMPLE TRADING", contract_no: "G9_20260915-1", contract_date: "2026-09-15", model: "기아 K5", year: 2018, vin_tail: "D00004",
    amount_krw: 12_000_000, amount_usd: 9_000, received_krw: 12_000_000, last_paid_date: null, status: "종결", close_kind: "terminated", paid_date: "2026-09-30",
    in_date: "2026-09-01", out_date: null, shipped: false, doc: null, stock_days: 44, band: "long",
  },
  {
    erp_vid: "v7", buyer_code: "UZ.CONTRACT ONLY", contract_no: "G9_20261010-1", contract_date: "2026-10-10", model: "쉐보레 스파크", year: 2017, vin_tail: "E00007",
    amount_krw: 5_000_000, amount_usd: null, received_krw: 5_000_000, last_paid_date: null, status: "진행", close_kind: null, paid_date: null,
    in_date: "2026-09-30", out_date: null, shipped: true, doc: null, stock_days: null, band: null,
  },
  {
    erp_vid: "v8", buyer_code: "legacy buyer 7", contract_no: null, contract_date: "2026-08-15", model: null, year: null, vin_tail: null,
    amount_krw: null, amount_usd: null, received_krw: 0, last_paid_date: null, status: "종결", close_kind: "final", paid_date: null,
    in_date: null, out_date: null, shipped: false, doc: "정식", stock_days: null, band: null,
  },
  {
    erp_vid: "v11", buyer_code: "KZ.TEST BUYER", contract_no: "G9_20261005-1", contract_date: "2026-10-05", model: "기아 모닝", year: 2022, vin_tail: "F00011",
    amount_krw: 8_000_000, amount_usd: 6_000, received_krw: 0, last_paid_date: null, status: "종결", close_kind: null, paid_date: null,
    in_date: "2026-09-05", out_date: null, shipped: false, doc: null, stock_days: 40, band: "long",
  },
];

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
});
afterAll(async () => db?.close());

describe("ledger rules (kit spec §5)", () => {
  it("reads buyers: standard and legacy codes, codes only on contracts, phones with their country code, aliases", () => {
    const x = parseErpLedger(ledgerFile(RULES), { now: NOW });
    expect(x.buyers).toEqual([
      {
        code: "KZ.TEST BUYER", iso: "KZ", name: "Test Buyer", phone: "+7 700 000 0001", messenger: "WhatsApp +7 700 000 0002 · @kz_test_buyer",
        email: "kz.buyer@example.com", phones: ["77000000001", "77000000002"], aliases: ["KZ.TEST BUYER OLD"], legacy: false,
      },
      { code: "AE.EXAMPLE TRADING", iso: "AE", name: "EXAMPLE TRADING", phone: "00971 50 000 0001", messenger: null, email: null, phones: ["971500000001"], aliases: [], legacy: false },
      { code: "테스트상사", iso: null, name: "테스트 상사", phone: "010-0000-0001", messenger: "+82 10-0000-0001", email: null, phones: ["821000000001"], aliases: [], legacy: true },
      { code: "UZ.CONTRACT ONLY", iso: "UZ", name: "CONTRACT ONLY", phone: null, messenger: null, email: null, phones: [], aliases: [], legacy: false },
      { code: "legacy buyer 7", iso: null, name: "legacy buyer 7", phone: null, messenger: null, email: null, phones: [], aliases: [], legacy: true },
    ]);
    expect(x.exported_at).toBe("2026-10-15T09:00:00.000Z");
    expect(x.age_bands).toEqual({ watch: 30, long: 40, bad: 60 });
    // rows left out are counted, never shown
    expect(x.warning).toBe("건너뛴 계약 3건(번호 없음 1 · 바이어 코드 없음 1 · 번호 중복 1) · 코드 없는 바이어 1건 제외 · 중복 바이어 코드 1건 제외(처음 것만)");
  });

  it("reads contracts: status and closing (own or ctRef), shipped, stock days and band (KST), document, VIN last 6, amounts, last payment", () => {
    expect(parseErpLedger(ledgerFile(RULES), { now: NOW }).contracts).toEqual(CONTRACTS);
  });

  it("counts stock days to the KST import day and uses the ledger's bands", () => {
    // 2026-10-15 15:30 UTC is already 10-16 in Korea: one day more
    const late = parseErpLedger(ledgerFile(RULES), { now: new Date("2026-10-15T15:30:00Z") }).contracts;
    expect(late.filter((c) => c.stock_days !== null).map((c) => [c.erp_vid, c.stock_days])).toEqual([["v2", 76], ["v3", 36], ["v4", 45], ["v11", 41]]);
    const custom = parseErpLedger(ledgerFile({ ...RULES, settings: { ageBands: { watch: 10, long: 36, bad: 76 } } }), { now: NOW });
    expect(custom.age_bands).toEqual({ watch: 10, long: 36, bad: 76 });
    expect(custom.contracts.filter((c) => c.band).map((c) => [c.erp_vid, c.band])).toEqual([["v2", "long"], ["v3", "watch"], ["v4", "long"], ["v11", "long"]]);
    // a band that is not a whole number of days keeps its default
    const odd = parseErpLedger(ledgerFile({ ...RULES, settings: { ageBands: { watch: "x", long: 0, bad: 99_999 } } }), { now: NOW });
    expect(odd.age_bands).toEqual(DEFAULT_AGE_BANDS);
    expect(parseErpLedger(ledgerFile({ ...RULES, settings: undefined }), { now: NOW }).age_bands).toEqual(DEFAULT_AGE_BANDS);
  });

  it("takes a bare state, a BOM and another version (with a warning); refuses what is not a ledger", () => {
    const bare = parseErpLedger(JSON.stringify(RULES), { now: NOW });
    expect(bare.exported_at).toBeNull();
    expect(bare.contracts).toEqual(CONTRACTS);
    expect(parseErpLedger(`﻿${ledgerFile(RULES)}`, { now: NOW }).contracts).toHaveLength(7);
    expect(parseErpLedger(Buffer.from(ledgerFile(RULES)), { now: NOW }).buyers).toHaveLength(5);
    const v3 = parseErpLedger(ledgerFile(SYNTHETIC_LEDGER, { version: 3 }), { now: NOW });
    expect(v3.warning).toBe("원장 형식 버전 3 — 버전 2 로 읽었습니다");
    expect(v3.contracts).toHaveLength(2);
    const noVersion = JSON.parse(ledgerFile(SYNTHETIC_LEDGER)) as Record<string, unknown>;
    delete noVersion.version;
    expect(parseErpLedger(JSON.stringify(noVersion), { now: NOW }).warning).toBe("원장 형식 버전 없음 — 버전 2 로 읽었습니다");

    const refused = (text: string, message: RegExp) => {
      let caught: unknown;
      try {
        parseErpLedger(text, { now: NOW });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ErpLedgerError);
      expect((caught as Error).message).toMatch(message);
      // a refusal names fields, never a value of the file
      for (const s of LEDGER_SECRETS) expect((caught as Error).message).not.toContain(s);
    };
    refused("{broken", /JSON 이 아닙니다/u);
    refused("[]", /JSON 객체가 아님/u);
    refused(ledgerFile(SYNTHETIC_LEDGER, { app: "other-app" }), /ERP 원장 파일이 아닙니다 \(app 이 g9-ledger 가 아님\)/u);
    refused(JSON.stringify({ customers: [] }), /ERP 원장 파일이 아닙니다/u);
    refused(JSON.stringify({ app: "g9-ledger", version: 2 }), /state 가 없습니다/u);
    refused(JSON.stringify({ app: "g9-ledger", version: 2, state: { vehicles: [] } }), /vehicles · vouchers/u);
    // an empty ledger would empty the mirror
    refused(JSON.stringify({ app: "g9-ledger", version: 2, state: { vehicles: [], vouchers: [], customers: [] } }), /비어 있습니다/u);
  });

  it("phones: only numbers written with + or 00, 8-15 digits, in order, no repeats", () => {
    expect(
      ledgerPhones(
        "+7 700 000 0001",
        "00971 50 000 0001 / +7 700 000 0001",
        "010-0000-0001",
        "WhatsApp: +82 10-0000-0001, (+7) 700-000-00-03",
        "tel:+7 700",
        "＋７ ７００ ０００ ０００４",
        "t.me/+77000000005",
        "8 700 000 0006",
        "+7 700 000 0001 000 000 000",
        null,
        12345678,
      ),
    ).toEqual(["77000000001", "971500000001", "821000000001", "77000000003", "77000000004", "77000000005"]);
  });

  it("codes, documents, VIN tails, dates and amounts", () => {
    expect(parseBuyerCode("KZ.TEST BUYER")).toEqual({ iso: "KZ", name: "TEST BUYER" });
    expect(parseBuyerCode("AE.EXAMPLE TRADING L.L.C")).toEqual({ iso: "AE", name: "EXAMPLE TRADING L.L.C" });
    expect(parseBuyerCode("kz.test buyer")).toBeNull();
    expect(parseBuyerCode("테스트상사")).toBeNull();
    expect(parseBuyerCode("KZ.Test Buyer")).toBeNull();

    expect(contractDoc({ type: "PI", rev: 0 })).toBe("P/I");
    expect(contractDoc({ type: "p/i" })).toBe("P/I");
    expect(contractDoc({ type: "contract", rev: 1 })).toBe("정식 01차");
    expect(contractDoc({ type: "정식", rev: "12" })).toBe("정식 12차");
    expect(contractDoc({ type: "contract" })).toBe("정식");
    expect(contractDoc({ type: "" })).toBeNull();
    expect(contractDoc(null)).toBeNull();

    expect(vinTail("TESTVIN0000A12345")).toBe("A12345");
    expect(vinTail("abc-12")).toBe("ABC12");
    expect(vinTail("  ")).toBeNull();
    expect(vinTail(12345)).toBeNull();

    expect(ledgerDate("2026-10-15")).toBe("2026-10-15");
    expect(ledgerDate("2026.10.5")).toBe("2026-10-05");
    expect(ledgerDate("2026/10/05")).toBe("2026-10-05");
    expect(ledgerDate("20261015")).toBe("2026-10-15");
    expect(ledgerDate("2026-10-15 09:30")).toBe("2026-10-15");
    expect(ledgerDate("2026-10-15T15:30:00Z")).toBe("2026-10-16");
    expect(ledgerDate("2026-10-15T23:30:00+09:00")).toBe("2026-10-15");
    expect(ledgerDate("2026-02-30")).toBeNull();
    expect(ledgerDate("15/10/2026")).toBeNull();
    expect(ledgerDate(20261015)).toBeNull();
    expect(kstDay(new Date("2026-10-15T14:59:59Z"))).toBe("2026-10-15");
    expect(kstDay(new Date("2026-10-15T15:00:00Z"))).toBe("2026-10-16");

    expect(krwAmount("12,345,000")).toBe(12_345_000);
    expect(krwAmount("₩ 1,000")).toBe(1_000);
    expect(krwAmount(1234.6)).toBe(1235);
    expect(krwAmount(-1)).toBeNull();
    expect(krwAmount(Number.NaN)).toBeNull();
    expect(krwAmount(Number.POSITIVE_INFINITY)).toBeNull();
    expect(krwAmount("abc")).toBeNull();
    expect(krwAmount(1e20)).toBeNull();
    expect(usdAmount(12_345.678)).toBe(12_345.68);
    expect(usdAmount("18,000.5")).toBe(18_000.5);
    expect(usdAmount(1e12)).toBeNull();
    expect(usdAmount(-0.5)).toBeNull();

    expect(stockDays({ in_date: "2026-10-01", out_date: "2026-10-11", shipped: true }, "2026-10-15")).toBe(10);
    expect(stockDays({ in_date: "2026-10-01", out_date: null, shipped: true }, "2026-10-15")).toBe(14);
    expect(stockDays({ in_date: "2026-10-20", out_date: null, shipped: false }, "2026-10-15")).toBeNull();
    expect(stockDays({ in_date: null, out_date: null, shipped: false }, "2026-10-15")).toBeNull();
    expect([0, 29, 30, 39, 40, 59, 60, 400].map((d) => ageBand(d))).toEqual(["normal", "normal", "watch", "watch", "long", "long", "bad", "bad"]);
  });
});

/** Every value of every row of every table in the database, as JSON text. */
async function everyRow(): Promise<Array<{ table: string; json: string }>> {
  const { rows: tables } = await db.query<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1");
  const out: Array<{ table: string; json: string }> = [];
  for (const { t } of tables) {
    const { rows } = await db.query<{ j: string }>(`SELECT row_to_json(x)::text AS j FROM "${t}" x`);
    for (const r of rows) out.push({ table: t, json: r.j });
  }
  return out;
}

describe("import into the mirror (migration 011)", () => {
  it("keeps nothing the CRM must not hold: no plate number, staff, memo, note, vendor, cost, voucher amount or account, full VIN", async () => {
    const extract = parseErpLedger(ledgerFile(RULES), { now: NOW });
    const text = JSON.stringify(extract);
    for (const s of LEDGER_SECRETS) expect(text).not.toContain(s);
    await new ErpBuyerRepository(db).importExtract(extract, META);
    const rows = await everyRow();
    // only the mirror and the migration list hold rows - and every one of them is searched
    expect([...new Set(rows.map((r) => r.table))].sort()).toEqual(["crm_erp_buyers", "crm_erp_contracts", "crm_erp_imports", "crm_schema_migrations"]);
    expect(rows.filter((r) => r.table === "crm_erp_buyers")).toHaveLength(5);
    expect(rows.filter((r) => r.table === "crm_erp_contracts")).toHaveLength(7);
    for (const r of rows) for (const s of LEDGER_SECRETS) expect(r.json, `${r.table} holds ${s}`).not.toContain(s);
    // the columns are exactly those of migration 011 - no carNo, buyer, memo, note, cost or voucher column exists
    const { rows: cols } = await db.query<{ c: string }>(
      "SELECT column_name AS c FROM information_schema.columns WHERE table_name IN ('crm_erp_buyers', 'crm_erp_contracts') ORDER BY 1",
    );
    for (const c of cols.map((x) => x.c)) expect(c).not.toMatch(/car_?no|plate|memo|note|cost|margin|vendor|voucher|account|^vin$|purchas/iu);
  });

  it("writes buyers and contracts as the extract has them (stock days are not stored)", async () => {
    const extract = parseErpLedger(ledgerFile(RULES), { now: NOW });
    expect(await new ErpBuyerRepository(db).importExtract(extract, META)).toEqual({ import_id: "1", buyers: 5, contracts: 7 });
    const { rows: buyers } = await db.query<{ code: string; iso: string | null; name: string; phones: string[]; aliases: unknown; legacy: boolean; import_id: string }>(
      "SELECT code, iso, name, phones, aliases, legacy, import_id::text AS import_id FROM crm_erp_buyers ORDER BY code",
    );
    expect(buyers.map((b) => [b.code, b.iso, b.name, b.phones, b.aliases, b.legacy, b.import_id])).toEqual([
      ["AE.EXAMPLE TRADING", "AE", "EXAMPLE TRADING", ["971500000001"], [], false, "1"],
      ["KZ.TEST BUYER", "KZ", "Test Buyer", ["77000000001", "77000000002"], ["KZ.TEST BUYER OLD"], false, "1"],
      ["UZ.CONTRACT ONLY", "UZ", "CONTRACT ONLY", [], [], false, "1"],
      ["legacy buyer 7", null, "legacy buyer 7", [], [], true, "1"],
      ["테스트상사", null, "테스트 상사", ["821000000001"], [], true, "1"],
    ]);
    // the phone index finds a buyer by one of its numbers
    const { rows: byPhone } = await db.query<{ code: string }>("SELECT code FROM crm_erp_buyers WHERE phones @> ARRAY[$1]::text[]", ["971500000001"]);
    expect(byPhone.map((r) => r.code)).toEqual(["AE.EXAMPLE TRADING"]);
    const { rows: contracts } = await db.query<Record<string, string | boolean | null>>(
      `SELECT erp_vid, buyer_code, contract_no, to_char(contract_date, 'YYYY-MM-DD') AS contract_date, model, year::text AS year, vin_tail,
              amount_krw::text AS amount_krw, amount_usd::text AS amount_usd, received_krw::text AS received_krw,
              to_char(last_paid_date, 'YYYY-MM-DD') AS last_paid_date, status, close_kind, to_char(paid_date, 'YYYY-MM-DD') AS paid_date,
              to_char(in_date, 'YYYY-MM-DD') AS in_date, to_char(out_date, 'YYYY-MM-DD') AS out_date, shipped, doc
         FROM crm_erp_contracts ORDER BY erp_vid`,
    );
    const asText = (v: number | null) => (v === null ? null : String(v));
    const expected = [...CONTRACTS]
      .sort((a, b) => (a.erp_vid < b.erp_vid ? -1 : 1))
      .map((c) => ({
        erp_vid: c.erp_vid, buyer_code: c.buyer_code, contract_no: c.contract_no, contract_date: c.contract_date, model: c.model, year: asText(c.year),
        vin_tail: c.vin_tail, amount_krw: asText(c.amount_krw), amount_usd: c.amount_usd === null ? null : c.amount_usd.toFixed(2), received_krw: String(c.received_krw),
        last_paid_date: c.last_paid_date, status: c.status, close_kind: c.close_kind, paid_date: c.paid_date, in_date: c.in_date, out_date: c.out_date,
        shipped: c.shipped, doc: c.doc,
      }));
    expect(contracts).toEqual(expected);
    const [row] = await new ErpBuyerRepository(db).lastImports(1);
    expect(row).toEqual({
      import_id: "1", source: "drive", file_id: "fileTest0001", file_name: "재고관리대장_원장_마감_20261015.json", close_date: "2026-10-15",
      md5: "0123456789abcdef0123456789abcdef", modified_at: "2026-10-15T08:59:00.000Z", exported_at: "2026-10-15T09:00:00.000Z",
      imported_at: NOW.toISOString(), status: "ok", error: null, warning: extract.warning, buyers: 5, contracts: 7, age_bands: { watch: 30, long: 40, bad: 60 },
    });
  });

  it("replaces the mirror as a whole: buyers and contracts no longer in the ledger disappear", async () => {
    const repo = new ErpBuyerRepository(db);
    await repo.importExtract(parseErpLedger(ledgerFile(RULES), { now: NOW }), META);
    const smaller = { customers: [RULES.customers[0]], vehicles: [RULES.vehicles[0]], vouchers: [], settings: { ageBands: { watch: 20, long: 30, bad: 45 } } };
    const r = await repo.importExtract(parseErpLedger(ledgerFile(smaller), { now: NOW }), { ...META, file_id: "fileTest0002", md5: "f".repeat(32) });
    expect(r).toEqual({ import_id: "2", buyers: 1, contracts: 1 });
    expect((await db.query<{ code: string; import_id: string }>("SELECT code, import_id::text AS import_id FROM crm_erp_buyers")).rows).toEqual([{ code: "KZ.TEST BUYER", import_id: "2" }]);
    expect((await db.query<{ erp_vid: string; last_paid_date: string | null }>("SELECT erp_vid, last_paid_date FROM crm_erp_contracts")).rows).toEqual([{ erp_vid: "v1", last_paid_date: null }]);
    const status = await repo.status();
    expect(status).toMatchObject({ buyers: 1, contracts: 1, current: { import_id: "2", age_bands: { watch: 20, long: 30, bad: 45 } }, last: { import_id: "2" } });
  });

  it("runs the onImported hook in the import's transaction; a failing hook rolls the whole import back", async () => {
    const seen: number[] = [];
    const repo = new ErpBuyerRepository(db, {
      onImported: async (q) => {
        seen.push(Number((await q.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_erp_buyers")).rows[0]!.n));
      },
    });
    await repo.importExtract(parseErpLedger(ledgerFile(RULES), { now: NOW }), META);
    expect(seen).toEqual([5]);
    const failing = new ErpBuyerRepository(db, {
      onImported: async () => {
        throw new TypeError(`never shown: ${LEDGER_SECRETS[0]}`);
      },
    });
    const err = await failing.importExtract(parseErpLedger(ledgerFile(SYNTHETIC_LEDGER), { now: NOW }), { ...META, file_id: "fileTest0002" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ErpImportError);
    expect((err as Error).message).toBe("불러온 뒤 바이어 연결을 갱신하지 못해 가져오기를 되돌렸습니다 (TypeError)");
    // nothing of the second import stayed: the import row, the buyers, the contracts
    const status = await repo.status();
    expect(status).toMatchObject({ buyers: 5, contracts: 7, current: { import_id: "1" }, last: { import_id: "1" } });
    expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_erp_imports")).rows[0]!.n).toBe(1);
  });

  it("records a failure once (the same failure moves its time), keeps the previous mirror and prunes old rows", async () => {
    const repo = new ErpBuyerRepository(db);
    await repo.importExtract(parseErpLedger(ledgerFile(RULES), { now: NOW }), META);
    const fail = (at: string, error = "ERP 원장 파일이 JSON 이 아닙니다 (깨졌거나 저장 중인 파일)") =>
      repo.recordFailure({ source: "drive", file_id: "fileTest0002", file_name: "재고관리대장_원장_마감_20261016.json", close_date: "2026-10-16", at }, error);
    expect(await fail("2026-10-16T00:00:00Z")).toBe("2");
    expect(await fail("2026-10-16T00:30:00Z")).toBe("2");
    expect(await fail("2026-10-16T01:00:00Z", "x".repeat(400))).toBe("3");
    const recent = await repo.lastImports(5);
    expect(recent.map((r) => [r.import_id, r.status, r.imported_at])).toEqual([
      ["3", "failed", "2026-10-16T01:00:00.000Z"],
      ["2", "failed", "2026-10-16T00:30:00.000Z"],
      ["1", "ok", NOW.toISOString()],
    ]);
    expect(recent[0]!.error).toHaveLength(300);
    expect(recent[1]).toMatchObject({ buyers: 0, contracts: 0, warning: null, close_date: "2026-10-16", file_id: "fileTest0002" });
    expect(await repo.status()).toMatchObject({ buyers: 5, contracts: 7, current: { import_id: "1" }, last: { import_id: "3", status: "failed" } });
    // pruning keeps the newest rows and never the import the mirror points at
    for (let i = 0; i < 6; i += 1) await repo.recordFailure({ source: "drive", file_name: "(Drive 폴더)", at: `2026-10-17T0${i}:00:00Z` }, `오류 ${i}`);
    await repo.prune(db, 3);
    expect((await repo.lastImports(20)).map((r) => r.import_id)).toEqual(["9", "8", "7", "1"]);
  });
});
