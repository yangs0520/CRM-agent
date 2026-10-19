/**
 * The X3 search hits of one inquiry in search order, each with what the CRM did with it: picked,
 * excluded (and why) or ranked below the top picks. Shown by the trial console and the trial web
 * page so search results stay visible on days where the CRM can offer nothing yet - e.g. upcoming
 * lots without an encoder estimate (no applied price). Internal screens only; nothing here goes to
 * customers.
 */
import type { Inquiry, ProcessTrace, SearchResponse, Vehicle } from "@crm/contracts";
import type { NotOfferedReason } from "../lot-price.js";
import { groupPicks, type MessageGroup } from "../message.js";
import { fmtInt } from "../money.js";
import { C_LABELS, groupInputFromDetails, nodeTitle, pickGroup, recomputeGroup, type PickGroup } from "../v6/groups.js";
import { judgmentText } from "../v6/judgments.js";
import { accidentPolicyKo, type Conditions } from "../v6/requirements.js";
import { gateScore, messagePicks, modeText, type ExcludedReason, type SalesReason, type ScoredLot, type TargetingResult } from "../v6/targeting.js";
import { STANDIN_FINGERPRINT } from "./standin.js";

export { modeText };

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
  // given until kit 0.12.3 only; since 0.12.4 KOLON lots go out like the others (owner 2026-10-19) - kept for the searches stored before
  KOLON_ONLY: "추천이 KOLON 출품뿐이라 보내지 않았던 검색 (키트 0.12.3 까지 — 0.12.4 부터 KOLON 도 1:1 제시에 들어감, 2026-10-19 결정) → 다시 검색하면 발송 계획이 만들어짐, 영업 담당자 확인",
};

export interface SearchHitRow {
  rank: number;
  lot_key: string;
  /** VIS of the hit (VIN 10-17, Q34), the vehicle identifier; null = no VIN. */
  vis: string | null;
  score: number;
  /** The similarity the threshold reads (targeting gateScore); differs from `score` when colour / option scores are blended in. */
  gate: number;
  decision: HitDecision;
  /** 차종·세대 label with the maker ('기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T'), or null when the hit has no details. */
  node: string | null;
  /** 하위군 label. */
  sub: string | null;
  /** AAA cluster names the lot matches (internal). */
  clusters: string[];
  /** aaa = AAA's group, crm-recompute = rebuilt by the CRM from the details. */
  group_source: PickGroup["source"] | null;
  /** The 외판·골격 판정 against the requested accident key, when the request has one. */
  judgment: string | null;
}

/** The group of a hit: AAA's, else levels 1-2 recomputed from its details and C profile (one lot - every key labelled). */
function hitGroup(h: SearchResponse["results"][number]): PickGroup | null {
  if (h.group) return pickGroup(h.group);
  return h.details ? pickGroup(recomputeGroup(groupInputFromDetails(h.details, h.c_profile ?? null))) : null;
}

/** A hit's score, with the thresholded T similarity beside it when the two differ. */
export function hitScoreText(x: Pick<SearchHitRow, "score" | "gate">, fmt: (n: number) => string): string {
  return Math.abs(x.score - x.gate) > 5e-4 ? `${fmt(x.score)} (T ${fmt(x.gate)})` : fmt(x.score);
}

export function searchHitRows(hits: SearchResponse["results"], r: Pick<TargetingResult, "lots" | "excluded" | "relaxed"> & Partial<Pick<TargetingResult, "request">>): SearchHitRow[] {
  const picks = new Map(r.lots.map((p, i) => [p.lot_key, i + 1]));
  const excluded = new Map(r.excluded.map((x) => [x.lot_key, x.reason]));
  const accident = r.request?.filters.accident;
  return hits.map((h) => {
    const pick = picks.get(h.lot_key);
    const reason = excluded.get(h.lot_key);
    // a relaxed pick can also be listed as excluded by the constraints; the pick wins
    const decision: HitDecision = pick !== undefined ? { kind: "pick", pick, relaxed: r.relaxed } : reason !== undefined ? { kind: "excluded", reason } : { kind: "below_top" };
    const g = hitGroup(h);
    return {
      rank: h.rank,
      lot_key: h.lot_key,
      vis: h.vis,
      score: h.score,
      gate: gateScore(h),
      decision,
      node: g ? nodeTitle(g) : null,
      sub: g?.sub_label ?? null,
      clusters: (g?.clusters ?? []).map((c) => c.name).filter(Boolean),
      group_source: g?.source ?? null,
      judgment: accident && h.accident ? judgmentText(h.accident, accident.policy) : null,
    };
  });
}

/**
 * The picks of a run grouped 차종·세대 > 하위군 exactly as the customer message numbers them (message.ts groupPicks),
 * for the internal screens; `rank` is the pick's place in the CRM ranking.
 */
export function pickGroups(r: Pick<TargetingResult, "lots" | "vehicles">): Array<{ title: string; group: MessageGroup; subs: Array<{ label: string | null; picks: Array<{ n: number; rank: number; lot: ScoredLot }> }> }> {
  const byKey = new Map(r.lots.map((l, i) => [l.lot_key, { lot: l, rank: i + 1 }]));
  return groupPicks(messagePicks(r.lots), new Map(r.vehicles.map((v): [string, Vehicle] => [v.vehicle_id, v]))).map((g) => ({
    title: `${g.classes.length ? `[${g.classes.map((c) => CLASS_NAMES[c] ?? c).join("/")}] ` : ""}${g.group ? nodeTitle(g.group) : `${g.vehicle.make} ${g.vehicle.model}`}`,
    group: g,
    subs: g.subs.map((s) => ({ label: s.label, picks: s.items.map((it) => ({ n: it.n, ...byKey.get(it.pick.vehicle_id)! })) })),
  }));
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
    s.generations?.length ? `세대 ${s.generations.map((g) => `${g.term} (${g.codes.join("/")}${g.ambiguous ? " — 모호, 후보 모두" : ""})`).join(", ")}` : null,
    s.makers.length ? `제조사 ${s.makers.join(", ")}` : null,
    s.classes.length ? `차급 ${s.classes.map((k) => CLASS_NAMES[k] ?? k).join(", ")}${s.class_only ? " (차급만 지정)" : ""}` : null,
    s.unresolved.length ? `확인 안 된 이름 ${s.unresolved.join(", ")} → 영업 담당자` : null,
  ].filter(Boolean);
  return parts.length ? `${parts.join(" · ")} — 범위 밖 차량은 추천하지 않음` : "지정 없음";
}

const COLOR_NAMES: Readonly<Record<string, string>> = { CG_WHITE: "흰색·진주", CG_BLACK: "검정", CG_GRAYSILVER: "회색·은색", CG_CHROMATIC: "유채색" };
const OPTION_NAMES: Readonly<Record<string, string>> = { OP_SUNROOF: "썬루프", OP_PANORAMA: "파노라마", OP_NAVI: "내비게이션", OP_SMART_KEY: "스마트키" };

/** Each structured condition (R3) as the 읽은 조건 card words it, null when the inquiry has none. */
export function conditionParts(c: Conditions): { colors: string | null; colors_excluded: string | null; options: string | null; seats: string | null; accident: string | null } {
  const need = (n: string) => (n === "must" ? "필수" : "선호");
  const seats = c.seats ? [c.seats.values?.length ? `${c.seats.values.join("/")}인승` : null, c.seats.min !== undefined ? `${c.seats.min}인승 이상` : null, c.seats.max !== undefined ? `${c.seats.max}인승 이하` : null].filter(Boolean).join(", ") : null;
  return {
    colors: c.colors?.length ? `색상 ${c.colors.map((x) => `${COLOR_NAMES[x.group] ?? x.group}(${need(x.need)})`).join(", ")}` : null,
    colors_excluded: c.colors_excluded?.length ? `제외 색상 ${c.colors_excluded.map((x) => COLOR_NAMES[x] ?? x).join(", ")}` : null,
    options: c.options?.length ? `옵션 ${c.options.map((o) => `${o.any_of.map((x) => OPTION_NAMES[x] ?? x).join("·")}(${need(o.need)})`).join(", ")}` : null,
    seats: seats ? `승차인원 ${seats}` : null,
    accident: c.accident ? `사고 ${accidentPolicyKo(c.accident)}${c.accident.flood_free ? " · 침수 이력 없음" : ""}` : null,
  };
}

/** The structured conditions (R3) in one line for the 읽은 조건 card: 필수 = filter, 선호 = soft score. */
export function conditionsText(c: Conditions): string {
  const p = conditionParts(c);
  const parts = [p.colors, p.colors_excluded, p.options, p.seats, p.accident].filter(Boolean);
  return parts.length ? `${parts.join(" · ")} — 필수·사고·인승은 X3 사실로 다시 확인, 모르면 "미확인" 표시` : "—";
}

const TIER_NAMES: Readonly<Record<string, string>> = { domestic: "국산", import: "수입" };

/** The AAA hierarchy keys the inquiry names (G2): 국산 / 수입, 배기량, 최초등록, 신형 / 구형, 아무거나, a form spec. */
export function keysText(q: Pick<Inquiry, "tiers" | "displacement_cc" | "first_registration" | "generation_pref" | "intent" | "spec">): string {
  const parts = [
    q.tiers?.length ? q.tiers.map((t) => TIER_NAMES[t] ?? t).join("·") : null,
    q.displacement_cc ? `배기량 ${fmtInt(q.displacement_cc)}cc` : null,
    q.first_registration ? `최초등록 ${q.first_registration}` : null,
    q.generation_pref ? (q.generation_pref === "newer" ? "신형 선호" : "구형 선호") : null,
    q.intent === "anything" ? "아무거나" : null,
    q.spec ? `제원 ${[q.spec.maker, q.spec.name, q.spec.year, q.spec.first_registration, q.spec.km !== null ? `${fmtInt(q.spec.km)} km` : null, q.spec.color, q.spec.fuel, q.spec.cc ? `${fmtInt(q.spec.cc)}cc` : null, q.spec.transmission, q.spec.seats ? `${q.spec.seats}인승` : null].filter((x) => x !== null && x !== "").join(" · ")}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
}

const CHAIN_NAMES: Readonly<Record<ProcessTrace["chain"], string>> = { V: "V (VIN W > D > I)", G: "G (제조사 > 차종 > 세대, VIN 없음)", mixed: "V + G" };
const LADDER_NAMES: Readonly<Record<ProcessTrace["ladder"], string>> = { I: "I (세대 노드 안)", D: "D 로 넓힘", W: "W 로 넓힘", all: "범위 전체" };

/** A C node's codes in codebook labels ('차종(크기·형태) 경차 | 연료·동력 가솔린'). */
export function codesText(codes: Readonly<Record<string, readonly string[]>>): string {
  return Object.entries(codes)
    .filter(([, cs]) => cs.length)
    .map(([f, cs]) => `${C_LABELS[f] ?? f} ${cs.map((c) => C_LABELS[c] ?? c).join("/")}`)
    .join(" | ");
}

/** AUTO AUCTION ANALYSIS's A0 counts (X3 `diagnostics.excluded`): the lots it read in stage 1 and dropped before ranking. */
export interface A0Excluded {
  /** 하드 제외 (등급 9 · VIN 이상 …). */
  hard: number;
  /** 범위 · 세대 · 연식 · 적용 가격 · 주행 · 제외 코드 · 인승 · 옵션 · 색상 · 사고 filters. */
  filter: number;
}

/** `diagnostics.excluded` when it holds AUTO AUCTION ANALYSIS's { hard, filter } counts (free-form diagnostics); else null. */
export function a0Excluded(diagnostics: Readonly<Record<string, unknown>>): A0Excluded | null {
  const e = diagnostics["excluded"];
  if (!e || typeof e !== "object") return null;
  const { hard, filter } = e as Record<string, unknown>;
  const count = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
  return count(hard) && count(filter) ? { hard, filter } : null;
}

/**
 * The 4.1 탐색 단계 card of a run: one summary line, AUTO AUCTION ANALYSIS's A0 counts when it sent them, why a T search
 * found no candidate when its T came from another embedder, then the spec sentence and the seed.
 */
export function processSummary(p: ProcessTrace, o: { a0?: A0Excluded | null; threshold?: Pick<TargetingResult["threshold"], "ungated" | "fingerprint"> | null } = {}): string[] {
  // without a candidate AUTO AUCTION ANALYSIS writes ladder "all" whatever it searched: there is no ladder to show
  const none = p.candidates === 0;
  const foreignT = none && (p.mode === "model" || p.mode === "spec") && o.threshold?.ungated === "embedder";
  return [
    `방식 ${p.mode} · 1차 사슬 ${CHAIN_NAMES[p.chain]} · 사다리 ${none ? "—" : LADDER_NAMES[p.ladder]} · 후보 ${p.candidates}대`,
    ...(o.a0
      ? [`AAA A0 필터: 1차로 읽은 출품 ${fmtInt(p.candidates + o.a0.hard + o.a0.filter)}대 → 하드 제외 ${fmtInt(o.a0.hard)} · 범위·필터 제외 ${fmtInt(o.a0.filter)} → 후보 ${fmtInt(p.candidates)}대`]
      : []),
    ...(foreignT
      ? [
          `후보 0대 이유: AAA 는 1차 후보(노드 빔 · T 상위)를 원장 전체에서 T 로 먼저 고르고 범위 · 연식은 그 뒤에 봄 — ${o.threshold!.fingerprint === STANDIN_FINGERPRINT ? "시험용 해시 T" : "다른 임베더의 T"}로는 범위 안 출품이 우연히만 후보에 듦 (AAA 작업 프롬프트 v2 6번 '범위 먼저' · 임베더 사이드카 Q63)`,
        ]
      : []),
    ...(p.spec ? [`제원 문장: ${p.spec.sentence}${Object.keys(p.spec.n).length ? ` · N ${Object.entries(p.spec.n).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}`] : []),
    ...(p.seed ? [`무작위 시드: ${p.seed} (같은 문의는 같은 결과)`] : []),
  ];
}

export function thresholdText(t: TargetingResult["threshold"], fmt: (x: number) => string): string {
  if (!t.gated)
    return t.ungated === "embedder"
      ? `기준 미적용 — 질의 T 가 AAA 출품 T 와 다른 임베더(${t.fingerprint === STANDIN_FINGERPRINT ? "시험용 해시 · 임베더 사이드카 없음, Q63" : "지문 다름"})라 T 유사도에 뜻이 없음: 범위 · 필터 · 가격 상태로만 판정 (Q70)`
      : "기준 없음 — 차종만 지정·아무거나 요청은 T 유사도 기준을 쓰지 않음";
  const abs = t.abs === null ? "T 유사도 · 절대 기준 보정 전" : `T 유사도 ≥ ${fmt(t.abs)}`;
  const top = t.top === null ? "범위 안 결과 없음" : `범위 안 1위 ${fmt(t.top)} × ${fmt(t.rel)}`;
  return `${abs} · ${top}${t.cut !== null && Number.isFinite(t.cut) ? ` → 기준 ${fmt(t.cut)}` : ""} (${t.scope === "fingerprint" ? "이 임베더 지문의 값" : "기본값"})`;
}
