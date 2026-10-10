/**
 * What METHOD 1-4 need from AUTO AUCTION ANALYSIS and the embedder (PRD §3 R6, Q23).
 *
 *   LotSource     X5 - read-only lot / node lookup (PostGraphile)
 *   SearchClient  X2 -> X3 - T-block search over RabbitMQ RPC
 *   EmbedderClient (from @crm/encoding) - the enc-2.1.0 embedder sidecar
 *
 * Only interfaces live here: the real clients are added once the encoder side has its
 * RabbitMQ consumer and the X5 endpoint (PRD §3 D8 Q22 ①); tests use in-memory fakes.
 */
import type { Listing, LotPrice, NodePath, SearchRequest, SearchResponse } from "@crm/contracts";
import type { z } from "zod";

export type NodePathT = z.infer<typeof NodePath>;
export type ListingT = z.infer<typeof Listing>;

/** One v6 lot as the CRM uses it (decoded X5 item). */
export interface LotRecord {
  lot_key: string;
  release_id: string;
  /** 576 = node_o prefix 176 ⊕ lot 400; null when X5 had no vector for it. */
  vector: Float32Array | null;
  path: NodePathT | null;
  price: LotPrice | null;
  listing: ListingT;
}

export interface LotSource {
  /** Lots by key in one release; missing keys are simply absent from the result. */
  getLots(releaseId: string, lotKeys: readonly string[]): Promise<LotRecord[]>;
}

export interface SearchClient {
  search(request: SearchRequest): Promise<SearchResponse>;
}
