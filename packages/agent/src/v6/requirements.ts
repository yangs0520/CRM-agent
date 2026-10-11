/**
 * Structured conditions of an inquiry (R3, the user's 4.2 keys) as X2 filters and soft C / O preferences, and
 * their checks on the values an X3 result returns for them (AAA_SEARCH_CONTRACT §2-§3): the 9 `details` (seats,
 * colour), the requested `options`, the `accident` judgment, the C codes (`c_profile`, else the X5 vector) and
 * the search side's `checks`. One module for the CRM's final check and the trial X3 stand-in, so both apply the
 * same predicates.
 *
 *   hard   seats, must-have options, an exclusive colour, a colour exclusion, the accident key
 *          -> PASS / FAIL / UNKNOWN per lot: FAIL removes the lot, UNKNOWN keeps it with "미확인: …" for
 *             the approver (on_unknown "review"); nothing is sent without approval (FR-6.11)
 *   soft   preferred colours (C `color4`) and nice-to-have options (O) -> partial block scores with any-of for
 *          OR-lists and an unknown credit u (§4.2), blended with cos T under the `search` weights
 *
 * Options count only when observed (`options.present`), never imputed; the accident keys read the 외판·골격
 * 판정 (./judgments.ts) - a key the evidence cannot decide is UNKNOWN, never a PASS.
 */
import {
  UNKNOWN_CREDIT,
  type AccidentFilter,
  type AccidentJudgment,
  type AccidentWish,
  type CheckKey,
  type ColorGroup,
  type GroupInfo,
  type Inquiry,
  type SearchRequest,
  type SearchResult,
  type SeatsFilter,
  type VehicleDetails,
} from "@crm/contracts";
import { C_FIELDS, OPTION_IMPACT, WEIGHT_PROFILES, type WeightProfile } from "@crm/encoding";
import { conditionsFromText } from "../parser/rules.js";
import { accidentKeyKo, checkAccidentKey, checkFloodFree } from "./judgments.js";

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

/**
 * Codebook buyer-preference names (`filters.buyer_preferences`, MD §13) for the keys that have one: 무사고 / 0판 / 무사고
 * 도장 n판 rule out an exchange (무사고·무교환), 차대·골격 사고 없음 is the legal no-accident reading. A literal 도장 n판
 * (교환 counts as 판) and 차대·골격 사고 있음 have none.
 */
function accidentPreference(a: Pick<AccidentWish, "policy" | "n" | "strict" | "frame_clean">): string | null {
  if (a.policy === "no_judgment" || (a.policy === "paint_max" && (!a.n || a.strict))) return "무사고·무교환";
  if (a.policy === "frame_clean" || (a.policy === "paint_max" && a.frame_clean)) return "법정 무사고(단순수리 포함)";
  return null;
}
const FLOOD_PREFERENCE = "침수 이력 없음";

/** The X2 accident filter of a wish; null for `any` without 침수 or for "0판 미만" (no filter). */
export function accidentFilter(a: AccidentWish | undefined, opts: { frameCountsPaint?: boolean } = {}): AccidentFilter | null {
  if (!a || (a.policy === "any" && !a.flood_free)) return null;
  const n = a.n ?? 0;
  if (a.policy === "paint_max" && a.op === "lt" && n < 1) {
    // "0판 미만" is no count; a 차대·골격 사고 없음 stated with it stays the frame key
    if (a.frame_clean) return { policy: "frame_clean", ...(opts.frameCountsPaint === false ? { frame_counts_paint: false } : {}), ...(a.flood_free ? { flood_free: true } : {}), on_unknown: "review" };
    return a.flood_free ? { policy: "any", flood_free: true, on_unknown: "review" } : null;
  }
  return {
    policy: a.policy,
    ...(a.policy === "paint_max"
      ? { n, ...(a.op === "lt" ? { op: "lt" as const } : {}), ...(a.strict ? { strict: true } : {}), ...(a.frame_clean ? { frame_clean: true } : {}) }
      : {}),
    ...(opts.frameCountsPaint === false ? { frame_counts_paint: false } : {}),
    ...(a.flood_free ? { flood_free: true } : {}),
    on_unknown: "review",
  };
}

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
 * one is also in options_required), the accident wish as the user's key (op lt and strict carried over). Codes and raw values only - AUTO
 * AUCTION ANALYSIS builds slot values. `frameCountsPaint` false (config accident_frame_counts_paint) goes into
 * the accident filter so both sides read 도장 on a frame position the same way.
 */
export function encodeConditions(c: Conditions, opts: { frameCountsPaint?: boolean } = {}): ConditionEncoding {
  const wanted = c.colors ?? [];
  // a group both wanted and excluded keeps the wish, as the rule parser reads it (conditions.ts readColors): the
  // Claude parser may send both, and excluding the group would remove the colour asked for
  const excluded = (c.colors_excluded ?? []).filter((g) => !wanted.some((w) => w.group === g));
  const mustColors = wanted.filter((w) => w.need === "must").map((w) => w.group);
  const a = c.accident;
  const accident = accidentFilter(a, opts);
  const preference = a ? accidentPreference(a) : null;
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
    buyer_preferences: [...(preference ? [preference] : []), ...(a?.flood_free ? [FLOOD_PREFERENCE] : [])],
    c_block: wanted.length
      ? { fields: { color4: [...new Set(wanted.map((w) => w.group))] }, source: { color4: wanted.map((w) => w.term).join(", ") }, unknown_credit: UNKNOWN_CREDIT }
      : null,
    o_block: options.length ? { groups: options.map((o) => ({ any_of: [...o.any_of] })), unknown_credit: UNKNOWN_CREDIT } : null,
  };
}

/**
 * What the checks read off one lot: an X3 result's returned values (or the trial stand-in's own lot). `c` = the
 * lot's C codes (X3 `c_profile`, else decoded from the X5 vector); a missing part is unknown, never "no".
 */
export interface LotEvidence {
  details?: VehicleDetails | null;
  group?: GroupInfo | null;
  c?: Readonly<Record<string, readonly string[]>> | null;
  options?: SearchResult["options"];
  accident?: AccidentJudgment | null;
}

// ------------------------------------------------------------------ hard checks

export function checkSeats(f: Pick<SeatsFilter, "values" | "min" | "max">, seats: number | null | undefined): Check {
  if (seats === null || seats === undefined) return "unknown";
  if (f.values?.length && !f.values.includes(seats)) return "fail";
  if (f.min !== undefined && seats < f.min) return "fail";
  if (f.max !== undefined && seats > f.max) return "fail";
  return "pass";
}

/**
 * 승차인원·인승 of a lot (AAA_SEARCH_CONTRACT §2.4): the detail seats (the 인승 field or an `N인승` name token,
 * source `spec` unless AUTO AUCTION ANALYSIS already filled it from the 하위군), else the 하위군 seats value
 * ("9인승" -> 9, source `subgroup`), else unknown.
 */
export function lotSeats(ev: Pick<LotEvidence, "details" | "group"> | null | undefined): { seats: number | null; source: "spec" | "subgroup" | null } {
  const d = ev?.details;
  if (d && d.seats !== null && d.seats !== undefined) return { seats: d.seats, source: d.seats_source === "subgroup" ? "subgroup" : "spec" };
  const m = ev?.group?.sub?.values?.seats?.match(/^(\d{1,2})\s*인승$/);
  const n = m ? Number(m[1]) : NaN;
  return n >= 2 && n <= 45 ? { seats: n, source: "subgroup" } : { seats: null, source: null };
}

/** Observed options only: an imputed code is unknown, a code missing from an existing option list is absent. */
export function checkOption(anyOf: readonly string[], o: SearchResult["options"] | null | undefined): Check {
  if (!o?.coverage) return "unknown";
  if (o.present.some((x) => anyOf.includes(x))) return "pass";
  if ((o.imputed ?? []).some((x) => anyOf.includes(x))) return "unknown";
  return "fail";
}

/** The lot's colour group: the detail colour, else its C code (also decoded from the X5 vector). */
export function lotColor(ev: LotEvidence | null | undefined): ColorGroup | null {
  return (ev?.details?.color.group4 ?? (ev?.c?.color4?.[0] as ColorGroup | undefined)) ?? null;
}

export function checkColor(anyOf: readonly string[], ev: LotEvidence | null | undefined): Check {
  const g = lotColor(ev);
  return g === null ? "unknown" : anyOf.includes(g) ? "pass" : "fail";
}

export function checkColorExcluded(excluded: readonly string[], ev: LotEvidence | null | undefined): Check {
  const g = lotColor(ev);
  return g === null ? "unknown" : excluded.includes(g) ? "fail" : "pass";
}

const worst = (checks: readonly Check[]): Check => (checks.includes("fail") ? "fail" : checks.includes("unknown") ? "unknown" : "pass");

/** The accident key and 침수 이력 없음 on a lot's judgment (./judgments.ts). */
export function checkAccident(f: Pick<AccidentFilter, "policy" | "n" | "op" | "strict" | "frame_clean" | "frame_counts_paint" | "flood_free">, j: AccidentJudgment | null | undefined): Check {
  return worst([checkAccidentKey(f, j), ...(f.flood_free ? [checkFloodFree(j)] : [])]);
}

// ------------------------------------------------------------------ labels

const COLOR_EN: Readonly<Record<string, string>> = { CG_WHITE: "white", CG_BLACK: "black", CG_GRAYSILVER: "grey/silver", CG_CHROMATIC: "colour (chromatic)" };
const COLOR_KO: Readonly<Record<string, string>> = { CG_WHITE: "흰색·진주", CG_BLACK: "검정", CG_GRAYSILVER: "회색·은색", CG_CHROMATIC: "유채색" };
const OPTION_EN: Readonly<Record<string, string>> = { OP_SUNROOF: "sunroof", OP_PANORAMA: "panorama roof", OP_NAVI: "navigation", OP_SMART_KEY: "smart key" };
const OPTION_KO: Readonly<Record<string, string>> = { OP_SUNROOF: "썬루프", OP_PANORAMA: "파노라마 썬루프", OP_NAVI: "내비게이션", OP_SMART_KEY: "스마트키" };
const optionName = (anyOf: readonly string[], names: Readonly<Record<string, string>>): string => names[anyOf[0]!] ?? anyOf[0]!;

/** An accident wish in the user's wording (the 읽은 조건 card): "무사고 — 판정 값 전무", "도장 2판 미만", "무사고 도장 1판 이하". */
export function accidentPolicyKo(a: Pick<AccidentWish, "policy" | "n" | "op" | "strict" | "frame_clean">): string {
  return accidentKeyKo(a);
}

const seatsText = (f: Pick<SeatsFilter, "values" | "min" | "max">): string =>
  [f.values?.length ? `${f.values.join("/")}인승` : null, f.min !== undefined ? `${f.min}인승 이상` : null, f.max !== undefined ? `${f.max}인승 이하` : null].filter(Boolean).join(", ");

/** One hard condition on one lot. `relaxable` failures (colour) may come back as labelled relaxed alternatives. */
export interface ConditionCheck {
  /** The X2 filter it belongs to (X3 `checks` key); a colour exclusion is `exclude_codes.color4`. */
  filter: Extract<CheckKey, "seats" | "options_required" | "color4" | "accident" | "exclude_codes.color4">;
  check: Check;
  /** For the approver: a short English pass label, or "미확인: …" when unknown. */
  label: string;
  relaxable: boolean;
}

/**
 * Every hard condition of the X2 filters on a lot's values, the same predicates the search side applies. When
 * the values cannot decide and X3 says the search side checked it (`checks` pass), that counts.
 */
export function checkConditions(filters: Filters, ev: LotEvidence | null | undefined, x3Checks?: Readonly<Partial<Record<CheckKey, string>>>): ConditionCheck[] {
  const out: ConditionCheck[] = [];
  const add = (filter: ConditionCheck["filter"], check: Check, pass: string, unknown: string, relaxable = false) => {
    const viaX3 = check === "unknown" && x3Checks?.[filter] === "pass";
    out.push({ filter, check: viaX3 ? "pass" : check, label: viaX3 ? `${filter} checked by X3` : check === "unknown" ? `미확인: ${unknown}` : pass, relaxable });
  };
  if (filters.seats) {
    const { seats, source } = lotSeats(ev);
    add("seats", checkSeats(filters.seats, seats), `seats ${seats ?? "?"}${source === "subgroup" ? " (하위군)" : ""}`, `승차인원 (${seatsText(filters.seats)})`);
  }
  for (const o of filters.options_required ?? []) add("options_required", checkOption(o.any_of, ev?.options), optionName(o.any_of, OPTION_EN), `옵션 ${optionName(o.any_of, OPTION_KO)}`);
  if (filters.color4) {
    const g = lotColor(ev);
    add("color4", checkColor(filters.color4.any_of, ev), `colour ${g ? COLOR_EN[g] : "?"}`, `색상 (${filters.color4.any_of.map((x) => COLOR_KO[x] ?? x).join("/")}만)`, true);
  }
  const excluded = filters.exclude_codes?.color4 ?? [];
  if (excluded.length) {
    const g = lotColor(ev);
    add("exclude_codes.color4", checkColorExcluded(excluded, ev), `colour ${g ? COLOR_EN[g] : "?"} (not ${excluded.map((x) => COLOR_EN[x] ?? x).join("/")})`, `색상 (${excluded.map((x) => COLOR_KO[x] ?? x).join("/")} 제외)`, true);
  }
  if (filters.accident) {
    const f = filters.accident;
    const key = checkAccidentKey(f, ev?.accident);
    const flood = f.flood_free ? checkFloodFree(ev?.accident) : "pass";
    const unknown = [key === "unknown" ? `사고 (${accidentKeyKo(f)})` : null, flood === "unknown" ? "침수 이력" : null].filter(Boolean).join(", ");
    const keyText = f.policy === "paint_max" ? `${f.policy} ${f.op === "lt" ? "<" : "≤"} ${f.n ?? 0}${f.strict ? " strict" : ""}${f.frame_clean ? " frame_clean" : ""}` : f.policy;
    const pass = [f.policy !== "any" ? `accident ${keyText}` : null, f.flood_free ? "no flood" : null].filter(Boolean).join(", ");
    add("accident", worst([key, flood]), pass, unknown);
  }
  return out;
}

/** X3 `checks` of the kept lots: per filter, unknown when any of its checks is (FAIL lots never come back). */
export function filterChecks(checks: readonly ConditionCheck[]): Partial<Record<CheckKey, "pass" | "unknown">> {
  const out: Partial<Record<CheckKey, "pass" | "unknown">> = {};
  for (const c of checks) out[c.filter] = out[c.filter] === "unknown" || c.check !== "pass" ? "unknown" : "pass";
  return out;
}

// ------------------------------------------------------------------ soft scores (§4.2)

const C_WEIGHT = new Map(C_FIELDS.map((f) => [f.field, f.weight]));

/** Partial C score: Σ w² s / Σ w² over the requested fields; s = 1 in the set, 0 outside, the unknown credit when the lot does not know. */
export function partialC(block: SearchRequest["c_block"], ev: LotEvidence | null | undefined): number | null {
  if (!block) return null;
  let num = 0;
  let den = 0;
  for (const [field, wanted] of Object.entries(block.fields)) {
    const w2 = (C_WEIGHT.get(field) ?? 1) ** 2;
    if (!w2) continue;
    const codes = field === "color4" ? [lotColor(ev)].filter((x): x is ColorGroup => x !== null) : ev?.c?.[field] ?? [];
    num += w2 * (codes.length ? (codes.some((x) => wanted.includes(x)) ? 1 : 0) : block.unknown_credit);
    den += w2;
  }
  return den ? num / den : null;
}

/** Partial O score: Σ i² s / Σ i² over the option groups (i = impact of the named code); imputed or no option list = the unknown credit. */
export function partialO(block: SearchRequest["o_block"], ev: LotEvidence | null | undefined): number | null {
  if (!block) return null;
  let num = 0;
  let den = 0;
  for (const g of block.groups) {
    const i2 = (OPTION_IMPACT[g.any_of[0]!] ?? 0.5) ** 2;
    const c = checkOption(g.any_of, ev?.options);
    num += i2 * (c === "pass" ? 1 : c === "fail" ? 0 : block.unknown_credit);
    den += i2;
  }
  return den ? num / den : null;
}

/**
 * The final score of process 4.1 (AAA_SEARCH_CONTRACT §1.3): Σ w_b² s_b / Σ w_b² over the blocks the query and
 * the lot both have (null = absent), under a weight profile (`search`: T 1.0, C 0.6, O 0.3, N 0.5). Null without
 * any block.
 */
export function weightedScore(parts: Partial<Record<"T" | "C" | "O" | "N", number | null>>, w: WeightProfile = WEIGHT_PROFILES.search): number | null {
  let num = 0;
  let den = 0;
  for (const [b, s] of Object.entries(parts) as Array<[keyof WeightProfile, number | null]>) {
    if (s === null || s === undefined || !w[b]) continue;
    num += w[b] ** 2 * s;
    den += w[b] ** 2;
  }
  return den ? num / den : null;
}

/**
 * The `search` blend of a lot's block scores: (w_T² cos_T + w_C² C + w_O² O) / Σ w² over the blocks the query
 * has (T 1.0, C 0.6, O 0.3 -> 69.0 % · 24.8 % · 6.2 % with all three).
 */
export function blendScore(cosT: number, c: number | null, o: number | null): number {
  return weightedScore({ T: cosT, C: c, O: o })!;
}

/**
 * Soft preferences on a lot for the approver: the matched ones, and one "미확인(선호): …" line for the ones
 * the lot cannot show (colour and option coverage is 0 today, so this is the common case).
 */
export function preferenceReasons(req: Pick<SearchRequest, "c_block" | "o_block" | "filters">, ev: LotEvidence | null | undefined): string[] {
  const matched: string[] = [];
  const unknown: string[] = [];
  // a must colour or option has its own hard check line
  const wanted = req.filters.color4 ? [] : req.c_block?.fields.color4 ?? [];
  const required = new Set((req.filters.options_required ?? []).map((x) => x.any_of.join()));
  const groups = (req.o_block?.groups ?? []).filter((g) => !required.has(g.any_of.join()));
  if (wanted.length) {
    const g = lotColor(ev);
    if (g === null) unknown.push(`색상 ${wanted.map((x) => COLOR_KO[x] ?? x).join("/")}`);
    else if (wanted.includes(g)) matched.push(`preferred colour ${COLOR_EN[g]}`);
  }
  for (const g of groups) {
    const ck = checkOption(g.any_of, ev?.options);
    if (ck === "pass") matched.push(`option ${optionName(g.any_of, OPTION_EN)}`);
    else if (ck === "unknown") unknown.push(optionName(g.any_of, OPTION_KO));
  }
  return [...matched, ...(unknown.length ? [`미확인(선호): ${unknown.join(", ")}`] : [])];
}
