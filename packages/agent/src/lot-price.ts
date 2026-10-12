/**
 * X3 price fields -> lot state and offer price (PRD §3 D4 rules, §8.7 fields).
 *
 * Interim rule while the enc-2.1.0 collector has no own-win flag and no transaction
 * kind (PRD §3 D8, Q22 ④): a hammered lot whose `won_by_us` is unknown is not offered
 * (it may be someone else's win, which D4 never offers), and neither is a lot with a
 * transaction price of unknown kind. The rules switch on by themselves once the
 * collector fills the fields.
 */
import type { AgentConfig, AuctionResult, LotPrice } from "@crm/contracts";
import { listingStateOf, roundStateAt, type ListingClock } from "./listing.js";
import { markUp } from "./pricing.js";

export { normalizeResult, type NormalizedResult } from "./listing.js";

const MANWON = 10_000;

/**
 * Why a lot is not offered. IN_AUCTION and PASSED_CLOSED are the 출품 창 of PRD §3 D19: a lot with no result is not
 * offered once its round has opened (Q67), and a passed lot only until its auction closes (Q68).
 */
export type NotOfferedReason =
  | "WON_BY_US_UNKNOWN"
  | "TRANSACTION_KIND_UNKNOWN"
  | "NO_APPLIED_PRICE"
  | "CANCELLED"
  | "NEVER_OFFERED"
  | "RESULT_UNKNOWN"
  | "IN_AUCTION"
  | "PASSED_CLOSED";

export interface LotOfferBasis {
  /** Lot state in D4 terms; null when it cannot be decided yet. */
  auction_result: AuctionResult | null;
  /** 적용 가격 in KRW; null = not an offer target. */
  applied_price: number | null;
  reason: NotOfferedReason | null;
}

const krw = (manwon: number | null): number | null => (manwon === null ? null : manwon * MANWON);
const target = (auction_result: AuctionResult, applied: number | null): LotOfferBasis =>
  applied === null ? { auction_result, applied_price: null, reason: "NO_APPLIED_PRICE" } : { auction_result, applied_price: applied, reason: null };
const notOffered = (reason: NotOfferedReason, auction_result: AuctionResult | null = null): LotOfferBasis => ({ auction_result, applied_price: null, reason });

/**
 * The lot state and 적용 가격 of an X3 / X5 price. With a clock (live searches) the 출품 창 applies too: a lot with no
 * result only while its round is scheduled, a passed lot only until its round closes - and not when nothing tells
 * its auction day. Without one (trial, other methods) the state alone decides.
 */
export function classifyLotPrice(p: LotPrice, t?: ListingClock | null): LotOfferBasis {
  if (p.status === "낙찰가") {
    if (p.won_by_us === true) return target("won", krw(p.hammer_manwon));
    if (p.won_by_us === false) return notOffered("NEVER_OFFERED", "sold_other");
    return notOffered("WON_BY_US_UNKNOWN");
  }
  if (p.status === "실거래가") {
    if (p.transaction_kind === "매입") return target("purchased", krw(p.transaction_manwon));
    if (p.transaction_kind === "판매") return notOffered("NEVER_OFFERED", "sold");
    return notOffered("TRANSACTION_KIND_UNKNOWN");
  }
  // 거래 가격 없음
  const state = listingStateOf(p);
  switch (state) {
    case "sold":
    case "sold_negotiated":
      // hammered (낙찰 · 상담체결) with no price in the X3: not in yet, or KOLON keeps it undisclosed
      if (p.won_by_us === true) return target("won", krw(p.hammer_manwon));
      if (p.won_by_us === false) return notOffered("NEVER_OFFERED", "sold_other");
      return notOffered("WON_BY_US_UNKNOWN");
    case "cancelled":
    case "withdrawn":
      return notOffered("CANCELLED");
    case "unknown":
      return notOffered("RESULT_UNKNOWN");
    case "passed": {
      const round = t ? roundStateAt(p, t) : null;
      if (round && (round.state === null || round.state === "closed")) return notOffered("PASSED_CLOSED", "passed");
      return target("passed", krw(p.hope_manwon));
    }
    case "in_auction":
      return notOffered("IN_AUCTION");
    case "upcoming": {
      const round = t ? roundStateAt(p, t) : null;
      if (round?.state === "open") return notOffered("IN_AUCTION");
      if (round?.state === "closed") return notOffered("RESULT_UNKNOWN");
      return target("upcoming", krw(p.estimate_manwon));
    }
  }
}

/** 제시 가격 of an X3 lot (KRW, rounded up per config), or null with the reason it is not offered. */
export function offerPriceForLot(p: LotPrice, cfg: Pick<AgentConfig, "offer_markup" | "offer_price_round">, t?: ListingClock | null): { offer_price: number | null } & LotOfferBasis {
  const basis = classifyLotPrice(p, t);
  return { ...basis, offer_price: basis.applied_price === null ? null : markUp(basis.applied_price, "KRW", cfg) };
}

/** G9's own stock (PRD §3 D4): a lot G9 won at auction or bought outside one. */
export const isOwnStock = (result: AuctionResult | null | undefined): boolean => result === "won" || result === "purchased";

/**
 * 재고번호 (PRD §3 D15, Q34): G9's own stock is numbered by its VIS; null for an auction lot before purchase (a customer
 * with auction access could find the lot by it and go around G9) or a car without a VIN.
 */
export function stockNumber(v: { auction_result: AuctionResult; vis?: string | null }): string | null {
  return isOwnStock(v.auction_result) ? v.vis ?? null : null;
}
