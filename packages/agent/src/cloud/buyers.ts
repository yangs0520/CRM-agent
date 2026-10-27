/**
 * state/buyers.json for the Apps Script screen (kit 0.10.0, docs/BUYER_LINK_REVIEW.md §6, PRD Q88~Q95): every ERP
 * buyer of the read-only mirror (crm_erp_buyers · crm_erp_contracts, imported from the ERP's day-close ledger - Q89:
 * nothing here is edited on the screen), with the CRM customers linked to it (buyers/link.ts), its contracts newest
 * first and its ledger totals, the Telegram contact to start a conversation with, the contacts waiting for a person
 * (name candidates), and the state of the ERP import and of the company Telegram account session.
 *
 * What goes out (Q90, the review's table 4.3): code, country, name, phone, e-mail, messenger and aliases of a buyer;
 * contract number, date, model, year, the last six characters of the VIN, amounts, received, status, paid, release
 * and the document of each contract; billed / received / unpaid totals and the last payment day. Never costs,
 * margins, vendors, plate numbers, purchasers or memos (the mirror does not hold them). Full numbers and Telegram user
 * ids are ERP buyers' and their matched contacts' only (Q91): a name candidate - a contact nobody has confirmed - shows
 * its number as a hint ("+971 … 0002", buyers/link.ts phoneHint) and its user id only as the key of the screen's
 * request; a customer card keeps the last-4 rule unless it is linked (cloud/customers.ts).
 *
 * The buyer's Telegram (where BUYER_TG_DRAFT writes, buyers/link.ts telegramCustomerForBuyer): its matched contact or
 * a Telegram customer linked to it - never a contact whose CRM customer a person linked to another buyer or unlinked;
 * with that customer's [최초 연락] mark and language (kit 0.12.0), as customers.json lists only recent customers.
 *
 * Stock days and the stock band are given only for contracted vehicles not shipped - and not for a closed (종결)
 * contract, whose vehicle is no longer contracted - counted as the import counts them (erp/ledger.ts stockDays and
 * ageBand: days from the in-date to the import day, KST; bands from the ledger's settings, default 관심 30 · 장기 40 ·
 * 악성 60 days). A contract in progress without a KRW amount (USD only) owes an unknown amount: unpaid_krw null.
 *
 * Size guard: at most 2,000 buyers - those linked to a CRM customer first, then the newest by contract date - and
 * 20,000 contract lines (the newest; erp.error says so when more are left out). A buyer's totals are summed in the
 * database over all of its contracts, whatever the guard leaves out of its lines. Contracts of one day sort by their
 * number as a number (…-10 before …-9).
 *
 * Kit 0.12.9 (owner 2026-10-26 ① "고객별 ERP 거래 단계 CRM 연동", Q171): the lines of the buyer's P/I-only documents too
 * (status 견적: no number, no contract date - sorted by their P/I 발행일 among the contracts; never in the contract counts,
 * the amounts, the stock days or a template's rows - messages/templates.ts checkContractRows refuses them), each line with
 * its document's 견적번호 and P/I 발행일 when the ERP has them and the ERP stage of its document (erp/docs.ts docStage:
 * the highest fact, 물류 only once paid in full) with the stage's name; the totals count the 견적 lines (quotes).
 *
 * The company Telegram account's line: what the tg-user service last wrote (crm_tg_account_status) while it is fresh;
 * a status older than the service's own staleness limit (telegram/user/status.ts TG_STATUS_STALE_MS) means the service
 * stopped - connected null and an error that says so. Kit 0.12.10: with the Business-bot checks (telegram.checks -
 * the sending account not the allowed, connected one; sends the bot never delivered back), as `sudo g9crm status` says.
 */
import { contractUnpaid, CONTRACT_COLUMNS, type ContractRow } from "../erp/buyers.js";
import { erpStageName, groupDocs, type ErpStage } from "../erp/docs.js";
import { ageBand, DEFAULT_AGE_BANDS, kstDay, stockDays, type AgeBands, type ErpAgeBand, type ErpContractStatus } from "../erp/ledger.js";
import { phoneHint } from "../buyers/link.js";
import { firstContacts } from "../messages/gates.js";
import { nameText } from "../messages/templates.js";
import type { Db } from "../storage/db.js";
import { missingEchoes, TG_STATUS_STALE_MS, tgBotChecks, type TgAccountStatus } from "../telegram/user/status.js";

export { DEFAULT_AGE_BANDS, type AgeBands };
export const MAX_BUYERS = 2000;
export const MAX_CONTRACTS = 20_000;
/** Name candidates listed for review (best score first). */
export const MAX_CANDIDATES = 500;

/** 견적 (kit 0.12.9): a vehicle of a P/I-only document - quoted, not contracted. */
export type ContractStatus = ErpContractStatus;
export type StockBand = ErpAgeBand;

export interface CloudBuyerContract {
  /** The ERP's vehicle id (one contract line per vehicle). */
  vid: string;
  no: string | null;
  date: string | null;
  model: string | null;
  year: number | null;
  /** The last six characters of the VIN, never the whole VIN. */
  vin_tail: string | null;
  amount_krw: number | null;
  amount_usd: number | null;
  received_krw: number;
  /** What is still owed on a contract in progress (완납 · 종결: 0); null for one in progress without a KRW amount (USD only). */
  unpaid_krw: number | null;
  status: ContractStatus;
  close_kind: "final" | "terminated" | null;
  paid_date: string | null;
  last_paid_date: string | null;
  in_date: string | null;
  out_date: string | null;
  shipped: boolean;
  /** Contracted and not shipped: days in stock up to the import day; else null. */
  stock_days: number | null;
  band: StockBand | null;
  /** "P/I", "정식 01차" … or null. */
  doc: string | null;
  /**
   * Kit 0.12.0: the contract currency of the ERP document (KRW · USD · EUR …) when the mirror has one - T04's amount
   * is stated in it (messages/templates.ts erpValues); absent otherwise.
   */
  currency?: string;
  /** Kit 0.12.9: the document's 견적번호 (PI_YYMMDD-NN, ERP v133) and P/I 발행일 when the ERP has them; absent otherwise. */
  pi_no?: string;
  pi_date?: string;
  /** Kit 0.12.9: the ERP stage of the line's document (erp/docs.ts docStage) and its name; null without one. */
  stage: ErpStage | null;
  stage_name: string | null;
}

/** Over all of the buyer's contracts (also those the size guard leaves out of `contracts`). */
export interface CloudBuyerTotals {
  /** Contract lines (not the 견적 ones). */
  contracts: number;
  open: number;
  paid: number;
  closed: number;
  /** Kit 0.12.9: the lines of P/I-only documents (견적). */
  quotes: number;
  /** Over the contracts not terminated (파기); an unknown unpaid amount (null) counts as nothing. */
  billed_krw: number;
  received_krw: number;
  unpaid_krw: number;
  last_contract_date: string | null;
  last_paid_date: string | null;
  max_stock_days: number | null;
  band: StockBand | null;
}

export interface CloudBuyer {
  code: string;
  iso: string | null;
  /** Korean country name (the ISO code when the table has none; null without ISO). */
  country: string | null;
  name: string;
  /**
   * Kit 0.12.11 review (L2): the name as a boilerplate's {{buyer_name}} takes it on the VM (messages/templates.ts nameText -
   * one line, white space collapsed, at most 80 characters), null when it is no name to put in (a placeholder): the VM
   * then puts in the customer's own profile name. The screen's preview uses it; absent from a VM before it (the screen
   * then trims the name).
   */
  text_name?: string | null;
  /** As written in the ERP. */
  phone: string | null;
  messenger: string | null;
  email: string | null;
  aliases: string[];
  legacy: boolean;
  /** CRM customers linked to the buyer and how (phone · tg_contact · manual). */
  customers: Array<{ customer_id: string; channel: string; how: string }>;
  /** The first ERP phone that parses, "+digits" (wa.me). */
  whatsapp: string | null;
  /**
   * The buyer's Telegram user: its matched contact, else a linked Telegram customer. Kit 0.12.0: what the screen's
   * composer needs of that customer when customers.json does not list it (quiet for more than 14 days) - first_contact
   * (messages/gates.ts firstContacts; true when the draft is to make the customer) and its language (null without one).
   */
  telegram: { user_id: string; username: string | null; phone: string | null; customer_id: string | null; first_contact: boolean; lang: string | null } | null;
  /** Newest first. */
  contracts: CloudBuyerContract[];
  totals: CloudBuyerTotals;
}

/** A contact whose name looks like a buyer's, waiting for a person (TG_CONTACT_LINK · TG_CONTACT_DISMISS). */
export interface CloudBuyerCandidate {
  /** The key of the screen's request only - not shown. */
  tg_user_id: string;
  name: string;
  /** "+971 … 0002" (calling code and last four digits; "… 0002" when the code is unknown), null without a number. */
  phone_hint: string | null;
  username: string | null;
  buyer_code: string;
  score: number;
}

export interface CloudBuyers {
  schema_version: 1;
  generated_at: string;
  erp: {
    /** The Drive folder is set (ERP_DRIVE_FOLDER) or a ledger was imported before. */
    configured: boolean;
    /** ERP_DRIVE_FOLDER is set on this VM: the Drive sync runs and ERP_SYNC ([지금 불러오기]) works. */
    folder: boolean;
    /** The ledger the mirror holds (the newest import that went through). */
    file_name: string | null;
    close_date: string | null;
    imported_at: string | null;
    /** The newest import attempt. */
    status: "ok" | "failed" | null;
    /** The newest attempt's failure and/or the size note. */
    error: string | null;
    buyers: number;
    contracts: number;
    age_bands: AgeBands;
  };
  telegram: {
    /** TG_SEND_ENABLED of this VM: approved Telegram messages are sent from the company account. */
    send_enabled: boolean;
    /** The tg-user service's last word while fresh; null before it ever wrote one or when it stopped writing (stale). */
    connected: boolean | null;
    account: { first_name: string | null; username: string | null; user_id_last4: string | null } | null;
    contacts_synced_at: string | null;
    /** The service's error, or that its status went stale (TG_STALE_ERROR). */
    error: string | null;
    /**
     * Kit 0.12.10: whether the Business bot sees what the company account sends (telegram/user/status.ts
     * tgBotChecks) - the sending account is not the allowed, connected one (while the service's status is fresh), sends
     * of the last 24 hours the bot never delivered back. Korean lines with counts and last four digits only; [] when
     * nothing is wrong.
     */
    checks: string[];
  };
  buyers: CloudBuyer[];
  candidates: CloudBuyerCandidate[];
}

/** Korean country names as the screen shows them (UAE and 한국 as on the 대화 tab). */
const COUNTRY_KO: Readonly<Record<string, string>> = {
  KZ: "카자흐스탄", RU: "러시아", KG: "키르기스스탄", UZ: "우즈베키스탄", TJ: "타지키스탄", TM: "투르크메니스탄", AZ: "아제르바이잔", GE: "조지아",
  AM: "아르메니아", MN: "몽골", BY: "벨라루스", UA: "우크라이나", MD: "몰도바",
  AE: "UAE", SA: "사우디아라비아", OM: "오만", QA: "카타르", KW: "쿠웨이트", BH: "바레인", JO: "요르단", IQ: "이라크", LB: "레바논",
  SY: "시리아", YE: "예멘", PS: "팔레스타인", IL: "이스라엘", TR: "튀르키예", IR: "이란", AF: "아프가니스탄", CY: "키프로스",
  EG: "이집트", LY: "리비아", DZ: "알제리", TN: "튀니지", MA: "모로코", SD: "수단", SS: "남수단", ET: "에티오피아", ER: "에리트레아",
  KE: "케냐", TZ: "탄자니아", UG: "우간다", RW: "르완다", BI: "부룬디", NG: "나이지리아", GH: "가나", CI: "코트디부아르", SN: "세네갈",
  CM: "카메룬", CD: "콩고민주공화국", CG: "콩고", AO: "앙골라", ZA: "남아프리카공화국", MZ: "모잠비크", ZM: "잠비아", ZW: "짐바브웨",
  SO: "소말리아", DJ: "지부티", TG: "토고", BJ: "베냉", BF: "부르키나파소", ML: "말리", NE: "니제르", TD: "차드", GA: "가봉",
  LR: "라이베리아", SL: "시에라리온", GN: "기니", GM: "감비아", MR: "모리타니", MW: "말라위", MG: "마다가스카르", BW: "보츠와나",
  NA: "나미비아", LS: "레소토", SZ: "에스와티니", MU: "모리셔스",
  PK: "파키스탄", IN: "인도", BD: "방글라데시", LK: "스리랑카", NP: "네팔", MM: "미얀마", KH: "캄보디아", LA: "라오스", VN: "베트남",
  TH: "태국", PH: "필리핀", ID: "인도네시아", MY: "말레이시아", SG: "싱가포르", BN: "브루나이", TL: "동티모르", KR: "한국", CN: "중국",
  HK: "홍콩", MO: "마카오", TW: "대만", JP: "일본", AU: "호주", NZ: "뉴질랜드", PG: "파푸아뉴기니", FJ: "피지",
  US: "미국", CA: "캐나다", MX: "멕시코", GT: "과테말라", SV: "엘살바도르", HN: "온두라스", NI: "니카라과", CR: "코스타리카",
  PA: "파나마", BZ: "벨리즈", CU: "쿠바", DO: "도미니카공화국", HT: "아이티", JM: "자메이카", TT: "트리니다드토바고", BS: "바하마",
  CO: "콜롬비아", VE: "베네수엘라", EC: "에콰도르", PE: "페루", BO: "볼리비아", PY: "파라과이", CL: "칠레", AR: "아르헨티나",
  UY: "우루과이", BR: "브라질", GY: "가이아나", SR: "수리남",
  GB: "영국", DE: "독일", FR: "프랑스", NL: "네덜란드", BE: "벨기에", IT: "이탈리아", ES: "스페인", PT: "포르투갈", PL: "폴란드",
  GR: "그리스", LT: "리투아니아", LV: "라트비아", EE: "에스토니아", FI: "핀란드", SE: "스웨덴", NO: "노르웨이", DK: "덴마크",
  CH: "스위스", AT: "오스트리아", CZ: "체코", SK: "슬로바키아", HU: "헝가리", RO: "루마니아", BG: "불가리아", RS: "세르비아",
  HR: "크로아티아", SI: "슬로베니아", BA: "보스니아 헤르체고비나", MK: "북마케도니아", AL: "알바니아", ME: "몬테네그로", IE: "아일랜드",
};

/** The Korean name of a country (its ISO code when the table has none; null without one). */
export const countryName = (iso: string | null | undefined): string | null => (iso ? (COUNTRY_KO[iso] ?? iso) : null);

const iso = (v: Date | string | null | undefined): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};
const num = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/** "+digits" of an E.164 number (7-15 digits), else null. */
export const plusDigits = (v: string | null | undefined): string | null => {
  const d = (v ?? "").replace(/\D/gu, "");
  return d.length >= 7 && d.length <= 15 && !d.startsWith("0") ? `+${d}` : null;
};

/** The ledger's age bands as the import stored them (crm_erp_imports.age_bands): whole days 1-3650, else the defaults. */
export function ageBands(v: unknown): AgeBands {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const pick = (k: keyof AgeBands): number => {
    const n = Number(o[k]);
    return Number.isInteger(n) && n > 0 && n <= 3650 ? n : DEFAULT_AGE_BANDS[k];
  };
  return { watch: pick("watch"), long: pick("long"), bad: pick("bad") };
}

// contractUnpaid, ContractRow and CONTRACT_COLUMNS live with the mirror (erp/buyers.ts, kit 0.12.0 - the templates read
// them too); re-exported here for the screen files
export { contractUnpaid, CONTRACT_COLUMNS, type ContractRow };

/**
 * Contract lines newest first: by date (a 견적 line by its P/I 발행일 - kit 0.12.9), then - one day's numbers
 * "G9_20261001-9", "G9_20261001-10" - the longer number first, so the serial sorts as a number; lines without a number
 * after those with one.
 */
export const NEWEST_CONTRACTS_FIRST = "coalesce(contract_date, pi_date) DESC NULLS LAST, length(contract_no) DESC NULLS LAST, contract_no DESC NULLS LAST, erp_vid DESC";

/**
 * One contract line of buyers.json; `importDay` (KST) ends the stock days of a vehicle not shipped; `stage` is the ERP
 * stage of its document (kit 0.12.9; null without one).
 */
export function cloudContract(r: ContractRow, importDay: string, bands: AgeBands, stage: ErpStage | null = null): CloudBuyerContract {
  const amount_krw = num(r.amount_krw);
  const received_krw = num(r.received_krw) ?? 0;
  // stock age (the import's own count): a contracted vehicle not shipped yet - a closed (종결) contract has none, nor
  // has a 견적 vehicle (stock, not a contract)
  const stock_days = !r.shipped && r.status !== "종결" && r.status !== "견적" ? stockDays({ in_date: r.in_date, out_date: r.out_date, shipped: false }, importDay) : null;
  return {
    vid: r.erp_vid,
    no: r.contract_no,
    date: r.contract_date,
    model: r.model,
    year: num(r.year),
    vin_tail: r.vin_tail,
    amount_krw,
    amount_usd: num(r.amount_usd),
    received_krw,
    unpaid_krw: contractUnpaid({ status: r.status, amount_krw, received_krw }),
    status: r.status,
    close_kind: r.close_kind,
    paid_date: r.paid_date,
    last_paid_date: r.last_paid_date,
    in_date: r.in_date,
    out_date: r.out_date,
    shipped: r.shipped === true,
    stock_days,
    band: stock_days === null ? null : ageBand(stock_days, bands),
    doc: r.doc,
    ...(r.currency ? { currency: r.currency } : {}),
    ...(r.pi_no ? { pi_no: r.pi_no } : {}),
    ...(r.pi_date ? { pi_date: r.pi_date } : {}),
    stage,
    stage_name: erpStageName(stage),
  };
}

/**
 * Each buyer's totals over all of its contracts, summed in the database ($1 = the import day, KST, that ends the
 * stock days), by the rules of cloudContract: amounts over the lines not terminated (파기), unpaid over the lines in
 * progress with a KRW amount (null ones count as nothing), stock days over the contracted vehicles not shipped and not
 * closed (종결) - the worst band is the band of the most days (ageBand only grows with the days). Columns t_*, plus
 * last_date (the newest contract date, kit 0.12.9: or P/I 발행일) for the size guard's order. Kit 0.12.9: the 견적 lines
 * (P/I-only documents) are counted apart (t_quotes) and stay out of everything else.
 */
const BUYER_TOTALS = `SELECT buyer_code, max(coalesce(contract_date, pi_date)) AS last_date,
    count(*) FILTER (WHERE status <> '견적')::int AS t_contracts,
    count(*) FILTER (WHERE status = '진행')::int AS t_open,
    count(*) FILTER (WHERE status = '완납')::int AS t_paid,
    count(*) FILTER (WHERE status = '종결')::int AS t_closed,
    count(*) FILTER (WHERE status = '견적')::int AS t_quotes,
    coalesce(sum(amount_krw) FILTER (WHERE close_kind IS DISTINCT FROM 'terminated' AND status <> '견적'), 0)::float8 AS t_billed,
    coalesce(sum(received_krw) FILTER (WHERE close_kind IS DISTINCT FROM 'terminated' AND status <> '견적'), 0)::float8 AS t_received,
    coalesce(sum(greatest(amount_krw - received_krw, 0)) FILTER (WHERE status = '진행' AND amount_krw IS NOT NULL AND close_kind IS DISTINCT FROM 'terminated'), 0)::float8 AS t_unpaid,
    to_char(max(contract_date), 'YYYY-MM-DD') AS t_last_contract,
    to_char(max(greatest(last_paid_date, paid_date)), 'YYYY-MM-DD') AS t_last_paid,
    max($1::date - in_date) FILTER (WHERE NOT shipped AND status NOT IN ('종결', '견적') AND in_date <= $1::date)::int AS t_max_stock
  FROM crm_erp_contracts GROUP BY buyer_code`;

interface BuyerTotalsRow {
  t_contracts: number | null;
  t_open: number | null;
  t_paid: number | null;
  t_closed: number | null;
  t_quotes: number | null;
  t_billed: number | null;
  t_received: number | null;
  t_unpaid: number | null;
  t_last_contract: string | null;
  t_last_paid: string | null;
  t_max_stock: number | null;
}

/** A buyer's totals from its BUYER_TOTALS row (a buyer without contracts has none: all zero). */
function buyerTotals(r: BuyerTotalsRow, bands: AgeBands): CloudBuyerTotals {
  const max_stock_days = num(r.t_max_stock);
  return {
    contracts: num(r.t_contracts) ?? 0,
    open: num(r.t_open) ?? 0,
    paid: num(r.t_paid) ?? 0,
    closed: num(r.t_closed) ?? 0,
    quotes: num(r.t_quotes) ?? 0,
    billed_krw: num(r.t_billed) ?? 0,
    received_krw: num(r.t_received) ?? 0,
    unpaid_krw: num(r.t_unpaid) ?? 0,
    last_contract_date: r.t_last_contract,
    last_paid_date: r.t_last_paid,
    max_stock_days,
    band: max_stock_days === null ? null : ageBand(max_stock_days, bands),
  };
}

const MATCH_RANK: Readonly<Record<string, number>> = { manual: 0, phone: 1, username: 2 };

/** buyers.json's telegram.error when the tg-user service stopped writing its status (connected is then null). */
export const TG_STALE_ERROR = `g9-crm-tg-user 상태가 ${Math.round(TG_STATUS_STALE_MS / 60_000)}분 넘게 갱신되지 않았습니다 — sudo g9crm tg user`;

export interface BuildBuyersOptions {
  /** ERP_DRIVE_FOLDER is set on this VM (erp.folder; erp.configured also when a ledger was imported before). */
  erpConfigured?: boolean;
  /** TG_SEND_ENABLED of this VM. */
  telegramSend?: boolean;
  /** Size guard (tests use smaller ones). */
  maxBuyers?: number;
  maxContracts?: number;
}

export async function buildBuyers(db: Db, now: Date, opts: BuildBuyersOptions = {}): Promise<CloudBuyers> {
  const maxBuyers = opts.maxBuyers ?? MAX_BUYERS;
  const maxContracts = opts.maxContracts ?? MAX_CONTRACTS;
  type ImportRow = { import_id: string; file_name: string; close_date: string | null; imported_at: Date | string; status: "ok" | "failed"; error: string | null; age_bands: unknown };
  const importCols = "import_id::text AS import_id, file_name, to_char(close_date, 'YYYY-MM-DD') AS close_date, imported_at, status, error, age_bands";
  const { rows: lastRows } = await db.query<ImportRow>(`SELECT ${importCols} FROM crm_erp_imports ORDER BY import_id DESC LIMIT 1`);
  const last = lastRows[0] ?? null;
  const mirror = last?.status === "ok" ? last : ((await db.query<ImportRow>(`SELECT ${importCols} FROM crm_erp_imports WHERE status = 'ok' ORDER BY import_id DESC LIMIT 1`)).rows[0] ?? null);
  const bands = ageBands(mirror?.age_bands);
  const importDay = kstDay(mirror ? new Date(mirror.imported_at) : now);

  // contract lines and (kit 0.12.9) the P/I-only ones (견적) apart: a P/I is no contract
  const { rows: sizes } = await db.query<{ buyers: number; contracts: number; quotes: number }>(
    `SELECT (SELECT count(*) FROM crm_erp_buyers)::int AS buyers, (SELECT count(*) FILTER (WHERE status <> '견적') FROM crm_erp_contracts)::int AS contracts,
            (SELECT count(*) FILTER (WHERE status = '견적') FROM crm_erp_contracts)::int AS quotes`,
  );
  const total = sizes[0] ?? { buyers: 0, contracts: 0, quotes: 0 };
  // the buyers - those linked to a CRM customer first (the guard never cuts them), then the newest by their last
  // contract - with their totals over all of their contracts; then the newest contract lines of those
  const { rows: buyerRows } = await db.query<
    { code: string; iso: string | null; name: string; phone: string | null; messenger: string | null; email: string | null; phones: unknown; aliases: unknown; legacy: boolean } & BuyerTotalsRow
  >(
    `WITH k AS (${BUYER_TOTALS})
     SELECT b.code, b.iso, b.name, b.phone, b.messenger, b.email, b.phones, b.aliases, b.legacy,
            k.t_contracts, k.t_open, k.t_paid, k.t_closed, k.t_quotes, k.t_billed, k.t_received, k.t_unpaid, k.t_last_contract, k.t_last_paid, k.t_max_stock
       FROM crm_erp_buyers b LEFT JOIN k ON k.buyer_code = b.code
      ORDER BY EXISTS (SELECT 1 FROM crm_buyer_links l WHERE l.buyer_code = b.code) DESC, k.last_date DESC NULLS LAST, b.code LIMIT $2`,
    [importDay, maxBuyers],
  );
  const codes = buyerRows.map((b) => b.code);
  const { rows: contractRows } = codes.length
    ? await db.query<ContractRow>(`SELECT ${CONTRACT_COLUMNS} FROM crm_erp_contracts WHERE buyer_code = ANY($1::text[]) ORDER BY ${NEWEST_CONTRACTS_FIRST} LIMIT $2`, [
        codes,
        maxContracts,
      ])
    : { rows: [] as ContractRow[] };
  // kit 0.12.9: each line with the ERP stage of its document (erp/docs.ts - grouped over the lines sent)
  const stageOf = new Map<string, ErpStage | null>();
  for (const d of groupDocs(contractRows)) for (const l of d.lines) stageOf.set(l.erp_vid, d.stage);
  const contractsOf = new Map<string, CloudBuyerContract[]>();
  for (const r of contractRows) {
    const list = contractsOf.get(r.buyer_code) ?? [];
    list.push(cloudContract(r, importDay, bands, stageOf.get(r.erp_vid) ?? null));
    contractsOf.set(r.buyer_code, list);
  }
  const left: string[] = [];
  if (total.buyers > buyerRows.length) left.push(`바이어 ${buyerRows.length.toLocaleString("en-US")}명(전체 ${total.buyers.toLocaleString("en-US")}명)`);
  const sentQuotes = contractRows.filter((r) => r.status === "견적").length;
  const sent = { contracts: contractRows.length - sentQuotes, quotes: sentQuotes };
  if (total.contracts > sent.contracts) left.push(`계약 ${sent.contracts.toLocaleString("en-US")}건(전체 ${total.contracts.toLocaleString("en-US")}건)`);
  if (total.quotes > sent.quotes) left.push(`견적 ${sent.quotes.toLocaleString("en-US")}건(전체 ${total.quotes.toLocaleString("en-US")}건)`);
  const sizeNote = left.length ? `화면에는 최근 ${left.join(" · ")}만 보냅니다` : null;

  // links, Telegram contacts and the Telegram customers of these buyers
  const { rows: links } = await db.query<{ buyer_code: string; customer_id: string; how: string; channel: string; tg_user_id: string | null; tg_username: string | null; last_inbound_at: Date | string | null }>(
    `SELECT l.buyer_code, l.customer_id, l.how, c.channel, t.tg_user_id::text AS tg_user_id, t.username AS tg_username, t.last_inbound_at
       FROM crm_buyer_links l JOIN crm_customers c ON c.customer_id = l.customer_id LEFT JOIN crm_tg_contacts t ON t.customer_id = l.customer_id
      WHERE l.buyer_code = ANY($1::text[]) ORDER BY l.customer_id`,
    [codes],
  );
  const { rows: contacts } = await db.query<{ user_id: string; phone_e164: string | null; first_name: string | null; last_name: string | null; username: string | null; buyer_code: string; match: string; score: number | null; seen_at: Date | string }>(
    `SELECT user_id, phone_e164, first_name, last_name, username, buyer_code, match, score, seen_at FROM crm_tg_account_contacts
      WHERE buyer_code = ANY($1::text[]) AND match IN ('phone', 'username', 'manual', 'name')`,
    [codes],
  );
  const matched = contacts.filter((c) => c.match !== "name");
  // the identities with their customers' link rows: a person's decision (manual) about a matched contact's customer
  const { rows: idRows } = await db.query<{ customer_id: string; kind: string; value: string; manual: boolean; manual_code: string | null }>(
    `SELECT i.customer_id, i.kind, i.value, coalesce(l.how = 'manual', false) AS manual, l.buyer_code AS manual_code
       FROM crm_customer_identities i LEFT JOIN crm_buyer_links l ON l.customer_id = i.customer_id
      WHERE (i.kind IN ('tg_user_id', 'phone_e164') AND i.customer_id = ANY($1::text[])) OR (i.kind = 'tg_user_id' AND i.value = ANY($2::text[]))
      ORDER BY i.last_seen DESC, i.customer_id`,
    [[...new Set(links.map((l) => l.customer_id))], matched.map((c) => c.user_id)],
  );
  const customerOfTg = new Map<string, string>();
  const tgOfCustomer = new Map<string, string>();
  const phoneOfCustomer = new Map<string, string>();
  /** customer id → the buyer a person put it with (null: unlinked by a person); only customers with a manual row. */
  const manualOf = new Map<string, string | null>();
  for (const r of idRows) {
    if (r.manual) manualOf.set(r.customer_id, r.manual_code);
    if (r.kind === "tg_user_id") {
      if (!customerOfTg.has(r.value)) customerOfTg.set(r.value, r.customer_id);
      if (!tgOfCustomer.has(r.customer_id)) tgOfCustomer.set(r.customer_id, r.value);
    } else if (!phoneOfCustomer.has(r.customer_id)) phoneOfCustomer.set(r.customer_id, r.value);
  }
  const linksOf = new Map<string, typeof links>();
  for (const l of links) linksOf.set(l.buyer_code, [...(linksOf.get(l.buyer_code) ?? []), l]);
  const contactsOf = new Map<string, typeof matched>();
  for (const c of matched) contactsOf.set(c.buyer_code, [...(contactsOf.get(c.buyer_code) ?? []), c]);
  /** The contact's CRM customer was put with another buyer or with none by a person: never this buyer's Telegram. */
  const decidedElsewhere = (userId: string, code: string): boolean => {
    const customer = customerOfTg.get(userId);
    return customer !== undefined && manualOf.has(customer) && manualOf.get(customer) !== code;
  };

  /**
   * The buyer's Telegram as BUYER_TG_DRAFT reaches it (telegramCustomerForBuyer, buyers/link.ts): the best matched
   * contact (manual › phone › username, newest) whose CRM customer no person put with another buyer or with none,
   * then a linked Telegram customer - the contact's own first, else the newest - is the one a draft goes to; with none,
   * the draft creates the contact's customer (customer_id null here).
   */
  type TgBase = Omit<NonNullable<CloudBuyer["telegram"]>, "first_contact" | "lang">;
  const telegramOf = (code: string): TgBase | null => {
    const mine = linksOf.get(code) ?? [];
    const best = (contactsOf.get(code) ?? [])
      .filter((c) => !decidedElsewhere(c.user_id, code))
      .sort((a, b) => (MATCH_RANK[a.match] ?? 9) - (MATCH_RANK[b.match] ?? 9) || (iso(b.seen_at) ?? "").localeCompare(iso(a.seen_at) ?? "") || a.user_id.localeCompare(b.user_id))[0];
    const tgId = (l: (typeof mine)[number]): string | null => l.tg_user_id ?? tgOfCustomer.get(l.customer_id) ?? null;
    const own = (l: (typeof mine)[number]): number => (best && tgId(l) === best.user_id ? 0 : 1);
    const t = mine
      .filter((l) => l.channel.trim().toLowerCase() === "telegram" && tgId(l))
      .sort((a, b) => own(a) - own(b) || (iso(b.last_inbound_at) ?? "").localeCompare(iso(a.last_inbound_at) ?? "") || a.customer_id.localeCompare(b.customer_id))[0];
    if (t) {
      const id = tgId(t)!;
      const same = best?.user_id === id ? best : undefined;
      return { user_id: id, username: t.tg_username ?? same?.username ?? null, phone: plusDigits(same?.phone_e164 ?? phoneOfCustomer.get(t.customer_id)), customer_id: t.customer_id };
    }
    if (!best) return null;
    return { user_id: best.user_id, username: best.username ?? null, phone: plusDigits(best.phone_e164), customer_id: customerOfTg.get(best.user_id) ?? null };
  };
  // that customer's first-contact mark and language, for the composer when customers.json leaves it out (Q111)
  const tgBase = new Map(buyerRows.map((b) => [b.code, telegramOf(b.code)]));
  const tgCustomers = [...new Set([...tgBase.values()].flatMap((t) => (t?.customer_id ? [t.customer_id] : [])))];
  const firstTg = await firstContacts(db, tgCustomers);
  const { rows: langRows } = tgCustomers.length
    ? await db.query<{ customer_id: string; lang: string | null }>("SELECT customer_id, data->>'language' AS lang FROM crm_customers WHERE customer_id = ANY($1::text[])", [tgCustomers])
    : { rows: [] as Array<{ customer_id: string; lang: string | null }> };
  const langOf = new Map(langRows.map((r) => [r.customer_id, r.lang]));
  const tgFull = (t: TgBase | null | undefined): CloudBuyer["telegram"] =>
    t ? { ...t, first_contact: t.customer_id ? firstTg.has(t.customer_id) : true, lang: t.customer_id ? (langOf.get(t.customer_id) ?? null) : null } : null;

  const buyers: CloudBuyer[] = buyerRows
    .map((b) => ({
      code: b.code,
      iso: b.iso,
      country: countryName(b.iso),
      name: b.name,
      text_name: nameText(b.name),
      phone: b.phone,
      messenger: b.messenger,
      email: b.email,
      aliases: textList(b.aliases),
      legacy: b.legacy === true,
      customers: (linksOf.get(b.code) ?? []).map((l) => ({ customer_id: l.customer_id, channel: l.channel, how: l.how })),
      whatsapp: textList(b.phones).map(plusDigits).find((p) => p !== null) ?? null,
      telegram: tgFull(tgBase.get(b.code)),
      contracts: contractsOf.get(b.code) ?? [],
      totals: buyerTotals(b, bands),
    }))
    .sort((a, b) => a.code.localeCompare(b.code, "en"));

  // name candidates: nobody confirmed them, so no whole number (Q91) - the hint, and the user id as the request key
  const candidates: CloudBuyerCandidate[] = contacts
    .filter((c) => c.match === "name")
    .map((c) => ({
      tg_user_id: c.user_id,
      name: [c.first_name, c.last_name].map((x) => (x ?? "").trim()).filter(Boolean).join(" "),
      phone_hint: phoneHint(c.phone_e164),
      username: c.username,
      buyer_code: c.buyer_code,
      score: Math.round(Number(c.score ?? 0) * 100) / 100,
    }))
    .sort((a, b) => b.score - a.score || a.buyer_code.localeCompare(b.buyer_code, "en") || a.tg_user_id.localeCompare(b.tg_user_id))
    .slice(0, MAX_CANDIDATES);

  const { rows: tgRows } = await db.query<{ data: Record<string, unknown> }>("SELECT data FROM crm_tg_account_status WHERE id = 1");
  const tg = tgRows[0]?.data ?? null;
  const account = tg?.account && typeof tg.account === "object" && !Array.isArray(tg.account) ? (tg.account as Record<string, unknown>) : null;
  const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  // the service writes its status (with `at`) at least every 30 s: older than the service's staleness limit means it
  // stopped - its last word is no longer the account's state. A row without `at` (only a contacts-sync request, before
  // the service ever ran) says nothing either way.
  const tgAt = typeof tg?.at === "string" ? Date.parse(tg.at) : Number.NaN;
  const tgFresh = Number.isFinite(tgAt) && now.getTime() - tgAt < TG_STATUS_STALE_MS;
  const tgStale = Number.isFinite(tgAt) && !tgFresh;

  const failed = last?.status === "failed" ? (str(last.error, 300) ?? "불러오지 못했습니다") : null;
  return {
    schema_version: 1,
    generated_at: now.toISOString(),
    erp: {
      configured: opts.erpConfigured === true || last !== null,
      folder: opts.erpConfigured === true,
      file_name: mirror?.file_name ?? null,
      close_date: mirror?.close_date ?? null,
      imported_at: iso(mirror?.imported_at),
      status: last?.status ?? null,
      error: [failed, sizeNote].filter((x): x is string => x !== null).join(" · ") || null,
      buyers: total.buyers,
      contracts: total.contracts,
      age_bands: bands,
    },
    telegram: {
      send_enabled: opts.telegramSend === true,
      connected: tgFresh && typeof tg?.connected === "boolean" ? tg.connected : null,
      account: account ? { first_name: str(account.first_name, 128), username: str(account.username, 64), user_id_last4: str(account.user_id_last4, 4) } : null,
      contacts_synced_at: iso(typeof tg?.contacts_synced_at === "string" ? tg.contacts_synced_at : null),
      error: tgStale ? TG_STALE_ERROR : tgFresh ? str(tg?.error, 300) : null,
      checks: tgBotChecks(tg as Partial<TgAccountStatus> | null, await missingEchoes(db, now), now),
    },
    buyers,
    candidates,
  };
}
