/**
 * The send gates of drafts (kit 0.12.0, docs/FILE_PHOTO_DM_REVIEW.md §4.4 · §5.5, PRD §3 D28): what every draft dispatch
 * (kind draft - MESSAGE_DRAFT, BUYER_TG_DRAFT, TEMPLATE_DRAFT) must pass when it is written (cloud/bridge.ts), when it
 * is approved (v6/approvals.ts) and once more in the Telegram sender right before it goes (telegram/user/sender.ts):
 *
 *   invisible   no zero-width, direction-control, soft-hyphen or other format character (\p{Cf}) anywhere in the text,
 *               nor a character that shows as nothing or as blank space without being one (combining grapheme joiner,
 *               Hangul fillers, Khmer inherent vowels, Mongolian variation selectors, the Braille blank); the variation
 *               selectors FE00-FE0F stay (emoji need them)
 *   account     account-like numbers (bank account check, Q110): after NFKC and with every script's digits read as
 *               ASCII - a valid IBAN; a run of 8+ digits within 40 characters of a bank word (ko · en · ru · ar); any
 *               run of 10+ digits outside a web address. A run's groups may be split by spaces and line breaks (any
 *               number) around up to three other separators: any dash or minus sign, ".", "/", a combining mark or
 *               blank letter (read as a space), and "_" · "·" ·
 *               "・" · "," · "'" right between two digits ("1111·222·333333"; "12, 345" lists numbers instead). Not
 *               counted: a contract number of the ERP mirror or in G9's own shape (G9_YYMMDD-NN · G9_YYYYMMDD-NN, a day
 *               that exists), a B/L number typed for the draft, a value the VM put in (the recipient's name, the ERP
 *               rows' texts), a date (with a time after it too), a phone of the recipient or of its ERP buyer, an amount
 *               the draft rendered, a list of years, an amount in thousands groups with a currency next to it and no
 *               account word near; and away from bank words: a number written as a phone (+country code, or a Korean
 *               mobile 01x-xxxx-xxxx), a number right after a shipping label (tracking · waybill · AWB · B/L · container
 *               · booking · 송장 · 운송장 · 컨테이너 · 부킹) or in B/L shape (four capitals and its digits). G9's own
 *               seller account (crm_erp_seller digits, or the account as the ERP writes it, whatever its separators)
 *               sets data.account_included; any other refuses the draft - "계좌번호가 ERP 판매자 계좌와 다릅니다"
 *               for an IBAN or a run next to a bank word that is not written as an amount or a phone, else the neutral
 *               "계좌번호로 볼 수 있는 숫자가 있습니다" with what to write instead. No seller account: any account-like
 *               number is refused. A type with {{g9_bank}} (T04) must still hold G9's account (always account_included)
 *   studio      a STUDIO page address (the site's hosts, preview channels and every live or preview address on record)
 *               goes only in a draft with data.web_page (T11 [링크 보내기]) - and there only that page's, once
 *   buyer       at approval and send: the buyer the recipient is linked to now (crm_buyer_links) must be the draft's
 *               data.buyer_code (none counts) - a link made, moved or removed since means another person's opt-outs and
 *               ERP rows; the ERP rows a type used are checked again for that buyer (messages/templates.ts
 *               checkContractRows) and, for an amount, still all the lines of their contracts
 *   freshness   a draft made from a type (data.template): G9's seller settings when it used {{g9_bank}} (changed:
 *               "ERP 판매자 계좌가 바뀌었습니다"), and the fingerprint of the ERP values it used, recomputed
 *               (messages/templates.ts templateFingerprint) - changed: refused
 *   page link   a draft with data.web_page (T11): the STUDIO page released (https live_url) within 14 days, made for
 *               this customer (crm_web_draft_links), still the newest release of its site (each release replaces the
 *               site's one live page), its address exactly once in the body. Kit 0.12.4 (STUDIO 0.3.0): a customer
 *               page (audience customer) has its own address (page_url) - no newer release changes it -, goes while
 *               it is kept (STUDIO's expiry) and not taken down (removed_at, or its deal-end removal due)
 *   consent     a proposal (purpose proposal, or any draft with a page link - Q105): also refused when the customer's
 *               newest marketing-or-all record (any channel) is a withdrawal - a marketing one always, an all one
 *               unless the customer wrote since (the draft rule, v6/approvals.ts withdrawnCustomers, applies too)
 *   first       first contact (Q111): no message ever logged with the customer, no Telegram message from them and no
 *               dispatch sent to them - data.first_contact, a mark on the composer and the approval card, never a
 *               refusal
 *
 * Errors are Korean (DraftGateError) and carry no value of the text: never a number, an account or a body.
 */
import { isHttpsPage, STUDIO_SITE } from "../studio/contract.js";
import { accountDigits, readSeller } from "../erp/buyers.js";
import type { Queryable } from "../storage/db.js";
import { buyerNameFor, checkContractRows, contractRows, erpValues, linkedBuyer, missingContractLines, sellerFingerprint, templateFingerprint, TemplateError, usesErp } from "./templates.js";

/** A draft that may not be made, approved or sent (Korean, shown as is). */
export class DraftGateError extends Error {
  override name = "DraftGateError";
}

export const ACCOUNT_MISMATCH = "계좌번호가 ERP 판매자 계좌와 다릅니다 — 계좌는 정형 문구 T04 로만 넣으세요";
/** A long number that is not shown to be an account (away from bank words, or written as an amount or a phone). */
export const NUMBER_REFUSED =
  "계좌번호로 볼 수 있는 숫자가 있습니다 — 계좌는 정형 문구 T04 로만 넣으세요. 계좌가 아니면 금액에는 통화(KRW · USD)를, 송장 · B/L 번호 앞에는 'tracking no.' · '송장 번호' · 'B/L' 을 붙이고, 전화번호는 입금 · 송금 같은 말과 떨어뜨려 쓰세요";
/** A type with {{g9_bank}} (T04) whose text no longer holds G9's account. */
export const ACCOUNT_MISSING = "G9 계좌가 빠졌거나 바뀌었습니다 — 같은 유형으로 다시 만드세요";
export const ACCOUNT_CONFIRM_REQUIRED = "계좌 확인 체크가 필요합니다";
export const ERP_CHANGED = "ERP 값이 바뀜 — 같은 유형으로 다시 만드세요";
/** G9's seller settings (bank, account …) changed since a {{g9_bank}} draft was made. */
export const SELLER_CHANGED = "ERP 판매자 계좌가 바뀌었습니다 — ERP 의 판매자 정보를 확인한 뒤 같은 유형으로 다시 만드세요";
/** The recipient's buyer link is not the one the draft was made with. */
export const BUYER_LINK_CHANGED = "바이어 연결이 바뀌었습니다 — 같은 내용으로 다시 만드세요";
/** A STUDIO page address in a draft that is not a page link (T11). */
export const STUDIO_LINK_REFUSED = "사진 페이지 주소는 [링크 보내기](정형 문구 T11)로만 보냅니다 — 직접 쓴 글 · 다른 유형에는 넣을 수 없습니다";
/** A page link draft with another STUDIO address beside its own. */
export const STUDIO_LINK_OTHER = "본문에 이 사진 페이지 말고 다른 사진 페이지 주소가 있습니다 — 지우고 다시 쓰세요";
export const INVISIBLE_REFUSED = "보이지 않는 글자(폭 0 · 방향 제어 · 소프트 하이픈 등)가 있습니다 — 지우고 다시 쓰세요";
export const PROPOSAL_WITHDRAWN = "받는 사람이 광고(차량 제안) 수신을 거부했습니다 — 차량 사진 페이지 · 차량 제안은 보낼 수 없습니다";
export const BUYER_PROPOSAL_WITHDRAWN = "이 바이어(다른 채널의 고객)가 광고(차량 제안) 수신을 거부했습니다 — 차량 사진 페이지 · 차량 제안은 보낼 수 없습니다";
/** A STUDIO page link may be sent this long after its release. */
export const WEB_PAGE_DAYS = 14;
/**
 * A released page without a single photo (draft.ready photos 0) is not sent as a photo page. What a VIS request gets
 * depends on the installs (owner 2026-10-19): from STUDIO 0.3.0 and the collector's new release the auction photos
 * (K Car · 오토벨 · KOLON - extracted on the collector) and G9's own approved sets; before them G9's own sets only, so a
 * car the company has not bought came without photos. The photo info step (kit 0.12.3, [사진 페이지 요청]) shows each
 * vehicle's count before the request.
 */
export const PAGE_NO_PHOTOS =
  "사진이 한 장도 없는 페이지입니다 — 보낼 수 없습니다. [사진 페이지 요청]의 사진 정보에서 페이지에 들어갈 사진이 있는 차량을 골라 다시 요청하세요";
/**
 * A page not released yet. Kit 0.12.11: two ways to release it - the dedicated address's [사진 페이지 승인] (the STUDIO
 * 승인키 held on the VM) or the VM admin screen's [웹 시안] (the key typed).
 */
export const PAGE_NOT_RELEASED = "사진 페이지가 아직 배포되지 않았습니다 — 전용 주소 [사진 페이지 승인] 또는 VM 관리 화면 [웹 시안]에서 배포한 뒤 보내세요";
/** The site was released again after the page: its address shows something else now. */
export const PAGE_NEWER = "이 사이트에 더 새 배포가 있어 이 주소의 내용이 바뀌었습니다 — 새 사진 페이지로 다시 만드세요";
/** A customer page taken down (kit 0.12.4): the deal's end + keep days (crmRemovePage), or STUDIO's own expiry before it. */
export const PAGE_REMOVED = "삭제된 사진 페이지입니다 — 거래가 끝나 지웠습니다(또는 STUDIO 보관 기간이 지남). 새 페이지는 차량 제시에서 다시 요청하세요";
/** A customer page whose removal is due (the deal's end + keep days passed) but not done yet. */
export const PAGE_REMOVE_DUE = "거래가 끝나 지울 사진 페이지입니다 — 링크를 보내지 않습니다. 새 페이지는 차량 제시에서 다시 요청하세요";
/** A customer page past STUDIO's expiry (crmApproveDraft expiresAt): STUDIO takes it down. */
export const PAGE_EXPIRED = "보관 기간이 지난 사진 페이지입니다(STUDIO 가 지움) — 새 페이지는 차량 제시에서 다시 요청하세요";
/**
 * SQL, with `d` the page's crm_web_drafts row: a later release of its site is on record - a later CRM release, or a web
 * post (crm_web_posts: every release with the WhatsApp channel on hands its post to the CRM, console releases too)
 * created more than two minutes after the page's approval. A release from the STUDIO console or a rollback with the
 * WhatsApp channel off leaves no trace in the CRM (the web has no live-version read for the CRM yet). Kit 0.12.4: public
 * pages only - a customer page (STUDIO 0.3.0) lives at its own address on the customer-pages site, so it is never
 * newer-released and its release changes no public page.
 */
export const NEWER_RELEASE_SQL = `(d.audience = 'public' AND (EXISTS (SELECT 1 FROM crm_web_drafts x WHERE x.site_id = d.site_id AND x.status = 'released' AND x.request_id <> d.request_id
                AND x.audience = 'public' AND (x.approved_at > d.approved_at OR (x.approved_at = d.approved_at AND x.request_id > d.request_id)))
        OR EXISTS (SELECT 1 FROM crm_web_posts p WHERE p.site_id = d.site_id AND p.posted_at > d.approved_at + interval '2 minutes')))`;

/**
 * Why a released customer page may not be linked now (kit 0.12.4), or null: taken down (removed_at), its removal due
 * (remove_at passed), or past STUDIO's expiry (page_expires_at; without one, WEB_PAGE_DAYS after the release). The same
 * rule for pageLink and web_pages.json (cloud/templates.ts unsendable removed · remove_due · expired, and which customer
 * pages it lists past its 30 days).
 */
export function customerPageGone(r: { removed_at: string | null; remove_at: string | null; page_expires_at: string | null; approved_at: string | null }, now: Date): "removed" | "remove_due" | "expired" | null {
  if (r.removed_at) return "removed";
  if (r.remove_at && Date.parse(r.remove_at) <= now.getTime()) return "remove_due";
  const until = r.page_expires_at ? Date.parse(r.page_expires_at) : r.approved_at ? Date.parse(r.approved_at) + WEB_PAGE_DAYS * 86_400_000 : NaN;
  if (Number.isNaN(until) || until <= now.getTime()) return "expired";
  return null;
}
/** The photos a page holds (draft.ready), 0 when unknown. */
export const pagePhotos = (counts: unknown): number => {
  const n = counts && typeof counts === "object" ? (counts as Record<string, unknown>).photos : undefined;
  return Number.isInteger(n) && (n as number) > 0 ? (n as number) : 0;
};

// ------------------------------------------------------------------ text checks

/**
 * Characters that show as nothing or as blank space without being format characters: the combining grapheme joiner,
 * the Hangul fillers (choseong · jungseong · letter · halfwidth), the Khmer inherent vowels, the Mongolian variation
 * selectors and the Braille blank. The variation selectors FE00-FE0F are not among them (emoji need them).
 */
const BLANK_CHARS = String.raw`͏ᅟᅠ឴឵᠋-᠍᠏⠀ㅤﾠ`;
/** Any format character (zero-width space · joiner, direction marks and overrides, soft hyphen, BOM, word joiner …) or blank character. */
const INVISIBLE = new RegExp(`[\\p{Cf}${BLANK_CHARS}]`, "u");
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
/** The words that name an account itself (an amount next to one is not read as an amount). */
const ACCOUNT_RE = /(?<![\p{L}\p{N}])(?:account|acct|a\/c|iban)(?![\p{L}])|계좌|통장|сч[её]т|р\/с|حساب|آيبان|ايبان/giu;
/** Digits in groups split by spaces (any number) around up to three of "-" · "." (in the glued text, below). */
const RUN_RE = /\d+(?:(?: *[.\-]{1,3} *| +)\d+)*/gu;
const IBAN_RE = /(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}(?![A-Z0-9])/gu;
const URL_RE = /https?:\/\/\S+/giu;
const NEAR = 40;
/** Every dash, the minus sign and the hyphen bullet: read as "-". */
const DASH_G = /[\p{Pd}⁃−]/gu;
/** Any space or line break, combining mark (CGJ, variation selectors …) or blank character: read as " ". */
const BLANK_G = new RegExp(`[\\s\\p{M}${BLANK_CHARS}]`, "gu");
/**
 * "/" anywhere, and "_" · "·" · "・" · "," · apostrophes right between two digits: read as " " ("12, 345" or "1023 · 1045"
 * with spaces list numbers instead).
 */
const GLUE_G = /\/|(?<=\d)[_·・,'’](?=\d)/gu;
/**
 * G9's document numbers, each a day and the number of the day: the ERP's contract numbers G9_ (ERP R-13.5) and quotation
 * numbers PI_ (견적번호, kit 0.12.9) + yymmdd or yyyymmdd + "-" + 1-3 digits, and the CRM's 탐색번호 INQ_ + yymmdd or
 * yyyymmdd + "-" + 3-6 digits (storage/repository.ts INQUIRY_NO_RE - migration 024). The number's length is checked
 * after the match (DOC_NO_DIGITS).
 */
const DOC_NO_G = /(?<![\p{L}\p{N}_])(G9|PI|INQ)_(\d{6}|\d{8})-(\d+)/giu;
const DOC_NO_DIGITS: Readonly<Record<string, readonly [number, number]>> = { G9: [1, 3], PI: [1, 3], INQ: [3, 6] };
/** An amount in thousands groups, with cents perhaps ("30 000 000", "30.000.000", "30,000,000.50"), as written. */
const AMOUNT_RE = /^\d{1,3}(?:[ ,.'’  ]\d{3})+(?:[.,]\d{1,2})?$/u;
/** A currency right after an amount, and before one. */
const CURRENCY_AFTER_RE = /^\s{0,2}(?:krw|usd|eur|rub|kzt|aed|uzs|kgs|won\b|원|₩|\$|€|руб|тенге|тг|сум|dollars?\b|долл|евро|درهم|دولار)/iu;
const CURRENCY_BEFORE_RE = /(?:krw|usd|eur|rub|kzt|aed|uzs|kgs|₩|\$|€)\s{0,2}$/iu;
/** A shipping label right before a number (a waybill, a B/L, a container). */
const SHIPPING_LABEL_RE =
  /(?<![\p{L}\p{N}])(?:tracking|track|waybill|awb|b\/l|bl|bill of lading|container|cntr|booking|송장|운송장|선하증권|컨테이너|부킹)(?:\s*(?:no\.?|number|num|nr|#|번호))?\s*[:#.\-]?\s*$/iu;

/**
 * The text a digit run is read in: the same length as the NFKC text (positions hold), every dash as "-", every space,
 * line break, mark and blank character as " ", and "/" · "_" · "·" · "・" · "," · "'" between two digits as " ".
 */
function glued(t: string): string {
  return t.replace(DASH_G, (c) => "-".repeat(c.length)).replace(BLANK_G, (c) => " ".repeat(c.length)).replace(GLUE_G, " ");
}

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

/** A run that is a date with a time next to it: "2026-10-17 10:30" (the hour is its last group), "10:30 2026-10-17". */
function isDateTimeRun(groups: readonly string[], before: string, after: string): boolean {
  if (groups.length < 2) return false;
  const date = (gs: readonly string[]) => isDateRun(gs, gs.join(""));
  if (/^:\d{2}/u.test(after) && groups[groups.length - 1]!.length <= 2 && date(groups.slice(0, -1))) return true;
  return /\d:$/u.test(before) && groups[0]!.length <= 2 && date(groups.slice(1));
}

/** Values a draft may carry besides G9's account (account check). */
export interface AllowedValues {
  /** Literal strings (contract numbers, a B/L number, the values the VM put in) blanked before the scan. */
  literals: readonly string[];
  /** Digit strings (phones, rendered amounts) a run may equal. */
  digits: readonly string[];
  /** G9's seller account as the ERP writes it: found whatever its separators, it is G9's account. */
  sellerAccount?: string | null;
}

export interface AccountScan {
  /** G9's seller account is in the text. */
  included: boolean;
  /** Account-like numbers that are not G9's (count only - never the number). */
  foreign: number;
  /** Of those, the ones that read as an account: an IBAN, or a run next to a bank word not written as an amount or a phone. */
  account: number;
}

/** Where `lit` stands in `t` as a whole: no digit run goes on across its edges (`g`: the glued text, same positions). */
function wholeAt(t: string, g: string, lit: string): number[] {
  const at: number[] = [];
  for (let i = t.indexOf(lit); i >= 0; i = t.indexOf(lit, i + 1)) {
    const left = /\d/u.test(lit[0]!) && /\d *[.\-]{0,3} *$/u.test(g.slice(0, i));
    const right = /\d/u.test(lit[lit.length - 1]!) && /^ *[.\-]{0,3} *\d/u.test(g.slice(i + lit.length));
    if (!left && !right) at.push(i);
  }
  return at;
}

/**
 * The account-like numbers of a text against G9's seller account digits (null: none on record - every account-like
 * number is foreign). See the module comment for what counts; the scan never returns a number.
 */
export function scanAccounts(text: string, sellerDigits: string | null, allowed: AllowedValues): AccountScan {
  let t = scanText(text);
  const blank = (s: string) => " ".repeat(s.length);
  const blankAt = (i: number, n: number) => {
    t = t.slice(0, i) + " ".repeat(n) + t.slice(i + n);
  };
  // web addresses: a long run inside one counts only next to a bank word (page and product ids are long numbers)
  const urls = [...t.matchAll(URL_RE)].map((m) => [m.index!, m.index! + m[0].length] as const);
  // the draft's own literal values (contract numbers, a B/L number, the names and ERP texts the VM put in) are not
  // account numbers; only a literal of 5+ characters with a letter is blanked, and only where no digit run goes on
  // across its edges (a bare number is compared by its digits instead)
  const literals = [...allowed.literals].map((l) => scanText(l).trim()).filter((l) => l.length >= 5 && /\p{L}/u.test(l));
  for (const lit of literals.sort((a, b) => b.length - a.length)) for (const i of wholeAt(t, glued(t), lit)) blankAt(i, lit.length);
  // G9's contract and quotation numbers, in the mirror yet or not (a contract made today is in tomorrow's ledger), and
  // the 탐색번호 of an inquiry (kit 0.12.9) - on a day that exists, with the number of the day's length
  for (const m of t.matchAll(DOC_NO_G)) {
    const [min, max] = DOC_NO_DIGITS[m[1]!.toUpperCase()]!;
    if (m[3]!.length < min || m[3]!.length > max) continue;
    const d = m[2]!.length === 6 ? `20${m[2]}` : m[2]!;
    if (isDay(+d.slice(0, 4), +d.slice(4, 6), +d.slice(6))) t = t.slice(0, m.index) + blank(m[0]) + t.slice(m.index! + m[0].length);
  }
  const scan: AccountScan = { included: false, foreign: 0, account: 0 };
  const isSeller = (digits: string) => sellerDigits !== null && sellerDigits.length > 0 && digits === sellerDigits;
  // G9's account as the ERP writes it, whatever its separators ("(000)000-000000")
  const own = scanText(allowed.sellerAccount ?? "").trim();
  if (sellerDigits && own.replace(/\D/gu, "") === sellerDigits) {
    for (const i of wholeAt(t, glued(t), own)) {
      scan.included = true;
      blankAt(i, own.length);
    }
  }
  // IBANs (ASCII letters folded to upper case - the same length, so the positions hold)
  const upper = t.replace(/[a-z]+/gu, (s) => s.toUpperCase());
  for (const m of upper.matchAll(IBAN_RE)) {
    if (!isIban(m[0])) continue;
    if (isSeller(accountDigits(m[0]))) scan.included = true;
    else {
      scan.foreign += 1;
      scan.account += 1;
    }
    t = t.slice(0, m.index) + blank(m[0]) + t.slice(m.index! + m[0].length);
  }
  const span = (re: RegExp) => [...t.matchAll(re)].map((m) => [m.index!, m.index! + m[0].length] as const);
  const words = span(BANK_RE);
  const accountWords = span(ACCOUNT_RE);
  const allowedDigits = new Set([
    ...allowed.digits.filter((d) => d.length > 0),
    ...allowed.literals.filter((l) => !/\p{L}/u.test(l)).map((l) => scanText(l).replace(/\D/gu, "")).filter((d) => d.length > 0),
  ]);
  const g = glued(t);
  for (const m of g.matchAll(RUN_RE)) {
    const groups = m[0].split(/[ .\-]+/u);
    const digits = groups.join("");
    const start = m.index!;
    const end = start + m[0].length;
    const close = (ws: readonly (readonly [number, number])[]) => ws.some(([s, e]) => s - end <= NEAR && start - e <= NEAR);
    const near = close(words);
    const inUrl = urls.some(([us, ue]) => start >= us && end <= ue);
    if (!((digits.length >= 10 && !inUrl) || (digits.length >= 8 && near))) continue;
    if (isSeller(digits)) {
      scan.included = true;
      continue;
    }
    if (allowedDigits.has(digits) || isDateRun(groups, digits) || isDateTimeRun(groups, g.slice(0, start), g.slice(end))) continue;
    // a list of years ("2019 2020 2021")
    if (groups.length > 1 && groups.every((x) => /^(19|20)\d{2}$/u.test(x))) continue;
    const written = t.slice(start, end);
    const amount = AMOUNT_RE.test(written);
    // an amount with its currency ("30 000 000 KRW", "USD 18,000"), no account word near
    if (amount && (CURRENCY_AFTER_RE.test(g.slice(end)) || CURRENCY_BEFORE_RE.test(g.slice(0, start))) && !close(accountWords)) continue;
    const phone = t[start - 1] === "+" || /^01[016789][ .\-]?\d{3,4}[ .\-]?\d{4}$/u.test(m[0]);
    if (!near) {
      // away from bank words: a number written as a phone (+country code, or a Korean mobile)
      if (phone) continue;
      // a shipping number: right after its label, or in B/L shape (four capitals and its digits, BL_NO_RE)
      if (SHIPPING_LABEL_RE.test(t.slice(Math.max(0, start - 40), start))) continue;
      if (/(?<![A-Za-z])[A-Z]{4}$/u.test(t.slice(Math.max(0, start - 5), start)) && groups.length === 1 && digits.length <= 12) continue;
    }
    scan.foreign += 1;
    // read as an account: next to a bank word and not written as an amount or a phone, or next to the word account itself
    if ((near && !amount && !phone) || close(accountWords)) scan.account += 1;
  }
  return scan;
}

/**
 * What a draft for this customer may carry besides G9's account: the ERP mirror's contract numbers (kit 0.12.9: and its
 * 견적번호 PI_YYMMDD-NN), the customer's phone identities and its linked buyer's phones, the amounts and texts of the ERP
 * rows it uses (rendered as the templates do), the recipient's name as buyer_name reads it, its typed B/L number, and
 * G9's account as the ERP writes it.
 */
export async function allowedValues(q: Queryable, p: { customerId: string; buyerCode?: string | null; erpVids?: readonly string[]; manual?: { bl_no?: string } | null }): Promise<AllowedValues> {
  const { rows: nos } = await q.query<{ no: string }>(
    "SELECT contract_no AS no FROM crm_erp_contracts WHERE contract_no IS NOT NULL UNION SELECT pi_no FROM crm_erp_contracts WHERE pi_no IS NOT NULL",
  );
  const { rows: phones } = await q.query<{ v: string }>(
    `SELECT value AS v FROM crm_customer_identities WHERE customer_id = $1 AND kind IN ('phone_e164', 'wa_id')
     UNION SELECT unnest(b.phones) FROM crm_erp_buyers b WHERE b.code IN (SELECT buyer_code FROM crm_buyer_links WHERE customer_id = $1 AND buyer_code IS NOT NULL UNION SELECT $2::text)`,
    [p.customerId, p.buyerCode ?? null],
  );
  const amounts: string[] = [];
  const texts: string[] = [];
  if (p.erpVids?.length) {
    const rows = await contractRows(q, p.erpVids);
    for (const lang of ["ko", "en"] as const) {
      const v = erpValues(rows, lang);
      amounts.push(...v.amounts);
      texts.push(...Object.values(v.values).filter((x): x is string => typeof x === "string"));
    }
  }
  // the name the VM puts in as buyer_name (the ERP buyer's, else the customer's own profile name)
  const link = await linkedBuyer(q, p.customerId);
  const name = (await buyerNameFor(q, p.customerId, link?.in_erp ? link.code : null)).name;
  return {
    literals: [...nos.map((r) => r.no), ...(p.manual?.bl_no ? [p.manual.bl_no] : []), ...texts, ...(name ? [name] : [])],
    digits: [...phones.map((r) => r.v.replace(/\D/gu, "")), ...amounts.map((a) => a.replace(/\D/gu, ""))],
    sellerAccount: (await readSeller(q))?.account ?? null,
  };
}

/** The account digits of the seller row when it has an account (4+ digits); null otherwise (then no account may be sent). */
async function sellerDigitsOf(q: Queryable): Promise<string | null> {
  const s = await readSeller(q);
  return s && s.account_digits.length >= 4 ? s.account_digits : null;
}

// ------------------------------------------------------------------ STUDIO addresses in a text

/** The hosts STUDIO pages are served from: the site's two Firebase Hosting hosts and every live or preview address on record. */
export async function studioHosts(q: Queryable): Promise<string[]> {
  // kit 0.12.4: a customer page's own address and its preview page too (the customer-pages site's host)
  const { rows } = await q.query<{ u: string }>(
    "SELECT DISTINCT u FROM crm_web_drafts, LATERAL (VALUES (live_url), (preview_url), (page_url), (preview_page_url)) AS v(u) WHERE u IS NOT NULL",
  );
  const hosts = new Set([`${STUDIO_SITE}.web.app`, `${STUDIO_SITE}.firebaseapp.com`]);
  for (const r of rows) {
    try {
      hosts.add(new URL(r.u).hostname.toLowerCase());
    } catch {
      // not an address: nothing to look for
    }
  }
  return [...hosts];
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * How often a STUDIO page address stands in a text (NFKC, any case, with or without https://): one of `hosts`, or a
 * preview channel of the site (<site>--<channel>.web.app · .firebaseapp.com) - a host that is part of a longer one is
 * not counted.
 */
export function studioLinkCount(text: string, hosts: readonly string[]): number {
  const t = scanText(text).toLowerCase();
  const site = escapeRe(STUDIO_SITE);
  const alts = [...hosts.map(escapeRe), `${site}--[a-z0-9-]+\\.(?:web\\.app|firebaseapp\\.com)`];
  const re = new RegExp(`(?<![a-z0-9.\\-])(?:${alts.join("|")})(?![a-z0-9\\-]|\\.[a-z0-9])`, "gu");
  return [...t.matchAll(re)].length;
}

/**
 * The text checks of every draft against the database as it is now: invisible characters, a STUDIO page address
 * outside a page link (or another one beside it), and the account check. `requireAccount` (a type with {{g9_bank}}):
 * G9's account must be in the text, and the draft always counts as carrying it. Throws DraftGateError, else says
 * whether G9's seller account is in the text.
 */
export async function checkDraftText(
  q: Queryable,
  text: string,
  p: {
    customerId: string; buyerCode?: string | null; erpVids?: readonly string[]; manual?: { bl_no?: string } | null;
    webPage?: { live_url: string } | null; requireAccount?: boolean;
  },
): Promise<{ account_included: boolean }> {
  if (hasInvisible(text)) throw new DraftGateError(INVISIBLE_REFUSED);
  const links = studioLinkCount(text, await studioHosts(q));
  if (links && !p.webPage) throw new DraftGateError(STUDIO_LINK_REFUSED);
  if (p.webPage && links > 1) throw new DraftGateError(STUDIO_LINK_OTHER);
  const scan = scanAccounts(text, await sellerDigitsOf(q), await allowedValues(q, p));
  if (scan.account) throw new DraftGateError(ACCOUNT_MISMATCH);
  if (scan.foreign) throw new DraftGateError(NUMBER_REFUSED);
  if (p.requireAccount && !scan.included) throw new DraftGateError(ACCOUNT_MISSING);
  return { account_included: scan.included || p.requireAccount === true };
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
  /** The address the link carries: a customer page's own address (page_url), else the site's live address. */
  live_url: string;
  site_id: string;
  released_at: string;
  /** Kit 0.12.4: "customer" = a customer page of STUDIO 0.3.0 (its own address on the customer-pages site). */
  audience: "public" | "customer";
}

const isoOf = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

/**
 * The released STUDIO page a draft may link for this customer, or why not (DraftGateError): released, an https live
 * address, at least one photo (PAGE_NO_PHOTOS), released within WEB_PAGE_DAYS of `now`, requested for this customer
 * (crm_web_draft_links) and still the newest release of its site on record (NEWER_RELEASE_SQL) - the site has one live
 * page, so a later release changes what an earlier link shows. A customer page (kit 0.12.4, STUDIO 0.3.0 - audience
 * customer) links its own address (page_url): not taken down (PAGE_REMOVED - removed_at; PAGE_REMOVE_DUE - the deal's
 * end + keep days passed) and still kept by STUDIO (PAGE_EXPIRED - page_expires_at); no newer-release rule, no 14 days.
 */
export async function pageLink(q: Queryable, requestId: string, customerId: string, now: Date): Promise<PageLink> {
  const { rows } = await q.query<{
    request_id: string; status: string; live_url: string | null; site_id: string; approved_at: Date | string | null; counts: unknown; linked: boolean; newer: boolean;
    audience: "public" | "customer"; page_url: string | null; page_expires_at: Date | string | null; remove_at: Date | string | null; removed_at: Date | string | null;
  }>(
    `SELECT d.request_id, d.status, d.live_url, d.site_id, d.approved_at, d.counts, d.audience, d.page_url, d.page_expires_at, d.remove_at, d.removed_at,
            EXISTS (SELECT 1 FROM crm_web_draft_links l WHERE l.request_id = d.request_id AND l.customer_id = $2) AS linked,
            ${NEWER_RELEASE_SQL} AS newer
       FROM crm_web_drafts d WHERE d.request_id = $1`,
    [requestId, customerId],
  );
  const r = rows[0];
  if (!r) throw new DraftGateError("사진 페이지가 없습니다 — 화면을 새로 고치세요");
  if (r.status !== "released") throw new DraftGateError(PAGE_NOT_RELEASED);
  const at = r.approved_at === null ? NaN : new Date(r.approved_at).getTime();
  if (r.audience === "customer") {
    const gone = customerPageGone({ removed_at: isoOf(r.removed_at), remove_at: isoOf(r.remove_at), page_expires_at: isoOf(r.page_expires_at), approved_at: isoOf(r.approved_at) }, now);
    if (gone === "removed") throw new DraftGateError(PAGE_REMOVED);
    if (gone === "remove_due") throw new DraftGateError(PAGE_REMOVE_DUE);
    const url = r.page_url ?? r.live_url;
    if (!isHttpsPage(url)) throw new DraftGateError("사진 페이지의 배포 주소가 https 페이지가 아닙니다");
    if (!pagePhotos(r.counts)) throw new DraftGateError(PAGE_NO_PHOTOS);
    if (gone === "expired") throw new DraftGateError(PAGE_EXPIRED);
    if (!r.linked) throw new DraftGateError("이 고객을 위해 요청한 사진 페이지가 아닙니다");
    return { request_id: r.request_id, live_url: url, site_id: r.site_id, released_at: new Date(at).toISOString(), audience: "customer" };
  }
  if (!isHttpsPage(r.live_url)) throw new DraftGateError("사진 페이지의 배포 주소가 https 페이지가 아닙니다");
  if (!pagePhotos(r.counts)) throw new DraftGateError(PAGE_NO_PHOTOS);
  if (Number.isNaN(at) || now.getTime() - at > WEB_PAGE_DAYS * 86_400_000) throw new DraftGateError(`배포한 지 ${WEB_PAGE_DAYS}일이 지난 사진 페이지입니다 — 새로 요청하세요`);
  if (!r.linked) throw new DraftGateError("이 고객을 위해 요청한 사진 페이지가 아닙니다");
  if (r.newer) throw new DraftGateError(PAGE_NEWER);
  return { request_id: r.request_id, live_url: r.live_url!, site_id: r.site_id, released_at: new Date(at).toISOString(), audience: "public" };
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
 * the recipient's buyer link (still data.buyer_code - none counts), the text checks, the seller settings and the ERP
 * fingerprint of a type, its ERP rows checked again for that buyer (all the lines of their contracts for an amount),
 * and the page link. Consent is checked by the callers (the draft rule, buyer-wide on data.buyer_code - which this
 * makes the buyer linked now - and, for a proposal, proposalWithdrawn). Throws DraftGateError; returns whether G9's
 * account is in the text (from the scan, as recorded when the draft was made, or always for a {{g9_bank}} type).
 */
export async function draftGates(q: Queryable, d: Record<string, unknown>, opts: { now: Date }): Promise<{ account_included: boolean }> {
  const body = typeof d.body === "string" ? d.body : "";
  const customerId = strings(d.recipient_ids)[0] ?? "";
  const buyerCode = typeof d.buyer_code === "string" ? d.buyer_code : null;
  if (hasInvisible(body)) throw new DraftGateError(INVISIBLE_REFUSED);
  // a link made, moved (a relink, an ERP rename) or removed since the draft: another person's opt-outs and ERP rows
  const link = await linkedBuyer(q, customerId);
  if ((link?.code ?? null) !== buyerCode) throw new DraftGateError(BUYER_LINK_CHANGED);
  const t = rec(d.template);
  const vars = t ? strings(t.vars) : [];
  const erpVids = t ? strings(t.erp_vids) : [];
  if (t) {
    if (vars.includes("g9_bank") && typeof t.seller_fingerprint === "string" && t.seller_fingerprint !== (await sellerFingerprint(q))) throw new DraftGateError(SELLER_CHANGED);
    const fingerprint = await templateFingerprint(q, { erp_vids: erpVids, vars, buyer_code: buyerCode });
    if (fingerprint !== t.fingerprint) throw new DraftGateError(ERP_CHANGED);
    if (usesErp(vars) && erpVids.length) {
      if (!link?.in_erp) throw new DraftGateError(BUYER_LINK_CHANGED);
      try {
        const rows = await contractRows(q, erpVids);
        checkContractRows(rows, erpVids, link.code, typeof t.type_id === "string" ? t.type_id : "");
        if (vars.includes("amount") && (await missingContractLines(q, rows, link.code))) throw new DraftGateError(ERP_CHANGED);
      } catch (err) {
        if (err instanceof TemplateError) throw new DraftGateError(err.message);
        throw err;
      }
    }
  }
  const page = rec(d.web_page);
  if (page) {
    if (typeof page.request_id !== "string") throw new DraftGateError("사진 페이지 정보가 잘못되었습니다");
    await checkPageLink(q, { request_id: page.request_id, ...(typeof page.live_url === "string" ? { live_url: page.live_url } : {}) }, body, customerId, opts.now);
  }
  const manual = t ? rec(t.manual) : null;
  const { account_included } = await checkDraftText(q, body, {
    customerId, buyerCode, erpVids, manual: manual && typeof manual.bl_no === "string" ? { bl_no: manual.bl_no } : null,
    webPage: page ? { live_url: typeof page.live_url === "string" ? page.live_url : "" } : null,
    requireAccount: vars.includes("g9_bank"),
  });
  return { account_included: account_included || d.account_included === true };
}
