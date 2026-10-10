/**
 * Agent configuration. The admin screen and every reader validate against the same
 * schema; METHOD 1-4 settings follow PRD §3 R6 (v6 inputs).
 */
import { z } from "zod";

/** Allowed range of the offer markup (제시용 가산 비율, PRD §3 D4). */
export const OFFER_MARKUP_MIN = 1.0;
export const OFFER_MARKUP_MAX = 3.0;

/** Settings owned by the admin screen; agents read them from storage before pricing. */
export const ADMIN_SETTINGS = ["offer_markup", "fx_rates"] as const;

/** Customer quotes: KRW is the base; USD and EUR are conversions (PRD Q24, §3 D11). */
export const QUOTE_CURRENCIES = ["KRW", "USD", "EUR"] as const;
export type QuoteCurrency = (typeof QUOTE_CURRENCIES)[number];
/** Admin-editable FX rates (KRW per 1 unit) and their sanity range. */
export const FX_EDITABLE = ["USD", "EUR"] as const;
export const FX_RATE_MIN = 100;
export const FX_RATE_MAX = 10_000;

export const AgentConfig = z.object({
  // METHOD 1 - profiling and customer clusters (PRD §3 R6)
  customer_k: z.number().int().positive().nullable().default(null),
  k_min: z.number().int().positive().default(2),
  k_max: z.number().int().positive().default(8),
  seed: z.number().int().default(42),
  recency_half_life_days: z.number().nonnegative().default(90),
  inquiry_weight: z.number().default(1.0),
  purchase_weight: z.number().default(2.5),
  /** Weight of the customer block next to the weighted 576 preference when clustering customers. */
  customer_block_weight: z.number().nonnegative().default(0.5),
  /** Weight profile of the weighted space used for customer clusters and matching. */
  weight_profile: z.enum(["search", "value", "condition", "buyer_text"]).default("search"),
  // METHOD 2 - matching
  affinity_lambda: z.number().default(0.5),
  // METHOD 3 - targeting
  profile_blend: z.number().min(0).max(1).default(0.3),
  /** X2 asks for top_vehicles × this many results, so the CRM's own checks still leave enough. */
  search_k_factor: z.number().int().positive().default(3),
  broadcast_to_cluster: z.boolean().default(true),
  broadcast_min_similarity: z.number().default(0.5),
  max_broadcast_recipients: z.number().int().positive().default(20),
  /** Channel keys with a registered adapter (PRD FR-1.5); anything else goes to the sales queue. */
  channels: z.array(z.string()).default(["whatsapp", "messenger", "instagram", "webform"]),
  /** Free-form messages only inside this window after the customer's last message (FR-6.10). */
  channel_window_hours: z.number().positive().default(24),
  // METHOD 4 - feedback
  feedback_lr: z.number().default(0.2),
  affinity_beta: z.number().min(0).max(1).default(0.3),
  recluster_new_lot_threshold: z.number().int().positive().default(50),
  recluster_feedback_threshold: z.number().int().positive().default(100),
  // Vector Book (주요 메서드 1·2)
  book_group_min_similarity: z.number().default(0.6),
  book_group_min_blocks: z.number().int().positive().default(2),
  book_group_max_blocks: z.number().int().positive().default(20),
  book_representatives: z.number().int().positive().default(3),
  /** Converted CRM inputs (Q blocks) kept in the book. */
  book_max_q_blocks: z.number().int().positive().default(1000),
  budget_tolerance: z.number().default(0.1),
  year_tolerance: z.number().int().default(1),
  mileage_tolerance: z.number().default(0.15),
  top_vehicles: z.number().int().default(10),
  dispatch_relaxed: z.boolean().default(false),
  /** 제시 가격 = 적용 가격 × 제시용 가산 비율 (start / hammer prices are never sent). */
  offer_markup: z.number().min(OFFER_MARKUP_MIN).max(OFFER_MARKUP_MAX).default(1.25),
  /** Round the offer price up to this unit per currency. */
  offer_price_round: z.record(z.string(), z.number().positive()).default({ KRW: 10_000 }),
  /** Round a USD / EUR conversion of a KRW offer price up to this unit (PRD Q24). */
  quote_price_round: z.record(z.string(), z.number().positive()).default({ USD: 10, EUR: 10 }),
  currency: z.string().default("KRW"),
  /** Units of KRW per 1 unit of currency (inquiry budgets are converted to the vehicle currency). */
  fx_rates: z
    .record(z.string(), z.number().positive())
    .default({ KRW: 1.0, USD: 1350.0, EUR: 1480.0, JPY: 9.0, AED: 367.0, RUB: 14.0, CNY: 190.0 }),
  use_llm: z.boolean().default(false),
  llm_model: z.string().default("claude-opus-5-5"),
  llm_api_key_env: z.string().default("ANTHROPIC_API_KEY"),
  /** Pinned key fingerprint (`crm llm-pin`); Claude parsing stays off without it (PRD Q3). */
  llm_api_key_sha256: z.string().nullable().default(null),
});
export type AgentConfig = z.infer<typeof AgentConfig>;
export type AgentConfigInput = z.input<typeof AgentConfig>;

export function defaultConfig(overrides: AgentConfigInput = {}): AgentConfig {
  return AgentConfig.parse(overrides);
}
