/**
 * 출품 상태 · 회차 상태 (AAA_SEARCH_CONTRACT 1.2 §8, PRD §3 D19): where a lot stands in its auction at a given time.
 *
 * Q168 (사용자 결정 2026-10-26, kit 0.12.9 - Q67 of 2026-10-12 reversed): a lot with no result is offered at its 예측
 * 낙찰가 while its round is scheduled and while it is in progress (진행 중), not once the round has closed; until 0.12.8 it
 * was offered only before its round opened (경매 개시). Q68: a passed lot is offered at its 희망가 until 경매 종료 of its
 * auction day (회차 마감, 통상 ~18:00 이전). AUTO AUCTION ANALYSIS sends the states (X3 / X5 `price`, vector.control
 * round events); until it does, the CRM judges from X5's auction date and times and closes the auction day at
 * `close_fallback_kst`.
 */
import type { ListingState, LotPrice, RoundState } from "@crm/contracts";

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

/** The lot's listing state: AAA's `listing_state` (1.2), else read from the price status and the result label. */
export function listingStateOf(p: LotPrice): ListingState {
  if (p.listing_state) return p.listing_state;
  const { result, note } = normalizeResult(p.result);
  if (result === "낙찰" || (result === null && p.status === "낙찰가")) return note === "후상담" ? "sold_negotiated" : "sold";
  if (result === "유찰") return "passed";
  if (result === "취소") return note === "출품취소" ? "withdrawn" : "cancelled";
  if (result === "미확인") return "unknown";
  return "upcoming";
}

/** The latest round state the CRM heard (vector.control `auction.round.*`) for a lot, by its lot key. */
export type RoundLookup = (lotKey: string) => { state: RoundState; ends_at: string | null } | null;

/** When a lot is judged and what is known about its auction (all internal: X5, X3 `price`, round events). */
export interface ListingClock {
  /** The time the decision is made for (ISO). */
  now: string;
  /** X5 `listing.auction_date` (KST date). */
  auction_date?: string | null;
  /** X5 `listing.starts_at` · `ends_at`: the round's 경매 개시 · 경매 종료 as announced. */
  starts_at?: string | null;
  ends_at?: string | null;
  /** The latest round event of the lot's round. */
  round?: { state: RoundState; ends_at: string | null } | null;
  /** KST time that ends the auction day when nothing gives an end (AgentConfig.auction_close_fallback_kst). */
  close_fallback_kst?: string;
}

/** The clock of one lot: X5's auction day and times, its round's latest event, the fallback close from the settings. */
export function listingClockOf(
  now: string,
  listing: { auction_date?: string | null; starts_at?: string | null; ends_at?: string | null } | null,
  round: { state: RoundState; ends_at: string | null } | null,
  cfg: { auction_close_fallback_kst: string },
): ListingClock {
  return { now, auction_date: listing?.auction_date ?? null, starts_at: listing?.starts_at ?? null, ends_at: listing?.ends_at ?? null, round, close_fallback_kst: cfg.auction_close_fallback_kst };
}

const KST_MS = 9 * 3_600_000;
/** The KST calendar date of an instant. */
export const kstDate = (iso: string | number): string => new Date((typeof iso === "number" ? iso : Date.parse(iso)) + KST_MS).toISOString().slice(0, 10);
/** An instant from a KST date and HH:MM. */
export const kstInstant = (date: string, hhmm: string): number => Date.parse(`${date}T${hhmm}:00+09:00`);
/** HH:MM in KST. */
export const kstClock = (iso: string | number): string => new Date((typeof iso === "number" ? iso : Date.parse(iso)) + KST_MS).toISOString().slice(11, 16);

export interface RoundAt {
  /** null = nothing tells (no state from AAA and no auction date). */
  state: RoundState | null;
  /** 경매 종료 as an instant (announced, recognized or the fallback on the auction day); null = unknown. */
  closes_at: number | null;
  /** 경매 개시 as an instant when known. */
  opens_at: number | null;
}

/**
 * The round state at `t.now`. An end that has passed closes the round whatever was last heard (a missed event);
 * otherwise AAA's state (X3 / X5, then the round event); otherwise the clock: a day before today is closed, a day after
 * is scheduled, and on the auction day the round is open from its announced start - or from the start of the day
 * when no start is known (the screen says 진행 중; until kit 0.12.8 nothing was offered as 경매 전 then - Q67, now Q168
 * offers a lot with no result until its round closes either way).
 */
export function roundStateAt(p: Pick<LotPrice, "round_state" | "round_ends_at">, t: ListingClock): RoundAt {
  const now = Date.parse(t.now);
  const end = p.round_ends_at ?? t.round?.ends_at ?? t.ends_at ?? null;
  const fallback = t.auction_date ? kstInstant(t.auction_date, t.close_fallback_kst ?? "18:00") : null;
  const closes_at = end ? Date.parse(end) : fallback;
  const opens_at = t.starts_at ? Date.parse(t.starts_at) : null;
  const heard = p.round_state ?? t.round?.state ?? null;
  if (heard === "closed" || (closes_at !== null && now >= closes_at)) return { state: "closed", closes_at, opens_at };
  // an announced start that has passed opens the round even if the last word was "scheduled"
  if (heard === "scheduled" && opens_at !== null && now >= opens_at) return { state: "open", closes_at, opens_at };
  if (heard) return { state: heard, closes_at, opens_at };
  if (!t.auction_date) return { state: null, closes_at, opens_at };
  const today = kstDate(now);
  if (t.auction_date < today) return { state: "closed", closes_at, opens_at };
  if (t.auction_date > today) return { state: "scheduled", closes_at, opens_at };
  return { state: opens_at !== null && now < opens_at ? "scheduled" : "open", closes_at, opens_at };
}

const STATE_LABEL: Readonly<Record<ListingState, string>> = {
  upcoming: "예정",
  in_auction: "진행 중",
  passed: "유찰",
  sold: "낙찰",
  sold_negotiated: "상담체결",
  cancelled: "취소",
  withdrawn: "출품취소",
  unknown: "결과 미확인",
};

/** The state as the CRM screen shows it: "예정 D-2 · 13:00 개시", "진행 중", "유찰 · 17:55 경매 종료", "낙찰" … (internal). */
export function listingStateText(p: LotPrice, t: ListingClock | null): string {
  const state = listingStateOf(p);
  if (!t) return STATE_LABEL[state];
  const r = roundStateAt(p, t);
  const at = (ms: number | null) => (ms === null ? null : kstClock(ms));
  if (state === "upcoming" || state === "in_auction") {
    // a round that has closed first: AAA's 'in_auction' with an end that passed is a result not in yet (classifyLotPrice
    // RESULT_UNKNOWN), never 진행 중
    if (r.state === "closed") return "결과 미확인 · 경매 종료";
    if (state === "in_auction" || r.state === "open") return "진행 중";
    if (!t.auction_date) return "예정";
    const days = Math.round((Date.parse(`${t.auction_date}T00:00:00Z`) - Date.parse(`${kstDate(t.now)}T00:00:00Z`)) / 86_400_000);
    const open = at(r.opens_at);
    return `예정 ${days > 0 ? `D-${days}` : "오늘"}${open ? ` · ${open} 개시` : ""}`;
  }
  if (state === "passed") {
    if (r.state === "closed") return "유찰 · 경매 종료";
    if (r.state === null) return "유찰 · 경매일 모름";
    const close = at(r.closes_at);
    return close ? `유찰 · ${close} 경매 종료` : "유찰";
  }
  return STATE_LABEL[state];
}
