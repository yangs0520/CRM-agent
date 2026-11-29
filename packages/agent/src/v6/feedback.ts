/**
 * METHOD 4 - FEEDBACK LOOP on v6 inputs. Each outcome becomes a score in [-1, 1] and is
 * applied to: (1) the customer's preference (moves toward / away from the lot vector,
 * block-wise), (2) the customer-cluster × D-node affinity (EMA), (3) a per-lot boost.
 * The v6 block weights belong to AUTO AUCTION ANALYSIS and are not learned here
 * (PRD §10 METHOD 4). Also decides when re-profiling is due and builds the report.
 */
import { AgentConfig, effectiveScore, type FeedbackEvent } from "@crm/contracts";
import { blockwiseMean, isMissingChainNode, toWeightedSpace, WEIGHT_PROFILES } from "@crm/encoding";
import { dot } from "./clustering.js";
import { affinityKey } from "./matching.js";
import type { LotRecord } from "./ports.js";
import { assignProfile, lotKeyOf } from "./profiling.js";
import { bump, type AgentState } from "./state.js";

export const POSITIVE_OUTCOMES: ReadonlySet<string> = new Set(["replied", "quoted", "purchased"]);
const clip = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export interface FeedbackChanges {
  event_id: string;
  outcome: string;
  profile_shift?: number;
  cluster_move?: { from: number | null; to: number };
  affinity?: { key: string; from: number; to: number };
  lot_boost?: { lot_key: string; from: number; to: number };
}

/** Apply one event to the state; returns the changes and the customer's new preference (null = unchanged). */
export function applyFeedback(
  event: FeedbackEvent,
  state: AgentState,
  preference: Float64Array | null,
  lot: LotRecord | null,
  cfgIn: Partial<AgentConfig> = {},
): { changes: FeedbackChanges; preference: Float64Array | null } {
  const cfg = AgentConfig.parse(cfgIn);
  const score = effectiveScore(event);
  const changes: FeedbackChanges = { event_id: event.event_id, outcome: event.outcome };
  const meta = state.profiles[event.customer_id];
  let next: Float64Array | null = null;

  // 1. preference
  if (meta && lot?.vector && score !== 0) {
    next = preference ? blockwiseMean([preference, lot.vector], [1, cfg.feedback_lr * score]) : score > 0 ? blockwiseMean([lot.vector], [1]) : null;
    if (next) {
      const w = WEIGHT_PROFILES[cfg.weight_profile];
      changes.profile_shift = preference ? Number((1 - dot(toWeightedSpace(preference, w), toWeightedSpace(next, w))).toFixed(4)) : 1;
      meta.has_history = true;
      if (meta.segment_label === "cold-start") meta.segment_label = null;
      const to = assignProfile({ ...meta, preference: next }, state.customer_clusters, cfg);
      if (to !== null && to !== meta.cluster_id) {
        changes.cluster_move = { from: meta.cluster_id, to };
        for (const c of state.customer_clusters) {
          c.member_ids = c.member_ids.filter((id) => id !== event.customer_id);
          if (c.cluster_id === to) c.member_ids.push(event.customer_id);
          c.summary.size = c.member_ids.length;
        }
        meta.cluster_id = to;
        meta.segment_label = state.customer_clusters.find((c) => c.cluster_id === to)?.label ?? null;
      }
    }
  }
  if (meta) {
    if (!meta.last_active || Date.parse(event.created_at) > Date.parse(meta.last_active)) meta.last_active = event.created_at;
    if (event.outcome === "purchased") {
      meta.n_purchases += 1;
      if (meta.n_inquiries) meta.conversion_rate = Math.min(1, meta.n_purchases / meta.n_inquiries);
    }
  }

  // 2. customer cluster × D node affinity (VIN-less lots share one chain that is not a model: no affinity)
  const d = lot?.path?.d;
  const node = d && !isMissingChainNode(d) ? d : null;
  if (meta?.cluster_id !== null && meta?.cluster_id !== undefined && node) {
    const key = affinityKey(meta.cluster_id, node);
    const old = state.affinity[key] ?? 0;
    state.affinity[key] = clip((1 - cfg.affinity_beta) * old + cfg.affinity_beta * score, -1, 1);
    changes.affinity = { key, from: Number(old.toFixed(4)), to: Number(state.affinity[key]!.toFixed(4)) };
  }

  // 3. lot boost
  const key = lotKeyOf(event);
  if (key) {
    const old = state.lot_boost[key] ?? 0;
    state.lot_boost[key] = clip((1 - cfg.affinity_beta) * old + cfg.affinity_beta * score * 0.5, -0.5, 0.5);
    changes.lot_boost = { lot_key: key, from: Number(old.toFixed(4)), to: Number(state.lot_boost[key]!.toFixed(4)) };
  }

  bump(state, "feedback_total");
  bump(state, "feedback_since_profiling");
  return { changes, preference: next };
}

export function needsRecluster(state: AgentState, activeRelease: string, cfgIn: Partial<AgentConfig> = {}): { needed: boolean; reasons: string[] } {
  const cfg = AgentConfig.parse(cfgIn);
  const reasons: string[] = [];
  if (!state.customer_clusters.length || !state.vehicle_clusters.length) reasons.push("no clusters yet");
  if (state.release_id && state.release_id !== activeRelease) reasons.push(`encoder release changed (${state.release_id} -> ${activeRelease}): customer vectors are rebuilt in the new space`);
  const nl = state.counters.new_lots_since_analysis ?? 0;
  if (nl >= cfg.recluster_new_lot_threshold) reasons.push(`${nl} new lots since the last analysis (threshold ${cfg.recluster_new_lot_threshold})`);
  const nf = state.counters.feedback_since_profiling ?? 0;
  if (nf >= cfg.recluster_feedback_threshold) reasons.push(`${nf} feedback events since the last profiling (threshold ${cfg.recluster_feedback_threshold})`);
  return { needed: reasons.length > 0, reasons };
}

export interface FeedbackReport {
  created_at: string;
  n_events: number;
  outcome_counts: Record<string, number>;
  positive_rate: number;
  reply_rate: number;
  conversion_rate: number;
  precision_at_k: number | null;
  by_customer_cluster: Record<string, { events: number; positive_rate: number; mean_score: number }>;
  by_vehicle_cluster: Record<string, { events: number; positive_rate: number; mean_score: number }>;
  needs_recluster: boolean;
  recluster_reasons: string[];
  recommendations: string[];
}

export function feedbackReport(
  events: readonly FeedbackEvent[],
  state: AgentState,
  dispatches: ReadonlyArray<{ recipient_ids: string[]; lot_keys: string[] }>,
  lotNode: ReadonlyMap<string, string>,
  activeRelease: string,
  now: string,
  cfgIn: Partial<AgentConfig> = {},
): FeedbackReport {
  const n = events.length;
  const counts: Record<string, number> = {};
  for (const e of events) counts[e.outcome] = (counts[e.outcome] ?? 0) + 1;
  const byCc = new Map<string, number[]>();
  const byNode = new Map<string, number[]>();
  for (const e of events) {
    const s = effectiveScore(e);
    const cc = state.profiles[e.customer_id]?.cluster_id;
    if (cc !== null && cc !== undefined) byCc.set(String(cc), [...(byCc.get(String(cc)) ?? []), s]);
    const key = lotKeyOf(e);
    const node = key ? lotNode.get(key) : undefined;
    if (node) byNode.set(node, [...(byNode.get(node) ?? []), s]);
  }
  const agg = (xs: number[]) => ({ events: xs.length, positive_rate: xs.length ? xs.filter((x) => x > 0).length / xs.length : 0, mean_score: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0 });
  const positivePairs = new Set(events.filter((e) => effectiveScore(e) > 0 && lotKeyOf(e)).map((e) => `${e.customer_id}|${lotKeyOf(e)}`));
  let total = 0;
  let hits = 0;
  for (const d of dispatches) for (const r of d.recipient_ids) for (const l of d.lot_keys) {
    total += 1;
    if (positivePairs.has(`${r}|${l}`)) hits += 1;
  }
  const recs: string[] = [];
  for (const [key, adj] of Object.entries(state.affinity).sort((a, b) => a[1] - b[1])) {
    const [cc, node] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    if (adj <= -0.3) recs.push(`suppress vehicle cluster ${node} for customer cluster ${cc} (learned affinity ${adj.toFixed(2)})`);
    else if (adj >= 0.3) recs.push(`promote vehicle cluster ${node} to customer cluster ${cc} (learned affinity +${adj.toFixed(2)})`);
  }
  for (const [cc, xs] of byCc) if (xs.length >= 5 && agg(xs).positive_rate < 0.2) recs.push(`customer cluster ${cc}: low positive rate (${Math.round(agg(xs).positive_rate * 100)}%) - revisit profile or messaging`);
  for (const [lot, b] of Object.entries(state.lot_boost)) if (b <= -0.3) recs.push(`lot ${lot} repeatedly rejected (boost ${b.toFixed(2)}) - deprioritise or re-price`);
  const { needed, reasons } = needsRecluster(state, activeRelease, cfgIn);
  return {
    created_at: now,
    n_events: n,
    outcome_counts: counts,
    positive_rate: n ? events.filter((e) => effectiveScore(e) > 0).length / n : 0,
    reply_rate: n ? events.filter((e) => POSITIVE_OUTCOMES.has(e.outcome)).length / n : 0,
    conversion_rate: n ? (counts.purchased ?? 0) / n : 0,
    precision_at_k: total ? hits / total : null,
    by_customer_cluster: Object.fromEntries([...byCc].sort().map(([k, v]) => [k, agg(v)])),
    by_vehicle_cluster: Object.fromEntries([...byNode].sort().map(([k, v]) => [k, agg(v)])),
    needs_recluster: needed,
    recluster_reasons: reasons,
    recommendations: recs,
  };
}
