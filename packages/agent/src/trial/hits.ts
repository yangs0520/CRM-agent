/**
 * The X3 search hits of one inquiry in search order, each with what the CRM did with it: picked,
 * excluded (and why) or ranked below the top picks. Shown by the trial console and the trial web
 * page so search results stay visible on days where the CRM can offer nothing yet - e.g. upcoming
 * lots without an encoder estimate (no applied price). Internal screens only; nothing here goes to
 * customers.
 */
import type { SearchResponse } from "@crm/contracts";
import type { NotOfferedReason } from "../lot-price.js";
import { accidentPolicyKo, type Conditions } from "../v6/requirements.js";
import { gateScore, type ExcludedReason, type SalesReason, type TargetingResult } from "../v6/targeting.js";

export type HitDecision =
  | { kind: "pick"; pick: number; relaxed: boolean }
  | { kind: "excluded"; reason: ExcludedReason }
  | { kind: "below_top" };

/** METHOD 3 exclusions (the price states have their own labels, REASON_LABELS in ./console.ts). */
export const EXCLUDED_LABELS: Readonly<Record<Exclude<ExcludedReason, NotOfferedReason>, string>> = {
  CONSTRAINTS: "조건 불일치 (예산·연식·주행·연료)",
  REQUIREMENTS: "요청 조건 불일치 (승차인원·옵션·색상·사고) — 추천 안 함",
  MODEL_SCOPE: "요청 차종 범위 밖 (차종·제조사·차급) — 추천 안 함",
  BELOW_THRESHOLD: "검색 점수 기준 미만 — 추천 안 함",
  MODEL_UNRESOLVED: "차종 이름 미확인 — 영업 담당자 확인",
};

/** Why a customer goes to the sales queue; shared by the trial console and the trial web page. */
export const QUEUE_LABELS: Readonly<Record<SalesReason, string>> = {
  CHANNEL_NOT_REGISTERED: "등록되지 않은 채널 → 영업 담당자",
  OUTSIDE_WINDOW: "24시간 창 밖 → 영업 담당자",
  UNKNOWN_CUSTOMER: "고객 없음 → 영업 담당자",
  LANGUAGE: "한국어·영어 아님 → 영업 담당자",
  MODEL_UNRESOLVED: "차종 이름을 알 수 없음 → 영업 담당자 (자동 추천 안 함)",
  NO_RESULTS: "요청 차종 범위 안의 검색 결과 없음 → 영업 담당자 (FR-6.4)",
  BELOW_THRESHOLD: "검색 점수 기준을 넘는 차량 없음 → 영업 담당자 (FR-6.4)",
  NO_MATCH: "조건에 맞는 차량 없음 → 영업 담당자 (FR-6.4)",
  OPTED_OUT: "문의 뒤 수신 거부 → 보내지 않음, 영업 담당자 확인",
};

export interface SearchHitRow {
  rank: number;
  lot_key: string;
  score: number;
  /** The similarity the threshold reads (targeting gateScore); differs from `score` when colour / option scores are blended in. */
  gate: number;
  decision: HitDecision;
}

/** A hit's score, with the thresholded T similarity beside it when the two differ. */
export function hitScoreText(x: Pick<SearchHitRow, "score" | "gate">, fmt: (n: number) => string): string {
  return Math.abs(x.score - x.gate) > 5e-4 ? `${fmt(x.score)} (T ${fmt(x.gate)})` : fmt(x.score);
}

export function searchHitRows(hits: SearchResponse["results"], r: Pick<TargetingResult, "lots" | "excluded" | "relaxed">): SearchHitRow[] {
  const picks = new Map(r.lots.map((p, i) => [p.lot_key, i + 1]));
  const excluded = new Map(r.excluded.map((x) => [x.lot_key, x.reason]));
  return hits.map((h) => {
    const pick = picks.get(h.lot_key);
    const reason = excluded.get(h.lot_key);
    // a relaxed pick can also be listed as excluded by the constraints; the pick wins
    const decision: HitDecision = pick !== undefined ? { kind: "pick", pick, relaxed: r.relaxed } : reason !== undefined ? { kind: "excluded", reason } : { kind: "below_top" };
    return { rank: h.rank, lot_key: h.lot_key, score: h.score, gate: gateScore(h), decision };
  });
}

export function hitDecisionText(d: HitDecision, reasons: Readonly<Record<NotOfferedReason, string>>): string {
  if (d.kind === "pick") return `추천 ${d.pick}${d.relaxed ? " (완화)" : ""}`;
  if (d.kind === "below_top") return "추천 순위 밖";
  return Object.hasOwn(EXCLUDED_LABELS, d.reason) ? EXCLUDED_LABELS[d.reason as keyof typeof EXCLUDED_LABELS] : `제외 — ${reasons[d.reason as NotOfferedReason]}`;
}

const CLASS_NAMES: Readonly<Record<string, string>> = { suv: "SUV", sedan: "세단", light: "경차", truck: "화물", van: "승합", coupe: "쿠페" };

/** The model scope and the score gate of a run in one line each, for the 읽은 조건 card. */
export function scopeText(s: TargetingResult["scope"]): string {
  const parts = [
    s.families.length ? `차종 ${s.families.join(", ")}` : null,
    s.makers.length ? `제조사 ${s.makers.join(", ")}` : null,
    s.classes.length ? `차급 ${s.classes.map((k) => CLASS_NAMES[k] ?? k).join(", ")}${s.class_only ? " (차급만 지정)" : ""}` : null,
    s.unresolved.length ? `확인 안 된 이름 ${s.unresolved.join(", ")} → 영업 담당자` : null,
  ].filter(Boolean);
  return parts.length ? `${parts.join(" · ")} — 범위 밖 차량은 추천하지 않음` : "지정 없음";
}

const COLOR_NAMES: Readonly<Record<string, string>> = { CG_WHITE: "흰색·진주", CG_BLACK: "검정", CG_GRAYSILVER: "회색·은색", CG_CHROMATIC: "유채색" };
const OPTION_NAMES: Readonly<Record<string, string>> = { OP_SUNROOF: "썬루프", OP_PANORAMA: "파노라마", OP_NAVI: "내비게이션", OP_SMART_KEY: "스마트키" };

/** The structured conditions (R3) in one line for the 읽은 조건 card: 필수 = filter, 선호 = soft score. */
export function conditionsText(c: Conditions): string {
  const need = (n: string) => (n === "must" ? "필수" : "선호");
  const seats = c.seats ? [c.seats.values?.length ? `${c.seats.values.join("/")}인승` : null, c.seats.min !== undefined ? `${c.seats.min}인승 이상` : null, c.seats.max !== undefined ? `${c.seats.max}인승 이하` : null].filter(Boolean).join(", ") : null;
  const parts = [
    c.colors?.length ? `색상 ${c.colors.map((x) => `${COLOR_NAMES[x.group] ?? x.group}(${need(x.need)})`).join(", ")}` : null,
    c.colors_excluded?.length ? `제외 색상 ${c.colors_excluded.map((x) => COLOR_NAMES[x] ?? x).join(", ")}` : null,
    c.options?.length ? `옵션 ${c.options.map((o) => `${o.any_of.map((x) => OPTION_NAMES[x] ?? x).join("·")}(${need(o.need)})`).join(", ")}` : null,
    seats ? `승차인원 ${seats}` : null,
    c.accident ? `사고 ${accidentPolicyKo(c.accident)}${c.accident.flood_free ? " · 침수 이력 없음" : ""}` : null,
  ].filter(Boolean);
  return parts.length ? `${parts.join(" · ")} — 필수·사고·인승은 X3 사실로 다시 확인, 모르면 "미확인" 표시` : "—";
}

export function thresholdText(t: TargetingResult["threshold"], fmt: (x: number) => string): string {
  if (!t.gated) return "기준 없음 — 차종만 지정·아무거나 요청은 T 유사도 기준을 쓰지 않음";
  const abs = t.abs === null ? "T 유사도 · 절대 기준 보정 전" : `T 유사도 ≥ ${fmt(t.abs)}`;
  const top = t.top === null ? "범위 안 결과 없음" : `범위 안 1위 ${fmt(t.top)} × ${fmt(t.rel)}`;
  return `${abs} · ${top}${t.cut !== null && Number.isFinite(t.cut) ? ` → 기준 ${fmt(t.cut)}` : ""} (${t.scope === "fingerprint" ? "이 임베더 지문의 값" : "기본값"})`;
}
