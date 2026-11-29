/**
 * Labelled evaluation sets for `crm eval-search` (docs/search_quality_methodology.md §3-§4).
 *
 * One JSON object per line: an inquiry text, and either gold grades (lot_key → 0-3, judged against the
 * snapshot the set was made for) or a gold structured intent from which the silver rules of §4.2 grade every
 * lot from its own fields. The intent is written by the labeller, never taken from the parser, so parser
 * defects show up as quality losses instead of grading themselves.
 *
 *   {"id":"ko-01","text":"쏘렌토 디젤 2021년식 이상 5만km 이하","lang":"ko","segment":"domestic",
 *    "intent":{"models":["쏘렌토"],"year_min":2021,"km_max":50000,"fuels":["diesel"]},
 *    "pair":"sorento-21","variant":"base"}
 *
 * Sets made from real inquiries hold customer text: keep them out of the repository (redacted, internal only).
 */
import { AccidentPolicy, ColorGroup, OptionCode, ScopeClass, type ModelScope, type VehicleDetails } from "@crm/contracts";
import { z } from "zod";
import { FUEL_ALIASES } from "../parser/aliases.js";
import { matchAliases } from "../parser/rules.js";
import { canonicalMakes, canonicalModels, listingFuel, listingMake, listingModel, modelFamilies } from "../v6/lots.js";
import { accidentFilter, checkAccident, checkColor, checkOption, checkSeats, lotSeats, type Check, type LotEvidence } from "../v6/requirements.js";

export const MAX_EVAL_TEXT = 2000;

const Year = z.number().int().min(1950).max(2100);
const Seats = z.number().int().min(2).max(45);

/** Gold structured intent (§3 set G): what the customer asked for, as the labeller reads it. */
export const EvalIntent = z
  .object({
    /** Model scope (R4): model names (any alias MODEL_ALIASES knows, else the collector family), makes, classes. */
    models: z.array(z.string().min(1)).default([]),
    makes: z.array(z.string().min(1)).default([]),
    classes: z.array(ScopeClass).default([]),
    /** Declared substitutes (Sorento ↔ Santa Fe): grade 1 at most, out of scope for the wrong-model rate. */
    substitutes: z.array(z.string().min(1)).default([]),
    year_min: Year.nullable().default(null),
    year_max: Year.nullable().default(null),
    km_max: z.number().positive().nullable().default(null),
    /** Offer-price budget in KRW (the price a customer would be quoted, PRD §3 D4). */
    budget_min_krw: z.number().positive().nullable().default(null),
    budget_max_krw: z.number().positive().nullable().default(null),
    /** Parser fuel names or aliases (diesel, 디젤, hybrid …). */
    fuels: z.array(z.string().min(1)).default([]),
    transmission: z.enum(["auto", "manual"]).nullable().default(null),
    seats: z.object({ values: z.array(Seats).optional(), min: Seats.optional(), max: Seats.optional() }).strict().nullable().default(null),
    /** An exclusive colour ("흰색만"): the lot's colour group is one of these. */
    colors: z.array(ColorGroup).default([]),
    /** Must-have options: each group is met by any of its codes ("썬루프" = [OP_SUNROOF, OP_PANORAMA]). */
    options: z.array(z.array(OptionCode).min(1)).default([]),
    /** The user's 외판·골격 판정 key (legacy policy names read as their key): n and op for 외판 n판 도장 이하 / 미만, strict for 무사고 도장 n판, frame_clean for 골격 무사고 도장 n판. */
    accident: z
      .object({
        policy: AccidentPolicy,
        n: z.number().int().min(0).max(14).optional(),
        op: z.enum(["le", "lt"]).optional(),
        strict: z.boolean().optional(),
        frame_clean: z.boolean().optional(),
        flood_free: z.boolean().optional(),
      })
      .strict()
      .transform((a) => (a.n === undefined && a.policy === "paint_max" ? { ...a, n: 0 } : a))
      .nullable()
      .default(null),
  })
  .strict();
export type EvalIntent = z.infer<typeof EvalIntent>;

export const EvalSetLine = z
  .object({
    id: z.string().min(1).max(80),
    text: z.string().min(1).max(MAX_EVAL_TEXT),
    /** Stratum labels (§3): language, segment. The language falls back to the detected one. */
    lang: z.string().min(1).max(8).optional(),
    segment: z.string().min(1).max(40).optional(),
    /** Currency of a k / m amount without one (the customer's quote currency); KRW by default. */
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    intent: EvalIntent.optional(),
    /** Gold grades of judged lots (lot_key → 0-3); unjudged lots fall back to the silver grade, else 0. */
    grades: z.record(z.string().min(1), z.number().int().min(0).max(3)).optional(),
    /** Paraphrase / perturbation groups (§3 set P): lines with the same pair are compared with its base. */
    pair: z.string().min(1).max(80).optional(),
    /** Variant type inside the pair ("base", "ko-en", "spelling", "filler" …); the base is "base" or the first. */
    variant: z.string().min(1).max(40).optional(),
  })
  .strict()
  .refine((l) => l.intent !== undefined || l.grades !== undefined, { message: "needs intent (silver rules) or grades (gold judgements)" });
export type EvalSetLine = z.infer<typeof EvalSetLine>;

export interface EvalSetError {
  /** 1-based line number in the file. */
  line: number;
  /** What is wrong - field paths and rule names only, never the line's text. */
  message: string;
}

/** Parse a JSONL set; blank lines and lines starting with // are skipped. */
export function parseEvalSet(text: string): { lines: EvalSetLine[]; errors: EvalSetError[] } {
  const lines: EvalSetLine[] = [];
  const errors: EvalSetError[] = [];
  const ids = new Set<string>();
  text.split(/\r?\n/).forEach((raw, i) => {
    const s = raw.trim();
    if (!s || s.startsWith("//")) return;
    let data: unknown;
    try {
      data = JSON.parse(s);
    } catch {
      errors.push({ line: i + 1, message: "not a JSON object" });
      return;
    }
    const parsed = EvalSetLine.safeParse(data);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((x) => `${x.path.length ? x.path.join(".") : "line"}: ${x.code === "unrecognized_keys" ? `unknown field ${x.keys.join(", ")}` : x.message}`);
      errors.push({ line: i + 1, message: issues.join("; ") });
      return;
    }
    if (ids.has(parsed.data.id)) {
      errors.push({ line: i + 1, message: `duplicate id` });
      return;
    }
    ids.add(parsed.data.id);
    lines.push(parsed.data);
  });
  return { lines, errors };
}

const fuelName = (f: string): string => matchAliases(f.trim().toLowerCase(), FUEL_ALIASES)[0] ?? f.trim().toLowerCase();

/** Request type stratum (§3): which part of the scope the inquiry names. */
export type RequestType = "model_named" | "make_only" | "class_only" | "none";

export function requestType(scope: Pick<ModelScope, "families" | "makers" | "classes">): RequestType {
  if (scope.families.length) return "model_named";
  if (scope.makers.length) return "make_only";
  if (scope.classes.length) return "class_only";
  return "none";
}

/** The model scope of a gold intent, in the names lots carry (unknown model names are compared as given). */
export function intentScope(intent: EvalIntent): ModelScope {
  const models = canonicalModels(intent.models);
  const makes = canonicalMakes(intent.makes);
  return { families: [...modelFamilies(models.names), ...models.unknown], makers: [...makes.names, ...makes.unknown], classes: [...intent.classes], generations: [], on_unknown: "exclude" };
}

/** Whether the intent names any scope at all (a scope-free intent cannot be violated). */
export function hasScope(scope: Pick<ModelScope, "families" | "makers" | "classes">): boolean {
  return scope.families.length + scope.makers.length + scope.classes.length > 0;
}

/** A lot as the silver rules see it: its 9 details, the values of the 4.2 keys, classes and the offer price it would be quoted. */
export interface GradedLot {
  details: VehicleDetails;
  /** Canonical model and make names (listingModel / listingMake), computed once per lot. */
  model: string;
  make: string;
  /** The returned values of the 4.2 keys (seats, colour, options, accident judgment, C codes). */
  evidence: LotEvidence | undefined;
  /** Scope classes from the C codes; null = unknown (out of any class scope). */
  classes: readonly ScopeClass[] | null;
  /** Offer price in KRW; null when the lot cannot be offered (no applied price, sold, won by others). */
  offer_price: number | null;
}

export function gradedLot(details: VehicleDetails, evidence: LotEvidence | undefined, classes: readonly ScopeClass[] | null, offerPrice: number | null): GradedLot {
  const names = { maker: details.maker, model: details.name.family, generation: details.name.gen, trim: details.name.trim };
  return { details, model: listingModel(names), make: listingMake(names), evidence, classes, offer_price: offerPrice };
}

/**
 * The model-scope rule of METHOD 3 (v6/targeting.ts inScope) on names computed once per lot - alias
 * matching per lot and inquiry would dominate a run over a whole auction day. A test keeps the two equal.
 */
export function lotInScope(scope: Pick<ModelScope, "families" | "makers" | "classes">, lot: Pick<GradedLot, "model" | "make" | "classes">): boolean {
  if (scope.families.length && !scope.families.includes(lot.model)) return false;
  if (scope.makers.length && !scope.makers.includes(lot.make)) return false;
  if (scope.classes.length && !(lot.classes ?? []).some((k) => scope.classes.includes(k))) return false;
  return true;
}

/** An intent with its names resolved once (scope, substitutes, fuels). */
export interface PreparedIntent {
  intent: EvalIntent;
  scope: ModelScope;
  substitutes: ReadonlySet<string>;
  fuels: ReadonlySet<string>;
}

export function prepareIntent(intent: EvalIntent): PreparedIntent {
  const subs = canonicalModels(intent.substitutes);
  return { intent, scope: intentScope(intent), substitutes: new Set([...subs.names, ...subs.unknown]), fuels: new Set(intent.fuels.map(fuelName)) };
}

export interface Tolerances {
  year_tolerance: number;
  mileage_tolerance: number;
  budget_tolerance: number;
}

export interface SilverGrade {
  /** Grade with unknown fields read as "unknown, not a mismatch" (§4.2). */
  grade: number;
  in_scope: boolean;
  /** The grade would be lower if an unknown field failed: left out of precision, counted in coverage. */
  depends_on_unknown: boolean;
  /** Requested fields the lot does not have. */
  unknown: string[];
}

type Soft = "in" | "near" | "out" | "unknown";

/** Inside the CRM tolerance, inside twice that band, or beyond. */
function band(value: number | null, lo: number | null, hi: number | null, tolLo: number, tolHi: number): Soft {
  if (lo === null && hi === null) return "in";
  if (value === null) return "unknown";
  const within = (k: number) => (lo === null || value >= lo - k * tolLo) && (hi === null || value <= hi + k * tolHi);
  return within(1) ? "in" : within(2) ? "near" : "out";
}

function transmissionCheck(want: "auto" | "manual" | null, lot: GradedLot): Check {
  if (!want) return "pass";
  const code = lot.details.transmission.code;
  const codes = code ? [code] : lot.evidence?.c?.transmission ?? [];
  if (!codes.length) return "unknown";
  const manual = codes.includes("TR_MT");
  return (want === "manual") === manual ? "pass" : "fail";
}

/**
 * Silver grade of a lot against a gold intent (§4.2, with the pilot's reading of the in-scope remainder):
 *   3  in scope, every hard field matches, year / mileage / price inside the CRM tolerances
 *   2  in scope, hard fields match, exactly one soft field outside its tolerance but inside twice it
 *   1  a declared substitute, or in scope with a hard field failing or the soft fields further off
 *   0  otherwise
 * Hard fields: fuel, transmission, seats, an exclusive colour, must-have options, the accident policy (the
 * class is part of the scope). The predicates for seats, options, colour and accident are the CRM's own
 * (v6/requirements.ts), so 무사고 means the same here as in METHOD 3. A field the lot does not have is unknown:
 * the grade reads it as met and `depends_on_unknown` says whether a failure would have lowered it.
 */
export function silverGrade(intentIn: EvalIntent | PreparedIntent, lot: GradedLot, tol: Tolerances): SilverGrade {
  const p = "scope" in intentIn ? intentIn : prepareIntent(intentIn);
  const intent = p.intent;
  const in_scope = lotInScope(p.scope, lot);
  const unknown: string[] = [];
  if (!in_scope) return { grade: p.substitutes.has(lot.model) ? 1 : 0, in_scope, depends_on_unknown: false, unknown };
  const hard: Array<[string, Check]> = [];
  if (intent.fuels.length) {
    const fuel = listingFuel({ fuel: lot.details.fuel.code });
    hard.push(["fuel", fuel === null ? "unknown" : p.fuels.has(fuel) ? "pass" : "fail"]);
  }
  if (intent.transmission) hard.push(["transmission", transmissionCheck(intent.transmission, lot)]);
  if (intent.seats) hard.push(["seats", checkSeats(intent.seats, lotSeats({ details: lot.details, group: lot.evidence?.group }).seats)]);
  if (intent.colors.length) hard.push(["color", checkColor(intent.colors, { details: lot.details, ...lot.evidence })]);
  intent.options.forEach((group) => hard.push(["options", checkOption(group, lot.evidence?.options)]));
  if (intent.accident) {
    // the same key METHOD 3 sends; "0판 미만" or `any` without 침수 is no condition
    const key = accidentFilter({ ...intent.accident, term: "" });
    if (key) hard.push(["accident", checkAccident(key, lot.evidence?.accident)]);
  }
  const soft: Array<[string, Soft]> = [
    ["year", band(lot.details.year, intent.year_min, intent.year_max, tol.year_tolerance, tol.year_tolerance)],
    ["mileage", band(lot.details.km, null, intent.km_max, 0, (intent.km_max ?? 0) * tol.mileage_tolerance)],
    ["price", band(lot.offer_price, intent.budget_min_krw, intent.budget_max_krw, (intent.budget_min_krw ?? 0) * tol.budget_tolerance, (intent.budget_max_krw ?? 0) * tol.budget_tolerance)],
  ];
  for (const [field, c] of hard) if (c === "unknown") unknown.push(field);
  for (const [field, s] of soft) if (s === "unknown") unknown.push(field);
  const grade = (unknownMeets: boolean): number => {
    if (hard.some(([, c]) => c === "fail" || (c === "unknown" && !unknownMeets))) return 1;
    const states = soft.map(([, s]) => (s === "unknown" ? (unknownMeets ? "in" : "out") : s));
    if (states.includes("out")) return 1;
    const near = states.filter((s) => s === "near").length;
    return near === 0 ? 3 : near === 1 ? 2 : 1;
  };
  const optimistic = grade(true);
  return { grade: optimistic, in_scope, depends_on_unknown: optimistic !== grade(false), unknown: [...new Set(unknown)] };
}
