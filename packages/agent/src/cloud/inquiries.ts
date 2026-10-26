/**
 * state/inquiries.json and state/tests/<id>.json for the Apps Script screen's 문의·검색 tab (PRD §3 D17): per inquiry
 * the 입력 값 (the parsed inquiry in the 읽은 조건 card's words) and the AAA 반환 값 (the latest search: its backend,
 * threshold, 4.1 stages and hits with the CRM's decision).
 *
 * Backends of a search (PRD §3 D17 · D18), in this order:
 *   mq        the stored search of the inquiry (crm_searches), else a live dry run over RabbitMQ (X2 → X3,
 *             cloud/mq-backend.ts) when CRM_AMQP_URL is set, connected and not resting after a failure;
 *   aaa-norm  a dry run over AAA's daily norm/ export (cloud/aaa-norm.ts) - 시험 대역 T, not the sentence embedding -
 *             also whenever the MQ search fails (the note says why);
 *   none      no AUTO AUCTION ANALYSIS connection: the inquiry is parsed and the X2 request it would send is shown.
 *
 * Kit 0.12.6 (owner 2026-10-25 - "대화 내역 > 인쿼리 단계 진행"): each inquiry carries its 인쿼리 step - 1 인쿼리 (stored),
 * 2 탐색 (a search stored for it: the screen's INQUIRY_SEARCH, or the agent's), 3 제시 (an offer of lots for it: the
 * screen's PROPOSAL_DRAFT, waiting or approved - a rejected one is listed, not counted) - and its offers; the screen's
 * ad-hoc searches (INQUIRY_TEST - 임의 검색) are listed for 90 days (`adhoc`, storage/adhoc-searches.ts). The VIS -> lot
 * key of a live dry run is kept in memory for the search's photos (SEARCH_THUMBS) and never exported.
 *
 * Kit 0.12.8 (owner ① "인쿼리 탐색 > 임의 | 고객 요청 * AAA 날짜 미입력시 > 경매 진행 중 또는 경매 진행 예정(출품 확정 분)
 * 전체 대상 조회"): a search without a date - 임의 검색, [탐색] and the dry runs of real inquiries - looks at every lot in
 * auction now or scheduled; the norm/ stand-in reads every day from today (aaa-norm.ts openLive); a chosen day stays that
 * day as it was. Kit 0.12.9 (owner 2026-10-26): Q169 - no day limit, every lot known at request time whose auction is
 * upcoming or in progress plus the 유찰 ones until their round closes (the X2 출품 창 with horizon_days null,
 * v6/targeting.ts listingFilter; 0.12.8 stopped 30 days ahead); Q168 - a lot in progress is offered at its 예측 낙찰가 like
 * a 경매 전 one (lot-price.ts). The search says its scope in words (aaa_scope). Owner ⑥ ("AAA 반환 값 > 출품 차량 사진
 * 참조 정보 확인 불가"): no AAA answer carries photos (D14 4.2), so a search a person runs (INQUIRY_TEST, INQUIRY_SEARCH)
 * asks X5 /x5/thumbs about each shown hit and keeps the counts with it (hit.photos, cloud/hit-photos.ts).
 *
 * Privacy: the inquiry text only redacted (redactForLabeling, the customer's own names masked - stored, WhatsApp profile
 * and Telegram names, messages/aliases.ts); the customer as name, channel and the last four digits of the number or of
 * the Telegram user id (never the username), as messages.json has them. Hits carry what the approval card shows (VIS,
 * 차종·세대 › 하위군, the 9 details, house · round · entry, the internal price) - no lot key, ext_lot_id, node keys or VIN
 * beyond the VIS.
 */
import { createHash } from "node:crypto";
import { AAA_BASELINE, Customer as CustomerSchema, Inquiry, ListingFilter, VehicleDetails, VIS_RE, type AgentConfig, type AuctionResult, type Customer, type SearchRequest, type Vehicle } from "@crm/contracts";
import { kstDayStart } from "../admin/messages.js";
import { kstDate, listingClockOf, listingStateText, type ListingClock } from "../listing.js";
import { offerPriceForLot } from "../lot-price.js";
import { detailsLine, vehicleDetails } from "../message.js";
import { customerAliases, maskNames } from "../messages/aliases.js";
import { redactForLabeling } from "../messages/dataset.js";
import { fmtFixed, fmtInt, fmtMoney } from "../money.js";
import { RuleBasedInquiryParser } from "../parser/rules.js";
import { ADHOC_DAYS, AdhocSearchRepository, MAX_ADHOC, type AdhocSearchRow } from "../storage/adhoc-searches.js";
import { AUTO_ACTOR } from "../storage/deals.js";
import type { Db } from "../storage/db.js";
import { CrmRepository } from "../storage/repository.js";
import { REASON_LABELS } from "../trial/console.js";
import { conditionParts, conditionsText, hitDecisionText, hitScoreText, keysText, processSummary, QUEUE_LABELS, scopeText, thresholdText, type HitDecision } from "../trial/hits.js";
import { STANDIN_LABEL, STANDIN_T_LABEL } from "../trial/standin.js";
import { nodeTitle, storedPickGroup, type PickGroup } from "../v6/groups.js";
import { inquiryTarget, type InquiryTarget } from "../v6/inquiry-target.js";
import { detectLanguage } from "../v6/language.js";
import { lotKeyHouse, parseLotKey } from "../v6/lots.js";
import { inquiryConditions } from "../v6/requirements.js";
import { buildSearchRequest, modelScope, modeText, queryText, searchMode, uncheckedTerms, withSpec, type ExcludedReason, type SalesReason, type TargetingResult } from "../v6/targeting.js";
import { AaaDataError, runAaaSearch, type AaaNormBackend, type AaaRun, type AaaWorld } from "./aaa-norm.js";
import { hitPhotos, parseHitPhotos, type HitPhotos } from "./hit-photos.js";
import type { ThumbSource } from "../x5/thumbs.js";
import type { RoundSummary, RoundTracker } from "../mq/rounds.js";
import { NO_LISTING_WINDOW_TEXT, type MqBackend, type MqRun } from "./mq-backend.js";

export const INQUIRY_DAYS = 14;
export const INQUIRY_LIMIT = 300;
export const MAX_TESTS = 20;
/** Hits of a test (its file and its list entry). */
export const MAX_TEST_HITS = 30;
/** Hits of a real inquiry in inquiries.json (300 inquiries must stay a file the screen can load). */
export const MAX_LIST_HITS = 10;
export const MAX_INQUIRY_TEXT = 2000;
/** The customer of an inquiry test: no personal data, Korean, no quote currency (KRW). */
export const TEST_CUSTOMER = "T-CLOUD";

export type SearchBackend = "aaa-norm" | "mq" | "none";

/** 입력 값: the parsed inquiry, each field in the words of the 읽은 조건 card (null = the inquiry does not say). */
export interface CloudInquiryInput {
  mode: string;
  scope: string;
  keys: string | null;
  makes_models: string | null;
  year: string | null;
  budget: string | null;
  mileage: string | null;
  fuel_body_transmission: string | null;
  seats: string | null;
  colors: string | null;
  options: string | null;
  accident: string | null;
  conditions: string | null;
  /** Model and generation names nothing resolves (→ 영업 담당자). */
  unresolved: string | null;
  /** Requirements in the text the CRM cannot check (cab, drive, special body, exchange counts). */
  unchecked: string | null;
  language: string;
}

/** One hit as the approval card's internal table shows a lot (internal, never sent). */
export interface CloudHit {
  /** Place in the X3 order; null for a stored search (its hit order is not kept). */
  rank: number | null;
  /** "차종·세대 › 하위군". */
  group: string | null;
  clusters: string[];
  /** The 9 details on one line (Korean). */
  details: string | null;
  vis: string | null;
  /** "K Car · 1004회 · 2001". */
  house: string | null;
  auction_date: string | null;
  /** 출품 상태 at the search (PRD §3 D19): "예정 D-2 · 13:00 개시" · "진행 중" · "유찰 · 17:55 경매 종료" … */
  state: string | null;
  /** Search score (with the thresholded T similarity when it differs). */
  score: string | null;
  checks: string[];
  judgment: string | null;
  /** 추천 n / 제외 — why / 추천 순위 밖. */
  decision: string;
  picked: boolean;
  /** 제시 가격 (KRW) as the dispatch item would carry it; null = not offered. */
  offer_price: number | null;
  currency: string | null;
  internal_price: number | null;
  internal_price_basis: string | null;
  /**
   * Kit 0.12.8 (owner ⑥): the lot's photos as X5 /x5/thumbs answered when a person ran the search (counts and state
   * only); null for a dry run of a real inquiry and a search stored before.
   */
  photos: HitPhotos | null;
}

/** AAA 반환 값: the latest search of an inquiry. */
export interface CloudSearch {
  at: string | null;
  backend: SearchBackend;
  /** A search stored in the CRM (crm_searches - its picks can be offered and tracked); false for a dry run. */
  stored: boolean;
  /**
   * Kit 0.12.10: a stored search the CRM ran by itself as the inquiry came in (searched_by crm:auto - cloud/bridge.ts
   * autoSearch); false for one a person ran ([탐색]) and every dry run. Absent from a VM before 0.12.10.
   */
  auto?: boolean;
  /** What the result is (시험 대역 T / AAA 연결 전 …). */
  note: string;
  aaa_date: string | null;
  /**
   * Kit 0.12.8 (owner ①): what a search without a date looked at, in words - the norm/ days read ("진행 중 · 예정 전체
   * (10-25 ~ 10-31)"), or the 출품 창 asked of AAA from the search's day: kit 0.12.9 "진행 중 · 예정 전체 (10-26 ~)" (no day
   * limit, Q169), a search stored before with its last day ("(10-25 ~ 11-24)"); null for a chosen day (aaa_date).
   */
  aaa_scope: string | null;
  release: string | null;
  codebook: string | null;
  mode: string | null;
  threshold: string | null;
  /** The 4.1 stages (processSummary lines). */
  process: string[];
  x2_filters: string | null;
  /** backend none: the X2 request the inquiry would send (no T data, no customer id). */
  x2_request: Record<string, unknown> | null;
  /** The search outcome when nothing is recommended (FR-6.4 reasons). */
  outcome: string | null;
  hits_total: number;
  picks: number;
  excluded: number;
  hits: CloudHit[];
  error: string | null;
}

export interface CloudInquiry {
  id: string;
  /** Kit 0.12.8: the 탐색번호 INQ_YYMMDD-NNN (kit 0.12.9's form - the KST day of `at`, its place in the day); null for a test (임의 검색). */
  no: string | null;
  /**
   * Kit 0.12.8: the 탐색 대상 read from the parsed inquiry - "차종·세대 | 하위군" (v6/inquiry-target.ts); for a test too
   * (its own parse). `target_aaa`: the AAA group of the stored search's first pick ("차종·세대 › 하위군"), null without one.
   */
  target: InquiryTarget;
  target_aaa: string | null;
  at: string;
  /** As stored (whatsapp, telegram, import, manual …); test = an INQUIRY_TEST from the screen. */
  source: string;
  /** channel: the customer's (whatsapp, telegram …); tg_last4: the last four digits of the Telegram user id. */
  customer: { customer_id: string; name: string | null; phone_last4: string | null; channel: string | null; tg_last4: string | null } | null;
  text_redacted: string | null;
  input: CloudInquiryInput;
  search: CloudSearch;
  /** Kit 0.12.6: 1 인쿼리 · 2 탐색 (a stored search) · 3 제시 (an offer of lots for it, not rejected); a test is 1. */
  step: 1 | 2 | 3;
  /** Kit 0.12.6: the offers of lots for this inquiry, newest first (the cars by VIS). */
  offers: CloudInquiryOffer[];
  /**
   * Kit 0.12.10: its automatic search while none is stored (CloudInquiries.auto_search on); null with a stored search, for
   * a test, with the switch off and for an inquiry older than AUTO_SEARCH_DAYS. Absent from a VM before 0.12.10.
   */
  auto_search?: CloudAutoSearch | null;
}

/** Kit 0.12.10 (owner 2026-10-26 ③): a new inquiry's automatic search not stored yet (cloud/bridge.ts autoSearch). */
export interface CloudAutoSearch {
  /** waiting: the next passes search it (AUTO_SEARCH_PER_PASS a pass, newest first); failed: tried; skipped: not searched (reason - a customer who withdrew consent). */
  state: "waiting" | "failed" | "skipped";
  /** The last try; null while waiting. */
  at: string | null;
  attempts: number;
  /** failed: the next try; null when given up (AUTO_SEARCH_TRIES tries). */
  next_at: string | null;
  /** Why it failed or was skipped (the search's refusal text - no customer data). */
  reason: string | null;
}

/** Kit 0.12.10: a customer inquiry of these last days without a stored search is searched by itself (cloud/bridge.ts autoSearch). */
export const AUTO_SEARCH_DAYS = 3;
/** Tries of an automatic search that failed (10 minutes apart). */
export const AUTO_SEARCH_TRIES = 3;

/** One offer of an inquiry (kit 0.12.6): its dispatch, approval state and cars. */
export interface CloudInquiryOffer {
  dispatch_id: string;
  status: string;
  at: string | null;
  decided_at: string | null;
  cars: number;
  vis: string[];
  /** An approved Telegram message: queued · sending · sent · failed; null otherwise. */
  send_state: string | null;
}

/** One ad-hoc search of the history (kit 0.12.6, 임의 검색 - its result: getTest(search_id) while the file is kept). */
export type CloudAdhocSearch = AdhocSearchRow;

/** The live MQ search as inquiries.json shows it (only when CRM_AMQP_URL is set). */
export interface CloudMqBackend {
  state: string;
  release: string | null;
  /** control = announced by AAA on vector.control, default = not announced since the service started. */
  release_source: "control" | "default" | null;
  last_reply_at: string | null;
  error: string | null;
  /** While set, searches skip MQ (circuit breaker after a failure). */
  resting_until: string | null;
  /**
   * Kit 0.12.10: while set, searches over the 출품 창 (every search without a date) skip MQ - AAA's last answer had no
   * 출품 상태 (a collector before AAA_SEARCH_CONTRACT §8) - and go to the fallback. Absent from a VM before 0.12.10.
   */
  no_window_until?: string | null;
  /** What made the T of the X2. */
  t: string;
  x5: boolean;
  /** Where a search goes when MQ cannot answer. */
  fallback: "aaa-norm" | "none";
  /**
   * 경매 개시 · 종료 as AUTO AUCTION ANALYSIS last announced them (today and later) - without the publish and receive
   * times, so the 10-minute re-announcements do not change (and re-upload) inquiries.json.
   */
  rounds: Array<Omit<RoundSummary, "at" | "received_at">>;
}

export interface CloudInquiries {
  schema_version: 1;
  generated_at: string;
  days: number;
  /**
   * kind: the first backend a search tries; bucket · dates · latest (the newest day) · error describe the norm/ backend,
   * scope (kit 0.12.8) the days a search without a date reads there - every day from today, no day limit since kit 0.12.9
   * ("진행 중 · 예정 전체 (10-25 ~ 10-31)").
   */
  backend: { kind: "mq" | "aaa-norm" | "none"; bucket: string | null; dates: string[]; latest: string | null; scope: string | null; error: string | null; mq?: CloudMqBackend };
  inquiries: CloudInquiry[];
  /**
   * Kit 0.12.10: new customer inquiries are searched by themselves - the switch is on (CRM_AUTO_SEARCH, `sudo g9crm search
   * auto on|off`) and this VM can search AAA (MQ or norm/); absent from a VM before 0.12.10 (the screen reads it as off).
   */
  auto_search?: boolean;
  /** Kit 0.12.6: the ad-hoc searches of the last 90 days (at most 200), newest first. */
  adhoc_days: number;
  adhoc: CloudAdhocSearch[];
}

/** state/tests/<request id>.json */
export interface CloudTestFile {
  schema_version: 1;
  generated_at: string;
  id: string;
  inquiry: CloudInquiry;
}

// ------------------------------------------------------------------ shared text

export const last4 = (phone: string | null | undefined): string | null => {
  const d = (phone ?? "").replace(/\D/gu, "");
  return d.length >= 4 ? d.slice(-4) : null;
};
/** Names to mask in a text: the given ones without empty values and placeholders ("WhatsApp user", "Telegram …1234"). */
export const customerNames = (...xs: Array<string | null | undefined>): string[] => maskNames(...xs);

const BASIS: Partial<Record<AuctionResult, string>> = { upcoming: "예측 낙찰가", passed: "희망가 (유찰)", won: "낙찰가 (자사 낙찰)", purchased: "매입가" };

/** The applied (internal) price of a stored lot in KRW and what it is, by its auction result (PRD §3 D4). */
export function internalPrice(lot: Vehicle | null | undefined): { price: number | null; basis: string | null } {
  if (!lot) return { price: null, basis: null };
  const by: Partial<Record<AuctionResult, number | null>> = { upcoming: lot.price || null, passed: lot.reserve_price, won: lot.hammer_price, purchased: lot.transaction_price };
  const price = by[lot.auction_result] ?? null;
  return price !== null ? { price, basis: BASIS[lot.auction_result]! } : { price: null, basis: null };
}

const num3 = (x: number): string => (Number.isFinite(x) ? fmtFixed(x, 3) : "—");
const man = (x: number | null | undefined): string => (x === null || x === undefined ? "" : `${fmtInt(Math.round(x))}만`);
const record = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const list = (xs: unknown): string[] => (Array.isArray(xs) ? xs.map(String) : []);
const orNull = (s: string): string | null => (s && s !== "—" ? s : null);

/** The X2 price / year / mileage filters in one line, as the trial page's 읽은 조건 card shows them. */
export function x2FiltersText(f: SearchRequest["filters"]): string {
  const base = `적용 가격 ${man(f.applied_price_min_manwon)} ~ ${man(f.applied_price_max_manwon)} · 연식 ${f.year_min ?? ""} ~ ${f.year_max ?? ""} · 주행 ${f.mileage_max_km != null ? `${fmtInt(Math.round(f.mileage_max_km))} km 이하` : "—"}`;
  return f.listing ? `${base} · ${listingWindowText(f.listing)}` : base;
}

/**
 * The 출품 창 horizon that meant every confirmed listing in kit 0.12.8: the contract maximum (ListingFilter.horizon_days
 * ≤ 30) - for the searches it stored. Kit 0.12.9 sends no horizon at all (null, Q169).
 */
export const LISTING_HORIZON_ALL = 30;

/**
 * The 출품 창 of an X2 in one phrase (PRD §3 D19): "출품 창: 진행 중 · 예정(출품 확정 전체) · 회차 마감 전 유찰 · 차 1대씩"
 * (kit 0.12.9) - 진행 중 first; no horizon (null - Q169) or one at the contract maximum (30 days - kit 0.12.8's searches)
 * is every confirmed listing, a shorter one (a search stored before 0.12.8) says its days. 유찰 until the round closes
 * (Q68 - 회차 마감 = 경매 종료).
 */
export function listingWindowText(l: NonNullable<SearchRequest["filters"]["listing"]>): string {
  const order = ["in_auction", "upcoming", "passed"] as const;
  const upcoming = l.horizon_days === null || l.horizon_days >= LISTING_HORIZON_ALL ? "예정(출품 확정 전체)" : `예정(개시 전 · ${l.horizon_days}일 안)`;
  const parts = order.filter((st) => l.states.includes(st)).map((st) => (st === "upcoming" ? upcoming : st === "passed" ? "회차 마감 전 유찰" : "진행 중"));
  return `출품 창: ${parts.join(" · ")}${l.dedupe_vis ? " · 차 1대씩" : ""}`;
}

/**
 * What a search with the 출품 창 looks at, from the day of the search: kit 0.12.9 "진행 중 · 예정 전체 (10-26 ~)" - no day
 * limit (Q169); a search stored before with the last day of its horizon ("진행 중 · 예정 전체 (10-25 ~ 11-24)", 0 days
 * "(10-25)"); null without one (a chosen day, the trial).
 */
export function listingScopeText(l: SearchRequest["filters"]["listing"] | null | undefined, at: string): string | null {
  if (!l) return null;
  const words = [l.states.includes("in_auction") ? "진행 중" : null, l.states.includes("upcoming") ? "예정" : null].filter(Boolean).join(" · ") || "유찰";
  const from = kstDate(at);
  if (l.horizon_days === null) return `${words} 전체 (${from.slice(5)} ~)`;
  const to = kstDate(Date.parse(`${from}T00:00:00+09:00`) + l.horizon_days * 86_400_000);
  return `${words} 전체 (${from.slice(5)}${to !== from ? ` ~ ${to.slice(5)}` : ""})`;
}

/** 입력 값 of an inquiry; `run` (when searched) gives the mode and scope as targeting saw them. */
export function inquiryInput(q: Inquiry, run?: Pick<TargetingResult, "mode" | "anything_basis" | "scope"> | null): CloudInquiryInput {
  const spec = withSpec(q);
  const cond = inquiryConditions(q);
  const parts = conditionParts(cond);
  return {
    mode: modeText(run ?? { mode: searchMode(spec), anything_basis: null }),
    scope: scopeText(run?.scope ?? modelScope(spec)),
    keys: orNull(keysText(q)),
    makes_models: [...q.makes, ...q.models].join(", ") || null,
    year: q.year_min || q.year_max ? `${q.year_min ?? ""} ~ ${q.year_max ?? ""}` : null,
    budget: q.budget_min !== null || q.budget_max !== null ? `${q.budget_min !== null ? fmtMoney(q.budget_min, q.currency) : ""} ~ ${q.budget_max !== null ? fmtMoney(q.budget_max, q.currency) : ""} (${q.currency})` : null,
    mileage: q.mileage_max !== null ? `${fmtInt(q.mileage_max)} km 이하` : null,
    fuel_body_transmission: [...q.fuels, ...q.body_types, ...q.transmissions].join(", ") || null,
    seats: parts.seats,
    colors: [parts.colors, parts.colors_excluded].filter(Boolean).join(" · ") || null,
    options: parts.options,
    accident: parts.accident,
    conditions: orNull(conditionsText(cond)),
    unresolved: [...(q.models_unresolved ?? []), ...(q.generations_unresolved ?? [])].join(", ") || null,
    unchecked: uncheckedTerms(q.text).join(", ") || null,
    language: detectLanguage(q.text ?? queryText(q)),
  };
}

const houseOf = (key: string, lot?: Pick<Vehicle, "auction_house" | "lot_no"> | null): string | null => {
  const place = parseLotKey(key);
  return [lotKeyHouse(key) ?? lot?.auction_house, place.round ? `${place.round.replace(/^R(?=\d)/, "")}회` : null, place.entry_no ?? lot?.lot_no].filter(Boolean).join(" · ") || null;
};
const groupText = (g: Pick<PickGroup, "node_key" | "node_label" | "sub_label"> | null): string | null => (g ? `${nodeTitle(g)}${g.sub_label ? ` › ${g.sub_label}` : ""}` : null);
const clusterNames = (g: PickGroup | null): string[] => (g?.clusters ?? []).map((c) => `${c.name || `#${c.id}`}${c.customer_label ? ` (고객 표시: ${c.customer_label})` : ""}`);
const outcomeOf = (r: Pick<TargetingResult, "queued_for_sales" | "lots" | "relaxed">): string | null => {
  // the search outcome only: channel and consent reasons belong to dispatching, which a dry run never does
  const searchReasons: readonly SalesReason[] = ["MODEL_UNRESOLVED", "NO_RESULTS", "BELOW_THRESHOLD", "NO_MATCH", "LANGUAGE"];
  const q = r.queued_for_sales.find((x) => searchReasons.includes(x.reason));
  if (q) return QUEUE_LABELS[q.reason] ?? q.reason;
  const relaxed = r.relaxed ? " (조건을 모두 만족하는 차가 없어 완화 — 내부 확인용)" : "";
  // a search stored by kit 0.12.3 or before whose picks were all KOLON lots: nothing went to the customer then (PRD §3
  // D27 ⑧); since 0.12.4 KOLON lots go out like the others (owner 2026-10-19), so a new search makes the plans
  if (r.lots.length && r.queued_for_sales.some((x) => x.reason === "KOLON_ONLY")) return `${QUEUE_LABELS.KOLON_ONLY} — 추천 ${r.lots.length}대는 내부 확인용${relaxed}`;
  return r.lots.length ? `추천 ${r.lots.length}대${relaxed}` : null;
};

const emptySearch = (backend: SearchBackend, note: string): CloudSearch => ({
  at: null,
  backend,
  stored: false,
  auto: false,
  note,
  aaa_date: null,
  aaa_scope: null,
  release: null,
  codebook: null,
  mode: null,
  threshold: null,
  process: [],
  x2_filters: null,
  x2_request: null,
  outcome: null,
  hits_total: 0,
  picks: 0,
  excluded: 0,
  hits: [],
  error: null,
});

export const NOTE_NONE = "AAA 연결 전 — 반환 값 없음 (문의 해석과 보낼 X2 요청만 보여 줍니다)";
export const NOTE_MQ = "AAA 검색(X2 → X3) 결과 — CRM 에 저장된 검색";
export const NOTE_PENDING = "검색 대기 — 다음 갱신 때 시험 대역으로 검색합니다";
export const NOTE_PENDING_MQ = "검색 대기 — 다음 갱신 때 AAA 검색(MQ)으로 검색합니다";

/** mq: a live dry run over RabbitMQ. */
export function mqNote(m: Pick<MqRun, "release" | "x5_error">, tLabel: string, x5: boolean): string {
  return `AAA 검색(X2 → X3, MQ) — release ${m.release} · T: ${tLabel} · X5 ${x5 ? (m.x5_error ? `실패(${m.x5_error.slice(0, 80)}) — 없이 진행` : "사용") : "꺼짐"} · 내부 확인용 시험 실행, 저장 · 발송하지 않음`;
}

/**
 * The note of a fallback search: why MQ did not answer, then what answered instead - a collector before §8 (kit 0.12.10)
 * did answer, but not over the 출품 창.
 */
export const fallbackNote = (why: string, note: string, backend: SearchBackend): string =>
  why !== NO_LISTING_WINDOW_TEXT
    ? `MQ 검색 실패 → 대신 표시: ${why} · ${note}`
    : backend === "aaa-norm"
      ? `날짜 없는 탐색은 시험 대역(norm/)으로: ${why} · ${note}`
      // a VM without norm/: nothing searched in its place
      : `날짜 없는 탐색은 반환 값 없음(norm/ 대신 경로 없음): ${why} · ${note}`;

/**
 * Kit 0.12.10 (owner 2026-10-26 "특정 날짜 미입력시 탐색 결과 값 반환 불가"): the note of a search stored from the norm/ 대신
 * 경로 - AAA's own normalized files (its 예측 시세, VIS since enc-2.3.0), searched on the VM because AAA's search could
 * not answer (`why`).
 */
export function storedNormNote(w: Pick<AaaWorld, "days" | "scope">, why: string | null): string {
  const days = w.scope ?? (w.days.length > 1 ? `${w.days[0]} ~ ${w.days.at(-1)}` : w.days[0] ?? "");
  return `AAA norm/ 자료로 찾아 저장한 검색 — ${days} · AAA 예측 시세 · 순위는 시험 대역 T(참고)${why ? ` · AAA 검색 대신: ${why}` : ""}`.slice(0, 400);
}

export function aaaNote(w: AaaWorld): string {
  const vectors = w.world.vector_source === "v6" ? "v6 실제 V·C·O·N·S + 시험 T" : w.world.vector_source === "mixed" ? "일부 v6 실제 + 시험 T" : STANDIN_LABEL;
  const days = w.date ?? (w.days.length > 1 ? `${w.days[0]} ~ ${w.days.at(-1)} (${w.days.length}일)` : w.days[0]);
  return `시험 대역 T(문장 임베딩 아님) — AAA ${days} 정규화 파일로 VM 이 만든 검색 · ${STANDIN_T_LABEL} · 벡터: ${vectors} · 실제 AAA 검색(X2 → X3) 아님, 발송하지 않음`;
}

/** backend none: the inquiry parsed, the X2 request it would send (no T data, no customer or inquiry id). */
export function noneSearch(q: Inquiry, customer: Customer | undefined, now: string, cfg: AgentConfig, error: string | null = null): CloudSearch {
  const spec = withSpec(q);
  const mode = searchMode(spec);
  const req = buildSearchRequest(spec, customer, new Float32Array(256), { release_id: AAA_BASELINE.release_id, embedder_fingerprint: "none" }, detectLanguage(q.text ?? queryText(q)), now, cfg, { mode, anything: mode === "anything" ? "random" : null, listing: true });
  return {
    ...emptySearch("none", NOTE_NONE),
    aaa_scope: listingScopeText(req.filters.listing, now),
    mode: modeText({ mode, anything_basis: mode === "anything" ? "random" : null }),
    x2_filters: x2FiltersText(req.filters),
    x2_request: {
      mode: req.mode,
      profile: req.profile,
      blocks_present: req.blocks_present,
      filters: req.filters,
      c_block: req.c_block,
      o_block: req.o_block,
      n_block: req.n_block,
      spec: req.spec,
      anything: req.anything ? { ...req.anything, ...(req.anything.seed ? { seed: "(문의 번호)" } : {}) } : null,
      k: req.params.k,
    },
    error,
  };
}

/** Where a dry run's rows come from: the backend, its note and how to date a lot. */
export interface RunSource {
  backend: "aaa-norm" | "mq";
  note: string;
  aaa_date: string | null;
  /** The scope in words (a search without a date); absent = from the request's 출품 창 (listingScopeText). */
  aaa_scope?: string | null;
  release: string | null;
  codebook: string | null;
  auctionDate: (lotKey: string) => string | null;
  /** The 출품 창 clock of a lot (live searches); null = judged without it (trial, a chosen day). */
  clock: ((lotKey: string) => ListingClock | null) | null;
}

/** aaa-norm: one dry run mapped to the screen's rows, at most `maxHits`; `live` = judged at `at` (not a chosen day). */
export function aaaSearch(w: AaaWorld, run: AaaRun, at: string, cfg: AgentConfig, maxHits: number, live = false, rounds: RoundTracker | null = null): CloudSearch {
  const auctionDate = (k: string) => w.world.byKey.get(k)?.auction_date ?? null;
  return runSearch(
    {
      backend: "aaa-norm",
      note: aaaNote(w),
      aaa_date: w.date,
      aaa_scope: w.scope,
      release: w.world.release.release_id,
      codebook: w.world.release.codebook_version,
      auctionDate,
      clock: live ? (k) => listingClockOf(at, { auction_date: auctionDate(k) }, rounds?.lookup(k) ?? null, cfg) : null,
    },
    run,
    at,
    cfg,
    maxHits,
  );
}

/** mq: a live dry run mapped to the same rows; the auction date comes from X5 when it answered. */
export function mqSearch(m: MqRun, at: string, cfg: AgentConfig, maxHits: number, tLabel: string, x5: boolean, rounds: RoundTracker | null = null): CloudSearch {
  return runSearch(
    {
      backend: "mq",
      note: mqNote(m, tLabel, x5),
      aaa_date: null,
      release: m.release,
      codebook: m.codebook,
      auctionDate: (k) => m.lots.get(k)?.listing.auction_date ?? null,
      clock: (k) => listingClockOf(at, m.lots.get(k)?.listing ?? null, rounds?.lookup(k) ?? null, cfg),
    },
    m.run,
    at,
    cfg,
    maxHits,
  );
}

/** One dry run mapped to the screen's rows, at most `maxHits`. */
export function runSearch(src: RunSource, run: AaaRun, at: string, cfg: AgentConfig, maxHits: number): CloudSearch {
  const byKey = new Map(run.results.map((r) => [r.lot_key, r]));
  const picks = new Map(run.result.lots.map((p) => [p.lot_key, p]));
  const hits = run.hits.slice(0, maxHits).map((x): CloudHit => {
    const r = byKey.get(x.lot_key);
    const p = picks.get(x.lot_key);
    const clock = src.clock?.(x.lot_key) ?? null;
    const o = r ? offerPriceForLot(r.price, cfg, clock) : null;
    const group = p?.group ?? null;
    const details = p?.details ?? r?.details ?? null;
    return {
      rank: x.rank,
      group: group ? groupText(group) : x.node ? `${x.node}${x.sub ? ` › ${x.sub}` : ""}` : null,
      clusters: group ? clusterNames(group) : x.clusters,
      details: details ? detailsLine({ details, group }, true).join(" · ") : null,
      vis: x.vis && VIS_RE.test(x.vis) ? x.vis : null,
      house: houseOf(x.lot_key),
      auction_date: src.auctionDate(x.lot_key),
      state: r ? listingStateText(r.price, clock) : null,
      score: hitScoreText(x, num3),
      checks: p?.reasons ?? [],
      judgment: x.judgment ?? p?.judgment ?? null,
      decision: hitDecisionText(x.decision, REASON_LABELS),
      picked: x.decision.kind === "pick",
      offer_price: p?.offer_price ?? o?.offer_price ?? null,
      currency: (p?.offer_price ?? o?.offer_price) != null ? "KRW" : null,
      internal_price: o?.applied_price ?? null,
      internal_price_basis: o?.applied_price != null && o.auction_result ? BASIS[o.auction_result] ?? null : null,
      photos: null,
    };
  });
  const res = run.result;
  return {
    ...emptySearch(src.backend, src.note),
    at,
    aaa_date: src.aaa_date,
    aaa_scope: src.aaa_scope !== undefined ? src.aaa_scope : listingScopeText(res.request.filters.listing, at),
    release: src.release,
    codebook: src.codebook,
    mode: modeText(res),
    threshold: thresholdText(res.threshold, num3),
    process: run.process ? processSummary(run.process, { a0: run.a0 ?? null, threshold: res.threshold }) : [],
    x2_filters: x2FiltersText(res.request.filters),
    outcome: outcomeOf(res),
    hits_total: run.hits.length,
    picks: res.lots.length,
    excluded: res.excluded.length,
    hits,
  };
}

/** mq: the newest stored search of an inquiry (the approval card's source), at most `maxHits` rows: picks, then exclusions. */
export function storedSearch(s: Record<string, unknown>, lots: ReadonlyMap<string, Vehicle>, maxHits: number): CloudSearch {
  const picks = (Array.isArray(s.lots) ? s.lots : []).map(record).filter((x): x is Record<string, unknown> => !!x && typeof x.lot_key === "string");
  const excluded = (Array.isArray(s.excluded) ? s.excluded : []).map(record).filter((x): x is Record<string, unknown> => !!x && typeof x.lot_key === "string");
  const relaxed = s.relaxed === true;
  // kit 0.12.8: the photo reference taken when [탐색] stored the search (bridge.ts inquirySearch) - by lot key in the database
  const photos = record(s.hit_photos);
  const row = (key: string, pick: Record<string, unknown> | null, decision: HitDecision): CloudHit => {
    const lot = lots.get(key) ?? null;
    const g = record(pick?.group);
    const group: PickGroup | null = g && typeof g.node_key === "string" ? (g as unknown as PickGroup) : lot?.group ? storedPickGroup(lot.group) : null;
    const parsed = VehicleDetails.safeParse(pick?.details);
    const details = parsed.success ? parsed.data : lot ? vehicleDetails(lot) : null;
    const price = internalPrice(lot);
    const offer = typeof pick?.offer_price === "number" ? pick.offer_price : null;
    return {
      rank: null,
      group: groupText(group),
      clusters: clusterNames(group),
      details: details ? detailsLine({ details, vehicle: lot, group }, true).join(" · ") : null,
      // the stored lot's VIS first (a VIN AAA corrected since the search), as the VM reads a pick's VIS for PROPOSAL_DRAFT,
      // SEARCH_THUMBS and MARK_SET (cloud/bridge.ts) - the screen sends back the VIS it shows
      vis: [lot?.vis, pick?.vis].find((x): x is string => typeof x === "string" && VIS_RE.test(x)) ?? null,
      house: houseOf(key, lot),
      auction_date: lot?.auction_date ?? null,
      state: null,
      score: typeof pick?.search_score === "number" ? num3(pick.search_score) : null,
      checks: list(pick?.reasons),
      judgment: typeof pick?.judgment === "string" ? pick.judgment : null,
      decision: hitDecisionText(decision, REASON_LABELS),
      picked: decision.kind === "pick",
      offer_price: offer,
      currency: offer !== null ? (typeof pick?.currency === "string" ? pick.currency : "KRW") : null,
      internal_price: price.price,
      internal_price_basis: price.basis,
      photos: parseHitPhotos(photos?.[key]),
    };
  };
  const rows = [
    ...picks.map((p, i) => row(String(p.lot_key), p, { kind: "pick", pick: i + 1, relaxed })),
    ...excluded.map((x) => row(String(x.lot_key), null, { kind: "excluded", reason: String(x.reason) as ExcludedReason })),
  ];
  const t = record(s.threshold);
  let threshold: string | null = null;
  try {
    threshold = t && typeof t.gated === "boolean" ? thresholdText(t as unknown as TargetingResult["threshold"], num3) : null;
  } catch {
    threshold = null;
  }
  const mode = typeof s.mode === "string" ? modeText({ mode: s.mode as TargetingResult["mode"], anything_basis: (s.anything_basis ?? null) as TargetingResult["anything_basis"] }) : null;
  const queued = (Array.isArray(s.queued_for_sales) ? s.queued_for_sales : []).map(record).filter(Boolean) as Array<{ reason: SalesReason }>;
  let outcome: string | null = null;
  try {
    outcome = outcomeOf({ queued_for_sales: queued.map((q) => ({ customer_id: "", reason: q.reason })), lots: picks as never, relaxed });
  } catch {
    outcome = null;
  }
  const request = record(s.request);
  const filters = record(request?.filters);
  // kit 0.12.10: a search stored from the norm/ 대신 경로 says so (bridge.ts searchAndStore)
  const norm = s.backend === "aaa-norm";
  return {
    ...emptySearch(norm ? "aaa-norm" : "mq", norm ? (typeof s.backend_note === "string" ? s.backend_note : storedNormNote({ days: [], scope: null }, null)) : NOTE_MQ),
    stored: true,
    auto: s.searched_by === AUTO_ACTOR,
    at: typeof s.created_at === "string" ? s.created_at : null,
    aaa_scope: typeof s.created_at === "string" && filters ? listingScopeText(ListingFilter.safeParse(filters.listing).data, s.created_at) : null,
    release: typeof s.release_id === "string" ? s.release_id : null,
    codebook: typeof record(request?.codebook)?.version === "string" ? String(record(request?.codebook)!.version) : null,
    mode,
    threshold,
    x2_filters: filters ? x2FiltersText(filters as unknown as SearchRequest["filters"]) : null,
    outcome,
    hits_total: rows.length,
    picks: picks.length,
    excluded: excluded.length,
    hits: rows.slice(0, maxHits),
  };
}

/**
 * The lots of a stored search's rows as storedSearch shows them (picks, then excluded hits; at most `maxHits`), with the
 * auction day the search knew - for the photo reference [탐색] keeps with it (kit 0.12.8).
 */
export function storedHitLots(s: { lots?: unknown; excluded?: unknown }, maxHits: number, auctionDate: (lotKey: string) => string | null): Array<{ lot_key: string; auction_date: string | null }> {
  const keys = [...(Array.isArray(s.lots) ? s.lots : []), ...(Array.isArray(s.excluded) ? s.excluded : [])].map((x) => record(x)?.lot_key).filter((k): k is string => typeof k === "string");
  return keys.slice(0, maxHits).map((lot_key) => ({ lot_key, auction_date: auctionDate(lot_key) }));
}

// ------------------------------------------------------------------ export

export interface InquiryExportOptions {
  /** The norm/ backend (CRM_AAA_NORM_BUCKET); null = none. */
  aaa?: AaaNormBackend | null;
  /** The live MQ backend (CRM_AMQP_URL); null = none. Tried first; norm/ (or none) answers when it cannot. */
  mq?: MqBackend | null;
  /** New dry runs of real inquiries per pass (the rest wait for the next pass). Default 20. */
  maxRunsPerPass?: number;
  /**
   * Kit 0.12.8 (owner ⑥): the collector's X5 thumbs (CRM_X5_URL, CRM_THUMBS not off) - the photo reference of the hits of
   * a search a person runs; null = every hit 'off' (not asked).
   */
  thumbs?: ThumbSource | null;
  log?: (line: string) => void;
}

const hash = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
/** The KST hour of an instant ("2026-10-12T14"), for cache keys. */
const kstHourStart = (now: Date): string => new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 13);

/**
 * Builds inquiries.json and runs INQUIRY_TEST. Dry runs of real inquiries are kept in memory per inquiry (its stored
 * data, the AAA day's object generations and the settings), so an unchanged day is searched once.
 */
export class InquiryExporter {
  private readonly parser = new RuleBasedInquiryParser();
  private readonly runs = new Map<string, { key: string; search: CloudSearch; input: CloudInquiryInput; lots?: ReadonlyArray<{ vis: string; lot_key: string }> }>();
  private readonly log: (line: string) => void;

  constructor(private readonly opts: InquiryExportOptions = {}) {
    this.log = opts.log ?? ((line) => console.error(line));
  }

  get aaa(): AaaNormBackend | null {
    return this.opts.aaa ?? null;
  }

  get mq(): MqBackend | null {
    return this.opts.mq ?? null;
  }

  /** 경매 개시 · 종료 heard on vector.control (with the MQ backend). */
  get rounds(): RoundTracker | null {
    return this.opts.mq?.opts.rounds ?? null;
  }

  /**
   * Kit 0.12.10: the norm/ 대신 경로 of a live search (every day from today, judged now - the 출품 창) for a search the CRM
   * stores ([탐색], the automatic search): the run and the world it ran on; null without the norm/ backend.
   */
  async liveNormRun(q: Inquiry, customer: Customer, now: Date, cfg: AgentConfig): Promise<{ run: AaaRun; world: AaaWorld } | null> {
    if (!this.aaa) return null;
    const w = await this.aaa.openLive(now, { fresh: true });
    const rounds = this.rounds;
    const run = await runAaaSearch(w.world, q, customer, now.toISOString(), cfg, { rounds: rounds ? (k) => rounds.lookup(k) : null });
    return { run, world: w };
  }

  /**
   * VIS -> lot key of the hits of an inquiry's live dry run held in memory (kit 0.12.6 - SEARCH_THUMBS of a search not
   * stored); empty when none is held.
   */
  liveLots(inquiryId: string): Map<string, string> {
    return new Map((this.runs.get(inquiryId)?.lots ?? []).map((l) => [l.vis, l.lot_key]));
  }

  /**
   * Kit 0.12.8 (owner ⑥): the photo reference of a search a person runs - X5 /x5/thumbs about each lot (cloud/hit-photos.ts),
   * every lot 'off' without the thumbs source.
   */
  hitPhotos(lots: ReadonlyArray<{ lot_key: string; auction_date: string | null }>, now: Date): Promise<Map<string, HitPhotos>> {
    return hitPhotos(this.opts.thumbs ?? null, lots, now);
  }

  /** The search with each shown hit's photo reference; `keys` = the lot key of each hit, in the hits' order. */
  private async withPhotos(search: CloudSearch, keys: readonly string[], now: Date): Promise<CloudSearch> {
    if (!search.hits.length) return search;
    const photos = await this.hitPhotos(search.hits.flatMap((h, i) => (keys[i] ? [{ lot_key: keys[i], auction_date: h.auction_date }] : [])), now);
    return { ...search, hits: search.hits.map((h, i) => ({ ...h, photos: photos.get(keys[i]!) ?? null })) };
  }

  /** A live MQ search, or why there is none (MQ off: null; skipped or failed: the reason). `keys`: each shown hit's lot key. */
  private async tryMq(q: Inquiry, customer: Customer, at: string, cfg: AgentConfig, maxHits: number): Promise<{ search: CloudSearch; input: CloudInquiryInput; lots: Array<{ vis: string; lot_key: string }>; keys: string[] } | { failed: string } | null> {
    const mq = this.mq;
    if (!mq) return null;
    // kit 0.12.10: a collector before AAA_SEARCH_CONTRACT §8 cannot answer a search over the 출품 창 (cloud/mq-backend.ts)
    const skip = mq.unavailable() ?? mq.windowUnavailable();
    if (skip) return { failed: skip };
    try {
      const m = await mq.run(q, customer, at, cfg);
      return { search: mqSearch(m, at, cfg, maxHits, mq.opts.tLabel, !!mq.opts.lots, mq.opts.rounds ?? null), input: inquiryInput(q, m.run.result), lots: hitLots(m.run, maxHits), keys: hitKeys(m.run, maxHits) };
    } catch (err) {
      this.log(`cloud-sync mq search error=${err instanceof Error && "code" in err ? String((err as { code: unknown }).code) : (err as Error).name || "Error"}`);
      return { failed: (err as Error).message || "MQ 검색 실패" };
    }
  }

  /**
   * One INQUIRY_TEST: parse the text, search (aaa-norm on `date`, or without one every day from today - kit 0.12.8, no day
   * limit since 0.12.9; none without a backend), each shown hit with its photo reference (kit 0.12.8, X5). With the VIS
   * -> lot key of the hits shown (kit 0.12.6 - the search's photos; kept in the database only).
   */
  async runTest(id: string, text: string, date: string | null, now: Date, cfg: AgentConfig): Promise<{ inquiry: CloudInquiry; lots: Array<{ vis: string; lot_key: string }> }> {
    const at = now.toISOString();
    const q = this.parser.parse(text, TEST_CUSTOMER, { now: at, currency: "KRW" });
    const customer = CustomerSchema.parse({ customer_id: TEST_CUSTOMER, name: TEST_CUSTOMER, language: "ko", channel: "whatsapp" });
    let search: CloudSearch;
    let input: CloudInquiryInput;
    let lots: Array<{ vis: string; lot_key: string }> = [];
    let keys: string[] = [];
    // a chosen date is a norm/ day: only the norm/ backend has dates
    const live = date ? null : await this.tryMq(q, customer, at, cfg, MAX_TEST_HITS);
    if (live && "search" in live) ({ search, input, lots, keys } = live);
    else if (this.aaa) {
      // a chosen day is looked at as it was; without one every day from today, judged now (출품 창, §3 D19 - owner ①, Q169)
      const w = date ? await this.aaa.open(date, { fresh: true }) : await this.aaa.openLive(now, { fresh: true });
      const rounds = this.rounds;
      const run = await runAaaSearch(w.world, q, customer, at, cfg, date ? undefined : { rounds: rounds ? (k) => rounds.lookup(k) : null });
      search = aaaSearch(w, run, at, cfg, MAX_TEST_HITS, !date, rounds);
      input = inquiryInput(q, run.result);
      lots = hitLots(run, MAX_TEST_HITS);
      keys = hitKeys(run, MAX_TEST_HITS);
    } else {
      if (date) throw new AaaDataError("AAA 데이터 버킷이 설정되지 않아 날짜를 고를 수 없습니다 — 날짜를 비우고 검색하세요");
      search = { ...noneSearch(q, customer, at, cfg, live ? live.failed : null), at };
      input = inquiryInput(q);
    }
    if (live && "failed" in live) search = { ...search, note: fallbackNote(live.failed, search.note, search.backend) };
    search = await this.withPhotos(search, keys, now);
    return { inquiry: { id, no: null, target: inquiryTarget(q), target_aaa: null, at, source: "test", customer: null, text_redacted: redactForLabeling(text), input, search, step: 1, offers: [], auto_search: null }, lots };
  }

  /** The MQ backend line of inquiries.json. */
  mqState(): CloudMqBackend {
    const st = this.mq!.status();
    return {
      state: st.state,
      release: st.release?.release_id ?? null,
      release_source: st.release?.source ?? null,
      last_reply_at: st.last_reply_at,
      error: st.last_error,
      resting_until: st.breaker_open_until,
      no_window_until: st.no_window_until,
      t: st.t_label,
      x5: st.x5,
      fallback: this.aaa ? "aaa-norm" : "none",
      rounds: st.rounds.map(({ at: _at, received_at: _received, ...r }) => r),
    };
  }

  /**
   * inquiries.json: the real inquiries of the last 14 days (at most 300, newest first) and the given tests; with
   * `autoSearch` (kit 0.12.10 - the bridge's switch) each one's automatic search while none is stored.
   */
  async build(db: Db, now: Date, cfg: AgentConfig, tests: readonly CloudInquiry[], opts: { autoSearch?: boolean } = {}): Promise<CloudInquiries> {
    const crm = new CrmRepository(db);
    const since = new Date(now.getTime() - INQUIRY_DAYS * 86_400_000).toISOString();
    const { rows } = await db.query<{ data: unknown; customer: unknown; tg_user_id: string | null; inquiry_no: string | null }>(
      `SELECT i.data, c.data AS customer, t.tg_user_id::text AS tg_user_id, i.inquiry_no
         FROM crm_inquiries i JOIN crm_customers c ON c.customer_id = i.customer_id
         LEFT JOIN crm_tg_contacts t ON t.customer_id = i.customer_id
        WHERE i.created_at >= $1 ORDER BY i.created_at DESC, i.inquiry_id LIMIT $2`,
      [since, INQUIRY_LIMIT],
    );
    const parsed = rows.flatMap((r) => {
      const q = Inquiry.safeParse(r.data);
      const c = CustomerSchema.safeParse(r.customer);
      return q.success && c.success ? [{ q: q.data, customer: c.data, tg: r.tg_user_id, no: r.inquiry_no }] : [];
    });
    // the names to mask in the texts: stored, WhatsApp profile, Telegram first / last name and username
    const names = await customerAliases(db, [...new Set(parsed.map((x) => x.customer.customer_id))]);
    const ids = parsed.map((x) => x.q.inquiry_id);
    const stored = new Map<string, Record<string, unknown>>();
    if (ids.length) {
      const s = await db.query<{ inquiry_id: string; data: Record<string, unknown> }>(
        "SELECT DISTINCT ON (inquiry_id) inquiry_id, data FROM crm_searches WHERE inquiry_id = ANY($1::text[]) ORDER BY inquiry_id, created_at DESC, search_id DESC",
        [ids],
      );
      for (const x of s.rows) stored.set(x.inquiry_id, x.data);
    }
    // kit 0.12.10: the automatic searches tried (crm_auto_searches) - only while the switch is on and AAA can be searched
    const autoSearch = opts.autoSearch === true && (!!this.mq || !!this.aaa);
    const autoRows = new Map<string, { state: string; attempts: number; next_at: Date | string | null; at: Date | string; reason: string | null }>();
    if (autoSearch && ids.length) {
      const a = await db.query<{ inquiry_id: string; state: string; attempts: number; next_at: Date | string | null; at: Date | string; reason: string | null }>(
        "SELECT inquiry_id, state, attempts, next_at, at, reason FROM crm_auto_searches WHERE inquiry_id = ANY($1::text[])",
        [ids],
      );
      for (const x of a.rows) autoRows.set(x.inquiry_id, x);
    }
    const autoSince = now.getTime() - AUTO_SEARCH_DAYS * 86_400_000;
    const autoOf = (q: Inquiry): CloudAutoSearch | null => {
      if (!autoSearch || stored.has(q.inquiry_id)) return null;
      const r = autoRows.get(q.inquiry_id);
      // a failed one past AUTO_SEARCH_DAYS is not tried again (the bridge's window): no next try
      const inWindow = new Date(q.created_at).getTime() >= autoSince;
      if (r && (r.state === "failed" || r.state === "skipped"))
        return { state: r.state, at: new Date(r.at).toISOString(), attempts: r.attempts, next_at: r.state === "failed" && r.next_at && inWindow ? new Date(r.next_at).toISOString() : null, reason: r.reason };
      // stored, then the search was removed: nothing more is tried
      if (r) return null;
      return inWindow ? { state: "waiting", at: null, attempts: 0, next_at: null, reason: null } : null;
    };
    // the offers of lots for these inquiries (kit 0.12.6 - 제시): not drafts, with lots
    const { rows: offerRows } = ids.length
      ? await db.query<{ dispatch_id: string; inquiry_id: string; status: string; created_at: Date | string; decided_at: Date | string | null; send_state: string | null; lot_keys: unknown }>(
          `SELECT dispatch_id, inquiry_id, status, created_at, decided_at, send_state, data->'lot_keys' AS lot_keys FROM crm_dispatches
            WHERE inquiry_id = ANY($1::text[]) AND coalesce(data->>'kind', 'offer') <> 'draft'
              AND jsonb_typeof(data->'lot_keys') = 'array' AND jsonb_array_length(data->'lot_keys') > 0
            ORDER BY created_at DESC, dispatch_id DESC`,
          [ids],
        )
      : { rows: [] };
    const offerKeys = offerRows.flatMap((r) => (Array.isArray(r.lot_keys) ? r.lot_keys.filter((k): k is string => typeof k === "string") : []));
    const lotKeys = [...stored.values()].flatMap((s) => [...(Array.isArray(s.lots) ? s.lots : []), ...(Array.isArray(s.excluded) ? s.excluded : [])].map((l) => record(l)?.lot_key).filter((k): k is string => typeof k === "string"));
    const lots = new Map((lotKeys.length || offerKeys.length ? await crm.getLots([...new Set([...lotKeys, ...offerKeys])]) : []).map((v) => [v.vehicle_id, v]));
    const offersOf = new Map<string, CloudInquiryOffer[]>();
    for (const r of offerRows) {
      const keys = Array.isArray(r.lot_keys) ? r.lot_keys.filter((k): k is string => typeof k === "string") : [];
      const offer: CloudInquiryOffer = {
        dispatch_id: r.dispatch_id,
        status: r.status,
        at: new Date(r.created_at).toISOString(),
        decided_at: r.decided_at ? new Date(r.decided_at).toISOString() : null,
        cars: keys.length,
        vis: keys.map((k) => lots.get(k)?.vis).filter((v): v is string => typeof v === "string" && VIS_RE.test(v)),
        send_state: r.send_state,
      };
      offersOf.set(r.inquiry_id, [...(offersOf.get(r.inquiry_id) ?? []), offer]);
    }

    // the norm/ days from today (kit 0.12.8 - owner ①: every lot in auction now or scheduled; 0.12.9 - no day limit, Q169),
    // only when an inquiry needs it
    let world: AaaWorld | null = null;
    let backendError: string | null = null;
    let dates: string[] = [];
    if (this.aaa) {
      try {
        world = await this.aaa.openLive(now);
        dates = world.dates;
      } catch (err) {
        backendError = err instanceof AaaDataError ? err.message : "AAA 데이터를 읽지 못했습니다 — VM 로그를 확인하세요";
        this.log(`cloud-sync aaa-norm error=${(err as Error).name || "Error"}`);
      }
    }
    const cfgKey = hash(cfg);
    const at = now.toISOString();
    // a live search of a real inquiry is kept for the KST hour, the release and the round states: lots open, pass and
    // close during an auction day (출품 창, §3 D19), so a day-long cache would offer what is no longer on sale
    const rounds = this.rounds;
    const slot = `${kstHourStart(now)}|${rounds?.version() ?? 0}`;
    const mqKey = this.mq ? `mq|${this.mq.release()}|${slot}|${cfgKey}` : null;
    let runs = 0;
    const keep = new Set<string>();
    const inquiries: CloudInquiry[] = [];
    for (const { q, customer, tg, no } of parsed) {
      const s = stored.get(q.inquiry_id);
      let search: CloudSearch;
      let input: CloudInquiryInput;
      const cached = this.runs.get(q.inquiry_id);
      const liveKey = mqKey ? `${mqKey}|${hash(q)}` : null;
      const budget = () => runs < (this.opts.maxRunsPerPass ?? 20);
      let mqFailed: string | null = null;
      let found: { search: CloudSearch; input: CloudInquiryInput } | null = null;
      if (s) {
        found = { search: storedSearch(s, lots, MAX_LIST_HITS), input: inquiryInput(q, typeof s.mode === "string" && record(s.scope) ? (s as unknown as TargetingResult) : null) };
      } else if (liveKey) {
        // 1. live MQ search (cached for the day and release)
        if (cached?.key === liveKey) found = cached;
        else if ((mqFailed = this.mq!.unavailable() ?? this.mq!.windowUnavailable()) === null) {
          if (budget()) {
            runs += 1;
            const live = await this.tryMq(q, customer, at, cfg, MAX_LIST_HITS);
            if (live && "search" in live) {
              found = live;
              this.runs.set(q.inquiry_id, { key: liveKey, ...live });
            } else mqFailed = live?.failed ?? "MQ 검색 실패";
          } else found = cached ?? { search: emptySearch("mq", NOTE_PENDING_MQ), input: inquiryInput(q) };
        }
        if (found) keep.add(q.inquiry_id);
      }
      if (found) ({ search, input } = found);
      else if (world) {
        // 2. norm/ dry run (also when the MQ search could not answer)
        const key = `${world.key}|${slot}|${hash(q)}|${cfgKey}`;
        keep.add(q.inquiry_id);
        if (cached?.key === key) ({ search, input } = cached);
        else if (budget()) {
          runs += 1;
          try {
            const run = await runAaaSearch(world.world, q, customer, at, cfg, { rounds: rounds ? (k) => rounds.lookup(k) : null });
            search = aaaSearch(world, run, at, cfg, MAX_LIST_HITS, true, rounds);
            input = inquiryInput(q, run.result);
            this.runs.set(q.inquiry_id, { key, search, input, lots: hitLots(run, MAX_LIST_HITS) });
          } catch (err) {
            this.log(`cloud-sync aaa-norm inquiry error=${(err as Error).name || "Error"}`);
            search = { ...emptySearch("aaa-norm", aaaNote(world)), error: "시험 대역 검색을 하지 못했습니다 — VM 로그를 확인하세요" };
            input = inquiryInput(q);
          }
        } else ({ search, input } = cached ?? { search: emptySearch("aaa-norm", NOTE_PENDING), input: inquiryInput(q) });
      } else {
        // 3. none
        search = noneSearch(q, customer, q.created_at, cfg, backendError ?? mqFailed);
        input = inquiryInput(q);
      }
      if (mqFailed && !found) search = { ...search, note: fallbackNote(mqFailed, search.note, search.backend) };
      const offers = offersOf.get(q.inquiry_id) ?? [];
      inquiries.push({
        id: q.inquiry_id,
        no,
        target: inquiryTarget(q),
        // what AAA returned for it: the group of the stored search's first pick
        target_aaa: s ? search.hits.find((h) => h.picked)?.group ?? null : null,
        at: new Date(q.created_at).toISOString(),
        source: q.source,
        customer: { customer_id: customer.customer_id, name: customer.name, phone_last4: last4(customer.phone), channel: customer.channel, tg_last4: last4(tg) },
        text_redacted: q.text ? redactForLabeling(q.text, names.get(customer.customer_id) ?? customerNames(customer.name)) : null,
        input,
        search,
        // 3 제시: an offer waiting or approved - a rejected one stays in offers (the history) but presented nothing
        step: offers.some((o) => o.status !== "rejected") ? 3 : s ? 2 : 1,
        offers,
        auto_search: autoOf(q),
      });
    }
    for (const id of [...this.runs.keys()]) if (!keep.has(id)) this.runs.delete(id);
    const all = [...inquiries, ...tests].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
    const adhoc = await new AdhocSearchRepository(db).list(new Date(now.getTime() - ADHOC_DAYS * 86_400_000).toISOString(), MAX_ADHOC);
    return {
      schema_version: 1,
      generated_at: at,
      days: INQUIRY_DAYS,
      backend: {
        kind: this.mq ? "mq" : this.aaa ? "aaa-norm" : "none",
        bucket: this.aaa?.bucket ?? null,
        dates,
        latest: dates.at(-1) ?? null,
        scope: world?.scope ?? null,
        error: backendError,
        ...(this.mq ? { mq: this.mqState() } : {}),
      },
      inquiries: all,
      auto_search: autoSearch,
      adhoc_days: ADHOC_DAYS,
      adhoc,
    };
  }
}

/** The lot key of each hit shown (at most `maxHits`), in the hits' order - for their photo reference (kit 0.12.8). */
export function hitKeys(run: Pick<AaaRun, "hits">, maxHits: number): string[] {
  return run.hits.slice(0, maxHits).map((h) => h.lot_key);
}

/** VIS -> lot key of a dry run's hits shown (at most `maxHits`), each VIS once - for the search's photos. */
export function hitLots(run: Pick<AaaRun, "hits">, maxHits: number): Array<{ vis: string; lot_key: string }> {
  const out = new Map<string, string>();
  for (const h of run.hits.slice(0, maxHits)) if (h.vis && VIS_RE.test(h.vis) && !out.has(h.vis)) out.set(h.vis, h.lot_key);
  return [...out].map(([vis, lot_key]) => ({ vis, lot_key }));
}

/** Real inquiries since midnight KST (the summary count). */
export async function inquiriesToday(db: Db, now: Date): Promise<number> {
  const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_inquiries WHERE created_at >= $1", [kstDayStart(now)]);
  return rows[0]?.n ?? 0;
}
