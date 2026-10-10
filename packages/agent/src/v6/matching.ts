/**
 * METHOD 2 - MATCHING: customer clusters × vehicle clusters (v6 D nodes). Affinity is
 * the cosine of the two centroids in the weighted space plus λ × the adjustment the
 * feedback loop has learned for that pair (PRD §3 R6).
 */
import { AgentConfig } from "@crm/contracts";
import { dot, l2 } from "./clustering.js";
import type { CustomerCluster } from "./profiling.js";
import type { VehicleCluster } from "./vehicle-clusters.js";

export const affinityKey = (customerClusterId: number, nodeId: string): string => `${customerClusterId}:${nodeId}`;

export interface ClusterMatch {
  customer_cluster_id: number;
  node_id: string;
  base_similarity: number;
  learned_adjustment: number;
  score: number;
}

export interface MatchReport {
  created_at: string;
  matches: ClusterMatch[];
  /** customer cluster -> D nodes, best first */
  top_nodes: Record<number, string[]>;
  /** D node -> customer clusters, best first */
  top_customer_clusters: Record<string, number[]>;
}

export function matchClusters(
  customerClusters: readonly CustomerCluster[],
  vehicleClusters: readonly VehicleCluster[],
  adjust: Readonly<Record<string, number>>,
  now: string,
  cfgIn: Partial<AgentConfig> = {},
): MatchReport {
  const cfg = AgentConfig.parse(cfgIn);
  const matches: ClusterMatch[] = [];
  for (const c of customerClusters) {
    const cc = l2(c.centroid);
    for (const v of vehicleClusters) {
      const base = dot(cc, l2(v.centroid));
      const adj = adjust[affinityKey(c.cluster_id, v.node_id)] ?? 0;
      matches.push({ customer_cluster_id: c.cluster_id, node_id: v.node_id, base_similarity: base, learned_adjustment: adj, score: base + cfg.affinity_lambda * adj });
    }
  }
  const top_nodes: Record<number, string[]> = {};
  for (const c of customerClusters) {
    top_nodes[c.cluster_id] = matches.filter((m) => m.customer_cluster_id === c.cluster_id).sort((a, b) => b.score - a.score).map((m) => m.node_id);
  }
  const top_customer_clusters: Record<string, number[]> = {};
  for (const v of vehicleClusters) {
    top_customer_clusters[v.node_id] = matches.filter((m) => m.node_id === v.node_id).sort((a, b) => b.score - a.score).map((m) => m.customer_cluster_id);
  }
  return { created_at: now, matches, top_nodes, top_customer_clusters };
}
