/**
 * The ERP's day-close ledger (kit 0.10.0, docs/BUYER_LINK_REVIEW.md §4.3, Q90): `재고관리대장_원장_마감_YYYYMMDD.json` as the
 * ERP app ("재고 관리 대장", a browser app without a server) saves it - `{"app": "g9-ledger", "version": 2, "exportedAt",
 * "state": {…}}`, or a bare state with `vehicles` and `vouchers` arrays. This module reads it and returns the extract the
 * CRM mirrors, read-only (the ERP stays the source, Q89):
 *
 *   buyers     code · ISO · name · phone · messenger · e-mail · aliases · legacy flag, and `phones`: the E.164 digits
 *              found in phone and messenger (only numbers written with + or 00 - a number without its country code
 *              cannot be matched to a WhatsApp or Telegram account)
 *   contracts  one per contracted vehicle: contract number · date · model · year · last 6 of the VIN · amount (KRW, USD)
 *              · received · last payment date · status (진행 · 완납 · 종결) · paid · in · out dates · shipped · document
 *
 * Allow-list, not deny-list: every value that leaves is copied field by field from the list above. Never: the plate
 * number (carNo), the purchasing staff (vehicle.buyer), memos and notes, costs and margins, vendors, voucher amounts,
 * accounts and methods, contract files, the full VIN. Errors and warnings are Korean, at most 300 characters, and name
 * fields and counts - never a value from the file.
 *
 * Rules as the ERP computes them (§5 of the kit spec):
 *   contract    contractDate set and status 계약완료 or 판매완료 (미판매 vehicles are stock, not contracts)
 *   status      종결 when ctClose.kind is set (the vehicle's own, or that of the vehicle its contract is under: ctRef),
 *               else 완납 for 판매완료, else 진행
 *   shipped     outStatus 출고완료 or an outDate
 *   stock days  inDate → outDate when shipped (and given), else → the import day (KST); the band (watch · long · bad,
 *               settings.ageBands, default 30 · 40 · 60) only for contracts not shipped
 *   document    ctDoc.type PI → "P/I", any other type → "정식 NN차" (ctDoc.rev), none → null
 *   paid last   the latest date of the vehicle's 입금 vouchers that are not cut (출금 and cut vouchers are ignored)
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

export type ErpContractStatus = "진행" | "완납" | "종결";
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
  contract_date: string;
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
  /** Days in stock up to the import day (KST) for a contract not shipped; null when shipped or without an in date. */
  stock_days: number | null;
  band: ErpAgeBand | null;
}

export interface ErpExtract {
  /** The envelope's exportedAt (ISO), null for a bare state or an unreadable time. */
  exported_at: string | null;
  age_bands: AgeBands;
  buyers: ErpBuyer[];
  contracts: ErpContract[];
  /** Korean, at most 300 characters: another format version, rows left out (counts only). */
  warning: string | null;
}

/** The file is not a ledger this version can read (the message is Korean and carries no value from the file). */
export class ErpLedgerError extends Error {
  override name = "ErpLedgerError";
}

const KST_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
/** A standard buyer code: ISO 3166-1 alpha-2, ".", the name in English capitals ("KZ.TEST BUYER"). */
const STANDARD_CODE_RE = /^([A-Z]{2})\.([A-Z0-9][A-Z0-9 &'.,()/+-]*)$/u;
/** A run that starts a phone number with its country code: "+" or "00", then digits and separators. */
const PHONE_RUN_RE = /(?<![\p{L}\p{N}_])(\+|00)[\s\-.()[\]]*\d[\d\s\-.()[\]]*/gu;
const E164_DIGITS_RE = /^[1-9][0-9]{7,14}$/u;
const MAX_ALIASES = 50;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One line without control or format characters, NFC, at most `max` code points; null when nothing is left. */
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v)
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return s ? [...s].slice(0, max).join("") : null;
}

/** A key (buyer code, vehicle id): trimmed, 1..max code points, no control characters - else null (never cut). */
function keyText(v: unknown, max: number): string | null {
  if (typeof v !== "string" && !(typeof v === "number" && Number.isFinite(v))) return null;
  const s = String(v).normalize("NFC").trim();
  if (!s || [...s].length > max || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s)) return null;
  return s;
}

/** The KST calendar date of an instant ("2026-10-15"). */
export const kstDay = (at: Date): string => new Date(at.getTime() + KST_MS).toISOString().slice(0, 10);

/**
 * A calendar date as the ERP writes it - "2026-10-15", "2026.10.15", "2026/10/15", "20261015", a local time ("2026-10-15
 * 09:30", its date as written) or an ISO time with a zone (its KST date) - as "YYYY-MM-DD"; null for anything else or a
 * day that does not exist.
 */
export function ledgerDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/u.test(s)) {
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : ledgerDate(kstDay(new Date(t)));
  }
  const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:$|[T\s])/u.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/u.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1990 || y > 2100) return null;
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return back.toISOString().slice(0, 10);
}

/** A number or a numeric string ("12,345,000", "₩ 12,345,000", "12345.5"); null otherwise. */
function numeric(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/[,\s₩$]/gu, "");
  return /^-?\d+(?:\.\d+)?$/u.test(s) ? Number(s) : null;
}

/** Whole won; negative, non-finite or beyond a safe integer → null. */
export function krwAmount(v: unknown): number | null {
  const n = numeric(v);
  if (n === null || n < 0) return null;
  const r = Math.round(n);
  return r <= Number.MAX_SAFE_INTEGER ? r : null;
}

/** Dollars with cents (numeric(14,2)); negative, non-finite or too large → null. */
export function usdAmount(v: unknown): number | null {
  const n = numeric(v);
  if (n === null || n < 0 || n >= 1e12) return null;
  return Math.round(n * 100) / 100;
}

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
 * "00971 50 000 0001", "+82 10-0000-0001", "(+7) 700-000-00-01" - 8 to 15 digits, in order, without repeats. A number
 * without "+" or "00" ("010-0000-0001") is left out: its country is unknown, so it cannot be matched.
 */
export function ledgerPhones(...texts: unknown[]): string[] {
  const out: string[] = [];
  for (const t of texts) {
    if (typeof t !== "string") continue;
    for (const m of t.normalize("NFKC").matchAll(PHONE_RUN_RE)) {
      let digits = m[0].replace(/\D/gu, "");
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

/** The close kind of a vehicle's contract (ctClose.kind), or null when it is not closed. */
function closeKindOf(v: Record<string, unknown> | undefined): string | null {
  if (!v || !isObject(v.ctClose)) return null;
  const k = v.ctClose.kind;
  return typeof k === "string" && k.trim() ? k.trim() : null;
}

const iso = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/** "· 건너뛴 차량 2건(번호 없음 1 · 바이어 코드 없음 1)" style counts, cut to ERP_MESSAGE_MAX. */
function joinWarnings(parts: string[]): string | null {
  const s = parts.filter(Boolean).join(" · ");
  return s ? [...s].slice(0, ERP_MESSAGE_MAX).join("") : null;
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
 * Read a ledger file (UTF-8 JSON, a BOM allowed) into the extract. `now` sets the import day (KST) of the stock days.
 * Throws ErpLedgerError when the file is not a ledger, has no vehicle or voucher list, or holds neither a buyer nor a
 * vehicle (an empty ledger would empty the mirror).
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
  const customers = Array.isArray(state.customers) ? state.customers : [];
  if (!customers.length && !state.vehicles.length) throw new ErpLedgerError("ERP 원장이 비어 있습니다 (바이어 · 차량 0건) — 불러오지 않았습니다");
  const day = kstDay(opts.now ?? new Date());
  const bands = ageBandsOf(state.settings);
  const warnings: string[] = version ? [`원장 형식 버전 ${version} — 버전 ${ERP_LEDGER_VERSION} 로 읽었습니다`] : [];

  // the latest 입금 date of each vehicle (vouchers that are not cut; amounts and accounts are never read)
  const lastPaid = new Map<string, string>();
  for (const v of state.vouchers) {
    if (!isObject(v) || v.type !== "입금" || v.cut) continue;
    const vid = keyText(v.vid, 80);
    const date = ledgerDate(v.date);
    if (!vid || !date) continue;
    const prev = lastPaid.get(vid);
    if (!prev || date > prev) lastPaid.set(vid, date);
  }

  const vehicles = state.vehicles.filter(isObject);
  const byId = new Map<string, Record<string, unknown>>();
  for (const v of vehicles) {
    const id = keyText(v.id, 80);
    if (id && !byId.has(id)) byId.set(id, v);
  }

  // contracts
  const contracts: ErpContract[] = [];
  const seenVid = new Set<string>();
  let noId = 0;
  let noCode = 0;
  let dupVid = 0;
  for (const v of vehicles) {
    const contractDate = ledgerDate(v.contractDate);
    if (!contractDate || (v.status !== "계약완료" && v.status !== "판매완료")) continue;
    const vid = keyText(v.id, 80);
    if (!vid) {
      noId += 1;
      continue;
    }
    if (seenVid.has(vid)) {
      dupVid += 1;
      continue;
    }
    const buyer = keyText(v.customer, 80);
    if (!buyer) {
      noCode += 1;
      continue;
    }
    seenVid.add(vid);
    const refId = keyText(v.ctRef, 80);
    const ref = refId && refId !== vid ? byId.get(refId) : undefined;
    const kind = closeKindOf(v) ?? closeKindOf(ref);
    const outDate = ledgerDate(v.outDate);
    const shipped = v.outStatus === "출고완료" || outDate !== null;
    const inDate = ledgerDate(v.inDate);
    const contractNo = keyText(v.contractNo, 64);
    const c: ErpContract = {
      erp_vid: vid,
      buyer_code: buyer,
      contract_no: contractNo,
      contract_date: contractDate,
      model: cleanText(v.model, 120),
      year: modelYear(v.year),
      vin_tail: vinTail(v.vin),
      amount_krw: krwAmount(v.salesKrw),
      amount_usd: usdAmount(v.salesUsd),
      received_krw: krwAmount(v.received) ?? 0,
      last_paid_date: lastPaid.get(vid) ?? null,
      status: kind ? "종결" : v.status === "판매완료" ? "완납" : "진행",
      close_kind: kind === "final" || kind === "terminated" ? kind : null,
      paid_date: ledgerDate(v.paidDate),
      in_date: inDate,
      out_date: outDate,
      shipped,
      doc: contractDoc(v.ctDoc),
      stock_days: null,
      band: null,
    };
    if (!shipped) {
      c.stock_days = stockDays(c, day);
      c.band = c.stock_days === null ? null : ageBand(c.stock_days, bands);
    }
    contracts.push(c);
  }
  const skipped = noId + noCode + dupVid;
  if (skipped) {
    const why = [noId ? `번호 없음 ${noId}` : "", noCode ? `바이어 코드 없음 ${noCode}` : "", dupVid ? `번호 중복 ${dupVid}` : ""].filter(Boolean).join(" · ");
    warnings.push(`건너뛴 계약 ${skipped}건(${why})`);
  }

  // buyers: the ERP's buyer master, then codes that appear only on contracts
  const buyers: ErpBuyer[] = [];
  const byCode = new Map<string, ErpBuyer>();
  let badCode = 0;
  let dupCode = 0;
  for (const c of customers) {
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
  if (badCode) warnings.push(`코드 없는 바이어 ${badCode}건 제외`);
  if (dupCode) warnings.push(`중복 바이어 코드 ${dupCode}건 제외(처음 것만)`);

  return { exported_at: exportedAt, age_bands: bands, buyers, contracts, warning: joinWarnings(warnings) };
}
