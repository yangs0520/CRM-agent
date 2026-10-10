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
 * "ivan2019@mail.ru" or "010-2015-7788" holds no year. Regex classes keep the CPython
 * semantics the parser was specified with (../pyre.ts); positions count code points.
 */
import { randomBytes } from "node:crypto";
import { Inquiry, type InquiryInput } from "@crm/contracts";
import { blankPii } from "../privacy.js";
import { ci, D, escapeRegExp, LOWER_AZ_I, pyStrip, S } from "../pyre.js";
import { normalizeDigits, toCodePointUnits } from "../text.js";
import {
  ALIAS_STOP_PHRASES,
  BODY_ALIASES,
  COUNTRY_ALIASES,
  FUEL_ALIASES,
  FUEL_STOP_PHRASES,
  MAKE_ALIASES,
  MODEL_ALIASES,
  TRANS_ALIASES,
} from "./aliases.js";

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
const MONEY_RE = new RegExp(
  String.raw`(?<cur_pre>\$|${alt("usd")}|${ci("us")}\$|₩|${alt("krw")})?${S}*${NUM}` +
    String.raw`${S}*(?:(?<unit>억|천만|천|만|${alt("million", "mil", "m", "k")})${NOT_AZ})?${S}*` +
    String.raw`(?<cur_post>원|만원|달러|${alt("dollars", "dollar", "usd", "krw", "won")})?${NOT_AZ}`,
  "gud",
);
const MILEAGE_RE = new RegExp(
  String.raw`${NUM}${S}*(?<unit>만|${alt("k")}|тыс(?:яч)?\.?)?${S}*` +
    String.raw`(?:${alt("km")}|км|킬로|키로|${alt("kilometers", "kilometer", "kilometres", "kilometre")}|(?<miles>${alt("miles", "mile", "mi")})${NOT_AZ})`,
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
const YEAR_MIN_WORDS = ["이상", "이후", "newer", "later", "above", "+", "or newer", "and up", "부터", "from"];
const YEAR_MAX_WORDS = ["이하", "이전", "older", "below", "up to", "까지"];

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
const DISTANCE_AFTER_RE = new RegExp(String.raw`^${S}*(?:км|${alt("km", "kilomet")}|(?:${alt("miles", "mile", "mi")})${NOT_AZ})`, "u");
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
/** `low` with every stop phrase blanked, one space per unit so positions stay. */
const blankPhrases = (low: string, re: RegExp): string => low.replace(re, (m) => " ".repeat(m.length));

const toNumber = (s: string): number => Number(normalizeDigits(s.replace(/,/g, "")));
const toInt = (s: string): number => parseInt(normalizeDigits(s), 10);
const isAscii = (s: string): boolean => /^[\x00-\x7F]*$/.test(s);

interface Span {
  start: number;
  end: number;
}
const inside = (i: number, spans: readonly Span[]): boolean => spans.some((s) => i >= s.start && i < s.end);
const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;

export interface ParseOptions {
  inquiry_id?: string;
  now?: string;
  currency?: string;
  overrides?: Partial<InquiryInput>;
}

/** `<prefix>-<UTC yyyymmddHHMMSS>-<6 hex>`. */
export function newId(prefix: string): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return `${prefix}-${stamp}-${randomBytes(3).toString("hex")}`;
}

export class RuleBasedInquiryParser {
  parse(text: string, customerId: string, opts: ParseOptions = {}): Inquiry {
    // contact details are blanked here only; data.text keeps the original
    const low = normalizeNumberSeparators(toCodePointUnits(blankPii(text).toLowerCase()));
    const currency = opts.currency ?? "KRW";
    // everyday words hiding a model or transmission alias (그레이, 굿모닝, 자동차, "god's grace") are blanked
    // for those two tables only, so 전기자동차 still reads as electric
    const words = blankPhrases(low, ALIAS_STOP_RE);
    const data: Record<string, unknown> = {
      inquiry_id: opts.inquiry_id ?? newId("Q"),
      customer_id: customerId,
      created_at: opts.now ?? new Date().toISOString(),
      text,
      source: "rules",
      currency,
      makes: matchAliases(low, MAKE_ALIASES),
      models: matchAliases(words, MODEL_ALIASES),
      body_types: matchAliases(low, BODY_ALIASES),
      fuels: matchAliases(blankPhrases(low, FUEL_STOP_RE), FUEL_ALIASES),
      transmissions: matchAliases(words, TRANS_ALIASES),
    };
    const countries = matchAliases(low, COUNTRY_ALIASES);
    if (countries.length) data.destination_country = countries[0];

    // number tables first; a year is only read outside money / mileage / quantity spans, and an
    // amount never inside a mileage ("주행 3만 이하 예산 1800만원")
    const mileage = findMileage(low);
    const money = findMoney(low, currency, mileage.map((m) => m.span));
    const qty = findQuantity(low);
    const taken = [...money.map((m) => m.span), ...mileage.map((m) => m.span), ...(qty ? [qty.span] : [])];
    Object.assign(data, yearsFrom(low, findYears(low, taken)));
    Object.assign(data, budgetFrom(low, money));
    if (mileage.length) data.mileage_max = Math.max(...mileage.map((m) => m.km));
    if (qty) data.quantity = qty.n;
    for (const [k, v] of Object.entries(opts.overrides ?? {})) if (v !== null && v !== undefined) data[k] = v;
    return Inquiry.parse(data);
  }
}

/**
 * Canonical values mentioned in `low`, ordered by first appearance. Longer aliases are tried first
 * and their matches blanked, so a short Korean alias never matches inside a longer name
 * (레이 inside 트레일블레이저, 르노 inside 르노삼성).
 */
export function matchAliases(low: string, aliases: ReadonlyArray<readonly [string, string]>): string[] {
  const firstPos = new Map<string, number>();
  let rest = low;
  const ordered = aliases.map((a, i) => [a, i] as const).sort((x, y) => y[0][0].length - x[0][0].length || x[1] - y[1]);
  for (const [[alias, canon]] of ordered) {
    const pattern = isAscii(alias) ? `(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])` : escapeRegExp(alias);
    let first: number | null = null;
    rest = rest.replace(new RegExp(pattern, "g"), (m: string, offset: number) => {
      first ??= offset;
      return " ".repeat(m.length);
    });
    if (first !== null && (!firstPos.has(canon) || first < firstPos.get(canon)!)) firstPos.set(canon, first);
  }
  return [...firstPos.keys()].sort((a, b) => firstPos.get(a)! - firstPos.get(b)!);
}

interface Money {
  amount: number;
  currency: string;
  index: number;
  span: Span;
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
    String.raw`(?:${alt("million", "mil", "m", "k", "won", "usd", "krw", "dollars", "dollar", "euros", "euro", "eur", "miles", "mile", "mi")})${NOT_AZ}))`,
  "u",
);
/** What follows a year: "1500만원 - 2019 model", "- 2019년식", "- 2019+". */
const YEAR_NEXT_RE = new RegExp(String.raw`^${S}*(?:년|[${LOWER_AZ_I}+])`, "u");

/**
 * Money table: amounts with a currency or a money unit (만·억·k·million …). A number the mileage
 * table read ("주행 3만", "100k miles") is no amount.
 */
function findMoney(low: string, defaultCurrency: string, mileage: readonly Span[]): Money[] {
  const out: Money[] = [];
  for (const m of low.matchAll(MONEY_RE)) {
    if (inside(m.indices!.groups!.num![0], mileage)) continue;
    const g = m.groups ?? {};
    const unit = (g.unit ?? "").toLowerCase();
    const curPre = (g.cur_pre ?? "").toLowerCase();
    const curPost = (g.cur_post ?? "").toLowerCase();
    if (!(curPre || curPost || ["억", "천만", "만", "million", "mil", "k"].includes(unit))) continue;
    if (FULL_YEAR.test(g.num!) && !(curPre || curPost)) continue; // "2019 k5": a year, not 2019 thousand
    const end = m.index + m[0].length;
    if (curPost === "원" && !unit && !curPre && /^[하해한할함했합]/u.test(low.slice(end))) continue; // "아이오닉5 원합니다": 원하다, not won
    const tail = pyStrip(low.slice(end, end + 4));
    if (["km", "킬", "키", "kilo"].some((p) => tail.startsWith(p))) continue; // mileage table
    const num = toNumber(g.num!);
    const won = ["₩", "krw"].includes(curPre) || ["원", "만원", "krw", "won"].includes(curPost);
    let currency = defaultCurrency;
    if (["$", "usd", "us$"].includes(curPre) || ["달러", "dollar", "dollars", "usd"].includes(curPost)) currency = "USD";
    else if (won) currency = "KRW";
    let mult = 1.0;
    if (unit === "억") mult = 100_000_000;
    else if (unit === "천만") mult = 10_000_000;
    else if (unit === "천") mult = 1_000;
    else if (unit === "만" || curPost === "만원") mult = 10_000;
    else if (["million", "mil", "m"].includes(unit)) mult = 1_000_000;
    else if (unit === "k") mult = 1_000;
    if (curPost === "만원" && unit === "만") mult = 10_000;
    const amount = num * mult;
    if (!(amount > 0)) continue; // a zero budget is never meant
    // a won amount under 100,000 without 만 / 천만 / 억 is no car budget ("5원", "50k won")
    if (won && currency === "KRW" && amount < 100_000 && !["억", "천만", "만"].includes(unit) && curPost !== "만원") continue;
    out.push({ amount, currency, index: m.index, span: { start: m.index, end } });
    // a range shares one unit: the bare bound takes this amount's unit and currency (bounds must ascend)
    const before = RANGE_BEFORE_RE.exec(low.slice(0, m.index));
    if (before) {
      const lo = toNumber(before[1]!);
      const span = { start: before.index, end: m.index };
      // "$8,000 to $12,000": the 8,000 is already an amount of its own
      if (lo > 0 && lo <= num && !out.some((o) => overlaps(o.span, span))) out.push({ amount: lo * mult, currency, index: before.index, span });
    }
    const after = RANGE_AFTER_RE.exec(low.slice(end));
    if (after) {
      const hi = toNumber(after[1]!);
      const year = FULL_YEAR.test(after[1]!) && YEAR_NEXT_RE.test(low.slice(end + after[0].length));
      if (hi >= num && !year) out.push({ amount: hi * mult, currency, index: end, span: { start: end, end: end + after[0].length } });
    }
  }
  return out.sort((a, b) => a.index - b.index).filter((m, i, all) => i === 0 || m.index !== all[i - 1]!.index);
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
    // under 1,000 km is no mileage limit but a misread ("low mileage 2.0 diesel", "run 2 cars")
    if (km >= 1_000) out.push({ km, span: { start, end } });
  }
  return out;
}

/** Quantity table: 1-3 digits followed by 대 / units / cars / vehicles / pcs. */
function findQuantity(low: string): { n: number; span: Span } | null {
  const m = QTY_RE.exec(low);
  return m ? { n: toInt(m[1]!), span: { start: m.index, end: m.index + m[0].length } } : null;
}

/** Year table: 19xx / 20xx in 1990-2035 that no other table claimed. */
function findYears(low: string, taken: readonly Span[]): Array<{ year: number; index: number }> {
  return [...low.matchAll(YEAR_RE)]
    .filter((m) => !inside(m.index, taken))
    .map((m) => ({ year: toInt(m[1]!), index: m.index }))
    .filter((y) => y.year >= 1990 && y.year <= 2035);
}

function yearsFrom(low: string, years: Array<{ year: number; index: number }>): Record<string, number> {
  if (!years.length) return {};
  if (years.length >= 2) {
    const ys = years.map((y) => y.year);
    return { year_min: Math.min(...ys), year_max: Math.max(...ys) };
  }
  const { year: y, index: pos } = years[0]!;
  const tail = low.slice(pos + 4, pos + 24);
  const head = low.slice(Math.max(0, pos - 24), pos);
  if (YEAR_MIN_WORDS.some((w) => tail.includes(w) || head.includes(w))) return { year_min: y };
  if (YEAR_MAX_WORDS.some((w) => tail.includes(w) || head.includes(w))) return { year_max: y };
  return { year_min: y, year_max: y };
}

function budgetFrom(low: string, money: Money[]): Record<string, unknown> {
  if (!money.length) return {};
  const out: Record<string, unknown> = { currency: money[0]!.currency };
  if (money.length >= 2) {
    const vals = [money[0]!.amount, money[1]!.amount].sort((a, b) => a - b);
    out.budget_min = vals[0];
    out.budget_max = vals[1];
    return out;
  }
  const { amount, index: pos } = money[0]!;
  const window = low.slice(Math.max(0, pos - 30), pos + 30);
  if (LOWER_WORDS.some((w) => window.includes(w)) && !UPPER_WORDS.some((w) => window.includes(w))) out.budget_min = amount;
  else out.budget_max = amount;
  return out;
}
