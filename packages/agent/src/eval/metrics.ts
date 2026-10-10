/**
 * Search-quality metrics (docs/search_quality_methodology.md §5-§7, requests 2 and 5). Pure functions over
 * graded rankings: no I/O, no lot data. Grades are the 0-3 relevance scale of the methodology (§4): 3 exact,
 * 2 acceptable, 1 substitute / internal, 0 wrong; "recommendable" = grade ≥ 2.
 *
 * The unit of every statistic is the inquiry: the bootstrap resamples inquiries, never hits (§7).
 */
import { prng } from "../v6/clustering.js";

/** Grade from which a lot is recommendable (the positive class of recall, MRR, P@k and the threshold). */
export const RELEVANT_GRADE = 2;

/** DCG@k with graded gains 2^g − 1 and a log2(i + 1) discount (i from 1). */
export function dcgAtK(grades: readonly number[], k: number): number {
  let s = 0;
  for (let i = 0; i < Math.min(k, grades.length); i++) s += (2 ** grades[i]! - 1) / Math.log2(i + 2);
  return s;
}

/**
 * nDCG@k: DCG of the ranking over DCG of the judged pool sorted by grade (IDCG). null when the pool holds no
 * lot above grade 0 (nothing to find: the inquiry is left out of the mean).
 */
export function ndcgAtK(ranked: readonly number[], pool: readonly number[], k: number): number | null {
  const ideal = dcgAtK([...pool].sort((a, b) => b - a), k);
  return ideal > 0 ? dcgAtK(ranked, k) / ideal : null;
}

/** Capped recall |R ∩ top-k| / min(k, |R|); null when R is empty. */
export function recallAtK(ranked: readonly string[], relevant: ReadonlySet<string>, k: number): number | null {
  if (!relevant.size) return null;
  let hit = 0;
  for (const key of ranked.slice(0, k)) if (relevant.has(key)) hit += 1;
  return hit / Math.min(k, relevant.size);
}

/** 1 / rank of the first recommendable result, 0 when none is ranked; null when the inquiry has no relevant lot. */
export function reciprocalRank(ranked: readonly number[], relevantCount: number): number | null {
  if (relevantCount <= 0) return null;
  const i = ranked.findIndex((g) => g >= RELEVANT_GRADE);
  return i < 0 ? 0 : 1 / (i + 1);
}

/** P@k = |{i ≤ k : g_i ≥ 2}| / k - divided by k even when fewer results came back (inventory-limited). */
export function precisionAtK(ranked: readonly number[], k: number): number {
  return ranked.slice(0, k).filter((g) => g >= RELEVANT_GRADE).length / k;
}

/** Jaccard of two top-k lists; null when both are empty. */
export function jaccardAtK(a: readonly string[], b: readonly string[], k: number): number | null {
  const x = new Set(a.slice(0, k));
  const y = new Set(b.slice(0, k));
  const union = new Set([...x, ...y]);
  if (!union.size) return null;
  let both = 0;
  for (const v of x) if (y.has(v)) both += 1;
  return both / union.size;
}

/**
 * Kendall τ-b between two top-k lists on the union of both: a key missing from a list takes rank k + 1 (tied
 * at the bottom), and τ-b corrects for those ties. null when either side has no ordered pair.
 */
export function kendallTauB(a: readonly string[], b: readonly string[], k: number): number | null {
  const ra = new Map(a.slice(0, k).map((key, i) => [key, i + 1]));
  const rb = new Map(b.slice(0, k).map((key, i) => [key, i + 1]));
  const keys = [...new Set([...ra.keys(), ...rb.keys()])];
  const x = keys.map((key) => ra.get(key) ?? k + 1);
  const y = keys.map((key) => rb.get(key) ?? k + 1);
  let concordant = 0;
  let discordant = 0;
  let tiesX = 0;
  let tiesY = 0;
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const dx = x[i]! - x[j]!;
      const dy = y[i]! - y[j]!;
      if (dx === 0) tiesX += 1;
      if (dy === 0) tiesY += 1;
      if (dx === 0 || dy === 0) continue;
      if (dx * dy > 0) concordant += 1;
      else discordant += 1;
    }
  }
  const pairs = (keys.length * (keys.length - 1)) / 2;
  const denominator = Math.sqrt((pairs - tiesX) * (pairs - tiesY));
  return denominator > 0 ? (concordant - discordant) / denominator : null;
}

/** ROC-AUC by Mann-Whitney: P(s⁺ > s⁻) + ½ P(s⁺ = s⁻); null without both classes. */
export function rocAuc(positives: readonly number[], negatives: readonly number[]): number | null {
  if (!positives.length || !negatives.length) return null;
  const neg = [...negatives].sort((a, b) => a - b);
  let wins = 0;
  for (const p of positives) {
    // count negatives below p and equal to p by binary search
    let lo = 0;
    let hi = neg.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (neg[mid]! < p) lo = mid + 1;
      else hi = mid;
    }
    let eq = lo;
    while (eq < neg.length && neg[eq] === p) eq += 1;
    wins += lo + (eq - lo) / 2;
  }
  return wins / (positives.length * neg.length);
}

/** Wilson score interval of a proportion (95 % by default); null when n = 0. */
export function wilsonInterval(successes: number, n: number, z = 1.959963984540054): [number, number] | null {
  if (n <= 0) return null;
  const p = successes / n;
  const d = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (centre - half) / d), Math.min(1, (centre + half) / d)];
}

export interface Estimate {
  /** The statistic on all units; null when it is undefined (no unit, or a zero denominator). */
  value: number | null;
  /** Percentile bootstrap interval; null without resamples or with a constant null statistic. */
  ci: [number, number] | null;
  /** Units (inquiries) the statistic was computed on. */
  n: number;
}

export interface BootstrapOptions {
  /** Resamples (methodology: 2,000; 0 = no interval). */
  resamples?: number;
  seed?: number;
  /** Two-sided level: 0.05 → 95 % interval. */
  alpha?: number;
}

/**
 * Cluster bootstrap with the inquiry as the unit (§7): resample units with replacement, recompute `stat`
 * on each resample, take the percentile interval. Seeded, so a report is reproducible.
 */
export function bootstrapCI<T>(units: readonly T[], stat: (sample: readonly T[]) => number | null, opts: BootstrapOptions = {}): Estimate {
  const value = units.length ? stat(units) : null;
  const resamples = opts.resamples ?? 2000;
  if (!units.length || value === null || resamples <= 0) return { value, ci: null, n: units.length };
  const rand = prng(opts.seed ?? 1);
  const draws: number[] = [];
  const sample: T[] = new Array(units.length);
  for (let b = 0; b < resamples; b++) {
    for (let i = 0; i < units.length; i++) sample[i] = units[Math.floor(rand() * units.length)]!;
    const s = stat(sample);
    if (s !== null && Number.isFinite(s)) draws.push(s);
  }
  if (!draws.length) return { value, ci: null, n: units.length };
  draws.sort((a, b) => a - b);
  const alpha = opts.alpha ?? 0.05;
  return { value, ci: [quantile(draws, alpha / 2), quantile(draws, 1 - alpha / 2)], n: units.length };
}

/** Linear-interpolated quantile of a sorted array. */
export function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return NaN;
  const at = (sorted.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

/** Mean of the defined values; null when none is defined. */
export function meanOf(values: ReadonlyArray<number | null>): number | null {
  const v = values.filter((x): x is number => x !== null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Mean of a per-inquiry metric with its bootstrap interval; inquiries where it is undefined are left out. */
export function meanEstimate(values: ReadonlyArray<number | null>, opts: BootstrapOptions = {}): Estimate {
  const defined = values.filter((x): x is number => x !== null && Number.isFinite(x));
  return bootstrapCI(defined, (s) => meanOf(s), opts);
}

/** Σ numerator / Σ denominator over inquiries (a rate of picks or hits) with its cluster bootstrap interval. */
export function ratioEstimate(units: ReadonlyArray<{ num: number; den: number }>, opts: BootstrapOptions = {}): Estimate {
  const ratio = (s: ReadonlyArray<{ num: number; den: number }>): number | null => {
    let num = 0;
    let den = 0;
    for (const u of s) {
      num += u.num;
      den += u.den;
    }
    return den > 0 ? num / den : null;
  };
  return bootstrapCI(units, ratio, opts);
}

// ------------------------------------------------------------------ score threshold (request 5, §10)

/** One X3 hit of one inquiry as the threshold sees it. */
export interface GateHit {
  score: number;
  /** grade ≥ 2. */
  positive: boolean;
  /** The grade depends on a field the lot does not have: left out of precision, kept in the counts. */
  uncertain: boolean;
}

/** The hits of one inquiry the gate applies to (inside the parsed model scope), with the top in-scope score. */
export interface GateInquiry {
  /** Top search score among the in-scope hits of the request (s₁); null without any. */
  top: number | null;
  hits: readonly GateHit[];
}

export interface GateOutcome {
  abs: number | null;
  rel: number;
  kept: number;
  /** Kept positives. */
  tp: number;
  /** Kept non-positives with a certain grade. */
  fp: number;
  positives: number;
  /** tp / (tp + fp); null when nothing certain is kept. */
  precision: number | null;
  /** tp / positives; null without positives. */
  recall: number | null;
  /** Inquiries without a positive hit that still keep something / inquiries without a positive hit. */
  false_recommend: number | null;
  /** Inquiries with a positive hit that keep nothing / inquiries with a positive hit. */
  false_empty: number | null;
}

/** Whether the CRM rule keeps a hit: s ≥ abs and s ≥ rel × s₁ (targeting.ts, R5). */
export function passesGate(score: number, top: number | null, abs: number | null, rel: number): boolean {
  if (top === null) return false;
  const cut = Math.max(abs ?? -Infinity, rel > 0 ? rel * top : -Infinity);
  return score >= cut;
}

/** Precision, recall, false-recommend and false-empty of one (abs, rel) pair over all inquiries. */
export function gateOutcome(inquiries: readonly GateInquiry[], abs: number | null, rel: number): GateOutcome {
  let kept = 0;
  let tp = 0;
  let fp = 0;
  let positives = 0;
  let noPos = 0;
  let noPosKept = 0;
  let withPos = 0;
  let withPosEmpty = 0;
  for (const q of inquiries) {
    let keptHere = 0;
    let posHere = 0;
    for (const h of q.hits) {
      if (h.positive) posHere += 1;
      if (!passesGate(h.score, q.top, abs, rel)) continue;
      keptHere += 1;
      if (h.positive) tp += 1;
      else if (!h.uncertain) fp += 1;
    }
    kept += keptHere;
    positives += posHere;
    if (posHere) {
      withPos += 1;
      if (!keptHere) withPosEmpty += 1;
    } else {
      noPos += 1;
      if (keptHere) noPosKept += 1;
    }
  }
  return {
    abs,
    rel,
    kept,
    tp,
    fp,
    positives,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: positives ? tp / positives : null,
    false_recommend: noPos ? noPosKept / noPos : null,
    false_empty: withPos ? withPosEmpty / withPos : null,
  };
}

export interface SweepGrid {
  /** Absolute floors (null = none). Default 0 to 1 in steps of 0.005 (§10.4). */
  abs?: ReadonlyArray<number | null>;
  /** Relative floors. Default 0 (none) and 0.5 to 1 in steps of 0.05. */
  rel?: readonly number[];
}

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

export const DEFAULT_ABS_GRID: ReadonlyArray<number> = Array.from({ length: 201 }, (_, i) => round3(i * 0.005));
export const DEFAULT_REL_GRID: ReadonlyArray<number> = [0, ...Array.from({ length: 11 }, (_, i) => round3(0.5 + i * 0.05))];

/** gateOutcome over a grid of (abs, rel) pairs. */
export function thresholdSweep(inquiries: readonly GateInquiry[], grid: SweepGrid = {}): GateOutcome[] {
  const out: GateOutcome[] = [];
  for (const rel of grid.rel ?? DEFAULT_REL_GRID) for (const abs of grid.abs ?? DEFAULT_ABS_GRID) out.push(gateOutcome(inquiries, abs, rel));
  return out;
}

export interface ThresholdTarget {
  /** Minimum precision, on this point and every stricter abs of the same rel (monotone envelope). */
  min_precision?: number;
  max_false_recommend?: number;
  /** Lowest allowed abs (the release's noise floor p99.9, when known). */
  min_abs?: number;
}

/**
 * The grid points the calibration of §10.4 accepts, best first: the precision target holds on the point and on
 * every stricter abs of the same rel (monotone envelope), false-recommend stays within its limit and abs is at
 * or above the noise floor. Order: largest recall, then higher precision, then the higher abs.
 */
export function qualifyingThresholds(sweep: readonly GateOutcome[], target: ThresholdTarget = {}): GateOutcome[] {
  const minP = target.min_precision ?? 0.95;
  const maxFr = target.max_false_recommend ?? 0.05;
  const minAbs = target.min_abs ?? -Infinity;
  const byRel = new Map<number, GateOutcome[]>();
  for (const o of sweep) byRel.set(o.rel, [...(byRel.get(o.rel) ?? []), o]);
  const ok: GateOutcome[] = [];
  for (const points of byRel.values()) {
    // strictest first: the envelope holds while every stricter point that keeps something meets the target
    const sorted = [...points].sort((a, b) => (b.abs ?? -Infinity) - (a.abs ?? -Infinity));
    let envelope = true;
    for (const o of sorted) {
      if (o.precision !== null && o.precision < minP) envelope = false;
      if (!envelope || o.precision === null || o.recall === null) continue;
      if ((o.abs ?? -Infinity) < minAbs) continue;
      if (o.false_recommend !== null && o.false_recommend > maxFr) continue;
      ok.push(o);
    }
  }
  return ok.sort((a, b) => b.recall! - a.recall! || b.precision! - a.precision! || (b.abs ?? -Infinity) - (a.abs ?? -Infinity) || b.rel - a.rel);
}

/** The calibration choice of §10.4: the first of qualifyingThresholds, or null when no grid point qualifies. */
export function chooseThreshold(sweep: readonly GateOutcome[], target: ThresholdTarget = {}): GateOutcome | null {
  return qualifyingThresholds(sweep, target)[0] ?? null;
}
