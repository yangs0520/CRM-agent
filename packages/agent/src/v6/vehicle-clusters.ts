/**
 * Vehicle clusters = v6 graph D nodes (model / platform) - PRD §3 R6, Q18. Node ids are
 * content addresses, so a cluster keeps its id across releases and learned affinities
 * stay attached to it. The centroid is the weighted-space mean of the member lots the
 * CRM has seen. Lots without a VIN share one W/D/I chain that is not a model, so they
 * join no cluster.
 */
import { AgentConfig } from "@crm/contracts";
import { isMissingChainNode, toWeightedSpace, WEIGHT_PROFILES } from "@crm/encoding";
import { offerPriceForLot } from "../lot-price.js";
import { l2 } from "./clustering.js";
import { listingMake, listingModel } from "./lots.js";
import type { LotRecord } from "./ports.js";

export interface VehicleCluster {
  node_id: string;
  release_id: string;
  centroid: Float64Array;
  member_lot_keys: string[];
  label: string;
  summary: {
    size: number;
    with_vector: number;
    year_min: number;
    year_max: number;
    year_median: number;
    mileage_median: number | null;
    offerable: number;
    offer_price_median: number | null;
  };
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function buildVehicleClusters(lots: readonly LotRecord[], cfgIn: Partial<AgentConfig> = {}): VehicleCluster[] {
  const cfg = AgentConfig.parse(cfgIn);
  const byNode = new Map<string, LotRecord[]>();
  for (const lot of lots) {
    const d = lot.path?.d;
    if (d && !isMissingChainNode(d)) byNode.set(d, [...(byNode.get(d) ?? []), lot]);
  }
  const out: VehicleCluster[] = [];
  for (const [node, members] of byNode) {
    const withVec = members.filter((m) => m.vector);
    const centroid = new Float64Array(576);
    for (const m of withVec) {
      const w = toWeightedSpace(m.vector!, WEIGHT_PROFILES[cfg.weight_profile]);
      for (let i = 0; i < 576; i++) centroid[i] = (centroid[i] ?? 0) + (w[i] ?? 0);
    }
    const names = members.map((m) => `${listingMake(m.listing)} ${listingModel(m.listing)}`);
    const counts = new Map<string, number>();
    for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
    const label = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
    const years = members.map((m) => m.listing.year);
    const offers = members.map((m) => (m.price ? offerPriceForLot(m.price, cfg).offer_price : null)).filter((x): x is number => x !== null);
    out.push({
      node_id: node,
      release_id: members[0]!.release_id,
      centroid: l2(centroid),
      member_lot_keys: members.map((m) => m.lot_key),
      label,
      summary: {
        size: members.length,
        with_vector: withVec.length,
        year_min: Math.min(...years),
        year_max: Math.max(...years),
        year_median: median(years)!,
        mileage_median: median(members.map((m) => m.listing.mileage_km).filter((x): x is number => x !== null)),
        offerable: offers.length,
        offer_price_median: median(offers),
      },
    });
  }
  return out.sort((a, b) => b.summary.size - a.summary.size || a.node_id.localeCompare(b.node_id));
}
