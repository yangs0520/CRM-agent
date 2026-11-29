/**
 * Wire contracts between the CRM and AUTO AUCTION ANALYSIS (PRD §8).
 * One schema, used by both sides, so a contract change fails at compile time.
 *
 *   X2  CRM -> AUTO AUCTION ANALYSIS   SearchRequest   (RabbitMQ, §8.2)
 *   X3  AUTO AUCTION ANALYSIS -> CRM   SearchResponse  (RabbitMQ, §8.3 / §8.7)
 *   X4  CRM -> customer                 Dispatch        (channel adapters, §8.4)
 *   X5  CRM <- AUTO AUCTION ANALYSIS   LotLookup       (HTTP POST /x5/lots inside the VPC, read-only, §3 R6 · D18)
 */
import { z } from "zod";
import { ColorGroup, GenerationScope, OptionCode, Vis } from "./domain.js";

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
    /** "2" since the AAA hierarchy contract: X2 `mode`, X3 `details` / `group` / `checks` instead of `listing` / `facts`. */
    schema_version: z.literal("2"),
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
  /** 차종·세대: inside `families`, only these generations (each restricts its own family). */
  generations: z.array(GenerationScope).default([]),
  on_unknown: z.literal("exclude").default("exclude"),
});
export type ModelScope = z.infer<typeof ModelScope>;

/**
 * What a filter does with a lot whose value is unknown (R3): `review` keeps it, marked for the approver
 * (X3 `checks` = unknown; the CRM labels it "미확인: …"), `exclude` drops it. FAIL always drops.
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
 * The user's 외판·골격 판정 keys (AAA_SEARCH_CONTRACT §4.4). 판정 값 = 교환 | 판금·용접 | 도장 on the counted
 * positions P01-P19; one position is one 판. 골격 사고 per the law (PRD §3 D15, Q31): 교환 on a rank 2 position
 * (쿼터패널, 루프, 사이드실), or 판금·용접 or 교환 on a rank A/B/C position - 도장 never, 판금 on rank 2 neither.
 *
 *   no_judgment     무사고 - 판정 값 전무
 *   paint_max       외판 n판 도장 이하 (`op` le) / 미만 (`op` lt = n-1): outer positions with 도장 or 판금·용접 (Q32);
 *                   n 0 = 도장 이력 없음 (외판 0판 도장 - an exchange alone passes). `strict` ("무사고 도장 n판") also
 *                   fails an exchange or a 골격 사고; `frame_clean` ("골격 무사고 도장 n판") also applies the frame_clean key
 *   frame_accident  차대·골격 사고 있음
 *   frame_clean     차대·골격 사고 없음 (법정 무사고)
 *   any             사고 무관 (only `flood_free` can make it a filter)
 */
export const ACCIDENT_KEYS = ["any", "no_judgment", "paint_max", "frame_accident", "frame_clean"] as const;
export const AccidentKey = z.enum(ACCIDENT_KEYS);
export type AccidentKey = z.infer<typeof AccidentKey>;

/**
 * Accident condition as a pass / fail rule on the lot's judgment (AAA_SEARCH_CONTRACT §2.2): `n` and `op` for paint_max (op
 * absent = le), `strict` for the trade phrase "무사고 도장 n판", `frame_clean` for a count stated with 차대·골격 사고 없음
 * (both keys must pass), `flood_free` adds 침수 이력 없음. Every key keeps the default hard exclusions (flood total
 * loss, bad VIN, grade 9). A `frame_counts_paint` an older sender adds is dropped (도장 is never a 골격 사고, Q31).
 */
export const AccidentFilter = z
  .object({
    policy: AccidentKey,
    n: z.number().int().min(0).max(14).nullable().optional(),
    op: z.enum(["le", "lt"]).optional(),
    strict: z.boolean().optional(),
    frame_clean: z.boolean().optional(),
    flood_free: z.boolean().optional(),
    on_unknown: OnUnknown.default("review"),
  })
  .refine((a) => a.policy !== "paint_max" || (typeof a.n === "number" && (a.op !== "lt" || a.n >= 1)), {
    message: 'paint_max needs n (and n ≥ 1 with op "lt": "0판 미만" is not a filter)',
    path: ["n"],
  });
export type AccidentFilter = z.infer<typeof AccidentFilter>;

/**
 * 출품 상태 (AAA_SEARCH_CONTRACT 1.2 §8.1): where a lot stands in its auction, read by AUTO AUCTION ANALYSIS from the
 * collector DB at request time. `upcoming` = listed and its round not started; `in_auction` = its round started and
 * no result yet; `withdrawn` = 출품취소; `unknown` = the auction day passed without a result (or the result is UNKNOWN).
 */
export const ListingState = z.enum(["upcoming", "in_auction", "passed", "sold", "sold_negotiated", "cancelled", "withdrawn", "unknown"]);
export type ListingState = z.infer<typeof ListingState>;
/**
 * 회차 상태 (§8.2): `scheduled` before the round opens (경매 개시), `open` from then until it closes, `closed` after
 * 경매 종료 - the end of the auction day's selling, 후상담 included (Q68: "경매 종료 시각, 통상 ~18:00 이전").
 */
export const RoundState = z.enum(["scheduled", "open", "closed"]);
export type RoundState = z.infer<typeof RoundState>;

/**
 * 출품 창 (AAA_SEARCH_CONTRACT 1.2 §8.3, PRD §3 D19 — Q168 · Q68 · Q169): which lots may come back, applied by AUTO
 * AUCTION ANALYSIS before ranking. `upcoming` only while the lot's round is `scheduled` and - with a `horizon_days` - its
 * auction day is at most that many days ahead (KST); `in_auction` while its round is open with no result yet; `passed`
 * only until its round closes (`passed_until: round_close` - 회차 마감 = 경매 종료); `dedupe_vis` keeps one lot per VIS
 * (upcoming, nearest day > in_auction > passed, newest). Sold, negotiated, cancelled, withdrawn and unknown lots never
 * come back. Absent = AUTO AUCTION ANALYSIS's behaviour before 1.2.
 * `horizon_days: null` = no day limit, every lot known at request time (kit 0.12.9 sends it - owner 2026-10-26, Q169);
 * kits 0.6.0 ~ 0.12.8 sent a number (7, then 30) and a stored filter without the field still reads 7.
 */
export const ListingFilter = z.object({
  states: z.array(z.enum(["upcoming", "in_auction", "passed"])).min(1),
  horizon_days: z.number().int().min(0).max(30).nullable().default(7),
  passed_until: z.literal("round_close").default("round_close"),
  dedupe_vis: z.boolean().default(true),
});
export type ListingFilter = z.infer<typeof ListingFilter>;

/**
 * Credit a partial block score gives a requested field the lot does not know (encoding-design §4.2, proposal:
 * u = 0.5 instead of dropping the field); a known value scores 1 inside the requested set (any of) and 0 outside.
 */
export const UNKNOWN_CREDIT = 0.5;

/**
 * How AUTO AUCTION ANALYSIS searches one request (process 4.1, AAA_SEARCH_CONTRACT §1.4):
 *   model     T inside the model scope: stage 1 W > D > I by T, stage 2 C similarity, final weighted sum
 *   spec      as model, with T from the lot-form sentence of the 9 vehicle details and an N block
 *   class     C values only (SUV, 경차 …): no T; the class filter is the gate; diversity per 차종·세대
 *   anything  아무거나: the customer's preference T (`anything.basis` preference) or a seeded random draw
 *             stratified by 차종·세대 (random)
 */
export const SEARCH_MODES = ["model", "class", "anything", "spec"] as const;
export const SearchMode = z.enum(SEARCH_MODES);
export type SearchMode = z.infer<typeof SearchMode>;

/** The 9 vehicle details as the customer gave them (spec mode); null = not given. */
export const SpecQuery = z.object({
  maker: z.string().nullable().default(null),
  name: z.string().nullable().default(null),
  first_registration: z.string().regex(/^\d{4}-\d{2}$/, "YYYY-MM").nullable().default(null),
  year: z.number().int().nullable().default(null),
  km: z.number().nonnegative().nullable().default(null),
  color4: ColorGroup.nullable().default(null),
  color_raw: z.string().nullable().default(null),
  /** Codebook `fuel_type` code (FU_*). */
  fuel: z.string().regex(/^FU_[A-Z_]+$/).nullable().default(null),
  cc: z.number().int().positive().nullable().default(null),
  /** Codebook `transmission` code (TR_*). */
  transmission: z.string().regex(/^TR_[A-Z_]+$/).nullable().default(null),
  seats: z.number().int().min(2).max(45).nullable().default(null),
});
export type SpecQuery = z.infer<typeof SpecQuery>;

/** Raw N values of a spec request; AUTO AUCTION ANALYSIS applies the codebook transforms. */
export const N_QUERY_FIELDS = ["year", "age_months", "km", "cc", "seats"] as const;

export const SearchRequest = z
  .object({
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
    mode: SearchMode.default("model"),
    /** ≥ 1 for model, spec and anything (preference); none for class and anything (random) - checked below. */
    chunks: z.array(SearchChunk).max(32).default([]),
    /** Spec mode: the lot-form sentence embedded on the query side (`query: `) or as a document. */
    t_side: z.enum(["query", "document"]).default("query"),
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
    /** Spec mode only: the raw N values (year, age in months, km, cc, seats). */
    n_block: z
      .object({ values: z.partialRecord(z.enum(N_QUERY_FIELDS), z.number()) })
      .nullable()
      .default(null),
    /** Spec mode: the 9 vehicle details as given. */
    spec: SpecQuery.nullable().default(null),
    /**
     * 아무거나: `preference` = the customer has data, the chunk is their preference T; `random` = no data,
     * a draw seeded by `seed` (the inquiry id, reproducible for the approver), `per_group` lots per 차종·세대 node
     * per round.
     */
    anything: z
      .object({ basis: z.enum(["preference", "random"]), seed: z.string().optional(), per_group: z.number().int().positive().default(1) })
      .nullable()
      .default(null),
    /** Blocks the query carries: class mode has no T, a random draw none at all. */
    blocks_present: z.array(BlockId).default([]),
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
      // the 4.2 hard keys: AUTO AUCTION ANALYSIS applies them before ranking (PASS / UNKNOWN stay, FAIL never comes
      // back) and the CRM checks them again on the X3 values; a colour exclusion goes to exclude_codes.color4
      /** 승차인원·인승: the detail seats, else the 하위군 seats value. */
      seats: SeatsFilter.nullable().optional(),
      options_required: z.array(OptionFilter).optional(),
      color4: ColorFilter.nullable().optional(),
      accident: AccidentFilter.nullable().optional(),
      listing: ListingFilter.nullable().optional(),
    }),
    params: z.object({
      k: z.number().int().positive().default(10),
      kmin: z.number().int().positive().default(5),
      beam_b: z.number().int().positive().default(20),
      rrf_k: z.number().int().positive().default(60),
    }),
    /** `process_trace`: report each stage of process 4.1 in `diagnostics.process`. */
    return: z.object({ path: z.boolean(), block_scores: z.boolean(), comparables: z.boolean(), process_trace: z.boolean().default(false) }),
  })
  .superRefine((r, ctx) => {
    const tModes = r.mode === "model" || r.mode === "spec" || (r.mode === "anything" && r.anything?.basis === "preference");
    if (tModes && r.chunks.length === 0) ctx.addIssue({ code: "custom", path: ["chunks"], message: `mode ${r.mode} needs at least one T chunk` });
    if (!tModes && r.chunks.length > 0) ctx.addIssue({ code: "custom", path: ["chunks"], message: `mode ${r.mode} sends no T chunk` });
    if (r.mode === "anything" && !r.anything) ctx.addIssue({ code: "custom", path: ["anything"], message: "mode anything needs `anything`" });
    if (r.mode === "spec" && !r.spec) ctx.addIssue({ code: "custom", path: ["spec"], message: "mode spec needs `spec`" });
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
  /** 1.2 (§8): the lot's state and when the collector last saw it; absent from AAA before 1.2. */
  listing_state: ListingState.nullable().optional(),
  state_at: z.iso.datetime({ offset: true }).nullable().optional(),
  /** 1.2 (§8): its round's state and 경매 종료 (announced or recognized), the end of a passed lot's offer (Q68). */
  round_state: RoundState.nullable().optional(),
  round_ends_at: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type LotPrice = z.infer<typeof LotPrice>;

/**
 * Lot fields of the X5 lookup (internal). Since schema version 2 X3 carries the 9 vehicle details
 * (`VehicleDetails`) instead, and X4 no longer carries the auction house, lot number or date.
 */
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
  /** 1.2 (§8.2, X5 only): the round's 경매 개시 and 경매 종료 as announced (or recognized); null = not known. */
  starts_at: z.iso.datetime({ offset: true }).nullable().optional(),
  ends_at: z.iso.datetime({ offset: true }).nullable().optional(),
});

export const NodePath = z.object({ w: z.string(), d: z.string(), i: z.string(), c: z.string(), o: z.string() });

/**
 * The 9 vehicle details of the user's 4.2 list (차량 제원), returned on every X3 result and the only vehicle
 * fields a customer sees with the offer price: 제조사 · 차량명 {차종, 세대, 세부등급} · 최초등록일 or 연식 · 주행
 * · 색상 · 연료 · 배기량 · 변속 · 인승. Unknown = null, never "no".
 */
export const VehicleDetails = z.object({
  maker: z.string(),
  name: z.object({ family: z.string(), gen: z.string().nullable(), trim: z.string().nullable() }),
  /** YYYY-MM or YYYY-MM-DD. */
  first_registration: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/).nullable(),
  year: z.number().int().nullable(),
  km: z.number().nonnegative().nullable(),
  /** `raw` = the site's colour name (hue), `group4` = codebook color4. */
  color: z.object({ raw: z.string().nullable(), group4: ColorGroup.nullable() }),
  /** Codebook `fuel_type` code and its label. */
  fuel: z.object({ code: z.string().nullable(), label: z.string().nullable() }),
  cc: z.number().int().positive().nullable(),
  /** Codebook `transmission` code and the site's label. */
  transmission: z.object({ code: z.string().nullable(), label: z.string().nullable() }),
  seats: z.number().int().min(2).max(45).nullable(),
  /** `spec` = the detail 인승 field or the `N인승` name token; `subgroup` = the 하위군 seats value. */
  seats_source: z.enum(["spec", "subgroup"]).nullable(),
});
export type VehicleDetails = z.infer<typeof VehicleDetails>;

/** 하위군 keys (AAA `collector/src/crm/disc.ts`): 밴/승용, 차체, 배기량, 구동, 인승, 적재함·캡. */
export const DISC_KEYS = ["van", "hatch", "cc", "drive", "seats", "cargo"] as const;
export const DiscKey = z.enum(DISC_KEYS);
export type DiscKey = z.infer<typeof DiscKey>;

/**
 * The AAA normalised classification of a lot (정의 1: 차종·세대 > 하위군 > 클러스터), in the user's terms:
 *   node      차종·세대 = AAA `crm.vehicle_node` (key `제조사|차종|세대|연료|변속`, label `차종 › 세대 · 연료 변속`)
 *   sub       하위군 = AAA `crm.vehicle_cluster` (disc_key `drive=4WD&seats=7인승&cc=2.2`; '' = unknown value)
 *   clusters  클러스터 = AAA `crm.cluster_group` the lot matches (ACTIVE, verdict MATCH): internal names, a
 *             `customer_label` only when the owner set one
 * The CRM joins on `node.key`, `(node.key, sub.key)` and cluster `id`, never on AAA row ids. `source`
 * `crm-recompute` = the CRM rebuilt levels 1-2 from the details because the result had no group.
 */
export const GroupInfo = z.object({
  node: z.object({ key: z.string(), label: z.string() }),
  sub: z.object({ key: z.string(), label: z.string(), values: z.partialRecord(DiscKey, z.string()) }).nullable(),
  clusters: z.array(z.object({ id: z.number().int(), name: z.string(), customer_label: z.string().nullable().default(null) })).default([]),
  source: z.enum(["aaa", "crm-recompute"]),
});
export type GroupInfo = z.infer<typeof GroupInfo>;

/** Part ranks of the codebook `panel_parts` (1 bolted outer, 2 welded outer, A/B/C frame). */
export const PANEL_RANKS = ["1", "2", "A", "B", "C"] as const;
/** The user's three 판정 words: 교환 (EXCH), 판금·용접 (SHEET), 도장 (PAINT). */
export const JUDGMENT_CLASSES = ["EXCH", "SHEET", "PAINT"] as const;
/** Codebook repair types (`status_dictionary.repair_types`): what a position record holds. */
export const REPAIR_TYPES = [
  "REPLACED",
  "WELD_CUT",
  "SHEET_WELD",
  "PAINT",
  "REFIT",
  "NEED_REPLACE",
  "NEED_REPAIR",
  "NEED_ADJUST",
  "NEED_PAINT",
  "CORROSION",
  "DAMAGE",
  "SCRATCH",
  "DENT",
  "GLASS_BREAK",
  "GLASS_MARK",
] as const;

/**
 * 외판·골격 판정 of a lot (AAA_SEARCH_CONTRACT §4.5), the value the accident keys read: `N ∈ [n_min, n_max]` = 판정 판수
 * over all counted positions (n_max null = no upper bound; 무사고 reads it), `outer_min`..`outer_max` = 외판 도장 판수,
 * the outer positions (rank 1 but P05, and rank 2) with 도장 or 판금·용접 - an exchange alone does not count (Q32;
 * paint_max reads it), `exch` = 교환 anywhere, `frame` = 골격 사고 per the law (Q31: 교환 on rank 2, 판금·용접 or 교환
 * on rank A/B/C), `special` = flood / fire / total loss; each true, false or null (unknown). `evidence`: a detail
 * record (complete), a partial one, a coarse list label, or none. `judged` are the counted positions with their
 * strongest class and every class seen there (`classes`, absent = the strongest only); `noted` the ignored types
 * (approver only); `conflict` = a detail record disagrees with the lot's label (the detail wins; 판정 불일치 for
 * the approver).
 */
export const AccidentJudgment = z.object({
  evidence: z.enum(["detail", "partial", "coarse", "none"]),
  n_min: z.number().int().nonnegative(),
  n_max: z.number().int().nonnegative().nullable(),
  outer_min: z.number().int().nonnegative(),
  outer_max: z.number().int().nonnegative().nullable(),
  exch: z.boolean().nullable(),
  frame: z.boolean().nullable(),
  special: z.boolean().nullable(),
  repaint_all: z.boolean().nullable(),
  flood: z.boolean().nullable(),
  judged: z
    .array(
      z.object({
        pos: z.string(),
        part: z.string(),
        rank: z.enum(PANEL_RANKS),
        class: z.enum(JUDGMENT_CLASSES),
        classes: z.array(z.enum(JUDGMENT_CLASSES)).min(1).optional(),
      }),
    )
    .default([]),
  noted: z.array(z.object({ pos: z.string(), part: z.string(), type: z.enum(REPAIR_TYPES) })).default([]),
  conflict: z.boolean().optional(),
});
export type AccidentJudgment = z.infer<typeof AccidentJudgment>;

/** Result of one X2 filter on a returned lot; FAIL lots never come back. */
export const FilterCheck = z.enum(["pass", "unknown"]);
/** The X2 hard keys a result reports a check for. */
export const CHECK_KEYS = ["scope", "generation", "seats", "options_required", "color4", "exclude_codes.color4", "accident"] as const;
export const CheckKey = z.enum(CHECK_KEYS);
export type CheckKey = z.infer<typeof CheckKey>;

/**
 * The C fields a result's `c_profile` carries: the six of the C 블록 정규화 값 (the user's 모닝 example - 제조사 티어,
 * 종별, 차종, 연료, 변속기, 색상군) and `body_config` (the 화물 class reads BC_VAN). Codebook codes only; any other
 * field a sender adds is dropped.
 */
export const C_PROFILE_KEYS = ["manufacturer_tier", "vehicle_kind", "body_type", "fuel_type", "transmission", "color4", "body_config"] as const;
const CCodeList = z.array(z.string().regex(/^[A-Z]{2}_[A-Z0-9_]+$/));
export const CProfile = z.object({
  manufacturer_tier: CCodeList.optional(),
  vehicle_kind: CCodeList.optional(),
  body_type: CCodeList.optional(),
  fuel_type: CCodeList.optional(),
  transmission: CCodeList.optional(),
  color4: CCodeList.optional(),
  body_config: CCodeList.optional(),
});
export type CProfile = z.infer<typeof CProfile>;

/**
 * One X3 result, restricted to the user's 4.2 list (위 열거 정보 외 → 반환 불필요, AAA_SEARCH_CONTRACT §3.1): search metadata
 * (rank, score, block cosines, path, ladder), the 9 `details`, the `group` (차종·세대 | 하위군 | 클러스터), the
 * values of the requested keys only (`c_profile` in class mode or with a class in scope, `options` for the
 * requested codes, `accident` with an accident filter), `checks` per X2 filter, `vis` (the vehicle identifier, Q34)
 * and - beyond the list, internal only - `lot_key` (the listing reference: price, X5, VIN-less lots) and `price` (the
 * offer rule needs it). Anything else a sender adds is dropped.
 */
export const SearchResult = z.object({
  rank: z.number().int().positive(),
  lot_key: z.string(),
  /** VIS = VIN positions 10-17 (PRD §3 D15, Q34); null = the lot has no VIN - never the plate number. */
  vis: Vis.nullable().default(null),
  score: z.number(),
  rrf_score: z.number().optional(),
  block_cos: z.record(z.string(), z.number()),
  blocks_used: z.array(BlockId),
  path: NodePath,
  ladder: z.enum(["I", "D", "W", "all"]),
  matched_chunks: z.array(z.string()),
  t_centroid_cos: z.record(z.string(), z.number()).optional(),
  details: VehicleDetails,
  /** Required of AUTO AUCTION ANALYSIS by the contract; when null the CRM recomputes levels 1-2. */
  group: GroupInfo.nullable(),
  /** The C 블록 정규화 값 (CProfile: the six fields and body_config) - class mode or a class in scope. */
  c_profile: CProfile.optional(),
  /**
   * The requested option codes only, from the encoder's `o_final`: `coverage` = the lot has an option list;
   * `present` observed, `imputed` set from the spec dictionary (never counted as present).
   */
  options: z.object({ coverage: z.boolean(), present: z.array(OptionCode), imputed: z.array(OptionCode).default([]) }).optional(),
  accident: AccidentJudgment.optional(),
  /** Per X2 hard key: what the search side decided (FAIL lots never come back). */
  checks: z.partialRecord(CheckKey, FilterCheck),
  price: LotPrice,
});
export type SearchResult = z.infer<typeof SearchResult>;

/** The stages of process 4.1 for one request (`return.process_trace`). */
export const ProcessTrace = z.object({
  mode: SearchMode,
  /** Stage 1 chain: V (VIN W > D > I), G (제조사 > 차종 > 세대 for VIN-less lots) or both. */
  chain: z.enum(["V", "G", "mixed"]),
  stage1: z.array(z.object({ layer: z.enum(["W", "D", "I"]), node: z.string(), label: z.string().optional(), cos: z.number().nullable(), n: z.number().int().nonnegative() })),
  stage2: z.array(z.object({ c_node: z.string(), codes: z.record(z.string(), z.array(z.string())), s_c: z.number().nullable(), n: z.number().int().nonnegative() })),
  ladder: z.enum(["I", "D", "W", "all"]),
  candidates: z.number().int().nonnegative(),
  /** Spec mode: the lot-form sentence of the request and its raw N values. */
  spec: z.object({ sentence: z.string(), n: z.record(z.string(), z.number()) }).optional(),
  /** Anything (random): the seed of the draw. */
  seed: z.string().optional(),
});
export type ProcessTrace = z.infer<typeof ProcessTrace>;

export const WarningCode = z.enum(["EMBEDDER_FINGERPRINT_DIFF", "CODEBOOK_VERSION_DIFF", "ENCODER_VERSION_DIFF", "UNKNOWN_CODE"]);
export type WarningCode = z.infer<typeof WarningCode>;
/**
 * X3 error codes (`search.text.error.v1`). INVALID_REQUEST (D18): a decodable X2 that fails the contract (schema,
 * schema_version, payload_sha256) - answered at once so the CRM does not wait for its timeout.
 */
export const ErrorCode = z.enum(["NO_ROUTE", "INVALID_T_BLOCK", "INVALID_REQUEST", "EXPIRED", "EMPTY_AFTER_FILTER", "UNAVAILABLE"]);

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
  /** Free-form search diagnostics; `process` = the stages of process 4.1 when `return.process_trace` asked for them. */
  diagnostics: z.looseObject({ process: ProcessTrace.optional() }).default({}),
});
export type SearchResponse = z.infer<typeof SearchResponse>;

export const SearchError = z.object({
  request_id: z.string(),
  status: z.number().int(),
  code: ErrorCode,
  detail: z.string().optional(),
});

/**
 * X4 - the dispatch: the message `body` is what leaves for the customer; `items` hold, per car in the body's order, the
 * 9 vehicle details, the group labels (차종·세대, the 하위군 when the body prints it, an owner-set cluster label) and
 * the offer price - no date or internal price. `lot_key` is the CRM's internal join key (it encodes the auction house,
 * round and entry) and is never put in the body. `vis` is the stock number (재고번호 = VIS, Q34) the body prints for
 * G9's own stock (won / purchased) only; null for an auction lot before purchase or a car without a VIN.
 */
export const DispatchMessage = z.object({
  dispatch_id: z.string(),
  inquiry_id: z.string().nullable(),
  channel: z.string(),
  recipient_ids: z.array(z.string()).min(1),
  subject: z.string(),
  body: z.string(),
  items: z.array(
    z.object({
      lot_key: z.string(),
      vis: Vis.nullable().default(null),
      details: VehicleDetails,
      group: z.object({ node_label: z.string(), sub_label: z.string().nullable(), cluster_label: z.string().nullable() }),
      offer_price: z.number().nullable(),
      currency: z.string(),
    }),
  ),
});
export type DispatchMessage = z.infer<typeof DispatchMessage>;

/** X5 - read-only lot / node lookup: POST /x5/lots on the AAA VM's internal address, Google ID token (§3 R6 · D18). */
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
export type LotLookupRequest = z.infer<typeof LotLookupRequest>;
export type LotLookupItem = z.infer<typeof LotLookupItem>;
export type LotLookupResponse = z.infer<typeof LotLookupResponse>;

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

/**
 * vector.control bodies (topic exchange on /vector, PRD §3 R3 · D18). The routing key is the event name, optionally
 * followed by the release id (`release.activated.vr-6.0.0-e1`); `manifest.published` carries a `ReleaseManifest`.
 * AUTO AUCTION ANALYSIS publishes `release.activated` when a release starts answering X2 and again every 10 minutes,
 * so a CRM that (re)connects learns the active release without a durable queue.
 */
export const SpaceReadyEvent = z.looseObject({
  release_id: z.string().min(1),
  space_id: z.string().min(1),
  at: z.iso.datetime({ offset: true }),
  /** Lots with a vector in the space. */
  lots: z.number().int().nonnegative().optional(),
});
export type SpaceReadyEvent = z.infer<typeof SpaceReadyEvent>;
export const ReleaseActivatedEvent = z.looseObject({
  release_id: z.string().min(1),
  at: z.iso.datetime({ offset: true }),
  /** = search.text.<release_id>, the interactive lane's binding key (the batch lane adds `.batch`). */
  routing_key: z.string().min(1),
  previous_release_id: z.string().nullable().optional(),
});
export type ReleaseActivatedEvent = z.infer<typeof ReleaseActivatedEvent>;

/**
 * 회차 상태 알림 (AAA_SEARCH_CONTRACT 1.2 §8.4): `auction.round.<state>.<source>` on vector.control when AUTO AUCTION
 * ANALYSIS recognizes a round's 경매 개시 (`open`) or 경매 종료 (`closed`), and again every 10 minutes for the rounds of
 * the day. `basis` says how: `observed` = the site showed it (a lot in progress or a result, KOLON auc/status),
 * `announced` = the announced time passed, `default` = the site's usual time passed (none announced). No lot data.
 */
export const AuctionRoundEvent = z.looseObject({
  source: z.enum(["kcar", "glovis", "kolon"]),
  round_code: z.string().min(1).max(64),
  round_label: z.string().max(80).nullable().optional(),
  auction_date: z.iso.date(),
  state: RoundState,
  starts_at: z.iso.datetime({ offset: true }).nullable(),
  ends_at: z.iso.datetime({ offset: true }).nullable(),
  at: z.iso.datetime({ offset: true }),
  basis: z.enum(["observed", "announced", "default"]),
});
export type AuctionRoundEvent = z.infer<typeof AuctionRoundEvent>;
