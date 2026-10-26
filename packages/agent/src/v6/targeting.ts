/**
 * METHOD 3 - TARGETING & SEARCHING on v6 inputs (PRD §3 R6, P2-P6).
 *
 *   inquiry --searchMode--> model | spec | class | anything (AAA_SEARCH_CONTRACT §1.4, first match wins)
 *     model     a maker, model, generation or model code: query T of the PII-redacted text, T gate inside the scope
 *     spec      a form spec, or a model and ≥ 4 of the other details as point values: T of the lot-form sentence,
 *               N values, soft C fuel / transmission / colour; T gate inside the scope
 *     class     a class (SUV, 경차 …) and / or only C values (국산 / 수입, fuel, transmission, colour): no T, no T gate;
 *               soft C values, group preferences, a round-robin over 차종·세대 nodes
 *     anything  아무거나 or no vehicle word: with customer data (preference vector or group preferences) the
 *               preference T and the group bonus, else a draw seeded by the inquiry id kept in AAA's order
 *   X2 (mode; filters: model scope with generations, applied price = budget ÷ markup, year, mileage, transmission
 *       exclude codes, seats, must-have options, colour, accident key; soft C and O)--> AUTO AUCTION ANALYSIS
 *   X3 results (9 details, group, requested-key values, checks) --(model scope, search-score threshold, offer price
 *                 by lot state, conditions on the returned values, constraints, profile / affinity / feedback rerank)--> picks
 *   picks --(channel policy)--> one dispatch plan per recipient, rendered for that recipient grouped 차종·세대 > 하위군
 *                 (../message.ts: the 9 details and the offer price; lot keys and X4 items in its numbering) (+ sales queue)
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
  ListingFilter,
  UNKNOWN_CREDIT as UNKNOWN_CREDIT_DEFAULT,
  scoreThresholdFor,
  SearchRequest,
  SpecQuery,
  type ColorGroup,
  type Customer,
  type DispatchMessage,
  type Inquiry,
  type ModelScope,
  type QuoteCurrency,
  type ScopeClass,
  type SearchMode,
  type SearchResponse,
  type Vehicle,
  type VehicleDetails,
} from "@crm/contracts";
import { BLOCKS, blockCos, encodeF32, isMissingChainNode, observeRelease, referenceScore, tOnly, WEIGHT_PROFILES, type EmbedderClient, type VersionWarning } from "@crm/encoding";
import { checkConstraints } from "../constraints.js";
import { listingClockOf, type RoundLookup } from "../listing.js";
import { offerPriceForLot, type NotOfferedReason } from "../lot-price.js";
import { dispatchItems, groupPicks, messageOrder, renderMessage, type MessagePick } from "../message.js";
import { convert, fmtKm } from "../money.js";
import { offerPrice, quoteCurrency } from "../pricing.js";
import { COLOR_ALIASES, FUEL_ALIASES, LOT_MAKE_ALIASES, TRANS_ALIASES } from "../parser/aliases.js";
import { EXCHANGE_COUNT_RE, WAIVED_AFTER_RE, WAIVED_BEFORE_RE, exchangeCountLabel } from "../parser/conditions.js";
import { GENERATION_TABLE } from "../parser/generation-table.js";
import { lotGeneration } from "../parser/generations.js";
import { generationsFromText, matchAliases, newId } from "../parser/rules.js";
import { blankPii, redactPii } from "../privacy.js";
import { channelDecision, type QueueReason } from "./channels.js";
import { AUTO_LANGUAGES, detectLanguage, type InquiryLanguage } from "./language.js";
import { C_LABELS, cProfile, cProfileText, diversifyTies, generationCheck, groupInputFromDetails, nodeStem, pickGroup, recomputeGroup, relabelSubgroups, tableKnowsGeneration, type PickGroup } from "./groups.js";
import { judgmentText } from "./judgments.js";
import { BODY_CLASSES, canonicalMakes, canonicalModels, listingMake, listingModel, listingOf, lotClasses, lotCodes, lotToVehicle, modelFamilies, specSentence, under as isUnder } from "./lots.js";
import { affinityKey } from "./matching.js";
import type { ListingT, LotRecord, LotSource, SearchClient } from "./ports.js";
import { groupPreference, groupPrefKeys, hasCustomerData, type CustomerCluster, type CustomerProfile } from "./profiling.js";
import { checkConditions, encodeConditions, inquiryConditions, lotSeats, preferenceReasons, type Check, type LotEvidence } from "./requirements.js";

export interface ScoredLot {
  lot_key: string;
  /** VIS of the X3 result (VIN 10-17, Q34) - the vehicle identifier on the internal screens; null = no VIN. */
  vis: string | null;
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
  /** The 9 vehicle details of the X3 result (seats from the 하위군 when the details have none) - the customer line. */
  details: VehicleDetails;
  /** 차종·세대 / 하위군 / clusters of the lot (AAA's, else recomputed); cluster names stay internal. */
  group: PickGroup | null;
  /** The 외판·골격 판정 against the requested accident key, for the approver ("판정 2판: …"). */
  judgment?: string;
  /** Class mode: the lot's C 블록 정규화 값 (the six C fields, codes) - approver side. */
  c_profile?: Record<string, string[]>;
  /** Class mode: the requested classes the lot is in (the customer group header names them). */
  classes?: ScopeClass[];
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
 * alternatives stay internal). OPTED_OUT: the inquirer withdrew all consent after asking (crm_consents). KOLON_ONLY:
 * no longer given - until kit 0.12.3 a search whose picks were all KOLON lots went to sales with it (PRD §3 D27 ⑧);
 * since kit 0.12.4 KOLON lots go out like the others (owner 2026-10-19: "1:1 제시도 KOLON 포함"). Kept so the searches
 * stored before still read (cloud/inquiries.ts, trial/hits.ts QUEUE_LABELS).
 */
export type SalesReason = QueueReason | "LANGUAGE" | "MODEL_UNRESOLVED" | "NO_RESULTS" | "BELOW_THRESHOLD" | "NO_MATCH" | "OPTED_OUT" | "KOLON_ONLY";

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
  /** The lots in the numbered order of the body (차종·세대 > 하위군 groups): number i is lot_keys[i - 1]. */
  lot_keys: string[];
  subject: string;
  body: string;
  /** X4 items in the same order: the 9 details, group labels and the quoted offer price (no house, lot or date). */
  items: DispatchMessage["items"];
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
  /**
   * Whether the gate applies: model and spec requests whose T AUTO AUCTION ANALYSIS compared with lot T made by the
   * same embedder (X3 `observed.embedder_fingerprint_match`).
   */
  gated: boolean;
  /**
   * Why it does not: `mode` = class and anything requests carry no T to gate on; `embedder` = the query T came from
   * another embedder than the lots' T (the stand-in T on the MQ path without the embedder sidecar, Q63), so its cosine
   * means nothing and a floor on it would drop every in-scope hit (Q70). Absent on searches stored before 0.6.1.
   */
  ungated?: "mode" | "embedder" | null;
  /** Embedder fingerprint of the release the query T came from; the gate is calibrated per fingerprint. */
  fingerprint: string;
  /** Whether the fingerprint has its own row or the default applied. */
  scope: "fingerprint" | "default";
  /** null = not calibrated for this fingerprint (보정 전). */
  abs: number | null;
  rel: number;
  /** Top similarity (gateScore) among the in-scope hits; null without any. */
  top: number | null;
  /** max(abs, rel × top); null without in-scope hits or without the gate (-Infinity when neither floor is set). */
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
  /**
   * How the request was searched (process 4.1) and, for 아무거나, on what: the customer's preference T (`preference`),
   * their group preferences alone (`group`: AAA draws as for `random`, the CRM orders the draw by them), or a seeded
   * draw without customer data (`random`, kept in AAA's order).
   */
  mode: SearchMode;
  anything_basis: "preference" | "group" | "random" | null;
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
  /** The inquiry T (256) - the X2 T of a model or spec request, kept for the VECTOR GRAPH Search node and the cluster broadcast. */
  query_t: number[];
  /** The X2 request as sent. */
  request: SearchRequest;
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
  /**
   * 출품 창 (PRD §3 D19 — Q168 · Q68 · Q169): judge each lot at `now` from AAA's listing and round state, the round events
   * (`rounds`) and X5's auction day and times - a lot with no result is offered at its 예측 낙찰가 until its round closes
   * (경매 전 and, kit 0.12.9, 진행 중 too), a passed one at its 희망가 until its round closes - and send `filters.listing`
   * (listingFilter: no day limit). Live searches set it; the trial (past days) does not.
   */
  listingClock?: { rounds?: RoundLookup | null };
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
 * Requirements the CRM cannot check yet (the X3 details have no cab, drive or special body; no key counts exchanges or
 * rules out every exchange or every 판금 on its own):
 * each found pattern gives its label. Seats, colour, options and the accident condition are checked on the X3 values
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
  // 경차 glued to another word counts (국산경차, 중고경차, 소형경차); not 친환경차 or 구조변경차
  [/(?<![환변])경차|(?<![a-z])(?:light|kei)\s+car(?![a-z])/gu, () => "light car"],
  // 외판 교환 n판: no accident key counts exchanges (외판 n판 도장 counts 도장 and 판금·용접, Q32)
  [EXCHANGE_COUNT_RE, exchangeCountLabel],
  // "교환 없는", "판금 없는" on the whole car: no key rules out every exchange or every 판금 alone ("골격 판금 없는" is
  // 차대·골격 사고 없음 and "도장·판금 없는" 외판 0판 도장, read by the parser; 무교환 is the 무사고 trade phrase)
  [/(?<!(?:골격|프레임|차대)\s*)교환\s*(?:이력\s*)?(?:없는|없음|없고|x(?![a-z]))|(?<![a-z])(?:no|without)\s+(?:replaced\s+panels?|panel\s+replacements?)(?![a-z])/gu, () => "교환 없음"],
  [/(?<!(?:골격|프레임|차대|도장|도색)\s*[·/,]?\s*)판금\s*(?:이력\s*)?(?:없는|없음|없고|x(?![a-z]))/gu, () => "판금 없음"],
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
export function modelScope(q: Pick<Inquiry, "models" | "makes" | "body_types" | "text" | "models_unresolved" | "generations" | "generations_unresolved">): InquiryScope {
  const models = canonicalModels(q.models);
  const makes = canonicalMakes(q.makes);
  const classes = new Set<ScopeClass>();
  const unresolved = [
    ...models.unknown,
    ...makes.unknown,
    ...(q.models_unresolved ?? []).map((m) => m.trim().toLowerCase()).filter(Boolean),
    // a generation the table cannot resolve: the approver and sales see it, the scope never widens silently
    ...(q.generations_unresolved ?? []).map((g) => g.trim().toLowerCase()).filter(Boolean).map((g) => `${g} (세대 미확인)`),
  ];
  for (const b of q.body_types) {
    const name = b.trim().toLowerCase();
    if (!name) continue;
    // own keys only: a parsed body type is free text ("constructor", "__proto__")
    const k = Object.hasOwn(BODY_CLASSES, name) ? BODY_CLASSES[name] : undefined;
    if (k) classes.add(k);
    else unresolved.push(name);
  }
  if (uncheckedTerms(q.text).includes(LIGHT_CAR)) classes.add("light");
  // 차종·세대: a generation restricts its own family, and a generation code named alone ("MQ4") names the family too;
  // a generation of a child narrows its named parent to the generation's families ("렉스턴 Q200" = the Rexton Sports,
  // not the G4 Rexton; "X시리즈 G05" = the X5, not every X model)
  const generations = q.generations ?? [];
  const genFamilies = new Set(generations.map((g) => g.family));
  const narrowed = models.names.filter((m) => [...genFamilies].some((f) => f !== m && isUnder(f, m)));
  const families = [
    ...new Set([...modelFamilies(models.names).filter((f) => genFamilies.has(f) || !narrowed.some((p) => f === p || isUnder(f, p))), ...genFamilies]),
  ];
  const genesis = families.some((f) => GENESIS_MODELS.has(f)) && makes.names.some((m) => m === "hyundai" || m === "genesis");
  return {
    families,
    makers: genesis ? [...new Set([...makes.names, "hyundai", "genesis"])] : makes.names,
    classes: [...classes],
    generations,
    on_unknown: "exclude",
    unresolved: [...new Set(unresolved)],
    class_only: classes.size > 0 && families.length === 0 && makes.names.length === 0,
  };
}

/** Whether a hit is inside the scope; a set part with an unknown lot value is outside (`on_unknown: exclude`). */
export function inScope(scope: Pick<ModelScope, "families" | "makers" | "classes">, listing: Pick<LotRecord["listing"], "maker" | "model" | "generation" | "trim">, classes: readonly ScopeClass[] | null): boolean {
  if (scope.families.length && !scope.families.includes(listingModel(listing))) return false;
  if (scope.makers.length && !scope.makers.includes(listingMake(listing))) return false;
  if (scope.classes.length && !(classes ?? []).some((k) => scope.classes.includes(k))) return false;
  return true;
}

/**
 * The scope check with the generations (tri-state): FAIL outside the families / makers / classes or outside a requested
 * generation of the lot's family, UNKNOWN for a lot whose 세대 is unknown but whose year sits in the generation's
 * span ±1 (kept for review), else PASS. `nodeKey` is the lot's 차종·세대 node key (제조사|차종|세대|연료|변속).
 */
export function scopeCheck(scope: Pick<ModelScope, "families" | "makers" | "classes" | "generations">, listing: Pick<ListingT, "maker" | "model" | "generation" | "trim" | "year">, classes: readonly ScopeClass[] | null, nodeKey: string): Check {
  if (!inScope(scope, listing, classes)) return "fail";
  return scope.generations.length ? generationCheck(scope.generations, listingModel(listing), listing.year, nodeKey) : "pass";
}

const scopeFilter = (s: InquiryScope): ModelScope | null =>
  s.families.length || s.makers.length || s.classes.length ? { families: s.families, makers: s.makers, classes: s.classes, generations: s.generations, on_unknown: "exclude" } : null;

// ------------------------------------------------------------------ search modes (process 4.1, AAA_SEARCH_CONTRACT §1.4)

/** Spec mode from free text: a model named and at least this many of the other 8 details as point values (default, adjustable). */
export const SPEC_DETAIL_MIN = 4;
/** A mileage figure with a bound word next to it ("8만km 이하", "under 80,000 km") is a limit, not the car's value. */
const KM_TOKEN_RE = /\d[\d,.]*\s*(?:만|천|k)?\s*(?:km|kms|키로|킬로|км)(?![a-z])/gu;
const KM_BOUND_AFTER = /^\s*(?:이하|이내|미만|까지|안쪽|(?:or|and)\s+(?:less|below|under)|max(?:imum)?(?![a-z]))/u;
const KM_BOUND_BEFORE = /(?:(?<![a-z])(?:under|below|max(?:imum)?|up\s+to|within|less\s+than|at\s+most|no\s+more\s+than)|до|최대)\s*$/u;

/** Whether the text gives the mileage as the car's point value (a figure with a distance unit and no bound word). */
export function pointMileage(text: string | null | undefined): boolean {
  const low = blankPii(text ?? "").toLowerCase();
  for (const m of low.matchAll(KM_TOKEN_RE)) {
    if (!KM_BOUND_AFTER.test(low.slice(m.index + m[0].length)) && !KM_BOUND_BEFORE.test(low.slice(0, m.index))) return true;
  }
  return false;
}

/** The vehicle details an inquiry gives as point values (spec mode counts them): 연식 or 최초등록, 주행, 색상, 연료, 배기량, 변속, 인승. */
export function pointDetails(q: Inquiry): string[] {
  const out: string[] = [];
  if ((q.year_min !== null && q.year_min === q.year_max) || q.first_registration) out.push("year");
  if (q.mileage_max !== null && pointMileage(q.text)) out.push("km");
  if (q.colors?.length === 1) out.push("color");
  if (q.fuels.length === 1) out.push("fuel");
  if (q.displacement_cc) out.push("cc");
  if (q.transmissions.length === 1) out.push("transmission");
  if (q.seats?.values?.length === 1 && q.seats.min === undefined && q.seats.max === undefined) out.push("seats");
  return out;
}

/**
 * How AUTO AUCTION ANALYSIS searches an inquiry (AAA_SEARCH_CONTRACT §2.1), first match wins: `spec` (a form spec, or a
 * model and ≥ SPEC_DETAIL_MIN point details), `model` (a maker, model, generation or model code - "현대 아무거나" stays
 * a maker scope), `class` (a class and / or only C values: 국산 / 수입, fuel, transmission, colour - "SUV 아무거나" is a
 * class request), else `anything` (아무거나, or no vehicle word at all). 아무거나 without a class stays `anything` even
 * with C values ("디젤 아무거나": the user's case 1 / case 2 rule, the C values restrict the pool).
 */
export function searchMode(q: Inquiry): SearchMode {
  if (q.spec) return "spec";
  const models = q.models.length + (q.generations?.length ?? 0);
  if (models && pointDetails(q).length >= SPEC_DETAIL_MIN) return "spec";
  if (models || q.makes.length || q.models_unresolved?.length || q.generations_unresolved?.length) return "model";
  if (q.intent === "anything" && !modelScope(q).classes.length) return "anything";
  const cValues = q.body_types.length + q.fuels.length + q.transmissions.length + (q.tiers?.length ?? 0) + (q.colors?.length ?? 0) + (q.colors_excluded?.length ?? 0);
  if (cValues || modelScope(q).classes.length) return "class";
  return "anything";
}

/** Parser fuel names -> the codebook fuel codes a soft C value accepts (any of); the first is the spec code. */
const FUEL_GROUPS: Readonly<Record<string, readonly string[]>> = {
  gasoline: ["FU_GAS"],
  diesel: ["FU_DSL"],
  lpg: ["FU_LPG", "FU_GAS_LPG"],
  hybrid: ["FU_HEV_G", "FU_HEV_D", "FU_PHEV", "FU_MHEV"],
  electric: ["FU_EV"],
  hydrogen: ["FU_FCEV"],
  cng: ["FU_CNG"],
};
/** 자동 = every automatic kind (the X2 exclusion of a manual request drops them all); TR_AT first, the spec code. */
const TRANSMISSION_GROUPS: Readonly<Record<string, readonly string[]>> = { auto: ["TR_AT", "TR_CVT", "TR_DCT", "TR_SAT", "TR_RED"], manual: ["TR_MT"] };
/** 국산 / 수입 -> codebook manufacturer_tier (MT_EV counted as 수입, default, adjustable). */
const TIER_GROUPS: Readonly<Record<string, readonly string[]>> = { domestic: ["MT_KOR_MASS", "MT_KOR_PREM"], import: ["MT_EU_PREM", "MT_EU_MASS", "MT_JP", "MT_US", "MT_EV", "MT_EXOTIC"] };
/** 소형 / 중형 / 대형 SUV: soft body codes (every real-day SUV is BT_SUV_M, so the size never filters). */
const SUV_SIZES: ReadonlyArray<readonly [RegExp, string]> = [
  [/소형\s*suv|(?<![a-z])(?:small|compact|subcompact)\s+suv/u, "BT_SUV_S"],
  [/중형\s*suv|(?<![a-z])mid(?:-?size)?\s+suv/u, "BT_SUV_M"],
  [/대형\s*suv|(?<![a-z])(?:large|full[\s-]?size)\s+suv/u, "BT_SUV_L"],
];

const aliasName = (value: string, aliases: ReadonlyArray<readonly [string, string]>): string | null => matchAliases(value.trim().toLowerCase(), aliases)[0] ?? null;
const ownCodes = (map: Readonly<Record<string, readonly string[]>>, key: string | null | undefined): readonly string[] => (key && Object.hasOwn(map, key) ? map[key]! : []);

/** The maker and 차량명 of a spec sentence: the collector's names from the generation table when the model is in it (+ a single named code). */
function specNames(q: Inquiry): { maker: string | null; name: string | null } {
  const canon = canonicalModels(q.models).names[0] ?? q.generations?.[0]?.family ?? null;
  const fam = canon ? GENERATION_TABLE.find((f) => f.names.includes(canon) || f.generations.some((g) => g.families.includes(canon))) : undefined;
  const codes = [...new Set((q.generations ?? []).filter((g) => g.family === canon).flatMap((g) => g.codes))];
  if (fam) return { maker: fam.maker, name: `${fam.family}${codes.length === 1 ? ` ${codes[0]}` : ""}` };
  const make = canonicalMakes(q.makes).names[0] ?? null;
  const ko = make ? LOT_MAKE_ALIASES.find(([a, c]) => c === make && /\p{Script=Hangul}/u.test(a))?.[0] ?? make : null;
  return { maker: ko, name: canon };
}

/** The 9 vehicle details of a spec request: the form's (`Inquiry.spec`) where given, else the inquiry's point values. */
export function specQuery(q: Inquiry): SpecQuery {
  const s = q.spec;
  const fuelName = s?.fuel ? aliasName(s.fuel, FUEL_ALIASES) : q.fuels.length === 1 ? q.fuels[0]! : null;
  const transName = s?.transmission ? aliasName(s.transmission, TRANS_ALIASES) : q.transmissions.length === 1 ? aliasName(q.transmissions[0]!, TRANS_ALIASES) : null;
  const colour = s?.color ? { group: aliasName(s.color, COLOR_ALIASES), term: s.color } : q.colors?.length === 1 ? { group: q.colors[0]!.group, term: q.colors[0]!.term } : null;
  const names = specNames(q);
  const reg = (s?.first_registration ?? q.first_registration ?? "").match(/^(\d{4})-(\d{2})/);
  return SpecQuery.parse({
    maker: s?.maker ?? names.maker,
    name: s?.name ?? names.name,
    first_registration: reg ? `${reg[1]}-${reg[2]}` : null,
    year: s?.year ?? (q.year_min !== null && q.year_min === q.year_max ? q.year_min : null),
    km: s?.km ?? (q.mileage_max !== null && pointMileage(q.text) ? q.mileage_max : null),
    color4: (colour?.group as ColorGroup | null | undefined) ?? null,
    color_raw: colour?.term ?? null,
    fuel: ownCodes(FUEL_GROUPS, fuelName)[0] ?? null,
    cc: s?.cc ?? q.displacement_cc ?? null,
    transmission: ownCodes(TRANSMISSION_GROUPS, transName)[0] ?? null,
    seats: s?.seats ?? (q.seats?.values?.length === 1 ? q.seats.values[0]! : null),
  });
}

/** Raw N values of a spec request (year, age in months at `now`, km, cc, seats); AUTO AUCTION ANALYSIS applies the codebook transforms. */
export function specN(s: SpecQuery, now: string): Partial<Record<"year" | "age_months" | "km" | "cc" | "seats", number>> {
  const reg = s.first_registration?.match(/^(\d{4})-(\d{2})/);
  const months = (Number(now.slice(0, 4)) - Number(reg?.[1] ?? 0)) * 12 + Number(now.slice(5, 7)) - Number(reg?.[2] ?? 0);
  return {
    ...(s.year !== null ? { year: s.year } : {}),
    ...(reg && months >= 0 ? { age_months: months } : {}),
    ...(s.km !== null ? { km: s.km } : {}),
    ...(s.cc !== null ? { cc: s.cc } : {}),
    ...(s.seats !== null ? { seats: s.seats } : {}),
  };
}

/**
 * An inquiry with its form spec (Inquiry.spec) folded into the fields the scope, the constraints and the conditions
 * read, where the inquiry leaves them empty: maker, model (and the generation its name holds), year, mileage, fuel,
 * transmission, cc, seats, colour, first registration. Free-text inquiries come back unchanged.
 */
export function withSpec(q: Inquiry): Inquiry {
  const s = q.spec;
  if (!s) return q;
  const fuel = s.fuel ? aliasName(s.fuel, FUEL_ALIASES) : null;
  const trans = s.transmission ? aliasName(s.transmission, TRANS_ALIASES) : null;
  const group = s.color ? (aliasName(s.color, COLOR_ALIASES) as ColorGroup | null) : null;
  const generations = q.generations ?? (s.name ? generationsFromText([s.maker, s.name].filter(Boolean).join(" "), { year_min: s.year, year_max: s.year }) : []);
  const reg = s.first_registration?.match(/^(\d{4})-(\d{2})/);
  return {
    ...q,
    makes: q.makes.length || !s.maker ? q.makes : [s.maker],
    models: q.models.length || !s.name ? q.models : [s.name],
    ...(generations.length ? { generations } : {}),
    year_min: q.year_min ?? s.year,
    year_max: q.year_max ?? s.year,
    mileage_max: q.mileage_max ?? s.km,
    fuels: q.fuels.length || !fuel ? q.fuels : [fuel],
    transmissions: q.transmissions.length || !trans ? q.transmissions : [trans],
    ...(q.displacement_cc === undefined && s.cc ? { displacement_cc: s.cc } : {}),
    ...(q.seats === undefined && s.seats ? { seats: { values: [s.seats] } } : {}),
    ...(q.colors === undefined && group ? { colors: [{ group, need: "prefer" as const, term: s.color! }] } : {}),
    ...(q.first_registration === undefined && reg ? { first_registration: `${reg[1]}-${reg[2]}` } : {}),
  };
}

/**
 * The soft C values of a request beside the colour (AAA_SEARCH_CONTRACT §2.7-§2.8): class mode - 국산 / 수입
 * (manufacturer_tier), fuel, transmission, SUV size; spec mode - the spec's fuel group and transmission group.
 * Model and anything requests send the colour only.
 */
function softCValues(q: Inquiry, mode: SearchMode, spec: SpecQuery | null): { fields: Record<string, string[]>; source: Record<string, string> } {
  const fields: Record<string, string[]> = {};
  const source: Record<string, string> = {};
  const put = (field: string, codes: readonly string[], why: string) => {
    if (!codes.length) return;
    fields[field] = [...new Set([...(fields[field] ?? []), ...codes])];
    source[field] = source[field] ? `${source[field]}, ${why}` : why;
  };
  if (mode === "class") {
    for (const t of q.tiers ?? []) put("manufacturer_tier", ownCodes(TIER_GROUPS, t), t === "domestic" ? "국산" : "수입");
    for (const f of q.fuels) put("fuel_type", ownCodes(FUEL_GROUPS, f), f);
    for (const t of q.transmissions) put("transmission", ownCodes(TRANSMISSION_GROUPS, aliasName(t, TRANS_ALIASES)), t);
    const low = blankPii(q.text ?? "").toLowerCase();
    for (const [re, code] of SUV_SIZES) if (re.test(low)) put("body_type", [code], code);
  }
  if (mode === "spec" && spec) {
    const fuel = Object.entries(FUEL_GROUPS).find(([, codes]) => codes[0] === spec.fuel);
    if (fuel) put("fuel_type", fuel[1], fuel[0]);
    const trans = Object.entries(TRANSMISSION_GROUPS).find(([, codes]) => codes[0] === spec.transmission);
    if (trans) put("transmission", trans[1], trans[0]);
    if (spec.color4) put("color4", [spec.color4], spec.color_raw ?? spec.color4);
  }
  return { fields, source };
}

/** Every codebook fuel and tier code a pool exclusion may drop (FU_ETC = 기타/미상 never: unknown is not excluded). */
const ALL_FUELS: readonly string[] = [...new Set(Object.values(FUEL_GROUPS).flat())];
const ALL_TIERS: readonly string[] = [...new Set(Object.values(TIER_GROUPS).flat())];

/** The fuel codes and 국산 / 수입 tiers a request names (empty = not named). */
function namedPool(q: Pick<Inquiry, "fuels" | "tiers">): { fuels: Set<string>; tiers: Set<string> } {
  return { fuels: new Set(q.fuels.flatMap((f) => ownCodes(FUEL_GROUPS, f))), tiers: new Set((q.tiers ?? []).flatMap((t) => ownCodes(TIER_GROUPS, t))) };
}

/**
 * 아무거나 with C values ("디젤 아무거나", "국산 아무거나"): the pool is restricted to them - X2 `exclude_codes` drops the
 * other fuels and tiers before AAA draws, and the CRM checks them again (fuel as a constraint, the tier on the lot's C codes).
 */
export function poolExcludes(q: Pick<Inquiry, "fuels" | "tiers">): Record<string, string[]> {
  const { fuels, tiers } = namedPool(q);
  const out: Record<string, string[]> = {};
  if (fuels.size) out.fuel_type = ALL_FUELS.filter((c) => !fuels.has(c));
  if (tiers.size && tiers.size < ALL_TIERS.length) out.manufacturer_tier = ALL_TIERS.filter((c) => !tiers.has(c));
  return out;
}

/** 국산 / 수입 on a lot's C codes: inside the named tiers, outside, or unknown (no tier code). */
function tierCheck(q: Pick<Inquiry, "fuels" | "tiers">, codes: Readonly<Record<string, readonly string[]>> | null): Check {
  const { tiers } = namedPool(q);
  if (!tiers.size) return "pass";
  const own = codes?.manufacturer_tier ?? [];
  return !own.length ? "unknown" : own.some((c) => tiers.has(c)) ? "pass" : "fail";
}

/**
 * Class mode: the soft C values a lot does not meet, in codebook labels ("연료·동력 디젤"), for the approver - a soft
 * value never drops a lot, so a list filled without a match says so. Colour has its own preference line.
 */
function softMisses(c: SearchRequest["c_block"], codes: Readonly<Record<string, readonly string[]>> | null): string[] {
  const out: string[] = [];
  for (const [field, wanted] of Object.entries(c?.fields ?? {})) {
    if (field === "color4" || !wanted?.length) continue;
    const own = codes?.[field] ?? [];
    if (own.length && !own.some((x) => wanted.includes(x))) out.push(`${C_LABELS[field] ?? field} ${wanted.map((x) => C_LABELS[x] ?? x).join("/")}`);
  }
  return out;
}

/** The T block of a customer's preference vector, unit length; null when it has none. */
function preferenceT(p: CustomerProfile | null | undefined): Float32Array | null {
  const pref = p?.preference;
  if (!pref) return null;
  const spec = BLOCKS.find((b) => b.id === "T")!;
  const t = pref.subarray(spec.offset, spec.offset + spec.dim);
  let n = 0;
  for (const x of t) n += x * x;
  return n > 0 ? Float32Array.from(t, (x) => x / Math.sqrt(n)) : null;
}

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

export interface SearchRequestOptions {
  /** The search mode (default: searchMode of the inquiry). */
  mode?: SearchMode;
  /** 아무거나: the customer's preference T (`preference`) or a seeded draw (`random`, the default). */
  anything?: "preference" | "random" | null;
  /** The preference T block a `preference` request sends instead of `t`. */
  chunkT?: Float32Array | null;
  /** Send the 출품 창 (`filters.listing`, §3 D19): live searches; the trial and a chosen past day do not. */
  listing?: boolean;
}

/**
 * 출품 창 of a live search (PRD §3 D19) - kit 0.12.9, owner 2026-10-26: every lot known at request time whose auction is
 * upcoming (경매 전) or in progress (진행 중), and the passed ones (유찰) until their round closes (Q68 - "회차 마감 = 경매
 * 종료 전 유찰 차량 > 제시 가능"), one car per VIS. No day limit (Q169, `horizon_days: null` - 0.12.8 sent 30 from the
 * setting listing_horizon_days, now gone). A lot of a round in progress is offered like a 경매 전 one, at its 예측 낙찰가
 * (Q168 - until 0.12.8 it was looked at only, Q67; lot-price.ts classifyLotPrice).
 */
export const listingFilter = (): ListingFilter => ListingFilter.parse({ states: ["upcoming", "in_auction", "passed"], horizon_days: null, passed_until: "round_close", dedupe_vis: true });

/**
 * How long AUTO AUCTION ANALYSIS may take for an X2 (`deadline.expires_at` = the request's time + this); the norm/
 * stand-in reads the request's time back from it (kit 0.12.10, trial/world-core.ts - the 출품 창 is judged then).
 */
export const X2_DEADLINE_MS = 30_000;

/**
 * The X2 request of an inquiry per mode (AAA_SEARCH_CONTRACT §1.4, §2): `t` is the embedded inquiry text (model) or
 * lot-form sentence (spec). Model and spec send it, 아무거나 with customer data sends the preference T, class and the
 * random draw send none. Every mode keeps the hard filters (scope with generations, price, year, mileage, exclusions,
 * the 4.2 keys); class mode adds its soft C values, spec mode its spec, N values and soft fuel / transmission.
 */
export function buildSearchRequest(
  q: Inquiry,
  customer: Customer | undefined,
  t: Float32Array,
  release: { release_id: string; embedder_fingerprint: string },
  lang: InquiryLanguage,
  now: string,
  cfg: AgentConfig,
  opts: SearchRequestOptions = {},
): SearchRequest {
  const tol = cfg.budget_tolerance;
  const toManwon = (krw: number | null, f: number) => (krw === null ? null : (krw * f) / cfg.offer_markup / 10_000);
  const bmax = convert(q.budget_max, q.currency, "KRW", cfg.fx_rates);
  const bmin = convert(q.budget_min, q.currency, "KRW", cfg.fx_rates);
  const mode = opts.mode ?? searchMode(q);
  const basis = mode === "anything" ? (opts.anything ?? "random") : null;
  const spec = mode === "spec" ? specQuery(q) : null;
  const text = spec ? specSentence(spec) : queryText(q);
  const sent = mode === "model" || mode === "spec" ? t : basis === "preference" ? (opts.chunkT ?? t) : null;
  const cond = encodeConditions(inquiryConditions(q));
  // class mode: a named transmission is a soft C value; 아무거나: the named fuel and 국산 / 수입 restrict the pool
  const exclude = {
    ...(mode === "class" ? {} : excludeCodes(q)),
    ...(mode === "anything" ? poolExcludes(q) : {}),
    ...(cond.exclude_color4.length ? { color4: cond.exclude_color4 } : {}),
  };
  const soft = softCValues(q, mode, spec);
  const fields = { ...(cond.c_block?.fields ?? {}), ...soft.fields };
  const c_block = Object.keys(fields).length
    ? { fields, source: { ...(cond.c_block?.source ?? {}), ...soft.source }, unknown_credit: cond.c_block?.unknown_credit ?? UNKNOWN_CREDIT_DEFAULT }
    : null;
  const n = spec ? specN(spec, now) : null;
  const nBlock = n && Object.keys(n).length ? { values: n } : null;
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
    // soft C / O preferences switch to the search profile (FR-2.13); a T-only model query stays buyer_text
    profile: mode === "model" ? (c_block || cond.o_block ? "search" : "buyer_text") : basis === "random" ? "buyer_text" : "search",
    mode,
    chunks: sent
      ? [
          {
            chunk_id: "c1",
            header: { source: basis === "preference" ? "customer-preference" : spec ? "spec" : "inquiry", date: q.created_at.slice(0, 10), section: "body", vin11: null, lang, lang_src: lang, translated: false },
            tokens: Math.max(1, Math.ceil(text.length / 4)),
            t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: encodeF32(sent) },
          },
        ]
      : [],
    t_side: "query",
    blocks_present: [...(sent ? (["T"] as const) : []), ...(c_block ? (["C"] as const) : []), ...(cond.o_block ? (["O"] as const) : []), ...(nBlock ? (["N"] as const) : [])],
    c_block,
    o_block: cond.o_block,
    n_block: nBlock,
    spec,
    anything: basis ? { basis, ...(basis === "random" ? { seed: q.inquiry_id } : {}), per_group: 1 } : null,
    deadline: { lane: "interactive", expires_at: new Date(Date.parse(now) + X2_DEADLINE_MS).toISOString() },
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
      ...(opts.listing ? { listing: listingFilter() } : {}),
    },
    params: { k: cfg.top_vehicles * cfg.search_k_factor },
    return: { path: true, block_scores: true, comparables: false },
  });
}

/** How the request was searched (process 4.1, AAA_SEARCH_CONTRACT §1.4): the mode and what it means. */
export function modeText(r: Pick<TargetingResult, "mode" | "anything_basis">): string {
  switch (r.mode) {
    case "spec":
      return "제원 지정 (spec) — 차량 제원 문장 T + N 값, 차종 범위 안 T 유사도 기준";
    case "class":
      return "차급·C 값만 지정 (class) — C 블록 정규화 값만 (T 없음·T 기준 없음), 차종·세대별로 돌려 고름";
    case "anything":
      return r.anything_basis === "preference"
        ? "아무거나 (anything) — 고객 데이터 있음: 고객 선호 T + 그룹 선호 가점, T 기준 없음"
        : r.anything_basis === "group"
          ? "아무거나 (anything) — 고객 데이터 있음(그룹 선호만, 선호 벡터 없음): 차종·세대별 무작위 후보를 그룹 선호로 정렬, T 기준 없음"
          : "아무거나 (anything) — 고객 데이터 없음: 문의 번호로 고정한 무작위 추천, 차종·세대별 1대씩";
    default:
      return "차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준";
  }
}

/** The picks as the customer message reads them: the X3 details, the group and, in class mode, the requested classes. */
export function messagePicks(picks: readonly ScoredLot[]): MessagePick[] {
  return picks.map((p) => ({ vehicle_id: p.lot_key, details: p.details, group: p.group, ...(p.classes?.length ? { classes: p.classes } : {}) }));
}

/** Score bonus of the lots in the newest (신형) or oldest (구형) table generation of their family among the candidates. */
const GENERATION_PREF_BONUS = 0.05;
const MODE_REASONS: Readonly<Record<string, string>> = {
  spec: "spec request: lot-form sentence and N values, T gate in scope",
  class: "class-only request: C values, no T gate, rotated over 차종·세대",
  preference: "고객 선호(구매·문의 이력) 기반",
  group: "고객 그룹 선호 기반(선호 벡터 없음)",
  random: "무작위 추천(고객 데이터 없음)",
};

export async function target(inquiryIn: Inquiry, ctx: TargetingContext, deps: TargetingDeps, now: string, cfgIn: Partial<AgentConfig> = {}): Promise<TargetingResult> {
  const cfg = AgentConfig.parse(cfgIn);
  const inquiry = withSpec(inquiryIn);
  const customer = ctx.customers.get(inquiry.customer_id);
  const profile = ctx.profiles.get(inquiry.customer_id);
  const mode = searchMode(inquiry);
  // 아무거나: case 1 with customer data (preference vector or group preferences), case 2 without
  const caseData = mode === "anything" && hasCustomerData(profile);
  const prefT = caseData ? preferenceT(profile) : null;
  // group preferences without a usable preference vector (none yet, or dropped on a release change) are customer
  // data too: AAA draws as for a random request and the CRM orders the draw by them
  const basis: TargetingResult["anything_basis"] = mode !== "anything" ? null : prefT ? "preference" : caseData ? "group" : "random";
  const lang = detectLanguage(inquiry.text ?? queryText(inquiry));
  const spec = mode === "spec" ? specQuery(inquiry) : null;
  const [t] = await deps.embedder.embedQueries([spec ? specSentence(spec) : queryText(inquiry)]);
  const release = await deps.embedder.release();
  const request = buildSearchRequest(inquiry, customer, t!, release, lang, now, cfg, { mode, anything: basis === "group" ? "random" : basis, chunkT: prefT, listing: !!deps.listingClock });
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
  // the class is checked by the scope on the lot's C codes; Vehicle.body_type is not filled from X3. In class mode the
  // fuel and transmission named with the class are soft C values (AAA_SEARCH_CONTRACT §2.8), never a constraint
  const plain = { ...inquiry, body_types: [] as string[], ...(mode === "class" ? { fuels: [] as string[], transmissions: [] as string[] } : {}) };
  const scope = modelScope(inquiry);
  // the T gate belongs to the T modes: class and anything requests carry no T to gate on (AAA_SEARCH_CONTRACT §2.1);
  // and to a T that AUTO AUCTION ANALYSIS compared with lot T of the same embedder: the stand-in T against AAA's
  // own lot T (MQ without the embedder sidecar, Q63) has no meaningful cosine, so a floor on it would drop every
  // in-scope hit (Q70) - the scope, the filters and the price state still decide
  const tMode = mode === "model" || mode === "spec";
  const gated = tMode && response.observed.embedder_fingerprint_match;
  // AAA's order is the answer of a random draw: no rerank (case 2); everything else is reranked by the CRM terms
  const keepOrder = basis === "random";
  const groupBonus = mode === "class" || caseData;
  // requirements the reply cannot show yet go on every pick for the approver: the transmission is left to
  // X2's exclude_codes, the rest (cab, drive, special body, an exchange count) is not checked at all; 경차 is the light class
  const unchecked = uncheckedTerms(inquiry.text).filter((term) => term !== LIGHT_CAR);
  const ambiguous = scope.generations.filter((g) => g.ambiguous);
  const notes = [
    ...(request.filters.exclude_codes.transmission ? ["transmission filtered by X2, not checked by the CRM"] : []),
    ...(unchecked.length ? [`not checked: ${unchecked.join(", ")}`] : []),
    ...ambiguous.map((g) => `세대 모호: ${g.term} (${g.codes.join(", ")}) - 후보 세대 모두 포함`),
    ...(mode === "anything" ? [MODE_REASONS[basis!]!] : MODE_REASONS[mode] ? [MODE_REASONS[mode]!] : []),
  ];

  // the group of each result: AAA's, else levels 1-2 recomputed from the details (labels over this result set)
  const codesOf = new Map(response.results.map((r) => [r.lot_key, lotCodes(r.c_profile ? { c: r.c_profile } : undefined, x5.get(r.lot_key)?.vector).codes] as const));
  const missing = response.results.filter((r) => !r.group);
  const recomputed = new Map(relabelSubgroups(missing.map((r) => recomputeGroup(groupInputFromDetails(r.details, codesOf.get(r.lot_key) ?? null)))).map((g, i) => [missing[i]!.lot_key, g] as const));

  // R4 then R5: the scope (with the generations) decides which hits count at all, the threshold is relative to the best of those
  const judged = response.results.map((r) => {
    const own = x5.get(r.lot_key);
    const group = r.group ?? recomputed.get(r.lot_key) ?? null;
    // 승차인원: the detail seats, else the 하위군 seats value (AAA_SEARCH_CONTRACT §2.4)
    const seats = lotSeats({ details: r.details, group });
    const details = r.details.seats === null && seats.seats !== null ? { ...r.details, seats: seats.seats, seats_source: seats.source } : r.details;
    // the customer-visible fields from the X3 details; house and entry from the lot key, the date from X5 (internal)
    const listing = listingOf(details, r.lot_key, own?.listing ?? null);
    const lot: LotRecord | null = listing ? { lot_key: r.lot_key, release_id: response.release_id, vector: own?.vector ?? null, path: r.path, price: r.price, listing } : null;
    const codes = codesOf.get(r.lot_key) ?? null;
    const classes = lotClasses(codes);
    // the C codes (colour included) from the X5 vector when X3 has no c_profile
    const evidence: LotEvidence = { details, group, c: codes, ...(r.options ? { options: r.options } : {}), ...(r.accident ? { accident: r.accident } : {}) };
    let scoped: Check = listing && group ? scopeCheck(scope, listing, classes, group.node.key) : listing && inScope(scope, listing, classes) ? "pass" : "fail";
    // AUTO AUCTION ANALYSIS knew the 세대 (gen_code): its pass decides wherever the CRM's verdict rests on the year
    // alone - a 세대 미상 or a 세대 string the generation table does not know
    const yearOnly = scoped === "fail" && listing && group && inScope(scope, listing, classes) && !tableKnowsGeneration(group.node.key, listingModel(listing));
    if ((scoped === "unknown" || yearOnly) && r.checks.generation === "pass") scoped = "pass";
    return { r, details, lot, classes, codes, evidence, group, scoped, in_scope: listing !== null && scoped !== "fail" };
  });
  const inScopeScores = judged.filter((j) => j.in_scope).map((j) => gateScore(j.r));
  const gate = scoreThresholdFor(cfg, release.embedder_fingerprint);
  const top = inScopeScores.length ? Math.max(...inScopeScores) : null;
  const threshold: ThresholdApplied = {
    gated,
    ungated: gated ? null : tMode ? "embedder" : "mode",
    fingerprint: release.embedder_fingerprint,
    scope: gate.scope,
    abs: gate.abs,
    rel: gate.rel,
    top,
    // rel 0 is no relative floor; with rel > 0 a best score ≤ 0 (nothing similar) lets nothing through
    cut: top === null || !gated ? null : Math.max(gate.abs ?? -Infinity, gate.rel > 0 ? gate.rel * top : -Infinity),
  };

  const scored: Array<ScoredLot & { year: number; km: number; node: string; family: string; genStart: number | null }> = [];
  const alternatives: ScoredLot[] = [];
  const excluded: TargetingResult["excluded"] = [];
  const vehicles: Vehicle[] = [];
  let aboveCut = 0;
  for (const { r, details, lot, classes, codes, evidence, group, scoped, in_scope } of judged) {
    const offer = offerPriceForLot(r.price, cfg, deps.listingClock ? listingClockOf(now, x5.get(r.lot_key)?.listing ?? lot?.listing ?? null, deps.listingClock.rounds?.(r.lot_key) ?? null, cfg) : null);
    const vehicle = offer.offer_price === null || !lot ? null : lotToVehicle(lot, details, group, r.vis);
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
    if (gated && (threshold.cut === null || gateScore(r) < threshold.cut)) {
      excluded.push({ lot_key: r.lot_key, reason: "BELOW_THRESHOLD" });
      continue;
    }
    aboveCut += 1;
    if (!vehicle) {
      excluded.push({ lot_key: r.lot_key, reason: offer.reason ?? "NO_APPLIED_PRICE" });
      continue;
    }
    const node = r.path?.d ?? null;
    const profSim = !keepOrder && profileVec && lot.vector ? referenceScore(lot.vector, profileVec, weights) : 0;
    const adj = !keepOrder && ccId !== null && node && !isMissingChainNode(node) ? ctx.affinity[affinityKey(ccId, node)] ?? 0 : 0;
    const boost = keepOrder ? 0 : ctx.lotBoost[r.lot_key] ?? 0;
    const familyMatch = scope.families.includes(vehicle.model);
    const myGenerations = scope.generations.filter((g) => g.family === vehicle.model);
    // group preferences (차종·세대 node, 하위군, cluster, family): 아무거나 with customer data and class requests
    const groupW = groupBonus ? groupPreference(profile?.group_prefs, groupPrefKeys(vehicle.group, vehicle.model)) ?? 0 : 0;
    const base: ScoredLot = {
      lot_key: r.lot_key,
      vis: r.vis,
      node_id: node,
      label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
      offer_price: offer.offer_price!,
      currency: "KRW",
      search_score: r.score,
      profile_similarity: profSim,
      affinity_bonus: cfg.affinity_lambda * adj,
      boost,
      score: r.score + cfg.profile_blend * profSim + cfg.affinity_lambda * adj + boost + (familyMatch ? 0.15 : 0) + cfg.group_pref_lambda * groupW,
      reasons: [],
      details,
      group: group ? pickGroup(group) : null,
      ...(request.filters.accident && r.accident ? { judgment: judgmentText(r.accident, request.filters.accident.policy) } : {}),
      ...(mode === "class" ? { c_profile: r.c_profile ?? cProfile(codes), classes: (classes ?? []).filter((k) => scope.classes.includes(k)) } : {}),
    };
    const inScopeReasons = [
      ...(familyMatch ? [`model match ${vehicle.model}`] : []),
      ...(scope.classes.length ? [`class ${(classes ?? []).filter((k) => scope.classes.includes(k)).join("/")}`] : []),
      ...(myGenerations.length ? [scoped === "unknown" ? `미확인: 세대 (${[...new Set(myGenerations.flatMap((g) => g.codes))].join(", ")})` : `generation ${details.name.gen ?? ""}`.trim()] : []),
      ...(base.c_profile && Object.keys(base.c_profile).length ? [`C: ${cProfileText(base.c_profile)}`] : []),
    ];
    // R3 conditions on the lot's returned values, the predicates the search side applies: a FAIL is never offered -
    // only a colour may come back as a labelled relaxed alternative; UNKNOWN stays with "미확인: …"
    const checks = checkConditions(request.filters, evidence, r.checks);
    const failed = checks.filter((c) => c.check === "fail");
    if (failed.some((c) => !c.relaxable)) {
      excluded.push({ lot_key: r.lot_key, reason: "REQUIREMENTS" });
      continue;
    }
    // 아무거나 with 국산 / 수입: the tier restricts the pool (unknown stays for the approver)
    const tier = mode === "anything" ? tierCheck(inquiry, codes) : "pass";
    if (tier === "fail") {
      excluded.push({ lot_key: r.lot_key, reason: "REQUIREMENTS" });
      continue;
    }
    const misses = mode === "class" ? softMisses(request.c_block, codes) : [];
    const conditionReasons = [
      ...checks.filter((c) => c.check !== "fail").map((c) => c.label),
      ...preferenceReasons(request, evidence),
      ...(tier === "unknown" ? [`미확인: 제조사 티어 (${(inquiry.tiers ?? []).map((t) => (t === "domestic" ? "국산" : "수입")).join("/")})`] : []),
      ...(misses.length ? [`선호 C 불일치: ${misses.join(", ")}`] : []),
    ];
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
    if (groupW) reasons.push(`group preference ${groupW >= 0 ? "+" : ""}${(cfg.group_pref_lambda * groupW).toFixed(2)}`);
    const tableGen = group ? lotGeneration(nodeStem(group.node.key), vehicle.model) : null;
    scored.push({ ...base, reasons, year: vehicle.year, km: vehicle.mileage_km, node: group?.node.key ?? vehicle.model, family: vehicle.model, genStart: tableGen?.years[0] ?? null });
  }
  // 신형 / 구형 (soft): a small bonus for the newest / oldest table generation of each family among the candidates
  if (inquiry.generation_pref && tMode) {
    const newer = inquiry.generation_pref === "newer";
    const starts = new Map<string, Set<number>>();
    for (const x of scored) if (x.genStart !== null) starts.set(x.family, (starts.get(x.family) ?? new Set<number>()).add(x.genStart));
    for (const x of scored) {
      const own = starts.get(x.family);
      // only where the candidates of the family span more than one generation
      if (x.genStart === null || !own || own.size < 2 || x.genStart !== (newer ? Math.max(...own) : Math.min(...own))) continue;
      x.score += GENERATION_PREF_BONUS;
      x.reasons.push(newer ? "신형 선호 (가장 새 세대)" : "구형 선호 (가장 오래된 세대)");
    }
  }
  // class mode (AAA_SEARCH_CONTRACT §1.4): s_C (the search score) first, the CRM terms inside an s_C level, then a
  // round-robin over 차종·세대 nodes, ≤ 2 per node per pass, within that level - so one frequent model never fills the
  // list and a less similar lot never moves ahead of a more similar one; then year, km, lot key
  const byClass = (a: (typeof scored)[number], b: (typeof scored)[number]): number =>
    b.search_score - a.search_score || b.score - a.score || b.year - a.year || a.km - b.km || a.lot_key.localeCompare(b.lot_key);
  if (!keepOrder) scored.sort((a, b) => (mode === "class" ? byClass(a, b) : b.score - a.score));
  const ordered = mode === "class" ? diversifyTies(scored, (x) => x.search_score, (x) => x.node, 2) : scored;
  // fewer than top_vehicles lots in scope stay fewer: no padding with other models or classes
  let picks: ScoredLot[] = ordered.slice(0, cfg.top_vehicles).map(({ year: _y, km: _k, node: _n, family: _f, genStart: _g, ...lot }) => lot);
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
    mode,
    anything_basis: basis,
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
    request,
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
  // KOLON lots go out like the others since kit 0.12.4 (owner 2026-10-19: "1:1 제시도 KOLON 포함" - the KOLON clause
  // forbids commercial reuse, not distribution to sell the car). Their offer price follows the same rules: KOLON keeps
  // its hammer prices undisclosed, so a hammered KOLON lot without one is NO_APPLIED_PRICE above, never a made-up price.

  // recipients: the inquirer + similar members of their customer cluster (METHOD 3 output transmission); 아무거나 picks
  // are the inquirer's own (their preference, or a draw for them) and go to nobody else
  const recipients = [inquiry.customer_id];
  const cluster = ctx.customerClusters.find((c) => c.cluster_id === ccId);
  if (cfg.broadcast_to_cluster && cluster && mode !== "anything") {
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
  const lotRefs = messagePicks(picks);
  // the body numbers the lots in its 차종·세대 > 하위군 order; the plan's lot keys and X4 items follow it
  const grouped = groupPicks(lotRefs, vehiclesById);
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
    result.dispatches.push(offerPlan({ dispatchId: newId("D"), inquiry, own: id === inquiry.customer_id, customer: who, channel: d.channel!, clusterId: ccId, lotRefs, grouped, vehiclesById, now, cfg }));
  }
  return result;
}

/**
 * One offer to one recipient (F1): the body in the recipient's own name, language and quote currency - the inquiry
 * named only in the inquirer's own (`own`) - with the lots numbered in their 차종·세대 > 하위군 order and the X4 items
 * in it. `target` makes one per recipient; the screen's PROPOSAL_DRAFT (kit 0.12.6) one for the cars a person chose of
 * a stored search (`offerPicks`).
 */
export function offerPlan(p: {
  dispatchId: string;
  inquiry: Inquiry;
  own: boolean;
  customer: Customer;
  channel: string;
  clusterId: number | null;
  lotRefs: readonly MessagePick[];
  grouped: ReturnType<typeof groupPicks>;
  vehiclesById: ReadonlyMap<string, Vehicle>;
  now: string;
  cfg: AgentConfig;
}): DispatchPlan {
  const currency = quoteCurrency(p.customer, p.own ? p.inquiry : null);
  const { subject, body } = renderMessage(p.own ? p.inquiry : null, p.customer, [...p.lotRefs], p.vehiclesById as Map<string, Vehicle>, p.cfg, { currency });
  return {
    dispatch_id: p.dispatchId,
    inquiry_id: p.inquiry.inquiry_id,
    customer_cluster_id: p.clusterId,
    status: "pending_approval",
    channel: p.channel,
    currency,
    recipient_ids: [p.customer.customer_id],
    lot_keys: messageOrder(p.grouped),
    subject,
    body,
    items: dispatchItems(p.grouped, p.cfg, { currency }),
    created_at: p.now,
  };
}

/**
 * PROPOSAL_DRAFT (kit 0.12.6): the offer of some picks of a stored search to the inquirer - the picks in the search's
 * order, grouped and numbered as `target` would, with the stored vehicles. The channel decision is the caller's.
 */
export function offerPicks(p: { dispatchId: string; inquiry: Inquiry; customer: Customer; channel: string; clusterId: number | null; picks: readonly ScoredLot[]; vehicles: readonly Vehicle[]; now: string; cfg: Partial<AgentConfig> }): DispatchPlan {
  const cfg = AgentConfig.parse(p.cfg);
  const vehiclesById = new Map(p.vehicles.map((v) => [v.vehicle_id, v]));
  const lotRefs = messagePicks(p.picks);
  return offerPlan({ dispatchId: p.dispatchId, inquiry: p.inquiry, own: true, customer: p.customer, channel: p.channel, clusterId: p.clusterId, lotRefs, grouped: groupPicks(lotRefs, vehiclesById), vehiclesById, now: p.now, cfg });
}
