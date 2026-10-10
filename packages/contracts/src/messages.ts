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
import { AccidentPolicy, ColorGroup, OptionCode } from "./domain.js";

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

/**
 * What a filter does with a lot whose value is unknown (R3): `review` keeps it, marked for the approver
 * (`filter_checks` = unknown; the CRM labels it "미확인: …"), `exclude` drops it. FAIL always drops.
 */
export const OnUnknown = z.enum(["review", "exclude"]);
export type OnUnknown = z.infer<typeof OnUnknown>;

/** Seat-count filter: one of `values`, and/or inside min..max (2-45, the collector's range). */
export const SeatsFilter = z.object({
  values: z.array(z.number().int().min(2).max(45)).optional(),
  min: z.number().int().min(2).max(45).optional(),
  max: z.number().int().min(2).max(45).optional(),
  on_unknown: OnUnknown.default("review"),
});
export type SeatsFilter = z.infer<typeof SeatsFilter>;

/** A must-have option: any code of the group, counted on observed options only (never imputed ones). */
export const OptionFilter = z.object({ any_of: z.array(OptionCode).min(1), on_unknown: OnUnknown.default("review") });
export type OptionFilter = z.infer<typeof OptionFilter>;

/** An exclusive colour ("흰색만", "white only"): the lot's colour group is one of `any_of`. */
export const ColorFilter = z.object({ any_of: z.array(ColorGroup).min(1), on_unknown: OnUnknown.default("review") });
export type ColorFilter = z.infer<typeof ColorFilter>;

/**
 * Accident condition as a pass / fail rule (encoding-design §3.4, impl decisions): `n` is the panel count of
 * paint_max / panels_max / exchange_max; `flood_free` adds the codebook preference 침수 이력 없음. Every
 * policy keeps the default hard exclusions (flood total loss, bad VIN, grade 9).
 */
export const AccidentFilter = z.object({
  policy: AccidentPolicy,
  n: z.number().int().min(0).max(14).nullable().optional(),
  flood_free: z.boolean().optional(),
  on_unknown: OnUnknown.default("review"),
});
export type AccidentFilter = z.infer<typeof AccidentFilter>;

/**
 * Credit a partial block score gives a requested field the lot does not know (encoding-design §4.2, proposal:
 * u = 0.5 instead of dropping the field); a known value scores 1 inside the requested set (any of) and 0 outside.
 */
export const UNKNOWN_CREDIT = 0.5;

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
  /**
   * Soft C preferences as code lists per codebook field (FR-2.13; R3 sends `color4`), scored as a weighted
   * field agreement with any-of for OR-lists and `unknown_credit` for a field the lot does not know (§4.2).
   */
  c_block: z
    .object({
      fields: z.record(z.string(), z.array(z.string()).min(1)),
      source: z.record(z.string(), z.string()).optional(),
      unknown_credit: z.number().min(0).max(1).default(UNKNOWN_CREDIT),
    })
    .nullable()
    .default(null),
  /**
   * Soft option preferences (R3, new): each group is met by any of its codes, weighted by the codebook impact
   * of its first code (the one the buyer named); a lot without an observed option list gets `unknown_credit`.
   */
  o_block: z
    .object({
      groups: z.array(z.object({ any_of: z.array(OptionCode).min(1) })).min(1),
      unknown_credit: z.number().min(0).max(1).default(UNKNOWN_CREDIT),
    })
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
    // R3 hard conditions: AUTO AUCTION ANALYSIS applies them before ranking (PASS / UNKNOWN stay, FAIL never comes
    // back) and the CRM checks them again on X3 `facts`; a colour exclusion goes to exclude_codes.color4
    seats: SeatsFilter.nullable().optional(),
    options_required: z.array(OptionFilter).optional(),
    color4: ColorFilter.nullable().optional(),
    accident: AccidentFilter.nullable().optional(),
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
  /**
   * (Proposal, §8.10) The collector's generation and trim names (X5(4세대), 그랜드 체로키(WL), 렉스턴 스포츠 칸):
   * when the family is shared (X시리즈, 체로키, 렉스턴) they name the model inside it. Absent = the family only.
   */
  generation: z.string().nullable().optional(),
  trim: z.string().nullable().optional(),
  fuel: z.string().nullable(),
  mileage_km: z.number().nullable(),
  auction_house: z.string().nullable(),
  lot_no: z.string().nullable(),
  auction_date: z.iso.date().nullable(),
});

export const NodePath = z.object({ w: z.string(), d: z.string(), i: z.string(), c: z.string(), o: z.string() });

/**
 * Accident facts of a lot (encoding-design §3, proposal). The grade is a range: a detail record gives one grade,
 * a coarse list label a range (무사고 [0, 2], 단순교환 [3, 4], 골격 [5, 8]); null = unknown. Panel counts come
 * from the position record `pos` (null without one): `painted_outer` = the 13 outer positions with PAINT or
 * SHEET_WELD (P05 left out), `replaced_outer` = the 14 with REPLACED, WELD_CUT or NEED_REPLACE, `panels_outer`
 * = positions with either. NEED_REPAIR and DAMAGE count as neither. On a scheme without a paint symbol (K Car,
 * form 82) `paint_recorded` is false and the paint counts are lower bounds only.
 */
export const AccidentFacts = z.object({
  grade: z.number().int().min(0).max(9).nullable(),
  coarse: z.boolean().nullable().optional(),
  grade_min: z.number().int().min(0).max(9).nullable(),
  grade_max: z.number().int().min(0).max(9).nullable(),
  legal: z.boolean().nullable().optional(),
  frame_now: z.boolean().nullable().optional(),
  /** 2-rank SHEET_WELD only: the legal status is undecided (codebook review flag rank2_weld_ambiguous). */
  weld_ambiguous: z.boolean().nullable().optional(),
  painted_outer: z.number().int().nonnegative().nullable().optional(),
  paint_only_outer: z.number().int().nonnegative().nullable().optional(),
  replaced_outer: z.number().int().nonnegative().nullable().optional(),
  panels_outer: z.number().int().nonnegative().nullable().optional(),
  paint_recorded: z.boolean().optional(),
  /** Whole-car repaint or colour change (HX_REPAINT); null = not recorded. */
  repaint_all: z.boolean().nullable().optional(),
  /** Whether total loss / flood / fire history is known at all, and the flood part of it. */
  special_known: z.boolean().optional(),
  flood: z.boolean().nullable().optional(),
});
export type AccidentFacts = z.infer<typeof AccidentFacts>;

/**
 * Internal lot facts for the CRM's own final check (defence in depth, FR-6.9) - never sent to customers.
 * Optional until AUTO AUCTION ANALYSIS returns them (contract proposal); without them the CRM decodes the C
 * codes from the X5 vector and every other condition stays unknown. A missing part is unknown, never "no".
 */
export const LotFacts = z.object({
  /** C codes by codebook field (`body_type`, `vehicle_kind`, `body_config`, `color4` …). */
  c: z.record(z.string(), z.array(z.string())).optional(),
  family: z.string().nullable().optional(),
  maker_code: z.string().nullable().optional(),
  seats: z.number().int().nullable().optional(),
  /**
   * Options from the encoder's `o_final`: `coverage` = the lot has an option list; `present` observed, `imputed`
   * set from the spec dictionary (never counted as present). With coverage, a code in neither list is absent.
   */
  options: z.object({ coverage: z.boolean(), present: z.array(OptionCode), imputed: z.array(OptionCode).default([]) }).optional(),
  color: z.object({ group4: ColorGroup.nullable(), raw: z.string().nullable().optional() }).optional(),
  accident: AccidentFacts.optional(),
});
export type LotFacts = z.infer<typeof LotFacts>;

/** Result of one X2 filter on a returned lot; FAIL lots never come back. */
export const FilterCheck = z.enum(["pass", "unknown"]);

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
  /** Per R3 filter (`seats`, `options_required`, `color4`, `accident`): what the search side decided. */
  filter_checks: z.record(z.string(), FilterCheck).optional(),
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
