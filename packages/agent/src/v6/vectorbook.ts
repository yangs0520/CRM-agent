/**
 * Vector Book (벡터북) on v6 inputs - the block store behind the two main methods
 * (주요 메서드). Block names follow PRD §10 so they never collide with v6 block names:
 *
 *   K block  one per vehicle cluster = v6 D node   vector = block-wise mean of its lots
 *   L block  one per lot                           vector = the v6 576 lot vector
 *   Q block  one per converted CRM input           vector = query T (+ customer preference)
 *
 * 주요 메서드 1 · CLUSTER VECTORIZATION > AUTO AUCTION ANALYSIS > 근거 데이터 호출
 *   buildBook() registers D nodes and lots with their evidence; evidence() returns it.
 * 주요 메서드 2 · CRM 입력 > Q 블록 변환 > 유사도 블록 그룹 또는 CLUSTER 호출
 *   toQBlock() converts CRM input with the embedder sidecar; callBook() answers with a
 *   similarity block group (offerable lots meeting the inquiry, grouped by D node) or a
 *   cluster call (D nodes ranked by similarity + learned affinity). Similarity is the
 *   576 weighted score over the blocks both vectors have (§3 R6).
 */
import { AgentConfig, type Inquiry, type Vehicle } from "@crm/contracts";
import { blockwiseMean, referenceScore, tOnly, WEIGHT_PROFILES, type EmbedderClient } from "@crm/encoding";
import { checkConstraints } from "../constraints.js";
import { offerPriceForLot } from "../lot-price.js";
import { fmtMoney } from "../money.js";
import { newId } from "../parser/rules.js";
import { redactPii } from "../privacy.js";
import { lotToVehicle } from "./lots.js";
import { affinityKey } from "./matching.js";
import type { LotRecord } from "./ports.js";
import type { CustomerProfile } from "./profiling.js";
import { queryText } from "./targeting.js";
import type { VehicleCluster } from "./vehicle-clusters.js";

export type BlockKind = "K" | "L" | "Q";
export type CallMode = "auto" | "group" | "cluster";
export type QSource = "inquiry" | "text" | "profile";

export interface Block {
  block_id: string;
  kind: BlockKind;
  label: string;
  vector: Float64Array;
  /** L block: its K block. */
  cluster_block_id?: string;
  /** K block: member L blocks, closest to the centroid first. */
  member_ids?: string[];
  /** 근거 데이터. */
  evidence: Record<string, unknown>;
  created_at: string;
}

export interface VectorBook {
  book_id: string;
  created_at: string;
  release_id: string;
  encoder_version: string;
  codebook_version: string;
  analysis: { analyzed_at: string | null; clusters: number; lots: number };
  blocks: Record<string, Block>;
  q_blocks: Block[];
}

export interface Evidence {
  block_id: string;
  kind: BlockKind;
  label: string;
  book_id: string;
  provenance: Record<string, unknown>;
  summary: Record<string, unknown>;
  records: Array<Record<string, unknown>>;
  related: Array<Record<string, unknown>>;
  live: Record<string, unknown> | null;
}

export interface BlockHit {
  block_id: string;
  lot_key: string;
  label: string;
  offer_price: number;
  currency: string;
  similarity: number;
  reasons: string[];
}

export interface BlockGroup {
  cluster_block_id: string;
  label: string;
  centroid_similarity: number;
  best_similarity: number;
  mean_similarity: number;
  size: number;
  hits: BlockHit[];
}

export interface ClusterCall {
  block_id: string;
  node_id: string;
  label: string;
  similarity: number;
  affinity_bonus: number;
  score: number;
  size: number;
  eligible: number;
  offer_price_median: number | null;
  year_min: number | null;
  year_max: number | null;
}

export interface BookCallResult {
  book_id: string;
  q_block_id: string;
  mode_requested: CallMode;
  mode_used: "group" | "cluster";
  reason: string;
  groups: BlockGroup[];
  clusters: ClusterCall[];
  created_at: string;
}

/** The CRM input has no text, no inquiry fields and no customer preference to turn into a Q block. */
export class NothingToVectorizeError extends Error {
  override name = "NothingToVectorizeError";
}

const kId = (node: string) => `K-${node}`;
const lId = (lot: string) => `L-${lot}`;

// ============================================================ 주요 메서드 1
export function buildBook(
  clusters: readonly VehicleCluster[],
  lots: readonly LotRecord[],
  release: { release_id: string; encoder_version: string; codebook_version: string },
  analyzedAt: string | null,
  now: string,
  cfgIn: Partial<AgentConfig> = {},
): VectorBook {
  const cfg = AgentConfig.parse(cfgIn);
  const w = WEIGHT_PROFILES[cfg.weight_profile];
  const book: VectorBook = {
    book_id: newId("VB"),
    created_at: now,
    release_id: release.release_id,
    encoder_version: release.encoder_version,
    codebook_version: release.codebook_version,
    analysis: { analyzed_at: analyzedAt, clusters: 0, lots: 0 },
    blocks: {},
    q_blocks: [],
  };
  const provenance = { source: "AUTO AUCTION ANALYSIS", book_id: book.book_id, release_id: release.release_id, encoder_version: release.encoder_version, codebook_version: release.codebook_version, analyzed_at: analyzedAt };
  const byKey = new Map(lots.filter((l) => l.vector && l.release_id === release.release_id).map((l) => [l.lot_key, l]));
  for (const c of clusters) {
    const members = c.member_lot_keys.map((k) => byKey.get(k)).filter((l): l is LotRecord => l !== undefined);
    if (!members.length) continue;
    const centroid = blockwiseMean(members.map((m) => m.vector!), members.map(() => 1));
    const ranked = members.map((m) => ({ m, s: referenceScore(m.vector!, centroid, w) })).sort((a, b) => b.s - a.s);
    for (const { m, s } of ranked) {
      const vehicle = lotToVehicle(m);
      const offer = m.price ? offerPriceForLot(m.price, cfg) : null;
      book.blocks[lId(m.lot_key)] = {
        block_id: lId(m.lot_key),
        kind: "L",
        label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
        vector: Float64Array.from(m.vector!),
        cluster_block_id: kId(c.node_id),
        evidence: { type: "lot", lot_key: m.lot_key, path: m.path, listing: m.listing, price: m.price, offer, vehicle, centroid_similarity: s, provenance },
        created_at: now,
      };
    }
    book.blocks[kId(c.node_id)] = {
      block_id: kId(c.node_id),
      kind: "K",
      label: c.label,
      vector: centroid,
      member_ids: ranked.map((r) => lId(r.m.lot_key)),
      evidence: {
        type: "cluster",
        node_id: c.node_id,
        summary: c.summary,
        representatives: ranked.slice(0, cfg.book_representatives).map((r) => ({ block_id: lId(r.m.lot_key), lot_key: r.m.lot_key, similarity: r.s })),
        provenance,
      },
      created_at: now,
    };
    book.analysis.clusters += 1;
    book.analysis.lots += ranked.length;
  }
  return book;
}

export function findBlock(book: VectorBook, id: string): Block {
  const b = book.blocks[id] ?? [...book.q_blocks].reverse().find((q) => q.block_id === id);
  if (!b) throw new Error(`block ${id} is not in vector book ${book.book_id}`);
  return b;
}

/** 근거 데이터 호출. With `live` (current lots by key) lots also report their status now. */
export function evidence(book: VectorBook, id: string, live?: ReadonlyMap<string, Vehicle>): Evidence {
  const b = findBlock(book, id);
  const ev = b.evidence;
  const base = { block_id: b.block_id, kind: b.kind, label: b.label, book_id: book.book_id, provenance: ev.provenance as Record<string, unknown> };
  const liveStatus = (key: string) => live?.get(key)?.status ?? "missing";
  if (b.kind === "K") {
    const records = (b.member_ids ?? []).map((m) => book.blocks[m]).filter(Boolean).map((l) => ({ lot_key: l!.evidence.lot_key, listing: l!.evidence.listing, offer: l!.evidence.offer, ...(live ? { live_status: liveStatus(String(l!.evidence.lot_key)) } : {}) }));
    const counts: Record<string, number> = {};
    for (const r of records) if (live) counts[String(r.live_status)] = (counts[String(r.live_status)] ?? 0) + 1;
    return { ...base, summary: { node_id: ev.node_id, ...(ev.summary as object) }, records, related: ev.representatives as Array<Record<string, unknown>>, live: live ? { status_counts: counts, available: counts.available ?? 0, members: records.length } : null };
  }
  if (b.kind === "L") {
    const owner = b.cluster_block_id ? book.blocks[b.cluster_block_id] : undefined;
    const key = String(ev.lot_key);
    return {
      ...base,
      summary: { cluster_block_id: b.cluster_block_id, centroid_similarity: ev.centroid_similarity, offer: ev.offer },
      records: [{ lot_key: key, listing: ev.listing, path: ev.path }],
      related: owner ? [{ block_id: owner.block_id, label: owner.label }] : [],
      live: live ? { status: liveStatus(key) } : null,
    };
  }
  return { ...base, summary: Object.fromEntries(["source", "customer_id", "text", "profile_used", "profile_blend", "customer_cluster_id", "notes"].map((k) => [k, ev[k]])), records: ev.inquiry ? [ev.inquiry as Record<string, unknown>] : [], related: [], live: null };
}

// ============================================================ 주요 메서드 2
function qLabel(source: QSource, customerId: string, q: Inquiry | undefined): string {
  if (!q) return source === "text" ? `text ${customerId}` : `profile of ${customerId}`;
  const parts: string[] = [...q.makes, ...q.models, ...q.body_types, ...q.fuels];
  if (q.year_min || q.year_max) parts.push(`${q.year_min ?? ""}-${q.year_max ?? ""}`);
  if (q.budget_max !== null) parts.push(`≤${fmtMoney(q.budget_max, q.currency)}`);
  return `${source} ${customerId}: ${parts.join(" ") || "open request"}`;
}

/**
 * CRM 입력 > Q 블록 변환: query T from the embedder sidecar, blended with the customer's preference of
 * the same release. Free text is PII-redacted before it is embedded, and only the redacted copy is kept
 * as evidence (the inquiry's raw text stays in crm_inquiries).
 */
export async function toQBlock(
  book: VectorBook,
  input: { source: QSource; customer_id: string; inquiry?: Inquiry; text?: string; profile?: CustomerProfile | null },
  embedder: EmbedderClient,
  now: string,
  cfgIn: Partial<AgentConfig> = {},
): Promise<Block> {
  const cfg = AgentConfig.parse(cfgIn);
  const notes: string[] = [];
  let pref = input.profile?.preference ?? null;
  if (pref && input.profile!.release_id !== book.release_id) {
    notes.push(`customer preference is from ${input.profile!.release_id}, the book is ${book.release_id}; not blended`);
    pref = null;
  }
  const redacted = input.text?.trim() ? redactPii(input.text.trim()).text : null;
  const inquiry = input.inquiry ? { ...input.inquiry, text: input.inquiry.text ? redactPii(input.inquiry.text).text : input.inquiry.text } : null;
  const text = input.inquiry ? queryText(input.inquiry) : redacted ?? "";
  let vector: Float64Array;
  if (text) {
    const [t] = await embedder.embedQueries([text]);
    vector = pref ? blockwiseMean([tOnly(t!), pref], [1 - cfg.profile_blend, cfg.profile_blend]) : tOnly(t!);
  } else if (pref) {
    vector = pref;
  } else {
    throw new NothingToVectorizeError("CRM input has nothing to vectorize: no text, no inquiry fields and no customer preference");
  }
  const q: Block = {
    block_id: newId("Q"),
    kind: "Q",
    label: qLabel(input.source, input.customer_id, input.inquiry),
    vector,
    evidence: {
      type: "crm_input",
      source: input.source,
      customer_id: input.customer_id,
      inquiry,
      text: redacted,
      profile_used: pref !== null,
      profile_blend: pref ? (text ? cfg.profile_blend : 1) : 0,
      customer_cluster_id: input.profile?.cluster_id ?? null,
      notes,
      provenance: { source: "CRM", book_id: book.book_id, release_id: book.release_id, converted_at: now },
    },
    created_at: now,
  };
  book.q_blocks.push(q);
  if (book.q_blocks.length > cfg.book_max_q_blocks) book.q_blocks.splice(0, book.q_blocks.length - cfg.book_max_q_blocks);
  return q;
}

function eligible(l: Block, q: Inquiry | null, live: ReadonlyMap<string, Vehicle> | undefined, cfg: AgentConfig): { vehicle: Vehicle; offer: number; reasons: string[] } | null {
  const snap = l.evidence.vehicle as Vehicle;
  const vehicle = live?.get(snap.vehicle_id) ?? snap;
  const offer = (l.evidence.offer as { offer_price: number | null } | null)?.offer_price ?? null;
  if (vehicle.status !== "available" || offer === null) return null;
  if (!q) return { vehicle, offer, reasons: [] };
  const reasons = checkConstraints(q.body_types.length ? { ...q, body_types: [] } : q, vehicle, cfg);
  return reasons === null ? null : { vehicle, offer, reasons };
}

export function callBook(
  book: VectorBook,
  q: Block,
  opts: { mode?: CallMode; top?: number; live?: ReadonlyMap<string, Vehicle>; affinity?: Readonly<Record<string, number>>; customerClusterId?: number | null } = {},
  now: string,
  cfgIn: Partial<AgentConfig> = {},
): BookCallResult {
  if (q.kind !== "Q") throw new Error(`${q.block_id} is a ${q.kind} block; the call takes a Q block`);
  const cfg = AgentConfig.parse(cfgIn);
  const mode = opts.mode ?? "auto";
  const top = Math.max(1, opts.top ?? 3);
  const w = WEIGHT_PROFILES[cfg.weight_profile];
  const inquiry = (q.evidence.inquiry as Inquiry | null) ?? null;
  const base = { book_id: book.book_id, q_block_id: q.block_id, mode_requested: mode, created_at: now, groups: [] as BlockGroup[], clusters: [] as ClusterCall[] };
  const blocks = Object.values(book.blocks);

  const clusterCall = (): ClusterCall[] =>
    blocks
      .filter((b) => b.kind === "K")
      .map((k) => {
        const node = String(k.evidence.node_id);
        const sim = referenceScore(q.vector, k.vector, w);
        const adj = opts.customerClusterId !== null && opts.customerClusterId !== undefined ? opts.affinity?.[affinityKey(opts.customerClusterId, node)] ?? 0 : 0;
        const summary = k.evidence.summary as VehicleCluster["summary"];
        return {
          block_id: k.block_id,
          node_id: node,
          label: k.label,
          similarity: sim,
          affinity_bonus: cfg.affinity_lambda * adj,
          score: sim + cfg.affinity_lambda * adj,
          size: (k.member_ids ?? []).length,
          eligible: (k.member_ids ?? []).filter((m) => book.blocks[m] && eligible(book.blocks[m]!, inquiry, opts.live, cfg)).length,
          offer_price_median: summary.offer_price_median,
          year_min: summary.year_min,
          year_max: summary.year_max,
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, top);

  if (mode === "cluster") return { ...base, mode_used: "cluster", reason: "cluster call requested: K blocks (v6 D nodes) ranked by similarity", clusters: clusterCall() };

  const cands = blocks
    .filter((b) => b.kind === "L")
    .map((l) => ({ l, s: referenceScore(q.vector, l.vector, w) }))
    .filter((x) => x.s >= cfg.book_group_min_similarity)
    .map((x) => ({ ...x, ok: eligible(x.l, inquiry, opts.live, cfg) }))
    .filter((x) => x.ok !== null)
    .sort((a, b) => b.s - a.s)
    .slice(0, cfg.book_group_max_blocks);
  const byCluster = new Map<string, BlockHit[]>();
  for (const { l, s, ok } of cands) {
    const hit: BlockHit = { block_id: l.block_id, lot_key: String(l.evidence.lot_key), label: l.label, offer_price: ok!.offer, currency: "KRW", similarity: s, reasons: ok!.reasons };
    byCluster.set(l.cluster_block_id ?? "", [...(byCluster.get(l.cluster_block_id ?? "") ?? []), hit]);
  }
  const groups: BlockGroup[] = [...byCluster.entries()]
    .map(([cid, hits]) => {
      const k = book.blocks[cid];
      const sims = hits.map((h) => h.similarity);
      return {
        cluster_block_id: cid,
        label: k?.label ?? "unclustered",
        centroid_similarity: k ? referenceScore(q.vector, k.vector, w) : 0,
        best_similarity: Math.max(...sims),
        mean_similarity: sims.reduce((a, b) => a + b, 0) / sims.length,
        size: hits.length,
        hits,
      };
    })
    .sort((a, b) => b.best_similarity - a.best_similarity || b.mean_similarity - a.mean_similarity)
    .slice(0, top);
  if (mode === "group") {
    const reason = groups.length
      ? `${cands.length} lot block(s) with similarity ≥ ${cfg.book_group_min_similarity.toFixed(2)} grouped under ${groups.length} D node(s)`
      : `no offerable lot block reached similarity ${cfg.book_group_min_similarity.toFixed(2)} while meeting the inquiry`;
    return { ...base, mode_used: "group", reason, groups };
  }
  if (groups.length && groups[0]!.size >= cfg.book_group_min_blocks) {
    return { ...base, mode_used: "group", reason: `similarity block group is strong: top group ${groups[0]!.cluster_block_id} has ${groups[0]!.size} lot block(s) (≥ ${cfg.book_group_min_blocks})`, groups };
  }
  const weak = groups.length ? `top group has ${groups[0]!.size} lot block(s)` : "no lot block passed the similarity threshold and the inquiry";
  return { ...base, mode_used: "cluster", reason: `similarity block group too weak (${weak}, need ≥ ${cfg.book_group_min_blocks}); fell back to the cluster call`, clusters: clusterCall() };
}

/** Reasons the book no longer mirrors the live state (empty = fresh). */
export function bookStaleness(book: VectorBook, live: { release_id: string; analyzed_at: string | null; lot_keys: readonly string[] }): string[] {
  const reasons: string[] = [];
  if (live.release_id !== book.release_id) reasons.push(`encoder release changed (${book.release_id} -> ${live.release_id})`);
  if (live.analyzed_at !== book.analysis.analyzed_at) reasons.push("vehicle clusters were re-analysed since the book was built");
  const missing = live.lot_keys.filter((k) => !book.blocks[lId(k)]);
  if (missing.length) reasons.push(`${missing.length} lot(s) are not in the book`);
  return reasons;
}

const arr = (v: Float64Array) => Array.from(v);
export function bookToJson(book: VectorBook): unknown {
  const blk = (b: Block) => ({ ...b, vector: arr(b.vector) });
  return { ...book, blocks: Object.fromEntries(Object.entries(book.blocks).map(([k, b]) => [k, blk(b)])), q_blocks: book.q_blocks.map(blk) };
}
export function bookFromJson(j: unknown): VectorBook | null {
  if (!j || typeof j !== "object") return null;
  const raw = j as Omit<VectorBook, "blocks" | "q_blocks"> & { blocks: Record<string, Omit<Block, "vector"> & { vector: number[] }>; q_blocks: Array<Omit<Block, "vector"> & { vector: number[] }> };
  const blk = (x: Omit<Block, "vector"> & { vector: number[] }): Block => ({ ...x, vector: Float64Array.from(x.vector) });
  return { ...raw, blocks: Object.fromEntries(Object.entries(raw.blocks).map(([k, x]) => [k, blk(x)])), q_blocks: raw.q_blocks.map(blk) };
}
