/**
 * The ERP day-close ledger (kit 0.10.0, docs/BUYER_LINK_REVIEW.md §4.3, Q89 · Q90) and its import into the read-only
 * mirror: every rule of the parser (kit spec §5) on synthetic ledgers - envelope or bare state, standard and legacy
 * buyer codes, codes found only on contracts, status and closing through ctRef, shipped vehicles and stock bands in KST,
 * P/I and 정식 documents, the VIN's last 6, phones written with their country code, the last payment of uncut 입금
 * vouchers - and the import: one transaction, the mirror replaced as a whole, failures recorded once, and none of what
 * the CRM must not hold (plate numbers, purchasing staff, memos, notes, vendors, costs, voucher amounts and accounts,
 * the full VIN) in any table or in the extract. Then what review R2 found a real ledger may hold: dates in other
 * notations (kept, counted when unreadable), lone surrogates and amounts beyond their column (the import must still be
 * stored), old codes (aliases) on contracts, vouchers above received, phone notations, ledgers that would empty or gut
 * the mirror, contracts covered by another (ctRef) and invisible characters in codes. Synthetic data only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { accountDigits, ERP_SHRINK_MIN_BUYERS, ErpBuyerRepository, ErpImportError, readSeller, sellerAccountDigits, type ErpImportMeta } from "../src/erp/buyers.js";
import { buyersStatusLines, sellerLine } from "../src/erp/drive-cli.js";
import {
  ageBand,
  sellerOf,
  cleanText,
  contractDoc,
  DEFAULT_AGE_BANDS,
  ErpLedgerError,
  joinWarnings,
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
  type ErpExtract,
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
    // only the mirror (with its seller row - empty: this ledger has no seller settings) and the migration list hold rows -
    // and every one of them is searched
    expect([...new Set(rows.map((r) => r.table))].sort()).toEqual(["crm_erp_buyers", "crm_erp_contracts", "crm_erp_imports", "crm_erp_seller", "crm_schema_migrations"]);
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

/** A ledger file with only the buyers, vehicles and vouchers a test gives (none of the synthetic ones). */
const only = (state: { customers?: unknown[]; vehicles?: unknown[]; vouchers?: unknown[] }, opts: { exportedAt?: string } = {}): string =>
  ledgerFile({ customers: [], vehicles: [], vouchers: [], ...state }, opts);

/** What parseErpLedger threw for a file (null when it read it). */
function thrown(text: string): Error | null {
  try {
    parseErpLedger(text, { now: NOW });
  } catch (err) {
    return err as Error;
  }
  return null;
}

/** Every string anywhere in a value. */
const strings = (v: unknown): string[] =>
  typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v !== null && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

/** U+FFFD and invisible format characters, made from their code points (the source holds none of them as such). */
const FFFD = String.fromCodePoint(0xfffd);
const LRM = String.fromCodePoint(0x200e);
const ZWSP = String.fromCodePoint(0x200b);
const SHY = String.fromCodePoint(0xad);
const BOM = String.fromCodePoint(0xfeff);

describe("review R2: what a real ledger may hold", () => {
  it("M2: reads the date notations the ERP may write (ko-KR, Excel serial days, epoch ms, zones); refuses days that do not exist", () => {
    // ko-KR toLocaleDateString / toLocaleString (the date as written) and the long form
    expect(ledgerDate("2026. 10. 15.")).toBe("2026-10-15");
    expect(ledgerDate("2026. 1. 5")).toBe("2026-01-05");
    expect(ledgerDate("2026.10.15.")).toBe("2026-10-15");
    expect(ledgerDate("2026. 10. 15. 오후 3:30:00")).toBe("2026-10-15");
    expect(ledgerDate("2026년 10월 15일")).toBe("2026-10-15");
    // Excel serial days, a number or a text (the fraction is the time of day)
    expect(ledgerDate(46_310)).toBe("2026-10-15");
    expect(ledgerDate("46310")).toBe("2026-10-15");
    expect(ledgerDate(46_310.99)).toBe("2026-10-15");
    // epoch milliseconds: the KST day
    expect(ledgerDate(Date.UTC(2026, 9, 15, 14, 59))).toBe("2026-10-15");
    expect(ledgerDate(Date.UTC(2026, 9, 15, 15, 0))).toBe("2026-10-16");
    // ISO times with a zone however written: the KST day; without a zone: the date as written
    expect(ledgerDate("2026-10-15 23:30:00+09:00")).toBe("2026-10-15");
    expect(ledgerDate("2026-10-15T00:00:00.000+0900")).toBe("2026-10-15");
    expect(ledgerDate("2026-10-14T20:00:00-05:00")).toBe("2026-10-15");
    expect(ledgerDate("2026-10-15t15:30z")).toBe("2026-10-16");
    expect(ledgerDate("2026-10-15T23:30:00")).toBe("2026-10-15");
    // not a day, or not one of 1990-2100
    for (const v of ["2026. 2. 30.", "2026-02-30T10:00:00Z", "2026-10-15T25:00:00Z", "2026.10.15.12", "10/15/2026", "1989-12-31", "21010101", "4631", "다음 주"]) {
      expect(ledgerDate(v), v).toBeNull();
    }
    for (const v of [19_999, 32_873, 80_001, 1e11, 20_261_015, -46_310, 0]) expect(ledgerDate(v), String(v)).toBeNull();
    for (const v of [true, null, undefined, {}, ["2026-10-15"]]) expect(ledgerDate(v)).toBeNull();
  });

  it("M2: a contract whose date cannot be read stays (without a date, counted); any out date means shipped - and the import stores it", async () => {
    const x = parseErpLedger(
      only({
        customers: [{ id: "c1", code: "KZ.TEST BUYER", name: "Test Buyer" }],
        vehicles: [
          // dates as ko-KR text and an Excel serial day: read
          { id: "d1", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026. 10. 1.", inDate: "2026. 9. 1.", outStatus: "입고요청" },
          { id: "d2", status: "판매완료", customer: "KZ.TEST BUYER", contractDate: 46_300, outDate: "2026. 10. 12.", paidDate: "2026. 10. 10." },
          // a contract date the CRM cannot read: kept without one; an out date it cannot read: shipped all the same
          { id: "d3", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "다음 주", inDate: "2026-09-01", outDate: "출고함", outStatus: "입고요청" },
          // epoch milliseconds; an in date, a paid date and a payment date it cannot read
          { id: "d4", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: Date.UTC(2026, 9, 1, 3), inDate: "어제", paidDate: "?" },
          // what the ERP itself counts as no date: not contracts
          { id: "d5", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "  " },
          { id: "d6", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: 0 },
          { id: "d7", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: null },
        ],
        vouchers: [{ id: "p1", type: "입금", vid: "d4", date: "지난달" }],
      }),
      { now: NOW },
    );
    expect(x.contracts.map((c) => [c.erp_vid, c.contract_date, c.shipped, c.out_date, c.in_date, c.paid_date, c.stock_days, c.band])).toEqual([
      ["d1", "2026-10-01", false, null, "2026-09-01", null, 44, "long"],
      ["d2", "2026-10-05", true, "2026-10-12", null, "2026-10-10", null, null],
      ["d3", null, true, null, "2026-09-01", null, null, null],
      ["d4", "2026-10-01", false, null, null, null, null, null],
    ]);
    expect(x.warning).toBe("날짜를 읽지 못한 계약 1건 — 계약일 비움 · 날짜를 읽지 못해 비운 값 4건(출고일 1 · 입고일 1 · 완납일 1 · 입금일 1)");
    // stored without a date - nothing about it is guessed
    await new ErpBuyerRepository(db).importExtract(x, META);
    const { rows } = await db.query<{ erp_vid: string; d: string | null; shipped: boolean; o: string | null }>(
      "SELECT erp_vid, to_char(contract_date, 'YYYY-MM-DD') AS d, shipped, to_char(out_date, 'YYYY-MM-DD') AS o FROM crm_erp_contracts ORDER BY erp_vid",
    );
    expect(rows).toEqual([
      { erp_vid: "d1", d: "2026-10-01", shipped: false, o: null },
      { erp_vid: "d2", d: "2026-10-05", shipped: true, o: "2026-10-12" },
      { erp_vid: "d3", d: null, shipped: true, o: null },
      { erp_vid: "d4", d: "2026-10-01", shipped: false, o: null },
    ]);
  });

  it("M3: lone UTF-16 surrogates come out well-formed and amounts beyond their column are left empty (counted) - PostgreSQL takes the import", async () => {
    const hi = "\ud83d";
    const lo = "\udc00";
    const x = parseErpLedger(
      only(
        {
          customers: [
            { id: "c1", code: "KZ.TEST BUYER", name: `Test ${hi} Buyer`, messenger: `@kz_test${lo}`, aliases: [`OLD ${hi}`] },
            { id: "c2", code: `테스트${hi}상사`, name: "테스트 상사" },
          ],
          vehicles: [
            {
              id: "s1", status: "계약완료", customer: `테스트${hi}상사`, contractDate: "2026-10-01", contractNo: `G9_20261001-1${lo}`, model: `Kia ${lo}`,
              salesKrw: 1e16, salesUsd: 999_999_999_999.996, received: 12_345_678_901_234_567,
            },
            { id: "s2", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-02", salesKrw: Number.MAX_SAFE_INTEGER, salesUsd: 999_999_999_999.99 },
          ],
        },
        { exportedAt: "99999" },
      ),
      { now: NOW },
    );
    for (const s of strings(x)) expect(s, JSON.stringify(s)).not.toMatch(/\p{Cs}/u);
    expect(x.buyers.map((b) => [b.code, b.name, b.messenger, b.aliases])).toEqual([
      ["KZ.TEST BUYER", `Test ${FFFD} Buyer`, `@kz_test${FFFD}`, [`OLD ${FFFD}`]],
      [`테스트${FFFD}상사`, "테스트 상사", null, []],
    ]);
    expect(x.contracts.map((c) => [c.erp_vid, c.buyer_code, c.contract_no, c.model, c.amount_krw, c.amount_usd, c.received_krw])).toEqual([
      ["s1", `테스트${FFFD}상사`, `G9_20261001-1${FFFD}`, `Kia ${FFFD}`, null, null, 0],
      ["s2", "KZ.TEST BUYER", null, null, Number.MAX_SAFE_INTEGER, 999_999_999_999.99, 0],
    ]);
    expect(x.warning).toBe("너무 커서 비운 금액 3건");
    // an export time the database cannot hold ("+099999-…") is dropped as well
    expect(x.exported_at).toBeNull();
    expect(cleanText(`a${hi}b`, 10)).toBe(`a${FFFD}b`);
    expect([usdAmount(999_999_999_999.994), usdAmount(999_999_999_999.995), krwAmount(9_999_999_999_999_998), krwAmount(Number.MAX_SAFE_INTEGER)]).toEqual([
      999_999_999_999.99,
      null,
      null,
      Number.MAX_SAFE_INTEGER,
    ]);
    // stored (before: 22P02 for the surrogate in the jsonb chunk, 22003 for the dollars) and read back as written
    expect(await new ErpBuyerRepository(db).importExtract(x, META)).toMatchObject({ buyers: 2, contracts: 2 });
    const { rows } = await db.query<{ erp_vid: string; model: string | null; buyer_code: string; amount_usd: string | null; amount_krw: string | null }>(
      "SELECT erp_vid, model, buyer_code, amount_usd::text AS amount_usd, amount_krw::text AS amount_krw FROM crm_erp_contracts ORDER BY erp_vid",
    );
    expect(rows).toEqual([
      { erp_vid: "s1", model: `Kia ${FFFD}`, buyer_code: `테스트${FFFD}상사`, amount_usd: null, amount_krw: null },
      { erp_vid: "s2", model: null, buyer_code: "KZ.TEST BUYER", amount_usd: "999999999999.99", amount_krw: "9007199254740991" },
    ]);
    const { rows: names } = await db.query<{ name: string; aliases: unknown }>("SELECT name, aliases FROM crm_erp_buyers ORDER BY name DESC");
    expect(names).toEqual([{ name: "테스트 상사", aliases: [] }, { name: `Test ${FFFD} Buyer`, aliases: [`OLD ${FFFD}`] }]);
  });

  it("M5: a contract written with a buyer's old code (alias) goes to that buyer; a code two buyers list as an alias stays code-only (counted)", () => {
    const x = parseErpLedger(
      only({
        customers: [
          { id: "c1", code: "KZ.TEST BUYER", name: "Test Buyer", phone: "+7 700 000 0001", aliases: ["KZ.TEST BUYER OLD", "SHARED OLD"] },
          { id: "c2", code: "AE.EXAMPLE TRADING", name: "Example Trading", aliases: ["SHARED OLD", "KZ.TEST BUYER"] },
        ],
        vehicles: [
          { id: "a1", status: "계약완료", customer: "KZ.TEST BUYER OLD", contractDate: "2025-01-10" },
          { id: "a2", status: "판매완료", customer: "SHARED OLD", contractDate: "2025-02-10" },
          // a buyer's own code stays that buyer's, although another lists it as an alias
          { id: "a3", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-01" },
          { id: "a4", status: "계약완료", customer: `KZ.TEST BUYER OLD${ZWSP}`, contractDate: "2025-03-10" },
        ],
      }),
      { now: NOW },
    );
    expect(x.contracts.map((c) => [c.erp_vid, c.buyer_code])).toEqual([["a1", "KZ.TEST BUYER"], ["a2", "SHARED OLD"], ["a3", "KZ.TEST BUYER"], ["a4", "KZ.TEST BUYER"]]);
    expect(x.buyers.map((b) => [b.code, b.legacy, b.phones, b.aliases])).toEqual([
      ["KZ.TEST BUYER", false, ["77000000001"], ["KZ.TEST BUYER OLD", "SHARED OLD"]],
      ["AE.EXAMPLE TRADING", false, [], ["SHARED OLD", "KZ.TEST BUYER"]],
      ["SHARED OLD", true, [], []],
    ]);
    expect(x.warning).toBe("옛 코드(별칭)로 적힌 계약 2건 — 그 바이어에 넣음 · 두 바이어 이상의 별칭인 코드로 적힌 계약 1건 — 코드로만 둠");
  });

  it("M4: received stays the ERP's 받은 금액; contracts whose uncut 입금 vouchers add up to more are counted - no voucher amount is kept", async () => {
    const x = parseErpLedger(
      only({
        customers: [{ id: "c1", code: "KZ.TEST BUYER", name: "Test Buyer" }],
        vehicles: [
          { id: "r1", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-01", salesKrw: 20_000_000, received: 5_000_000 },
          { id: "r2", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-02", salesKrw: 20_000_000, received: "8,000,000" },
          { id: "r3", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-03", salesKrw: 20_000_000 },
        ],
        vouchers: [
          // r1: more than received
          { id: "p1", type: "입금", vid: "r1", date: "2026-10-02", amount: 5_000_000 },
          { id: "p2", type: "입금", vid: "r1", date: "2026-10-03", amount: "1,357,913" },
          // r2: exactly received - a cut voucher and a 출금 never count
          { id: "p3", type: "입금", vid: "r2", date: "2026-10-03", amount: 3_000_000 },
          { id: "p4", type: "입금", vid: "r2", date: "2026-10-04", amount: 5_000_000 },
          { id: "p5", type: "입금", vid: "r2", date: "2026-10-05", amount: 9_753_197, cut: true },
          { id: "p6", type: "출금", vid: "r2", date: "2026-10-05", amount: 7_531_975 },
          // r3: a payment and no received at all
          { id: "p7", type: "입금", vid: "r3", date: "2026-10-04", amount: 2_469_135 },
        ],
      }),
      { now: NOW },
    );
    expect(x.contracts.map((c) => [c.erp_vid, c.received_krw, c.last_paid_date])).toEqual([
      ["r1", 5_000_000, "2026-10-03"],
      ["r2", 8_000_000, "2026-10-04"],
      ["r3", 0, "2026-10-04"],
    ]);
    expect(x.warning).toBe("전표 입금 합계가 받은 금액보다 큰 계약 2건 — ERP 의 받은 금액을 확인하세요");
    // the vouchers' amounts and totals are in neither the extract nor any table
    const hidden = ["1357913", "6357913", "9753197", "7531975", "2469135"];
    const text = JSON.stringify(x);
    for (const s of hidden) expect(text).not.toContain(s);
    await new ErpBuyerRepository(db).importExtract(x, META);
    for (const r of await everyRow()) for (const s of hidden) expect(r.json, `${r.table} holds ${s}`).not.toContain(s);
  });

  it("L1: phones - a (0) trunk group after the country code is dropped; a number dialled through a Korean carrier's prefix is not matchable", () => {
    expect(ledgerPhones("+971 (0)50 000 0001", "+44 (0) 20 0000 0001", "00971 (0)50 000 0002", "+82(0)10-0000-0001")).toEqual([
      "971500000001",
      "442000000001",
      "971500000002",
      "821000000001",
    ]);
    // 001 · 002 · 005 · 006 · 008 · 00700 · 00365 · 00345 written apart: the 00 may be the carrier's or the country code's
    expect(
      ledgerPhones(
        "001-7-700-000-0001",
        "002 971 50 000 0001",
        "005.82.10.0000.0001",
        "006-7-700-000-0002",
        "008 7 700 000 0003",
        "00700-971-50-000-0001",
        "00365 7 700 000 0004",
        "00345.971.50.000.0002",
      ),
    ).toEqual([]);
    // 00 and a country code stay numbers, and so does an area code in brackets
    expect(ledgerPhones("0020 100 000 0001", "00 7 700 000 0005", "0082 10 0000 0002", "+7 (700) 000-00-06")).toEqual(["201000000001", "77000000005", "821000000002", "77000000006"]);
    // the carrier form is kept as written; only the matchable number is in phones
    const x = parseErpLedger(only({ customers: [{ id: "c1", code: "KZ.TEST BUYER", name: "Test Buyer", phone: "001-7-700-000-0001", messenger: "WhatsApp +971 (0)50 000 0001" }] }), {
      now: NOW,
    });
    expect(x.buyers[0]).toMatchObject({ phone: "001-7-700-000-0001", messenger: "WhatsApp +971 (0)50 000 0001", phones: ["971500000001"] });
  });

  it("L2: refuses a ledger without a buyer list (state.customers) or without any buyer - it would empty the mirror", () => {
    const vehicles = [{ id: "v1", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-01" }];
    const noList = "바이어 목록(customers)이 없는 원장입니다 — 들이지 않았습니다";
    for (const state of [{ vehicles, vouchers: [] }, { vehicles, vouchers: [], customers: null }, { vehicles, vouchers: [], customers: { c1: {} } }]) {
      const err = thrown(JSON.stringify({ app: "g9-ledger", version: 2, state }));
      expect(err).toBeInstanceOf(ErpLedgerError);
      expect(err!.message).toBe(noList);
    }
    expect(thrown(JSON.stringify({ vehicles, vouchers: [] }))?.message).toBe(noList);
    // a buyer list without a usable buyer, and no contract: nothing to mirror
    const none = thrown(only({ customers: [{ id: "c1", code: "" }, "x"], vehicles: [{ id: "s1", status: "미판매", customer: "KZ.TEST BUYER", contractDate: "2026-10-01" }] }));
    expect(none).toBeInstanceOf(ErpLedgerError);
    expect(none!.message).toBe("ERP 원장의 바이어 목록이 비어 있습니다 (바이어 0명) — 들이지 않았습니다");
    // contracts alone still make (code-only) buyers
    expect(parseErpLedger(only({ customers: [], vehicles }), { now: NOW }).buyers.map((b) => b.code)).toEqual(["KZ.TEST BUYER"]);
  });

  it("L2: an import that shrinks a mirror of 20+ buyers to fewer than half fails and keeps the mirror, unless forced", async () => {
    const ledger = (n: number): ErpExtract =>
      parseErpLedger(only({ customers: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, code: `KZ.TEST BUYER ${i}`, name: `Test Buyer ${i}` })) }), { now: NOW });
    const repo = new ErpBuyerRepository(db);
    await repo.importExtract(ledger(20), META);
    const err = await repo.importExtract(ledger(9), { ...META, file_id: "fileTest0002" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ErpImportError);
    expect((err as Error).message).toBe("바이어 수가 20 → 9 으로 줄었습니다 — 원장 파일을 확인하세요 (그래도 들이려면 sudo g9crm erp import --force)");
    expect(ERP_SHRINK_MIN_BUYERS).toBe(20);
    expect(await repo.status()).toMatchObject({ buyers: 20, current: { import_id: "1" }, last: { import_id: "1" } });
    // half is not fewer than half; a mirror under 20 buyers may shrink; forced, any may
    expect(await repo.importExtract(ledger(10), { ...META, file_id: "fileTest0003" })).toMatchObject({ import_id: "2", buyers: 10 });
    expect(await repo.importExtract(ledger(4), { ...META, file_id: "fileTest0004" })).toMatchObject({ import_id: "3", buyers: 4 });
    await repo.importExtract(ledger(30), { ...META, file_id: "fileTest0005" });
    expect(await repo.importExtract(ledger(3), { ...META, file_id: "fileTest0006" }, undefined, { force: true })).toMatchObject({ import_id: "5", buyers: 3 });
    // an extract without any buyer never empties the mirror, forced or not
    const empty: ErpExtract = { ...ledger(1), buyers: [], contracts: [] };
    for (const force of [false, true]) {
      const e = await repo.importExtract(empty, { ...META, file_id: "fileTest0007" }, undefined, { force }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ErpImportError);
      expect((e as Error).message).toBe("ERP 원장의 바이어 목록이 비어 있습니다 (바이어 0명) — 들이지 않았습니다");
    }
    expect(await repo.counts()).toEqual({ buyers: 3, contracts: 0 });
  });

  it("L4: a vehicle under another's contract (ctRef) without its own number or document takes that vehicle's", () => {
    const x = parseErpLedger(
      only({
        customers: [{ id: "c1", code: "AE.EXAMPLE TRADING", name: "Example Trading" }],
        vehicles: [
          { id: "h1", status: "계약완료", customer: "AE.EXAMPLE TRADING", contractDate: "2026-10-01", contractNo: "G9_20261001-1", ctDoc: { type: "PI" } },
          { id: "k1", status: "계약완료", customer: "AE.EXAMPLE TRADING", contractDate: "2026-10-01", contractNo: "", ctRef: "h1" },
          { id: "k2", status: "계약완료", customer: "AE.EXAMPLE TRADING", contractDate: "2026-10-01", contractNo: "G9_20261001-2", ctDoc: { type: "contract", rev: 1 }, ctRef: "h1" },
          { id: "k3", status: "계약완료", customer: "AE.EXAMPLE TRADING", contractDate: "2026-10-01", ctDoc: { type: "" }, ctRef: "h1" },
          // a reference to nothing, or to itself, gives nothing
          { id: "k4", status: "계약완료", customer: "AE.EXAMPLE TRADING", contractDate: "2026-10-01", ctRef: "missing" },
          { id: "k5", status: "계약완료", customer: "AE.EXAMPLE TRADING", contractDate: "2026-10-01", ctRef: "k5" },
        ],
      }),
      { now: NOW },
    );
    expect(x.contracts.map((c) => [c.erp_vid, c.contract_no, c.doc])).toEqual([
      ["h1", "G9_20261001-1", "P/I"],
      ["k1", "G9_20261001-1", "P/I"],
      ["k2", "G9_20261001-2", "정식 01차"],
      ["k3", "G9_20261001-1", "P/I"],
      ["k4", null, null],
      ["k5", null, null],
    ]);
  });

  it("L7: invisible format characters (LRM, ZWSP, soft hyphen, BOM) in buyer codes and vehicle ids are stripped on both sides - the buyer stays", () => {
    const x = parseErpLedger(
      only({
        customers: [
          { id: "c1", code: `AE.EXAMPLE TRADING${LRM}`, name: "Example Trading" },
          { id: "c2", code: `${BOM}KZ.TEST${SHY} BUYER${ZWSP}`, name: "Test Buyer" },
        ],
        vehicles: [
          { id: "v1", status: "계약완료", customer: `${LRM}AE.EXAMPLE TRADING`, contractDate: "2026-10-01" },
          { id: `v2${ZWSP}`, status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-02", contractNo: `G9_20261002-1${LRM}` },
        ],
        vouchers: [{ id: "p1", type: "입금", vid: "v2", date: "2026-10-04" }],
      }),
      { now: NOW },
    );
    expect(x.buyers.map((b) => [b.code, b.iso, b.name])).toEqual([
      ["AE.EXAMPLE TRADING", "AE", "Example Trading"],
      ["KZ.TEST BUYER", "KZ", "Test Buyer"],
    ]);
    expect(x.contracts.map((c) => [c.erp_vid, c.buyer_code, c.contract_no, c.last_paid_date])).toEqual([
      ["v1", "AE.EXAMPLE TRADING", null, null],
      ["v2", "KZ.TEST BUYER", "G9_20261002-1", "2026-10-04"],
    ]);
    expect(x.warning).toBeNull();
  });

  it("warnings: counts only, the most important first, whole parts within 300 characters", () => {
    // a ledger with every kind of note: the first ones whole, never past 300
    const big = parseErpLedger(
      only({
        customers: [
          { id: "c1", code: "KZ.TEST BUYER", name: "Test Buyer", aliases: ["OLD 1", "SHARED"] },
          { id: "c2", code: "AE.EXAMPLE TRADING", name: "Example Trading", aliases: ["SHARED"] },
          { id: "c3", code: "" },
          { id: "c4", code: "KZ.TEST BUYER" },
        ],
        vehicles: [
          { id: "w1", status: "계약완료", customer: "OLD 1", contractDate: "언젠가", outDate: "?", inDate: "?", paidDate: "?", salesKrw: 1e17, received: 1 },
          { id: "w2", status: "계약완료", customer: "SHARED", contractDate: "2026-10-01" },
          { id: "w2", status: "계약완료", customer: "SHARED", contractDate: "2026-10-01" },
          { status: "계약완료", customer: "SHARED", contractDate: "2026-10-01" },
          { id: "w3", status: "계약완료", customer: " ", contractDate: "2026-10-01" },
        ],
        vouchers: [{ id: "p1", type: "입금", vid: "w1", date: "?", amount: 2 }],
      }),
      { now: NOW },
    );
    expect(big.warning!.startsWith("건너뛴 계약 3건(번호 없음 1 · 바이어 코드 없음 1 · 번호 중복 1) · 날짜를 읽지 못한 계약 1건 — 계약일 비움 · ")).toBe(true);
    expect([...big.warning!].length).toBeLessThanOrEqual(300);
    for (const s of ["Test Buyer", "OLD 1", "SHARED", "KZ.TEST", "1e17", "100000000000000000"]) expect(big.warning).not.toContain(s);
    // the joining itself
    expect(joinWarnings([null, "가", undefined, "", "나"])).toBe("가 · 나");
    expect(joinWarnings([])).toBeNull();
    const parts = Array.from({ length: 12 }, (_, i) => `경고 ${String(i).padStart(2, "0")} `.padEnd(40, "ㅡ"));
    const w = joinWarnings(parts)!;
    expect([...w].length).toBeLessThanOrEqual(300);
    expect(w).toBe(`${parts.slice(0, 6).join(" · ")} · …`);
    expect([...joinWarnings(["x".repeat(400)])!]).toHaveLength(300);
  });
});

describe("kit 0.12.0 review: the contract currency (ctDoc.terms.currency)", () => {
  it("reads the document's currency (that of the ctRef vehicle for an included one), keeps it in the mirror and gives it to the templates", async () => {
    const vehicles = [
      { id: "e1", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-01", contractNo: "G9_20261001-1", salesKrw: 29_700_000, ctDoc: { type: "PI", terms: { currency: "eur", fx: 1485 } } },
      { id: "e2", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-01", ctRef: "e1", salesKrw: 14_850_000 },
      { id: "e3", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-02", contractNo: "G9_20261002-1", salesKrw: 30_000_000, ctDoc: { type: "PI", terms: { currency: "KRW " } } },
      { id: "e4", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-03", contractNo: "G9_20261003-1", salesKrw: 30_000_000, ctDoc: { type: "PI", terms: { currency: "US$" } } },
      { id: "e5", status: "계약완료", customer: "KZ.TEST BUYER", contractDate: "2026-10-04", contractNo: "G9_20261004-1", salesKrw: 30_000_000 },
    ];
    const extract = parseErpLedger(ledgerFile({ ...RULES, vehicles, vouchers: [] }), { now: NOW });
    // three letters only ("US$" is not a currency code: none)
    expect(extract.contracts.map((c) => [c.erp_vid, c.currency ?? null])).toEqual([["e1", "EUR"], ["e2", "EUR"], ["e3", "KRW"], ["e4", null], ["e5", null]]);
    // absent, not null, when the document has none (the extract keeps its shape)
    expect(extract.contracts.find((c) => c.erp_vid === "e5")).not.toHaveProperty("currency");
    await new ErpBuyerRepository(db).importExtract(extract, META);
    const { rows } = await db.query<{ erp_vid: string; currency: string | null }>("SELECT erp_vid, currency FROM crm_erp_contracts ORDER BY erp_vid");
    expect(rows).toEqual([{ erp_vid: "e1", currency: "EUR" }, { erp_vid: "e2", currency: "EUR" }, { erp_vid: "e3", currency: "KRW" }, { erp_vid: "e4", currency: null }, { erp_vid: "e5", currency: null }]);
    await expect(db.query("UPDATE crm_erp_contracts SET currency = 'euro' WHERE erp_vid = 'e1'")).rejects.toThrow();
  });
});

describe("kit 0.12.0: G9's seller settings (settings.seller, Q110)", () => {
  /** Synthetic seller settings with the fields the CRM must not keep beside them. */
  const SELLER = {
    name: "G9 TEST TRADERS", nameKo: "지나인 시험", addr: "ADDRESS-SENTINEL", phone: "010-0000-0000", bizNo: "000-00-00000", rep: "REP-SENTINEL",
    bank: "TEST BANK", account: " 000-000-000000 ", beneficiary: "G9 TEST", swift: "TESTKRSE", caution: "CAUTION-SENTINEL", stamp: "data:image/png;base64,STAMP-SENTINEL",
  };
  const withSeller = (seller: unknown) => ledgerFile({ ...RULES, settings: { ageBands: { watch: 30, long: 40, bad: 60 }, seller } });
  const importAt = (seller: unknown, at: string) => new ErpBuyerRepository(db).importExtract(parseErpLedger(withSeller(seller), { now: NOW }), { ...META, at });

  it("reads name · bank · account · beneficiary · SWIFT only (one line, ≤ 200 characters); none of name · bank · account = no seller", () => {
    const extract = parseErpLedger(withSeller(SELLER), { now: NOW });
    expect(extract.seller).toEqual({ name: "G9 TEST TRADERS", bank: "TEST BANK", account: "000-000-000000", beneficiary: "G9 TEST", swift: "TESTKRSE" });
    for (const s of ["ADDRESS-SENTINEL", "REP-SENTINEL", "CAUTION-SENTINEL", "STAMP-SENTINEL", "000-00-00000", "010-0000-0000", "지나인 시험"]) expect(JSON.stringify(extract)).not.toContain(s);
    expect(sellerOf({ seller: { bank: "B\nANK", account: "1".repeat(300) } })).toEqual({ name: null, bank: "B ANK", account: "1".repeat(200), beneficiary: null, swift: null });
    expect(sellerOf({ seller: { addr: "x", swift: "TESTKRSE" } })).toBeNull();
    expect(sellerOf({ seller: "TEST BANK" })).toBeNull();
    expect(sellerOf(undefined)).toBeNull();
    expect(parseErpLedger(ledgerFile(RULES), { now: NOW }).seller).toBeNull();
    expect(accountDigits(" 1111-222-333333 ")).toBe("1111222333333");
  });

  it("the import writes the seller row in its transaction; an account change between imports is dated with the old last four digits; a ledger without one empties it", async () => {
    await importAt(SELLER, "2026-10-15T09:00:00Z");
    expect(await readSeller(db)).toMatchObject({ bank: "TEST BANK", account: "000-000-000000", account_digits: "000000000000", import_id: "1", changed_at: null, previous_last4: null });
    expect(await sellerAccountDigits(db)).toBe("000000000000");
    // the same account again (written differently): no change
    await importAt({ ...SELLER, account: "000 000 000000" }, "2026-10-16T09:00:00Z");
    expect(await readSeller(db)).toMatchObject({ account: "000 000 000000", import_id: "2", changed_at: null, previous_last4: null });
    // another account: changed, the old last four kept
    await importAt({ ...SELLER, account: "1111-222-333333" }, "2026-10-17T09:00:00Z");
    expect(await readSeller(db)).toMatchObject({ account_digits: "1111222333333", import_id: "3", changed_at: "2026-10-17T09:00:00.000Z", previous_last4: "0000" });
    const status = await new ErpBuyerRepository(db).status();
    expect(status.seller).toEqual({ account_last4: "3333", changed_at: "2026-10-17T09:00:00.000Z", previous_last4: "0000" });
    // the status lines: the last four digits only, "바뀜" for 7 days
    expect(sellerLine(status, new Date("2026-10-18T00:00:00Z"))).toBe("판매자 계좌 …3333 · 바뀜 2026-10-17 18:00 KST");
    expect(sellerLine(status, new Date("2026-10-25T00:00:00Z"))).toBe("판매자 계좌 …3333");
    const brief = buyersStatusLines(status, [], { brief: true, now: new Date("2026-10-18T00:00:00Z") });
    expect(brief[1]).toBe("판매자 계좌 …3333 · 바뀜 2026-10-17 18:00 KST");
    const full = buyersStatusLines(status, [], { brief: false, now: new Date("2026-10-18T00:00:00Z") });
    expect(full[1]).toBe("  판매자 계좌 …3333 · 바뀜 2026-10-17 18:00 KST (이전 …0000)");
    for (const line of [...brief, ...full]) expect(line).not.toMatch(/1111|222333|000000000000/u);
    // a ledger without seller settings: the row stays, empty - no account may be sent
    await importAt(undefined, "2026-10-18T09:00:00Z");
    expect(await readSeller(db)).toMatchObject({ bank: null, account: null, account_digits: "", changed_at: "2026-10-18T09:00:00.000Z", previous_last4: "3333" });
    expect(await sellerAccountDigits(db)).toBeNull();
    expect(sellerLine(await new ErpBuyerRepository(db).status(), new Date("2026-10-18T10:00:00Z"))).toMatch(/^판매자 계좌 없음 — /u);
  });

  it("a failed import leaves the seller row as it was; an extract made by hand (no seller field) leaves it too", async () => {
    await importAt(SELLER, "2026-10-15T09:00:00Z");
    const repo = new ErpBuyerRepository(db, { onImported: async () => { throw new Error("relink failed"); } });
    await expect(repo.importExtract(parseErpLedger(withSeller({ ...SELLER, account: "1111-222-333333" }), { now: NOW }), META)).rejects.toThrow(ErpImportError);
    expect(await readSeller(db)).toMatchObject({ account_digits: "000000000000", import_id: "1" });
    const extract = parseErpLedger(ledgerFile(RULES), { now: NOW });
    delete extract.seller;
    await new ErpBuyerRepository(db).importExtract(extract, META);
    expect(await readSeller(db)).toMatchObject({ account_digits: "000000000000", import_id: "1" });
  });
});
