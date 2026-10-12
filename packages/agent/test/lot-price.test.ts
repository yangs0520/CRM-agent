import { AAA_COLLECTOR_FIELDS, AgentConfig, LotPrice } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import { classifyLotPrice, isOwnStock, offerPriceForLot, stockNumber } from "../src/lot-price.js";

const cfg = AgentConfig.parse({});
const lot = (o: Partial<LotPrice>): LotPrice =>
  LotPrice.parse({ status: "거래 가격 없음", result: null, won_by_us: null, hammer_manwon: null, hope_manwon: null, transaction_manwon: null, transaction_kind: null, start_price_manwon: 2330, estimate_manwon: 2410, ...o });

describe("X3 price -> offer (PRD §3 D4 · D8)", () => {
  it("prices upcoming lots from the estimate and passed lots from the 희망가", () => {
    expect(offerPriceForLot(lot({ result: "출품 예정" }), cfg)).toMatchObject({ auction_result: "upcoming", applied_price: 24_100_000, offer_price: 30_130_000 });
    expect(offerPriceForLot(lot({ result: "유찰", hope_manwon: 2200 }), cfg)).toMatchObject({ auction_result: "passed", offer_price: 27_500_000 });
    expect(classifyLotPrice(lot({ result: "유찰" }))).toMatchObject({ auction_result: "passed", applied_price: null, reason: "NO_APPLIED_PRICE" });
  });

  it("does not offer hammered lots while the own-win flag is missing (enc-2.1.0 collector)", () => {
    expect(AAA_COLLECTOR_FIELDS.won_by_us).toBe(false);
    expect(offerPriceForLot(lot({ status: "낙찰가", result: "낙찰", hammer_manwon: 1837 }), cfg)).toMatchObject({ auction_result: null, offer_price: null, reason: "WON_BY_US_UNKNOWN" });
    expect(classifyLotPrice(lot({ result: "낙찰" })).reason).toBe("WON_BY_US_UNKNOWN");
  });

  it("applies the own-win rules once the collector fills the flag", () => {
    expect(offerPriceForLot(lot({ status: "낙찰가", won_by_us: true, hammer_manwon: 1837 }), cfg)).toMatchObject({ auction_result: "won", offer_price: 22_970_000 });
    expect(offerPriceForLot(lot({ status: "낙찰가", won_by_us: false, hammer_manwon: 1837 }), cfg)).toMatchObject({ auction_result: "sold_other", offer_price: null, reason: "NEVER_OFFERED" });
  });

  it("does not offer transaction-priced lots until the transaction kind exists", () => {
    expect(offerPriceForLot(lot({ status: "실거래가", transaction_manwon: 1760 }), cfg)).toMatchObject({ offer_price: null, reason: "TRANSACTION_KIND_UNKNOWN" });
    expect(offerPriceForLot(lot({ status: "실거래가", transaction_manwon: 1760, transaction_kind: "매입" }), cfg)).toMatchObject({ auction_result: "purchased", offer_price: 22_000_000 });
    expect(offerPriceForLot(lot({ status: "실거래가", transaction_manwon: 2100, transaction_kind: "판매" }), cfg)).toMatchObject({ auction_result: "sold", offer_price: null });
  });

  it("never offers cancelled lots", () => {
    expect(classifyLotPrice(lot({ result: "취소" }))).toMatchObject({ applied_price: null, reason: "CANCELLED" });
  });

  it("reads every result label AAA writes, so a sold or withdrawn lot never passes as one still to come", () => {
    // AAA canon (canon_archive.js): SOLD_NEGOTIATED → 상담체결, WITHDRAWN → 출품취소, UNKNOWN → 미확인 - with an estimate on the lot
    for (const r of ["상담체결", "후상담 낙찰", "SOLD_NEGOTIATED", "SOLD"]) {
      expect(classifyLotPrice(lot({ result: r })), r).toMatchObject({ auction_result: null, applied_price: null, reason: "WON_BY_US_UNKNOWN" });
      expect(classifyLotPrice(lot({ result: r, won_by_us: false })), r).toMatchObject({ auction_result: "sold_other", reason: "NEVER_OFFERED" });
    }
    expect(classifyLotPrice(lot({ result: "상담체결", won_by_us: true }))).toMatchObject({ auction_result: "won", applied_price: null, reason: "NO_APPLIED_PRICE" }); // KOLON: price undisclosed
    expect(classifyLotPrice(lot({ result: "상담체결", won_by_us: true, hammer_manwon: 1900 }))).toMatchObject({ auction_result: "won", applied_price: 19_000_000 });
    for (const r of ["출품취소", "WITHDRAWN", "CANCELLED"]) expect(classifyLotPrice(lot({ result: r })), r).toMatchObject({ applied_price: null, reason: "CANCELLED" });
    expect(classifyLotPrice(lot({ result: "UNSOLD", hope_manwon: 2200 }))).toMatchObject({ auction_result: "passed", applied_price: 22_000_000 });
    for (const r of ["미확인", "UNKNOWN", "경매 중", "?"]) expect(classifyLotPrice(lot({ result: r })), r).toMatchObject({ auction_result: null, applied_price: null, reason: "RESULT_UNKNOWN" });
    for (const r of [null, "", " ", "출품 예정", "경매 예정", "LISTED"]) expect(classifyLotPrice(lot({ result: r })), String(r)).toMatchObject({ auction_result: "upcoming", applied_price: 24_100_000 });
  });
});

describe("재고번호 = VIS of G9's own stock (PRD §3 D15, Q34)", () => {
  it("numbers won and purchased cars by their VIS, never an auction lot before purchase", () => {
    expect(["won", "purchased"].every((r) => isOwnStock(r as never))).toBe(true);
    for (const r of ["upcoming", "passed", "sold_other", "sold", null, undefined] as const) expect(isOwnStock(r), String(r)).toBe(false);
    expect(stockNumber({ auction_result: "won", vis: "NA123456" })).toBe("NA123456");
    expect(stockNumber({ auction_result: "purchased", vis: "NA123456" })).toBe("NA123456");
    expect(stockNumber({ auction_result: "purchased", vis: null })).toBeNull(); // no VIN
    expect(stockNumber({ auction_result: "purchased" })).toBeNull(); // stored before the VIS
    expect(stockNumber({ auction_result: "upcoming", vis: "NA123456" })).toBeNull();
    expect(stockNumber({ auction_result: "passed", vis: "NA123456" })).toBeNull();
  });
});
