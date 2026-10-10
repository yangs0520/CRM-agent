/**
 * Offer price (제시 가격, PRD §3 D4): applied price × offer markup, rounded up to the
 * currency unit so the markup never drops below the setting. The only price a
 * customer ever sees, and the price budgets are matched against (Q15).
 */
import { QUOTE_CURRENCIES, type AgentConfig, type Customer, type Inquiry, type QuoteCurrency, type Vehicle } from "@crm/contracts";
import { convert } from "./money.js";

/** 적용 가격: 자사 낙찰 = 낙찰가, 경매 전 = 예측 낙찰가, 유찰 = 희망가, 자사 매입 = 매입가; others none. */
export function appliedPrice(v: Pick<Vehicle, "auction_result" | "price" | "hammer_price" | "reserve_price" | "transaction_price">): number | null {
  switch (v.auction_result) {
    case "won":
      return v.hammer_price;
    case "upcoming":
      return v.price;
    case "passed":
      return v.reserve_price;
    case "purchased":
      return v.transaction_price;
    default:
      return null; // sold_other (won by someone else) and sold are never offered
  }
}

export function markUp(amount: number, currency: string, cfg: Pick<AgentConfig, "offer_markup" | "offer_price_round">): number {
  const step = cfg.offer_price_round[currency.toUpperCase()] ?? 1.0;
  return Math.ceil((amount * cfg.offer_markup) / step - 1e-9) * step;
}

/**
 * Quote currency (PRD Q24): the customer's choice, else the inquiry's currency when it is USD or EUR,
 * else KRW - the base every offer price is computed in.
 */
export function quoteCurrency(customer: Pick<Customer, "quote_currency"> | null | undefined, inquiry: Pick<Inquiry, "currency"> | null | undefined): QuoteCurrency {
  if (customer?.quote_currency) return customer.quote_currency;
  const cur = (inquiry?.currency ?? "").toUpperCase();
  return (QUOTE_CURRENCIES as readonly string[]).includes(cur) ? (cur as QuoteCurrency) : "KRW";
}

/** A KRW offer price in the quote currency, rounded up to that currency's unit (USD / EUR 10 by default). */
export function quotePrice(krw: number, currency: string, cfg: Pick<AgentConfig, "fx_rates" | "quote_price_round">): number {
  const cur = currency.toUpperCase();
  if (cur === "KRW") return krw;
  if (!(cur in cfg.fx_rates)) throw new RangeError(`no FX rate for ${cur}`);
  const step = cfg.quote_price_round[cur] ?? 1;
  return Math.ceil(convert(krw, "KRW", cur, cfg.fx_rates)! / step - 1e-9) * step;
}

/** null means the lot is not an offer target. */
export function offerPrice(v: Vehicle, cfg: Pick<AgentConfig, "offer_markup" | "offer_price_round">): number | null {
  const base = appliedPrice(v);
  return base === null ? null : markUp(base, v.currency, cfg);
}
