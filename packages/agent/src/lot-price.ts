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
import { markUp } from "./pricing.js";

const MANWON = 10_000;

export type NotOfferedReason = "WON_BY_US_UNKNOWN" | "TRANSACTION_KIND_UNKNOWN" | "NO_APPLIED_PRICE" | "CANCELLED" | "NEVER_OFFERED" | "RESULT_UNKNOWN";

export type NormalizedResult = "낙찰" | "유찰" | "취소" | "미확인";

/**
 * 낙찰/유찰/취소/미확인 from the collector's result label (never from price_status): AAA's canon writes 낙찰 · 상담체결 ·
 * 유찰 · 취소 · 출품취소 · 미확인 (`AAA:vectorbook/canon_archive.js:18`), older files the enum. No label (or a label that
 * says the auction is still ahead) = no result yet; any other label is 미확인, never a lot still to come.
 */
export function normalizeResult(raw: string | null | undefined): { result: NormalizedResult | null; note: string | null } {
  const r = (raw ?? "").trim();
  if (!r || r === "출품 예정" || r === "경매 예정" || r === "LISTED") return { result: null, note: null };
  if (r === "낙찰" || r === "SOLD") return { result: "낙찰", note: null };
  if (r === "상담체결" || r === "후상담 낙찰" || r === "SOLD_NEGOTIATED") return { result: "낙찰", note: "후상담" };
  if (r === "유찰" || r === "UNSOLD") return { result: "유찰", note: null };
  if (r === "취소" || r === "출품취소" || r === "CANCELLED" || r === "WITHDRAWN") return { result: "취소", note: r === "출품취소" || r === "WITHDRAWN" ? "출품취소" : null };
  return { result: "미확인", note: r === "미확인" ? null : r };
}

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

export function classifyLotPrice(p: LotPrice): LotOfferBasis {
  if (p.status === "낙찰가") {
    if (p.won_by_us === true) return target("won", krw(p.hammer_manwon));
    if (p.won_by_us === false) return { auction_result: "sold_other", applied_price: null, reason: "NEVER_OFFERED" };
    return { auction_result: null, applied_price: null, reason: "WON_BY_US_UNKNOWN" };
  }
  if (p.status === "실거래가") {
    if (p.transaction_kind === "매입") return target("purchased", krw(p.transaction_manwon));
    if (p.transaction_kind === "판매") return { auction_result: "sold", applied_price: null, reason: "NEVER_OFFERED" };
    return { auction_result: null, applied_price: null, reason: "TRANSACTION_KIND_UNKNOWN" };
  }
  // 거래 가격 없음
  const { result } = normalizeResult(p.result);
  if (result === "유찰") return target("passed", krw(p.hope_manwon));
  if (result === "취소") return { auction_result: null, applied_price: null, reason: "CANCELLED" };
  if (result === "낙찰") {
    // hammered (낙찰 · 상담체결) with no price in the X3: not in yet, or KOLON keeps it undisclosed
    if (p.won_by_us === true) return target("won", krw(p.hammer_manwon));
    if (p.won_by_us === false) return { auction_result: "sold_other", applied_price: null, reason: "NEVER_OFFERED" };
    return { auction_result: null, applied_price: null, reason: "WON_BY_US_UNKNOWN" };
  }
  if (result === "미확인") return { auction_result: null, applied_price: null, reason: "RESULT_UNKNOWN" };
  return target("upcoming", krw(p.estimate_manwon));
}

/** 제시 가격 of an X3 lot (KRW, rounded up per config), or null with the reason it is not offered. */
export function offerPriceForLot(p: LotPrice, cfg: Pick<AgentConfig, "offer_markup" | "offer_price_round">): { offer_price: number | null } & LotOfferBasis {
  const basis = classifyLotPrice(p);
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
