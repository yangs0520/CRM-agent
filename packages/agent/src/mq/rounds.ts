/**
 * 회차 상태 알림 (AAA_SEARCH_CONTRACT 1.2 §8.4, PRD §3 D19): AUTO AUCTION ANALYSIS publishes `auction.round.<state>.<source>`
 * on vector.control when it recognizes a round's 경매 개시 (`open`) or 경매 종료 (`closed`), and again every 10 minutes
 * for the day's rounds. The tracker keeps the latest state of each round for the 출품 창 (a lot's round is the second
 * part of its lot key) and for the screen; rounds of past KST days are dropped. The events carry no lot data.
 */
import { AuctionRoundEvent, type RoundState } from "@crm/contracts";
import { kstDate } from "../listing.js";

export const ROUND_EVENT = "auction.round";

export interface RoundSummary {
  source: AuctionRoundEvent["source"];
  round_code: string;
  round_label: string | null;
  auction_date: string;
  state: RoundState;
  starts_at: string | null;
  ends_at: string | null;
  /** When AUTO AUCTION ANALYSIS published it, and how it knew (observed · announced · default). */
  at: string;
  basis: AuctionRoundEvent["basis"];
  received_at: string;
}

export type RoundHandled = "round" | "stale" | "invalid";

export class RoundTracker {
  private readonly rounds = new Map<string, RoundSummary>();
  private changes = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * One vector.control message: null when it is not a round event; otherwise "round" (kept), "stale" (older than the
   * state held) or "invalid" (body or routing key does not match the contract).
   */
  handle(routingKey: string, content: Buffer | string): RoundHandled | null {
    if (!routingKey.startsWith(`${ROUND_EVENT}.`)) return null;
    let body: unknown;
    try {
      body = JSON.parse(typeof content === "string" ? content : content.toString("utf8"));
    } catch {
      return "invalid";
    }
    const parsed = AuctionRoundEvent.safeParse(body);
    if (!parsed.success) return "invalid";
    const ev = parsed.data;
    const [, , state, source] = routingKey.split(".");
    if (state !== ev.state || (source !== undefined && source !== ev.source)) return "invalid";
    const key = `${ev.source}|${ev.round_code}`;
    const held = this.rounds.get(key);
    if (held && Date.parse(held.at) > Date.parse(ev.at)) return "stale";
    const next: RoundSummary = {
      source: ev.source,
      round_code: ev.round_code,
      round_label: ev.round_label ?? null,
      auction_date: ev.auction_date,
      state: ev.state,
      starts_at: ev.starts_at,
      ends_at: ev.ends_at,
      at: ev.at,
      basis: ev.basis,
      received_at: new Date(this.now()).toISOString(),
    };
    if (!held || held.state !== next.state || held.starts_at !== next.starts_at || held.ends_at !== next.ends_at) this.changes += 1;
    this.rounds.set(key, next);
    this.prune();
    return "round";
  }

  /** The latest state of a lot's round (lot key `<source>|<round>|<venue>|<lane>|<entry>`). */
  lookup(lotKey: string): { state: RoundState; ends_at: string | null } | null {
    const [source, round] = lotKey.split("|");
    const r = this.rounds.get(`${source}|${round}`);
    return r ? { state: r.state, ends_at: r.ends_at } : null;
  }

  /** Rounds of today and later (KST), by day, then source and round. */
  list(): RoundSummary[] {
    this.prune();
    return [...this.rounds.values()].sort((a, b) => a.auction_date.localeCompare(b.auction_date) || a.source.localeCompare(b.source) || a.round_code.localeCompare(b.round_code));
  }

  /** Grows with every change of a round's state or times - part of the cache key of a stored dry run. */
  version(): number {
    return this.changes;
  }

  private prune(): void {
    const today = kstDate(this.now());
    for (const [k, r] of this.rounds) if (r.auction_date < today) this.rounds.delete(k);
  }
}
