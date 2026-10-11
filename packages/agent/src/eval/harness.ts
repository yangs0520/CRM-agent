/**
 * `crm eval-search` (requests 2 and 5): run a labelled inquiry set through the trial world - the same rule
 * parser, METHOD 3 targeting, model scope, search-score threshold and X3 stand-in as `crm trial` - and measure
 * the search against gold grades or the silver rules (docs/search_quality_methodology.md).
 *
 * Nothing is stored or sent: no database, an empty customer context (no profiles, no clusters, no dispatch
 * routes). The report holds aggregates and the set's own inquiry ids only - no lot key, no inquiry text - so it
 * can leave the machine the data is on; the data itself (real encoder outputs) stays internal.
 *
 * The numbers describe the release the world was built from. On the trial stand-in T they are void for the
 * production encoder (methodology §1.1 T5): every number is keyed by the embedder fingerprint it came from.
 */
import { AgentConfig, scoreThresholdFor, type AgentConfigInput, type SearchMode, type SearchRequest, type SearchResponse } from "@crm/contracts";
import { classifyLotPrice, offerPriceForLot } from "../lot-price.js";
import { RuleBasedInquiryParser } from "../parser/rules.js";
import { STANDIN_FINGERPRINT } from "../trial/standin.js";
import type { TrialWorld } from "../trial/world-core.js";
import { lotClasses, lotCodes, listingModel } from "../v6/lots.js";
import type { SearchClient } from "../v6/ports.js";
import { gateScore, target, type TargetingContext } from "../v6/targeting.js";
import { gradedLot, hasScope, lotInScope, prepareIntent, requestType, silverGrade, type EvalSetLine, type GradedLot, type RequestType } from "./grades.js";
import {
  gateOutcome,
  jaccardAtK,
  kendallTauB,
  meanEstimate,
  meanOf,
  ndcgAtK,
  precisionAtK,
  qualifyingThresholds,
  ratioEstimate,
  recallAtK,
  reciprocalRank,
  RELEVANT_GRADE,
  rocAuc,
  thresholdSweep,
  wilsonInterval,
  type BootstrapOptions,
  type Estimate,
  type GateInquiry,
  type GateOutcome,
  type ThresholdTarget,
} from "./metrics.js";

/** The customer id every evaluated inquiry is parsed for (no such customer exists: nothing is routed). */
export const EVAL_CUSTOMER = "EVAL";
/** Strata below this many inquiries are reported but marked insufficient (§7). */
export const MIN_STRATUM = 30;

export interface EvalOptions {
  /** AgentConfig for METHOD 3 (tolerances, thresholds, markup); the defaults otherwise. */
  cfg?: AgentConfigInput;
  /** Parse and search time; default the auction day of the world at 09:00 UTC (reproducible). */
  now?: string;
  /** Cut-off of nDCG, recall, P and Jaccard (10); recall is also reported at the X3 k. */
  k?: number;
  bootstrap?: BootstrapOptions;
  target?: ThresholdTarget;
}

export interface PerInquiry {
  id: string;
  lang: string;
  segment: string;
  request_type: RequestType;
  /** How METHOD 3 searched it (process 4.1): model / spec are T-gated, class / anything are not. */
  search_mode: SearchMode;
  mode: "gold" | "silver" | "gold+silver";
  hits: number;
  /** |R|: recommendable lots in the snapshot that pass the hard exclusions. */
  relevant: number;
  ndcg: number | null;
  recall_k: number | null;
  recall_x3: number | null;
  mrr: number | null;
  p_k: number;
  picks: number;
  /** Picks outside the gold intent's model scope; null without an intent scope. */
  wrong_picks: number | null;
  /** Picks below grade 3. */
  inexact_picks: number;
  /** Why nothing is recommended (FR-6.4 sales reason); null when something is. */
  empty_reason: string | null;
  /** Top in-scope search score (s₁). */
  top1: number | null;
  /** Hits kept by the configured gate. */
  kept: number;
}

export interface ConsistencyRow {
  variant: string;
  pairs: number;
  jaccard_mean: number | null;
  jaccard_min: number | null;
  tau_mean: number | null;
  tau_min: number | null;
  /** Share of pairs whose top hit is the same model family. */
  top1_family_same: number | null;
  delta_top1_mean: number | null;
  delta_top1_max: number | null;
}

export interface StratumRow {
  by: "lang" | "segment" | "request_type" | "search_mode";
  value: string;
  n: number;
  insufficient: boolean;
  ndcg: number | null;
  recall_x3: number | null;
  wrong_model_rate: number | null;
  empty_rate: number | null;
  /** Precision / recall of the configured gate inside the stratum. */
  gate_precision: number | null;
  gate_recall: number | null;
}

export interface EvalReport {
  format: "crm-eval-search";
  version: 1;
  world: { release_id: string; embedder_fingerprint: string; standin: boolean; date: string; lots: number; searchable: number; eligible: number };
  set: { inquiries: number; gold: number; silver: number; gold_silver: number; pairs: number };
  config: { k: number; k_x3: number; gate: { abs: number | null; rel: number; scope: "fingerprint" | "default" }; resamples: number; seed: number; min_precision: number; max_false_recommend: number };
  retrieval: { ndcg: Estimate; recall_k: Estimate; recall_x3: Estimate; mrr: Estimate; p_k: Estimate; auc_pooled: number | null; auc_within: { mean: number | null; n: number } };
  picks: {
    total: number;
    wrong_model_rate: Estimate;
    inexact_rate: Estimate;
    empty_rate: Estimate;
    empty_by_reason: Record<string, number>;
    false_recommend: Estimate;
    false_empty: Estimate;
  };
  threshold: {
    configured: GateOutcome & { precision_ci: [number, number] | null; precision_wilson: [number, number] | null; recall_ci: [number, number] | null };
    /** The calibration choice on this set (largest recall under the target, monotone envelope). */
    suggested: GateOutcome | null;
    /** The best qualifying point of each relative floor (up to 5), best first. */
    sweep_top: GateOutcome[];
  };
  consistency: ConsistencyRow[];
  strata: StratumRow[];
  coverage: { judged_hits: number; uncertain_hits: number; unknown_fields: Record<string, number>; unjudged_hits: number; missing_judged_keys: number; no_intent_scope: number };
  per_inquiry: PerInquiry[];
}

/** Internal per-inquiry record: what the report aggregates (lot keys stay in here, never in the report). */
interface Run {
  row: PerInquiry;
  line: EvalSetLine;
  ranked: string[];
  scores: number[];
  topFamily: string | null;
  gate: GateInquiry;
  /** In-scope hits for the AUC: positives and certain negatives. */
  posScores: number[];
  negScores: number[];
  noRelevant: boolean;
  recommended: boolean;
  wrong: { num: number; den: number } | null;
  inexact: { num: number; den: number };
}

const EMPTY_CTX: TargetingContext = { customers: new Map(), profiles: new Map(), customerClusters: [], affinity: {}, lotBoost: {}, lastInbound: new Map() };

/** Lots the search side never returns whatever the request (FR-4.2 default exclusions; sold lots). */
function hardExcludedKeys(world: TrialWorld): Set<string> {
  const out = new Set<string>();
  for (const l of world.lots) if (l.grade === 9 || l.anomalies.includes("VIN_INVALID")) out.add(l.lot_key);
  for (const r of world.records) {
    if (!r.price) continue;
    const basis = classifyLotPrice(r.price);
    if (basis.auction_result === "sold_other" || basis.auction_result === "sold") out.add(r.lot_key);
  }
  return out;
}

export async function runEvalSearch(world: TrialWorld, set: readonly EvalSetLine[], opts: EvalOptions = {}): Promise<EvalReport> {
  const cfg = AgentConfig.parse(opts.cfg ?? {});
  const k = opts.k ?? 10;
  const kX3 = cfg.top_vehicles * cfg.search_k_factor;
  const now = opts.now ?? `${world.day.date}T09:00:00Z`;
  const boot: BootstrapOptions = { resamples: opts.bootstrap?.resamples ?? 2000, seed: opts.bootstrap?.seed ?? 1, alpha: opts.bootstrap?.alpha ?? 0.05 };
  const tgt: Required<Pick<ThresholdTarget, "min_precision" | "max_false_recommend">> & ThresholdTarget = { min_precision: 0.95, max_false_recommend: 0.05, ...opts.target };
  const tol = { year_tolerance: cfg.year_tolerance, mileage_tolerance: cfg.mileage_tolerance, budget_tolerance: cfg.budget_tolerance };

  // the snapshot as the silver rules see it: every searchable lot with its 9 details, 4.2 values, classes and offer price
  const excluded = hardExcludedKeys(world);
  const lots = new Map<string, GradedLot>();
  for (const r of world.records) {
    const ev = world.evidence.get(r.lot_key);
    if (!ev) continue;
    lots.set(r.lot_key, gradedLot(ev.details, ev, lotClasses(lotCodes(ev.c ? { c: ev.c } : undefined, r.vector).codes), r.price ? offerPriceForLot(r.price, cfg).offer_price : null));
  }
  const eligible = [...lots.keys()].filter((key) => !excluded.has(key));

  const parser = new RuleBasedInquiryParser();
  const runs: Run[] = [];
  const unknownFields: Record<string, number> = {};
  let judgedHits = 0;
  let uncertainHits = 0;
  let unjudgedHits = 0;
  let missingJudged = 0;
  let noIntentScope = 0;

  for (const [i, line] of set.entries()) {
    const inquiry = parser.parse(line.text, EVAL_CUSTOMER, { now, currency: line.currency ?? "KRW", inquiry_id: `EVAL-${i + 1}` });
    let response: SearchResponse | null = null;
    const recording: SearchClient = {
      search: async (req: SearchRequest) => (response = await world.search.search(req)),
    };
    const result = await target(inquiry, EMPTY_CTX, { search: recording, embedder: world.embedder, lots: world.lotSource }, now, cfg);
    const hits = (response as SearchResponse | null)?.results ?? [];

    // grades: gold where judged, else silver from the intent, else 0
    const prepared = line.intent ? prepareIntent(line.intent) : null;
    const silver = new Map<string, ReturnType<typeof silverGrade>>();
    const gradeOf = (key: string): { grade: number; uncertain: boolean; judged: boolean } => {
      const gold = line.grades?.[key];
      if (gold !== undefined) return { grade: gold, uncertain: false, judged: true };
      if (!prepared) return { grade: 0, uncertain: false, judged: false };
      const lot = lots.get(key);
      if (!lot) return { grade: 0, uncertain: false, judged: false };
      let g = silver.get(key);
      if (!g) {
        g = silverGrade(prepared, lot, tol);
        silver.set(key, g);
      }
      return { grade: g.grade, uncertain: g.depends_on_unknown, judged: false };
    };
    if (line.grades) for (const key of Object.keys(line.grades)) if (!lots.has(key) || excluded.has(key)) missingJudged += 1;
    const pool = eligible.map((key) => gradeOf(key).grade);
    const relevant = new Set(eligible.filter((key) => gradeOf(key).grade >= RELEVANT_GRADE));

    const ranked = hits.map((h) => h.lot_key);
    const graded = ranked.map(gradeOf);
    const rankedGrades = graded.map((g) => g.grade);
    for (const [j, g] of graded.entries()) {
      if (line.grades && !g.judged) unjudgedHits += 1;
      if (g.judged || line.intent) judgedHits += 1;
      if (g.uncertain) uncertainHits += 1;
      const s = silver.get(ranked[j]!);
      if (s && !g.judged) for (const f of s.unknown) unknownFields[f] = (unknownFields[f] ?? 0) + 1;
    }

    // the gate's population: hits inside the parsed scope (the CRM drops the rest before the threshold)
    const reasonOf = new Map(result.excluded.map((e) => [e.lot_key, e.reason]));
    const gateHits = hits
      .map((h, j) => ({ h, g: graded[j]! }))
      .filter(({ h }) => {
        const reason = reasonOf.get(h.lot_key);
        return reason !== "MODEL_SCOPE" && reason !== "MODEL_UNRESOLVED";
      })
      .map(({ h, g }) => ({ score: gateScore(h), positive: g.grade >= RELEVANT_GRADE, uncertain: g.uncertain }));
    // class and anything requests carry no T gate: they stay out of the gate's population (calibration is model / spec only)
    const gate: GateInquiry = { top: result.threshold.gated ? result.threshold.top : null, hits: result.threshold.gated ? gateHits : [] };

    // picks: relaxed alternatives stay internal unless dispatch_relaxed (FR-6.4)
    const picks = result.relaxed && !cfg.dispatch_relaxed ? [] : result.lots;
    const scope = prepared?.scope ?? null;
    let wrong: Run["wrong"] = null;
    if (scope && hasScope(scope)) {
      const out = picks.filter((p) => {
        const lot = lots.get(p.lot_key);
        return !lot || !lotInScope(scope, lot);
      }).length;
      wrong = { num: out, den: picks.length };
    } else noIntentScope += 1;
    const inexact = picks.filter((p) => gradeOf(p.lot_key).grade < 3).length;
    const emptyReason = picks.length ? null : (result.queued_for_sales.find((q) => q.customer_id === EVAL_CUSTOMER)?.reason ?? "NO_RESULTS");
    const kept = gateOutcome([gate], result.threshold.abs, result.threshold.rel).kept;

    const row: PerInquiry = {
      id: line.id,
      lang: line.lang ?? result.language,
      segment: line.segment ?? "-",
      request_type: scope ? requestType(scope) : requestType(result.scope),
      search_mode: result.mode,
      mode: line.grades && line.intent ? "gold+silver" : line.grades ? "gold" : "silver",
      hits: hits.length,
      relevant: relevant.size,
      ndcg: ndcgAtK(rankedGrades, pool, k),
      recall_k: recallAtK(ranked, relevant, k),
      recall_x3: recallAtK(ranked, relevant, kX3),
      mrr: reciprocalRank(rankedGrades, relevant.size),
      p_k: precisionAtK(rankedGrades, k),
      picks: picks.length,
      wrong_picks: wrong ? wrong.num : null,
      inexact_picks: inexact,
      empty_reason: emptyReason,
      top1: result.threshold.top,
      kept,
    };
    const topHit = hits[0];
    runs.push({
      row,
      line,
      ranked,
      scores: hits.map((h) => h.score),
      topFamily: topHit ? listingModel({ model: topHit.details.name.family, generation: topHit.details.name.gen, trim: topHit.details.name.trim }) : null,
      gate,
      posScores: gate.hits.filter((h) => h.positive).map((h) => h.score),
      negScores: gate.hits.filter((h) => !h.positive && !h.uncertain).map((h) => h.score),
      noRelevant: relevant.size === 0,
      recommended: picks.length > 0,
      wrong,
      inexact: { num: inexact, den: picks.length },
    });
  }

  const rows = runs.map((r) => r.row);
  // every request of one world shares the embedder fingerprint, so one row of score_thresholds applies to all
  const { abs, rel, scope: gateScope } = scoreThresholdFor(cfg, world.release.embedder_fingerprint);
  const configuredGate = { abs, rel, scope: gateScope };

  const gates = runs.map((r) => r.gate);
  const configured = gateOutcome(gates, configuredGate.abs, configuredGate.rel);
  const perGate = runs.map((r) => gateOutcome([r.gate], configuredGate.abs, configuredGate.rel));
  const sweep = thresholdSweep(gates);
  const qualifying = qualifyingThresholds(sweep, tgt);
  // the best qualifying point of each relative floor, best first
  const seenRel = new Set<number>();
  const bestPerRel = qualifying.filter((o) => !seenRel.has(o.rel) && seenRel.add(o.rel)).slice(0, 5);

  const within = runs.map((r) => rocAuc(r.posScores, r.negScores)).filter((x): x is number => x !== null);
  const reasons: Record<string, number> = {};
  for (const r of rows) if (r.empty_reason) reasons[r.empty_reason] = (reasons[r.empty_reason] ?? 0) + 1;

  return {
    format: "crm-eval-search",
    version: 1,
    world: {
      release_id: world.release.release_id,
      embedder_fingerprint: world.release.embedder_fingerprint,
      standin: world.release.embedder_fingerprint === STANDIN_FINGERPRINT,
      date: world.day.date,
      lots: world.lots.length,
      searchable: world.records.length,
      eligible: eligible.length,
    },
    set: {
      inquiries: rows.length,
      gold: rows.filter((r) => r.mode === "gold").length,
      silver: rows.filter((r) => r.mode === "silver").length,
      gold_silver: rows.filter((r) => r.mode === "gold+silver").length,
      pairs: consistencyPairs(runs).length,
    },
    config: {
      k,
      k_x3: kX3,
      gate: configuredGate,
      resamples: boot.resamples!,
      seed: boot.seed!,
      min_precision: tgt.min_precision,
      max_false_recommend: tgt.max_false_recommend,
    },
    retrieval: {
      ndcg: meanEstimate(rows.map((r) => r.ndcg), boot),
      recall_k: meanEstimate(rows.map((r) => r.recall_k), boot),
      recall_x3: meanEstimate(rows.map((r) => r.recall_x3), boot),
      mrr: meanEstimate(rows.map((r) => r.mrr), boot),
      p_k: meanEstimate(rows.map((r) => r.p_k), boot),
      auc_pooled: rocAuc(runs.flatMap((r) => r.posScores), runs.flatMap((r) => r.negScores)),
      auc_within: { mean: meanOf(within), n: within.length },
    },
    picks: {
      total: rows.reduce((s, r) => s + r.picks, 0),
      wrong_model_rate: ratioEstimate(runs.flatMap((r) => (r.wrong ? [r.wrong] : [])), boot),
      inexact_rate: ratioEstimate(runs.map((r) => r.inexact), boot),
      empty_rate: ratioEstimate(runs.map((r) => ({ num: r.recommended ? 0 : 1, den: 1 })), boot),
      empty_by_reason: reasons,
      false_recommend: ratioEstimate(runs.filter((r) => r.noRelevant).map((r) => ({ num: r.recommended ? 1 : 0, den: 1 })), boot),
      false_empty: ratioEstimate(runs.filter((r) => !r.noRelevant).map((r) => ({ num: r.recommended ? 0 : 1, den: 1 })), boot),
    },
    threshold: {
      configured: {
        ...configured,
        precision_ci: ratioEstimate(perGate.map((o) => ({ num: o.tp, den: o.tp + o.fp })), boot).ci,
        precision_wilson: wilsonInterval(configured.tp, configured.tp + configured.fp),
        recall_ci: ratioEstimate(perGate.map((o) => ({ num: o.tp, den: o.positives })), boot).ci,
      },
      suggested: qualifying[0] ?? null,
      sweep_top: bestPerRel,
    },
    consistency: consistency(runs, k, kX3),
    strata: strata(runs, configuredGate),
    coverage: { judged_hits: judgedHits, uncertain_hits: uncertainHits, unknown_fields: unknownFields, unjudged_hits: unjudgedHits, missing_judged_keys: missingJudged, no_intent_scope: noIntentScope },
    per_inquiry: rows,
  };
}

/** (base, variant) pairs: lines sharing `pair`, each compared with the line marked "base" (else the first). */
function consistencyPairs(runs: readonly Run[]): Array<[Run, Run]> {
  const groups = new Map<string, Run[]>();
  for (const r of runs) if (r.line.pair) groups.set(r.line.pair, [...(groups.get(r.line.pair) ?? []), r]);
  const out: Array<[Run, Run]> = [];
  for (const members of groups.values()) {
    const base = members.find((m) => m.line.variant === "base") ?? members[0]!;
    for (const m of members) if (m !== base) out.push([base, m]);
  }
  return out;
}

/** Invariance of paired queries (§6.2): Jaccard@k, Kendall τ-b on the X3 lists, top-1 family, |Δ top-1|. */
function consistency(runs: readonly Run[], k: number, kX3: number): ConsistencyRow[] {
  const byVariant = new Map<string, Array<[Run, Run]>>();
  for (const [a, b] of consistencyPairs(runs)) {
    const v = b.line.variant ?? "variant";
    byVariant.set(v, [...(byVariant.get(v) ?? []), [a, b]]);
  }
  const min = (xs: number[]) => (xs.length ? Math.min(...xs) : null);
  const max = (xs: number[]) => (xs.length ? Math.max(...xs) : null);
  return [...byVariant.entries()]
    .sort((x, y) => x[0].localeCompare(y[0]))
    .map(([variant, pairs]) => {
      const jac = pairs.map(([a, b]) => jaccardAtK(a.ranked, b.ranked, k)).filter((x): x is number => x !== null);
      const tau = pairs.map(([a, b]) => kendallTauB(a.ranked, b.ranked, kX3)).filter((x): x is number => x !== null);
      const both = pairs.filter(([a, b]) => a.topFamily !== null && b.topFamily !== null);
      const delta = both.map(([a, b]) => Math.abs(a.scores[0]! - b.scores[0]!));
      return {
        variant,
        pairs: pairs.length,
        jaccard_mean: meanOf(jac),
        jaccard_min: min(jac),
        tau_mean: meanOf(tau),
        tau_min: min(tau),
        top1_family_same: both.length ? both.filter(([a, b]) => a.topFamily === b.topFamily).length / both.length : null,
        delta_top1_mean: meanOf(delta),
        delta_top1_max: max(delta),
      };
    });
}

function strata(runs: readonly Run[], gate: { abs: number | null; rel: number }): StratumRow[] {
  const out: StratumRow[] = [];
  for (const by of ["lang", "segment", "request_type", "search_mode"] as const) {
    const groups = new Map<string, Run[]>();
    for (const r of runs) groups.set(r.row[by], [...(groups.get(r.row[by]) ?? []), r]);
    for (const [value, members] of [...groups.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
      const wrong = members.flatMap((m) => (m.wrong ? [m.wrong] : []));
      const wrongDen = wrong.reduce((s, w) => s + w.den, 0);
      const g = gateOutcome(members.map((m) => m.gate), gate.abs, gate.rel);
      out.push({
        by,
        value,
        n: members.length,
        insufficient: members.length < MIN_STRATUM,
        ndcg: meanOf(members.map((m) => m.row.ndcg)),
        recall_x3: meanOf(members.map((m) => m.row.recall_x3)),
        wrong_model_rate: wrongDen ? wrong.reduce((s, w) => s + w.num, 0) / wrongDen : null,
        empty_rate: members.filter((m) => !m.recommended).length / members.length,
        gate_precision: g.precision,
        gate_recall: g.recall,
      });
    }
  }
  return out;
}
