/**
 * Structured conditions of an inquiry (R3) as X2 filters and soft C / O preferences, and their checks on
 * a lot's X3 `facts` (encoding-design §3.4, §4 and §5 with the verify-encoding corrections). One module
 * for the CRM's final check and the trial X3 stand-in, so both apply the same predicates.
 *
 *   hard   seats, must-have options, an exclusive colour, a colour exclusion, the accident policy
 *          -> PASS / FAIL / UNKNOWN per lot: FAIL removes the lot, UNKNOWN keeps it with "미확인: …" for
 *             the approver (on_unknown "review"); nothing is sent without approval (FR-6.11)
 *   soft   preferred colours (C `color4`) and nice-to-have options (O, new) -> partial block scores with
 *          any-of for OR-lists and an unknown credit u (§4.2), blended with cos T under the `search` weights
 *
 * Options count only when observed (`facts.options.present`), never imputed; paint counts pass only on a
 * scheme that records paint (KOLON P, Autobell PP) - elsewhere they are lower bounds and give UNKNOWN.
 */
import {
  UNKNOWN_CREDIT,
  type AccidentFacts,
  type AccidentFilter,
  type AccidentPolicy,
  type ColorGroup,
  type Inquiry,
  type LotFacts,
  type SearchRequest,
  type SeatsFilter,
} from "@crm/contracts";
import { C_FIELDS, OPTION_IMPACT, WEIGHT_PROFILES } from "@crm/encoding";
import { conditionsFromText } from "../parser/rules.js";

export type Check = "pass" | "fail" | "unknown";
export type Conditions = Pick<Inquiry, "colors" | "colors_excluded" | "options" | "seats" | "accident">;
type Filters = SearchRequest["filters"];

const CONDITION_KEYS = ["colors", "colors_excluded", "options", "seats", "accident"] as const;

/**
 * The inquiry's conditions: its own fields when the parser set any of them, else read from its text - an
 * inquiry stored before R3 (or one whose parser left them all empty) still carries its 무사고 or 9인승.
 */
export function inquiryConditions(q: Pick<Inquiry, "text" | (typeof CONDITION_KEYS)[number]>): Conditions {
  if (CONDITION_KEYS.some((k) => q[k] !== undefined)) {
    const out: Conditions = {};
    for (const k of CONDITION_KEYS) if (q[k] !== undefined) Object.assign(out, { [k]: q[k] });
    return out;
  }
  return conditionsFromText(q.text);
}

/** Codebook buyer-preference names (`filters.buyer_preferences`, MD §13) for the policies that have one. */
const POLICY_PREFERENCE: Partial<Record<AccidentPolicy, string>> = {
  no_accident: "무사고·무교환",
  no_paint: "무사고·무교환",
  paint_max: "무사고·무교환",
  legal_no_accident: "법정 무사고(단순수리 포함)",
  exchange_max: "법정 무사고(단순수리 포함)",
};
const FLOOD_PREFERENCE = "침수 이력 없음";
const COUNTED: ReadonlySet<AccidentPolicy> = new Set(["paint_max", "panels_max", "exchange_max"]);

export interface ConditionEncoding {
  /** The R3 parts of X2 `filters`. */
  filters: Pick<Filters, "seats" | "options_required" | "color4" | "accident">;
  /** `filters.exclude_codes.color4` (a colour the buyer rules out). */
  exclude_color4: ColorGroup[];
  buyer_preferences: string[];
  c_block: SearchRequest["c_block"];
  o_block: SearchRequest["o_block"];
}

/**
 * X2 encoding of the conditions (§4.1): hard parts as filters with on_unknown "review", wanted colours as the
 * soft C field `color4` (a `must` colour is also the filter), every option wish as an O group (a `must`
 * one is also in options_required). Codes and raw values only - AUTO AUCTION ANALYSIS builds slot values.
 */
export function encodeConditions(c: Conditions): ConditionEncoding {
  const wanted = c.colors ?? [];
  // a group both wanted and excluded keeps the wish, as the rule parser reads it (conditions.ts readColors): the
  // Claude parser may send both, and excluding the group would remove the colour asked for
  const excluded = (c.colors_excluded ?? []).filter((g) => !wanted.some((w) => w.group === g));
  const mustColors = wanted.filter((w) => w.need === "must").map((w) => w.group);
  const a = c.accident;
  const accident: AccidentFilter | null =
    a && (a.policy !== "any" || a.flood_free)
      ? { policy: a.policy, ...(COUNTED.has(a.policy) && a.n !== undefined ? { n: a.n } : {}), ...(a.flood_free ? { flood_free: true } : {}), on_unknown: "review" }
      : null;
  const seats: SeatsFilter | null = c.seats && (c.seats.values?.length || c.seats.min !== undefined || c.seats.max !== undefined) ? { ...c.seats, on_unknown: "review" } : null;
  const options = c.options ?? [];
  const required = options.filter((o) => o.need === "must").map((o) => ({ any_of: [...o.any_of], on_unknown: "review" as const }));
  return {
    // only the filters the inquiry has, so a request without conditions keeps its shape
    filters: {
      ...(seats ? { seats } : {}),
      ...(required.length ? { options_required: required } : {}),
      ...(mustColors.length ? { color4: { any_of: [...new Set(mustColors)], on_unknown: "review" as const } } : {}),
      ...(accident ? { accident } : {}),
    },
    exclude_color4: [...new Set(excluded)],
    buyer_preferences: [...(a && POLICY_PREFERENCE[a.policy] ? [POLICY_PREFERENCE[a.policy]!] : []), ...(a?.flood_free ? [FLOOD_PREFERENCE] : [])],
    c_block: wanted.length
      ? { fields: { color4: [...new Set(wanted.map((w) => w.group))] }, source: { color4: wanted.map((w) => w.term).join(", ") }, unknown_credit: UNKNOWN_CREDIT }
      : null,
    o_block: options.length ? { groups: options.map((o) => ({ any_of: [...o.any_of] })), unknown_credit: UNKNOWN_CREDIT } : null,
  };
}

// ------------------------------------------------------------------ panel counts (encoding-design §3.2-3.3)

/** Exterior panels (외판): ranks 1 and 2 of `status_dictionary.panel_parts`; frame parts and accessories never count. */
const OUTER_PARTS: ReadonlySet<string> = new Set(["P01", "P02", "P03", "P04", "P05", "P06", "P07", "P08"]);
/** The bolted radiator support: an inner part that is not painted skin - counted for exchange, not for paint (CRM decision). */
const NOT_PAINT_COUNTED = "P05";
const PAINT_TYPES: ReadonlySet<string> = new Set(["PAINT", "SHEET_WELD"]);
const EXCHANGE_TYPES: ReadonlySet<string> = new Set(["REPLACED", "WELD_CUT", "NEED_REPLACE"]);

/**
 * Outer-panel counts of a position record `pos` (position code -> repair types): painted = PAINT or SHEET_WELD
 * on the 13 outer positions without P05, paint only = PAINT without SHEET_WELD, replaced = REPLACED, WELD_CUT
 * or NEED_REPLACE on the 14 with P05, panels = positions with either. NEED_REPAIR and DAMAGE are neither; an
 * unknown side ("P02.?") is one position.
 */
export function outerPanelCounts(pos: Readonly<Record<string, readonly string[]>>): { painted: number; paint_only: number; replaced: number; panels: number } {
  let painted = 0;
  let paintOnly = 0;
  let replaced = 0;
  let panels = 0;
  for (const [code, types] of Object.entries(pos)) {
    const part = code.split(".")[0]!;
    if (!OUTER_PARTS.has(part)) continue;
    const paint = part !== NOT_PAINT_COUNTED && types.some((t) => PAINT_TYPES.has(t));
    const exchange = types.some((t) => EXCHANGE_TYPES.has(t));
    if (paint) painted += 1;
    if (paint && !types.includes("SHEET_WELD") && types.includes("PAINT")) paintOnly += 1;
    if (exchange) replaced += 1;
    if (paint || exchange) panels += 1;
  }
  return { painted, paint_only: paintOnly, replaced, panels };
}

/**
 * Coarse list labels as grade ranges (`status_dictionary.coarse_accident`): the reported grade is the lower
 * bound - 무사고 0 -> [0, 2], 외판 교환 또는 판금 2 -> [2, 4], 단순교환 3 -> [3, 4], 골격 5 -> [5, 8].
 */
export const COARSE_GRADE_RANGE: Readonly<Record<number, readonly [number, number]>> = { 0: [0, 2], 2: [2, 4], 3: [3, 4], 5: [5, 8], 9: [9, 9] };

// ------------------------------------------------------------------ hard checks

export function checkSeats(f: Pick<SeatsFilter, "values" | "min" | "max">, seats: number | null | undefined): Check {
  if (seats === null || seats === undefined) return "unknown";
  if (f.values?.length && !f.values.includes(seats)) return "fail";
  if (f.min !== undefined && seats < f.min) return "fail";
  if (f.max !== undefined && seats > f.max) return "fail";
  return "pass";
}

/** Observed options only: an imputed code is unknown, a code missing from an existing option list is absent. */
export function checkOption(anyOf: readonly string[], o: LotFacts["options"]): Check {
  if (!o?.coverage) return "unknown";
  if (o.present.some((x) => anyOf.includes(x))) return "pass";
  if ((o.imputed ?? []).some((x) => anyOf.includes(x))) return "unknown";
  return "fail";
}

/** The lot's colour group: X3 `facts.color`, else its C code (also decoded from the X5 vector). */
export function lotColor(f: LotFacts | undefined): ColorGroup | null {
  return (f?.color?.group4 ?? (f?.c?.color4?.[0] as ColorGroup | undefined)) ?? null;
}

export function checkColor(anyOf: readonly string[], f: LotFacts | undefined): Check {
  const g = lotColor(f);
  return g === null ? "unknown" : anyOf.includes(g) ? "pass" : "fail";
}

export function checkColorExcluded(excluded: readonly string[], f: LotFacts | undefined): Check {
  const g = lotColor(f);
  return g === null ? "unknown" : excluded.includes(g) ? "fail" : "pass";
}

/** Grade range of a lot: [grade_min, grade_max]; a detail record without a range is [grade, grade]. */
function gradeRange(a: AccidentFacts): [number | null, number | null] {
  const lo = a.grade_min ?? a.grade ?? null;
  const hi = a.grade_max ?? (a.coarse === false ? a.grade : null) ?? null;
  return [lo, hi];
}

const worst = (checks: readonly Check[]): Check => (checks.includes("fail") ? "fail" : checks.includes("unknown") ? "unknown" : "pass");

/**
 * The accident policy on a lot's facts (encoding-design §3.4, impl decisions: 무사고 = grade ≤ 2; 도장 n판 =
 * painted outer panels ≤ n, PASS only where the scheme records paint; 외판 n판 = painted or exchanged panels).
 * Grade 9 (flood, fire, total loss) fails every policy.
 */
export function checkAccidentPolicy(policy: AccidentPolicy, n: number | null | undefined, a: AccidentFacts | undefined): Check {
  if (!a) return policy === "any" ? "pass" : "unknown";
  const [lo, hi] = gradeRange(a);
  if (lo !== null && lo >= 9) return "fail";
  const max = n ?? 0;
  const le = (x: number | null, k: number) => hi !== null && hi <= k && x !== null; // grade bound known and a count present
  const repainted = a.repaint_all === true && max < 13;
  const painted = a.painted_outer ?? null;
  const panels = a.panels_outer ?? null;
  const replaced = a.replaced_outer ?? null;
  const legal = (): Check => {
    if (a.legal === true || a.frame_now === true || (lo !== null && lo >= 5)) return "fail";
    if (a.coarse === false && a.legal === false && a.weld_ambiguous !== true) return "pass";
    return hi !== null && hi <= 3 ? "pass" : "unknown";
  };
  switch (policy) {
    case "any":
      return "pass";
    case "no_accident":
      return lo !== null && lo > 2 ? "fail" : hi !== null && hi <= 2 ? "pass" : "unknown";
    case "paint_max":
      if ((lo !== null && lo > 2) || repainted || (painted !== null && painted > max)) return "fail";
      return le(painted, 2) && a.paint_recorded === true ? "pass" : "unknown";
    case "no_paint":
      if ((lo !== null && lo >= 2) || a.repaint_all === true || (painted !== null && painted > 0)) return "fail";
      return le(painted, 1) && a.paint_recorded === true ? "pass" : "unknown";
    case "panels_max":
      if ((lo !== null && lo >= 6) || repainted || (panels !== null && panels > max)) return "fail";
      return le(panels, 5) && a.frame_now !== true && a.paint_recorded === true ? "pass" : "unknown";
    case "legal_no_accident":
      return legal();
    case "exchange_max": {
      const l = legal();
      if (l === "fail" || (replaced !== null && replaced > max)) return "fail";
      // a coarse 무사고 lot has no exchange at all
      const exchanges = replaced ?? (hi !== null && hi <= 2 ? 0 : null);
      return l === "pass" && exchanges !== null ? "pass" : "unknown";
    }
  }
}

/** 침수 이력 없음: no flood on record; grade 9 or a flood fails, unknown special history is unknown. */
export function checkFloodFree(a: AccidentFacts | undefined): Check {
  if (!a) return "unknown";
  if (a.flood === true || (gradeRange(a)[0] ?? 0) >= 9) return "fail";
  return a.flood === false ? "pass" : "unknown";
}

export function checkAccident(f: Pick<AccidentFilter, "policy" | "n" | "flood_free">, a: AccidentFacts | undefined): Check {
  return worst([checkAccidentPolicy(f.policy, f.n, a), ...(f.flood_free ? [checkFloodFree(a)] : [])]);
}

// ------------------------------------------------------------------ labels

const COLOR_EN: Readonly<Record<string, string>> = { CG_WHITE: "white", CG_BLACK: "black", CG_GRAYSILVER: "grey/silver", CG_CHROMATIC: "colour (chromatic)" };
const COLOR_KO: Readonly<Record<string, string>> = { CG_WHITE: "흰색·진주", CG_BLACK: "검정", CG_GRAYSILVER: "회색·은색", CG_CHROMATIC: "유채색" };
const OPTION_EN: Readonly<Record<string, string>> = { OP_SUNROOF: "sunroof", OP_PANORAMA: "panorama roof", OP_NAVI: "navigation", OP_SMART_KEY: "smart key" };
const OPTION_KO: Readonly<Record<string, string>> = { OP_SUNROOF: "썬루프", OP_PANORAMA: "파노라마 썬루프", OP_NAVI: "내비게이션", OP_SMART_KEY: "스마트키" };
const optionName = (anyOf: readonly string[], names: Readonly<Record<string, string>>): string => names[anyOf[0]!] ?? anyOf[0]!;

export function accidentPolicyKo(policy: AccidentPolicy, n?: number | null): string {
  switch (policy) {
    case "no_accident":
      return "무사고";
    case "no_paint":
      return "완전무사고(무도장)";
    case "paint_max":
      return `도장 ${n ?? 0}판 이하`;
    case "panels_max":
      return `외판 ${n ?? 0}판 이하 (도장·교환 구분 없음)`;
    case "legal_no_accident":
      return "법정 무사고(단순교환 포함)";
    case "exchange_max":
      return `외판 교환 ${n ?? 0}판 이하`;
    case "any":
      return "사고 무관";
  }
}

const seatsText = (f: Pick<SeatsFilter, "values" | "min" | "max">): string =>
  [f.values?.length ? `${f.values.join("/")}인승` : null, f.min !== undefined ? `${f.min}인승 이상` : null, f.max !== undefined ? `${f.max}인승 이하` : null].filter(Boolean).join(", ");

/** One hard condition on one lot. `relaxable` failures (colour) may come back as labelled relaxed alternatives. */
export interface ConditionCheck {
  /** The X2 filter it belongs to (`filter_checks` key); a colour exclusion is `exclude_codes.color4`. */
  filter: "seats" | "options_required" | "color4" | "accident" | "exclude_codes.color4";
  check: Check;
  /** For the approver: a short English pass label, or "미확인: …" when unknown. */
  label: string;
  relaxable: boolean;
}

/**
 * Every R3 hard condition of the X2 filters on a lot's facts, the same predicates the search side applies.
 * When the facts cannot decide and X3 says the search side checked it (`filter_checks` pass), that counts.
 */
export function checkConditions(filters: Filters, facts: LotFacts | undefined, filterChecks?: Readonly<Record<string, string>>): ConditionCheck[] {
  const out: ConditionCheck[] = [];
  const add = (filter: ConditionCheck["filter"], check: Check, pass: string, unknown: string, relaxable = false) => {
    const viaX3 = check === "unknown" && filterChecks?.[filter] === "pass";
    out.push({ filter, check: viaX3 ? "pass" : check, label: viaX3 ? `${filter} checked by X3` : check === "unknown" ? `미확인: ${unknown}` : pass, relaxable });
  };
  if (filters.seats) add("seats", checkSeats(filters.seats, facts?.seats), `seats ${facts?.seats ?? "?"}`, `승차인원 (${seatsText(filters.seats)})`);
  for (const o of filters.options_required ?? []) add("options_required", checkOption(o.any_of, facts?.options), optionName(o.any_of, OPTION_EN), `옵션 ${optionName(o.any_of, OPTION_KO)}`);
  if (filters.color4) {
    const g = lotColor(facts);
    add("color4", checkColor(filters.color4.any_of, facts), `colour ${g ? COLOR_EN[g] : "?"}`, `색상 (${filters.color4.any_of.map((x) => COLOR_KO[x] ?? x).join("/")}만)`, true);
  }
  const excluded = filters.exclude_codes?.color4 ?? [];
  if (excluded.length) {
    const g = lotColor(facts);
    add("exclude_codes.color4", checkColorExcluded(excluded, facts), `colour ${g ? COLOR_EN[g] : "?"} (not ${excluded.map((x) => COLOR_EN[x] ?? x).join("/")})`, `색상 (${excluded.map((x) => COLOR_KO[x] ?? x).join("/")} 제외)`, true);
  }
  if (filters.accident) {
    const f = filters.accident;
    const policy = checkAccidentPolicy(f.policy, f.n, facts?.accident);
    const flood = f.flood_free ? checkFloodFree(facts?.accident) : "pass";
    const unknown = [policy === "unknown" ? `사고 (${accidentPolicyKo(f.policy, f.n)})` : null, flood === "unknown" ? "침수 이력" : null].filter(Boolean).join(", ");
    const pass = [f.policy !== "any" ? `accident ${f.policy}${f.n !== undefined && f.n !== null ? ` ${f.n}` : ""}` : null, f.flood_free ? "no flood" : null].filter(Boolean).join(", ");
    add("accident", worst([policy, flood]), pass, unknown);
  }
  return out;
}

/** X3 `filter_checks` of the kept lots: per filter, unknown when any of its checks is (FAIL lots never come back). */
export function filterChecks(checks: readonly ConditionCheck[]): Record<string, "pass" | "unknown"> {
  const out: Record<string, "pass" | "unknown"> = {};
  for (const c of checks) out[c.filter] = out[c.filter] === "unknown" || c.check !== "pass" ? "unknown" : "pass";
  return out;
}

// ------------------------------------------------------------------ soft scores (§4.2)

const C_WEIGHT = new Map(C_FIELDS.map((f) => [f.field, f.weight]));

/** Partial C score: Σ w² s / Σ w² over the requested fields; s = 1 in the set, 0 outside, the unknown credit when the lot does not know. */
export function partialC(block: SearchRequest["c_block"], facts: LotFacts | undefined): number | null {
  if (!block) return null;
  let num = 0;
  let den = 0;
  for (const [field, wanted] of Object.entries(block.fields)) {
    const w2 = (C_WEIGHT.get(field) ?? 1) ** 2;
    if (!w2) continue;
    const codes = field === "color4" ? [lotColor(facts)].filter((x): x is ColorGroup => x !== null) : facts?.c?.[field] ?? [];
    num += w2 * (codes.length ? (codes.some((x) => wanted.includes(x)) ? 1 : 0) : block.unknown_credit);
    den += w2;
  }
  return den ? num / den : null;
}

/** Partial O score: Σ i² s / Σ i² over the option groups (i = impact of the named code); imputed or no option list = the unknown credit. */
export function partialO(block: SearchRequest["o_block"], facts: LotFacts | undefined): number | null {
  if (!block) return null;
  let num = 0;
  let den = 0;
  for (const g of block.groups) {
    const i2 = (OPTION_IMPACT[g.any_of[0]!] ?? 0.5) ** 2;
    const c = checkOption(g.any_of, facts?.options);
    num += i2 * (c === "pass" ? 1 : c === "fail" ? 0 : block.unknown_credit);
    den += i2;
  }
  return den ? num / den : null;
}

/**
 * The `search` blend of a lot's block scores: (w_T² cos_T + w_C² C + w_O² O) / Σ w² over the blocks the query
 * has (T 1.0, C 0.6, O 0.3 -> 69.0 % · 24.8 % · 6.2 % with all three).
 */
export function blendScore(cosT: number, c: number | null, o: number | null): number {
  const w = WEIGHT_PROFILES.search;
  let num = w.T ** 2 * cosT;
  let den = w.T ** 2;
  if (c !== null) {
    num += w.C ** 2 * c;
    den += w.C ** 2;
  }
  if (o !== null) {
    num += w.O ** 2 * o;
    den += w.O ** 2;
  }
  return num / den;
}

/**
 * Soft preferences on a lot for the approver: the matched ones, and one "미확인(선호): …" line for the ones
 * the lot cannot show (colour and option coverage is 0 today, so this is the common case).
 */
export function preferenceReasons(req: Pick<SearchRequest, "c_block" | "o_block" | "filters">, facts: LotFacts | undefined): string[] {
  const matched: string[] = [];
  const unknown: string[] = [];
  // a must colour or option has its own hard check line
  const wanted = req.filters.color4 ? [] : req.c_block?.fields.color4 ?? [];
  const required = new Set((req.filters.options_required ?? []).map((x) => x.any_of.join()));
  const groups = (req.o_block?.groups ?? []).filter((g) => !required.has(g.any_of.join()));
  if (wanted.length) {
    const g = lotColor(facts);
    if (g === null) unknown.push(`색상 ${wanted.map((x) => COLOR_KO[x] ?? x).join("/")}`);
    else if (wanted.includes(g)) matched.push(`preferred colour ${COLOR_EN[g]}`);
  }
  for (const g of groups) {
    const ck = checkOption(g.any_of, facts?.options);
    if (ck === "pass") matched.push(`option ${optionName(g.any_of, OPTION_EN)}`);
    else if (ck === "unknown") unknown.push(optionName(g.any_of, OPTION_KO));
  }
  return [...matched, ...(unknown.length ? [`미확인(선호): ${unknown.join(", ")}`] : [])];
}
