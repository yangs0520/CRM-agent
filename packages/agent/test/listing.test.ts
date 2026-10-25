/**
 * 출품 창 (PRD §3 D19 — Q67 · Q68, AAA_SEARCH_CONTRACT 1.2 §8): 경매 전 lots only before their round opens, passed lots
 * at the 희망가 until 경매 종료, the round events of vector.control. Synthetic values only.
 */
import { AgentConfig, AuctionRoundEvent, ListingFilter, LotPrice, SearchRequest } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import { kstDate, listingClockOf, listingStateOf, listingStateText, roundStateAt, type ListingClock } from "../src/listing.js";
import { classifyLotPrice, offerPriceForLot } from "../src/lot-price.js";
import { RoundTracker } from "../src/mq/rounds.js";
import { listingFilter } from "../src/v6/targeting.js";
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

describe("Q67 · Q68: what is offered, by lot and round state (§3 D19)", () => {
  it("offers a lot with no result only while its round is scheduled, at the 예측 낙찰가", () => {
    expect(offerPriceForLot(lot({}), cfg, clock("2026-10-13T20:00:00"))).toMatchObject({ auction_result: "upcoming", applied_price: 24_100_000, offer_price: 30_130_000, reason: null });
    expect(classifyLotPrice(lot({}), clock("2026-10-14T13:30:00"))).toMatchObject({ applied_price: null, reason: "IN_AUCTION" });
    expect(classifyLotPrice(lot({ listing_state: "in_auction" }))).toMatchObject({ applied_price: null, reason: "IN_AUCTION" }); // AAA's word, any clock
    expect(classifyLotPrice(lot({}), clock("2026-10-15T09:00:00"))).toMatchObject({ applied_price: null, reason: "RESULT_UNKNOWN" }); // the day passed without a result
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
    expect(listingStateText(lot({ result: "유찰" }), clock("2026-10-14T14:00:00"))).toBe("유찰 · 17:55 경매 종료");
    expect(listingStateText(lot({ result: "유찰" }), clock("2026-10-14T18:00:00"))).toBe("유찰 · 경매 종료");
    expect(listingStateText(lot({ result: "유찰" }), { now: at("2026-10-14T14:00:00") })).toBe("유찰 · 경매일 모름");
    expect(listingStateText(lot({ result: "낙찰" }), null)).toBe("낙찰");
    expect(listingClockOf(at("2026-10-14T09:00:00"), { auction_date: DAY }, null, cfg)).toEqual({ now: at("2026-10-14T09:00:00"), auction_date: DAY, starts_at: null, ends_at: null, round: null, close_fallback_kst: "18:00" });
    expect(kstDate("2026-10-13T15:00:00.000Z")).toBe("2026-10-14");
  });
});

describe("X2 출품 창 and the round events (contract 1.2 §8.3 · §8.4)", () => {
  it("kit 0.12.8 (owner ①): asks AAA for every lot in auction now or scheduled - 경매 전 up to 30 days ahead (all), in progress, passed until the round closes, one lot per VIS", () => {
    expect(listingFilter(cfg)).toEqual({ states: ["upcoming", "in_auction", "passed"], horizon_days: 30, passed_until: "round_close", dedupe_vis: true });
    expect(cfg.listing_horizon_days).toBe(30);
    expect(listingFilter({ listing_horizon_days: 3 }).horizon_days).toBe(3);
    expect(() => AgentConfig.parse({ listing_horizon_days: 31 })).toThrow(); // the contract maximum
    // in scope, looked at only: a lot of a round in progress is not offered (Q67), the reason says so
    expect(classifyLotPrice(lot({ listing_state: "in_auction" }))).toMatchObject({ applied_price: null, reason: "IN_AUCTION" });
    expect(REASON_LABELS.IN_AUCTION).toBe("경매 진행 중 — 조회만 · 제시 안 함(Q67) · 유찰되면 희망가로 다시 후보");
    expect(listingWindowText(listingFilter(cfg))).toBe("출품 창: 진행 중 · 예정(출품 확정 전체) · 유찰(경매 종료까지) · 차 1대씩");
    expect(listingWindowText(listingFilter({ listing_horizon_days: 7 }))).toBe("출품 창: 진행 중 · 예정(개시 전 · 7일 안) · 유찰(경매 종료까지) · 차 1대씩");
    expect(listingWindowText(ListingFilter.parse({ states: ["upcoming", "passed"] }))).toBe("출품 창: 예정(개시 전 · 7일 안) · 유찰(경매 종료까지) · 차 1대씩"); // a search stored before
    expect(listingScopeText(listingFilter(cfg), "2026-10-25T05:00:00Z")).toBe("진행 중 · 예정 전체 (10-25 ~ 11-24)");
    expect(listingScopeText(listingFilter({ listing_horizon_days: 0 }), "2026-10-24T16:00:00Z")).toBe("진행 중 · 예정 전체 (10-25)"); // KST
    expect(listingScopeText(undefined, "2026-10-25T05:00:00Z")).toBeNull();
    expect(() => ListingFilter.parse({ states: [] })).toThrow();
    expect(() => ListingFilter.parse({ states: ["sold"] })).toThrow();
    expect(() => AgentConfig.parse({ auction_close_fallback_kst: "6pm" })).toThrow();
    // an X2 without it stays valid (AAA before 1.2 ignores the field either way)
    expect(SearchRequest.shape.filters.shape.listing.safeParse(undefined).success).toBe(true);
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
