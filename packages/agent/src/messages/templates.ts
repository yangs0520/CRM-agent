/**
 * Boilerplate types (정형 문구, kit 0.12.0, PRD §3 D28, docs/FILE_PHOTO_DM_REVIEW.md §5): a versioned register of
 * message types in Korean and English (Q109) with {{variable}} slots, approved by a person before use (Q108: the v1
 * texts are new, templates-seed.ts). A draft made from a type (the screen's TEMPLATE_DRAFT, cloud/bridge.ts) is an
 * ordinary draft dispatch: the same approval, consent and sending path as a typed message - the VM fills the slots
 * from their sources, never from the screen:
 *
 *   buyer_name      the ERP buyer's name (crm_erp_buyers) when the customer is linked to a buyer of the mirror, else the
 *                   customer's own profile name (Telegram first + last name once they have written to the company
 *                   account - the Business bot reports the name they set; WhatsApp profile name) - never a name the
 *                   company saved (contacts, the stored customer name)
 *   company         G9 AUTO TRADERS
 *   contract_no · contract_date · doc_kind · model · year · vin_last6 · amount · currency · received · unpaid ·
 *   paid_date · release_date
 *                   the ERP mirror rows (crm_erp_contracts) of the linked buyer the draft names by erp_vid (1-10 rows;
 *                   never a terminated line). Several rows: the vehicle values (model, year, vin_last6) one per row in
 *                   the order given, the contract values (number, date, document) each distinct value once, all joined
 *                   with ", "; amount and currency = the sum in the rows' common contract currency (the ERP document's
 *                   terms.currency; none on record: KRW for a row without a dollar amount) when it is KRW or USD and
 *                   every row has its amount in it - never the won conversion of a contract in another currency;
 *                   received and unpaid only in KRW (the mirror keeps won only); paid_date = the latest of each row's
 *                   paid date (완납일), else its last payment day, and
 *                   release_date the latest out date - each only when every row has one. Dates YYYY-MM-DD; amounts
 *                   with thousands commas (dollars with cents only when there are cents); doc_kind "P/I" · "정식
 *                   계약서(01차)" (ko) or "proforma invoice (P/I)" · "sales contract (revision 01)" (en)
 *   g9_bank         the ERP seller settings (crm_erp_seller, Q110): bank, account, beneficiary, SWIFT as labelled lines
 *                   - refused without a seller account
 *   bl_no · vessel · eta
 *                   typed by staff, checked: B/L ^[A-Z]{4}[0-9]{6,12}$, vessel 1-60 characters without a run of three
 *                   digits, ETA a calendar day YYYY-MM-DD
 *   page_url        the live address of a released STUDIO page made for this customer (messages/gates.ts pageLink)
 *
 * renderTemplate refuses a missing required value (naming the variable), anything left of "{{" and a result outside
 * 1-1,000 characters. data.template of the dispatch keeps references and a fingerprint of the ERP values used (rows by
 * erp_vid, the seller account when g9_bank is used, the ERP buyer name) - never a copy of the ERP values (Q89 · Q90);
 * approval and the Telegram sender recompute it (messages/gates.ts) and refuse when it changed.
 *
 * Commands: `crm templates seed` (v1 rows when absent), `list [--all] [--brief]`, `approve <T01|all> --by <name>`
 * (proposed → active; the type's older active version → retired; one type taken out of use with nothing proposed: its
 * newest retired version active again), `retire <Txx> --by <name>` (until `approve <Txx>`; the summary line counts such
 * types as 사용 중지 and `list` names them, so "none in use" is not read as "none seeded"). Output is Korean.
 */
import { createHash } from "node:crypto";
import { CONTRACT_COLUMNS, contractUnpaid, readSeller, type ContractRow, type ErpSellerRow } from "../erp/buyers.js";
import type { Db, Queryable } from "../storage/db.js";
import { migrate } from "../storage/migrations.js";
import { isPlaceholderName } from "./aliases.js";
import { SEED_TEMPLATES } from "./templates-seed.js";

export type TemplatePurpose = "reply" | "service" | "proposal";
export type TemplateStatus = "proposed" | "active" | "retired";
export const TEMPLATE_LANGS = ["ko", "en"] as const;
export type TemplateLang = (typeof TEMPLATE_LANGS)[number];
export const TEMPLATE_PURPOSES: readonly TemplatePurpose[] = ["reply", "service", "proposal"];
export const TEMPLATE_ID_RE = /^T[0-9]{2}$/u;
/** The company as every text names it (D-7.1 name). */
export const COMPANY_NAME = "G9 AUTO TRADERS";
/** A rendered text: what the customer gets, 1-1,000 characters (= cloud/bridge.ts MAX_DRAFT_CHARS). */
export const MAX_TEMPLATE_CHARS = 1000;
/** ERP rows one draft may name. */
export const MAX_ERP_ROWS = 10;
/** The screen's badge words of the purposes. */
export const PURPOSE_KO: Readonly<Record<TemplatePurpose, string>> = { reply: "답장", service: "서비스", proposal: "차량 제안" };
const STATUS_KO: Readonly<Record<TemplateStatus, string>> = { proposed: "승인 대기", active: "사용 중", retired: "지난 판" };

export type VariableSource = "erp_buyer|profile" | "constant" | "erp" | "erp_seller" | "manual" | "studio";

/** One variable of a type (crm_templates.variables). */
export interface TemplateVariable {
  name: string;
  source: VariableSource;
  required: boolean;
  format: string;
}

/** The catalogue: every variable a body may use, where its value comes from, its format and its Korean label. */
export const VARIABLES: Readonly<Record<string, { source: VariableSource; format: string; label: string }>> = {
  buyer_name: { source: "erp_buyer|profile", format: "name", label: "바이어 이름" },
  company: { source: "constant", format: "text", label: "회사 이름" },
  contract_no: { source: "erp", format: "text", label: "계약 번호" },
  contract_date: { source: "erp", format: "date", label: "계약일" },
  doc_kind: { source: "erp", format: "doc", label: "문서 (P/I · 정식 n차)" },
  model: { source: "erp", format: "text", label: "차종" },
  year: { source: "erp", format: "year", label: "연식" },
  vin_last6: { source: "erp", format: "vin6", label: "VIN 끝 6자리" },
  amount: { source: "erp", format: "amount", label: "계약 금액" },
  currency: { source: "erp", format: "currency", label: "통화" },
  received: { source: "erp", format: "amount_krw", label: "받은 금액(원화)" },
  unpaid: { source: "erp", format: "amount_krw", label: "미수금(원화)" },
  paid_date: { source: "erp", format: "date", label: "입금일 · 완납일" },
  release_date: { source: "erp", format: "date", label: "출고일" },
  g9_bank: { source: "erp_seller", format: "bank_block", label: "G9 계좌 (ERP 판매자 설정)" },
  bl_no: { source: "manual", format: "bl", label: "B/L 번호" },
  vessel: { source: "manual", format: "vessel", label: "선박" },
  eta: { source: "manual", format: "date", label: "도착 예정일(ETA)" },
  page_url: { source: "studio", format: "https_url", label: "사진 페이지 주소" },
};
export const ERP_VARIABLES: readonly string[] = Object.keys(VARIABLES).filter((n) => VARIABLES[n]!.source === "erp");
export const MANUAL_VARIABLES = ["bl_no", "vessel", "eta"] as const;
export type ManualVariable = (typeof MANUAL_VARIABLES)[number];

/**
 * What a type requires of its ERP rows beyond their values (VM only): T04 송금 안내 only for rows still owing (진행, and
 * not paid up where the won amount tells), T06 완납 확인 only for rows the ERP holds as paid in full (완납, or closed as
 * final), T07 출고 only for rows shipped. A type with {{amount}} also takes every line of each contract it names
 * (missingContractLines: a contract of several vehicles is one line per vehicle, each with its share).
 */
export const ROW_CONDITIONS: Readonly<Record<string, "owing" | "paid_full" | "shipped">> = { T04: "owing", T06: "paid_full", T07: "shipped" };

/**
 * The types whose text answers a message of the customer ("연락 주셔서 감사합니다", "보내 주신 내용을 접수했습니다"): not
 * for a recipient the company has never been in touch with ([최초 연락], Q111).
 */
export const ANSWER_TYPES: ReadonlySet<string> = new Set(["T01", "T02"]);

export interface TemplateRow {
  type_id: string;
  version: number;
  status: TemplateStatus;
  purpose: TemplatePurpose;
  name_ko: string;
  bodies: Record<TemplateLang, string>;
  variables: TemplateVariable[];
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
}

/** A template refusal (Korean, no value of a customer or of the ERP). */
export class TemplateError extends Error {
  override name = "TemplateError";
}

const SLOT_G = /\{\{([a-z0-9_]+)\}\}/gu;

/** The variable names of a body in their order (each once). */
export function slotsOf(body: string): string[] {
  return [...new Set([...body.matchAll(SLOT_G)].map((m) => m[1]!))];
}

/** The variables of a type from its bodies (Korean order first), from the catalogue - every one required. */
export function templateVariables(bodies: Readonly<Record<TemplateLang, string>>): TemplateVariable[] {
  const names = [...new Set([...slotsOf(bodies.ko), ...slotsOf(bodies.en)])];
  return names.map((name) => {
    const v = VARIABLES[name];
    return { name, source: v?.source ?? "constant", required: true, format: v?.format ?? "text" };
  });
}

/**
 * Why a type cannot be used (Korean), or null: its id, name and purpose, both bodies (1-1,000 characters without a
 * slot, no control character but line breaks, no "{{" outside a slot), every slot a variable of the catalogue and
 * listed in `variables`, and both languages using the same variables.
 */
export function templateProblem(t: Pick<TemplateRow, "type_id" | "name_ko" | "purpose" | "bodies" | "variables">): string | null {
  if (!TEMPLATE_ID_RE.test(t.type_id)) return "유형 번호는 T01 같은 모양입니다";
  if (typeof t.name_ko !== "string" || !t.name_ko.trim() || [...t.name_ko].length > 40) return `${t.type_id}: 이름은 1 ~ 40자입니다`;
  if (!TEMPLATE_PURPOSES.includes(t.purpose)) return `${t.type_id}: 목적은 답장 · 서비스 · 차량 제안입니다`;
  const listed = new Set((Array.isArray(t.variables) ? t.variables : []).map((v) => v?.name));
  const sets: string[] = [];
  for (const lang of TEMPLATE_LANGS) {
    const body = t.bodies?.[lang];
    if (typeof body !== "string" || !body.trim()) return `${t.type_id}: ${lang} 문구가 없습니다`;
    if ([...body].length > MAX_TEMPLATE_CHARS) return `${t.type_id}: ${lang} 문구가 ${MAX_TEMPLATE_CHARS}자를 넘습니다`;
    if (/[\p{Cc}\p{Cf}]/u.test(body.replace(/\n/gu, ""))) return `${t.type_id}: ${lang} 문구에 제어 · 보이지 않는 글자가 있습니다`;
    if (body.replace(SLOT_G, "").includes("{{")) return `${t.type_id}: ${lang} 문구에 닫히지 않은 {{ 가 있습니다`;
    const slots = slotsOf(body);
    const unknown = slots.filter((s) => !Object.hasOwn(VARIABLES, s));
    if (unknown.length) return `${t.type_id}: 모르는 변수 ${unknown.map((s) => `{{${s}}}`).join(", ")}`;
    const unlisted = slots.filter((s) => !listed.has(s));
    if (unlisted.length) return `${t.type_id}: 변수 목록에 없는 변수 ${unlisted.map((s) => `{{${s}}}`).join(", ")}`;
    sets.push([...slots].sort().join(","));
  }
  if (sets[0] !== sets[1]) return `${t.type_id}: 한국어 · 영어 문구의 변수가 다릅니다`;
  return null;
}

/** Values to fill a type with: a string, or null / absent when there is none. */
export type TemplateValues = Readonly<Record<string, string | null | undefined>>;

/**
 * The text of a type in one language with its values: each {{slot}} replaced once (a value is never read as a slot
 * again). A required variable without a value is refused naming it; an optional one becomes "". Anything left of "{{"
 * is refused, and so is a result outside 1-1,000 characters.
 */
export function renderTemplate(row: Pick<TemplateRow, "type_id" | "bodies" | "variables">, lang: TemplateLang, values: TemplateValues): string {
  const body = row.bodies?.[lang];
  if (typeof body !== "string" || !body.trim()) throw new TemplateError(`${row.type_id} 에 ${lang === "ko" ? "한국어" : "영어"} 문구가 없습니다`);
  const specs = new Map((row.variables ?? []).map((v) => [v.name, v]));
  const missing: string[] = [];
  const out = body.replace(SLOT_G, (slot, name: string) => {
    const v = values[name];
    if (typeof v === "string" && v !== "") return v;
    if (specs.get(name)?.required === false) return "";
    missing.push(name);
    return slot;
  });
  if (missing.length) {
    throw new TemplateError(`정형 문구에 넣을 값이 없습니다: ${[...new Set(missing)].map((n) => `{{${n}}}${VARIABLES[n] ? ` (${VARIABLES[n]!.label})` : ""}`).join(", ")}`);
  }
  if (out.includes("{{")) throw new TemplateError("정형 문구에 채우지 못한 자리({{)가 남았습니다 — 보내지 않습니다");
  const n = [...out].length;
  if (!out.trim() || n > MAX_TEMPLATE_CHARS) throw new TemplateError(`메시지는 1 ~ ${MAX_TEMPLATE_CHARS.toLocaleString("en-US")}자입니다 (지금 ${n.toLocaleString("en-US")}자)`);
  return out;
}

// ------------------------------------------------------------------ value formats

/** "30,000,000" (KRW, whole won) · "18,000.50" (USD - cents only when there are cents). */
export function formatAmount(n: number, currency: "KRW" | "USD"): string {
  const fixed = currency === "USD" && Math.round(n * 100) % 100 !== 0 ? (Math.round(n * 100) / 100).toFixed(2) : String(Math.round(n));
  const [int, frac] = fixed.split(".");
  return `${int!.replace(/\B(?=(\d{3})+(?!\d))/gu, ",")}${frac ? `.${frac}` : ""}`;
}

/** The ERP document label in a message: "P/I" · "정식 계약서(01차)" (ko), "proforma invoice (P/I)" · "sales contract (revision 01)" (en). */
export function formatDocKind(doc: string | null, lang: TemplateLang): string | null {
  if (!doc) return null;
  const rev = /^정식\s*(\d{2})차$/u.exec(doc);
  if (doc === "P/I") return lang === "ko" ? "P/I" : "proforma invoice (P/I)";
  if (rev) return lang === "ko" ? `정식 계약서(${rev[1]}차)` : `sales contract (revision ${rev[1]})`;
  if (doc === "정식") return lang === "ko" ? "정식 계약서" : "sales contract";
  return doc;
}

/** The G9 bank block (T04): labelled lines of the ERP seller settings; null without a bank or an account. */
export function bankBlock(seller: Pick<ErpSellerRow, "bank" | "account" | "beneficiary" | "swift"> | null, lang: TemplateLang): string | null {
  if (!seller?.bank || !seller.account || !/\d/u.test(seller.account)) return null;
  const l = lang === "ko" ? { bank: "은행", account: "계좌번호", beneficiary: "예금주" } : { bank: "Bank", account: "Account No.", beneficiary: "Beneficiary" };
  return [
    `${l.bank}: ${seller.bank}`,
    `${l.account}: ${seller.account}`,
    ...(seller.beneficiary ? [`${l.beneficiary}: ${seller.beneficiary}`] : []),
    ...(seller.swift ? [`SWIFT: ${seller.swift}`] : []),
  ].join("\n");
}

/** A calendar day YYYY-MM-DD that exists. */
export const isCalendarDay = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/u.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

export const BL_NO_RE = /^[A-Z]{4}[0-9]{6,12}$/u;

export interface ManualValues {
  bl_no?: string;
  vessel?: string;
  eta?: string;
}

/**
 * The values staff type for T08 (the screen's `manual`), checked: B/L ^[A-Z]{4}[0-9]{6,12}$, vessel 1-60 characters
 * without a run of three digits or a control / invisible character, ETA a calendar day YYYY-MM-DD. Empty ones are
 * left out. Korean reason when one is wrong.
 */
export function checkManual(raw: unknown): { ok: true; manual: ManualValues } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, manual: {} };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "직접 입력 값의 형식이 잘못되었습니다" };
  const r = raw as Record<string, unknown>;
  const extra = Object.keys(r).filter((k) => !(MANUAL_VARIABLES as readonly string[]).includes(k));
  if (extra.length) return { ok: false, error: `직접 입력할 수 없는 항목입니다: ${extra[0]!.slice(0, 40)}` };
  const manual: ManualValues = {};
  for (const k of MANUAL_VARIABLES) {
    const v = r[k];
    if (v === undefined || v === null || v === "") continue;
    if (typeof v !== "string") return { ok: false, error: `${VARIABLES[k]!.label} 형식이 잘못되었습니다` };
    const t = v.trim();
    if (!t) continue;
    if (k === "bl_no" && !BL_NO_RE.test(t)) return { ok: false, error: "B/L 번호는 영문 대문자 4자 + 숫자 6 ~ 12자리입니다 (예: ABCD123456)" };
    if (k === "vessel" && ([...t].length > 60 || /\d{3}/u.test(t) || /[\p{Cc}\p{Cf}]/u.test(t) || t.includes("{{"))) {
      return { ok: false, error: "선박 이름은 60자까지, 숫자 3자리가 이어지지 않게 적으세요" };
    }
    if (k === "eta" && !isCalendarDay(t)) return { ok: false, error: "도착 예정일(ETA)은 YYYY-MM-DD 로 적으세요" };
    manual[k] = t;
  }
  return { ok: true, manual };
}

// ------------------------------------------------------------------ ERP values

/** The mirror rows of these erp_vids (unknown ones are left out), in the order given. */
export async function contractRows(q: Queryable, vids: readonly string[]): Promise<ContractRow[]> {
  const wanted = [...new Set(vids)];
  if (!wanted.length) return [];
  const { rows } = await q.query<ContractRow>(`SELECT ${CONTRACT_COLUMNS} FROM crm_erp_contracts WHERE erp_vid = ANY($1::text[])`, [wanted]);
  const byVid = new Map(rows.map((r) => [r.erp_vid, r]));
  return wanted.flatMap((v) => (byVid.has(v) ? [byVid.get(v)!] : []));
}

const num = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const latest = (xs: ReadonlyArray<string | null>): string | null => (xs.some((x) => x === null) ? null : xs.reduce<string | null>((m, x) => (m === null || x! > m ? x : m), null));
const joined = (xs: ReadonlyArray<string | number | null>, distinct: boolean): string | null => {
  if (!xs.length || xs.some((x) => x === null || x === "")) return null;
  const s = xs.map(String);
  return (distinct ? [...new Set(s)] : s).join(", ");
};

/**
 * A row's contract currency: its ERP document's (ctDoc.terms.currency); none on record - KRW when the row has no dollar
 * amount (the ERP's default currency; a contract without a document has no other), else not known.
 */
const rowCurrency = (r: ContractRow): string | null => r.currency ?? (num(r.amount_usd) === null ? "KRW" : null);

/**
 * The ERP values of rows in one language, and the amounts as written (the account check allows them). The amount and
 * its currency only when every row has the same contract currency and an amount in it (KRW: amount_krw, USD:
 * amount_usd) - never the won conversion of a contract in another currency.
 */
export function erpValues(rows: readonly ContractRow[], lang: TemplateLang): { values: Record<string, string | null>; amounts: string[] } {
  const curs = rows.map(rowCurrency);
  const common = rows.length > 0 && curs.every((c) => c !== null && c === curs[0]) ? curs[0]! : null;
  const column = common === "KRW" ? "amount_krw" : common === "USD" ? "amount_usd" : null;
  const currency = column && rows.every((r) => num(r[column]) !== null) ? (common as "KRW" | "USD") : null;
  const amount = currency ? formatAmount(rows.reduce((s, r) => s + num(r[column!])!, 0), currency) : null;
  const received = currency === "KRW" ? formatAmount(rows.reduce((s, r) => s + (num(r.received_krw) ?? 0), 0), "KRW") : null;
  const unpaidEach = rows.map((r) => contractUnpaid({ status: r.status, amount_krw: num(r.amount_krw), received_krw: num(r.received_krw) ?? 0 }));
  const unpaid = currency === "KRW" && unpaidEach.every((u) => u !== null) ? formatAmount(unpaidEach.reduce<number>((s, u) => s + u!, 0), "KRW") : null;
  const values: Record<string, string | null> = {
    contract_no: joined(rows.map((r) => r.contract_no), true),
    contract_date: joined(rows.map((r) => r.contract_date), true),
    doc_kind: joined(rows.map((r) => formatDocKind(r.doc, lang)), true),
    model: joined(rows.map((r) => r.model), false),
    year: joined(rows.map((r) => r.year), false),
    vin_last6: joined(rows.map((r) => r.vin_tail), false),
    amount,
    currency,
    received,
    unpaid,
    paid_date: rows.length ? latest(rows.map((r) => r.paid_date ?? r.last_paid_date)) : null,
    release_date: rows.length ? latest(rows.map((r) => (r.shipped ? r.out_date : null))) : null,
  };
  return { values, amounts: [amount, received, unpaid].filter((x): x is string => x !== null) };
}

/**
 * The ERP rows a draft names, checked: each found (the mirror may have changed since the screen read it), each the
 * linked buyer's, none terminated (파기), none a 견적 line (kit 0.12.9: a vehicle of a P/I-only document - no contract
 * yet, no 계약번호 for the text), and the type's own condition (T04 still owing, T06 paid in full, T07 shipped).
 */
export function checkContractRows(rows: readonly ContractRow[], wanted: readonly string[], buyerCode: string, typeId: string): void {
  const n = new Set(wanted).size;
  if (rows.length !== n) throw new TemplateError(`ERP 계약 줄 ${n - rows.length}개를 찾지 못했습니다 — ERP 원장이 바뀌었을 수 있습니다. 화면을 새로 고친 뒤 다시 고르세요`);
  if (rows.some((r) => r.buyer_code !== buyerCode)) throw new TemplateError("이 고객의 바이어 계약이 아닌 줄이 있습니다 — 그 바이어의 계약 줄만 고르세요");
  if (rows.some((r) => r.close_kind === "terminated")) throw new TemplateError("파기된 계약 줄은 쓸 수 없습니다");
  if (rows.some((r) => r.status === "견적")) throw new TemplateError(QUOTE_ROW_REFUSED);
  const cond = ROW_CONDITIONS[typeId];
  const owing = (r: ContractRow) => r.status === "진행" && contractUnpaid({ status: r.status, amount_krw: num(r.amount_krw), received_krw: num(r.received_krw) ?? 0 }) !== 0;
  if (cond === "owing" && !rows.every(owing)) throw new TemplateError(`ERP 에서 완납 · 종결된 계약 줄이 있습니다 — ${typeId} 송금 안내는 대금이 남은 계약(진행)에만 씁니다`);
  if (cond === "paid_full" && !rows.every((r) => r.status === "완납" || (r.status === "종결" && r.close_kind === "final"))) {
    throw new TemplateError(`ERP 에서 완납이 아닌 계약 줄이 있습니다 — ${typeId} 완납 확인은 완납한 계약에만 씁니다`);
  }
  if (cond === "shipped" && !rows.every((r) => r.shipped)) throw new TemplateError(`ERP 에서 출고되지 않은 계약 줄이 있습니다 — ${typeId} 는 출고한 차량에만 씁니다`);
}

/** Kit 0.12.9: a 견적 line (P/I-only document) named for a template - the screen's picker says the same (TPL_ROW_WHY.quote). */
export const QUOTE_ROW_REFUSED = "견적(P/I)만 있는 줄은 쓸 수 없습니다 — ERP 에서 계약이 된 뒤 고르세요";

/** Why a type with {{amount}} cannot take these rows: the lines of their contracts left out, or the currency. */
export const CONTRACT_LINES_MISSING = "여러 대 계약은 그 계약의 차량 줄을 모두 고르세요 — 계약 금액은 계약의 모든 차량 줄을 더한 값입니다";
export const AMOUNT_UNKNOWN = "고른 계약 줄의 계약 통화가 서로 다르거나 ERP 에 그 통화(KRW · USD)의 계약 금액이 없습니다 — 같은 통화의 계약 줄만 고르세요";

/**
 * How many lines of the contracts these rows belong to (same contract number, the same buyer, not terminated) are not
 * among them: each vehicle of a contract is its own mirror line with its share of the amount (ERP R-04.4).
 */
export async function missingContractLines(q: Queryable, rows: readonly ContractRow[], buyerCode: string): Promise<number> {
  const nos = [...new Set(rows.map((r) => r.contract_no).filter((x): x is string => !!x))];
  if (!nos.length) return 0;
  const have = new Set(rows.map((r) => r.erp_vid));
  const { rows: lines } = await q.query<{ erp_vid: string }>(
    "SELECT erp_vid FROM crm_erp_contracts WHERE contract_no = ANY($1::text[]) AND buyer_code = $2 AND close_kind IS DISTINCT FROM 'terminated'",
    [nos, buyerCode],
  );
  return lines.filter((l) => !have.has(l.erp_vid)).length;
}

/** The buyer a customer is linked to (crm_buyer_links), and whether the ERP mirror has it. */
export async function linkedBuyer(q: Queryable, customerId: string): Promise<{ code: string; in_erp: boolean } | null> {
  const { rows } = await q.query<{ code: string; in_erp: boolean }>(
    `SELECT l.buyer_code AS code, b.code IS NOT NULL AS in_erp FROM crm_buyer_links l LEFT JOIN crm_erp_buyers b ON b.code = l.buyer_code
      WHERE l.customer_id = $1 AND l.buyer_code IS NOT NULL`,
    [customerId],
  );
  return rows[0] ? { code: rows[0].code, in_erp: rows[0].in_erp === true } : null;
}

/**
 * A name as {{buyer_name}} takes it: control, format and line separator characters as spaces, runs of white space as
 * one, trimmed, at most 80 characters; null for none, a placeholder (messages/aliases.ts) or anything with "{{". Kit
 * 0.12.11 review (L2): buyers.json carries an ERP buyer's name read so (text_name), so the screen's preview fills the
 * slot with exactly what the VM puts in.
 */
export function nameText(v: string | null | undefined): string | null {
  const s = (v ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/gu, " ").trim();
  if (!s || s.includes("{{") || isPlaceholderName(s)) return null;
  return [...s].slice(0, 80).join("");
}

/**
 * buyer_name: the ERP buyer's name (the customer is linked to a buyer of the mirror), else the customer's own profile
 * name - on Telegram the first and last name once the customer has written to the company account (the worker then
 * holds the name the customer set, from the Business bot; a customer made from a contact holds the name the company
 * saved until then), on WhatsApp the profile name. Never the stored customer name or a contact's name.
 */
export async function buyerNameFor(q: Queryable, customerId: string, erpBuyerCode: string | null): Promise<{ name: string | null; source: "erp" | "profile" | null }> {
  if (erpBuyerCode) {
    const { rows } = await q.query<{ name: string }>("SELECT name FROM crm_erp_buyers WHERE code = $1", [erpBuyerCode]);
    const name = nameText(rows[0]?.name);
    if (name) return { name, source: "erp" };
  }
  const { rows } = await q.query<{ channel: string; first_name: string | null; last_name: string | null; tg_in: Date | string | null; profile_name: string | null }>(
    `SELECT c.channel, t.first_name, t.last_name, t.last_inbound_at AS tg_in, w.profile_name
       FROM crm_customers c LEFT JOIN crm_tg_contacts t ON t.customer_id = c.customer_id LEFT JOIN crm_wa_contacts w ON w.customer_id = c.customer_id
      WHERE c.customer_id = $1`,
    [customerId],
  );
  const r = rows[0];
  if (!r) return { name: null, source: null };
  const name = ownProfileName(r);
  return { name, source: name ? "profile" : null };
}

/**
 * The customer's own profile name as {{buyer_name}} takes it without an ERP buyer (buyerNameFor; customers.json
 * profile_name, the screen's preview): on Telegram the first and last name once the customer has written (tg_in set),
 * on WhatsApp the profile name; null otherwise.
 */
export function ownProfileName(r: { channel: string | null; first_name: string | null; last_name: string | null; tg_in: Date | string | null; profile_name: string | null }): string | null {
  return (r.channel ?? "").trim().toLowerCase() === "telegram" ? (r.tg_in ? nameText([r.first_name, r.last_name].filter(Boolean).join(" ")) : null) : nameText(r.profile_name);
}

// ------------------------------------------------------------------ fingerprint

/** What a draft's ERP fingerprint is made of (data.template): the rows by erp_vid, the variables, the buyer. */
export interface FingerprintInput {
  erp_vids: readonly string[];
  vars: readonly string[];
  buyer_code: string | null;
}

/** The variables of a list that read ERP rows. */
export const usesErp = (vars: readonly string[]): boolean => vars.some((v) => VARIABLES[v]?.source === "erp");

/** The mirror columns each ERP variable is made of (erpValues). */
const VAR_COLUMNS: Readonly<Record<string, readonly (keyof ContractRow)[]>> = {
  contract_no: ["contract_no"],
  contract_date: ["contract_date"],
  doc_kind: ["doc"],
  model: ["model"],
  year: ["year"],
  vin_last6: ["vin_tail"],
  amount: ["currency", "amount_krw", "amount_usd"],
  currency: ["currency", "amount_krw", "amount_usd"],
  received: ["currency", "amount_krw", "amount_usd", "received_krw"],
  unpaid: ["currency", "amount_krw", "amount_usd", "received_krw", "status"],
  paid_date: ["paid_date", "last_paid_date"],
  release_date: ["shipped", "out_date"],
};

/** The fingerprint of G9's seller settings (bank, account, beneficiary, SWIFT) - SHA-256 hex; "none" hashed without a row. */
export async function sellerFingerprint(q: Queryable): Promise<string> {
  const s = await readSeller(q);
  const seller = s ? [s.account_digits, s.bank, s.account, s.beneficiary, s.swift] : "none";
  return createHash("sha256").update(JSON.stringify({ v: 1, seller })).digest("hex");
}

/**
 * The fingerprint of the ERP values a draft used: its rows (the buyer, the close kind and the columns its variables
 * are made of - a payment recorded on the contract does not change a text without amounts; a vanished row as absent),
 * the seller settings when g9_bank is used and the ERP buyer's name when buyer_name is - SHA-256 hex. The import id is
 * not part of it (it changes with every import). The rows' type conditions (T04 · T06 · T07) are checked again on
 * their own (messages/gates.ts draftGates → checkContractRows).
 */
export async function templateFingerprint(q: Queryable, t: FingerprintInput): Promise<string> {
  const vids = usesErp(t.vars) ? [...new Set(t.erp_vids)].sort() : [];
  const rows = new Map((await contractRows(q, vids)).map((r) => [r.erp_vid, r]));
  const columns = [...new Set(t.vars.flatMap((v) => VAR_COLUMNS[v] ?? []))].sort();
  const value = (r: ContractRow, c: keyof ContractRow): unknown =>
    c === "shipped" ? r.shipped === true : c === "amount_krw" || c === "amount_usd" || c === "received_krw" || c === "year" ? num(r[c]) : (r[c] ?? null);
  const lines = vids.map((vid) => {
    const r = rows.get(vid);
    return r ? [r.erp_vid, r.buyer_code, r.close_kind, ...columns.map((c) => value(r, c))] : [vid, null];
  });
  const seller = t.vars.includes("g9_bank") ? await sellerFingerprint(q) : null;
  let buyer: unknown = null;
  if (t.vars.includes("buyer_name") && t.buyer_code) {
    const { rows: b } = await q.query<{ name: string }>("SELECT name FROM crm_erp_buyers WHERE code = $1", [t.buyer_code]);
    buyer = b[0]?.name ?? "none";
  }
  return createHash("sha256").update(JSON.stringify({ v: 2, columns, lines, seller, buyer })).digest("hex");
}

/** The close date of the ledger the mirror holds (YYYY-MM-DD), null before any import. */
export async function erpCloseDate(q: Queryable): Promise<string | null> {
  const { rows } = await q.query<{ d: string | null }>("SELECT to_char(close_date, 'YYYY-MM-DD') AS d FROM crm_erp_imports WHERE status = 'ok' ORDER BY import_id DESC LIMIT 1");
  return rows[0]?.d ?? null;
}

// ------------------------------------------------------------------ the register

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

type RawRow = Omit<TemplateRow, "created_at" | "decided_at" | "bodies" | "variables"> & { created_at: Date | string; decided_at: Date | string | null; bodies: unknown; variables: unknown };

function templateRow(r: RawRow): TemplateRow {
  const b = (typeof r.bodies === "string" ? JSON.parse(r.bodies) : r.bodies) as Record<string, unknown> | null;
  const v = (typeof r.variables === "string" ? JSON.parse(r.variables) : r.variables) as unknown;
  return {
    type_id: r.type_id,
    version: Number(r.version),
    status: r.status,
    purpose: r.purpose,
    name_ko: r.name_ko,
    bodies: { ko: typeof b?.ko === "string" ? b.ko : "", en: typeof b?.en === "string" ? b.en : "" },
    variables: Array.isArray(v)
      ? v.filter((x): x is TemplateVariable => !!x && typeof x === "object" && typeof (x as TemplateVariable).name === "string").map((x) => ({ name: x.name, source: x.source, required: x.required !== false, format: String(x.format ?? "text") }))
      : [],
    created_at: iso(r.created_at)!,
    decided_by: r.decided_by,
    decided_at: iso(r.decided_at),
  };
}

const COLUMNS = "type_id, version, status, purpose, name_ko, bodies, variables, created_at, decided_by, decided_at";

/** A person named for a decision: 1-80 characters, no control character. */
function decider(by: string | undefined): string {
  const b = (by ?? "").trim();
  if (!b || [...b].length > 80 || /[\p{Cc}\p{Cf}]/u.test(b)) throw new TemplateError("승인자 이름을 적으세요 (--by, 80자까지)");
  return b;
}

export class TemplateRepository {
  constructor(readonly db: Db) {}

  /** The seed rows (templates-seed.ts) not stored yet, inserted as proposed; returns them as "T01 v1". */
  async seed(at: string = new Date().toISOString()): Promise<string[]> {
    const added: string[] = [];
    for (const s of SEED_TEMPLATES) {
      const variables = templateVariables(s.bodies);
      const problem = templateProblem({ ...s, variables });
      if (problem) throw new TemplateError(`시드 문구 오류 — ${problem}`);
      const { rows } = await this.db.query<{ type_id: string }>(
        `INSERT INTO crm_templates (type_id, version, status, purpose, name_ko, bodies, variables, created_at)
         VALUES ($1, $2, 'proposed', $3, $4, $5::jsonb, $6::jsonb, $7) ON CONFLICT (type_id, version) DO NOTHING RETURNING type_id`,
        [s.type_id, s.version, s.purpose, s.name_ko, JSON.stringify(s.bodies), JSON.stringify(variables), at],
      );
      if (rows.length) added.push(`${s.type_id} v${s.version}`);
    }
    return added;
  }

  /** Every version by type and version; without `all` the retired ones are left out. */
  async list(opts: { all?: boolean } = {}): Promise<TemplateRow[]> {
    const { rows } = await this.db.query<RawRow>(`SELECT ${COLUMNS} FROM crm_templates ${opts.all ? "" : "WHERE status <> 'retired'"} ORDER BY type_id, version`);
    return rows.map(templateRow);
  }

  async get(typeId: string, version: number, q: Queryable = this.db): Promise<TemplateRow | null> {
    const { rows } = await q.query<RawRow>(`SELECT ${COLUMNS} FROM crm_templates WHERE type_id = $1 AND version = $2`, [typeId, version]);
    return rows[0] ? templateRow(rows[0]) : null;
  }

  /** The active version of each type, by type. */
  async active(q: Queryable = this.db): Promise<TemplateRow[]> {
    const { rows } = await q.query<RawRow>(`SELECT ${COLUMNS} FROM crm_templates WHERE status = 'active' ORDER BY type_id`);
    return rows.map(templateRow);
  }

  /** Types with an active version, and types with a version waiting for approval. */
  async counts(): Promise<{ active: number; proposed: number }> {
    const { rows } = await this.db.query<{ active: number; proposed: number }>(
      "SELECT count(DISTINCT type_id) FILTER (WHERE status = 'active')::int AS active, count(DISTINCT type_id) FILTER (WHERE status = 'proposed')::int AS proposed FROM crm_templates",
    );
    return { active: rows[0]?.active ?? 0, proposed: rows[0]?.proposed ?? 0 };
  }

  /** Types taken out of use (`retire`): every version retired, nothing proposed - `approve <Txx>` brings one back. */
  async stopped(q: Queryable = this.db): Promise<string[]> {
    const { rows } = await q.query<{ type_id: string }>("SELECT type_id FROM crm_templates GROUP BY type_id HAVING bool_and(status = 'retired') ORDER BY type_id");
    return rows.map((r) => r.type_id);
  }

  /**
   * Approve the newest proposed version of a type (or of every type: "all"): it becomes active, the type's active
   * version and older proposed ones retired - one transaction. A version that fails templateProblem is refused. One
   * type with nothing proposed and nothing active (retired with `retire`): its newest retired version is used again
   * (`restored`).
   */
  async approve(target: string, by: string, at: string = new Date().toISOString()): Promise<Array<{ type_id: string; version: number; retired: number | null; restored?: boolean }>> {
    const who = decider(by);
    if (target !== "all" && !TEMPLATE_ID_RE.test(target)) throw new TemplateError("승인할 유형은 T01 같은 번호 또는 all 입니다");
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<RawRow>(
        `SELECT ${COLUMNS} FROM crm_templates WHERE ($1::text IS NULL AND status IN ('proposed', 'active')) OR type_id = $1 ORDER BY type_id, version FOR UPDATE`,
        [target === "all" ? null : target],
      );
      const all = rows.map(templateRow);
      const types = [...new Set(all.filter((t) => t.status === "proposed").map((t) => t.type_id))];
      const retired = all.filter((t) => t.status === "retired");
      if (!types.length && target !== "all" && retired.length && !all.some((t) => t.status === "active")) {
        // a type taken out of use: its newest retired version again
        const newest = retired[retired.length - 1]!;
        const problem = templateProblem(newest);
        if (problem) throw new TemplateError(`다시 쓸 수 없습니다 — ${problem}`);
        await tx.query("UPDATE crm_templates SET status = 'active', decided_by = $3, decided_at = $4 WHERE type_id = $1 AND version = $2", [target, newest.version, who, at]);
        return [{ type_id: target, version: newest.version, retired: null, restored: true }];
      }
      if (!types.length) {
        // `all` approves waiting versions only: a type taken out of use comes back one at a time, by its number
        const stopped = target === "all" ? await this.stopped(tx) : [];
        const hint = stopped.length ? ` — 사용 중지한 유형(${stopped.join(", ")})은 하나씩 다시 씁니다: sudo g9crm templates approve ${stopped[0]}` : "";
        throw new TemplateError(`승인할 정형 문구(승인 대기)가 없습니다${target === "all" ? hint : ` — ${target}`}`);
      }
      const done: Array<{ type_id: string; version: number; retired: number | null; restored?: boolean }> = [];
      for (const type of types) {
        const proposed = all.filter((t) => t.type_id === type && t.status === "proposed");
        const newest = proposed[proposed.length - 1]!;
        const problem = templateProblem(newest);
        if (problem) throw new TemplateError(`승인할 수 없습니다 — ${problem}`);
        const old = all.find((t) => t.type_id === type && t.status === "active") ?? null;
        await tx.query(
          "UPDATE crm_templates SET status = 'retired', decided_by = $3, decided_at = $4 WHERE type_id = $1 AND version <> $2 AND status IN ('active', 'proposed')",
          [type, newest.version, who, at],
        );
        await tx.query("UPDATE crm_templates SET status = 'active', decided_by = $3, decided_at = $4 WHERE type_id = $1 AND version = $2", [type, newest.version, who, at]);
        done.push({ type_id: type, version: newest.version, retired: old ? old.version : null });
      }
      return done;
    });
  }

  /** Stop using a type: its active version becomes retired (drafts already made keep their text). */
  async retire(typeId: string, by: string, at: string = new Date().toISOString()): Promise<{ type_id: string; version: number }> {
    const who = decider(by);
    if (!TEMPLATE_ID_RE.test(typeId)) throw new TemplateError("유형은 T01 같은 번호입니다");
    const { rows } = await this.db.query<{ version: number }>(
      "UPDATE crm_templates SET status = 'retired', decided_by = $2, decided_at = $3 WHERE type_id = $1 AND status = 'active' RETURNING version",
      [typeId, who, at],
    );
    if (!rows[0]) throw new TemplateError(`사용 중인 판이 없습니다 — ${typeId}`);
    return { type_id: typeId, version: Number(rows[0].version) };
  }
}

// ------------------------------------------------------------------ `crm templates`

export const TEMPLATE_COMMANDS = ["seed", "list", "approve", "retire"] as const;

export interface TemplatesCliDeps {
  openDb: () => Promise<Db>;
  out?: (line: string) => void;
  now?: () => Date;
}

const KST_MS = 9 * 3_600_000;
const kst = (at: string): string => `${new Date(Date.parse(at) + KST_MS).toISOString().slice(0, 16).replace("T", " ")} KST`;

/**
 * The summary line (`g9crm status` [정형 문구]): types in use and types waiting for approval, and the types taken out of
 * use when there are any (so "none in use" after `retire` is not read as "none seeded").
 */
export const templatesSummary = (c: { active: number; proposed: number; stopped?: number }): string =>
  `정형 문구: 사용 중 ${c.active}종 · 승인 대기 ${c.proposed}종${c.stopped ? ` · 사용 중지 ${c.stopped}종` : ""}`;
/** The line under the summary while types are taken out of use: which, and how one comes back. */
const stoppedLine = (types: readonly string[]): string =>
  `사용 중지: ${types.join(", ")} — 다시 쓰려면 sudo g9crm templates approve <유형> (예: ${types[0]}, 하나씩 · 지난 판 보기: sudo g9crm templates list --all)`;

/**
 * `crm templates seed | list [--all] [--brief] | approve <T01|all> --by <name> | retire <Txx> --by <name>`. Bad input
 * throws TemplateError (the CLI exits 2 with its Korean message). `list` prints the summary line first (--brief: only
 * that line), then every version with its texts and variables, so a person reads a text before approving it.
 */
export async function templatesCommand(sub: string | undefined, args: readonly string[], values: { all?: boolean; brief?: boolean; by?: string }, deps: TemplatesCliDeps): Promise<number> {
  const out = deps.out ?? ((line: string) => console.log(line));
  const now = deps.now ?? (() => new Date());
  if (!sub || !(TEMPLATE_COMMANDS as readonly string[]).includes(sub)) throw new TemplateError(`templates 다음에 ${TEMPLATE_COMMANDS.join(" · ")} 중 하나를 적으세요`);
  if ((sub === "approve" || sub === "retire") && args.length !== 1) throw new TemplateError(`templates ${sub} 다음에 유형 하나를 적으세요 (예: T01${sub === "approve" ? " 또는 all" : ""})`);
  if ((sub === "seed" || sub === "list") && args.length) throw new TemplateError(`templates ${sub} 는 유형을 받지 않습니다`);
  const by = sub === "approve" || sub === "retire" ? decider(values.by) : null;
  const db = await deps.openDb();
  try {
    await migrate(db);
    const repo = new TemplateRepository(db);
    const summary = async () => templatesSummary({ ...(await repo.counts()), stopped: (await repo.stopped()).length });
    const at = now().toISOString();
    switch (sub) {
      case "seed": {
        const added = await repo.seed(at);
        out(added.length ? `정형 문구 시드: 새로 넣음 ${added.join(", ")} — 승인 대기 (문구를 읽고 sudo g9crm templates approve <T01|all>)` : "정형 문구 시드: 이미 있음 — 새로 넣은 것 없음");
        out(await summary());
        return 0;
      }
      case "list": {
        const stopped = await repo.stopped();
        out(templatesSummary({ ...(await repo.counts()), stopped: stopped.length }));
        if (values.brief) return 0;
        if (stopped.length) out(stoppedLine(stopped));
        const rows = await repo.list({ all: values.all === true });
        if (!rows.length && !stopped.length) out("정형 문구가 없습니다 — sudo g9crm templates seed");
        for (const t of rows) {
          const decided = t.decided_by && t.decided_at ? ` (${t.status === "active" ? "승인" : "결정"} ${t.decided_by} · ${kst(t.decided_at)})` : "";
          out(`${t.type_id} v${t.version} · ${t.name_ko} · ${PURPOSE_KO[t.purpose]} · ${STATUS_KO[t.status]}${decided}`);
          out(`  변수: ${t.variables.map((v) => `${v.name}(${VARIABLES[v.name]?.label ?? v.source})`).join(", ") || "없음"}`);
          for (const lang of TEMPLATE_LANGS) {
            out(`  [${lang}]`);
            for (const line of t.bodies[lang].split("\n")) out(`    ${line}`);
          }
        }
        return 0;
      }
      case "approve": {
        for (const d of await repo.approve(args[0]!, by!, at)) {
          out(d.restored ? `다시 씀: ${d.type_id} v${d.version} — 사용 중 (사용 중지했던 판)` : `승인함: ${d.type_id} v${d.version} — 사용 중${d.retired !== null ? ` (v${d.retired} 은 지난 판)` : ""}`);
        }
        out(await summary());
        return 0;
      }
      default: {
        const r = await repo.retire(args[0]!, by!, at);
        out(`사용 중지: ${r.type_id} v${r.version} — 지난 판 (이미 만든 초안의 문구는 그대로 · 다시 쓰려면 sudo g9crm templates approve ${r.type_id})`);
        out(await summary());
        return 0;
      }
    }
  } finally {
    await db.close();
  }
}
