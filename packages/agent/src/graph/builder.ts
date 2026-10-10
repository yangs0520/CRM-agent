/**
 * Build the VECTOR GRAPH from the CRM records, the agent state and the v6 lots (X5).
 * Everything is one release: lots, preferences and centroids of other releases are
 * left out (and noted), so the graph never mixes spaces.
 */
import { AAA_BASELINE, AgentConfig, effectiveScore, type Customer, type FeedbackEvent, type Inquiry, type Purchase, type SidecarRelease, type Vehicle } from "@crm/contracts";
import { BLOCKS, referenceScore, toWeightedSpace, WEIGHT_PROFILES } from "@crm/encoding";
import { offerPriceForLot } from "../lot-price.js";
import { dot, l2 } from "../v6/clustering.js";
import { listingFuel, listingMake, listingModel } from "../v6/lots.js";
import type { LotRecord } from "../v6/ports.js";
import type { CustomerProfile } from "../v6/profiling.js";
import type { AgentState } from "../v6/state.js";
import type { DispatchPlan, TargetingResult } from "../v6/targeting.js";
import { CUSTOMER_BLOCK_VERSION } from "../v6/customer-block.js";
import { SCHEMA } from "./schema.js";
import { VectorGraph } from "./store.js";

export interface GraphInput {
  release: SidecarRelease;
  state: AgentState;
  customers: readonly Customer[];
  profiles: ReadonlyMap<string, CustomerProfile>;
  lots: readonly LotRecord[];
  /** crm_lots - current status per lot. */
  vehicles: readonly Vehicle[];
  inquiries: readonly Inquiry[];
  purchases: readonly Purchase[];
  feedback: readonly FeedbackEvent[];
  searches: readonly TargetingResult[];
  /** Stored plans with their approval state (pending_approval | approved | rejected). */
  dispatches: ReadonlyArray<Partial<Omit<DispatchPlan, "status">> & { dispatch_id: string; channel: string; created_at: string; status?: string }>;
  knn?: number;
  now: string;
}

const T = BLOCKS.find((b) => b.id === "T")!;

export function buildVectorGraph(input: GraphInput, cfgIn: Partial<AgentConfig> = {}): VectorGraph {
  const cfg = AgentConfig.parse(cfgIn);
  const g = new VectorGraph(SCHEMA);
  const rid = input.release.release_id;
  const weights = WEIGHT_PROFILES[cfg.weight_profile];
  const k = input.knn ?? 5;
  const note = (s: string) => g.notes.push(s);
  const edge = (type: string, s: [string, string], t: [string, string], props: Record<string, unknown> = {}) => {
    if (!g.hasNode(...s) || !g.hasNode(...t)) return note(`${type} ${s.join(":")} -> ${t.join(":")} skipped: endpoint missing`);
    g.addEdge(type, s, t, props);
  };

  g.addNode("VectorRelease", rid, {
    release_id: rid,
    codebook_version: input.release.codebook_version,
    layout_sha256: AAA_BASELINE.codebook.layout_sha256,
    space_id: input.release.space_id,
    encoder_version: input.release.encoder_version,
    embedder_fingerprint: input.release.embedder_fingerprint,
    dim: 576,
    blocks: BLOCKS.map((b) => b.id),
    block_offsets: BLOCKS.map((b) => b.offset),
    block_dims: BLOCKS.map((b) => b.dim),
    weight_profile: cfg.weight_profile,
    weights: BLOCKS.map((b) => weights[b.id]),
    updated_at: input.now,
  });

  // METHOD 1
  for (const c of input.customers) {
    g.addNode("Customer", c.customer_id, { customer_id: c.customer_id, name: c.name, company: c.company, country: c.country, channel: c.channel, language: c.language, tier: c.tier, created_at: c.created_at });
  }
  const profileRelease = input.state.release_id === rid;
  if (!profileRelease && input.profiles.size) note(`customer profiles are from ${input.state.release_id}, not ${rid}: left out`);
  if (profileRelease) {
    for (const p of input.profiles.values()) {
      g.addNode(
        "CustomerProfile",
        p.customer_id,
        {
          customer_id: p.customer_id,
          release_id: rid,
          has_history: p.has_history,
          n_inputs: p.n_inputs,
          n_inquiries: p.n_inquiries,
          n_purchases: p.n_purchases,
          conversion_rate: p.conversion_rate,
          avg_budget: p.avg_budget,
          total_spend: p.total_spend,
          last_active: p.last_active,
          recency_score: p.recency_score,
          frequency_score: p.frequency_score,
          monetary_score: p.monetary_score,
          engagement_score: p.engagement_score,
          top_makes: p.top_makes,
          top_body_types: p.top_body_types,
          top_fuels: p.top_fuels,
          customer_block: p.block,
          customer_block_version: CUSTOMER_BLOCK_VERSION,
          segment_label: p.segment_label,
        },
        { embedding: p.preference },
      );
      edge("HAS_PROFILE", ["Customer", p.customer_id], ["CustomerProfile", p.customer_id]);
    }
    for (const c of input.state.customer_clusters) {
      const s = c.summary as Record<string, unknown>;
      g.addNode(
        "CustomerCluster",
        `CC${c.cluster_id}`,
        {
          cluster_key: `CC${c.cluster_id}`,
          cluster_id: c.cluster_id,
          release_id: rid,
          name: c.label,
          size: c.member_ids.length,
          quality: input.state.silhouette,
          avg_engagement: s.avg_engagement as number | undefined,
          avg_budget: (s.avg_budget as number | null) ?? undefined,
          countries: s.countries as string[] | undefined,
          top_makes: s.top_makes as string[] | undefined,
          summary_json: JSON.stringify(s),
        },
        { embedding: c.centroid },
      );
    }
    for (const p of input.profiles.values()) if (p.cluster_id !== null) edge("IN_CLUSTER", ["CustomerProfile", p.customer_id], ["CustomerCluster", `CC${p.cluster_id}`]);
    const withVec = [...input.profiles.values()].filter((p) => p.preference);
    for (const a of withVec) {
      withVec
        .filter((b) => b.customer_id !== a.customer_id)
        .map((b) => ({ b, s: referenceScore(a.preference!, b.preference!, weights) }))
        .sort((x, y) => y.s - x.s)
        .slice(0, k)
        .forEach(({ b, s }, i) => edge("SIMILAR_TO", ["CustomerProfile", a.customer_id], ["CustomerProfile", b.customer_id], { similarity: s, rank: i + 1 }));
    }
  }

  // AUTO AUCTION ANALYSIS: lots and D-node clusters
  const status = new Map(input.vehicles.map((v) => [v.vehicle_id, v.status]));
  const lots = input.lots.filter((l) => {
    if (l.release_id !== rid) note(`lot ${l.lot_key} is from ${l.release_id}: left out`);
    return l.release_id === rid;
  });
  for (const l of lots) {
    const offer = l.price ? offerPriceForLot(l.price, cfg) : null;
    g.addNode(
      "Lot",
      l.lot_key,
      {
        lot_key: l.lot_key,
        release_id: rid,
        maker: listingMake(l.listing),
        model: listingModel(l.listing),
        year: l.listing.year,
        mileage_km: l.listing.mileage_km,
        fuel: listingFuel(l.listing),
        auction_house: l.listing.auction_house,
        lot_no: l.listing.lot_no,
        auction_date: l.listing.auction_date,
        node_w: l.path?.w,
        node_d: l.path?.d,
        node_i: l.path?.i,
        node_c: l.path?.c,
        price_status: l.price?.status,
        auction_result: offer?.auction_result ?? undefined,
        offer_price: offer?.offer_price ?? undefined,
        status: status.get(l.lot_key) ?? "available",
        feedback_boost: input.state.lot_boost[l.lot_key] ?? 0,
      },
      { embedding: l.vector, t_embedding: l.vector ? l.vector.subarray(T.offset, T.offset + T.dim) : null },
    );
  }
  const vcs = input.state.vehicle_clusters.filter((c) => c.release_id === rid);
  for (const c of vcs) {
    g.addNode(
      "VehicleCluster",
      c.node_id,
      {
        node_id: c.node_id,
        release_id: rid,
        name: c.label,
        size: c.summary.size,
        year_min: c.summary.year_min,
        year_max: c.summary.year_max,
        year_median: c.summary.year_median,
        mileage_median: c.summary.mileage_median,
        offerable: c.summary.offerable,
        offer_price_median: c.summary.offer_price_median,
        analyzed_at: input.state.analyzed_at,
      },
      { embedding: c.centroid },
    );
  }
  const centroid = new Map(vcs.map((c) => [c.node_id, l2(c.centroid)]));
  for (const l of lots) {
    const d = l.path?.d;
    if (!d || !centroid.has(d)) continue;
    const sim = l.vector ? dot(toWeightedSpace(l.vector, weights), centroid.get(d)!) : 0;
    edge("IN_CLUSTER", ["Lot", l.lot_key], ["VehicleCluster", d], { similarity: sim });
  }
  const lotVec = lots.filter((l) => l.vector);
  for (const a of lotVec) {
    lotVec
      .filter((b) => b.lot_key !== a.lot_key)
      .map((b) => ({ b, s: referenceScore(a.vector!, b.vector!, weights) }))
      .sort((x, y) => y.s - x.s)
      .slice(0, k)
      .forEach(({ b, s }, i) => edge("SIMILAR_TO", ["Lot", a.lot_key], ["Lot", b.lot_key], { similarity: s, rank: i + 1 }));
  }
  for (const p of input.purchases) {
    const key = p.lot_key ?? p.vehicle_id;
    if (g.hasNode("Lot", key)) edge("PURCHASED", ["Customer", p.customer_id], ["Lot", key], { purchase_id: p.purchase_id, price: p.price, purchased_at: p.purchased_at });
  }

  // METHOD 2
  if (profileRelease && input.state.match) {
    const byCc = new Map<number, typeof input.state.match.matches>();
    for (const m of input.state.match.matches) byCc.set(m.customer_cluster_id, [...(byCc.get(m.customer_cluster_id) ?? []), m]);
    for (const [cc, ms] of byCc) {
      ms.sort((a, b) => b.score - a.score).forEach((m, i) => edge("MATCHES", ["CustomerCluster", `CC${cc}`], ["VehicleCluster", m.node_id], { base_similarity: m.base_similarity, learned_adjustment: m.learned_adjustment, score: m.score, rank: i + 1 }));
    }
  }

  // METHOD 3
  for (const q of input.inquiries) {
    g.addNode("Inquiry", q.inquiry_id, {
      inquiry_id: q.inquiry_id,
      customer_id: q.customer_id,
      created_at: q.created_at,
      makes: q.makes,
      models: q.models,
      year_min: q.year_min,
      year_max: q.year_max,
      budget_min: q.budget_min,
      budget_max: q.budget_max,
      currency: q.currency,
      mileage_max: q.mileage_max,
      fuels: q.fuels,
      body_types: q.body_types,
      quantity: q.quantity,
      destination_country: q.destination_country,
      source: q.source,
      status: q.status,
    });
    edge("MADE", ["Customer", q.customer_id], ["Inquiry", q.inquiry_id]);
  }
  for (const d of input.dispatches) {
    g.addNode("Dispatch", d.dispatch_id, {
      dispatch_id: d.dispatch_id,
      inquiry_id: d.inquiry_id ?? undefined,
      status: d.status ?? "pending_approval",
      channel: d.channel,
      currency: d.currency ?? undefined,
      subject: d.subject ?? "",
      created_at: d.created_at,
      n_recipients: (d.recipient_ids ?? []).length,
      n_lots: (d.lot_keys ?? []).length,
    });
    (d.recipient_ids ?? []).forEach((r, i) => edge("SENT_TO", ["Dispatch", d.dispatch_id], ["Customer", r], { position: i + 1, is_originator: i === 0 }));
    (d.lot_keys ?? []).forEach((l, i) => edge("OFFERS", ["Dispatch", d.dispatch_id], ["Lot", l], { rank: i + 1 }));
    if (profileRelease && d.customer_cluster_id !== null && d.customer_cluster_id !== undefined) edge("TO_SEGMENT", ["Dispatch", d.dispatch_id], ["CustomerCluster", `CC${d.customer_cluster_id}`]);
  }
  for (const s of input.searches) {
    if (s.release_id !== rid) {
      note(`search ${s.search_id} is from ${s.release_id}: left out`);
      continue;
    }
    g.addNode(
      "Search",
      s.search_id,
      {
        search_id: s.search_id,
        request_id: s.request_id,
        inquiry_id: s.inquiry_id,
        customer_id: s.customer_id,
        release_id: rid,
        created_at: s.created_at,
        language: s.language,
        handoff: s.handoff,
        relaxed: s.relaxed,
        n_results: s.lots.length,
        n_excluded: s.excluded.length,
        warnings: s.warnings.map((w) => w.code),
      },
      { t_embedding: s.query_t?.length === 256 ? s.query_t : null },
    );
    edge("HAS_SEARCH", ["Inquiry", s.inquiry_id], ["Search", s.search_id]);
    if (profileRelease && s.customer_cluster_id !== null && input.state.profiled_at && s.created_at >= input.state.profiled_at) edge("FOR_SEGMENT", ["Search", s.search_id], ["CustomerCluster", `CC${s.customer_cluster_id}`]);
    s.node_hits.forEach((h, i) => {
      if (g.hasNode("VehicleCluster", h.node_id)) edge("HIT", ["Search", s.search_id], ["VehicleCluster", h.node_id], { rank: i + 1, count: h.count, best_score: h.best_score });
    });
    s.lots.forEach((l, i) =>
      edge("RANKED", ["Search", s.search_id], ["Lot", l.lot_key], { rank: i + 1, score: l.score, search_score: l.search_score, profile_similarity: l.profile_similarity, affinity_bonus: l.affinity_bonus, boost: l.boost, offer_price: l.offer_price, reasons: l.reasons, relaxed: s.relaxed }),
    );
    for (const d of s.dispatches) edge("PRODUCED", ["Search", s.search_id], ["Dispatch", d.dispatch_id]);
  }

  // METHOD 4
  for (const f of input.feedback) {
    const key = f.lot_key ?? f.vehicle_id;
    g.addNode("Feedback", f.event_id, { event_id: f.event_id, customer_id: f.customer_id, outcome: f.outcome, score: effectiveScore(f), lot_key: key, dispatch_id: f.dispatch_id, inquiry_id: f.inquiry_id, created_at: f.created_at });
    edge("GAVE", ["Customer", f.customer_id], ["Feedback", f.event_id]);
    if (key && g.hasNode("Lot", key)) edge("ABOUT", ["Feedback", f.event_id], ["Lot", key]);
    if (f.dispatch_id && g.hasNode("Dispatch", f.dispatch_id)) edge("RESPONDS_TO", ["Feedback", f.event_id], ["Dispatch", f.dispatch_id]);
    if (f.inquiry_id && g.hasNode("Inquiry", f.inquiry_id)) edge("FOR_INQUIRY", ["Feedback", f.event_id], ["Inquiry", f.inquiry_id]);
  }
  return g;
}
