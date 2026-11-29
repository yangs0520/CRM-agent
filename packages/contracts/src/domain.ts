/**
 * Domain records shared by the CRM and AUTO AUCTION ANALYSIS.
 *
 * Field names stay snake_case so the JSON matches the PRD contracts and the sample
 * workspace (data/sample) byte for byte.
 * Timestamps are ISO-8601 strings and date-only values stay "YYYY-MM-DD"
 * strings, so no value shifts across time zones (PRD §3 R7).
 */
import { z } from "zod";

export const Outcome = z.enum(["sent", "opened", "replied", "quoted", "purchased", "rejected", "ignored"]);
export type Outcome = z.infer<typeof Outcome>;

/** Score each outcome contributes to the feedback loop (-1 .. +1). */
export const OUTCOME_SCORES: Readonly<Record<Outcome, number>> = {
  sent: 0.0,
  opened: 0.1,
  replied: 0.4,
  quoted: 0.6,
  purchased: 1.0,
  ignored: -0.2,
  rejected: -0.6,
};

const isoDateTime = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();

export const Customer = z.object({
  customer_id: z.string(),
  name: z.string(),
  company: z.string().nullable().default(null),
  country: z.string().nullable().default(null),
  email: z.string().nullable().default(null),
  phone: z.string().nullable().default(null),
  /** Preferred outbound channel: any MCP/MQ-capable communication object (PRD §3 D6). */
  channel: z.string().default("whatsapp"),
  language: z.string().default("en"),
  /** Currency of this customer's quotes: KRW (base), USD or EUR (PRD Q24); null = from the inquiry, else KRW. */
  quote_currency: z.enum(["KRW", "USD", "EUR"]).nullable().default(null),
  tier: z.string().nullable().default(null),
  created_at: isoDateTime.nullable().default(null),
  notes: z.string().nullable().default(null),
});
export type Customer = z.infer<typeof Customer>;
export type CustomerInput = z.input<typeof Customer>;

/** 경매 전 | 자사 낙찰 | 유찰 | 타인 낙찰 | 자사 매입 (outside an auction) | 판매 완료 (PRD §3 D4). */
export const AuctionResult = z.enum(["upcoming", "won", "passed", "sold_other", "purchased", "sold"]);
export type AuctionResult = z.infer<typeof AuctionResult>;

export const VehicleStatus = z.enum(["available", "reserved", "sold", "withdrawn"]);

/**
 * VIS (PRD §3 D15, Q34): VIN positions 10-17 - the 8 characters of the VIN alphabet (upper case, no I, O or Q) that
 * identify the vehicle between the CRM and AUTO AUCTION ANALYSIS and number G9's own stock (재고번호). Never the
 * plate number; a lot without a VIN has none (null). VIS never goes into a vector, an X2 request, a Claude request
 * body, a log line or a document chunk.
 */
export const VIS_RE = /^[A-HJ-NPR-Z0-9]{8}$/;
export const Vis = z.string().regex(VIS_RE, "VIS = VIN positions 10-17: 8 characters A-Z / 0-9 without I, O, Q");
export type Vis = z.infer<typeof Vis>;

/** A typed-in VIS (spaces and hyphens dropped, upper-cased) when it is one, else null; a whole VIN gives its positions 10-17. */
export function normalizeVis(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const s = x.replace(/[\s-]+/g, "").toUpperCase();
  const vis = s.length === 17 && /^[A-HJ-NPR-Z0-9]{17}$/.test(s) ? s.slice(9) : s;
  return VIS_RE.test(vis) ? vis : null;
}

/**
 * One auction lot as the CRM sees it. In production these come from
 * AUTO AUCTION ANALYSIS (X3 / X5); `lot_key`, `node_ids` and `release_id`
 * tie the record to the VECTORBOOK v6 space (PRD §3 R6).
 */
export const Vehicle = z.object({
  vehicle_id: z.string(),
  make: z.string(),
  model: z.string(),
  year: z.number().int(),
  mileage_km: z.number(),
  /** 예측 낙찰가 - internal working price; the applied price before the auction. */
  price: z.number(),
  currency: z.string().default("KRW"),
  start_price: z.number().nullable().default(null),
  hammer_price: z.number().nullable().default(null),
  reserve_price: z.number().nullable().default(null),
  transaction_price: z.number().nullable().default(null),
  auction_result: AuctionResult.default("upcoming"),
  fuel: z.string().nullable().default(null),
  transmission: z.string().nullable().default(null),
  body_type: z.string().nullable().default(null),
  displacement_cc: z.number().nullable().default(null),
  color: z.string().nullable().default(null),
  drive: z.string().nullable().default(null),
  grade: z.string().nullable().default(null),
  auction_house: z.string().nullable().default(null),
  lot_no: z.string().nullable().default(null),
  auction_date: isoDate.nullable().default(null),
  status: VehicleStatus.default("available"),
  tags: z.array(z.string()).default([]),
  cluster_id: z.number().int().nullable().default(null),
  /**
   * VIS (VIN 10-17, Q34): the vehicle identifier from X3; for G9's own stock (won / purchased) it is the stock number
   * (재고번호, lot-price.ts stockNumber). null = no VIN; absent on rows stored before it.
   */
  vis: Vis.nullable().optional(),
  /** VECTORBOOK v6 identifiers (PRD §3 R6) - optional until the X5 lookup is wired; `lot_key` is the internal listing reference. */
  lot_key: z.string().nullable().optional(),
  node_ids: z
    .object({ w: z.string(), d: z.string(), i: z.string(), c: z.string(), o: z.string() })
    .partial()
    .nullable()
    .optional(),
  release_id: z.string().nullable().optional(),
  // the 9 vehicle details and the AAA group of X3 (schema version 2): optional, filled from search results
  /** 최초등록일, YYYY-MM or YYYY-MM-DD. */
  first_registration: z.string().nullable().optional(),
  seats: z.number().int().nullable().optional(),
  seats_source: z.enum(["spec", "subgroup"]).nullable().optional(),
  /** The collector's 세대 and 세부등급 names. */
  generation: z.string().nullable().optional(),
  trim: z.string().nullable().optional(),
  /** Codebook color4 group. */
  color_group: z.string().nullable().optional(),
  transmission_label: z.string().nullable().optional(),
  /**
   * 차종·세대 > 하위군 > 클러스터 of the lot (X3 `group`): stable keys and labels only. `source` crm-recompute =
   * the CRM rebuilt the first two levels; cluster ids are AAA cluster-group ids (names stay internal).
   */
  group: z
    .object({
      node_key: z.string(),
      node_label: z.string(),
      sub_key: z.string().nullable(),
      sub_label: z.string().nullable(),
      cluster_ids: z.array(z.number().int()).default([]),
      source: z.enum(["aaa", "crm-recompute"]),
    })
    .nullable()
    .optional(),
});
export type Vehicle = z.infer<typeof Vehicle>;
export type VehicleInput = z.input<typeof Vehicle>;

/** Colour groups of the codebook C field `color4` (흰색·진주 | 검정 | 회색·은색 | 유채색·기타). */
export const COLOR_GROUPS = ["CG_WHITE", "CG_BLACK", "CG_GRAYSILVER", "CG_CHROMATIC"] as const;
export const ColorGroup = z.enum(COLOR_GROUPS);
export type ColorGroup = z.infer<typeof ColorGroup>;

/** How hard a colour or option wish is: `must` ("만", "only", "필수") is a filter, `prefer` a soft score. */
export const Need = z.enum(["must", "prefer"]);
export type Need = z.infer<typeof Need>;

/** A codebook option code (O block, `vector.option_block_layout`), e.g. OP_SUNROOF. */
export const OptionCode = z.string().regex(/^OP_[A-Z0-9_]+$/);

/**
 * Buyer accident conditions: the user's 외판·골격 판정 keys (AAA_SEARCH_CONTRACT §4.4) - 무사고 = 판정 값 전무
 * (`no_judgment`), 외판 n판 도장 이하 / 미만 (`paint_max` with `n` and `op`; n 0 = 도장 이력 없음), 차대·골격 사고
 * 있음 (`frame_accident`) / 없음 (`frame_clean`, 법정 무사고), or any accident history (`any`).
 */
export const ACCIDENT_POLICIES = ["any", "no_judgment", "paint_max", "frame_accident", "frame_clean"] as const;
/**
 * Policies stored before the user's keys (inquiries, eval sets), read as the key they now mean: 무사고 -> no_judgment,
 * 완전무사고 / 무도장 (`no_paint`, v1.8: grade < 2 - no paint and no exchange either) -> no_judgment, 외판 n판 -> paint_max
 * n (외판 n판 도장, Q32), 법정 무사고 / 단순교환 OK -> frame_clean; 외판 교환 n판 is no key (the paint count leaves
 * exchanges out): any, its count dropped. `no_paint` is not paint_max 0: 외판 0판 도장 lets an exchange pass (Q32).
 */
export const LEGACY_ACCIDENT_POLICIES = {
  no_accident: "no_judgment",
  no_paint: "no_judgment",
  panels_max: "paint_max",
  exchange_max: "any",
  legal_no_accident: "frame_clean",
} as const satisfies Record<string, (typeof ACCIDENT_POLICIES)[number]>;
type LegacyAccidentPolicy = keyof typeof LEGACY_ACCIDENT_POLICIES;
const isLegacyPolicy = (p: string): p is LegacyAccidentPolicy => Object.hasOwn(LEGACY_ACCIDENT_POLICIES, p);
const POLICY_INPUTS = [...ACCIDENT_POLICIES, "no_accident", "no_paint", "panels_max", "exchange_max", "legal_no_accident"] as const satisfies ReadonlyArray<
  (typeof ACCIDENT_POLICIES)[number] | LegacyAccidentPolicy
>;
/** An accident key; a legacy policy name is accepted and read as its key. */
export const AccidentPolicy = z.enum(POLICY_INPUTS).transform((p): (typeof ACCIDENT_POLICIES)[number] => (isLegacyPolicy(p) ? LEGACY_ACCIDENT_POLICIES[p] : p));
export type AccidentPolicy = z.output<typeof AccidentPolicy>;

export const ColorWish = z.object({ group: ColorGroup, need: Need, term: z.string() });
export type ColorWish = z.infer<typeof ColorWish>;
/** One option requirement: any of the codes satisfies it ("썬루프" = sunroof or panorama); the first is the one named. */
export const OptionWish = z.object({ any_of: z.array(OptionCode).min(1), need: Need, term: z.string() });
export type OptionWish = z.infer<typeof OptionWish>;
const SeatCount = z.number().int().min(2).max(45);
export const SeatsWish = z.object({ values: z.array(SeatCount).optional(), min: SeatCount.optional(), max: SeatCount.optional() });
export type SeatsWish = z.infer<typeof SeatsWish>;
export const AccidentWish = z
  .object({
    policy: z.enum(POLICY_INPUTS),
    /** Panel count of paint_max (legacy panels_max keeps its count). */
    n: z.number().int().min(0).max(14).optional(),
    /** paint_max: "이하" (le, the default when absent) or "미만" (lt = n - 1). */
    op: z.enum(["le", "lt"]).optional(),
    /** paint_max: the trade phrase "무사고 도장 n판" - no exchange and no 골격 사고 either. */
    strict: z.boolean().optional(),
    /** paint_max: 차대·골격 사고 없음 stated next to the count ("골격 무사고 도장 2판") - no 골격 사고 either. */
    frame_clean: z.boolean().optional(),
    /** "침수 없는 차", "no flood": the codebook preference 침수 이력 없음. */
    flood_free: z.boolean().optional(),
    term: z.string(),
  })
  .transform(({ policy, ...rest }): AccidentWishOut => {
    if (!isLegacyPolicy(policy)) return { policy, ...rest };
    const key = LEGACY_ACCIDENT_POLICIES[policy];
    // only panels_max keeps its count; exchange_max (-> any) and no_paint (-> no_judgment) drop theirs
    return key === "paint_max" ? { policy: key, ...rest } : { policy: key, term: rest.term, ...(rest.flood_free ? { flood_free: true } : {}) };
  });
interface AccidentWishOut {
  policy: (typeof ACCIDENT_POLICIES)[number];
  n?: number;
  op?: "le" | "lt";
  strict?: boolean;
  frame_clean?: boolean;
  flood_free?: boolean;
  term: string;
}
export type AccidentWish = z.infer<typeof AccidentWish>;

/**
 * One requested generation (차종·세대 scope, AAA_SEARCH_CONTRACT §2.3): `stems` are the collector's
 * `제조사|차종|세대` strings of the generation (every phase and fuel variant), matched on the lot's 차종·세대 node
 * key with the collector's `nkey` rules; `codes` the public generation codes the inquiry named (MQ4, IG); `years`
 * the approximate span [start, end] (end null = current), used only for a lot whose 세대 is unknown; `ambiguous`
 * = the name fits several generations and no year settled it (the stems are their union, the approver is told).
 * A family without a generation entry stays "all generations".
 */
export const GenerationScope = z.object({
  family: z.string(),
  stems: z.array(z.string()).default([]),
  codes: z.array(z.string()).default([]),
  years: z.tuple([z.number().int(), z.number().int().nullable()]).nullable().default(null),
  term: z.string(),
  ambiguous: z.boolean().default(false),
});
export type GenerationScope = z.infer<typeof GenerationScope>;

export const Inquiry = z.object({
  inquiry_id: z.string(),
  customer_id: z.string(),
  created_at: isoDateTime,
  makes: z.array(z.string()).default([]),
  models: z.array(z.string()).default([]),
  year_min: z.number().int().nullable().default(null),
  year_max: z.number().int().nullable().default(null),
  budget_min: z.number().nullable().default(null),
  budget_max: z.number().nullable().default(null),
  currency: z.string().default("KRW"),
  mileage_max: z.number().nullable().default(null),
  fuels: z.array(z.string()).default([]),
  transmissions: z.array(z.string()).default([]),
  body_types: z.array(z.string()).default([]),
  quantity: z.number().int().default(1),
  destination_country: z.string().nullable().default(null),
  text: z.string().nullable().default(null),
  source: z.string().default("manual"),
  status: z.enum(["new", "processed", "closed"]).default("new"),
  // structured conditions (R3, encoding-design §6.5): optional with no default - absent unless the text says so
  colors: z.array(ColorWish).optional(),
  colors_excluded: z.array(ColorGroup).optional(),
  options: z.array(OptionWish).optional(),
  seats: SeatsWish.optional(),
  accident: AccidentWish.optional(),
  /**
   * Model names the inquiry names after a make that no model alias or code resolves (R4, lower-cased):
   * optional with no default - set only when found. Any name makes the inquiry MODEL_UNRESOLVED.
   */
  models_unresolved: z.array(z.string()).optional(),
  // the AAA hierarchy keys (AAA_SEARCH_CONTRACT §2): optional with no default - set only when the text names them
  /** Requested generations (차종·세대 scope), e.g. "쏘렌토 MQ4". */
  generations: z.array(GenerationScope).optional(),
  /**
   * Generation words the generation table cannot resolve ("1세대 카니발", "카니발 KA5"), lower-cased: like an
   * unresolved model name they make the inquiry MODEL_UNRESOLVED instead of widening the scope to the whole family.
   */
  generations_unresolved: z.array(z.string()).optional(),
  /** 신형 / 구형: a soft tie-break toward the newest or oldest generation in scope. */
  generation_pref: z.enum(["newer", "older"]).optional(),
  /** 아무거나 / any car: no vehicle named. */
  intent: z.enum(["anything"]).optional(),
  displacement_cc: z.number().int().positive().optional(),
  /** 최초등록, YYYY-MM. */
  first_registration: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  /** The 9 vehicle details as given by a form (spec mode); free text leaves it absent. */
  spec: z
    .object({
      maker: z.string().nullable().default(null),
      name: z.string().nullable().default(null),
      first_registration: z.string().nullable().default(null),
      year: z.number().int().nullable().default(null),
      km: z.number().nonnegative().nullable().default(null),
      color: z.string().nullable().default(null),
      fuel: z.string().nullable().default(null),
      cc: z.number().int().positive().nullable().default(null),
      transmission: z.string().nullable().default(null),
      seats: z.number().int().min(2).max(45).nullable().default(null),
    })
    .optional(),
  /** 국산 / 수입: soft C manufacturer_tier groups. */
  tiers: z.array(z.enum(["domestic", "import"])).optional(),
});
export type Inquiry = z.infer<typeof Inquiry>;
export type InquiryInput = z.input<typeof Inquiry>;

export const Purchase = z.object({
  purchase_id: z.string(),
  customer_id: z.string(),
  vehicle_id: z.string(),
  price: z.number(),
  purchased_at: isoDateTime,
  /** VECTORBOOK v6 lot this purchase is about (PRD §10). */
  lot_key: z.string().nullable().default(null),
});
export type Purchase = z.infer<typeof Purchase>;
export type PurchaseInput = z.input<typeof Purchase>;

export const FeedbackEvent = z.object({
  event_id: z.string(),
  customer_id: z.string(),
  outcome: Outcome,
  vehicle_id: z.string().nullable().default(null),
  inquiry_id: z.string().nullable().default(null),
  dispatch_id: z.string().nullable().default(null),
  score: z.number().min(-1).max(1).nullable().default(null),
  note: z.string().nullable().default(null),
  created_at: isoDateTime,
  /** VECTORBOOK v6 lot the outcome is about (PRD §10 METHOD 4). */
  lot_key: z.string().nullable().default(null),
});
export type FeedbackEvent = z.infer<typeof FeedbackEvent>;
export type FeedbackEventInput = z.input<typeof FeedbackEvent>;

export function effectiveScore(e: Pick<FeedbackEvent, "outcome" | "score">): number {
  if (e.score !== null && e.score !== undefined) return Math.max(-1, Math.min(1, e.score));
  return OUTCOME_SCORES[e.outcome];
}
