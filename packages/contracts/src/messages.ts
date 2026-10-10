/**
 * Wire contracts between the CRM and AUTO AUCTION ANALYSIS (PRD §8).
 * One schema, used by both sides, so a contract change fails at compile time.
 *
 *   X2  CRM -> AUTO AUCTION ANALYSIS   SearchRequest   (RabbitMQ, §8.2)
 *   X3  AUTO AUCTION ANALYSIS -> CRM   SearchResponse  (RabbitMQ, §8.3 / §8.7)
 *   X4  CRM -> customer                 Dispatch        (channel adapters, §8.4)
 *   X5  CRM <- AUTO AUCTION ANALYSIS   LotLookup       (PostGraphile, read-only, §3 R6)
 */
import { z } from "zod";

export const BlockId = z.enum(["V", "C", "O", "T", "N", "S"]);
export type BlockId = z.infer<typeof BlockId>;
export const WeightProfileName = z.enum(["search", "value", "condition", "buyer_text"]);
export type WeightProfileName = z.infer<typeof WeightProfileName>;

/** AMQP properties and headers on every X2 / X3 / control message (§8.0). */
export const MqEnvelope = z.object({
  message_id: z.string(),
  correlation_id: z.string(),
  reply_to: z.string().optional(),
  type: z.enum([
    "search.text.request.v1",
    "search.text.response.v1",
    "search.text.error.v1",
    "manifest.published.v1",
    "space.ready.v1",
    "release.activated.v1",
    "translate.request.v1",
    "translate.reply.v1",
  ]),
  content_type: z.literal("application/json"),
  headers: z.object({
    schema_version: z.literal("1"),
    release_id: z.string(),
    embedder_fingerprint: z.string(),
    expires_at: z.iso.datetime({ offset: true }),
    payload_sha256: z.string(),
    traceparent: z.string().optional(),
  }),
});
export type MqEnvelope = z.infer<typeof MqEnvelope>;

export const CodebookRef = z.object({
  version: z.string(),
  layout_sha256: z.string(),
  space_id: z.string(),
});
export type CodebookRef = z.infer<typeof CodebookRef>;

/** AUTO AUCTION ANALYSIS encoder release, e.g. "enc-2.1.0" (PRD §3 D7). */
export const EncoderVersion = z.string().regex(/^enc-\d+\.\d+\.\d+$/, 'encoder version looks like "enc-2.1.0"');

/** float32 little-endian bytes, base64 - bit-exact round trip (§3 R3, AC-15). */
export const TBlock = z.object({
  dim: z.literal(256),
  dtype: z.literal("float32"),
  encoding: z.literal("f32le-base64"),
  data: z.string(),
});
export type TBlock = z.infer<typeof TBlock>;

export const SearchChunk = z.object({
  chunk_id: z.string(),
  header: z.object({
    source: z.string(),
    date: z.iso.date(),
    section: z.string(),
    vin11: z.string().length(11).nullable(),
    lang: z.string(),
    lang_src: z.string(),
    translated: z.boolean(),
  }),
  tokens: z.number().int().nonnegative(),
  t_block: TBlock,
});

/**
 * Classes of the model scope, from the parsed body type (SUV / 세단 / 경차 / 화물 / 승합, and 쿠페). A lot's
 * class comes from its C codes (body_type, vehicle_kind, body_config; encoding-design §7.2).
 */
export const SCOPE_CLASSES = ["suv", "sedan", "light", "truck", "van", "coupe"] as const;
export const ScopeClass = z.enum(SCOPE_CLASSES);
export type ScopeClass = z.infer<typeof ScopeClass>;

/**
 * Model scope of a request (R4): a lot outside it is never recommended, relaxed alternatives included.
 * `families` are CRM canonical model names (MODEL_ALIASES, matched exactly, never by prefix or suffix),
 * `makers` CRM canonical make names. An empty part is no restriction; a lot whose value for a set part is
 * unknown is out of scope (`on_unknown`).
 */
export const ModelScope = z.object({
  families: z.array(z.string()).default([]),
  makers: z.array(z.string()).default([]),
  classes: z.array(ScopeClass).default([]),
  on_unknown: z.literal("exclude").default("exclude"),
});
export type ModelScope = z.infer<typeof ModelScope>;

export const SearchRequest = z.object({
  request_id: z.string(),
  release_id: z.string(),
  codebook: CodebookRef,
  embedder: z.object({
    model: z.string(),
    runtime: z.string(),
    prefix: z.literal("query: "),
    projection: z.string(),
    fingerprint: z.string(),
  }),
  origin: z.object({ system: z.literal("crm-agent"), customer_id: z.string(), inquiry_id: z.string(), channel: z.string() }),
  profile: WeightProfileName.default("buyer_text"),
  chunks: z.array(SearchChunk).min(1).max(32),
  c_block: z
    .object({ fields: z.record(z.string(), z.array(z.string()).min(1)), source: z.record(z.string(), z.string()).optional() })
    .nullable()
    .default(null),
  blocks_present: z.array(BlockId).min(1),
  deadline: z.object({ lane: z.enum(["interactive", "batch"]), expires_at: z.iso.datetime({ offset: true }) }),
  filters: z.object({
    /** = budget ÷ offer markup (FR-3.9); the CRM makes the final check with the offer price. */
    applied_price_min_manwon: z.number().nullable().optional(),
    applied_price_max_manwon: z.number().nullable().optional(),
    year_min: z.number().int().nullable().optional(),
    year_max: z.number().int().nullable().optional(),
    mileage_max_km: z.number().nullable().optional(),
    buyer_preferences: z.array(z.string()).default([]),
    hard_exclude: z.literal("default").default("default"),
    exclude_codes: z.record(z.string(), z.array(z.string())).default({}),
    /** Applied before ranking, so off-scope lots never use up k (R4); the CRM checks it again on X3. */
    scope: ModelScope.nullable().optional(),
  }),
  params: z.object({
    k: z.number().int().positive().default(10),
    kmin: z.number().int().positive().default(5),
    beam_b: z.number().int().positive().default(20),
    rrf_k: z.number().int().positive().default(60),
  }),
  return: z.object({ path: z.boolean(), block_scores: z.boolean(), comparables: z.boolean() }),
});
export type SearchRequest = z.infer<typeof SearchRequest>;

/**
 * X3 price fields, §8.7 - everything here is internal-only (Q5). With enc-2.1.0 the
 * collector fills `hope_manwon` (since collector v7.11.6) but not `won_by_us` or
 * `transaction_kind`, so those stay null until the collector adds them (PRD §3 D8).
 */
export const LotPrice = z.object({
  status: z.enum(["낙찰가", "실거래가", "거래 가격 없음"]),
  result: z.string().nullable(),
  won_by_us: z.boolean().nullable(),
  hammer_manwon: z.number().nullable(),
  /** 희망가 - same name as the collector ledger field. */
  hope_manwon: z.number().nullable(),
  transaction_manwon: z.number().nullable(),
  transaction_kind: z.enum(["매입", "판매"]).nullable(),
  start_price_manwon: z.number().nullable(),
  estimate_manwon: z.number().nullable(),
});
export type LotPrice = z.infer<typeof LotPrice>;

/** Customer-visible lot fields (Q5: vehicle information without start / hammer prices). */
export const Listing = z.object({
  year: z.number().int(),
  maker: z.string(),
  model: z.string(),
  fuel: z.string().nullable(),
  mileage_km: z.number().nullable(),
  auction_house: z.string().nullable(),
  lot_no: z.string().nullable(),
  auction_date: z.iso.date().nullable(),
});

export const NodePath = z.object({ w: z.string(), d: z.string(), i: z.string(), c: z.string(), o: z.string() });

/**
 * Internal lot facts for the CRM's own final check (defence in depth, FR-6.9) - never sent to customers.
 * Optional until AUTO AUCTION ANALYSIS returns them; without them the CRM decodes the C codes from the X5
 * vector.
 */
export const LotFacts = z.object({
  /** C codes by codebook field (`body_type`, `vehicle_kind`, `body_config` …). */
  c: z.record(z.string(), z.array(z.string())).optional(),
});
export type LotFacts = z.infer<typeof LotFacts>;

export const SearchResult = z.object({
  rank: z.number().int().positive(),
  lot_key: z.string(),
  score: z.number(),
  rrf_score: z.number().optional(),
  block_cos: z.record(z.string(), z.number()),
  blocks_used: z.array(BlockId),
  path: NodePath,
  ladder: z.enum(["I", "D", "W", "all"]),
  matched_chunks: z.array(z.string()),
  t_centroid_cos: z.record(z.string(), z.number()).optional(),
  listing: Listing,
  price: LotPrice,
  flags: z.array(z.string()).default([]),
  facts: LotFacts.optional(),
});

export const WarningCode = z.enum(["EMBEDDER_FINGERPRINT_DIFF", "CODEBOOK_VERSION_DIFF", "ENCODER_VERSION_DIFF", "UNKNOWN_CODE"]);
export type WarningCode = z.infer<typeof WarningCode>;
export const ErrorCode = z.enum(["NO_ROUTE", "INVALID_T_BLOCK", "EXPIRED", "EMPTY_AFTER_FILTER", "UNAVAILABLE"]);

export const SearchResponse = z.object({
  request_id: z.string(),
  release_id: z.string(),
  codebook: CodebookRef,
  /** Encoder that built the lot vectors of this release - observe-only (§3 R4, D7). */
  encoder_version: EncoderVersion,
  warnings: z.array(z.object({ code: WarningCode, detail: z.string().optional() })).default([]),
  observed: z.object({ embedder_fingerprint_match: z.boolean(), codebook_version_match: z.boolean(), encoder_version_match: z.boolean() }),
  weights: z.object({ profile: WeightProfileName, source: z.enum(["prior", "active"]), values: z.record(BlockId, z.number()) }),
  results: z.array(SearchResult),
  diagnostics: z.record(z.string(), z.unknown()).default({}),
});
export type SearchResponse = z.infer<typeof SearchResponse>;

export const SearchError = z.object({
  request_id: z.string(),
  status: z.number().int(),
  code: ErrorCode,
  detail: z.string().optional(),
});

/** X4 - what leaves for the customer: listing fields and the offer price only. */
export const DispatchMessage = z.object({
  dispatch_id: z.string(),
  inquiry_id: z.string().nullable(),
  channel: z.string(),
  recipient_ids: z.array(z.string()).min(1),
  subject: z.string(),
  body: z.string(),
  items: z.array(z.object({ lot_key: z.string(), listing: Listing, offer_price: z.number().nullable(), currency: z.string() })),
});
export type DispatchMessage = z.infer<typeof DispatchMessage>;

/** X5 - read-only lot / node lookup over PostGraphile (§3 R6). */
export const LotLookupRequest = z.object({
  release_id: z.string(),
  lot_keys: z.array(z.string()).min(1).max(500),
  include: z.object({ vector: z.boolean().default(true), nodes: z.boolean().default(true), price: z.boolean().default(true) }),
});
export const LotLookupItem = z.object({
  lot_key: z.string(),
  release_id: z.string(),
  /** 576 = node_o prefix 176 ⊕ lot 400, float32 little-endian base64. */
  vector: z.object({ dim: z.literal(576), encoding: z.literal("f32le-base64"), data: z.string() }).nullable(),
  blocks_present: z.array(BlockId),
  path: NodePath.nullable(),
  price: LotPrice.nullable(),
  listing: Listing,
});
export const LotLookupResponse = z.object({ release_id: z.string(), items: z.array(LotLookupItem), missing: z.array(z.string()) });
export type LotLookupItem = z.infer<typeof LotLookupItem>;

/** Planned (PRD §8.8, not a current build target): translation over RabbitMQ with an MCP glossary. */
export const TranslateRequest = z.object({ request_id: z.string(), inquiry_id: z.string(), lang_src: z.string(), text: z.string() });
export const TranslateReply = z.object({
  request_id: z.string(),
  lang: z.literal("en"),
  text: z.string(),
  glossary_hits: z.array(z.string()).default([]),
  model: z.string(),
  warnings: z.array(z.string()).default([]),
});

/** Vector release manifest (§8.6), published and signed by the encoder team (Q2). */
export const ReleaseManifest = z.object({
  release_id: z.string(),
  published_at: z.iso.datetime({ offset: true }),
  publisher: z.string(),
  codebook: CodebookRef.extend({ file: z.object({ path: z.string(), sha256: z.string() }) }),
  /** Encoder release whose document-side processing (lot sentence, C codes, N/S scaling) built the lot vectors (§3 D7). */
  encoder: z.object({ version: EncoderVersion, image: z.string() }),
  embedder: z.object({
    model_id: z.string(),
    files: z.array(z.object({ path: z.string(), sha256: z.string() })).min(1),
    image: z.string(),
    package: z.object({ name: z.string(), language: z.enum(["python", "typescript"]), version: z.string(), lockfile_sha256: z.string() }),
    runtime: z.record(z.string(), z.union([z.string(), z.number()])),
    tokenizer: z.object({ library: z.string(), version: z.string(), max_length: z.number().int(), truncation: z.string() }),
    host: z.object({ machine_family: z.string(), cpu_isa: z.string() }),
    /** enc-2.1.0 applies no Unicode normalization; the CRM must not add one either (PRD §3 D8). */
    text_normalization: z.enum(["none", "NFC"]),
    prefix: z.object({ document: z.literal(""), query: z.literal("query: ") }),
    /** Pooling happens inside the ONNX graph (output `sentence_embedding`, CLS per the model card). */
    pooling: z.object({ where: z.enum(["onnx_graph", "code"]), output: z.string(), kind: z.literal("cls") }),
    projection: z.object({ mrl_dim: z.literal(256), then: z.literal("l2") }),
    /** Documents (lot sentences) and queries are embedded differently: enc-2.1.0 batches 32 lot sentences with padding. */
    inference_mode: z.object({
      document: z.object({ batch_size: z.number().int().positive(), padding: z.boolean() }),
      query: z.object({ batch_size: z.literal(1), padding: z.literal(false) }),
    }),
  }),
  embedder_fingerprint: z.string(),
  golden_set: z.object({
    id: z.string(),
    sha256: z.string(),
    sentences: z.number().int(),
    startup_sample: z.number().int(),
    periodic_hours: z.number(),
    min_cosine: z.number(),
    /** The T cache is keyed by sentence (text_key) - golden runs must bypass it, or they compare cached vectors. */
    cache: z.literal("bypass"),
    /** Document batch sizes compared against each other on the same sentences (batch 1 vs the production batch). */
    document_batches: z.array(z.number().int().positive()).min(2),
  }),
  routing: z.object({ routing_key: z.string(), space_id: z.string() }),
  observe_only: z.array(z.string()),
  signature: z.object({ alg: z.string(), key_id: z.string(), value: z.string() }),
});
export type ReleaseManifest = z.infer<typeof ReleaseManifest>;

/** GET /v1/release on the embedder sidecar: the release the running embedder belongs to. */
export const SidecarRelease = z.object({
  release_id: z.string(),
  embedder_fingerprint: z.string(),
  space_id: z.string(),
  codebook_version: z.string(),
  encoder_version: EncoderVersion,
});
export type SidecarRelease = z.infer<typeof SidecarRelease>;
