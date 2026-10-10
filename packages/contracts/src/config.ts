/**
 * Agent configuration (the subset ported so far). Defaults and bounds match the
 * Python reference (crm_agent/models.py AgentConfig); the admin screen and
 * every reader validate against the same schema.
 */
import { z } from "zod";

/** Allowed range of the offer markup (제시용 가산 비율, PRD §3 D4). */
export const OFFER_MARKUP_MIN = 1.0;
export const OFFER_MARKUP_MAX = 3.0;

/** Settings owned by the admin screen; agents read them from storage before pricing. */
export const ADMIN_SETTINGS = ["offer_markup"] as const;

export const AgentConfig = z.object({
  budget_tolerance: z.number().default(0.1),
  year_tolerance: z.number().int().default(1),
  mileage_tolerance: z.number().default(0.15),
  top_vehicles: z.number().int().default(10),
  dispatch_relaxed: z.boolean().default(false),
  /** 제시 가격 = 적용 가격 × 제시용 가산 비율 (start / hammer prices are never sent). */
  offer_markup: z.number().min(OFFER_MARKUP_MIN).max(OFFER_MARKUP_MAX).default(1.25),
  /** Round the offer price up to this unit per currency. */
  offer_price_round: z.record(z.string(), z.number().positive()).default({ KRW: 10_000 }),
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
