/**
 * METHOD 3 - TARGETING & SEARCHING on v6 inputs (PRD §3 R6, P2-P6).
 *
 *   inquiry --(PII-redacted text, embedder sidecar)--> query T (256)
 *   query T --X2 (mode; filters: model scope, applied price = budget ÷ markup, year, mileage, transmission exclude
 *                 codes, seats, must-have options, colour, accident key; soft C color4 and O options)--> AUTO AUCTION ANALYSIS
 *   X3 results (9 details, group, requested-key values, checks) --(model scope, search-score threshold, offer price
 *                 by lot state, conditions on the returned values, constraints, profile / affinity / feedback rerank)--> picks
 *   picks --(channel policy)--> one dispatch plan per recipient, rendered for that recipient (+ sales queue)
 *   dispatch plans wait for a person's approval in the CRM before anything is sent (PRD Q24)
 *
 * A lot outside the requested model scope is never recommended, relaxed alternatives included (R4), nor
 * one below the search-score threshold (R5); an empty result goes to sales (FR-6.4). The structured
 * conditions (R3, ./requirements.ts) are checked again on each lot's returned values: FAIL removes the lot, UNKNOWN
 * keeps it with a "미확인: …" reason for the approver. A result without `group` gets levels 1-2 recomputed
 * (./groups.ts); the group is stored with the vehicle. Version differences
 * in the reply are warnings only (§3 R4). Non-Korean/English inquiries are searched but handed to sales
 * (FR-2.20).
 */
import { randomUUID } from "node:crypto";
import {
  AAA_BASELINE,
  AAA_EMBEDDER_BASELINE,
  AgentConfig,
  scoreThresholdFor,
  SearchRequest,
  type Customer,
  type Inquiry,
  type ModelScope,
  type QuoteCurrency,
  type ScopeClass,
  type SearchResponse,
  type Vehicle,
} from "@crm/contracts";
import { blockCos, encodeF32, isMissingChainNode, observeRelease, referenceScore, tOnly, WEIGHT_PROFILES, type EmbedderClient, type VersionWarning } from "@crm/encoding";
import { checkConstraints } from "../constraints.js";
import { offerPriceForLot, type NotOfferedReason } from "../lot-price.js";
import { renderMessage } from "../message.js";
import { convert, fmtKm } from "../money.js";
import { offerPrice, quoteCurrency } from "../pricing.js";
import { TRANS_ALIASES } from "../parser/aliases.js";
import { WAIVED_AFTER_RE, WAIVED_BEFORE_RE } from "../parser/conditions.js";
import { newId } from "../parser/rules.js";
import { blankPii, redactPii } from "../privacy.js";
import { channelDecision, type QueueReason } from "./channels.js";
import { AUTO_LANGUAGES, detectLanguage, type InquiryLanguage } from "./language.js";
import { groupInputFromDetails, recomputeGroup, relabelSubgroups } from "./groups.js";
import { BODY_CLASSES, canonicalMakes, canonicalModels, listingMake, listingModel, listingOf, lotClasses, lotCodes, lotToVehicle, modelFamilies } from "./lots.js";
import { affinityKey } from "./matching.js";
import type { LotRecord, LotSource, SearchClient } from "./ports.js";
import type { CustomerCluster, CustomerProfile } from "./profiling.js";
import { checkConditions, encodeConditions, inquiryConditions, preferenceReasons, type LotEvidence } from "./requirements.js";

export interface ScoredLot {
  lot_key: string;
  node_id: string | null;
  label: string;
  offer_price: number;
  currency: string;
  search_score: number;
  profile_similarity: number;
  affinity_bonus: number;
  boost: number;
  score: number;
  reasons: string[];
}

/**
 * Why a search hit is not recommended: its price state (lot-price.ts) or a METHOD 3 check. REQUIREMENTS = a
 * structured condition (seats, must-have option, colour, accident) FAILs on the lot's returned values.
 */
export type ExcludedReason = NotOfferedReason | "CONSTRAINTS" | "REQUIREMENTS" | "MODEL_SCOPE" | "BELOW_THRESHOLD" | "MODEL_UNRESOLVED";

/**
 * Why a customer goes to the sales queue instead of a dispatch plan. The empty-result reasons follow
 * FR-6.4: NO_RESULTS (no hit inside the model scope), BELOW_THRESHOLD (no in-scope hit reached the
 * search-score threshold), NO_MATCH (in-scope hits, none offerable within the conditions - relaxed
 * alternatives stay internal). OPTED_OUT: the inquirer withdrew all consent after asking (crm_consents).
 */
export type SalesReason = QueueReason | "LANGUAGE" | "MODEL_UNRESOLVED" | "NO_RESULTS" | "BELOW_THRESHOLD" | "NO_MATCH" | "OPTED_OUT";

export interface DispatchPlan {
  dispatch_id: string;
  inquiry_id: string;
  customer_cluster_id: number | null;
  /** Every plan starts waiting for approval; only an approved one reaches the outbox (PRD Q24). */
  status: "pending_approval";
  channel: string;
  /** Quote currency of the body: KRW base, or the USD / EUR conversion. */
  currency: QuoteCurrency;
  /**
   * One recipient: the body is rendered for that customer (name, language, currency), so it never
   * carries another customer's name or inquiry id (whatsapp-design §11 F1).
   */
  recipient_ids: string[];
  lot_keys: string[];
  subject: string;
  body: string;
  created_at: string;
}

/** The model scope of an inquiry (R4) as sent in X2 `filters.scope` and checked again on every X3 hit. */
export interface InquiryScope extends ModelScope {
  /** Requested model, make or body names no alias resolves: the inquiry is MODEL_UNRESOLVED (no picks, sales). */
  unresolved: string[];
  /** Only a class was named ("SUV 아무거나", "경차"): their positives score low, so the picks say so. */
  class_only: boolean;
}

/**
 * The search-score gate of one request (R5): keep a hit only with its similarity (gateScore) ≥ cut. `top` and
 * `cut` are on that similarity.
 */
export interface ThresholdApplied {
  /** Embedder fingerprint of the release the query T came from; the gate is calibrated per fingerprint. */
  fingerprint: string;
  /** Whether the fingerprint has its own row or the default applied. */
  scope: "fingerprint" | "default";
  /** null = not calibrated for this fingerprint (보정 전). */
  abs: number | null;
  rel: number;
  /** Top similarity (gateScore) among the in-scope hits; null without any. */
  top: number | null;
  /** max(abs, rel × top); null without in-scope hits (-Infinity when neither floor is set). */
  cut: number | null;
}

/**
 * The similarity the threshold reads (R5, quality-methodology §10): the T cosine of the X3 hit (block_cos.T),
 * or its score when the reply has no T. Under the `search` profile the score blends in the soft colour and
 * option scores (requirements.ts blendScore), which would move the calibrated floor with every preference
 * the customer names (0.40 acts as about 0.36 with a colour wish and no colour data); the thresholds were
 * calibrated on T alone.
 */
export function gateScore(r: { score: number; block_cos?: Readonly<Record<string, number>> }): number {
  const t = r.block_cos?.["T"];
  return typeof t === "number" && Number.isFinite(t) ? t : r.score;
}

export interface TargetingResult {
  search_id: string;
  request_id: string;
  release_id: string;
  inquiry_id: string;
  customer_id: string;
  customer_cluster_id: number | null;
  language: InquiryLanguage;
  handoff: "LANGUAGE" | null;
  warnings: VersionWarning[];
  node_hits: Array<{ node_id: string; count: number; best_score: number }>;
  lots: ScoredLot[];
  excluded: Array<{ lot_key: string; reason: ExcludedReason }>;
  relaxed: boolean;
  scope: InquiryScope;
  threshold: ThresholdApplied;
  dispatches: DispatchPlan[];
  queued_for_sales: Array<{ customer_id: string; reason: SalesReason }>;
  /** Lots as CRM vehicles (snapshot to store with the result). */
  vehicles: Vehicle[];
  /** The query T (256) sent in X2 - kept for the VECTOR GRAPH Search node. */
  query_t: number[];
  created_at: string;
}

export interface TargetingContext {
  customers: ReadonlyMap<string, Customer>;
  profiles: ReadonlyMap<string, CustomerProfile>;
  customerClusters: readonly CustomerCluster[];
  affinity: Readonly<Record<string, number>>;
  lotBoost: Readonly<Record<string, number>>;
  /** customer_id -> time of their latest inquiry (last inbound message). */
  lastInbound: ReadonlyMap<string, string>;
  /** customer_id -> their current consent withdrawal (crm_consents); none = no withdrawal on record. */
  optedOut?: ReadonlyMap<string, ConsentWithdrawal>;
}

/** A customer's newest withdrawal: "all" (no message at all) or "marketing" (no offer they did not ask for). */
export interface ConsentWithdrawal {
  scope: "all" | "marketing";
  at: string;
}

/**
 * Whether a withdrawal stops a plan for this recipient: the inquirer only by an "all" withdrawal made after the
 * inquiry (a request written after a STOP is a conversation the customer started again); a similar customer,
 * who did not ask, by any withdrawal. Checked when the plan is made and again when it is approved.
 */
export function consentBlocks(w: ConsentWithdrawal | null | undefined, recipientId: string, inquiry: Pick<Inquiry, "customer_id" | "created_at">): boolean {
  if (!w) return false;
  if (recipientId !== inquiry.customer_id) return true;
  return w.scope === "all" && Date.parse(w.at) >= Date.parse(inquiry.created_at);
}

export interface TargetingDeps {
  search: SearchClient;
  embedder: EmbedderClient;
  /** X5, for the lot vectors of the results (profile rerank); optional. */
  lots?: LotSource;
}

/** Text the query T is built from: the redacted message, or the structured fields when there is no text. */
export function queryText(q: Inquiry): string {
  if (q.text && q.text.trim()) return redactPii(q.text).text;
  const parts = [
    q.year_min && q.year_max && q.year_min === q.year_max ? String(q.year_min) : [q.year_min, q.year_max].filter(Boolean).join("-"),
    ...q.makes,
    ...q.models,
    ...q.fuels,
    ...q.body_types,
    ...q.transmissions,
  ];
  return parts.filter(Boolean).join(" ");
}

/**
 * X2 exclusions for a request naming one transmission (PRD C.2: negative conditions are filters):
 * "auto" drops manual lots; "manual" drops every automatic kind, semi-automatic and EV reduction gear included.
 */
const TRANSMISSION_EXCLUDES: Readonly<Record<string, readonly string[]>> = {
  auto: ["TR_MT"],
  manual: ["TR_AT", "TR_CVT", "TR_DCT", "TR_SAT", "TR_RED"],
};
const TRANSMISSION_NAMES = new Map<string, string>(TRANS_ALIASES);

/** `filters.exclude_codes` for the inquiry: a single known transmission only; both or none exclude nothing. */
export function excludeCodes(q: Inquiry): Record<string, string[]> {
  const kinds = new Set(q.transmissions.map((t) => TRANSMISSION_NAMES.get(t.trim().toLowerCase()) ?? null));
  const only = kinds.size === 1 ? [...kinds][0] : null;
  return only ? { transmission: [...TRANSMISSION_EXCLUDES[only]!] } : {};
}

/**
 * Requirements the CRM cannot check yet (the X3 details have no cab, drive or special body): each found pattern
 * gives its label. Seats, colour, options and the accident condition are checked on the X3 values
 * (./requirements.ts); 경차 is the light class of the model scope.
 */
const UNCHECKED: ReadonlyArray<readonly [RegExp, (m: RegExpExecArray) => string]> = [
  [/더블\s*캡|(?<![a-z])(?:double|crew)[\s-]*cab(?![a-z])/gu, () => "double cab"],
  [/(?<![a-z0-9])(?:4wd|4x4)(?![a-z0-9])|사륜|4륜/gu, () => "4WD"],
  [/(?<![a-z0-9])awd(?![a-z0-9])/gu, () => "AWD"],
  [/(?<![a-z0-9])2wd(?![a-z0-9])/gu, () => "2WD"],
  [/냉동(?!고)|냉장(?!고)/gu, () => "refrigerated"], // not 냉장고 / 냉동고 (a fridge as cargo)
  [/탑차/gu, () => "box body"],
  [/윙바디/gu, () => "wing body"],
  [/덤프/gu, () => "dump body"],
  [/파워게이트/gu, () => "power gate"],
  [/어린이\s*버스|(?<![a-z])school\s*bus(?![a-z])/gu, () => "school bus"],
  [/(?<![a-z])mini[\s-]?bus(?![a-z])/gu, () => "minibus"],
  [/(?<![가-힣])경차|(?<![a-z])(?:light|kei)\s+car(?![a-z])/gu, () => "light car"], // not 친환경차
];

/** Labels of the requirements in the inquiry text the CRM cannot check, in order of appearance (waived ones left out). */
export function uncheckedTerms(text: string | null): string[] {
  if (!text) return [];
  const low = blankPii(text).toLowerCase();
  const found: Array<{ at: number; label: string }> = [];
  for (const [re, label] of UNCHECKED) {
    for (const m of low.matchAll(re)) {
      if (WAIVED_AFTER_RE.test(low.slice(m.index + m[0].length)) || WAIVED_BEFORE_RE.test(low.slice(0, m.index))) continue;
      found.push({ at: m.index, label: label(m) });
    }
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.label))];
}

const LIGHT_CAR = "light car";
/** Models the collector files under 현대 or 제네시스 (modelScope). */
const GENESIS_MODELS: ReadonlySet<string> = new Set(["genesis sedan", "genesis coupe", "eq900", "g70", "g80", "g90", "gv60", "gv70", "gv80"]);
const RELAXED_REASON = "relaxed: year / mileage / price tolerance widened - alternatives for sales review";
const RELAXED_COLOUR_REASON = "relaxed: colour - alternatives for sales review";

/**
 * The model scope of an inquiry (R4): requested models as MODEL_ALIASES canonicals (exact names, never a
 * prefix or suffix match) with the covered children of a family name (modelFamilies: "아이오닉" = every
 * Ioniq, "Rexton" = the SUV only), makes, and classes from the parsed body types plus 경차 / light car in the
 * text (unless waived). Names no alias resolves - and the model names the parser found after a make but could
 * not resolve (`models_unresolved`) - are listed as unresolved instead of being dropped. The Genesis models
 * sit under either make (the collector files the Hyundai-badged 제네시스 and the Genesis Coupe under 현대, the G80
 * under 제네시스; buyers say "Genesis DH" and "Hyundai G80"): with one of them named, Hyundai and Genesis each
 * take the other's lots too - the families still decide the model.
 */
export function modelScope(q: Pick<Inquiry, "models" | "makes" | "body_types" | "text" | "models_unresolved">): InquiryScope {
  const models = canonicalModels(q.models);
  const makes = canonicalMakes(q.makes);
  const classes = new Set<ScopeClass>();
  const unresolved = [...models.unknown, ...makes.unknown, ...(q.models_unresolved ?? []).map((m) => m.trim().toLowerCase()).filter(Boolean)];
  for (const b of q.body_types) {
    const name = b.trim().toLowerCase();
    if (!name) continue;
    // own keys only: a parsed body type is free text ("constructor", "__proto__")
    const k = Object.hasOwn(BODY_CLASSES, name) ? BODY_CLASSES[name] : undefined;
    if (k) classes.add(k);
    else unresolved.push(name);
  }
  if (uncheckedTerms(q.text).includes(LIGHT_CAR)) classes.add("light");
  const families = modelFamilies(models.names);
  const genesis = families.some((f) => GENESIS_MODELS.has(f)) && makes.names.some((m) => m === "hyundai" || m === "genesis");
  return {
    families,
    makers: genesis ? [...new Set([...makes.names, "hyundai", "genesis"])] : makes.names,
    classes: [...classes],
    // 차종·세대 scope: the parser does not read generations yet
    generations: [],
    on_unknown: "exclude",
    unresolved: [...new Set(unresolved)],
    class_only: classes.size > 0 && models.names.length === 0 && makes.names.length === 0,
  };
}

/** Whether a hit is inside the scope; a set part with an unknown lot value is outside (`on_unknown: exclude`). */
export function inScope(scope: Pick<ModelScope, "families" | "makers" | "classes">, listing: Pick<LotRecord["listing"], "maker" | "model" | "generation" | "trim">, classes: readonly ScopeClass[] | null): boolean {
  if (scope.families.length && !scope.families.includes(listingModel(listing))) return false;
  if (scope.makers.length && !scope.makers.includes(listingMake(listing))) return false;
  if (scope.classes.length && !(classes ?? []).some((k) => scope.classes.includes(k))) return false;
  return true;
}

const scopeFilter = (s: InquiryScope): ModelScope | null =>
  s.families.length || s.makers.length || s.classes.length ? { families: s.families, makers: s.makers, classes: s.classes, generations: s.generations, on_unknown: "exclude" } : null;

/**
 * Relaxed alternatives may widen only the year (±1 more), mileage and price tolerances (twice the
 * configured ones) - never the scope, the fuel or the threshold. Returns what had to be widened, or null
 * when even the widened check fails.
 */
function relaxedCheck(q: Inquiry, v: Vehicle, cfg: AgentConfig): string[] | null {
  const wide = { ...cfg, year_tolerance: cfg.year_tolerance + 1, mileage_tolerance: cfg.mileage_tolerance * 2, budget_tolerance: cfg.budget_tolerance * 2 };
  if (checkConstraints(q, v, wide) === null) return null;
  const out: string[] = [];
  if ((q.year_min !== null && v.year < q.year_min - cfg.year_tolerance) || (q.year_max !== null && v.year > q.year_max + cfg.year_tolerance)) out.push(`year ${v.year} relaxed (±${wide.year_tolerance})`);
  if (q.mileage_max !== null && v.mileage_km > q.mileage_max * (1 + cfg.mileage_tolerance)) out.push(`mileage ${fmtKm(v.mileage_km)} relaxed`);
  const price = offerPrice(v, cfg);
  const bmax = convert(q.budget_max, q.currency, v.currency, cfg.fx_rates);
  const bmin = convert(q.budget_min, q.currency, v.currency, cfg.fx_rates);
  if (price !== null && ((bmax !== null && price > bmax * (1 + cfg.budget_tolerance)) || (bmin !== null && price < bmin * (1 - cfg.budget_tolerance)))) out.push("price tolerance relaxed");
  return out;
}

export function buildSearchRequest(
  q: Inquiry,
  customer: Customer | undefined,
  t: Float32Array,
  release: { release_id: string; embedder_fingerprint: string },
  lang: InquiryLanguage,
  now: string,
  cfg: AgentConfig,
): SearchRequest {
  const tol = cfg.budget_tolerance;
  const toManwon = (krw: number | null, f: number) => (krw === null ? null : (krw * f) / cfg.offer_markup / 10_000);
  const bmax = convert(q.budget_max, q.currency, "KRW", cfg.fx_rates);
  const bmin = convert(q.budget_min, q.currency, "KRW", cfg.fx_rates);
  const text = queryText(q);
  const cond = encodeConditions(inquiryConditions(q), { frameCountsPaint: cfg.accident_frame_counts_paint });
  const exclude = { ...excludeCodes(q), ...(cond.exclude_color4.length ? { color4: cond.exclude_color4 } : {}) };
  return SearchRequest.parse({
    request_id: randomUUID(),
    release_id: release.release_id,
    codebook: AAA_BASELINE.codebook,
    embedder: {
      model: AAA_EMBEDDER_BASELINE.model_id,
      runtime: `${AAA_EMBEDDER_BASELINE.language}/onnxruntime-cpu`,
      prefix: "query: ",
      projection: "mrl256-l2",
      fingerprint: release.embedder_fingerprint,
    },
    origin: { system: "crm-agent", customer_id: q.customer_id, inquiry_id: q.inquiry_id, channel: customer?.channel ?? "unknown" },
    // soft C / O preferences switch to the search profile (FR-2.13); a T-only query stays buyer_text
    profile: cond.c_block || cond.o_block ? "search" : "buyer_text",
    mode: "model",
    chunks: [
      {
        chunk_id: "c1",
        header: { source: "inquiry", date: q.created_at.slice(0, 10), section: "body", vin11: null, lang, lang_src: lang, translated: false },
        tokens: Math.max(1, Math.ceil(text.length / 4)),
        t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(t) },
      },
    ],
    blocks_present: ["T", ...(cond.c_block ? (["C"] as const) : []), ...(cond.o_block ? (["O"] as const) : [])],
    c_block: cond.c_block,
    o_block: cond.o_block,
    deadline: { lane: "interactive", expires_at: new Date(Date.parse(now) + 30_000).toISOString() },
    filters: {
      applied_price_max_manwon: toManwon(bmax, 1 + tol),
      applied_price_min_manwon: toManwon(bmin, 1 - tol),
      year_min: q.year_min === null ? null : q.year_min - cfg.year_tolerance,
      year_max: q.year_max === null ? null : q.year_max + cfg.year_tolerance,
      mileage_max_km: q.mileage_max === null ? null : q.mileage_max * (1 + cfg.mileage_tolerance),
      buyer_preferences: cond.buyer_preferences,
      exclude_codes: exclude,
      scope: scopeFilter(modelScope(q)),
      ...cond.filters,
    },
    params: { k: cfg.top_vehicles * cfg.search_k_factor },
    return: { path: true, block_scores: true, comparables: false },
  });
}

export async function target(inquiry: Inquiry, ctx: TargetingContext, deps: TargetingDeps, now: string, cfgIn: Partial<AgentConfig> = {}): Promise<TargetingResult> {
  const cfg = AgentConfig.parse(cfgIn);
  const customer = ctx.customers.get(inquiry.customer_id);
  const profile = ctx.profiles.get(inquiry.customer_id);
  const lang = detectLanguage(inquiry.text ?? queryText(inquiry));
  const [t] = await deps.embedder.embedQueries([queryText(inquiry)]);
  const release = await deps.embedder.release();
  const request = buildSearchRequest(inquiry, customer, t!, release, lang, now, cfg);
  const response: SearchResponse = await deps.search.search(request);

  const warnings: VersionWarning[] = [
    ...observeRelease({ ...AAA_BASELINE, release_id: release.release_id, embedder_fingerprint: release.embedder_fingerprint }, {
      codebook: response.codebook,
      encoder_version: response.encoder_version,
    }),
    ...response.warnings.map((w) => ({ code: w.code, detail: w.detail ?? "reported by AUTO AUCTION ANALYSIS" })),
  ];

  const keys = response.results.map((r) => r.lot_key);
  const x5 = new Map<string, LotRecord>();
  if (deps.lots && keys.length) {
    for (const lot of await deps.lots.getLots(response.release_id, keys)) x5.set(lot.lot_key, lot);
  }
  const ccId = profile?.cluster_id ?? null;
  const profileVec = profile?.preference ?? null;
  const weights = WEIGHT_PROFILES[cfg.weight_profile];
  // the class is checked by the scope on the lot's C codes; Vehicle.body_type is not filled from X3
  const plain = { ...inquiry, body_types: [] as string[] };
  const scope = modelScope(inquiry);
  // requirements the reply cannot show yet go on every pick for the approver: the transmission is left to
  // X2's exclude_codes, the rest (cab, drive, special body) is not checked at all; 경차 is the light class
  const unchecked = uncheckedTerms(inquiry.text).filter((term) => term !== LIGHT_CAR);
  const notes = [
    ...(request.filters.exclude_codes.transmission ? ["transmission filtered by X2, not checked by the CRM"] : []),
    ...(unchecked.length ? [`not checked: ${unchecked.join(", ")}`] : []),
    ...(scope.class_only ? ["class-only request"] : []),
  ];

  // the group of each result: AAA's, else levels 1-2 recomputed from the details (labels over this result set)
  const codesOf = new Map(response.results.map((r) => [r.lot_key, lotCodes(r.c_profile ? { c: r.c_profile } : undefined, x5.get(r.lot_key)?.vector).codes] as const));
  const missing = response.results.filter((r) => !r.group);
  const recomputed = new Map(relabelSubgroups(missing.map((r) => recomputeGroup(groupInputFromDetails(r.details, codesOf.get(r.lot_key) ?? null)))).map((g, i) => [missing[i]!.lot_key, g] as const));

  // R4 then R5: the scope decides which hits count at all, the threshold is relative to the best of those
  const judged = response.results.map((r) => {
    const own = x5.get(r.lot_key);
    // the customer-visible fields from the X3 details; house and entry from the lot key, the date from X5 (internal)
    const listing = listingOf(r.details, r.lot_key, own?.listing ?? null);
    const lot: LotRecord | null = listing ? { lot_key: r.lot_key, release_id: response.release_id, vector: own?.vector ?? null, path: r.path, price: r.price, listing } : null;
    const codes = codesOf.get(r.lot_key) ?? null;
    const classes = lotClasses(codes);
    const group = r.group ?? recomputed.get(r.lot_key) ?? null;
    // the C codes (colour included) from the X5 vector when X3 has no c_profile
    const evidence: LotEvidence = { details: r.details, group, c: codes, ...(r.options ? { options: r.options } : {}), ...(r.accident ? { accident: r.accident } : {}) };
    return { r, lot, classes, evidence, group, in_scope: listing !== null && inScope(scope, listing, classes) };
  });
  const inScopeScores = judged.filter((j) => j.in_scope).map((j) => gateScore(j.r));
  const gate = scoreThresholdFor(cfg, release.embedder_fingerprint);
  const top = inScopeScores.length ? Math.max(...inScopeScores) : null;
  const threshold: ThresholdApplied = {
    fingerprint: release.embedder_fingerprint,
    scope: gate.scope,
    abs: gate.abs,
    rel: gate.rel,
    top,
    // rel 0 is no relative floor; with rel > 0 a best score ≤ 0 (nothing similar) lets nothing through
    cut: top === null ? null : Math.max(gate.abs ?? -Infinity, gate.rel > 0 ? gate.rel * top : -Infinity),
  };

  const scored: ScoredLot[] = [];
  const alternatives: ScoredLot[] = [];
  const excluded: TargetingResult["excluded"] = [];
  const vehicles: Vehicle[] = [];
  let aboveCut = 0;
  for (const { r, lot, classes, evidence, group, in_scope } of judged) {
    const offer = offerPriceForLot(r.price, cfg);
    const vehicle = offer.offer_price === null || !lot ? null : lotToVehicle(lot, r.details, group);
    if (vehicle) vehicles.push(vehicle);
    if (scope.unresolved.length) {
      excluded.push({ lot_key: r.lot_key, reason: "MODEL_UNRESOLVED" });
      continue;
    }
    if (!lot) {
      // no model year: the year constraint and the message cannot be made (the trial never searches such lots)
      excluded.push({ lot_key: r.lot_key, reason: "CONSTRAINTS" });
      continue;
    }
    if (!in_scope) {
      excluded.push({ lot_key: r.lot_key, reason: "MODEL_SCOPE" });
      continue;
    }
    if (threshold.cut === null || gateScore(r) < threshold.cut) {
      excluded.push({ lot_key: r.lot_key, reason: "BELOW_THRESHOLD" });
      continue;
    }
    aboveCut += 1;
    if (!vehicle) {
      excluded.push({ lot_key: r.lot_key, reason: offer.reason ?? "NO_APPLIED_PRICE" });
      continue;
    }
    const node = r.path?.d ?? null;
    const profSim = profileVec && lot.vector ? referenceScore(lot.vector, profileVec, weights) : 0;
    const adj = ccId !== null && node && !isMissingChainNode(node) ? ctx.affinity[affinityKey(ccId, node)] ?? 0 : 0;
    const boost = ctx.lotBoost[r.lot_key] ?? 0;
    const familyMatch = scope.families.includes(vehicle.model);
    const base: ScoredLot = {
      lot_key: r.lot_key,
      node_id: node,
      label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
      offer_price: offer.offer_price!,
      currency: "KRW",
      search_score: r.score,
      profile_similarity: profSim,
      affinity_bonus: cfg.affinity_lambda * adj,
      boost,
      score: r.score + cfg.profile_blend * profSim + cfg.affinity_lambda * adj + boost + (familyMatch ? 0.15 : 0),
      reasons: [],
    };
    const inScopeReasons = [
      ...(familyMatch ? [`model match ${vehicle.model}`] : []),
      ...(scope.classes.length ? [`class ${(classes ?? []).filter((k) => scope.classes.includes(k)).join("/")}`] : []),
    ];
    // R3 conditions on the lot's returned values, the predicates the search side applies: a FAIL is never offered -
    // only a colour may come back as a labelled relaxed alternative; UNKNOWN stays with "미확인: …"
    const checks = checkConditions(request.filters, evidence, r.checks);
    const failed = checks.filter((c) => c.check === "fail");
    if (failed.some((c) => !c.relaxable)) {
      excluded.push({ lot_key: r.lot_key, reason: "REQUIREMENTS" });
      continue;
    }
    const conditionReasons = [...checks.filter((c) => c.check !== "fail").map((c) => c.label), ...preferenceReasons(request, evidence)];
    const reasons = checkConstraints(plain, vehicle, cfg);
    if (reasons === null || failed.length) {
      excluded.push({ lot_key: r.lot_key, reason: reasons === null ? "CONSTRAINTS" : "REQUIREMENTS" });
      const widened = reasons === null ? relaxedCheck(plain, vehicle, cfg) : [];
      if (widened) {
        const why = [...(reasons === null ? [RELAXED_REASON, ...widened] : []), ...(failed.length ? [RELAXED_COLOUR_REASON, ...failed.map((c) => c.label)] : [])];
        alternatives.push({ ...base, reasons: [...why, ...inScopeReasons, ...conditionReasons, ...notes] });
      }
      continue;
    }
    reasons.push(...inScopeReasons, ...conditionReasons, ...notes);
    if (profSim) reasons.push(`customer preference ${profSim.toFixed(2)}`);
    if (adj) reasons.push(`learned affinity ${adj >= 0 ? "+" : ""}${adj.toFixed(2)}`);
    if (boost) reasons.push(`feedback boost ${boost >= 0 ? "+" : ""}${boost.toFixed(2)}`);
    scored.push({ ...base, reasons });
  }
  scored.sort((a, b) => b.score - a.score);
  // fewer than top_vehicles lots in scope stay fewer: no padding with other models or classes
  let picks = scored.slice(0, cfg.top_vehicles);
  let relaxed = false;
  if (!picks.length && alternatives.length) {
    picks = alternatives.sort((a, b) => b.score - a.score).slice(0, 3);
    relaxed = true;
  }

  const hits = new Map<string, { count: number; best_score: number }>();
  for (const r of response.results) {
    const d = r.path?.d;
    if (!d) continue;
    const h = hits.get(d) ?? { count: 0, best_score: -Infinity };
    hits.set(d, { count: h.count + 1, best_score: Math.max(h.best_score, r.score) });
  }

  const result: TargetingResult = {
    search_id: newId("S"),
    request_id: request.request_id,
    release_id: response.release_id,
    inquiry_id: inquiry.inquiry_id,
    customer_id: inquiry.customer_id,
    customer_cluster_id: ccId,
    language: lang,
    handoff: AUTO_LANGUAGES.has(lang) ? null : "LANGUAGE",
    warnings,
    node_hits: [...hits.entries()].map(([node_id, h]) => ({ node_id, ...h })).sort((a, b) => b.best_score - a.best_score),
    lots: picks,
    excluded,
    relaxed,
    scope,
    threshold,
    dispatches: [],
    queued_for_sales: [],
    vehicles,
    query_t: Array.from(t!),
    created_at: now,
  };
  // nothing for the customer: tell sales why (FR-6.4); relaxed alternatives are for sales only by default
  const toSales = (reason: SalesReason): TargetingResult => {
    result.queued_for_sales.push({ customer_id: inquiry.customer_id, reason });
    return result;
  };
  if (scope.unresolved.length) return toSales("MODEL_UNRESOLVED");
  if (!picks.length) return toSales(top === null ? "NO_RESULTS" : aboveCut === 0 ? "BELOW_THRESHOLD" : "NO_MATCH");
  if (relaxed && !cfg.dispatch_relaxed) return toSales("NO_MATCH");
  if (result.handoff) return toSales("LANGUAGE");

  // recipients: the inquirer + similar members of their customer cluster (METHOD 3 output transmission)
  const recipients = [inquiry.customer_id];
  const cluster = ctx.customerClusters.find((c) => c.cluster_id === ccId);
  if (cfg.broadcast_to_cluster && cluster) {
    const qv = tOnly(t!);
    const similar = cluster.member_ids
      .filter((id) => id !== inquiry.customer_id && !consentBlocks(ctx.optedOut?.get(id), id, inquiry))
      .map((id) => ({ id, p: ctx.profiles.get(id) }))
      .filter((x) => x.p?.preference)
      .map((x) => ({ id: x.id, s: blockCos(qv, x.p!.preference!, "T") }))
      .filter((x) => x.s >= cfg.broadcast_min_similarity)
      .sort((a, b) => b.s - a.s)
      .slice(0, Math.max(0, cfg.max_broadcast_recipients - 1));
    recipients.push(...similar.map((x) => x.id));
  }
  // the inquiry itself is an inbound message from its customer, stored yet or not
  const lastInbound = (id: string): string | undefined => {
    const stored = ctx.lastInbound.get(id);
    if (id !== inquiry.customer_id) return stored;
    return !stored || Date.parse(inquiry.created_at) > Date.parse(stored) ? inquiry.created_at : stored;
  };
  // one plan per recipient (F1): the body carries the recipient's own name, language and quote currency, and
  // only the inquirer's plan names the inquiry - a similar customer never sees the inquirer's name or inquiry id
  const vehiclesById = new Map(vehicles.map((v) => [v.vehicle_id, v]));
  const lotRefs = picks.map((p) => ({ vehicle_id: p.lot_key }));
  for (const id of recipients) {
    if (consentBlocks(ctx.optedOut?.get(id), id, inquiry)) {
      result.queued_for_sales.push({ customer_id: id, reason: "OPTED_OUT" });
      continue;
    }
    const who = ctx.customers.get(id);
    const d = channelDecision(who, lastInbound(id), now, cfg);
    if (!d.eligible || !who) {
      result.queued_for_sales.push({ customer_id: id, reason: d.reason ?? "UNKNOWN_CUSTOMER" });
      continue;
    }
    const own = id === inquiry.customer_id;
    const currency = quoteCurrency(who, own ? inquiry : null);
    const { subject, body } = renderMessage(own ? inquiry : null, who, lotRefs, vehiclesById, cfg, { currency });
    result.dispatches.push({
      dispatch_id: newId("D"),
      inquiry_id: inquiry.inquiry_id,
      customer_cluster_id: ccId,
      status: "pending_approval",
      channel: d.channel!,
      currency,
      recipient_ids: [id],
      lot_keys: picks.map((p) => p.lot_key),
      subject,
      body,
      created_at: now,
    });
  }
  return result;
}
