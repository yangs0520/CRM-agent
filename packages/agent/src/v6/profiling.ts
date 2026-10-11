/**
 * METHOD 1 - PROFILING on v6 inputs (PRD §3 R6, Q18).
 *
 * A customer's preference is a block-wise mean, in the v6 576 layout, of
 *   - the T vectors of their inquiries (same embedder as the lots, "query: " side) × 1.0,
 *   - the vectors of the lots they bought × 2.5,
 *   - the vectors of the lots they reacted to × feedback score × learning rate,
 * each decayed by age (half-life). Customer attributes live in the customer block (cb1).
 * Customers are clustered with spherical k-means on [weighted preference ⊕ block × weight].
 * Preferences are stored with the encoder release they were built from.
 *
 * Group preferences (AAA_SEARCH_CONTRACT §2.9) weigh the AAA groups of the same inputs - the 차종·세대 node, the
 * 하위군 and the cluster ids stored with each lot, the families and generations an inquiry names - with the same
 * weights and decay, normalised to a largest |weight| of 1. They are string keys, so they survive an encoder release
 * change when the preference vector does not; 아무거나 and class-only requests read them (./targeting.ts).
 */
import { AgentConfig, effectiveScore, type Customer, type FeedbackEvent, type Inquiry, type Purchase, type Vehicle } from "@crm/contracts";
import { blockwiseMean, presentBlocks, tOnly, toWeightedSpace, WEIGHT_PROFILES, type Vector576 } from "@crm/encoding";
import { convert } from "../money.js";
import { customerBlock } from "./customer-block.js";
import { fitClusters, l2, nearest, type Row } from "./clustering.js";
import { nodeStem, stemKey } from "./groups.js";
import { canonicalModels, listingFuel, listingMake, listingModel, modelFamilies } from "./lots.js";
import type { LotRecord } from "./ports.js";

export interface CustomerProfile {
  customer_id: string;
  release_id: string;
  /** v6 layout, each present block unit length; null without history. */
  preference: Float64Array | null;
  /** Inputs (inquiry T vectors and lot vectors) the preference was built from. */
  n_inputs: number;
  has_history: boolean;
  n_inquiries: number;
  n_purchases: number;
  conversion_rate: number;
  /** KRW. */
  avg_budget: number | null;
  total_spend: number;
  last_active: string | null;
  recency_score: number;
  frequency_score: number;
  monetary_score: number;
  engagement_score: number;
  top_makes: string[];
  top_body_types: string[];
  top_fuels: string[];
  country: string | null;
  block: number[];
  cluster_id: number | null;
  segment_label: string | null;
  /**
   * Group preferences: key (NODE:<stem> · SUB:<stem>|<disc key> · CLUSTER:<id> · FAMILY:<model>) -> weight in
   * [-1, 1]; absent on profiles stored before them.
   */
  group_prefs?: Record<string, number>;
}

export interface CustomerCluster {
  cluster_id: number;
  release_id: string;
  /** Weighted-space part of the centroid (576). */
  centroid: Float64Array;
  /** Full clustering row centroid (576 + customer block). */
  row_centroid: Float64Array;
  member_ids: string[];
  label: string;
  summary: Record<string, unknown>;
}

export interface ProfilingInput {
  customers: readonly Customer[];
  inquiries: readonly Inquiry[];
  purchases: readonly Purchase[];
  feedback: readonly FeedbackEvent[];
  /** Lots by key, for purchases and feedback (key = lot_key, else vehicle_id). */
  lots: ReadonlyMap<string, LotRecord>;
  /** T vector (256) per inquiry id, from the embedder sidecar. */
  inquiryT: ReadonlyMap<string, Float32Array>;
  /** The AAA group stored with each lot the CRM has seen (Vehicle.group, by lot key) - for the group preferences. */
  groups?: ReadonlyMap<string, NonNullable<Vehicle["group"]>>;
  releaseId: string;
  now: string;
}

/** The group-preference keys of a lot: its 차종·세대 node stem, 하위군, cluster ids and canonical family. */
export function groupPrefKeys(g: Pick<NonNullable<Vehicle["group"]>, "node_key" | "sub_key" | "cluster_ids"> | null | undefined, family?: string | null): string[] {
  const keys: string[] = [];
  if (g) {
    const stem = stemKey(nodeStem(g.node_key));
    keys.push(`NODE:${stem}`);
    if (g.sub_key !== null) keys.push(`SUB:${stem}|${g.sub_key}`);
    for (const id of g.cluster_ids ?? []) keys.push(`CLUSTER:${id}`);
  }
  if (family) keys.push(`FAMILY:${family}`);
  return keys;
}

/** Group levels from the most specific: 클러스터 > 하위군 > 차종·세대 > 차종 (the user's 차종·세대 > 하위군 > 클러스터). */
const GROUP_LEVELS = ["CLUSTER:", "SUB:", "NODE:", "FAMILY:"] as const;

/**
 * The customer's preference for a lot's groups, or null: the weight of the most specific level the lot matches
 * (the largest weight within that level, as AAA groupScore takes it), so a rejected 차종·세대 or 하위군 is never hidden
 * by a liked family ("투싼" asked about twice, three NX4 lots rejected: an NX4 lot weighs the NX4 node's weight).
 */
export function groupPreference(prefs: Readonly<Record<string, number>> | null | undefined, keys: readonly string[]): number | null {
  if (!prefs) return null;
  for (const level of GROUP_LEVELS) {
    let best: number | null = null;
    for (const k of keys) if (k.startsWith(level) && Object.hasOwn(prefs, k) && (best === null || prefs[k]! > best)) best = prefs[k]!;
    if (best !== null) return best;
  }
  return null;
}

/** Whether a customer has data for 아무거나 case 1: an own preference vector or group preferences. */
export const hasCustomerData = (p: Pick<CustomerProfile, "has_history" | "group_prefs"> | null | undefined): boolean => !!p && (p.has_history || Object.keys(p.group_prefs ?? {}).length > 0);

const DAY = 86_400_000;
export const recencyDecay = (ageDays: number, halfLife: number): number => (halfLife <= 0 ? 1 : 0.5 ** (Math.max(0, ageDays) / halfLife));
const ageDays = (now: string, at: string): number => (Date.parse(now) - Date.parse(at)) / DAY;
const later = (a: string | null, b: string | null): string | null => (!a ? b : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b);

export function topValues(values: readonly (string | null | undefined)[], n = 3): string[] {
  const counts = new Map<string, number>();
  for (const v of values) {
    const k = v?.trim().toLowerCase();
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k]) => k);
}

export const lotKeyOf = (x: { lot_key?: string | null; vehicle_id?: string | null }): string | null => x.lot_key ?? x.vehicle_id ?? null;

function budgetMid(q: Inquiry, fx: Readonly<Record<string, number>>): number | null {
  const k = (v: number | null) => convert(v, q.currency, "KRW", fx);
  const lo = k(q.budget_min);
  const hi = k(q.budget_max);
  if (lo !== null && hi !== null) return (lo + hi) / 2;
  if (hi !== null) return hi * 0.85;
  if (lo !== null) return lo * 1.15;
  return null;
}

/** Group weights scaled to a largest |weight| of 1 (zeros dropped, keys sorted). */
function normalisedPrefs(prefs: ReadonlyMap<string, number>): Record<string, number> {
  const top = Math.max(0, ...[...prefs.values()].map(Math.abs));
  if (!top) return {};
  return Object.fromEntries(
    [...prefs]
      .filter(([, w]) => w !== 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, w]) => [k, Math.round((w / top) * 1e6) / 1e6]),
  );
}

export function valueTier(score: number): string {
  return score >= 0.66 ? "high-value" : score >= 0.33 ? "mid-value" : "entry";
}

export function buildProfiles(input: ProfilingInput, cfgIn: Partial<AgentConfig> = {}): Map<string, CustomerProfile> {
  const cfg = AgentConfig.parse(cfgIn);
  const by = <T extends { customer_id: string }>(xs: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) m.set(x.customer_id, [...(m.get(x.customer_id) ?? []), x]);
    return m;
  };
  const inq = by(input.inquiries);
  const pur = by(input.purchases);
  const fb = by(input.feedback);
  const profiles = new Map<string, CustomerProfile>();
  const spends = new Map<string, number>();

  for (const c of input.customers) {
    const vectors: Vector576[] = [];
    const weights: number[] = [];
    let last: string | null = null;
    const budgets: number[] = [];
    const makes: string[] = [];
    const bodies: string[] = [];
    const fuels: string[] = [];
    let spend = 0;
    const prefs = new Map<string, number>();
    const prefer = (keys: readonly string[], w: number) => {
      for (const k of new Set(keys)) prefs.set(k, (prefs.get(k) ?? 0) + w);
    };
    for (const q of inq.get(c.customer_id) ?? []) {
      last = later(last, q.created_at);
      const decay = recencyDecay(ageDays(input.now, q.created_at), cfg.recency_half_life_days);
      const t = input.inquiryT.get(q.inquiry_id);
      if (t) {
        vectors.push(tOnly(t));
        weights.push(cfg.inquiry_weight * decay);
      }
      // the families and generations the inquiry names
      const named = [...modelFamilies(canonicalModels(q.models).names), ...(q.generations ?? []).map((g) => g.family)];
      prefer([...named.map((f) => `FAMILY:${f}`), ...(q.generations ?? []).flatMap((g) => g.stems.map((s) => `NODE:${stemKey(s)}`))], cfg.inquiry_weight * decay);
      const mid = budgetMid(q, cfg.fx_rates);
      if (mid !== null) budgets.push(mid);
      makes.push(...q.makes);
      bodies.push(...q.body_types);
      fuels.push(...q.fuels);
    }
    for (const p of pur.get(c.customer_id) ?? []) {
      last = later(last, p.purchased_at);
      const key = lotKeyOf(p);
      const lot = key ? input.lots.get(key) : undefined;
      const decay = recencyDecay(ageDays(input.now, p.purchased_at), cfg.recency_half_life_days);
      if (lot?.vector) {
        vectors.push(lot.vector);
        weights.push(cfg.purchase_weight * decay);
      }
      prefer(groupPrefKeys(key ? input.groups?.get(key) : null, lot ? listingModel(lot.listing) : null), cfg.purchase_weight * decay);
      if (lot) {
        makes.push(listingMake(lot.listing));
        const f = listingFuel(lot.listing);
        if (f) fuels.push(f);
      }
      spend += p.price;
      budgets.push(p.price);
    }
    for (const e of fb.get(c.customer_id) ?? []) {
      last = later(last, e.created_at);
      const score = effectiveScore(e);
      const key = lotKeyOf(e);
      const lot = key ? input.lots.get(key) : undefined;
      if (score === 0) continue;
      const w = cfg.feedback_lr * score * recencyDecay(ageDays(input.now, e.created_at), cfg.recency_half_life_days);
      prefer(groupPrefKeys(key ? input.groups?.get(key) : null, lot ? listingModel(lot.listing) : null), w);
      if (!lot?.vector) continue;
      vectors.push(lot.vector);
      weights.push(w);
    }
    const preference = vectors.length ? blockwiseMean(vectors, weights) : null;
    const hasHistory = preference !== null && presentBlocks(preference).length > 0;
    const nInq = (inq.get(c.customer_id) ?? []).length;
    const nPur = (pur.get(c.customer_id) ?? []).length;
    const recency = last ? recencyDecay(ageDays(input.now, last), cfg.recency_half_life_days) : 0;
    spends.set(c.customer_id, spend);
    profiles.set(c.customer_id, {
      customer_id: c.customer_id,
      release_id: input.releaseId,
      preference: hasHistory ? preference : null,
      n_inputs: vectors.length,
      has_history: hasHistory,
      n_inquiries: nInq,
      n_purchases: nPur,
      conversion_rate: nInq ? Math.min(1, nPur / nInq) : nPur ? 1 : 0,
      avg_budget: budgets.length ? budgets.reduce((a, b) => a + b, 0) / budgets.length : null,
      total_spend: spend,
      last_active: last,
      recency_score: recency,
      frequency_score: 1 - Math.exp(-(nInq + 2 * nPur) / 5),
      monetary_score: 0,
      engagement_score: 0,
      top_makes: topValues(makes),
      top_body_types: topValues(bodies),
      top_fuels: topValues(fuels),
      country: c.country,
      block: [],
      cluster_id: null,
      segment_label: hasHistory ? null : "cold-start",
      group_prefs: normalisedPrefs(prefs),
    });
  }
  const maxSpend = Math.max(0, ...spends.values());
  const byId = new Map(input.customers.map((c) => [c.customer_id, c]));
  for (const p of profiles.values()) {
    p.monetary_score = maxSpend > 0 ? Math.log1p(spends.get(p.customer_id) ?? 0) / Math.log1p(maxSpend) : 0;
    p.engagement_score = 0.4 * p.recency_score + 0.3 * p.frequency_score + 0.3 * p.monetary_score;
    const c = byId.get(p.customer_id)!;
    p.block = customerBlock({ ...p, channel: c.channel, language: c.language, tier: c.tier });
  }
  return profiles;
}

/** Clustering row: weighted preference (unit) ⊕ unit customer block × weight. */
export function clusteringRow(p: CustomerProfile, cfgIn: Partial<AgentConfig> = {}): Row {
  const cfg = AgentConfig.parse(cfgIn);
  const pref = p.preference ? toWeightedSpace(p.preference, WEIGHT_PROFILES[cfg.weight_profile]) : new Float64Array(576);
  const block = l2(p.block).map((x) => x * cfg.customer_block_weight);
  const row = new Float64Array(pref.length + block.length);
  row.set(pref, 0);
  row.set(block, pref.length);
  return row;
}

export function makeLabel(members: readonly CustomerProfile[]): string {
  const parts: string[] = [];
  const cat = [topValues(members.flatMap((p) => p.top_body_types), 1)[0], topValues(members.flatMap((p) => p.top_fuels), 1)[0]].filter(Boolean).join(" ");
  if (cat) parts.push(cat);
  const makes = topValues(members.flatMap((p) => p.top_makes), 2);
  if (makes.length) parts.push(makes.join(","));
  const monetary = members.reduce((s, p) => s + p.monetary_score, 0) / Math.max(1, members.length);
  parts.push(valueTier(monetary));
  return parts.join(" | ");
}

export function clusterProfiles(profiles: Map<string, CustomerProfile>, cfgIn: Partial<AgentConfig> = {}): { clusters: CustomerCluster[]; silhouette: number | null; kScores: Record<number, number> } {
  const cfg = AgentConfig.parse(cfgIn);
  const ids = [...profiles.values()].filter((p) => p.has_history).map((p) => p.customer_id);
  for (const p of profiles.values()) {
    if (!p.has_history) {
      p.cluster_id = null;
      p.segment_label = "cold-start";
    }
  }
  if (!ids.length) return { clusters: [], silhouette: null, kScores: {} };
  const rows = ids.map((id) => clusteringRow(profiles.get(id)!, cfg));
  const res = fitClusters(rows, cfg.customer_k, { kMin: cfg.k_min, kMax: cfg.k_max, seed: cfg.seed });
  const releaseId = profiles.get(ids[0]!)!.release_id;
  const clusters: CustomerCluster[] = [];
  for (let j = 0; j < res.k; j++) {
    const memberIds = ids.filter((_, i) => res.labels[i] === j);
    const members = memberIds.map((id) => profiles.get(id)!);
    const rowCentroid = res.centroids[j]!;
    const label = makeLabel(members);
    const budgets = members.map((m) => m.avg_budget).filter((b): b is number => b !== null);
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    clusters.push({
      cluster_id: j,
      release_id: releaseId,
      centroid: l2(rowCentroid.subarray(0, 576)),
      row_centroid: rowCentroid,
      member_ids: memberIds,
      label,
      summary: {
        size: memberIds.length,
        avg_engagement: Number(mean(members.map((m) => m.engagement_score)).toFixed(3)),
        avg_monetary: Number(mean(members.map((m) => m.monetary_score)).toFixed(3)),
        avg_budget: budgets.length ? mean(budgets) : null,
        conversion_rate: Number(mean(members.map((m) => m.conversion_rate)).toFixed(3)),
        countries: topValues(members.map((m) => m.country)),
        top_makes: topValues(members.flatMap((m) => m.top_makes)),
        top_body_types: topValues(members.flatMap((m) => m.top_body_types)),
        top_fuels: topValues(members.flatMap((m) => m.top_fuels)),
      },
    });
    for (const m of members) {
      m.cluster_id = j;
      m.segment_label = label;
    }
  }
  return { clusters, silhouette: res.silhouette, kScores: res.kScores };
}

/** Nearest customer cluster for a (possibly new) profile; null for cold start or no clusters. */
export function assignProfile(p: CustomerProfile, clusters: readonly CustomerCluster[], cfgIn: Partial<AgentConfig> = {}): number | null {
  if (!p.has_history || !clusters.length) return null;
  const { index } = nearest(clusteringRow(p, cfgIn), clusters.map((c) => c.row_centroid));
  return clusters[index]!.cluster_id;
}
