/** Agent state between runs (clusters, match report, learned affinity, boosts, counters) as JSON. */
import type { MatchReport } from "./matching.js";
import type { CustomerCluster, CustomerProfile } from "./profiling.js";
import type { VehicleCluster } from "./vehicle-clusters.js";

/** A profile without its preference vector (that one lives in crm_customer_vectors, per release). */
export type ProfileMeta = Omit<CustomerProfile, "preference">;

export interface AgentState {
  release_id: string | null;
  profiles: Record<string, ProfileMeta>;
  customer_clusters: CustomerCluster[];
  vehicle_clusters: VehicleCluster[];
  match: MatchReport | null;
  affinity: Record<string, number>;
  lot_boost: Record<string, number>;
  counters: Record<string, number>;
  profiled_at: string | null;
  analyzed_at: string | null;
  silhouette: number | null;
}

export function emptyState(): AgentState {
  return { release_id: null, profiles: {}, customer_clusters: [], vehicle_clusters: [], match: null, affinity: {}, lot_boost: {}, counters: {}, profiled_at: null, analyzed_at: null, silhouette: null };
}

const arr = (v: Float64Array) => Array.from(v);
const f64 = (v: unknown) => Float64Array.from(v as number[]);

export function stateToJson(s: AgentState): unknown {
  return {
    ...s,
    customer_clusters: s.customer_clusters.map((c) => ({ ...c, centroid: arr(c.centroid), row_centroid: arr(c.row_centroid) })),
    vehicle_clusters: s.vehicle_clusters.map((v) => ({ ...v, centroid: arr(v.centroid) })),
  };
}

export function stateFromJson(j: unknown): AgentState {
  if (!j || typeof j !== "object") return emptyState();
  const s = { ...emptyState(), ...(j as Partial<AgentState>) };
  return {
    ...s,
    customer_clusters: (s.customer_clusters ?? []).map((c) => ({ ...c, centroid: f64(c.centroid), row_centroid: f64(c.row_centroid) })),
    vehicle_clusters: (s.vehicle_clusters ?? []).map((v) => ({ ...v, centroid: f64(v.centroid) })),
  };
}

export const bump = (s: AgentState, key: string, by = 1): void => {
  s.counters[key] = (s.counters[key] ?? 0) + by;
};
