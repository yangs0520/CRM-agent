/**
 * The ERP's day-close ledger (kit 0.10.0, docs/BUYER_LINK_REVIEW.md §4.3, Q90): `재고관리대장_원장_마감_YYYYMMDD.json` as the
 * ERP app ("재고 관리 대장", a browser app without a server) saves it - `{"app": "g9-ledger", "version": 2, "exportedAt",
 * "state": {…}}`, or a bare state with `vehicles` and `vouchers` arrays. This module reads it and returns the extract the
 * CRM mirrors, read-only (the ERP stays the source, Q89):
 *
 *   buyers     code · ISO · name · phone · messenger · e-mail · aliases · legacy flag, and `phones`: the E.164 digits
 *              found in phone and messenger (only numbers written with + or 00 - a number without its country code
 *              cannot be matched to a WhatsApp or Telegram account; "(0)" right after the country code is a trunk digit
 *              and dropped; a number dialled through a Korean carrier's international prefix written apart - "001-7-…",
 *              "00700 971 …" - is left out too: its 00 may be the carrier's or the country code's)
 *   contracts  one per contracted vehicle: contract number · date · model · year · last 6 of the VIN · amount (KRW, USD)
 *              · received · last payment date · status (진행 · 완납 · 종결) · paid · in · out dates · shipped · document
 *              · the document's contract currency (terms.currency, kit 0.12.0 - T04 states the amount in it) · kit 0.12.9:
 *              the document's P/I 발행일 (ctDoc.piDate) · 정식 계약일 (ctDoc.finalDate) · 견적번호 (ctDoc.piNo, PI_YYMMDD-NN -
 *              the ERP numbers P/I documents from v133; absent before)
 *              and one per vehicle of a P/I-only document (kit 0.12.9, owner 2026-10-26 ① "고객별 ERP 거래 단계 CRM 연동",
 *              Q171): status 견적, no contract number or date, the vehicle whose P/I covers it (doc_vid) - the same fields
 *   seller     kit 0.12.0 (Q110): G9's own seller settings (state.settings.seller) - name · bank · account · beneficiary
 *              · SWIFT, each one line of at most 200 characters - the only bank account the CRM may put in a message
 *              (정형 문구 T04, messages/templates.ts); null when the ledger has none
 *
 * Allow-list, not deny-list: every value that leaves is copied field by field from the list above. Never: the plate
 * number (carNo), the purchasing staff (vehicle.buyer), memos and notes, costs and margins, vendors, voucher amounts,
 * voucher accounts and methods, the seller's other settings (address, registration number, representative, stamp,
 * logo), contract files, the full VIN (voucher amounts are added up in memory for one consistency count, below, and
 * dropped). Every text that leaves is well-formed - a lone UTF-16 surrogate becomes U+FFFD, which PostgreSQL
 * takes in jsonb - and every amount fits its column (won below 10^16, dollars below 10^12; a larger one is left empty).
 * Errors and warnings are Korean, at most 300 characters, and name fields and counts - never a value from the file.
 *
 * Rules as the ERP computes them (§5 of the kit spec):
 *   contract    status 계약완료 or 판매완료 and a contractDate (any value: one that cannot be read as a date keeps the
 *               contract without a date; 미판매 vehicles are stock, not contracts)
 *   견적        kit 0.12.9 (ERP R-13.10 piIssued · hasPiDoc): a 미판매 vehicle whose own ctDoc is a locked P/I (type PI, or
 *               none - the ERP's `(type||'PI')`), else whose ctRef vehicle's ctDoc is one - the representative and the
 *               vehicles under it. Buyer = the vehicle's customer (the P/I save writes it on every vehicle of the
 *               document), else the representative's; no contract number, no contract date, no stock days; never closed
 *   P/I dates   piDate of a P/I document, and of a formal one converted from a P/I (piOrigin - a formal document made
 *               as such carries only the form's default); finalDate of a formal document; piNo only shaped
 *               PI_YYMMDD-NN / PI_YYYYMMDD-NN (else left out) - the representative's for a vehicle under it
 *   buyer       the vehicle's customer code; a code that is exactly one buyer's alias (an old code the ERP merged into
 *               that buyer) is that buyer's - one that two buyers list stays a code-only buyer. Invisible format
 *               characters (LRM, ZWSP, soft hyphen, BOM …) are not part of a code or a vehicle id on either side
 *   status      종결 when ctClose.kind is set (the vehicle's own, or that of the vehicle its contract is under: ctRef),
 *               else 완납 for 판매완료, else 진행
 *   number      contractNo, else that of the ctRef vehicle (likewise the document)
 *   shipped     outStatus 출고완료 or any outDate (one that cannot be read: shipped, without an out date)
 *   stock days  inDate → outDate when shipped (and given), else → the import day (KST); the band (watch · long · bad,
 *               settings.ageBands, default 30 · 40 · 60) only for contracts not shipped
 *   document    ctDoc.type PI → "P/I", any other type → "정식 NN차" (ctDoc.rev), none → null
 *   paid last   the latest date of the vehicle's 입금 vouchers that are not cut (출금 and cut vouchers are ignored)
 *   received    the vehicle's received (the ERP's 받은 금액); a contract whose uncut 입금 vouchers add up to more is
 *               counted in the warning (the ERP's figure is kept; the voucher total is not)
 *   dates       2026-10-15 (with a time and no zone: the date as written; with a zone: its KST date), 2026.10.15,
 *               2026. 10. 15. (ko-KR), 2026/10/15, 20261015, 2026년 10월 15일, an Excel serial day (20000-80000) or epoch
 *               milliseconds - a day of 1990-2100 that exists
 *
 * The warning counts what was read differently: dates that could not be read (left empty), codes taken as aliases,
 * vouchers above received, amounts too large, rows left out. A ledger without a buyer list (state.customers) or without
 * any buyer is refused: it would empty the mirror and every buyer link with it.
 */

export const ERP_LEDGER_APP = "g9-ledger";
export const ERP_LEDGER_VERSION = 2;
/** Longest error or warning (crm_erp_imports.error / warning). */
export const ERP_MESSAGE_MAX = 300;

export interface AgeBands {
  watch: number;
  long: number;
  bad: number;
}
export const DEFAULT_AGE_BANDS: Readonly<AgeBands> = { watch: 30, long: 40, bad: 60 };

/** 견적 (kit 0.12.9): a vehicle of a P/I-only document - quoted, not contracted (ERP R-13.10: a P/I is no contract). */
export type ErpContractStatus = "견적" | "진행" | "완납" | "종결";
export type ErpCloseKind = "final" | "terminated";
export type ErpAgeBand = "normal" | "watch" | "long" | "bad";

/** One buyer as crm_erp_buyers holds it. */
export interface ErpBuyer {
  code: string;
  iso: string | null;
  name: string;
  /** As written in the ERP (cut to the column's length). */
  phone: string | null;
  messenger: string | null;
  email: string | null;
  /** E.164 digits without "+" ("77000000001"), 8-15 digits, from phone and messenger. */
  phones: string[];
  aliases: string[];
  legacy: boolean;
}

/** One contract (a contracted vehicle) as crm_erp_contracts holds it, plus its stock days (not stored). */
export interface ErpContract {
  erp_vid: string;
  buyer_code: string;
  contract_no: string | null;
  /** Null when the ERP's contractDate could not be read as a date (the contract is kept; counted in the warning). */
  contract_date: string | null;
  model: string | null;
  year: number | null;
  /** The last 6 letters and digits of the VIN - never more. */
  vin_tail: string | null;
  amount_krw: number | null;
  amount_usd: number | null;
  received_krw: number;
  last_paid_date: string | null;
  status: ErpContractStatus;
  close_kind: ErpCloseKind | null;
  paid_date: string | null;
  in_date: string | null;
  out_date: string | null;
  shipped: boolean;
  doc: string | null;
  /**
   * Kit 0.12.0: the contract currency of its document (ctDoc.terms.currency, that of the ctRef vehicle for an included
   * one) - three capitals; absent when the document has none (the mirror column stays empty).
   */
  currency?: string;
  /**
   * Kit 0.12.6: the ERP's 수출 말소일 (vehicle.deregDate - the 서류 stage's fact); absent when the vehicle has none (or one
   * that cannot be read - counted in the warning).
   */
  dereg_date?: string;
  /**
   * Kit 0.12.9: the document's P/I 발행일 (ctDoc.piDate - of a P/I, or of a formal document converted from one: piOrigin),
   * the ctRef vehicle's for a vehicle under it; absent when there is none (or one that cannot be read - counted).
   */
  pi_date?: string;
  /** Kit 0.12.9: the formal document's 정식 계약일 (ctDoc.finalDate); absent for a P/I or without one. */
  final_date?: string;
  /** Kit 0.12.9: the document's 견적번호 (ctDoc.piNo, ERP v133) when it reads PI_YYMMDD-NN / PI_YYYYMMDD-NN; else absent. */
  pi_no?: string;
  /**
   * Kit 0.12.9: a 견적 line only - the ERP vehicle whose P/I covers this one (its own id for the representative): the key
   * of a P/I document without a number.
   */
  doc_vid?: string;
  /** Days in stock up to the import day (KST) for a contract not shipped; null when shipped or without an in date. */
  stock_days: number | null;
  band: ErpAgeBand | null;
}

/** G9's own seller settings (state.settings.seller, kit 0.12.0 - Q110): one line each, at most 200 characters. */
export interface ErpSeller {
  name: string | null;
  bank: string | null;
  /** As written in the ERP ("000-000-000000"); compared by its digits only. */
  account: string | null;
  beneficiary: string | null;
  swift: string | null;
}

/** Longest seller field kept (crm_erp_seller). */
export const ERP_SELLER_MAX = 200;

export interface ErpExtract {
  /** The envelope's exportedAt (ISO), null for a bare state or an unreadable time. */
  exported_at: string | null;
  age_bands: AgeBands;
  buyers: ErpBuyer[];
  contracts: ErpContract[];
  /**
   * The seller settings (null: the ledger has none, or none of name · bank · account); absent from an extract made by
   * hand (the import then leaves the stored seller as it is).
   */
  seller?: ErpSeller | null;
  /**
   * Korean, at most 300 characters, counts only: another format version, rows left out, dates that could not be read,
   * codes taken as aliases, vouchers above received, amounts too large, buyer codes left out.
   */
  warning: string | null;
}

/** The file is not a ledger this version can read (the message is Korean and carries no value from the file). */
export class ErpLedgerError extends Error {
  override name = "ErpLedgerError";
}

/** A ledger whose extract has no buyer: refused by the parser and by the import (it would empty the mirror). */
export const ERP_NO_BUYERS_TEXT = "ERP 원장의 바이어 목록이 비어 있습니다 (바이어 0명) — 들이지 않았습니다";

const KST_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
/** Excel's day 0: a serial date counts the days from 1899-12-30. */
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
/** What an amount must stay below to fit its column: numeric(16, 0) won, numeric(14, 2) dollars (crm_erp_contracts). */
const KRW_LIMIT = 1e16;
const USD_LIMIT = 1e12;
/** A standard buyer code: ISO 3166-1 alpha-2, ".", the name in English capitals ("KZ.TEST BUYER"). */
const STANDARD_CODE_RE = /^([A-Z]{2})\.([A-Z0-9][A-Z0-9 &'.,()/+-]*)$/u;
/** A run that starts a phone number with its country code: "+" or "00", then digits and separators. */
const PHONE_RUN_RE = /(?<![\p{L}\p{N}_])(\+|00)[\s\-.()[\]]*\d[\d\s\-.()[\]]*/gu;
/**
 * A Korean carrier's international prefix written apart from the number - 001 · 002 · 005 · 006 · 008 · 00700 · 00365 ·
 * 00345, then a space, "-" or "." ("001-7-700…"): the "00" may be the carrier's or the start of the country code.
 */
const CARRIER_PREFIX_RE = /^00(?:[12568]|700|365|345)[\s.-]/u;
/** "(0)" right after the country code ("+971 (0)50 …", "+44 (0) 20 …"): the trunk digit dialled at home only. */
const TRUNK_ZERO_RE = /^(\+|00)([\s\-.]*)(\d{1,3})[\s\-.]*\(\s*0\s*\)/u;
const E164_DIGITS_RE = /^[1-9][0-9]{7,14}$/u;
const MAX_ALIASES = 50;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** U+FFFD, what String.prototype.toWellFormed puts in place of a lone surrogate. */
const REPLACEMENT_CHARACTER = String.fromCodePoint(0xfffd);
/** Lone UTF-16 surrogates → U+FFFD (as toWellFormed does): PostgreSQL refuses a lone one in jsonb (22P02). */
const wellFormed = (s: string): string => s.replace(/\p{Cs}/gu, REPLACEMENT_CHARACTER);
/**
 * A value the ERP counts as given (its `if (v.contractDate)`): text with something besides spaces, any number but 0,
 * true, an object - whether or not it reads as a date.
 */
const given = (v: unknown): boolean => (typeof v === "string" ? v.trim() !== "" : v !== undefined && v !== null && v !== false && v !== 0);

/** One line without control or format characters, well-formed, NFC, at most `max` code points; null when nothing is left. */
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = wellFormed(String(v))
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return s ? [...s].slice(0, max).join("") : null;
}

/**
 * A key (buyer code, vehicle id, contract number): well-formed, NFC, without invisible format characters (LRM, ZWSP,
 * soft hyphen, BOM … - pasted in from other apps, never part of a code; stripped alike on every side that is matched),
 * trimmed, 1..max code points, no control or line characters - else null (never cut).
 */
function keyText(v: unknown, max: number): string | null {
  if (typeof v !== "string" && !(typeof v === "number" && Number.isFinite(v))) return null;
  const s = wellFormed(String(v)).normalize("NFC").replace(/\p{Cf}/gu, "").trim();
  if (!s || [...s].length > max || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(s)) return null;
  return s;
}

/** The KST calendar date of an instant ("2026-10-15"). */
export const kstDay = (at: Date): string => new Date(at.getTime() + KST_MS).toISOString().slice(0, 10);

/** "YYYY-MM-DD" of a day of 1990-2100 that exists; null otherwise. */
function calendarDay(y: number, mo: number, d: number): string | null {
  if (!Number.isInteger(y) || y < 1990 || y > 2100) return null;
  const back = new Date(Date.UTC(y, mo - 1, d));
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return back.toISOString().slice(0, 10);
}

/** The KST day of an instant (ms since the epoch), within calendarDay's years. */
function instantDay(ms: number): string | null {
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return null;
  const k = new Date(ms + KST_MS);
  return calendarDay(k.getUTCFullYear(), k.getUTCMonth() + 1, k.getUTCDate());
}

/** An Excel serial day (20000-80000; the fraction is the time of day) as its calendar day. */
function excelDay(n: number): string | null {
  if (!(n >= 20_000 && n <= 80_000)) return null;
  const d = new Date(EXCEL_EPOCH_MS + Math.floor(n) * DAY_MS);
  return calendarDay(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** An ISO time with a zone ("2026-10-15T15:30:00Z", "2026-10-15 23:30:00+09:00", "…+0900"). */
const ISO_INSTANT_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:(Z)|([+-])(\d{2})(?::?(\d{2}))?)$/iu;
/** A date, with a time after it or not: 2026-10-15 · 2026.10.15 · 2026/10/15 · 2026. 10. 15. (ko-KR) · 2026-10-15 09:30. */
const DATE_RE = /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\s*\.?(?=$|[T\s])/iu;
const KOREAN_DATE_RE = /^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일(?=$|\s)/u;

/**
 * A calendar date as the ERP may write it, as "YYYY-MM-DD": "2026-10-15", "2026.10.15", "2026/10/15", "2026. 10. 15."
 * (ko-KR, toLocaleDateString), "20261015", "2026년 10월 15일", a local time ("2026-10-15 09:30", "2026. 10. 15. 오후
 * 3:30:00" - its date as written), an ISO time with a zone (its KST date), an Excel serial day (a number or a numeric
 * text of 20000-80000, from 1899-12-30) or epoch milliseconds (a number above 10^11, its KST date). Null for anything
 * else or a day that does not exist (2026-02-30) or lies outside 1990-2100.
 */
export function ledgerDate(v: unknown): string | null {
  if (typeof v === "number") return v > 1e11 ? instantDay(v) : excelDay(v);
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^\d{5}(?:\.\d+)?$/u.test(s)) return excelDay(Number(s));
  const z = ISO_INSTANT_RE.exec(s);
  if (z) {
    const [y, mo, d, h, mi, sec] = [1, 2, 3, 4, 5, 6].map((i) => Number(z[i] ?? 0)) as [number, number, number, number, number, number];
    const offH = Number(z[9] ?? 0);
    const offM = Number(z[10] ?? 0);
    if (!calendarDay(y, mo, d) || h > 23 || mi > 59 || sec > 59 || offH > 14 || offM > 59) return null;
    const offset = z[7] ? 0 : (z[8] === "-" ? -1 : 1) * (offH * 60 + offM);
    return instantDay(Date.UTC(y, mo - 1, d, h, mi, sec) - offset * 60_000);
  }
  const m = DATE_RE.exec(s) ?? KOREAN_DATE_RE.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/u.exec(s);
  return m ? calendarDay(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

/** A number or a numeric string ("12,345,000", "₩ 12,345,000", "12345.5"); null otherwise. */
function numeric(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/[,\s₩$]/gu, "");
  return /^-?\d+(?:\.\d+)?$/u.test(s) ? Number(s) : null;
}

/** Whole won that fit numeric(16, 0) (and a safe integer); negative, non-finite or larger → null. */
export function krwAmount(v: unknown): number | null {
  const n = numeric(v);
  if (n === null || n < 0) return null;
  const r = Math.round(n);
  return r < KRW_LIMIT && Number.isSafeInteger(r) ? r : null;
}

/** Dollars with cents that fit numeric(14, 2) - below 10^12 once rounded; negative, non-finite or larger → null. */
export function usdAmount(v: unknown): number | null {
  const n = numeric(v);
  if (n === null || n < 0) return null;
  const r = Math.round(n * 100) / 100;
  return r < USD_LIMIT ? r : null;
}

/** A readable, non-negative amount that `read` leaves empty because it does not fit the column (counted). */
const tooLarge = (v: unknown, read: (v: unknown) => number | null): boolean => {
  const n = numeric(v);
  return n !== null && n >= 0 && read(v) === null;
};

/** A model year 1900-2100 from a number or the first such year in a string ("2021", "2021.03"). */
function modelYear(v: unknown): number | null {
  if (typeof v === "number") return Number.isInteger(v) && v >= 1900 && v <= 2100 ? v : null;
  if (typeof v !== "string") return null;
  const m = /(?<!\d)(19\d{2}|20\d{2}|2100)(?!\d)/u.exec(v);
  return m ? Number(m[1]) : null;
}

/** The last 6 letters and digits of a VIN, upper case ("…A00123"); null when it has none. Never the whole VIN. */
export function vinTail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/gu, "");
  return s ? s.slice(-6) : null;
}

/**
 * E.164 digits (no "+") of every number in the texts that is written with its country code - "+7 700 000 0001",
 * "00971 50 000 0001", "+82 10-0000-0001", "(+7) 700-000-00-01", "+971 (0)50 000 0001" (the trunk "(0)" dropped) - 8 to
 * 15 digits, in order, without repeats. Left out, as they cannot be matched: a number without "+" or "00"
 * ("010-0000-0001": its country is unknown), and one dialled through a Korean carrier's international prefix written
 * apart from it ("001-7-700…", "00700 971 …": whether "00" is the carrier's or the country code's is unknown - "0020 100…"
 * and "00 7 700…" are 00 and a country code).
 */
export function ledgerPhones(...texts: unknown[]): string[] {
  const out: string[] = [];
  for (const t of texts) {
    if (typeof t !== "string") continue;
    for (const m of t.normalize("NFKC").matchAll(PHONE_RUN_RE)) {
      if (m[1] === "00" && CARRIER_PREFIX_RE.test(m[0])) continue;
      let digits = m[0].replace(TRUNK_ZERO_RE, "$1$3").replace(/\D/gu, "");
      if (m[1] === "00") digits = digits.slice(2);
      if (E164_DIGITS_RE.test(digits) && !out.includes(digits)) out.push(digits);
    }
  }
  return out;
}

/** ISO and name from a standard code ("KZ.TEST BUYER" → KZ, "TEST BUYER"); null for a legacy code. */
export function parseBuyerCode(code: string): { iso: string; name: string } | null {
  const m = STANDARD_CODE_RE.exec(code);
  return m ? { iso: m[1]!, name: m[2]!.trim() } : null;
}

/** The document label of a contract: "P/I", "정식 01차" (the revision, 2 digits), "정식" without one; null without ctDoc. */
export function contractDoc(d: unknown): string | null {
  if (!isObject(d)) return null;
  const type = typeof d.type === "string" ? d.type.trim() : "";
  if (!type) return null;
  if (/^P\/?I$/iu.test(type)) return "P/I";
  const rev = numeric(d.rev);
  return rev !== null && Number.isInteger(rev) && rev >= 1 && rev <= 99 ? `정식 ${String(rev).padStart(2, "0")}차` : "정식";
}

/** 견적번호 (kit 0.12.9, ERP v133 ctDoc.piNo): PI_ + YYMMDD or YYYYMMDD + "-" + the day's serial (2-3 digits). */
export const PI_NO_RE = /^PI_(?:[0-9]{6}|[0-9]{8})-[0-9]{2,3}$/u;

/** A document's 견적번호 (ctDoc.piNo) when it reads PI_YYMMDD-NN / PI_YYYYMMDD-NN (upper-cased); null otherwise. */
export function piNoOf(d: unknown): string | null {
  if (!isObject(d)) return null;
  const s = keyText(d.piNo, 40)?.toUpperCase() ?? null;
  return s && PI_NO_RE.test(s) ? s : null;
}

/** A document of type P/I as the ERP reads it (`(type||'PI')==='PI'`): no type, or PI / P/I in any case. */
const piType = (d: Record<string, unknown>): boolean => {
  const type = typeof d.type === "string" ? d.type.trim() : "";
  return !type || /^P\/?I$/iu.test(type);
};

/** ERP hasPiDoc (R-13.10): a ctDoc that is issued (locked) and a P/I - a draft (ctDraft) or an unlocked form is none. */
export function isIssuedPi(d: unknown): d is Record<string, unknown> {
  return isObject(d) && d.locked === true && piType(d);
}

/** The contract currency of a document (ctDoc.terms.currency: "KRW", "usd" …) as three capitals; null otherwise. */
export function contractCurrency(d: unknown): string | null {
  if (!isObject(d) || !isObject(d.terms)) return null;
  const c = typeof d.terms.currency === "string" ? d.terms.currency.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/u.test(c) ? c : null;
}

/** Days from `from` to `to` (both YYYY-MM-DD); null when `to` is earlier. */
const daysBetween = (from: string, to: string): number | null => {
  const d = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
  return d >= 0 ? d : null;
};

/**
 * Stock days as the ERP counts them: from the in date to the out date when the vehicle is shipped and has one, else
 * to `day` (the import day, KST). Null without an in date (or when the end is before it).
 */
export function stockDays(c: { in_date: string | null; out_date: string | null; shipped: boolean }, day: string): number | null {
  if (!c.in_date) return null;
  return daysBetween(c.in_date, c.shipped && c.out_date ? c.out_date : day);
}

/** The ERP's stock band for a number of days: bad ≥ bad, long ≥ long, watch ≥ watch, else normal. */
export function ageBand(days: number, bands: AgeBands = DEFAULT_AGE_BANDS): ErpAgeBand {
  if (days >= bands.bad) return "bad";
  if (days >= bands.long) return "long";
  if (days >= bands.watch) return "watch";
  return "normal";
}

/** settings.ageBands, each a whole number of days 1-3650 (else that band's default). */
function ageBandsOf(settings: unknown): AgeBands {
  const raw = isObject(settings) && isObject(settings.ageBands) ? settings.ageBands : {};
  const pick = (k: keyof AgeBands): number => {
    const n = numeric(raw[k]);
    return n !== null && Number.isInteger(n) && n >= 1 && n <= 3650 ? n : DEFAULT_AGE_BANDS[k];
  };
  return { watch: pick("watch"), long: pick("long"), bad: pick("bad") };
}

/**
 * state.settings.seller (the ERP's 판매자 정보, D-7.1): name, bank, account, beneficiary and SWIFT as one line each (at
 * most 200 characters, cleanText); null when the settings have no seller object, or it holds none of name, bank and
 * account. Nothing else of the seller (address, phone, registration number, representative, stamp, logo) is read.
 */
export function sellerOf(settings: unknown): ErpSeller | null {
  const s = isObject(settings) && isObject(settings.seller) ? settings.seller : null;
  if (!s) return null;
  const seller: ErpSeller = {
    name: cleanText(s.name, ERP_SELLER_MAX),
    bank: cleanText(s.bank, ERP_SELLER_MAX),
    account: cleanText(s.account, ERP_SELLER_MAX),
    beneficiary: cleanText(s.beneficiary, ERP_SELLER_MAX),
    swift: cleanText(s.swift, ERP_SELLER_MAX),
  };
  return seller.name || seller.bank || seller.account ? seller : null;
}

/** The close kind of a vehicle's contract (ctClose.kind), or null when it is not closed. */
function closeKindOf(v: Record<string, unknown> | undefined): string | null {
  if (!v || !isObject(v.ctClose)) return null;
  const k = v.ctClose.kind;
  return typeof k === "string" && k.trim() ? k.trim() : null;
}

/** An ISO time of 1990-2100 (crm_erp_imports.exported_at); null otherwise - "99999" or "+275760-…" would fail the import. */
const iso = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  if (Number.isNaN(t)) return null;
  const at = new Date(t);
  return at.getUTCFullYear() >= 1990 && at.getUTCFullYear() <= 2100 ? at.toISOString() : null;
};

/**
 * Warnings joined with " · ", most important first, at most ERP_MESSAGE_MAX code points: when they do not all fit, the
 * last parts are dropped whole and " · …" says so (a first part that is too long on its own is cut). Null when none.
 */
export function joinWarnings(parts: ReadonlyArray<string | null | undefined>): string | null {
  const xs = parts.filter((p): p is string => typeof p === "string" && p.trim() !== "");
  const fits = (s: string) => [...s].length <= ERP_MESSAGE_MAX;
  const all = xs.join(" · ");
  if (fits(all)) return all || null;
  const kept = [...xs];
  while (kept.length && !fits(`${kept.join(" · ")} · …`)) kept.pop();
  return kept.length ? `${kept.join(" · ")} · …` : [...xs[0]!].slice(0, ERP_MESSAGE_MAX).join("");
}

/** The state object of a ledger file (envelope or bare state), and a warning about its version. */
function stateOf(root: unknown): { state: Record<string, unknown>; exportedAt: string | null; version: string | null } {
  if (!isObject(root)) throw new ErpLedgerError("ERP 원장 파일 형식이 아닙니다 (JSON 객체가 아님)");
  if (root.app !== undefined) {
    if (root.app !== ERP_LEDGER_APP) throw new ErpLedgerError(`ERP 원장 파일이 아닙니다 (app 이 ${ERP_LEDGER_APP} 가 아님)`);
    if (!isObject(root.state)) throw new ErpLedgerError("ERP 원장에 state 가 없습니다");
    const v = root.version;
    const version = v === ERP_LEDGER_VERSION ? null : typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1000 ? String(v) : "없음";
    return { state: root.state, exportedAt: iso(root.exportedAt), version };
  }
  if (Array.isArray(root.vehicles) && Array.isArray(root.vouchers)) return { state: root, exportedAt: null, version: null };
  throw new ErpLedgerError(`ERP 원장 파일이 아닙니다 (app ${ERP_LEDGER_APP} 도 vehicles · vouchers 도 없음)`);
}

/**
 * The issued P/I a stock vehicle stands under (ERP piIssued, R-13.10 - docPrimary): its own ctDoc when that is an issued
 * P/I, else that of its ctRef vehicle; null when neither. `vid` is the holder's id (the vehicle's own for itself).
 */
function piHolder(v: Record<string, unknown>, byId: ReadonlyMap<string, Record<string, unknown>>): { vid: string; holder: Record<string, unknown> } | null {
  const own = keyText(v.id, 80);
  if (own && isIssuedPi(v.ctDoc)) return { vid: own, holder: v };
  const refId = keyText(v.ctRef, 80);
  const ref = refId && refId !== own ? byId.get(refId) : undefined;
  return refId && ref && isIssuedPi(ref.ctDoc) ? { vid: refId, holder: ref } : null;
}

/**
 * Read a ledger file (UTF-8 JSON, a BOM allowed) into the extract. `now` sets the import day (KST) of the stock days.
 * Throws ErpLedgerError when the file is not a ledger, has no vehicle, voucher or buyer list (state.customers), or ends
 * up without any buyer - an empty or half-saved ledger would empty the mirror and every buyer link with it.
 */
export function parseErpLedger(input: string | Uint8Array, opts: { now?: Date } = {}): ErpExtract {
  let text = typeof input === "string" ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength).toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    throw new ErpLedgerError("ERP 원장 파일이 JSON 이 아닙니다 (깨졌거나 저장 중인 파일)");
  }
  const { state, exportedAt, version } = stateOf(root);
  if (!Array.isArray(state.vehicles) || !Array.isArray(state.vouchers)) throw new ErpLedgerError("ERP 원장 state 에 vehicles · vouchers 목록이 없습니다");
  if (!Array.isArray(state.customers)) throw new ErpLedgerError("바이어 목록(customers)이 없는 원장입니다 — 들이지 않았습니다");
  const day = kstDay(opts.now ?? new Date());
  const bands = ageBandsOf(state.settings);

  // 입금 vouchers that are not cut: each vehicle's latest date, and - in memory only, for one consistency count - their
  // total (no amount or account leaves this function)
  const lastPaid = new Map<string, string>();
  const paidTotal = new Map<string, number>();
  const badPaidDate = new Set<string>();
  for (const v of state.vouchers) {
    if (!isObject(v) || v.type !== "입금" || v.cut) continue;
    const vid = keyText(v.vid, 80);
    if (!vid) continue;
    const amount = numeric(v.amount);
    if (amount !== null) paidTotal.set(vid, (paidTotal.get(vid) ?? 0) + amount);
    const date = ledgerDate(v.date);
    if (!date) {
      if (given(v.date)) badPaidDate.add(vid);
      continue;
    }
    const prev = lastPaid.get(vid);
    if (!prev || date > prev) lastPaid.set(vid, date);
  }

  // buyers: the ERP's buyer master; its aliases are old codes the ERP merged into a buyer (vehicles may still carry one)
  const buyers: ErpBuyer[] = [];
  const byCode = new Map<string, ErpBuyer>();
  const aliasOwners = new Map<string, Set<string>>();
  let badCode = 0;
  let dupCode = 0;
  for (const c of state.customers) {
    if (!isObject(c)) continue;
    const code = keyText(c.code, 80);
    if (!code) {
      badCode += 1;
      continue;
    }
    if (byCode.has(code)) {
      dupCode += 1;
      continue;
    }
    const std = parseBuyerCode(code);
    const isoField = typeof c.iso === "string" ? c.iso.trim().toUpperCase() : "";
    const phone = cleanText(c.phone, 80);
    const messenger = cleanText(c.messenger, 120);
    const aliases: string[] = [];
    for (const a of Array.isArray(c.aliases) ? c.aliases : []) {
      const s = cleanText(a, 80);
      if (s && s !== code && !aliases.includes(s) && aliases.length < MAX_ALIASES) aliases.push(s);
      const key = keyText(a, 80);
      if (key && key !== code) aliasOwners.set(key, (aliasOwners.get(key) ?? new Set<string>()).add(code));
    }
    const b: ErpBuyer = {
      code,
      iso: /^[A-Z]{2}$/u.test(isoField) ? isoField : (std?.iso ?? null),
      name: cleanText(c.name, 120) ?? cleanText(std?.name ?? code, 120)!,
      phone,
      messenger,
      email: cleanText(c.email, 160),
      phones: ledgerPhones(c.phone, c.messenger),
      aliases,
      legacy: typeof c.legacy === "boolean" ? c.legacy : std === null,
    };
    buyers.push(b);
    byCode.set(code, b);
  }

  const vehicles = state.vehicles.filter(isObject);
  const byId = new Map<string, Record<string, unknown>>();
  for (const v of vehicles) {
    const id = keyText(v.id, 80);
    if (id && !byId.has(id)) byId.set(id, v);
  }

  // contracts, and (kit 0.12.9) the vehicles of P/I-only documents (견적)
  const contracts: ErpContract[] = [];
  const seenVid = new Set<string>();
  const n = { noId: 0, noCode: 0, dupVid: 0, noDate: 0, byAlias: 0, sharedAlias: 0, overPaid: 0, tooLarge: 0 };
  const q = { noId: 0, noCode: 0, dupVid: 0 };
  const badDate = { out: 0, in: 0, paid: 0, voucher: 0, dereg: 0, pi: 0, final: 0 };
  for (const v of vehicles) {
    const contracted = (v.status === "계약완료" || v.status === "판매완료") && given(v.contractDate);
    // a P/I-only document (ERP R-13.10 piIssued): stock (미판매) under an issued P/I - its own, or its ctRef vehicle's
    const quote = !contracted && v.status === "미판매" ? piHolder(v, byId) : null;
    if (!contracted && !quote) continue;
    const skip = quote ? q : n;
    const vid = keyText(v.id, 80);
    if (!vid) {
      skip.noId += 1;
      continue;
    }
    if (seenVid.has(vid)) {
      skip.dupVid += 1;
      continue;
    }
    // the P/I save writes the buyer on every vehicle of the document; a vehicle under it without one takes its holder's
    let buyer = keyText(v.customer, 80) ?? (quote ? keyText(quote.holder.customer, 80) : null);
    if (!buyer) {
      skip.noCode += 1;
      continue;
    }
    seenVid.add(vid);
    if (!byCode.has(buyer)) {
      const owners = aliasOwners.get(buyer);
      if (owners?.size === 1) {
        buyer = [...owners][0]!;
        n.byAlias += 1;
      } else if (owners) n.sharedAlias += 1;
    }
    const refId = keyText(v.ctRef, 80);
    const ref = refId && refId !== vid ? byId.get(refId) : undefined;
    // a P/I is never closed (ERP R-05.2: only a formal contract is) - a 견적 line has no close kind
    const kind = quote ? null : (closeKindOf(v) ?? closeKindOf(ref));
    const contractDate = quote ? null : ledgerDate(v.contractDate);
    if (!contractDate && !quote) n.noDate += 1;
    const outDate = ledgerDate(v.outDate);
    if (!outDate && given(v.outDate)) badDate.out += 1;
    const inDate = ledgerDate(v.inDate);
    if (!inDate && given(v.inDate)) badDate.in += 1;
    const paidDate = ledgerDate(v.paidDate);
    if (!paidDate && given(v.paidDate)) badDate.paid += 1;
    if (badPaidDate.has(vid)) badDate.voucher += 1;
    const deregDate = ledgerDate(v.deregDate);
    if (!deregDate && given(v.deregDate)) badDate.dereg += 1;
    const shipped = v.outStatus === "출고완료" || given(v.outDate);
    n.tooLarge += [tooLarge(v.salesKrw, krwAmount), tooLarge(v.salesUsd, usdAmount), tooLarge(v.received, krwAmount)].filter(Boolean).length;
    // the ERP's 받은 금액 stays the figure; vouchers that add up to more say that one of the two is wrong
    if (Math.round(paidTotal.get(vid) ?? 0) > Math.round(Math.max(0, numeric(v.received) ?? 0))) n.overPaid += 1;
    // the document: a 견적 line's is its holder's P/I; a contract's its own ctDoc, else its ctRef vehicle's (as doc and currency)
    const docOf = quote ? quote.holder.ctDoc : isObject(v.ctDoc) ? v.ctDoc : ref?.ctDoc;
    const c: ErpContract = {
      erp_vid: vid,
      buyer_code: buyer,
      contract_no: quote ? null : (keyText(v.contractNo, 64) ?? (ref ? keyText(ref.contractNo, 64) : null)),
      contract_date: contractDate,
      model: cleanText(v.model, 120),
      year: modelYear(v.year),
      vin_tail: vinTail(v.vin),
      amount_krw: krwAmount(v.salesKrw),
      amount_usd: usdAmount(v.salesUsd),
      received_krw: krwAmount(v.received) ?? 0,
      last_paid_date: lastPaid.get(vid) ?? null,
      status: quote ? "견적" : kind ? "종결" : v.status === "판매완료" ? "완납" : "진행",
      close_kind: kind === "final" || kind === "terminated" ? kind : null,
      paid_date: paidDate,
      in_date: inDate,
      out_date: outDate,
      shipped,
      doc: quote ? (contractDoc(quote.holder.ctDoc) ?? "P/I") : (contractDoc(v.ctDoc) ?? (ref ? contractDoc(ref.ctDoc) : null)),
      stock_days: null,
      band: null,
    };
    const currency = quote ? contractCurrency(quote.holder.ctDoc) : (contractCurrency(v.ctDoc) ?? (ref ? contractCurrency(ref.ctDoc) : null));
    if (currency) c.currency = currency;
    if (deregDate) c.dereg_date = deregDate;
    if (isObject(docOf)) {
      // P/I 발행일: of a P/I, or of a formal document converted from one (a formal one made as such holds the form's default)
      if (piType(docOf) || docOf.piOrigin === true) {
        const piDate = ledgerDate(docOf.piDate);
        if (piDate) c.pi_date = piDate;
        else if (given(docOf.piDate)) badDate.pi += 1;
      }
      if (!piType(docOf)) {
        const finalDate = ledgerDate(docOf.finalDate);
        if (finalDate) c.final_date = finalDate;
        else if (given(docOf.finalDate)) badDate.final += 1;
      }
      const piNo = piNoOf(docOf);
      if (piNo) c.pi_no = piNo;
    }
    if (quote) c.doc_vid = quote.vid;
    // stock days and the band: contracted vehicles not shipped (a 견적 vehicle is stock, not a contract)
    if (!shipped && !quote) {
      c.stock_days = stockDays(c, day);
      c.band = c.stock_days === null ? null : ageBand(c.stock_days, bands);
    }
    contracts.push(c);
  }

  // codes that appear only on contracts (and codes two buyers list as an alias): buyers with the code alone
  for (const c of contracts) {
    if (byCode.has(c.buyer_code)) continue;
    const std = parseBuyerCode(c.buyer_code);
    const b: ErpBuyer = {
      code: c.buyer_code,
      iso: std?.iso ?? null,
      name: cleanText(std?.name ?? c.buyer_code, 120)!,
      phone: null,
      messenger: null,
      email: null,
      phones: [],
      aliases: [],
      legacy: std === null,
    };
    buyers.push(b);
    byCode.set(c.buyer_code, b);
  }
  if (!buyers.length) throw new ErpLedgerError(ERP_NO_BUYERS_TEXT);

  // counts only, most important first (joinWarnings keeps it to 300 characters)
  const why = (k: { noId: number; noCode: number; dupVid: number }) =>
    [k.noId ? `번호 없음 ${k.noId}` : "", k.noCode ? `바이어 코드 없음 ${k.noCode}` : "", k.dupVid ? `번호 중복 ${k.dupVid}` : ""].filter(Boolean).join(" · ");
  const skipped = n.noId + n.noCode + n.dupVid;
  const skippedQuotes = q.noId + q.noCode + q.dupVid;
  const dates = badDate.out + badDate.in + badDate.paid + badDate.voucher + badDate.dereg + badDate.pi + badDate.final;
  const datesWhy = [
    badDate.out ? `출고일 ${badDate.out}` : "",
    badDate.in ? `입고일 ${badDate.in}` : "",
    badDate.paid ? `완납일 ${badDate.paid}` : "",
    badDate.voucher ? `입금일 ${badDate.voucher}` : "",
    badDate.dereg ? `말소일 ${badDate.dereg}` : "",
    badDate.pi ? `P/I 발행일 ${badDate.pi}` : "",
    badDate.final ? `정식 계약일 ${badDate.final}` : "",
  ].filter(Boolean).join(" · ");
  const warning = joinWarnings([
    version ? `원장 형식 버전 ${version} — 버전 ${ERP_LEDGER_VERSION} 로 읽었습니다` : null,
    skipped ? `건너뛴 계약 ${skipped}건(${why(n)})` : null,
    skippedQuotes ? `건너뛴 견적(P/I) ${skippedQuotes}건(${why(q)})` : null,
    n.noDate ? `날짜를 읽지 못한 계약 ${n.noDate}건 — 계약일 비움` : null,
    n.overPaid ? `전표 입금 합계가 받은 금액보다 큰 계약 ${n.overPaid}건 — ERP 의 받은 금액을 확인하세요` : null,
    n.byAlias ? `옛 코드(별칭)로 적힌 계약 ${n.byAlias}건 — 그 바이어에 넣음` : null,
    n.sharedAlias ? `두 바이어 이상의 별칭인 코드로 적힌 계약 ${n.sharedAlias}건 — 코드로만 둠` : null,
    dates ? `날짜를 읽지 못해 비운 값 ${dates}건(${datesWhy})` : null,
    n.tooLarge ? `너무 커서 비운 금액 ${n.tooLarge}건` : null,
    badCode ? `코드 없는 바이어 ${badCode}건 제외` : null,
    dupCode ? `중복 바이어 코드 ${dupCode}건 제외(처음 것만)` : null,
  ]);
  return { exported_at: exportedAt, age_bands: bands, buyers, contracts, warning, seller: sellerOf(state.settings) };
}
