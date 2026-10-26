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
 * Why a lot is not offered. PASSED_CLOSED is the 출품 창 of PRD §3 D19: a passed lot is offered only until its round
 * closes (Q68 - 회차 마감 = 경매 종료). IN_AUCTION was its other half until kit 0.12.8 - a lot with no result was not
 * offered once its round had opened (Q67); since 0.12.9 (owner 2026-10-26, Q168) such a lot is offered at its 예측
 * 낙찰가, so classifyLotPrice no longer gives it - it stays for the searches stored before (their 제외 rows).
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
 * result until its round closes - scheduled or, since kit 0.12.9 (Q168), in progress - and a passed lot only until its
 * round closes, not when nothing tells its auction day. Without one (trial, other methods) the state alone decides.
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
    case "upcoming": {
      // 경매 전 and - kit 0.12.9, owner 2026-10-26 (Q168, Q67 reversed) - 진행 중 alike: the 예측 낙찰가 (× offer_markup),
      // AAA's word or the clock's open round; nothing tells whether it sells before the offer is approved (Q66). A round
      // the clock has closed with no result in is not offered (a result not in yet).
      const round = t ? roundStateAt(p, t) : null;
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
