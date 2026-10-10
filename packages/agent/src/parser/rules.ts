/**
 * Rule-based inquiry parser (port of crm_agent/llm.py RuleBasedInquiryParser).
 *
 * Python semantics kept on purpose (PRD §3 R7): \d, \s and IGNORECASE behave as in
 * CPython (see ../pyre.ts), number conversion accepts any decimal digit, and string
 * positions count code points (an emoji is one position, as in Python).
 */
import { randomBytes } from "node:crypto";
import { Inquiry, type InquiryInput } from "@crm/contracts";
import { ci, D, escapeRegExp, LOWER_AZ_I, pyStrip, S } from "../pyre.js";
import { normalizeDigits, toCodePointUnits } from "../text.js";
import { BODY_ALIASES, COUNTRY_ALIASES, FUEL_ALIASES, MAKE_ALIASES, MODEL_ALIASES, TRANS_ALIASES } from "./aliases.js";

/** Alternation of ASCII words matched case-insensitively the Python way. */
const alt = (...words: string[]): string => words.map(ci).join("|");
const NOT_AZ = `(?![${LOWER_AZ_I}])`;
const NUM = String.raw`(?<num>${D}{1,3}(?:,${D}{3})+|${D}+(?:\.${D}+)?)`;

const YEAR_RE = new RegExp(String.raw`(?<!${D})((?:19|20)${D}{2})(?!${D})`, "gu");
const MONEY_RE = new RegExp(
  String.raw`(?<cur_pre>\$|${alt("usd")}|${ci("us")}\$|₩|${alt("krw")})?${S}*${NUM}` +
    String.raw`${S}*(?:(?<unit>억|천만|천|만|${alt("million", "mil", "m", "k")})${NOT_AZ})?${S}*` +
    String.raw`(?<cur_post>원|만원|달러|${alt("dollars", "dollar", "usd", "krw", "won")})?${NOT_AZ}`,
  "gu",
);
const MILEAGE_RE = new RegExp(
  String.raw`${NUM}${S}*(?<unit>만|${alt("k")})?${S}*(?:${alt("km")}|킬로|키로|${alt("kilometers", "kilometer", "kilometres", "kilometre")})`,
  "gu",
);
const QTY_RE = new RegExp(String.raw`(?<![${D},])(${D}{1,3})${S}*(?:대|${alt("units", "unit", "cars", "car", "vehicles", "vehicle", "pcs")})`, "u");
const FULL_YEAR = new RegExp(String.raw`^(?:19|20)${D}{2}$`, "u");
const UPPER_WORDS = ["이하", "under", "below", "max", "up to", "within", "budget", "예산", "미만", "less than", "no more than", "around", "약"];
const LOWER_WORDS = ["이상", "over", "above", "min", "at least", "from", "more than", "starting"];
const YEAR_MIN_WORDS = ["이상", "이후", "newer", "later", "above", "+", "or newer", "and up", "부터", "from"];
const YEAR_MAX_WORDS = ["이하", "이전", "older", "below", "up to", "까지"];

const toNumber = (s: string): number => Number(normalizeDigits(s.replace(/,/g, "")));
const toInt = (s: string): number => parseInt(normalizeDigits(s), 10);
const isAscii = (s: string): boolean => /^[\x00-\x7F]*$/.test(s);

export interface ParseOptions {
  inquiry_id?: string;
  now?: string;
  currency?: string;
  overrides?: Partial<InquiryInput>;
}

/** `<prefix>-<UTC yyyymmddHHMMSS>-<6 hex>`, like crm_agent.utils.new_id. */
export function newId(prefix: string): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return `${prefix}-${stamp}-${randomBytes(3).toString("hex")}`;
}

export class RuleBasedInquiryParser {
  parse(text: string, customerId: string, opts: ParseOptions = {}): Inquiry {
    const low = toCodePointUnits(text.toLowerCase());
    const currency = opts.currency ?? "KRW";
    const data: Record<string, unknown> = {
      inquiry_id: opts.inquiry_id ?? newId("Q"),
      customer_id: customerId,
      created_at: opts.now ?? new Date().toISOString(),
      text,
      source: "rules",
      currency,
      makes: matchAliases(low, MAKE_ALIASES),
      models: matchAliases(low, MODEL_ALIASES),
      body_types: matchAliases(low, BODY_ALIASES),
      fuels: matchAliases(low, FUEL_ALIASES),
      transmissions: matchAliases(low, TRANS_ALIASES),
    };
    const countries = matchAliases(low, COUNTRY_ALIASES);
    if (countries.length) data.destination_country = countries[0];
    Object.assign(data, parseYears(low));
    Object.assign(data, parseBudget(low, currency));
    const mileage = parseMileage(low);
    if (mileage !== null) data.mileage_max = mileage;
    const qty = QTY_RE.exec(low);
    if (qty) data.quantity = toInt(qty[1]!);
    for (const [k, v] of Object.entries(opts.overrides ?? {})) if (v !== null && v !== undefined) data[k] = v;
    return Inquiry.parse(data);
  }
}

/** Canonical values mentioned in `low`, ordered by first appearance. */
export function matchAliases(low: string, aliases: ReadonlyArray<readonly [string, string]>): string[] {
  const firstPos = new Map<string, number>();
  for (const [alias, canon] of aliases) {
    const pattern = isAscii(alias) ? `(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])` : escapeRegExp(alias);
    const m = new RegExp(pattern).exec(low);
    if (m && (!firstPos.has(canon) || m.index < firstPos.get(canon)!)) firstPos.set(canon, m.index);
  }
  return [...firstPos.keys()].sort((a, b) => firstPos.get(a)! - firstPos.get(b)!);
}

function parseYears(low: string): Record<string, number> {
  const years = [...low.matchAll(YEAR_RE)].map((m) => toInt(m[1]!)).filter((y) => y >= 1990 && y <= 2035);
  if (!years.length) return {};
  if (years.length >= 2) return { year_min: Math.min(...years), year_max: Math.max(...years) };
  const y = years[0]!;
  const pos = low.indexOf(String(y));
  const tail = low.slice(pos + 4, pos + 24);
  const head = low.slice(Math.max(0, pos - 24), pos);
  if (YEAR_MIN_WORDS.some((w) => tail.includes(w) || head.includes(w))) return { year_min: y };
  if (YEAR_MAX_WORDS.some((w) => tail.includes(w) || head.includes(w))) return { year_max: y };
  return { year_min: y, year_max: y };
}

function parseBudget(low: string, defaultCurrency: string): Record<string, unknown> {
  const amounts: Array<[number, string, number]> = [];
  for (const m of low.matchAll(MONEY_RE)) {
    const g = m.groups ?? {};
    const unit = (g.unit ?? "").toLowerCase();
    const curPre = (g.cur_pre ?? "").toLowerCase();
    const curPost = (g.cur_post ?? "").toLowerCase();
    if (!(curPre || curPost || ["억", "천만", "만", "million", "mil", "k"].includes(unit))) continue;
    if (FULL_YEAR.test(g.num!) && !(curPre || curPost)) continue; // years / mileage look-alikes
    const end = m.index + m[0].length;
    const tail = pyStrip(low.slice(end, end + 4));
    if (["km", "킬", "키", "kilo"].some((p) => tail.startsWith(p))) continue;
    const num = toNumber(g.num!);
    let currency = defaultCurrency;
    if (["$", "usd", "us$"].includes(curPre) || ["달러", "dollar", "dollars", "usd"].includes(curPost)) currency = "USD";
    else if (["₩", "krw"].includes(curPre) || ["원", "만원", "krw", "won"].includes(curPost)) currency = "KRW";
    let mult = 1.0;
    if (unit === "억") mult = 100_000_000;
    else if (unit === "천만") mult = 10_000_000;
    else if (unit === "천") mult = 1_000;
    else if (unit === "만" || curPost === "만원") mult = 10_000;
    else if (["million", "mil", "m"].includes(unit)) mult = 1_000_000;
    else if (unit === "k") mult = 1_000;
    if (curPost === "만원" && unit === "만") mult = 10_000;
    amounts.push([num * mult, currency, m.index]);
  }
  if (!amounts.length) return {};
  const out: Record<string, unknown> = { currency: amounts[0]![1] };
  if (amounts.length >= 2) {
    const vals = [amounts[0]![0], amounts[1]![0]].sort((a, b) => a - b);
    out.budget_min = vals[0];
    out.budget_max = vals[1];
    return out;
  }
  const [amount, , pos] = amounts[0]!;
  const window = low.slice(Math.max(0, pos - 30), pos + 30);
  if (LOWER_WORDS.some((w) => window.includes(w)) && !UPPER_WORDS.some((w) => window.includes(w))) out.budget_min = amount;
  else out.budget_max = amount;
  return out;
}

function parseMileage(low: string): number | null {
  let best: number | null = null;
  for (const m of low.matchAll(MILEAGE_RE)) {
    let num = toNumber(m.groups!.num!);
    const unit = (m.groups!.unit ?? "").toLowerCase();
    if (unit === "만") num *= 10_000;
    else if (unit === "k") num *= 1_000;
    best = best === null ? num : Math.max(best, num);
  }
  return best;
}
