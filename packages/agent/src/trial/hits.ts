/**
 * The X3 search hits of one inquiry in search order, each with what the CRM did with it: picked,
 * excluded (and why) or ranked below the top picks. Shown by the trial console and the trial web
 * page so search results stay visible on days where the CRM can offer nothing yet - e.g. upcoming
 * lots without an encoder estimate (no applied price). Internal screens only; nothing here goes to
 * customers.
 */
import type { SearchResponse } from "@crm/contracts";
import type { NotOfferedReason } from "../lot-price.js";
import type { TargetingResult } from "../v6/targeting.js";

export type HitDecision =
  | { kind: "pick"; pick: number; relaxed: boolean }
  | { kind: "excluded"; reason: NotOfferedReason | "CONSTRAINTS" }
  | { kind: "below_top" };

export interface SearchHitRow {
  rank: number;
  lot_key: string;
  score: number;
  decision: HitDecision;
}

export function searchHitRows(hits: SearchResponse["results"], r: Pick<TargetingResult, "lots" | "excluded" | "relaxed">): SearchHitRow[] {
  const picks = new Map(r.lots.map((p, i) => [p.lot_key, i + 1]));
  const excluded = new Map(r.excluded.map((x) => [x.lot_key, x.reason]));
  return hits.map((h) => {
    const pick = picks.get(h.lot_key);
    const reason = excluded.get(h.lot_key);
    // a relaxed pick can also be listed as excluded by the constraints; the pick wins
    const decision: HitDecision = pick !== undefined ? { kind: "pick", pick, relaxed: r.relaxed } : reason !== undefined ? { kind: "excluded", reason } : { kind: "below_top" };
    return { rank: h.rank, lot_key: h.lot_key, score: h.score, decision };
  });
}

export function hitDecisionText(d: HitDecision, reasons: Readonly<Record<NotOfferedReason, string>>): string {
  if (d.kind === "pick") return `추천 ${d.pick}${d.relaxed ? " (완화)" : ""}`;
  if (d.kind === "below_top") return "추천 순위 밖";
  return d.reason === "CONSTRAINTS" ? "조건 불일치 (예산·연식·주행·제조사·차종·연료)" : `제외 — ${reasons[d.reason]}`;
}
