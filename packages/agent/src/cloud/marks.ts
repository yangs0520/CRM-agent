/**
 * state/marks.json (kit 0.12.5): the AAA tracking of customers' inquiries for the screen - per inquiry with cars or events
 * in the last 60 days (newest activity first, at most 200) the cars marked at the collector (active first, then the
 * newest asked for; 50 at most) with their status, where they came from and their auction events (newest first, 10 at
 * most per car), the inquiry's last 5 mark requests and whether this VM can send any (`available`, else `off` - why).
 *
 * A car is shown by its VIS and its auction house (from the lot key's first part only - "K Car" · "오토벨" · "KOLON");
 * never the lot key. Events carry the collector's lot description, history, prices (만원) and results: a RESULT's hammer
 * price is for the owner's screen only ("낙찰가는 내부 확인용 — 고객에게 보내지 않음"), never sent to a customer. One car
 * per mark: a car asked for on two of its lots (a relisting the collector marked once) is shown once. Events of a mark
 * no car row holds (a car asked for again under a new mark after a clear, or rows the CRM lost) are a car of their own
 * (status marked, source screen - active until an EXPIRED event of it, or a clear the collector did after its newest
 * event, ends it: the collector sends nothing for a mark a clear ended). Request errors are the CRM's words: why the
 * broker did not take it, why the CRM did not send it, or the collector's token in Korean.
 */
import { siteOfLotKey, type PhotoSite, type TrackKind } from "../studio/contract.js";
import { MARK_NO_LOTS } from "../studio/marks.js";
import type { Db } from "../storage/db.js";
import { MarkRepository, type MarkEnded, type MarkRequestKind, type MarkRequestRow, type MarkRequestSource, type MarkRowStatus, type MarkSource, type TrackEventRow } from "../storage/marks.js";
import { inquiryNos } from "../storage/repository.js";

/** Inquiries with cars or events of this many days are listed, at most MARKS_LIMIT. */
export const MARKS_DAYS = 60;
export const MARKS_LIMIT = 200;
/** Per inquiry: cars, requests; per car: events. */
export const MARK_CARS_LIMIT = 50;
export const MARK_REQUESTS_LIMIT = 5;
export const MARK_EVENTS_LIMIT = 10;

export interface CloudTrackEvent {
  kind: TrackKind;
  at: string;
  lot: { date: string; site: PhotoSite | null; venue: string; lane: string; no: string; maker: string; name: string; year: number | null; km: number | null; start_manwon: number | null } | null;
  history: string | null;
  price: { old_manwon: number; new_manwon: number } | null;
  result: { status: string; hammer_manwon: number | null; reason: string | null } | null;
  other: string | null;
  expired: { days: number; last_date: string } | null;
}

export interface CloudMarkCar {
  vis: string | null;
  /** "K Car" · "오토벨" · "KOLON" from the lot key's first part only; null for anything else. */
  house: string | null;
  status: MarkRowStatus;
  active: boolean;
  source: MarkSource;
  since: string | null;
  until: string | null;
  ended: MarkEnded | null;
  /** Newest first, at most 10 (the events of the car's mark). */
  events: CloudTrackEvent[];
}

export interface CloudMarkRequest {
  kind: MarkRequestKind;
  source: MarkRequestSource;
  dispatch_id: string | null;
  screen_request: string | null;
  at: string;
  /** The broker confirmed it. */
  sent: boolean;
  answered_at: string | null;
  /** Why it went wrong (Korean): the broker's refusal, or the collector's error. */
  error: string | null;
}

export interface CloudMarkInquiry {
  inquiry_id: string;
  /** Kit 0.12.8: the inquiry's 탐색번호 (INQ_YYMMDD-NNN since kit 0.12.9) - the customer card names an inquiry older than inquiries.json by it; null when the CRM has no such inquiry. */
  inquiry_no: string | null;
  customer_id: string;
  /** Cars active now. */
  active: number;
  /** Newest first, at most 5. */
  requests: CloudMarkRequest[];
  /** Active first, then newest; at most 50. */
  cars: CloudMarkCar[];
}

export interface CloudMarks {
  v: 1;
  generated_at: string;
  /** Mark requests can be sent (the studio flow has a publisher). */
  available: boolean;
  /** Why not (Korean); null while available. */
  off: string | null;
  /** Marks or events in the last 60 days, newest activity first, at most 200. */
  inquiries: CloudMarkInquiry[];
}

const HOUSES: Readonly<Record<PhotoSite, string>> = { kcar: "K Car", glovis: "오토벨", kolon: "KOLON" };
/** The auction house of a lot key, from its first part only. */
export const markHouse = (lotKey: string | null): string | null => {
  const site = lotKey ? siteOfLotKey(lotKey) : null;
  return site ? HOUSES[site] : null;
};

/** The CRM's own bad-ref: an approved proposal whose inquiry or customer id is not of the contract's shape (never sent). */
export const MARK_BAD_REF_OWN = "문의 · 고객 번호가 추적 요청 모양이 아니라 보내지 않았습니다";

/** A request's error in the screen's words: the broker's (Korean, as kept), else the collector's token, else the CRM's own. */
export function markRequestError(r: Pick<MarkRequestRow, "sent_at" | "send_error" | "error">): string | null {
  if (r.sent_at === null && r.send_error) return r.send_error;
  // a row the CRM never sent: its own token (MarkFlow.autoMarkApproved)
  if (r.sent_at === null && r.error === "bad-ref") return MARK_BAD_REF_OWN;
  switch (r.error) {
    case null:
      return null;
    case "bad-ref":
      return "수집기가 요청 모양을 받지 않았습니다 (bad-ref)";
    case "internal":
      return "수집기 처리 오류 (internal) — 잠시 뒤 다시";
    case "no-lots":
      // the CRM's own: a vehicle proposal none of whose lots the collector could take (never sent)
      return MARK_NO_LOTS;
    default:
      return `수집기 오류 (${r.error})`;
  }
}

/** An event as marks.json shows it, field by field (jsonb keeps its own key order). */
function cloudEvent(e: TrackEventRow): CloudTrackEvent {
  const d = e.data;
  const l = d.lot;
  return {
    kind: e.kind,
    at: e.at,
    lot: l ? { date: l.date, site: l.site, venue: l.venue, lane: l.lane, no: l.no, maker: l.maker, name: l.name, year: l.year, km: l.km, start_manwon: l.start_manwon } : null,
    history: d.history ?? null,
    price: d.price ? { old_manwon: d.price.old_manwon, new_manwon: d.price.new_manwon } : null,
    result: d.result ? { status: d.result.status, hammer_manwon: d.result.hammer_manwon, reason: d.result.reason } : null,
    other: d.other ?? null,
    expired: d.expired ? { days: d.expired.days, last_date: d.expired.last_date } : null,
  };
}

/**
 * Strip hammer_manwon before any customer-outbound message (D-045 Q2-5 · owner rule "낙찰가는 내부 확인용 — 고객에게 보내지 않음").
 * Operator screen state/marks.json keeps hammer_manwon; outbound customer copy always zeroes/nulls it.
 */
export function sanitizeCloudTrackEventForCustomer(e: CloudTrackEvent): CloudTrackEvent {
  return {
    ...e,
    result: e.result ? { status: e.result.status, hammer_manwon: null, reason: e.result.reason } : null,
  };
}

/**
 * Customer-outbound view of a single inquiry's tracked cars & events (`D-045` Q2-5).
 * Enforces `sanitizeCloudTrackEventForCustomer` on every event so `hammer_manwon` never leaves internal operator views.
 */
export async function buildCustomerInquiryMarks(db: Db, inquiryId: string, now: Date): Promise<CloudMarkInquiry | null> {
  const full = await buildMarks(db, now, { available: true });
  const found = full.inquiries.find((q) => q.inquiry_id === inquiryId);
  if (!found) return null;
  return {
    ...found,
    cars: found.cars.map((car) => ({
      ...car,
      events: car.events.map(sanitizeCloudTrackEventForCustomer),
    })),
  };
}

const markGroupKey = (x: { mark_oid?: string | null; mark_id: number | null }): string | null =>
  x.mark_oid ?? (x.mark_id !== null ? String(x.mark_id) : null);

export async function buildMarks(db: Db, now: Date, opts: { available: boolean; off?: string | null }): Promise<CloudMarks> {
  const repo = new MarkRepository(db);
  const since = new Date(now.getTime() - MARKS_DAYS * 86_400_000).toISOString();
  const recent = await repo.recentInquiries(since, MARKS_LIMIT);
  const ids = recent.map((r) => r.inquiry_id);
  const marks = await repo.marksOf(ids);
  const requests = await repo.requestsOf(ids, MARK_REQUESTS_LIMIT);
  const events = await repo.eventsOf(ids, MARK_EVENTS_LIMIT);
  const clears = await repo.lastClears(ids);
  const nos = await inquiryNos(db, ids);
  return {
    v: 1,
    generated_at: now.toISOString(),
    available: opts.available,
    off: opts.available ? null : opts.off ?? null,
    inquiries: recent.map((q) => {
      const rows = marks.filter((m) => m.inquiry_id === q.inquiry_id);
      const evs = events.filter((e) => e.inquiry_id === q.inquiry_id);
      // Map legacy numeric mark_id -> mark_oid when a migrated car row carries both, so historical MQ events stay grouped.
      const markIdAlias = new Map<number, string>();
      for (const m of rows) {
        if (m.mark_id !== null && m.mark_oid) markIdAlias.set(m.mark_id, m.mark_oid);
      }
      const byMark = new Map<string, TrackEventRow[]>();
      for (const e of evs) {
        const key = e.mark_oid ?? (e.mark_id !== null ? (markIdAlias.get(e.mark_id) ?? String(e.mark_id)) : null);
        if (key !== null) byMark.set(key, [...(byMark.get(key) ?? []), e]);
      }
      // one car per mark: a car asked for on two lots of it (a relisting) is the one shown first
      const cars: Array<CloudMarkCar & { order: string }> = [];
      const shown = new Set<string>();
      for (const m of rows) {
        const key = markGroupKey(m);
        if (key !== null && shown.has(key)) continue;
        if (key !== null) shown.add(key);
        cars.push({
          vis: m.vis, house: markHouse(m.lot_key), status: m.status, active: m.active, source: m.source, since: m.since, until: m.until, ended: m.ended,
          events: (key !== null ? byMark.get(key) ?? [] : []).map(cloudEvent), order: m.created_at,
        });
      }
      // events of a mark no car row holds: a car of their own - tracked unless the collector said it expired or a clear
      // it did came after the newest event (a cleared mark gets no event)
      const cleared = clears.get(q.inquiry_id) ?? null;
      for (const [markKey, list] of byMark) {
        if (shown.has(markKey)) continue;
        const expiry = list.find((e) => e.kind === "EXPIRED");
        const first = list[list.length - 1]!;
        const clear = !expiry && cleared !== null && Date.parse(cleared) >= Date.parse(list[0]!.at) ? cleared : null;
        cars.push({
          vis: list.find((e) => e.vis)?.vis ?? null, house: markHouse(list.find((e) => e.lot_key)?.lot_key ?? null), status: "marked", active: !expiry && !clear, source: "screen",
          since: first.at, until: expiry?.at ?? clear, ended: expiry ? "expired" : clear ? "cleared" : null, events: list.map(cloudEvent), order: first.at,
        });
      }
      cars.sort((a, b) => Number(b.active) - Number(a.active) || b.order.localeCompare(a.order));
      return {
        inquiry_id: q.inquiry_id,
        inquiry_no: nos.get(q.inquiry_id) ?? null,
        customer_id: q.customer_id,
        active: cars.filter((c) => c.active).length,
        requests: requests
          .filter((r) => r.inquiry_id === q.inquiry_id)
          .map((r) => ({ kind: r.kind, source: r.source, dispatch_id: r.dispatch_id, screen_request: r.screen_request, at: r.created_at, sent: r.sent_at !== null, answered_at: r.answered_at, error: markRequestError(r) })),
        cars: cars.slice(0, MARK_CARS_LIMIT).map(({ order: _order, ...c }) => c),
      };
    }),
  };
}
