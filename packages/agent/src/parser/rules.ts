/**
 * Rule-based inquiry parser (ported from the Python reference; TypeScript is the
 * standard since PRD v1.4 - Q21).
 *
 * Numbers are read into separate tables before years (PRD §3 D8): money, mileage and
 * quantity spans are found first, and a 19xx/20xx number inside one of them is never
 * a model year ("2000만원" is a budget, not a year). Mileage goes before money, so
 * "주행 3만 이하" is a mileage, not a budget. Digit-group separators people type
 * (Arabic ٬, full-width ，, apostrophe, thin / no-break spaces, and dots or spaces next
 * to a currency or a distance unit) are mapped to "," first, and a number is never read
 * from the middle of another number, so "150٬000 km" is 150,000 km - not 0. E-mail
 * addresses and phone numbers are blanked before any table reads the text, so
 * "ivan2019@mail.ru" or "010-2015-7788" holds no year. Money is won only when it says so
 * (원, ₩, KRW) or uses a Korean unit (만, 억, "3천", "2천5백", "예산 2500"); a k / m amount
 * without a currency takes the customer's quote currency or is dropped, never won. Dealer
 * two-digit years ("22년식", "19~21년식", "21년 이후", "'21") are years, a vehicle age or the
 * sender's years in business ("차령 10년 이하", "10년 된", "10년 이상 거래한") never is; a qualifier
 * right after an amount or a distance ("2000만원 이하") belongs to that number, not to the year,
 * and a 이상 before an amount belongs to what it follows ("노블레스 이상 3천"). Regex classes keep
 * the CPython semantics the parser was specified with (../pyre.ts); positions count code points.
 */
import { randomBytes } from "node:crypto";
import { Inquiry, type InquiryInput } from "@crm/contracts";
import { blankPii } from "../privacy.js";
import { ci, D, escapeRegExp, LOWER_AZ_I, pyStrip, S } from "../pyre.js";
import { normalizeDigits, toCodePointUnits } from "../text.js";
import {
  ALIAS_STOP_PHRASES,
  BODY_ALIASES,
  COLOR_ALIASES,
  COLOR_FINISHES,
  COUNTRY_ALIASES,
  FUEL_ALIASES,
  FUEL_STOP_PHRASES,
  MAKE_ALIASES,
  MAKE_STOP_PHRASES,
  MODEL_ALIASES,
  MODEL_CODES,
  OPTION_ALIASES,
  TRANS_ALIASES,
} from "./aliases.js";
import { readConditions } from "./conditions.js";
import { generationPref, readGenerationsDetailed, type GenerationReading } from "./generations.js";

/** Alternation of ASCII words matched case-insensitively the Python way. */
const alt = (...words: string[]): string => words.map(ci).join("|");
const NOT_AZ = `(?![${LOWER_AZ_I}])`;
/**
 * Separators that sit inside a number (never between two numbers): a match may not start
 * right after one of them, so "150·001 km" is not read as 1 km.
 */
const IN_NUMBER = String.raw`,.\u066b\u066c\uff0c\ufe50'\u2019\u00b7`;
/** A number that does not start in the middle of another number. */
const NUM = String.raw`(?<![${D}${IN_NUMBER}])(?<num>${D}{1,3}(?:,${D}{3})+|${D}+(?:\.${D}+)?)`;

const YEAR_RE = new RegExp(String.raw`(?<!${D})((?:19|20)${D}{2})(?!${D})`, "gu");
/**
 * A trailing "$", "us$" or "€" ("25,000$", "15k$") unless it opens the next number: "10,000 $12,000"
 * and "2020 €9k" leave the sign to the next amount. Glued to the amount it stays a suffix even
 * before a later number ("7000$ 2019").
 */
const SIGN = String.raw`(?:${ci("us")}\$|[$€])`;
const SIGN_AFTER = String.raw`${SIGN}(?!${D})(?:(?<!${S}${SIGN})|(?!${S}*${D}))`;
const MONEY_RE = new RegExp(
  String.raw`(?<cur_pre>[$€₩]|${ci("us")}\$|(?<![${LOWER_AZ_I}])(?:${alt("usd", "euros", "euro", "eur", "krw")}))?${S}*${NUM}` +
    String.raw`${S}*(?:(?<unit>억|천만|천|만|${alt("million", "mil", "m", "k")})${NOT_AZ})?${S}*` +
    String.raw`(?<cur_post>원|만원|달러|${SIGN_AFTER}|доллар(?:ов|а|ы)?|долл\.?|у\.е\.|` +
    String.raw`${alt("dollars", "dollar", "usd", "euros", "euro", "eur", "krw", "won")})?${NOT_AZ}`,
  "gud",
);
const EUR_MARKS = ["€", "eur", "euro", "euros"];
const KRW_MARKS = ["₩", "krw", "원", "만원", "won"];
/** The currency a MONEY_RE sign or word names; the rest ($, us$, usd, 달러, dollars, доллар…, у.е.) are dollars. */
const markCurrency = (mark: string): string | null => (!mark ? null : EUR_MARKS.includes(mark) ? "EUR" : KRW_MARKS.includes(mark) ? "KRW" : "USD");
const MILEAGE_RE = new RegExp(
  String.raw`${NUM}${S}*(?<unit>만|${alt("k")}|тыс(?:яч)?\.?)?${S}*` +
    String.raw`(?:${alt("km")}|км|킬로|키로|${alt("kilometers", "kilometer", "kilometres", "kilometre")}|(?<miles>${alt("miles", "mile")})${NOT_AZ})`,
  "gu",
);
/** Words that announce a mileage written without a distance unit: "주행 3만 이하", "mileage under 100k". */
const MILEAGE_CUE_RE = new RegExp(
  String.raw`주행거리|주행|키로수|пробег|(?<![${LOWER_AZ_I}])(?:${alt("mileage", "odometer", "odo", "driven", "run")})${NOT_AZ}`,
  "gu",
);
/** A number after a mileage cue, with an optional 만 / 천 / k / тыс unit; findMileage checks what follows. */
const CUE_NUM_RE = new RegExp(
  String.raw`${NUM}(?![${D}]|[${IN_NUMBER}]${D})(?:${S}*(?<unit>천만|만|천|тыс(?:яч)?\.?|${alt("k")}${NOT_AZ}))?`,
  "gu",
);
/** Money words: between a cue and its number they make the number a budget ("주행 적은 차, 예산 1500"). */
const BUDGET_CUE_RE = new RegExp(String.raw`예산|가격|원|달러|[$€₩]|${alt("budget", "price", "usd", "eur", "krw", "dollar")}`, "u");
/** An amount, not a mileage: "주행 5만원", "run 3대" (but "주행 5만 원합니다" is a mileage). */
const MONEY_AFTER_RE = new RegExp(
  String.raw`^(?:[${LOWER_AZ_I}]|${S}*(?:원(?![하해한할함했합])|달러|대|[$€₩]|${alt("usd", "eur", "krw", "won", "dollar")}))`,
  "u",
);
const QTY_RE = new RegExp(String.raw`(?<![${D},])(${D}{1,3})${S}*(?:대|${alt("units", "unit", "cars", "car", "vehicles", "vehicle", "pcs")})`, "u");
const FULL_YEAR = new RegExp(String.raw`^(?:19|20)${D}{2}$`, "u");
const UPPER_WORDS = ["이하", "under", "below", "max", "up to", "within", "budget", "예산", "미만", "less than", "no more than", "around", "약"];
const LOWER_WORDS = ["이상", "over", "above", "min", "at least", "from", "more than", "starting"];
const YEAR_MIN_WORDS = ["이상", "이후", "newer", "later", "above", "+", "or newer", "and up", "onwards", "onward", "upwards", "upward", "부터", "from"];
const YEAR_MAX_WORDS = ["이하", "이전", "older", "below", "up to", "까지"];
/**
 * "from" before a word ("we buy from Korea", "from your auction", "Hello from Lagos") is no lower
 * bound; before a number, a sign or a currency word ("from $5,000", "from 2018", "from USD 5000") it is.
 */
const FROM_WORD_RE = new RegExp(
  String.raw`from(?=${S}+(?!${ci("us")}\$|(?:${alt("usd", "euros", "euro", "eur", "krw")})${NOT_AZ})\p{L})`,
  "gu",
);
/** A panel count with its qualifier ("외판 1판 도장 이하", "교환 2판까지"): the 이하 / 까지 is the count's, never a year's. */
const PANEL_COUNT_RE = /\d{1,2}\s*판(?!매)\s*(?:도장|도색|판금|교환)?\s*(?:이하|이내|미만|까지)?/gu;
/** A qualifier right after an amount or a distance belongs to it: "2000만원 이하", "10만km 이하", "$5,000 max". */
const QUALIFIER_AFTER_RE = new RegExp(
  String.raw`^${S}*(?:이하|이상|미만|이내|초과|까지|부터|\+|(?:${alt(
    "or less", "or more", "or below", "or above", "or under", "or over", "and under", "and below", "and above", "and up",
    "maximum", "minimum", "max", "min", "under",
  )})${NOT_AZ})`,
  "u",
);

/**
 * Digit-group separators besides ",": Arabic thousands separator, full-width and small
 * commas, apostrophes (150'000), no-break / narrow no-break / thin spaces.
 */
const GROUP_SEPARATORS = "\u066c\uff0c\ufe50'\u2019\u00a0\u202f\u2009";
/** A digit-grouped number: 1-3 digits, then groups of exactly 3 ("2019 300" is two numbers, not one). */
const GROUPED_RE = new RegExp(`(?<!${D})${D}{1,3}(?:[,${GROUP_SEPARATORS}]${D}{3})+(?!${D})`, "gu");
const GROUP_SEP_RE = new RegExp(`[${GROUP_SEPARATORS}]`, "gu");
const ARABIC_DECIMAL_RE = new RegExp(`(?<=${D})\u066b(?=${D})`, "gu");
/** Dot-grouped thousands ("100.000 km", "usd 8.500"); "2.0" and "1.5" have no 3-digit group. */
const DOT_GROUPED_RE = new RegExp(String.raw`(?<![${D}${IN_NUMBER}])${D}{1,3}(?:\.${D}{3})+(?!${D}|\.${D})`, "gu");
/** Space-grouped thousands ("$7 000", "150 000 км"); a 4-digit group is never part of one. */
const SPACE_GROUPED_RE = new RegExp(String.raw`(?<![${D}${IN_NUMBER}])${D}{1,3}(?: ${D}{3})+(?!${D}|[${IN_NUMBER}]${D})`, "gu");
const CURRENCY_BEFORE_RE = new RegExp(String.raw`(?:[$€₩]|(?<![${LOWER_AZ_I}])(?:${ci("us")}\$|${alt("usd", "eur", "krw")}))${S}*$`, "u");
const CURRENCY_AFTER_RE = new RegExp(
  String.raw`^${S}*(?:[$€₩]|원|달러|долл|(?:${alt("usd", "euros", "euro", "eur", "dollars", "dollar", "won", "krw")})${NOT_AZ})`,
  "u",
);
const DISTANCE_AFTER_RE = new RegExp(String.raw`^${S}*(?:км|${alt("km", "kilomet")}|(?:${alt("miles", "mile")})${NOT_AZ})`, "u");
/** "8.5k", "1.500 million", "1.500만": a decimal before a multiplier, never a digit group. */
const MULTIPLIER_AFTER_RE = new RegExp(String.raw`^${S}*(?:[천만억]|(?:${alt("million", "mil", "m", "k")})${NOT_AZ})`, "u");

/** A dot- or space-grouped number is one number only next to a currency or a distance unit. */
function groupedInContext(text: string, start: number, end: number): boolean {
  const after = text.slice(end);
  if (MULTIPLIER_AFTER_RE.test(after)) return false;
  return CURRENCY_BEFORE_RE.test(text.slice(0, start)) || CURRENCY_AFTER_RE.test(after) || DISTANCE_AFTER_RE.test(after);
}

/**
 * "$7 000", "9 500 usd" and "150 000 км" join. A single leading digit joins only next to a currency
 * and before one group, so "Porter 2 150 000 km" keeps its 2.
 */
function joinSpaceGroups(m: string, offset: number, text: string): string {
  const groups = m.split(" ");
  const currency = CURRENCY_BEFORE_RE.test(text.slice(0, offset)) || (groups.length === 2 && CURRENCY_AFTER_RE.test(text.slice(offset + m.length)));
  const skip = groups[0]!.length === 1 && !currency ? 1 : 0;
  const lead = skip ? `${groups[0]} ` : "";
  if (groups.length - skip < 2 || !groupedInContext(text, offset + lead.length, offset + m.length)) return m;
  return lead + groups.slice(skip).join(",");
}

/**
 * The separator filter: digit-group separators become "," and the Arabic decimal
 * separator becomes ".", one character for one so positions stay; the number
 * readers then drop the commas. Dots and ASCII spaces are read as digit groups only
 * next to a currency or a distance unit ("100.000 km", "USD 8.500", "$7 000").
 */
export function normalizeNumberSeparators(text: string): string {
  return text
    .replace(GROUPED_RE, (m) => m.replace(GROUP_SEP_RE, ","))
    .replace(DOT_GROUPED_RE, (m, offset: number, t: string) => (groupedInContext(t, offset, offset + m.length) ? m.replace(/\./g, ",") : m))
    .replace(SPACE_GROUPED_RE, joinSpaceGroups)
    .replace(ARABIC_DECIMAL_RE, ".");
}

const ALIAS_STOP_RE = new RegExp(ALIAS_STOP_PHRASES.join("|"), "gu");
const FUEL_STOP_RE = new RegExp(FUEL_STOP_PHRASES.join("|"), "gu");
const MAKE_STOP_RE = new RegExp(MAKE_STOP_PHRASES.join("|"), "gu");
/** `low` with every stop phrase blanked, one space per unit so positions stay. */
const blankPhrases = (low: string, re: RegExp): string => low.replace(re, (m) => " ".repeat(m.length));

const toNumber = (s: string): number => Number(normalizeDigits(s.replace(/,/g, "")));
const toInt = (s: string): number => parseInt(normalizeDigits(s), 10);
const isAscii = (s: string): boolean => /^[\x00-\x7F]*$/.test(s);

/**
 * A transmission the customer only tolerates is no requirement: "manual is ok", "auto or manual is fine",
 * "수동 변속기도 괜찮아요", "스틱도 됨". Blanked before the transmission table only.
 */
const TRANS_SPELLING = TRANS_ALIASES.map(([a]) => a)
  .sort((a, b) => b.length - a.length)
  .map((a) => (isAscii(a) ? `(?<![a-z0-9])${escapeRegExp(a)}(?![a-z0-9])` : escapeRegExp(a)))
  .join("|");
const TRANS_NOUN = String.raw`(?:\s*(?:변속기|미션|기어|transmission|gearbox|gear))?`;
const TRANS_OK = String.raw`(?:도\s*(?:괜찮|됨|돼|되)|\s+(?:(?:is|are|would\s+be|will\s+be)\s+)?(?:also\s+)?(?:ok(?:ay)?|fine|acceptable)(?![\p{L}\p{N}]))`;
const TRANS_OK_RE = new RegExp(
  String.raw`(?:${TRANS_SPELLING})(?:\s*(?:,|/|or|또는|이나|или)\s*(?:${TRANS_SPELLING}))*${TRANS_NOUN}${TRANS_OK}`,
  "gu",
);

interface Span {
  start: number;
  end: number;
}
const inside = (i: number, spans: readonly Span[]): boolean => spans.some((s) => i >= s.start && i < s.end);
const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;
/** `text` with each span blanked, one space per unit so positions stay. */
const blankSpans = (text: string, spans: readonly Span[]): string =>
  spans.reduce((t, s) => t.slice(0, s.start) + " ".repeat(Math.max(0, Math.min(s.end, t.length) - s.start)) + t.slice(s.end), text);

export interface ParseOptions {
  inquiry_id?: string;
  now?: string;
  currency?: string;
  overrides?: Partial<InquiryInput>;
  /**
   * The customer's names (messages/aliases.ts customerAliases: the stored name, the WhatsApp profile name, the Telegram
   * first name, last name and username): masked before a text leaves the CRM (the Claude parser). The rule parser,
   * which runs in the CRM, ignores them.
   */
  names?: readonly string[];
}

/** `<prefix>-<UTC yyyymmddHHMMSS>-<6 hex>`. */
export function newId(prefix: string): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return `${prefix}-${stamp}-${randomBytes(3).toString("hex")}`;
}

/** The text every table reads: contact details blanked, lower-cased, one unit per code point, digit groups filtered. */
const parserText = (text: string): string => normalizeNumberSeparators(toCodePointUnits(blankPii(text).toLowerCase()));

/**
 * The structured conditions of a text (colours, options, seats, accident - R3) as the rule parser reads them;
 * targeting uses it for inquiries stored without these fields.
 */
export function conditionsFromText(text: string | null | undefined): ReturnType<typeof readConditions> {
  return text ? readConditions(parserText(text)) : {};
}

/**
 * The generations a text names (차종·세대 scope, ./generations.ts), read the way the rule parser reads them: contact
 * details blanked, the model stop phrases blanked, the original casing for the code rules. The Claude parser uses it
 * too, so both read generation codes and names from the same table.
 */
export function generationsFromText(text: string, years: { year_min?: number | null; year_max?: number | null } = {}): GenerationReading["generations"] {
  return generationReading(text, years).generations;
}

/**
 * generationsFromText with the generation words the table cannot resolve and `codeModels`: the canonical models a
 * text names only as a generation code of another family ("7시리즈 G70" names the 7 Series G70, not the Genesis G70).
 */
export function generationReading(text: string, years: { year_min?: number | null; year_max?: number | null } = {}): GenerationReading & { codeModels: string[] } {
  const words = blankPhrases(parserText(text), ALIAS_STOP_RE);
  const cased = normalizeNumberSeparators(toCodePointUnits(blankPii(text)));
  const reading = readGenerationsDetailed(words, { cased, year_min: years.year_min ?? null, year_max: years.year_max ?? null });
  const kept = reading.codeSpans.length ? new Set(modelMatch(blankSpans(words, reading.codeSpans)).names) : null;
  return { ...reading, codeModels: kept ? modelMatch(words).names.filter((m) => !kept.has(m)) : [] };
}

export class RuleBasedInquiryParser {
  parse(text: string, customerId: string, opts: ParseOptions = {}): Inquiry {
    // contact details are blanked here only; data.text keeps the original
    const low = parserText(text);
    const currency = opts.currency ?? "KRW";
    // everyday words hiding a model or transmission alias (그레이, 굿모닝, 자동차, "god's grace") are blanked
    // for those two tables only, so 전기자동차 still reads as electric
    const words = blankPhrases(low, ALIAS_STOP_RE);
    let models = modelMatch(words);
    // the Hyundai group's other companies and 현대 = modern are no make (현대글로비스, 현대적인)
    const makeText = blankPhrases(low, MAKE_STOP_RE);
    const data: Record<string, unknown> = {
      inquiry_id: opts.inquiry_id ?? newId("Q"),
      customer_id: customerId,
      created_at: opts.now ?? new Date().toISOString(),
      text,
      source: "rules",
      currency,
      makes: matchAliases(makeText, MAKE_ALIASES),
      models: models.names,
      body_types: matchAliases(low, BODY_ALIASES),
      fuels: matchAliases(blankPhrases(low, FUEL_STOP_RE), FUEL_ALIASES),
      transmissions: matchAliases(blankPhrases(words, TRANS_OK_RE), TRANS_ALIASES),
    };
    const countries = matchAliases(low, COUNTRY_ALIASES);
    if (countries.length) data.destination_country = countries[0];

    // number tables first; a year is only read outside money / mileage / quantity spans, and an
    // amount never inside a mileage ("주행 3만 이하 예산 1800만원")
    const mileage = findMileage(low);
    const money = findMoney(low, mileage.map((m) => m.span));
    const qty = findQuantity(low);
    const amounts = [...money.map((m) => m.span), ...mileage.map((m) => m.span)];
    const taken = [...amounts, ...(qty ? [qty.span] : [])];
    const thisYear = new Date(data.created_at as string).getUTCFullYear();
    Object.assign(data, yearsFrom(low, findYears(low, taken, thisYear), amounts));
    Object.assign(data, budgetFrom(low, money, currency));
    if (mileage.length) data.mileage_max = Math.max(...mileage.map((m) => m.km));
    if (qty) data.quantity = qty.n;
    // colours, options, seats and the accident policy (R3): set only when the text names them
    Object.assign(data, readConditions(low));
    // the AAA hierarchy keys: generations (차종·세대), 신형 / 구형, 배기량, 최초등록, 국산 / 수입, 아무거나 - set only when named
    const cased = normalizeNumberSeparators(toCodePointUnits(blankPii(text)));
    const year = (k: string): number | null => (typeof data[k] === "number" ? (data[k] as number) : null);
    const reading = readGenerationsDetailed(words, { cased, year_min: year("year_min"), year_max: year("year_max") });
    const generations = reading.generations;
    // a generation code that is also a model name, read next to another family ("7시리즈 G70"), is no model
    if (reading.codeSpans.length) {
      models = modelMatch(blankSpans(words, reading.codeSpans));
      data.models = models.names;
    }
    Object.assign(data, hierarchyKeys(low, generations));
    // generation words the table cannot resolve ("1세대 카니발", "카니발 KA5"): kept for sales, never a silent whole family
    if (reading.unresolved.length) data.generations_unresolved = reading.unresolved;
    // a model named after its make that no alias or code resolves (R4), unless it is a generation code the table
    // resolved ("BMW E90") or an unresolved generation word: set only when found
    const resolved = new Set([...generations.flatMap((g) => [g.term, ...g.codes.map((c) => c.toLowerCase())]), ...reading.unresolved.flatMap((u) => u.split(" "))]);
    const unresolved = unresolvedModels(text, low, makeText, words, models.rest).filter((u) => !resolved.has(u));
    if (unresolved.length) data.models_unresolved = unresolved;
    // 아무거나 only when no vehicle is named (a class may be: "SUV 아무거나" is a class request)
    if (ANYTHING_RE.test(low) && !models.names.length && !(data.makes as string[]).length && !generations.length && !unresolved.length) data.intent = "anything";
    for (const [k, v] of Object.entries(opts.overrides ?? {})) if (v !== null && v !== undefined) data[k] = v;
    return Inquiry.parse(data);
  }
}

// ------------------------------------------------------------------ AAA hierarchy keys (AAA_SEARCH_CONTRACT §2)

/** 아무거나 / any car / 추천: no vehicle named (decided against the models in parse). */
const ANYTHING_RE =
  /아무거나|아무\s*(?:차|차량|모델|브랜드|거|것)(?:나|이나|든|라도|든지)?(?![가-힣])|추천|(?<![a-z])(?:any\s+(?:car|cars|vehicle|vehicles|model|models|make|brand)|anything|whatever|recommend\w*)(?![a-z])/u;
/**
 * 국산 / 수입: the C manufacturer_tier groups (a soft C value). 수입 alone is the verb "import", never a tier; before a
 * vehicle or class word it is ("수입차", "수입 SUV", "수입 승합", "수입 경차").
 */
const DOMESTIC_RE = /국산|국내\s*(?:브랜드|차)|(?<![a-z])(?:(?:domestic|korean)\s+(?:brands?|makes?)|domestic\s+(?:cars?|models?))(?![a-z])/u;
const IMPORT_RE = /수입\s*(?:차|차량|브랜드|모델|중고차|suv|세단|승합|화물|경차|쿠페|트럭|미니밴|밴|해치백|픽업|컨버터블|rv)|외제\s*차|외산\s*차|(?<![a-z])(?:imported|foreign)\s+(?:brands?|makes?|cars?|models?|vehicles?)(?![a-z])/u;
/** 배기량: "2,199cc", "2200cc", or a litre figure "2.2" / "2.0T" that is no amount, distance, count or tonnage. */
const CC_RE = /(?<![\d.,])(\d{1,2},\d{3}|\d{3,4})\s*cc(?![a-z])/u;
const LITRE_RE =
  /(?<![a-z\d.,$€₩])(\d)\.(\d)(?:\s*(?:l|리터|t|터보|turbo)(?![a-z가-힣]))?(?![\d.,%]|\s*(?:만|천|억|k(?![a-z])|m(?![a-z])|million|mil|배|년|월|km|키로|킬로|원|달러|\$|€|대|인승|seats?|판|톤|tons?|m3|㎥|%))/u;
/** 최초등록: "최초등록 2021년 3월", "최초 등록일 2021.03", "first registration 2021-03". */
const FIRST_REG_RE = /(?:최초\s*등록(?:일|일자)?|(?<![a-z])first[\s-]+regist(?:ered|ration)(?:\s+date)?)\s*[:은는이가]?\s*(\d{4}|\d{2})\s*(?:년|[.\-/])\s*(\d{1,2})(?!\d)/u;

/** The hierarchy keys of a text besides the model scope: each set only when named. */
function hierarchyKeys(low: string, generations: GenerationReading["generations"]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (generations.length) out.generations = generations;
  const pref = generationPref(low);
  if (pref) out.generation_pref = pref;
  const cc = CC_RE.exec(low);
  const litre = cc ? null : LITRE_RE.exec(low);
  const ccValue = cc ? toInt(cc[1]!.replace(/,/g, "")) : litre ? Number(litre[1]) * 1000 + Number(litre[2]) * 100 : null;
  if (ccValue !== null && ccValue >= 600 && ccValue <= 8000) out.displacement_cc = ccValue;
  const reg = FIRST_REG_RE.exec(low);
  if (reg) {
    const y = reg[1]!.length === 2 ? 2000 + toInt(reg[1]!) : toInt(reg[1]!);
    const m = toInt(reg[2]!);
    if (y >= 1980 && y <= 2100 && m >= 1 && m <= 12) out.first_registration = `${y}-${String(m).padStart(2, "0")}`;
  }
  const tiers = [...(DOMESTIC_RE.test(low) ? (["domestic"] as const) : []), ...(IMPORT_RE.test(low) ? (["import"] as const) : [])];
  if (tiers.length) out.tiers = tiers;
  return out;
}

const CYRILLIC_RE = /\p{Script=Cyrillic}/u;

/**
 * An alias as a pattern: ASCII ones as whole words, Cyrillic ones never inside a word ("экспортер" holds no
 * портер), and a mixed one that starts with a Latin letter or digit never after one ("gls클래스" holds no
 * s클래스, "x5시리즈" no 5시리즈).
 */
function aliasPattern(alias: string): RegExp {
  if (isAscii(alias)) return new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])`, "g");
  if (CYRILLIC_RE.test(alias)) return new RegExp(`(?<!\\p{Script=Cyrillic})${escapeRegExp(alias)}`, "gu");
  if (/^[a-z0-9]/u.test(alias)) return new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}`, "g");
  return new RegExp(escapeRegExp(alias), "g");
}

type AliasTable = ReadonlyArray<readonly [string, string]>;
/** Each table's patterns, longest alias first (ties keep the table order), compiled once per table. */
const compiled = new WeakMap<AliasTable, ReadonlyArray<readonly [RegExp, string]>>();

function compile(aliases: AliasTable): ReadonlyArray<readonly [RegExp, string]> {
  let c = compiled.get(aliases);
  if (!c) {
    c = aliases
      .map((a, i) => [a, i] as const)
      .sort((x, y) => y[0][0].length - x[0][0].length || x[1] - y[1])
      .map(([[alias, canon]]) => [aliasPattern(alias), canon] as const);
    compiled.set(aliases, c);
  }
  return c;
}

interface Found {
  /** canonical -> first position */
  first: Map<string, number>;
  /** the text with every match blanked, one space per unit */
  rest: string;
}

const note = (first: Map<string, number>, canon: string, at: number): void => {
  if (!first.has(canon) || at < first.get(canon)!) first.set(canon, at);
};
const ordered = (first: ReadonlyMap<string, number>): string[] => [...first.keys()].sort((a, b) => first.get(a)! - first.get(b)!);

function aliasMatch(low: string, aliases: AliasTable): Found {
  const first = new Map<string, number>();
  let rest = low;
  for (const [re, canon] of compile(aliases)) {
    rest = rest.replace(re, (m: string, offset: number) => {
      note(first, canon, offset);
      return " ".repeat(m.length);
    });
  }
  return { first, rest };
}

/**
 * Canonical values mentioned in `low`, ordered by first appearance. Longer aliases are tried first
 * and their matches blanked, so a short Korean alias never matches inside a longer name
 * (레이 inside 트레일블레이저, 르노 inside 르노삼성). Cyrillic aliases keep their inflected endings
 * ("Портера") but never start inside another word.
 */
export function matchAliases(low: string, aliases: AliasTable): string[] {
  return ordered(aliasMatch(low, aliases).first);
}

const CODE_RES: ReadonlyArray<readonly [RegExp, (m: RegExpExecArray) => string]> = MODEL_CODES.map(([src, canon]) => [new RegExp(src, "gu"), canon] as const);

/**
 * Models in `low`: the model aliases, then the model codes on what is left (520d -> 5 series, C200 ->
 * c-class, ES300h -> es), ordered by first appearance; `rest` is `low` with both blanked.
 */
export function modelMatch(low: string): { names: string[]; rest: string } {
  const { first, rest: afterAliases } = aliasMatch(low, MODEL_ALIASES);
  let rest = afterAliases;
  for (const [re, canon] of CODE_RES) {
    for (const m of rest.matchAll(re)) note(first, canon(m), m.index);
    rest = rest.replace(re, (m: string) => " ".repeat(m.length));
  }
  return { names: ordered(first), rest };
}

/** Canonical models of a lower-cased text (aliases and codes). */
export const matchModels = (low: string): string[] => modelMatch(low).names;

/**
 * Words that never name a model right after a make: generic vehicle, body, trade and condition words, form
 * labels ("Brand: Hyundai\nFuel: Diesel"), greetings, trims and units. Fuels, bodies, transmissions, colours,
 * options, countries and makes come from their tables.
 */
const EN_NEUTRAL = new Set(
  (
    "a an the and or nor not no yes ok okay for of in on at to from with without by about under over above below up down between within around approx " +
    "i we you he she they it me us my our your their this that these those is are was were be been am do does did can could would will shall should may might must " +
    "have has had get got send show give find buy buying purchase order need needs needed want wants wanted looking look search searching interested " +
    "please pls plz kindly thanks thank thx regards best dear sir sirs madam mr mrs ms hello hi hey team friend brother bro boss greetings salam " +
    "car cars vehicle vehicles auto autos motor motors company co ltd llc inc corp group trading sales export exports exporter import auction auctions dealer " +
    "stock list photos photo pictures picture pics video details detail info information quote quotation offer deal unit units pcs piece pieces lot lots " +
    "used second hand secondhand good great best nice cheap cheaper cheapest low lower high higher same similar like any all other others another some few many " +
    "more less most only also too very just even still new newer newest old older latest recent condition excellent original genuine clean free accident " +
    "full fully loaded option options model models make makes brand brands series class type version generation gen facelift shape body engine turbo " +
    "year years yr yrs price prices budget cost fob cif cfr shipping ship port container roro mileage km kms miles mile " +
    "transmission gearbox gear drive steering left right lhd rhd seat seats seater seaters door doors color colour colors colours leather camera " +
    "korea korean seoul busan incheon japan japanese china chinese germany german europe european usa american africa " +
    "today tomorrow asap urgent urgently now soon ready available month months week weeks day days " +
    "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec " +
    "monday tuesday wednesday thursday friday saturday sunday " +
    "premium luxury limited sport sports standard base basic top plus special edition signature exclusive prestige platinum noblesse inspiration " +
    "calligraphy modern smart style deluxe grand gl gls glx gx lx ex se le xle sx lt ltz ls es gt gti sel tdi crdi vgt cvvt gdi mpi dohc sohc vvt tci awd fwd rwd 4wd 2wd " +
    "bus minibus mini cargo wagon taxi individual sale fuel quantity qty destination rear backup brand country location city address name phone email " +
    "contact message note notes comment comments payment delivery request requirement requirements spec specs specification"
  ).split(" "),
);

/** The same kinds of words in Spanish, Portuguese and French ("Busco Hyundai Usado", "Toyota Camioneta", "Kia Occasion"); accented ones never count. */
const ES_FR_NEUTRAL = new Set(
  (
    "usado usada usados usadas nuevo nueva nuevos seminuevo busco buscamos buscando necesito necesitamos quiero queremos compro comprar compra venta vendo " +
    "precio precios ano anos modelo modelos marca marcas camioneta camionetas carro carros coche coches vehiculo vehiculos furgon furgoneta camion camiones " +
    "automatico automatica mecanico mecanica cabina doble simple hola gracias saludos favor para con sin del los las una barato baratos economico " +
    "carrinho caminhonete obrigado " +
    "occasion occasions neuf neuve voiture voitures vehicule vehicules cherche recherche besoin achat acheter prix annee modele marque essence gazole " +
    "camionnette fourgon utilitaire bonjour merci salut pour avec sans des une cher"
  ).split(" "),
);

/** Cities and ports buyers name next to a make ("Hyundai or Kia, Lagos port") that the country table leaves out. */
const PLACE_NEUTRAL = new Set(
  (
    "lagos apapa tema accra lome douala dakar abidjan conakry freetown monrovia luanda maputo durban dar zanzibar djibouti mogadishu aden salalah sohar " +
    "basra baghdad erbil amman beirut damascus aleppo riyadh doha muscat manama sharjah ajman abu dhabi jebel ali tripoli benghazi misrata alexandria cairo " +
    "tunis algiers casablanca khartoum kampala kigali nairobi abuja kano addis ababa tashkent samarkand osh dushanbe ashgabat baku tbilisi poti batumi " +
    "yerevan moscow novosibirsk santiago valparaiso lima callao asuncion quito guayaquil bogota cartagena buenaventura manzanillo panama colon santo " +
    "domingo kingston manila hanoi saigon yangon phnom penh karachi chittagong colombo mersin odessa"
  ).split(" "),
);

/** Korean words and word endings that never name a model right after a make. */
const KO_NEUTRAL = new Set(
  (
    "차 차량 차들 자동차 중고차 중고 신차 새차 신형 구형 최신 최신형 모델 모델명 차종 브랜드 계열 제품 회사 메이커 제조사 국산 국산차 수입차 외제차 " +
    "아무거나 아무 상관없이 상관없음 상관 무관 위주 전체 전부 모두 모든 다른 기타 또는 혹은 및 그리고 수출 수출용 수입 구매 구입 매입 판매 " +
    "문의 견적 가격 예산 시세 연식 년식 년형 연형 주행 주행거리 키로 무사고 사고 완전무사고 정도 이상 이하 미만 이내 부터 까지 대 대수 인승 " +
    "승용 승용차 승합 승합차 화물 화물차 트럭 버스 밴 경차 소형 중형 대형 준중형 준대형 고급 럭셔리 풀옵션 풀옵 옵션 기본 기본형 색상 컬러 상태 " +
    "좋은 깨끗한 저렴한 싼 급매 매물 리스트 목록 사진 안녕하세요 감사합니다 사장님 부탁 부탁드립니다 추천 등 등등 쪽 것 거 꺼 렌트 렌터카 렌트카 리스 " +
    "법인 개인 택시 영업용 자가용 장애인 관용 그룹 모터스 정품 순정 신품 필요 혹시 지금 바로 빨리 급히 오늘 내일 이번 다음 대략 약 최대 최소 수준 " +
    "신규 재고 이름 종류 최근 요즘 인기 비슷한 같은 동급 급 라인 라인업 시리즈 클래스 패밀리 사륜 이륜 전륜 후륜 디젤차 가솔린차 하이브리드차 전기차 " +
    "더뉴 올뉴 디올뉴 그랜드 풀체인지 페이스리프트 냉동탑 냉장탑 냉동 냉장 탑차 내장탑 윙바디 카고 덤프 캠핑카 캠핑 특장 특장차 장축 초장축 슈퍼캡 더블캡 킹캡 " +
    "파워게이트 리프트 크레인 경매 딜러"
  ).split(" "),
);
const KO_PARTICLE_RE = /(?:에서|으로|이랑|이나|까지|부터|처럼|한테|에게|은|는|이|가|을|를|의|에|로|도|만|나|랑|와|과|요|급|쪽)$/u;
const KO_VERB_RE = /(?:다|요|까|죠|해|함|됨|임|음|고|서|면|며|게|지만|봐|줘|냐)$|^(?:있|없)/u;
/** A Hangul word without its particles, however many ("쌍용으로" -> "쌍용", "에서는" -> ""). */
const withoutParticles = (word: string): string => {
  let w = word;
  for (let next = w.replace(KO_PARTICLE_RE, ""); next !== w; next = w.replace(KO_PARTICLE_RE, "")) w = next;
  return w;
};
const RU_NEUTRAL = new Set(
  (
    "нужен нужна нужно нужны ищу ищем куплю купим купить срочно продажа продаю авто машина машину машины автомобиль модель модели год года лет пробег цена " +
    "бюджет привет здравствуйте добрый день спасибо пожалуйста или и в на с до от для по без под из во со за при через корея кореи корейский также тоже " +
    "любой любую любая новый новая бу седан седаны кроссовер кроссоверы внедорожник внедорожники минивэн минивен хэтчбек универсал пикап грузовик автобус " +
    "микроавтобус такси цвет москва москвы москву владивосток владивостока хабаровск новосибирск душанбе астана самарканд"
  ).split(" "),
);
/** Tables whose words say something else than a model (a fuel, a colour, a country …). */
const NEUTRAL_TABLES: readonly AliasTable[] = [FUEL_ALIASES, BODY_ALIASES, TRANS_ALIASES, COLOR_ALIASES, OPTION_ALIASES, COUNTRY_ALIASES, MAKE_ALIASES, COLOR_FINISHES.map((f) => [f, f] as const)];
/** Letters after the digits of a code-like token that make it an amount, a distance, a count or an engine size ("9000usd", "2cars", "7pax", "40ft"). */
const UNIT_SUFFIX_RE =
  /^(?:k|km|kms|kw|kwh|cc|l|lt|t|mm|cm|m|mi|y|yr|yrs|yo|am|pm|st|nd|rd|th|wd|dr|door|x|at|mt|cvt|v|in|inch|seat|pc|pcs|mil|kg|ton|tons|hp|ps|min|hr|hrs|gb|mb|usd|eur|krw|won|car|cars|unit|units|pax|ft|day|days)$/;
/** Units only right after the digits ("40hc", "40hq", "24h"): after letters they end a model code ("HS250h"). */
const BARE_UNIT_SUFFIX_RE = /^(?:h|hc|hq)$/;
/** A code-like token: up to three letters, one to four digits, up to four letters ("520d", "e90", "l200", "cx5"). */
const CODE_RE = /^(?<pre>[a-z]{0,3})(?<num>\d{1,4})(?<suf>[a-z]{0,4})$/;
const TOKEN_RE = /[\p{L}\p{N}]+(?:[-.'][\p{L}\p{N}]+)*/gu;

/**
 * The model name a word right after a make would be, or null when the word is no model name: a code
 * (CODE_RE) that is not an amount, a distance, a count ("x5" = five units), a quarter, an engine or a grade;
 * a capitalised Latin or Cyrillic word; or a Hangul word (particles dropped) - never one that is a number, a
 * unit, a fuel, a body, a year, a currency, a colour, an option, a greeting or a stop word.
 */
function modelLike(token: string, capitalised: boolean): string | null {
  const t = normalizeDigits(token);
  if (/^[\d.,'-]+$/.test(t)) return null; // years, prices, mileages, seats
  if (NEUTRAL_TABLES.some((table) => matchAliases(t, table).length)) return null;
  if (/\p{Script=Hangul}/u.test(t)) {
    if (/\p{N}/u.test(t) || !/^\p{Script=Hangul}+$/u.test(t)) return null; // 19년식, 3천, 7인승, 2대
    if (!withoutParticles(t)) return null; // a particle only: 으로, 이랑
    const word = t.length > 2 ? t.replace(KO_PARTICLE_RE, "") : t;
    if (word.length < 2 || KO_VERB_RE.test(t) || KO_NEUTRAL.has(t) || KO_NEUTRAL.has(word) || t.endsWith("차")) return null;
    return [...KO_NEUTRAL].some((w) => w.length > 1 && t.includes(w)) ? null : word;
  }
  const code = CODE_RE.exec(t.replace(/[-.']/g, ""));
  if (code) {
    const { pre, suf } = code.groups!;
    if (UNIT_SUFFIX_RE.test(suf!) || (!pre && BARE_UNIT_SUFFIX_RE.test(suf!)) || (pre === "x" && !suf) || /^q[1-4]$|^v(?:6|8|10|12)$|^a1$|^\d+x$/.test(t)) return null;
    return t;
  }
  if (/\p{N}/u.test(t) || !capitalised || t.length < 2) return null;
  if (/^[a-z][a-z'-]*$/.test(t)) return EN_NEUTRAL.has(t) || ES_FR_NEUTRAL.has(t) || PLACE_NEUTRAL.has(t) ? null : t;
  if (/^\p{Script=Cyrillic}+$/u.test(t)) return RU_NEUTRAL.has(t) ? null : t;
  return null;
}

/** Labels a form puts before the model ("Make: Toyota\nModel: Hiace"). */
const MODEL_LABELS = new Set(["model", "modelo", "modele", "модель", "모델", "모델명", "차종"]);
/** Sign-offs: what follows them is a name, never the make's model ("Hyundai, thanks Ahmed"). */
const SIGN_OFFS = new Set(["thanks", "thank", "thx", "regards", "cheers", "sincerely", "best", "kind", "спасибо", "gracias", "saludos", "merci", "cordialement", "obrigado"]);
const LINE_BREAK_RE = /[\n\r\u2028\u2029]/u;
/**
 * Whether the text between two words of a make's phrase ends it (`before`: the phrase's previous word, null
 * right after the make): a line break or punctuation ("Hyundai. Thanks Omar", "Brand: Hyundai\nFuel: Diesel") -
 * spaces, hyphens, quotes and brackets do not, nor a comma or colon right after the make ("Toyota, Hiace") or
 * what a form puts around its model label ("Make: Toyota\nModel: Hiace", "Make: Toyota, Model - Hiace").
 */
function phraseBreak(gap: string, before: string | null, word: string): boolean {
  const marks = gap.replace(/[\s"'“”‘’«»()[\]-]/gu, "");
  if (before !== null && MODEL_LABELS.has(before)) return /[^:]/u.test(marks);
  if (MODEL_LABELS.has(word)) return /[^,;/|]/u.test(marks);
  if (LINE_BREAK_RE.test(gap)) return true;
  return before === null ? /[^,:]/u.test(marks) : marks !== "";
}

/**
 * Model names the CRM cannot resolve (R4): after each make, the next two words of its phrase - unless one of
 * them is a model the alias or code tables resolved ("BMW F10 520d") or another make - are read with
 * modelLike, and the first model-like one is kept ("BMW E90", "현대 갤로퍼", "Mitsubishi Delica"). A make glued
 * to the next word ("기아스팅어") reads the rest of the word first; a make glued to a particle only ("쌍용으로",
 * "폭스바겐이랑") ends there. Punctuation, a line break or a sign-off ends the phrase (phraseBreak). `makeText` is
 * `low` with the make stop phrases blanked, `words` `low` with the alias stop phrases blanked, `rest` `words` with
 * the model aliases and codes blanked.
 * Conservative by design: a Latin word counts only capitalised, so "Kia please" or "toyota for export" stays
 * quiet; "BMW 2019 under 20000", "Hyundai 4WD diesel", "Kia LPG 15k", "Benz white 7 seats" find nothing.
 */
function unresolvedModels(text: string, low: string, makeText: string, words: string, rest: string): string[] {
  const makes = aliasMatch(makeText, MAKE_ALIASES).rest;
  // the original casing, position for position (a lower-casing that changes the length reads nothing as capitalised)
  const cased = normalizeNumberSeparators(toCodePointUnits(blankPii(text)));
  const capital = (at: number): boolean => cased.length === low.length && /\p{Lu}/u.test(cased[at] ?? "");
  const isMake = (from: number, to: number): boolean => makes.slice(from, to).trim() !== makeText.slice(from, to).trim();
  const resolved = (from: number, to: number): boolean => rest.slice(from, to) !== words.slice(from, to);
  const tokens = [...low.matchAll(TOKEN_RE)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  const out: string[] = [];
  for (let i = 0; i < low.length; i++) {
    // the end of each make match: blanked in `makes`, kept in `makeText`
    if (!(makes[i] === " " && makeText[i] !== " " && (i + 1 >= low.length || makes[i + 1] !== " " || makeText[i + 1] === " "))) continue;
    const end = i + 1;
    const window: Array<{ start: number; end: number }> = [];
    const glued = tokens.find((t) => t.start < end && t.end > end);
    if (glued && !withoutParticles(low.slice(end, glued.end))) continue; // 쌍용으로, 폭스바겐이랑
    if (glued) window.push({ start: end, end: glued.end });
    for (const t of tokens) if (t.start >= end && window.length < 2) window.push(t);
    let from = end;
    let before: string | null = null;
    for (const w of window) {
      const word = low.slice(w.start, w.end);
      if (phraseBreak(low.slice(from, w.start), before, word) || SIGN_OFFS.has(word)) break;
      [from, before] = [w.end, word];
      if (resolved(w.start, w.end) || isMake(w.start, w.end)) break;
      const name = modelLike(word, capital(w.start));
      if (name) {
        if (!window.some((x) => resolved(x.start, x.end))) out.push(name);
        break;
      }
    }
  }
  return [...new Set(out)];
}

interface Money {
  amount: number;
  /** null: a k / m / million amount without a currency sign or word; withCurrency decides. */
  currency: string | null;
  index: number;
  span: Span;
  /** Amounts of one range ("$10,000-15,000", "2000~3000만원") share an id. */
  range: number;
  /** "4천만원대" (taken at the top of the band) and "3천 초반": a price band, always a maximum. */
  band?: boolean;
}

/** Range joiners: "2000-3000만원", "2000~3000만원", "$10,000 to 15,000". */
const RANGE = String.raw`(?:-|~|\u2013|\u2014|to|에서)`;
const BARE = String.raw`(?<![${D}${IN_NUMBER}])(${D}{1,3}(?:,${D}{3})+|${D}+(?:\.${D}+)?)`;
/** A bare number right before a range joiner at the end of the text: the lower bound of "2000-3000만원". */
const RANGE_BEFORE_RE = new RegExp(String.raw`${BARE}${S}*${RANGE}${S}*$`, "u");
/**
 * A bare number (no unit, no currency) right after a range joiner: the upper bound of "$10,000-15,000".
 * Punctuation and ordinary words may follow ("$10,000-15,000, Sonata 2018"); a unit may not.
 */
const RANGE_AFTER_RE = new RegExp(
  String.raw`^${S}*${RANGE}${S}*${BARE}(?![${D}]|[${IN_NUMBER}]${D}|${S}*(?:억|천만|천|만|원|달러|км|킬로|키로|대|${alt("km", "kilomet")}|` +
    String.raw`(?:${alt("million", "mil", "m", "k", "won", "usd", "krw", "dollars", "dollar", "euros", "euro", "eur", "miles", "mile")})${NOT_AZ}))`,
  "u",
);
/** Only a joiner between two amounts: "10k to 12k usd", "$10k-15k" are one range. */
const RANGE_GAP_RE = new RegExp(String.raw`^${S}*${RANGE}${S}*$`, "u");
/** What follows a year: "1500만원 - 2019 model", "- 2019년식", "- 2019+". */
const YEAR_NEXT_RE = new RegExp(String.raw`^${S}*(?:년|[${LOWER_AZ_I}+])`, "u");
/** "예산 2500", "가격 2500 이하": a bare number right after 예산 / 가격 counts 만원 (English "budget 9500" does not). */
const BUDGET_WORD_BEFORE_RE = new RegExp(String.raw`(?:예산|가격)${S}*$`, "u");
const TRAILING_SPACE_RE = new RegExp(`${S}+$`, "u");
/** "Euro 5", "Euro-6", "Euro IV": an emission standard, not euros ("County 2015 Euro 5"). */
const EMISSION_AFTER_RE = new RegExp(String.raw`^(?:${S}|-)*(?:[1-6](?!${D})|(?:${alt("vi", "iv", "v", "iii", "ii")})${NOT_AZ})`, "u");

/**
 * Korean amounts written in parts, which MONEY_RE reads only piece by piece: "1억2천", "1억 5000만원",
 * "2천5백", "3천". Below 억 the 천 and 백 count 만, the way prices are spoken (3천 = 3천만원,
 * 2천5백 = 2500만원). A 천 right after 만, 억 or a currency sign belongs to that number ("1만5천 달러").
 */
const KO_AMOUNT_RE = new RegExp(
  String.raw`(?<![${D}${IN_NUMBER}]|[만억$€₩]${S}*)(?:(?<eok>${D}+)${S}*억${S}*)?` +
    String.raw`(?:(?<cheon>${D})천(?:${S}*(?<baek>${D})백)?|(?<man>${D}{1,4})(?=${S}*만))(?<man_unit>${S}*만(?:${S}*원)?)?`,
  "gu",
);
/** After a Korean amount: won, another currency, a distance or cc means the number itself (3천원, 3천달러, 2천cc). */
const KO_LITERAL_AFTER_RE = new RegExp(
  String.raw`^${S}*(?:원|달러|[$€₩]|км|킬로|키로|씨씨|долл|${alt("cc", "kilomet")}|` +
    String.raw`(?:${alt("km", "usd", "euros", "euro", "eur", "dollars", "dollar", "won", "krw", "miles", "mile")})${NOT_AZ})`,
  "u",
);

/** "3천 초반", "3000만원 초반": the low end of a band, read as its round number and always a maximum. */
const EARLY_BAND_RE = new RegExp(String.raw`^${S}*초반`, "u");

/** Top of a price band at the precision of its last non-zero digit: 4천만원대 -> 49,999,999, 1500만원대 -> 15,999,999. */
function bandTop(num: string, mult: number): number {
  const digits = normalizeDigits(num.replace(/,/g, ""));
  if (!/^\d+$/.test(digits)) return Number(digits) * mult; // "1.5천만원대": no band precision
  const zeros = digits.length - digits.replace(/0+$/, "").length;
  return (Number(digits) + 10 ** zeros) * mult - 1;
}

/** Korean compound amounts (KO_AMOUNT_RE), all in won. */
function findKoreanAmounts(low: string, mileage: readonly Span[]): Money[] {
  const out: Money[] = [];
  for (const m of low.matchAll(KO_AMOUNT_RE)) {
    const g = m.groups!;
    if (g.man && !g.eok) continue; // "5000만원": MONEY_RE's, with its ranges
    const span = { start: m.index, end: m.index + m[0].length };
    const rest = low.slice(span.end);
    if (mileage.some((s) => overlaps(s, span)) || KO_LITERAL_AFTER_RE.test(rest)) continue; // "주행 3천", 3천원, 3천달러, 2천cc
    const manwon = toInt(g.eok ?? "0") * 10_000 + toInt(g.cheon ?? "0") * 1000 + toInt(g.baek ?? "0") * 100 + toInt(g.man ?? "0");
    if (!(manwon > 0)) continue;
    const top = rest.startsWith("대"); // "4천만원대", "2천대"
    const band = top || EARLY_BAND_RE.test(rest); // "3천 초반"
    out.push({ amount: top ? bandTop(String(manwon), 10_000) : manwon * 10_000, currency: "KRW", index: span.start, span, range: out.length, band });
  }
  return out;
}

/**
 * Money table: amounts with a currency or a money unit (만·억·k·million …), Korean compound amounts
 * ("1억2천", "3천") and a bare number after 예산 / 가격. A number the mileage table read ("주행 3만",
 * "100k miles") is no amount. 만, 억 and 원 are won; a k / m / million amount without a currency sign or
 * word keeps currency null for withCurrency.
 */
function findMoney(low: string, mileage: readonly Span[]): Money[] {
  const out = findKoreanAmounts(low, mileage);
  const korean = out.map((m) => m.span);
  let range = out.length;
  for (const m of low.matchAll(MONEY_RE)) {
    const [numAt, numEnd] = m.indices!.groups!.num!;
    if (inside(numAt, mileage) || inside(numAt, korean)) continue;
    const g = m.groups ?? {};
    const unit = (g.unit ?? "").toLowerCase();
    const curPre = (g.cur_pre ?? "").toLowerCase();
    const curPost = (g.cur_post ?? "").toLowerCase();
    const krwUnit = ["억", "천만", "만"].includes(unit) || curPost === "만원";
    const bare = !(curPre || curPost || unit) && /^\p{Nd}{3,5}$/u.test(g.num!) && !FULL_YEAR.test(g.num!) && BUDGET_WORD_BEFORE_RE.test(low.slice(0, numAt));
    if (!(curPre || curPost || bare || ["억", "천만", "만", "million", "mil", "k"].includes(unit))) continue;
    // "2019 k5": a year, not 2019 thousand; "2000만" is money, but "2019만" (only 2019) stays a year
    const roundManwon = krwUnit && m.indices!.groups!.unit?.[0] === numEnd && toNumber(g.num!) % 100 === 0;
    if (FULL_YEAR.test(g.num!) && !(curPre || curPost || roundManwon)) continue;
    const end = m.index + m[0].length;
    if (curPost === "원" && !unit && !curPre && /^[하해한할함했합]/u.test(low.slice(end))) continue; // "아이오닉5 원합니다": 원하다, not won
    const tail = pyStrip(low.slice(end, end + 4));
    if (["km", "킬", "키", "kilo"].some((p) => tail.startsWith(p))) continue; // mileage table
    if (FULL_YEAR.test(g.num!) && ["eur", "euro", "euros"].includes(curPost) && EMISSION_AFTER_RE.test(low.slice(end))) continue; // a model year
    const num = toNumber(g.num!);
    const marked = markCurrency(curPre) ?? markCurrency(curPost);
    const currency = marked ?? (krwUnit || bare ? "KRW" : null);
    let mult = 1.0;
    if (unit === "억") mult = 100_000_000;
    else if (unit === "천만") mult = 10_000_000;
    else if (unit === "천") mult = 1_000;
    else if (unit === "만" || curPost === "만원" || bare) mult = 10_000;
    else if (["million", "mil", "m"].includes(unit)) mult = 1_000_000;
    else if (unit === "k") mult = 1_000;
    if (curPost === "만원" && unit === "만") mult = 10_000;
    const amount = num * mult;
    if (!(amount > 0)) continue; // a zero budget is never meant
    // a won amount under 100,000 without 만 / 천만 / 억 is no car budget ("5원", "50k won"), nor a dollar
    // or euro amount under 100 ("Euro 5")
    if (marked === "KRW" ? amount < 100_000 && !krwUnit : marked !== null && amount < 100) continue;
    const next = low.slice(m.index + m[0].replace(TRAILING_SPACE_RE, "").length);
    const top = currency === "KRW" && krwUnit && next.startsWith("대");
    const band = top || (currency === "KRW" && krwUnit && EARLY_BAND_RE.test(next));
    out.push({ amount: top ? bandTop(g.num!, mult) : amount, currency, index: m.index, span: { start: m.index, end }, range, band });
    // a range shares one unit: the bare bound takes this amount's unit and currency (bounds must ascend)
    const before = RANGE_BEFORE_RE.exec(low.slice(0, m.index));
    if (before) {
      const lo = toNumber(before[1]!);
      const span = { start: before.index, end: m.index };
      // "$8,000 to $12,000": the 8,000 is already an amount of its own
      if (lo > 0 && lo <= num && !out.some((o) => overlaps(o.span, span))) out.push({ amount: lo * mult, currency, index: before.index, span, range });
    }
    const after = RANGE_AFTER_RE.exec(low.slice(end));
    if (after) {
      const hi = toNumber(after[1]!);
      const year = FULL_YEAR.test(after[1]!) && YEAR_NEXT_RE.test(low.slice(end + after[0].length));
      if (hi >= num && !year) out.push({ amount: hi * mult, currency, index: end, span: { start: end, end: end + after[0].length }, range });
    }
    range += 1;
  }
  return out.sort((a, b) => a.index - b.index).filter((m, i, all) => i === 0 || m.index !== all[i - 1]!.index);
}

/** Rough KRW per unit, only to tell a car budget from a misread - never to price anything. */
const ROUGH_KRW: Readonly<Record<string, number>> = { KRW: 1, USD: 1350, EUR: 1480 };

/**
 * The budget amounts, each with a currency. A k / m / million amount without a currency sign or word
 * takes the currency of the amount it shares a range with ("$10k-15k", "10k to 12k usd"); beside
 * another amount that names its currency it is not a budget ("under 100k, budget $8,000"). Alone it
 * takes the customer's quote currency, never KRW ("budget 15k" is not 15,000 won), and only as a
 * plausible car price (₩1,000,000-₩1,000,000,000); otherwise it is dropped and X2 gets no price filter.
 */
function withCurrency(low: string, money: readonly Money[], quoteCurrency: string): Money[] {
  const range = money.map((m) => m.range);
  for (let i = 1; i < money.length; i++) if (RANGE_GAP_RE.test(low.slice(money[i - 1]!.span.end, money[i]!.span.start))) range[i] = range[i - 1]!;
  const named = new Map<number, string>();
  money.forEach((m, i) => m.currency && !named.has(range[i]!) && named.set(range[i]!, m.currency));
  const fallback = quoteCurrency.toUpperCase();
  return money.flatMap((m, i): Money[] => {
    const currency = m.currency ?? named.get(range[i]!);
    if (currency) return [{ ...m, currency }];
    if (named.size || fallback === "KRW") return [];
    const krw = m.amount * (ROUGH_KRW[fallback] ?? Number.NaN);
    return krw >= 1_000_000 && krw <= 1_000_000_000 ? [{ ...m, currency: fallback }] : [];
  });
}

const MILE_KM = 1.609344;
/** Unit multiplier of a mileage number (만 · 천 · k · тыс). */
const mileageUnit = (unit: string): number => (unit === "만" ? 10_000 : unit === "천" || unit === "k" || unit.startsWith("тыс") ? 1_000 : 1);

/**
 * Mileage table: numbers followed by km / км / 킬로 / 키로 / kilometres / miles (만, k and тыс multiply,
 * miles become km), then numbers right after a mileage cue word ("주행 3만 이하", "mileage under 100k").
 */
function findMileage(low: string): Array<{ km: number; span: Span }> {
  const out: Array<{ km: number; span: Span }> = [];
  for (const m of low.matchAll(MILEAGE_RE)) {
    let km = toNumber(m.groups!.num!) * mileageUnit((m.groups!.unit ?? "").toLowerCase());
    if (m.groups!.miles) km = Math.round(km * MILE_KM);
    if (km > 0) out.push({ km, span: { start: m.index, end: m.index + m[0].length } });
  }
  const cueEnds = [...low.matchAll(MILEAGE_CUE_RE)].map((c) => c.index + c[0].length);
  const withUnit = out.map((m) => m.span);
  for (const m of low.matchAll(CUE_NUM_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (inside(start, withUnit)) continue;
    // the nearest cue, at most 20 code points back, with no other number or money word in between
    const cue = cueEnds.filter((e) => e <= start).at(-1);
    if (cue === undefined || start - cue > 20) continue;
    const between = low.slice(cue, start);
    if (/\p{Nd}/u.test(between) || BUDGET_CUE_RE.test(between)) continue;
    const unit = (m.groups!.unit ?? "").toLowerCase();
    if (unit === "천만" || MONEY_AFTER_RE.test(low.slice(end))) continue;
    if (!unit && FULL_YEAR.test(m.groups!.num!)) continue; // "low mileage 2019 Sorento": a year
    const km = toNumber(m.groups!.num!) * mileageUnit(unit);
    // under 1,000 km is no mileage limit but a misread ("low mileage 2.0 diesel", "run 2 cars"), and over
    // 1,000,000 km it is a 만 amount written without 원 ("주행 적은 차 2500만 이하" is a budget)
    if (km >= 1_000 && km <= 1_000_000) out.push({ km, span: { start, end } });
  }
  return out;
}

/** Quantity table: 1-3 digits followed by 대 / units / cars / vehicles / pcs. */
function findQuantity(low: string): { n: number; span: Span } | null {
  const m = QTY_RE.exec(low);
  return m ? { n: toInt(m[1]!), span: { start: m.index, end: m.index + m[0].length } } : null;
}

/**
 * Two digits that do not start inside another number: "２０１９년식" and "1,21년식" hold no "19" / "21".
 * Only ASCII digits, like the 19 / 20 of a full year.
 */
const YY = String.raw`(?<!${D}|${D}[${IN_NUMBER}])(?<yy>[0-9]{2})(?!${D})`;
/** Dealer model years: "22년식", "'21년형". */
const YY_MODEL_RE = new RegExp(String.raw`${YY}(?=${S}*년[식형])`, "gu");
/** A lower bound in bare years: "21년 이후", "20년 이상", "19년부터", "19년~". */
const YY_FROM_RE = new RegExp(String.raw`${YY}${S}*년(?=${S}*(?:이후|이상|부터|[~\uff5e]))`, "gu");
/** "19~21년식", "2019~21년식", "19년~21년": both ends; a 19xx / 20xx start is the year table's own. */
const YY_RANGE_RE = new RegExp(
  String.raw`(?<!${D}|${D}[${IN_NUMBER}])(?<from>(?:19|20)${D}{2}|[0-9]{2})(?!${D})${S}*(?:년[식형]?)?${S}*[-~\u2013\u2014\uff5e]${S}*` +
    String.raw`(?<to>[0-9]{2})(?!${D})${S}*년(?<model>[식형])?`,
  "gud",
);
/** "'21 Sorento", "’19 Tucson": an apostrophe year. */
const YY_APOSTROPHE_RE = new RegExp(String.raw`(?<!${D})['\u2018\u2019](?<yy>[0-9]{2})(?![${D}]|[${IN_NUMBER}]${D})`, "gu");
/**
 * A bare "N년" of vehicle age or of the sender's business, never a model year: "차령 10년", "10년 이하 / 이내 /
 * 미만", "10~15년 된", "15년 이상 된", "20년 이상 경력", "10년 이상 거래한 업체", "15년 이상 해온", "19년부터 수출".
 */
const AGE_BEFORE_RE = new RegExp(String.raw`차령${S}*$`, "u");
const AGE_AFTER_RE = new RegExp(
  String.raw`^${S}*(?:(?:이상|이후|부터)${S}*)?(?:이하|이내|미만|된|되는|경력|거래|수출|수입|운영|영업|사업|업력|경험|근무|동안|해${S}*[온왔]|했|하고|하는|하였|되었|됐)`,
  "u",
);

/** "21" up to next year's ("27" in 2026) is 20xx, a later one 19xx ("99년식" is 1999). */
const twoDigitYear = (yy: string, thisYear: number): number => (toInt(yy) <= (thisYear % 100) + 1 ? 2000 : 1900) + toInt(yy);

interface Year {
  year: number;
  index: number;
  end: number;
}

/**
 * Year table: 19xx / 20xx, and dealer two-digit years ("22년식", "19~21년식", "21년 이후", "'21"), in
 * 1990-2035, that no other table claimed.
 */
function findYears(low: string, taken: readonly Span[], thisYear: number): Year[] {
  const out: Year[] = [...low.matchAll(YEAR_RE)].map((m) => ({ year: toInt(m[1]!), index: m.index, end: m.index + 4 }));
  const push = (yy: string, index: number): void => {
    out.push({ year: twoDigitYear(yy, thisYear), index, end: index + 2 });
  };
  const age = (start: number, end: number): boolean => AGE_BEFORE_RE.test(low.slice(0, start)) || AGE_AFTER_RE.test(low.slice(end));
  const ages: Span[] = [];
  for (const m of low.matchAll(YY_RANGE_RE)) {
    const span = { start: m.index, end: m.index + m[0].length };
    if (!m.groups!.model && age(span.start, span.end)) {
      ages.push(span); // "10~15년 된", "차령 5~10년"
      continue;
    }
    if (m.groups!.from!.length === 2) push(m.groups!.from!, m.index);
    push(m.groups!.to!, m.indices!.groups!.to![0]);
  }
  for (const m of low.matchAll(YY_MODEL_RE)) push(m.groups!.yy!, m.index);
  for (const m of low.matchAll(YY_FROM_RE)) if (!inside(m.index, ages) && !age(m.index, m.index + m[0].length)) push(m.groups!.yy!, m.index);
  for (const m of low.matchAll(YY_APOSTROPHE_RE)) push(m.groups!.yy!, m.index + 1);
  return out
    .sort((a, b) => a.index - b.index)
    .filter((y, i, all) => (i === 0 || y.index !== all[i - 1]!.index) && !inside(y.index, taken))
    .filter((y) => y.year >= 1990 && y.year <= 2035);
}

/**
 * Each amount or distance with the qualifier right after it ("2000만원 이하", "10만km 이하") and each panel count
 * ("도장 2판 이하") is blanked before the year window is read, so "K5 2020년식 2000만원 이하" is 2020, not "2020 or
 * older". The window keeps its size: "이후 😀×12 2019" still reads 이후.
 */
function yearsFrom(low: string, years: readonly Year[], amounts: readonly Span[]): Record<string, number> {
  if (!years.length) return {};
  if (years.length >= 2) {
    const ys = years.map((y) => y.year);
    return { year_min: Math.min(...ys), year_max: Math.max(...ys) };
  }
  const { year: y, index: pos, end } = years[0]!;
  const qualified = amounts.map((s) => ({ start: s.start, end: s.end + (QUALIFIER_AFTER_RE.exec(low.slice(s.end))?.[0].length ?? 0) }));
  const text = blankSpans(blankPhrases(blankPhrases(low, FROM_WORD_RE), PANEL_COUNT_RE), qualified);
  const tail = text.slice(end, end + 20);
  const head = text.slice(Math.max(0, pos - 24), pos);
  if (YEAR_MIN_WORDS.some((w) => tail.includes(w) || head.includes(w))) return { year_min: y };
  if (YEAR_MAX_WORDS.some((w) => tail.includes(w) || head.includes(w))) return { year_max: y };
  return { year_min: y, year_max: y };
}

function budgetFrom(low: string, found: readonly Money[], quoteCurrency: string): Record<string, unknown> {
  const money = withCurrency(low, found, quoteCurrency);
  if (!money.length) return {};
  const out: Record<string, unknown> = { currency: money[0]!.currency };
  if (money.length >= 2) {
    const vals = [money[0]!.amount, money[1]!.amount].sort((a, b) => a - b);
    out.budget_min = vals[0];
    out.budget_max = vals[1];
    return out;
  }
  const { amount, index: pos, band } = money[0]!;
  const text = blankPhrases(low, FROM_WORD_RE);
  const window = text.slice(Math.max(0, pos - 30), pos + 30);
  // 이상 follows what it qualifies: in "노블레스 이상 3천" it belongs to the trim, not to the amount after it
  const lower = LOWER_WORDS.some((w) => (w === "이상" ? text.slice(pos, pos + 30) : window).includes(w));
  if (!band && lower && !UPPER_WORDS.some((w) => window.includes(w))) out.budget_min = amount;
  else out.budget_max = amount;
  return out;
}
