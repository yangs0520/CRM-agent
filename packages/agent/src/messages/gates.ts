/**
 * The send gates of drafts (kit 0.11.0, docs/FILE_PHOTO_DM_REVIEW.md §4.4 · §5.5, PRD §3 D28): what every draft dispatch
 * (kind draft - MESSAGE_DRAFT, BUYER_TG_DRAFT, TEMPLATE_DRAFT) must pass when it is written (cloud/bridge.ts), when it
 * is approved (v6/approvals.ts) and once more in the Telegram sender right before it goes (telegram/user/sender.ts):
 *
 *   invisible   no zero-width, direction-control, soft-hyphen or other format character (\p{Cf}) anywhere in the text
 *   account     account-like numbers (bank account check, Q110): after NFKC and with every script's digits read as
 *               ASCII - a valid IBAN; a run of 8+ digits (groups split by up to three of space · "-" · ".") within 40
 *               characters of a bank word (ko · en · ru · ar); any run of 10+ digits outside a web address. Not
 *               counted: a contract number of the ERP mirror, a B/L number typed for the draft, a date, a phone of the
 *               recipient or of its ERP buyer, an amount the draft rendered, a list of years, and - away from bank
 *               words - a number written as a phone (+country code, or a Korean mobile 01x-xxxx-xxxx). Each one left must be
 *               G9's own seller account (crm_erp_seller digits): then data.account_included; any other refuses the
 *               draft. No seller account: any account-like number is refused
 *   freshness   a draft made from a type (data.template): the fingerprint of the ERP values it used, recomputed
 *               (messages/templates.ts templateFingerprint) - changed: refused
 *   page link   a draft with data.web_page (T11): the STUDIO page released (https live_url) within 14 days, made for
 *               this customer (crm_web_draft_links), still the newest release of its site (each release replaces the
 *               site's one live page), its address exactly once in the body
 *   consent     a proposal (purpose proposal, or any draft with a page link - Q105): also refused when the customer's
 *               newest marketing-or-all record (any channel) is a withdrawal - a marketing one always, an all one
 *               unless the customer wrote since (the draft rule, v6/approvals.ts withdrawnCustomers, applies too)
 *   first       first contact (Q111): no message ever logged with the customer, no Telegram message from them and no
 *               dispatch sent to them - data.first_contact, a mark on the composer and the approval card, never a
 *               refusal
 *
 * Errors are Korean (DraftGateError) and carry no value of the text: never a number, an account or a body.
 */
import { isHttpsPage } from "../studio/contract.js";
import { accountDigits, sellerAccountDigits } from "../erp/buyers.js";
import type { Queryable } from "../storage/db.js";
import { contractRows, erpValues, templateFingerprint } from "./templates.js";

/** A draft that may not be made, approved or sent (Korean, shown as is). */
export class DraftGateError extends Error {
  override name = "DraftGateError";
}

export const ACCOUNT_MISMATCH = "계좌번호가 ERP 판매자 계좌와 다릅니다 — 계좌는 정형 문구 T04 로만 넣으세요";
export const ACCOUNT_CONFIRM_REQUIRED = "계좌 확인 체크가 필요합니다";
export const ERP_CHANGED = "ERP 값이 바뀜 — 같은 유형으로 다시 만드세요";
export const INVISIBLE_REFUSED = "보이지 않는 글자(폭 0 · 방향 제어 · 소프트 하이픈 등)가 있습니다 — 지우고 다시 쓰세요";
export const PROPOSAL_WITHDRAWN = "받는 사람이 광고(차량 제안) 수신을 거부했습니다 — 차량 사진 페이지 · 차량 제안은 보낼 수 없습니다";
export const BUYER_PROPOSAL_WITHDRAWN = "이 바이어(다른 채널의 고객)가 광고(차량 제안) 수신을 거부했습니다 — 차량 사진 페이지 · 차량 제안은 보낼 수 없습니다";
/** A STUDIO page link may be sent this long after its release. */
export const WEB_PAGE_DAYS = 14;

// ------------------------------------------------------------------ text checks

/** Any format character (zero-width space · joiner, direction marks and overrides, soft hyphen, BOM, word joiner …). */
const INVISIBLE = /\p{Cf}/u;
export const hasInvisible = (text: string): boolean => INVISIBLE.test(text);

/** The value (0-9) of a decimal digit of any script: its distance from the start of its run of ten. */
function digitValue(ch: string): string {
  let cp = ch.codePointAt(0)!;
  let k = 0;
  while (k < 9 && /\p{Nd}/u.test(String.fromCodePoint(cp - 1))) {
    cp -= 1;
    k += 1;
  }
  // a block of several runs of ten (mathematical digits) is folded by NFKC first; this is a single run
  return String(k % 10);
}

/** NFKC, then every decimal digit of any script (Arabic-Indic, Extended Arabic-Indic, Devanagari …) as ASCII. */
export function scanText(text: string): string {
  return text.normalize("NFKC").replace(/\p{Nd}/gu, (d) => (d >= "0" && d <= "9" ? d : digitValue(d)));
}

/** Bank words within 40 characters of which an 8-digit run counts (lower case; Latin ones as whole words). */
const BANK_WORDS = [
  String.raw`(?<![\p{L}\p{N}])(?:bank|banking|account|acct|a\/c|iban|swift|bic|beneficiary|routing|transfer|remit|remittance|wire|deposit|pay|payment|paid|money|funds)(?![\p{L}])`,
  "계좌|은행|예금주|입금|송금|이체|통장|결제|대금",
  "банк|сч[её]т|р\\/с|реквизит|перевод|получател|бик|оплат",
  "بنك|مصرف|حساب|تحويل|آيبان|ايبان|المستفيد|سويفت|دفع",
].join("|");
const BANK_RE = new RegExp(BANK_WORDS, "giu");
/** Digits in groups split by up to three of space · "-" · ".". */
const RUN_RE = /\d+(?:[ .\-]{1,3}\d+)*/gu;
const IBAN_RE = /(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}(?![A-Z0-9])/gu;
const URL_RE = /https?:\/\/\S+/giu;
const NEAR = 40;

/** ISO 13616 check: letters as 10-35, the first four characters moved to the end, mod 97 = 1. */
export function isIban(s: string): boolean {
  const c = s.replace(/ /gu, "");
  if (c.length < 15 || c.length > 34) return false;
  const moved = c.slice(4) + c.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const v = /[A-Z]/u.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** A day of 1990-2100 that exists. */
const isDay = (y: number, m: number, d: number): boolean => {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/** A run that is a date: YYYYMMDD, Y-M-D or D-M-Y in its groups. */
function isDateRun(groups: readonly string[], digits: string): boolean {
  if (groups.length === 1 && digits.length === 8) return isDay(+digits.slice(0, 4), +digits.slice(4, 6), +digits.slice(6));
  if (groups.length !== 3) return false;
  const [a, b, c] = groups.map(Number) as [number, number, number];
  return (groups[0]!.length === 4 && isDay(a, b, c)) || (groups[2]!.length === 4 && (isDay(c, b, a) || isDay(c, a, b)));
}

/** Values a draft may carry besides G9's account (account check). */
export interface AllowedValues {
  /** Literal strings (contract numbers, a B/L number) blanked before the scan. */
  literals: readonly string[];
  /** Digit strings (phones, rendered amounts) a run may equal. */
  digits: readonly string[];
}

export interface AccountScan {
  /** G9's seller account is in the text. */
  included: boolean;
  /** Account-like numbers that are not G9's (count only - never the number). */
  foreign: number;
}

/**
 * The account-like numbers of a text against G9's seller account digits (null: none on record - every account-like
 * number is foreign). See the module comment for what counts; the scan never returns a number.
 */
export function scanAccounts(text: string, sellerDigits: string | null, allowed: AllowedValues): AccountScan {
  let t = scanText(text);
  const blank = (s: string) => " ".repeat(s.length);
  // web addresses: a long run inside one counts only next to a bank word (page and product ids are long numbers)
  const urls = [...t.matchAll(URL_RE)].map((m) => [m.index!, m.index! + m[0].length] as const);
  // the draft's own literal values (contract numbers, a B/L number) are not account numbers; only a literal of 5+
  // characters with a letter is blanked (a bare number is compared by its digits instead)
  const literals = [...allowed.literals].map((l) => scanText(l).trim()).filter((l) => l.length >= 5 && /\p{L}/u.test(l));
  for (const lit of literals.sort((a, b) => b.length - a.length)) t = t.split(lit).join(blank(lit));
  const scan: AccountScan = { included: false, foreign: 0 };
  const isSeller = (digits: string) => sellerDigits !== null && sellerDigits.length > 0 && digits === sellerDigits;
  // IBANs (ASCII letters folded to upper case - the same length, so the positions hold)
  const upper = t.replace(/[a-z]+/gu, (s) => s.toUpperCase());
  for (const m of upper.matchAll(IBAN_RE)) {
    if (!isIban(m[0])) continue;
    if (isSeller(accountDigits(m[0]))) scan.included = true;
    else scan.foreign += 1;
    t = t.slice(0, m.index) + blank(m[0]) + t.slice(m.index! + m[0].length);
  }
  const words = [...t.matchAll(BANK_RE)].map((m) => [m.index!, m.index! + m[0].length] as const);
  const allowedDigits = new Set([
    ...allowed.digits.filter((d) => d.length > 0),
    ...allowed.literals.filter((l) => !/\p{L}/u.test(l)).map((l) => scanText(l).replace(/\D/gu, "")).filter((d) => d.length > 0),
  ]);
  for (const m of t.matchAll(RUN_RE)) {
    const groups = m[0].split(/[ .\-]+/u);
    const digits = groups.join("");
    const start = m.index!;
    const end = start + m[0].length;
    const near = words.some(([ws, we]) => ws - end <= NEAR && start - we <= NEAR);
    const inUrl = urls.some(([us, ue]) => start >= us && end <= ue);
    if (!((digits.length >= 10 && !inUrl) || (digits.length >= 8 && near))) continue;
    if (isSeller(digits)) {
      scan.included = true;
      continue;
    }
    if (allowedDigits.has(digits) || isDateRun(groups, digits)) continue;
    // a list of years ("2019 2020 2021")
    if (groups.length > 1 && groups.every((g) => /^(19|20)\d{2}$/u.test(g))) continue;
    // away from bank words: a number written as a phone (+country code, or a Korean mobile)
    if (!near && (t[start - 1] === "+" || /^01[016789][ .\-]?\d{3,4}[ .\-]?\d{4}$/u.test(m[0]))) continue;
    scan.foreign += 1;
  }
  return scan;
}

/**
 * What a draft for this customer may carry besides G9's account: the ERP mirror's contract numbers, the customer's
 * phone identities and its linked buyer's phones, the amounts of the ERP rows it uses (rendered as the templates do)
 * and its typed B/L number.
 */
export async function allowedValues(q: Queryable, p: { customerId: string; buyerCode?: string | null; erpVids?: readonly string[]; manual?: { bl_no?: string } | null }): Promise<AllowedValues> {
  const { rows: nos } = await q.query<{ no: string }>("SELECT DISTINCT contract_no AS no FROM crm_erp_contracts WHERE contract_no IS NOT NULL");
  const { rows: phones } = await q.query<{ v: string }>(
    `SELECT value AS v FROM crm_customer_identities WHERE customer_id = $1 AND kind IN ('phone_e164', 'wa_id')
     UNION SELECT unnest(b.phones) FROM crm_erp_buyers b WHERE b.code IN (SELECT buyer_code FROM crm_buyer_links WHERE customer_id = $1 AND buyer_code IS NOT NULL UNION SELECT $2::text)`,
    [p.customerId, p.buyerCode ?? null],
  );
  const amounts: string[] = [];
  if (p.erpVids?.length) {
    const rows = await contractRows(q, p.erpVids);
    for (const lang of ["ko", "en"] as const) amounts.push(...erpValues(rows, lang).amounts);
  }
  return {
    literals: [...nos.map((r) => r.no), ...(p.manual?.bl_no ? [p.manual.bl_no] : [])],
    digits: [...phones.map((r) => r.v.replace(/\D/gu, "")), ...amounts.map((a) => a.replace(/\D/gu, ""))],
  };
}

/**
 * The text checks of every draft (invisible characters, the account check) against the database as it is now: throws
 * DraftGateError, else says whether G9's seller account is in the text.
 */
export async function checkDraftText(
  q: Queryable,
  text: string,
  p: { customerId: string; buyerCode?: string | null; erpVids?: readonly string[]; manual?: { bl_no?: string } | null },
): Promise<{ account_included: boolean }> {
  if (hasInvisible(text)) throw new DraftGateError(INVISIBLE_REFUSED);
  const scan = scanAccounts(text, await sellerAccountDigits(q), await allowedValues(q, p));
  if (scan.foreign) throw new DraftGateError(ACCOUNT_MISMATCH);
  return { account_included: scan.included };
}

// ------------------------------------------------------------------ first contact · proposal consent

/**
 * The customers among `ids` the company has never been in touch with: no message logged with them (in, out or echo),
 * no Telegram message from them on record and no dispatch sent to them (Q111: marked [최초 연락], never refused).
 */
export async function firstContacts(q: Queryable, ids: readonly string[]): Promise<Set<string>> {
  const wanted = [...new Set(ids.filter((id) => typeof id === "string" && id))];
  if (!wanted.length) return new Set();
  const { rows } = await q.query<{ id: string }>(
    `SELECT c.id FROM unnest($1::text[]) AS c(id)
      WHERE NOT EXISTS (SELECT 1 FROM crm_messages m WHERE m.customer_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM crm_tg_contacts t WHERE t.customer_id = c.id AND t.last_inbound_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM crm_dispatches d WHERE d.send_state = 'sent' AND d.data->'recipient_ids' @> jsonb_build_array(c.id))`,
    [wanted],
  );
  return new Set(rows.map((r) => r.id));
}

/**
 * The customers among `ids` a proposal may not go to (Q105): their newest consent record of purpose marketing or all,
 * on any channel (a withdrawal wins a tie), is a withdrawal - a marketing one always, an all one unless they wrote
 * after it (as the draft rule reads an all withdrawal).
 */
export async function proposalWithdrawn(q: Queryable, ids: readonly string[]): Promise<Set<string>> {
  const wanted = [...new Set(ids.filter((id) => typeof id === "string" && id))];
  if (!wanted.length) return new Set();
  const { rows } = await q.query<{ id: string }>(
    `SELECT c.id
       FROM unnest($1::text[]) AS c(id)
       JOIN LATERAL (SELECT k.purpose, k.status, k.at FROM crm_consents k WHERE k.customer_id = c.id AND k.purpose IN ('marketing', 'all')
                      ORDER BY k.at DESC, (k.status = 'revoked') DESC, k.id DESC LIMIT 1) newest ON true
       LEFT JOIN crm_tg_contacts t ON t.customer_id = c.id
       LEFT JOIN crm_wa_contacts w ON w.customer_id = c.id
      WHERE newest.status = 'revoked'
        AND (newest.purpose = 'marketing' OR greatest(t.last_inbound_at, w.last_inbound_at) IS NULL OR greatest(t.last_inbound_at, w.last_inbound_at) <= newest.at)`,
    [wanted],
  );
  return new Set(rows.map((r) => r.id));
}

/** Whether a customer linked to the ERP buyer (any channel) may not get a proposal (a buyer is one person). */
export async function buyerProposalWithdrawn(q: Queryable, buyerCode: string): Promise<boolean> {
  const { rows } = await q.query<{ customer_id: string }>("SELECT customer_id FROM crm_buyer_links WHERE buyer_code = $1", [buyerCode]);
  return (await proposalWithdrawn(q, rows.map((r) => r.customer_id))).size > 0;
}

/** A draft is a proposal: made from a proposal type, or carrying a STUDIO page link. */
export function isProposalDraft(d: Record<string, unknown>): boolean {
  const t = d.template && typeof d.template === "object" ? (d.template as Record<string, unknown>) : null;
  return t?.purpose === "proposal" || (!!d.web_page && typeof d.web_page === "object");
}

// ------------------------------------------------------------------ STUDIO page links

export interface PageLink {
  request_id: string;
  live_url: string;
  site_id: string;
  released_at: string;
}

/**
 * The released STUDIO page a draft may link for this customer, or why not (DraftGateError): released, an https live
 * address, released within WEB_PAGE_DAYS of `now`, requested for this customer (crm_web_draft_links) and still the
 * newest release of its site - the site has one live page, so a later release changes what an earlier link shows.
 */
export async function pageLink(q: Queryable, requestId: string, customerId: string, now: Date): Promise<PageLink> {
  const { rows } = await q.query<{ request_id: string; status: string; live_url: string | null; site_id: string; approved_at: Date | string | null; linked: boolean; newer: boolean }>(
    `SELECT d.request_id, d.status, d.live_url, d.site_id, d.approved_at,
            EXISTS (SELECT 1 FROM crm_web_draft_links l WHERE l.request_id = d.request_id AND l.customer_id = $2) AS linked,
            EXISTS (SELECT 1 FROM crm_web_drafts x WHERE x.site_id = d.site_id AND x.status = 'released' AND x.request_id <> d.request_id
                     AND (x.approved_at > d.approved_at OR (x.approved_at = d.approved_at AND x.request_id > d.request_id))) AS newer
       FROM crm_web_drafts d WHERE d.request_id = $1`,
    [requestId, customerId],
  );
  const r = rows[0];
  if (!r) throw new DraftGateError("사진 페이지가 없습니다 — 화면을 새로 고치세요");
  if (r.status !== "released") throw new DraftGateError("사진 페이지가 아직 배포되지 않았습니다 — VM 관리 화면 [웹 시안]에서 승인키로 배포한 뒤 보내세요");
  if (!isHttpsPage(r.live_url)) throw new DraftGateError("사진 페이지의 배포 주소가 https 페이지가 아닙니다");
  const at = r.approved_at === null ? NaN : new Date(r.approved_at).getTime();
  if (Number.isNaN(at) || now.getTime() - at > WEB_PAGE_DAYS * 86_400_000) throw new DraftGateError(`배포한 지 ${WEB_PAGE_DAYS}일이 지난 사진 페이지입니다 — 새로 요청하세요`);
  if (!r.linked) throw new DraftGateError("이 고객을 위해 요청한 사진 페이지가 아닙니다");
  if (r.newer) throw new DraftGateError("이 사이트에 더 새 배포가 있어 이 주소의 내용이 바뀌었습니다 — 새 사진 페이지로 다시 만드세요");
  return { request_id: r.request_id, live_url: r.live_url!, site_id: r.site_id, released_at: new Date(at).toISOString() };
}

/** How often the address stands in the text as a whole address (not the start of a longer one). */
export function urlCount(text: string, url: string): number {
  let n = 0;
  for (let i = text.indexOf(url); i >= 0; i = text.indexOf(url, i + 1)) {
    const next = text.slice(i + url.length, i + url.length + 2);
    if (!/^[A-Za-z0-9\-_~/?#@%&=+:]/u.test(next) && !/^\.[A-Za-z0-9]/u.test(next) && !/[A-Za-z0-9/:.]$/u.test(text.slice(0, i))) n += 1;
  }
  return n;
}

/** The page link of a draft and its body: the link as pageLink allows it, and its address exactly once. */
export async function checkPageLink(q: Queryable, webPage: { request_id: string; live_url?: string }, body: string, customerId: string, now: Date): Promise<PageLink> {
  const page = await pageLink(q, webPage.request_id, customerId, now);
  if (webPage.live_url !== undefined && webPage.live_url !== page.live_url) throw new DraftGateError("사진 페이지 주소가 바뀌었습니다 — 같은 유형으로 다시 만드세요");
  if (urlCount(body, page.live_url) !== 1) throw new DraftGateError("본문에 사진 페이지 주소가 정확히 한 번 있어야 합니다");
  return page;
}

// ------------------------------------------------------------------ the gates of a stored draft

const rec = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);

/**
 * The gates of a stored draft dispatch (kind draft) at approval and right before sending, against the database now:
 * the text checks, the template's ERP fingerprint and the page link. Consent is checked by the callers (the draft rule
 * and, for a proposal, proposalWithdrawn). Throws DraftGateError; returns whether G9's account is in the text (from the
 * scan, or as recorded when the draft was made).
 */
export async function draftGates(q: Queryable, d: Record<string, unknown>, opts: { now: Date }): Promise<{ account_included: boolean }> {
  const body = typeof d.body === "string" ? d.body : "";
  const customerId = strings(d.recipient_ids)[0] ?? "";
  const buyerCode = typeof d.buyer_code === "string" ? d.buyer_code : null;
  if (hasInvisible(body)) throw new DraftGateError(INVISIBLE_REFUSED);
  const t = rec(d.template);
  const erpVids = t ? strings(t.erp_vids) : [];
  if (t) {
    const fingerprint = await templateFingerprint(q, { erp_vids: erpVids, vars: strings(t.vars), buyer_code: buyerCode });
    if (fingerprint !== t.fingerprint) throw new DraftGateError(ERP_CHANGED);
  }
  const page = rec(d.web_page);
  if (page) {
    if (typeof page.request_id !== "string") throw new DraftGateError("사진 페이지 정보가 잘못되었습니다");
    await checkPageLink(q, { request_id: page.request_id, ...(typeof page.live_url === "string" ? { live_url: page.live_url } : {}) }, body, customerId, opts.now);
  }
  const manual = t ? rec(t.manual) : null;
  const { account_included } = await checkDraftText(q, body, { customerId, buyerCode, erpVids, manual: manual && typeof manual.bl_no === "string" ? { bl_no: manual.bl_no } : null });
  return { account_included: account_included || d.account_included === true };
}
