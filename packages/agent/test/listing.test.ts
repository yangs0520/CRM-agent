/**
 * 출품 창 (PRD §3 D19 — Q168 · Q68 · Q169, AAA_SEARCH_CONTRACT 1.2 §8): lots with no result at the 예측 낙찰가 until their
 * round closes - 경매 전 and, kit 0.12.9, 진행 중 (Q168, Q67 reversed) - passed lots at the 희망가 until 경매 종료, no day
 * limit (Q169), the round events of vector.control. Synthetic values only.
 */
import { AAA_BASELINE, AgentConfig, AuctionRoundEvent, Customer, ListingFilter, LotPrice, SearchRequest } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import { kstDate, listingClockOf, listingStateOf, listingStateText, roundStateAt, type ListingClock } from "../src/listing.js";
import { classifyLotPrice, offerPriceForLot } from "../src/lot-price.js";
import { RoundTracker } from "../src/mq/rounds.js";
import { RuleBasedInquiryParser } from "../src/parser/rules.js";
import { buildSearchRequest, listingFilter } from "../src/v6/targeting.js";
import { listingScopeText, listingWindowText } from "../src/cloud/inquiries.js";
import { REASON_LABELS } from "../src/trial/console.js";

const cfg = AgentConfig.parse({});
const lot = (o: Partial<LotPrice>): LotPrice =>
  LotPrice.parse({ status: "거래 가격 없음", result: null, won_by_us: null, hammer_manwon: null, hope_manwon: 2200, transaction_manwon: null, transaction_kind: null, start_price_manwon: 2330, estimate_manwon: 2410, ...o });
// an auction on 2026-10-14 (KST), announced 13:00 ~ 17:55
const DAY = "2026-10-14";
const STARTS = "2026-10-14T13:00:00+09:00";
const ENDS = "2026-10-14T17:55:00+09:00";
const at = (kst: string): string => new Date(`${kst}+09:00`).toISOString();
const clock = (now: string, o: Partial<ListingClock> = {}): ListingClock => ({ now: at(now), auction_date: DAY, starts_at: STARTS, ends_at: ENDS, close_fallback_kst: "18:00", ...o });

describe("round state at a time (§8.2)", () => {
  it("reads the auction day and its announced times when AAA says nothing", () => {
    expect(roundStateAt(lot({}), clock("2026-10-13T20:00:00")).state).toBe("scheduled");
    expect(roundStateAt(lot({}), clock("2026-10-14T12:59:00")).state).toBe("scheduled");
    expect(roundStateAt(lot({}), clock("2026-10-14T13:00:00")).state).toBe("open");
    expect(roundStateAt(lot({}), clock("2026-10-14T17:54:00")).state).toBe("open");
    expect(roundStateAt(lot({}), clock("2026-10-14T17:55:00")).state).toBe("closed");
    expect(roundStateAt(lot({}), clock("2026-10-15T09:00:00")).state).toBe("closed");
  });

  it("closes the auction day at 18:00 KST when no end is known (Q68 통상 ~18:00 이전), and opens it from the start of the day without a start", () => {
    const noTimes = { starts_at: null, ends_at: null };
    expect(roundStateAt(lot({}), clock("2026-10-14T08:00:00", noTimes)).state).toBe("open");
    expect(roundStateAt(lot({}), clock("2026-10-14T17:59:00", noTimes)).state).toBe("open");
    expect(roundStateAt(lot({}), clock("2026-10-14T18:00:00", noTimes))).toMatchObject({ state: "closed", closes_at: Date.parse("2026-10-14T18:00:00+09:00") });
    expect(roundStateAt(lot({}), clock("2026-10-14T18:00:00", { ...noTimes, close_fallback_kst: "18:30" })).state).toBe("open");
    // nothing tells the day
    expect(roundStateAt(lot({}), { now: at("2026-10-14T12:00:00") })).toEqual({ state: null, closes_at: null, opens_at: null });
  });

  it("takes AAA's state first, then the round event - but an end that passed always closes", () => {
    expect(roundStateAt(lot({ round_state: "open" }), clock("2026-10-14T11:00:00")).state).toBe("open"); // opened early (observed)
    expect(roundStateAt(lot({ round_state: "closed" }), clock("2026-10-14T15:00:00")).state).toBe("closed"); // closed early (KOLON status)
    expect(roundStateAt(lot({ round_state: "open", round_ends_at: "2026-10-14T16:30:00+09:00" }), clock("2026-10-14T16:31:00")).state).toBe("closed");
    expect(roundStateAt(lot({}), clock("2026-10-14T11:00:00", { round: { state: "open", ends_at: null } })).state).toBe("open");
    expect(roundStateAt(lot({}), clock("2026-10-14T14:00:00", { round: { state: "closed", ends_at: null } })).state).toBe("closed");
    expect(roundStateAt(lot({ round_state: "open" }), clock("2026-10-14T18:10:00", { ends_at: null })).state).toBe("closed"); // a missed close event
    expect(roundStateAt(lot({ round_state: "scheduled" }), clock("2026-10-14T13:05:00")).state).toBe("open"); // the announced start passed
  });
});

describe("Q168 · Q68: what is offered, by lot and round state (§3 D19)", () => {
  it("offers a lot with no result at the 예측 낙찰가 until its round closes - before it opens and, kit 0.12.9 (Q168), while it is in progress", () => {
    const offered = { auction_result: "upcoming", applied_price: 24_100_000, offer_price: 30_130_000, reason: null }; // 2,410만 × 1.25, up to 10,000
    expect(offerPriceForLot(lot({}), cfg, clock("2026-10-13T20:00:00"))).toMatchObject(offered);
    // the round open by the clock, by the round event or by AAA's word: offered all the same (until 0.12.8: IN_AUCTION, Q67)
    expect(offerPriceForLot(lot({}), cfg, clock("2026-10-14T13:30:00"))).toMatchObject(offered);
    expect(offerPriceForLot(lot({}), cfg, clock("2026-10-14T11:00:00", { round: { state: "open", ends_at: null } }))).toMatchObject(offered);
    expect(offerPriceForLot(lot({ listing_state: "in_auction", round_state: "open" }), cfg, clock("2026-10-14T13:30:00"))).toMatchObject(offered);
    expect(offerPriceForLot(lot({ listing_state: "in_auction" }), cfg)).toMatchObject(offered); // AAA's word without a clock (trial, other methods)
    expect(offerPriceForLot(lot({ listing_state: "in_auction" }), cfg, { now: at("2026-10-14T14:00:00") })).toMatchObject(offered); // X5 gave no day
    // a round that has closed with no result in: not offered (a result not in yet), whatever AAA last said
    expect(classifyLotPrice(lot({}), clock("2026-10-15T09:00:00"))).toMatchObject({ applied_price: null, reason: "RESULT_UNKNOWN" }); // the day passed without a result
    expect(classifyLotPrice(lot({ listing_state: "in_auction" }), clock("2026-10-14T17:55:00"))).toMatchObject({ applied_price: null, reason: "RESULT_UNKNOWN" }); // the announced end passed
    expect(classifyLotPrice(lot({ listing_state: "in_auction", round_state: "closed" }), clock("2026-10-14T15:00:00"))).toMatchObject({ applied_price: null, reason: "RESULT_UNKNOWN" });
    // no 예측 낙찰가: in scope, no price to offer
    expect(classifyLotPrice(lot({ listing_state: "in_auction", estimate_manwon: null }), clock("2026-10-14T13:30:00"))).toMatchObject({ auction_result: "upcoming", applied_price: null, reason: "NO_APPLIED_PRICE" });
  });

  it("offers a passed lot at its 희망가 from the 유찰 until 경매 종료 of its auction day - never after, never without a day", () => {
    const passed = lot({ result: "유찰" });
    expect(offerPriceForLot(passed, cfg, clock("2026-10-14T14:10:00"))).toMatchObject({ auction_result: "passed", applied_price: 22_000_000, offer_price: 27_500_000 });
    expect(classifyLotPrice(passed, clock("2026-10-14T17:55:00"))).toMatchObject({ auction_result: "passed", applied_price: null, reason: "PASSED_CLOSED" });
    expect(classifyLotPrice(passed, clock("2026-10-14T19:00:00", { ends_at: null }))).toMatchObject({ reason: "PASSED_CLOSED" });
    expect(classifyLotPrice(passed, clock("2026-10-20T10:00:00"))).toMatchObject({ reason: "PASSED_CLOSED" }); // last week's 유찰
    expect(classifyLotPrice(passed, { now: at("2026-10-14T14:10:00") })).toMatchObject({ reason: "PASSED_CLOSED" }); // X5 gave no day
    expect(classifyLotPrice(lot({ listing_state: "passed", round_state: "open" }), { now: at("2026-10-14T14:10:00") })).toMatchObject({ applied_price: 22_000_000 }); // AAA's state is enough
    expect(classifyLotPrice(lot({ listing_state: "passed", round_state: "closed" }), clock("2026-10-14T14:10:00"))).toMatchObject({ reason: "PASSED_CLOSED" });
    // without a clock (trial, other methods) the state alone decides, as before
    expect(classifyLotPrice(passed)).toMatchObject({ auction_result: "passed", applied_price: 22_000_000 });
  });

  it("never offers what AAA says is sold, negotiated, cancelled, withdrawn or unknown", () => {
    const t = clock("2026-10-13T20:00:00");
    for (const s of ["sold", "sold_negotiated"] as const) expect(classifyLotPrice(lot({ listing_state: s }), t), s).toMatchObject({ reason: "WON_BY_US_UNKNOWN" });
    for (const s of ["cancelled", "withdrawn"] as const) expect(classifyLotPrice(lot({ listing_state: s }), t), s).toMatchObject({ reason: "CANCELLED" });
    expect(classifyLotPrice(lot({ listing_state: "unknown" }), t)).toMatchObject({ reason: "RESULT_UNKNOWN" });
    // AAA's state wins over a result label that has not caught up
    expect(classifyLotPrice(lot({ result: null, listing_state: "sold_negotiated" }), t)).toMatchObject({ reason: "WON_BY_US_UNKNOWN" });
  });

  it("reads the state from the result label before 1.2 and says it on the screen", () => {
    expect(listingStateOf(lot({}))).toBe("upcoming");
    expect(listingStateOf(lot({ result: "상담체결" }))).toBe("sold_negotiated");
    expect(listingStateOf(lot({ status: "낙찰가", hammer_manwon: 1900 }))).toBe("sold");
    expect(listingStateOf(lot({ result: "출품취소" }))).toBe("withdrawn");
    expect(listingStateOf(lot({ result: "취소" }))).toBe("cancelled");
    expect(listingStateOf(lot({ result: "UNKNOWN" }))).toBe("unknown");
    expect(listingStateText(lot({}), clock("2026-10-12T12:00:00"))).toBe("예정 D-2 · 13:00 개시");
    expect(listingStateText(lot({}), clock("2026-10-14T09:00:00", { starts_at: STARTS }))).toBe("예정 오늘 · 13:00 개시");
    expect(listingStateText(lot({}), clock("2026-10-14T13:20:00"))).toBe("진행 중");
    expect(listingStateText(lot({ listing_state: "in_auction" }), clock("2026-10-14T11:00:00"))).toBe("진행 중"); // AAA saw it open early
    // kit 0.12.9: a closed round is read first - AAA's in_auction after the end is a result not in yet, as the offer says
    expect(listingStateText(lot({ listing_state: "in_auction" }), clock("2026-10-14T18:10:00"))).toBe("결과 미확인 · 경매 종료");
    expect(listingStateText(lot({}), clock("2026-10-15T09:00:00"))).toBe("결과 미확인 · 경매 종료");
    expect(listingStateText(lot({ result: "유찰" }), clock("2026-10-14T14:00:00"))).toBe("유찰 · 17:55 경매 종료");
    expect(listingStateText(lot({ result: "유찰" }), clock("2026-10-14T18:00:00"))).toBe("유찰 · 경매 종료");
    expect(listingStateText(lot({ result: "유찰" }), { now: at("2026-10-14T14:00:00") })).toBe("유찰 · 경매일 모름");
    expect(listingStateText(lot({ result: "낙찰" }), null)).toBe("낙찰");
    expect(listingClockOf(at("2026-10-14T09:00:00"), { auction_date: DAY }, null, cfg)).toEqual({ now: at("2026-10-14T09:00:00"), auction_date: DAY, starts_at: null, ends_at: null, round: null, close_fallback_kst: "18:00" });
    expect(kstDate("2026-10-13T15:00:00.000Z")).toBe("2026-10-14");
  });
});

describe("X2 출품 창 and the round events (contract 1.2 §8.3 · §8.4)", () => {
  it("kit 0.12.9 (owner 2026-10-26 - Q169 · Q168): asks AAA for every lot known at request time whose auction is upcoming or in progress and the passed ones until the round closes - no day limit (horizon_days null), one lot per VIS; a lot in progress is offered at the 예측 낙찰가", () => {
    expect(listingFilter()).toEqual({ states: ["upcoming", "in_auction", "passed"], horizon_days: null, passed_until: "round_close", dedupe_vis: true });
    // the setting is gone: a value stored with the config (023_listing_horizon) is dropped when it is read
    expect(cfg).not.toHaveProperty("listing_horizon_days");
    expect(AgentConfig.parse({ listing_horizon_days: 30, offer_markup: 1.3 })).not.toHaveProperty("listing_horizon_days");
    // the contract: null = no limit; a number stays 0 ~ 30 (the searches stored before), absent = 7
    expect(ListingFilter.parse({ states: ["upcoming"], horizon_days: null }).horizon_days).toBeNull();
    expect(ListingFilter.parse({ states: ["upcoming"] }).horizon_days).toBe(7);
    expect(() => ListingFilter.parse({ states: ["upcoming"], horizon_days: 31 })).toThrow();
    // in scope and offered: a lot of a round in progress at its 예측 낙찰가 × 가산 비율 (Q168); the old reason relabelled for stored searches
    expect(offerPriceForLot(lot({ listing_state: "in_auction" }), cfg, clock("2026-10-14T13:30:00"))).toMatchObject({ auction_result: "upcoming", applied_price: 24_100_000, offer_price: 30_130_000, reason: null });
    expect(offerPriceForLot(lot({ listing_state: "in_auction" }), AgentConfig.parse({ offer_markup: 1.4 }), clock("2026-10-14T13:30:00")).offer_price).toBe(33_740_000);
    expect(REASON_LABELS.IN_AUCTION).toBe("경매 진행 중 — 0.12.8 까지 제시 안 함(Q67) · 0.12.9 부터 제시(Q168)");
    expect(listingWindowText(listingFilter())).toBe("출품 창: 진행 중 · 예정(출품 확정 전체) · 회차 마감 전 유찰 · 차 1대씩");
    expect(listingScopeText(listingFilter(), "2026-10-26T05:00:00Z")).toBe("진행 중 · 예정 전체 (10-26 ~)");
    expect(listingScopeText(listingFilter(), "2026-10-25T16:00:00Z")).toBe("진행 중 · 예정 전체 (10-26 ~)"); // KST
    // searches stored before: kit 0.12.8 (30 days = every confirmed listing), 0.6.0 ~ 0.12.7 (7 days, no 진행 중)
    const kit0128 = ListingFilter.parse({ states: ["upcoming", "in_auction", "passed"], horizon_days: 30 });
    expect(listingWindowText(kit0128)).toBe("출품 창: 진행 중 · 예정(출품 확정 전체) · 회차 마감 전 유찰 · 차 1대씩");
    expect(listingWindowText(ListingFilter.parse({ states: ["upcoming", "passed"] }))).toBe("출품 창: 예정(개시 전 · 7일 안) · 회차 마감 전 유찰 · 차 1대씩");
    expect(listingScopeText(kit0128, "2026-10-25T05:00:00Z")).toBe("진행 중 · 예정 전체 (10-25 ~ 11-24)");
    expect(listingScopeText(ListingFilter.parse({ states: ["upcoming", "in_auction", "passed"], horizon_days: 0 }), "2026-10-24T16:00:00Z")).toBe("진행 중 · 예정 전체 (10-25)"); // KST
    expect(listingScopeText(undefined, "2026-10-25T05:00:00Z")).toBeNull();
    expect(() => ListingFilter.parse({ states: [] })).toThrow();
    expect(() => ListingFilter.parse({ states: ["sold"] })).toThrow();
    expect(() => AgentConfig.parse({ auction_close_fallback_kst: "6pm" })).toThrow();
    // an X2 without it stays valid (AAA before 1.2 ignores the field either way)
    expect(SearchRequest.shape.filters.shape.listing.safeParse(undefined).success).toBe(true);
  });

  it("kit 0.12.9 (Q169): the X2 of a search without a date (임의 검색 with no AAA date, [탐색], the hourly dry runs) carries the window with horizon_days null - kept on the wire; a chosen day and the trial send none", () => {
    const now = "2026-10-26T03:00:00Z";
    const q = new RuleBasedInquiryParser().parse("쏘렌토 디젤 2020년식 이상 예산 4000만원", "T-1", { now, currency: "KRW" });
    const customer = Customer.parse({ customer_id: "T-1", name: "T-1", language: "ko", channel: "whatsapp" });
    const x2 = (listing: boolean) => buildSearchRequest(q, customer, new Float32Array(256), { release_id: AAA_BASELINE.release_id, embedder_fingerprint: "none" }, "ko", now, cfg, { listing });
    const live = x2(true);
    expect(live.filters.listing).toEqual({ states: ["upcoming", "in_auction", "passed"], horizon_days: null, passed_until: "round_close", dedupe_vis: true });
    const wire = JSON.parse(JSON.stringify(live)) as { filters: { listing: Record<string, unknown> } };
    expect(wire.filters.listing).toHaveProperty("horizon_days", null);
    expect(SearchRequest.parse(wire).filters.listing?.horizon_days).toBeNull();
    expect(x2(false).filters.listing).toBeUndefined();
  });

  const ev = (o: Partial<AuctionRoundEvent> = {}) => ({ source: "kcar", round_code: "R1004", round_label: "1004회", auction_date: DAY, state: "open", starts_at: STARTS, ends_at: ENDS, at: "2026-10-14T04:01:00Z", basis: "observed", ...o });

  it("keeps the latest state of each round, looked up by lot key; ignores stale and malformed events", () => {
    let now = Date.parse("2026-10-14T04:05:00Z");
    const r = new RoundTracker(() => now);
    expect(r.handle("release.activated.vr-1", "{}")).toBeNull(); // not a round event
    expect(r.handle("auction.round.open.kcar", JSON.stringify(ev()))).toBe("round");
    expect(r.lookup("kcar|R1004|172|B|2001")).toEqual({ state: "open", ends_at: ENDS });
    expect(r.lookup("kcar|R1005|172|B|2001")).toBeNull();
    expect(r.lookup("glovis|R1004|1100||0101")).toBeNull();
    expect(r.version()).toBe(1);
    // the 10-minute re-announcement changes nothing
    expect(r.handle("auction.round.open.kcar", JSON.stringify(ev({ at: "2026-10-14T04:11:00Z" })))).toBe("round");
    expect(r.version()).toBe(1);
    // an older event arriving late does not undo the newer one
    expect(r.handle("auction.round.closed.kcar", JSON.stringify(ev({ state: "closed", at: "2026-10-14T04:00:00Z" })))).toBe("stale");
    expect(r.handle("auction.round.closed.kcar", JSON.stringify(ev({ state: "closed", at: "2026-10-14T08:56:00Z", basis: "announced" })))).toBe("round");
    expect(r.lookup("kcar|R1004|172|B|2001")).toEqual({ state: "closed", ends_at: ENDS });
    expect(r.version()).toBe(2);
    // routing key and body must agree; the body must be the contract's
    expect(r.handle("auction.round.open.kcar", JSON.stringify(ev({ state: "closed" })))).toBe("invalid");
    expect(r.handle("auction.round.open.glovis", JSON.stringify(ev()))).toBe("invalid");
    expect(r.handle("auction.round.open.kcar", "not json")).toBe("invalid");
    expect(r.handle("auction.round.open.kcar", JSON.stringify(ev({ basis: "guess" as never })))).toBe("invalid");
    expect(r.list().map((x) => [x.source, x.round_code, x.state, x.basis])).toEqual([["kcar", "R1004", "closed", "announced"]]);
    // the next day the round is dropped
    now = Date.parse("2026-10-15T00:00:00Z");
    expect(r.list()).toEqual([]);
    expect(r.lookup("kcar|R1004|172|B|2001")).toBeNull();
  });
});
