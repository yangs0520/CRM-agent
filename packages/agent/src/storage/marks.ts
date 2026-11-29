/**
 * crm_mark_requests · crm_marks · crm_track_events (migration 018_marks, kit 0.12.5, collector v7.12.21): the CRM's
 * marks of an inquiry's cars at the collector (AAA) and the auction events the collector sends back per customer -
 * studio/marks.ts MarkFlow sends the requests over MQ /studio and applies the answers here.
 *
 *   requests  one row per request id (32 lowercase hex = the message correlation id): mark.set (its cars as sent,
 *             [{lot_key, vis}]), mark.clear or mark.list of one inquiry, where it came from (an approved vehicle
 *             proposal, the screen, the customer's deal end), whether the broker confirmed it, the answer and the
 *             collector's error token. create is idempotent; the first answer is applied, a later one is a duplicate
 *             (mark.state: a newer one is applied again - a list is always current)
 *   marks     one row per (inquiry, lot) as the CRM asked for it: requested until mark.result says what the collector
 *             did (marked · already · unmarked · not_marked · unknown_lot · no_identity, or refused after an error
 *             answer), active while the collector tracks it, why it ended (cleared · expired · unmarked); a car asked
 *             for again while it is not active starts over (requested, since · until · ended cleared, created_at the
 *             new request's - the deal-end clear counts only marks made before the deal ended)
 *   events    track.event as received (one row per inquiry, mark, kind, time and lot - a repeat is dropped); EXPIRED
 *             ends the car's row (its mark id)
 *
 * Lot keys stay in this database and in requests to the collector - never in a state file, on a screen or in a log.
 */
import type { MarkResult, MarkState, MarkStatus, TrackEvent, TrackEvents, TrackKind } from "../studio/contract.js";
import type { Db, Queryable } from "./db.js";
import { notCancelledSql } from "./repository.js";

export type MarkRequestKind = "set" | "clear" | "list";
export type MarkRequestSource = "dispatch" | "screen" | "deal_end";
export type MarkSource = "dispatch" | "screen";
export type MarkRowStatus = "requested" | MarkStatus | "refused";
export type MarkEnded = "cleared" | "expired" | "unmarked";
export type MarkTransportMode = "mq" | "dual" | "ledger";
export type MarkDecisionState = "pending" | "accepted" | "done" | "rejected" | "expired" | "superseded";

/** A car of a mark.set as sent: the lot (opaque) and its VIS when known. */
export interface MarkRequestVehicle {
  lot_key: string;
  vis: string | null;
}

/** The answer kept on a request: mark.result or mark.state as parsed, with the envelope's time. */
export type MarkAnswer = { at: string } & (MarkResult | MarkState);

export interface MarkRequestRow {
  request_id: string;
  kind: MarkRequestKind;
  source: MarkRequestSource;
  /** The Apps Script request id (MARK_SET · MARK_CLEAR · MARK_LIST); null for the automatic ones. */
  screen_request: string | null;
  /** The approved vehicle proposal a set came from; null otherwise. */
  dispatch_id: string | null;
  inquiry_id: string;
  customer_id: string;
  country: string | null;
  vehicles: MarkRequestVehicle[];
  requested_by: string;
  created_at: string;
  /** The broker confirmed it; null = not (send_error says why). */
  sent_at: string | null;
  send_error: string | null;
  /** Sent once more (no answer for 30 minutes). */
  resent_at: string | null;
  answered_at: string | null;
  answer: MarkAnswer | null;
  /** The collector's error token (bad-ref · internal · other), or the CRM's own: no-lots (nothing it could send). */
  error: string | null;
  /** P4-3 (029_marks_ledger): crm.mark_set:<req_id> or crm.mark_clear:<req_id> when proposed over REQ; null on legacy MQ rows. */
  request_oid?: string | null;
  /** P4-3 (029_marks_ledger): transport mode active when created ('mq' | 'dual' | 'ledger'). */
  transport?: MarkTransportMode;
  /** P4-3 (029_marks_ledger): LED_REQ decision.state. */
  decision_state?: MarkDecisionState | null;
  /** P4-3 (029_marks_ledger): LED_REQ decision.reason_code (OK · OK_PARTIAL · SUPERSEDED · bad-ref …). */
  decision_reason?: string | null;
}

export interface MarkRow {
  inquiry_id: string;
  lot_key: string;
  customer_id: string;
  vis: string | null;
  mark_id: number | null;
  status: MarkRowStatus;
  active: boolean;
  source: MarkSource;
  /** The set request that asked for it last (while it is not active). */
  request_id: string;
  since: string | null;
  until: string | null;
  ended: MarkEnded | null;
  created_at: string;
  updated_at: string;
  /** P4-3 (029_marks_ledger): aaa.mark:MK-<id> OID on MRK; null on legacy MQ rows. */
  mark_oid?: string | null;
  /** P4-3 (029_marks_ledger): VIS:<vis8> or LOT:<5-part> shared key (never P:<plate>). */
  vehicle_key?: string | null;
  /** P4-3 (029_marks_ledger): prior LOT:<5-part> preserved on LOT -> VIS promotion. */
  vehicle_key_prev?: string | null;
  /** P4-3 (029_marks_ledger): latest applied MRK sync_rev. */
  ledger_sync_rev?: number | null;
}

/** What an event carries besides its kind, time, lot and car (the data column). */
export type TrackEventData = Pick<TrackEvent, "lot" | "history" | "price" | "result" | "other" | "expired">;

export interface TrackEventRow {
  id: number;
  inquiry_id: string;
  customer_id: string;
  mark_id: number | null;
  kind: TrackKind;
  at: string;
  lot_key: string | null;
  vis: string | null;
  data: TrackEventData;
  request_id: string;
  received_at: string;
  /** P4-3 (029_marks_ledger): MRK aaa.track_event idempotency key ((event_id, inquiry_id) unique). */
  event_id?: string | null;
  /** P4-3 (029_marks_ledger): MRK aaa.mark:MK-<id> target OID. */
  mark_oid?: string | null;
}

/** What an answer did: applied, duplicate (answered already - nothing changed but a newer stored answer), unknown. */
export type MarkAnswerOutcome = "applied" | "duplicate" | "unknown";

/** An approved vehicle proposal to mark (MarkFlow.autoMarkApproved). */
export interface DispatchToMark {
  dispatch_id: string;
  inquiry_id: string;
  customer_id: string;
  /** The customer's country when it is ISO 3166-1 alpha-2 (upper-cased); else null. */
  country: string | null;
  /** The proposal's lots in its order, with their VIS from crm_lots where known. */
  vehicles: MarkRequestVehicle[];
}

/** An inquiry whose customer's deals have all ended after its newest mark (MarkFlow.clearEndedDeals). */
export interface EndedInquiry {
  inquiry_id: string;
  customer_id: string;
  /** The customer's last deal end (ISO). */
  ended: string;
}

/** The newest of an inquiry's marks, events and requests (marks.json). */
export interface MarkInquiryActivity {
  inquiry_id: string;
  customer_id: string;
  at: string;
}

type Ts = Date | string | null;
const iso = (v: Ts): string | null => (v === null ? null : new Date(v).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const REQUEST_COLUMNS =
  "request_id, kind, source, screen_request, dispatch_id, inquiry_id, customer_id, country, vehicles, requested_by, created_at, sent_at, send_error, resent_at, answered_at, answer, error, request_oid, transport, decision_state, decision_reason";
type RawRequest = Omit<MarkRequestRow, "created_at" | "sent_at" | "resent_at" | "answered_at"> & { created_at: Ts; sent_at: Ts; resent_at: Ts; answered_at: Ts };
const toRequest = (r: RawRequest): MarkRequestRow => ({
  ...r,
  vehicles: Array.isArray(r.vehicles) ? r.vehicles : [],
  created_at: iso(r.created_at)!,
  sent_at: iso(r.sent_at),
  resent_at: iso(r.resent_at),
  answered_at: iso(r.answered_at),
});

const MARK_COLUMNS =
  "inquiry_id, lot_key, customer_id, vis, mark_id::text AS mark_id, status, active, source, request_id, since, until, ended, created_at, updated_at, mark_oid, vehicle_key, vehicle_key_prev, ledger_sync_rev::text AS ledger_sync_rev";
type RawMark = Omit<MarkRow, "mark_id" | "ledger_sync_rev" | "since" | "until" | "created_at" | "updated_at"> & {
  mark_id: string | null;
  ledger_sync_rev: string | null;
  since: Ts;
  until: Ts;
  created_at: Ts;
  updated_at: Ts;
};
const toMark = (r: RawMark): MarkRow => ({
  ...r,
  mark_id: num(r.mark_id),
  ledger_sync_rev: num(r.ledger_sync_rev),
  since: iso(r.since),
  until: iso(r.until),
  created_at: iso(r.created_at)!,
  updated_at: iso(r.updated_at)!,
});

const EVENT_COLUMNS = "id::text AS id, inquiry_id, customer_id, mark_id::text AS mark_id, kind, at, lot_key, vis, data, request_id, received_at, event_id, mark_oid";
type RawEvent = Omit<TrackEventRow, "id" | "mark_id" | "at" | "received_at"> & { id: string; mark_id: string | null; at: Ts; received_at: Ts };
const toEvent = (r: RawEvent): TrackEventRow => ({ ...r, id: Number(r.id), mark_id: num(r.mark_id), at: iso(r.at)!, received_at: iso(r.received_at)! });

/**
 * A set request whose inquiry was cleared after it (a clear request made later) is not sent any more: sent after the
 * clear, the collector would mark the cars again.
 */
const NOT_CLEARED_SINCE = `NOT (r.kind = 'set' AND EXISTS (SELECT 1 FROM crm_mark_requests c WHERE c.inquiry_id = r.inquiry_id AND c.kind = 'clear' AND c.created_at > r.created_at))`;
/**
 * A clear never goes after a newer set of its inquiry went: mark.clear {inquiryId} ends every mark of the inquiry, the
 * newer set's too (MarkFlow sends a set's older unsent clears before it, so this is only a clear that failed while the
 * set went, or one whose answer never came).
 */
const NOT_SET_SINCE = `NOT (r.kind = 'clear' AND EXISTS (SELECT 1 FROM crm_mark_requests s WHERE s.inquiry_id = r.inquiry_id AND s.kind = 'set' AND s.created_at > r.created_at AND s.sent_at IS NOT NULL))`;
/** A collector status that changed nothing at the collector: an active car keeps its row as it is. */
const NOTHING_DONE = ["not_marked", "unknown_lot", "no_identity"];

export class MarkRepository {
  constructor(readonly db: Db) {}

  /**
   * A new request and, for a set, its cars as requested rows - in one transaction. When the request id exists already,
   * that row as it is (created false, nothing changed). A car asked for again: an active one keeps its status, row and
   * request; any other starts over (requested, not active, since · until · ended cleared, created_at = `at`).
   */
  async createRequest(p: {
    request_id: string;
    kind: MarkRequestKind;
    source: MarkRequestSource;
    screen_request: string | null;
    dispatch_id: string | null;
    inquiry_id: string;
    customer_id: string;
    country: string | null;
    vehicles: readonly MarkRequestVehicle[];
    requested_by: string;
    at: string;
    /** A row that will never be sent (no-lots): the token. */
    error?: string | null;
  }): Promise<{ row: MarkRequestRow; created: boolean }> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<RawRequest>(
        `INSERT INTO crm_mark_requests (request_id, kind, source, screen_request, dispatch_id, inquiry_id, customer_id, country, vehicles, requested_by, created_at, error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12) ON CONFLICT (request_id) DO NOTHING RETURNING ${REQUEST_COLUMNS}`,
        [p.request_id, p.kind, p.source, p.screen_request, p.dispatch_id, p.inquiry_id, p.customer_id, p.country, JSON.stringify(p.vehicles), p.requested_by, p.at, p.error ?? null],
      );
      if (!rows[0]) return { row: (await this.getRequest(p.request_id, tx))!, created: false };
      if (p.kind === "set" && p.vehicles.length && !p.error) {
        await tx.query(
          `INSERT INTO crm_marks (inquiry_id, lot_key, customer_id, vis, status, active, source, request_id, created_at, updated_at)
           SELECT $1, x.lot_key, $2, x.vis, 'requested', false, $3, $4, $5, $5 FROM jsonb_to_recordset($6::jsonb) AS x(lot_key text, vis text)
           ON CONFLICT (inquiry_id, lot_key) DO UPDATE SET
             customer_id = EXCLUDED.customer_id,
             vis = coalesce(EXCLUDED.vis, crm_marks.vis),
             status = CASE WHEN crm_marks.active THEN crm_marks.status ELSE 'requested' END,
             source = CASE WHEN crm_marks.active THEN crm_marks.source ELSE EXCLUDED.source END,
             request_id = CASE WHEN crm_marks.active THEN crm_marks.request_id ELSE EXCLUDED.request_id END,
             since = CASE WHEN crm_marks.active THEN crm_marks.since END,
             until = CASE WHEN crm_marks.active THEN crm_marks.until END,
             ended = CASE WHEN crm_marks.active THEN crm_marks.ended END,
             created_at = CASE WHEN crm_marks.active THEN crm_marks.created_at ELSE EXCLUDED.created_at END,
             updated_at = EXCLUDED.updated_at`,
          [p.inquiry_id, p.customer_id, p.source === "deal_end" ? "screen" : p.source, p.request_id, p.at, JSON.stringify(p.vehicles)],
        );
      }
      return { row: toRequest(rows[0]), created: true };
    });
  }

  async getRequest(requestId: string, q: Queryable = this.db): Promise<MarkRequestRow | null> {
    const { rows } = await q.query<RawRequest>(`SELECT ${REQUEST_COLUMNS} FROM crm_mark_requests WHERE request_id = $1`, [requestId]);
    return rows[0] ? toRequest(rows[0]) : null;
  }

  /** The broker confirmed the request. */
  async markSent(requestId: string, at: string, q: Queryable = this.db): Promise<void> {
    await q.query("UPDATE crm_mark_requests SET sent_at = coalesce(sent_at, $2), send_error = NULL WHERE request_id = $1", [requestId, at]);
  }

  /** The request was not confirmed: why (Korean, no secret). */
  async markSendError(requestId: string, error: string, q: Queryable = this.db): Promise<void> {
    await q.query("UPDATE crm_mark_requests SET send_error = left($2, 200) WHERE request_id = $1", [requestId, error]);
  }

  /** The request went again (no answer, or an internal one): the time of the latest. */
  async markResent(requestId: string, at: string, q: Queryable = this.db): Promise<void> {
    await q.query("UPDATE crm_mark_requests SET resent_at = $2 WHERE request_id = $1", [requestId, at]);
  }

  /**
   * A newer request of the inquiry came first (checked under the inquiry's lock, just before a send): for a set, a clear
   * made after it; for a clear, a set made after it that went. A list never.
   */
  async superseded(row: Pick<MarkRequestRow, "request_id" | "kind" | "inquiry_id" | "created_at">, q: Queryable = this.db): Promise<boolean> {
    if (row.kind === "list") return false;
    const { rows } = await q.query(
      row.kind === "set"
        ? "SELECT 1 FROM crm_mark_requests WHERE inquiry_id = $1 AND kind = 'clear' AND created_at > $2 LIMIT 1"
        : "SELECT 1 FROM crm_mark_requests WHERE inquiry_id = $1 AND kind = 'set' AND created_at > $2 AND sent_at IS NOT NULL LIMIT 1",
      [row.inquiry_id, row.created_at],
    );
    return rows.length > 0;
  }

  /**
   * mark.result of a set or a clear, under a row lock. The first answer is applied: a set's cars by their lot (only
   * the lots the request sent) - marked · already: active, the collector's mark id, since kept or the answer's time;
   * unmarked: ended at the answer's time; not_marked · unknown_lot · no_identity: not active (an active car stays as it
   * is - the collector changed nothing) - and, after an error answer, the request's cars still requested are refused; a
   * clear's answer ends every active car of the inquiry (and every car asked for before the clear that never got an
   * answer) at the answer's time. A later answer is a duplicate (the stored answer replaced when its time is newer) -
   * unless the one applied was internal: the collector keeps no such answer and does the request again when it is sent
   * again, so its answer is applied. An answer of no request (or of a list) is unknown.
   */
  async answerResult(requestId: string, result: MarkResult, at: string, receivedAt: string): Promise<{ outcome: MarkAnswerOutcome; kind: MarkRequestKind | null }> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<RawRequest>(`SELECT ${REQUEST_COLUMNS} FROM crm_mark_requests WHERE request_id = $1 FOR UPDATE`, [requestId]);
      const row = rows[0] ? toRequest(rows[0]) : null;
      if (!row || row.kind === "list") return { outcome: "unknown", kind: row?.kind ?? null };
      if (row.answered_at && (row.error !== "internal" || (row.answer && Date.parse(at) <= Date.parse(row.answer.at)))) {
        if (!row.answer || Date.parse(at) > Date.parse(row.answer.at)) await tx.query("UPDATE crm_mark_requests SET answer = $2::jsonb WHERE request_id = $1", [requestId, JSON.stringify({ at, ...result })]);
        return { outcome: "duplicate", kind: row.kind };
      }
      if (row.kind === "set") {
        const sent = new Set(row.vehicles.map((v) => v.lot_key));
        for (const v of result.vehicles) {
          if (!sent.has(v.lotKey)) continue;
          const on = v.status === "marked" || v.status === "already";
          await tx.query(
            `UPDATE crm_marks SET status = $3, active = $4, mark_id = coalesce($5::bigint, mark_id), vis = coalesce($6, vis),
                    since = CASE WHEN $4 THEN coalesce(since, $7::timestamptz) ELSE since END,
                    until = CASE WHEN $4 THEN NULL WHEN $3 = 'unmarked' THEN $7::timestamptz ELSE until END,
                    ended = CASE WHEN $4 THEN NULL WHEN $3 = 'unmarked' THEN 'unmarked' ELSE ended END,
                    updated_at = $8
              WHERE inquiry_id = $1 AND lot_key = $2 AND NOT (active AND $3 = ANY($9::text[]))`,
            [row.inquiry_id, v.lotKey, v.status, on, v.markId, v.vis, at, receivedAt, NOTHING_DONE],
          );
        }
        // the collector refused the request (bad-ref) or failed (internal): its cars still waiting are refused
        if (result.error) await tx.query("UPDATE crm_marks SET status = 'refused', updated_at = $2 WHERE request_id = $1 AND status = 'requested'", [requestId, receivedAt]);
      } else if (!result.error) {
        await tx.query(
          `UPDATE crm_marks SET active = false, until = $2, ended = 'cleared', updated_at = $3
            WHERE inquiry_id = $1 AND (active OR (status = 'requested' AND ended IS NULL AND created_at <= $4))`,
          [row.inquiry_id, at, receivedAt, row.created_at],
        );
      }
      await tx.query(
        "UPDATE crm_mark_requests SET answer = $2::jsonb, answered_at = $3, sent_at = coalesce(sent_at, $3), send_error = NULL, error = $4 WHERE request_id = $1",
        [requestId, JSON.stringify({ at, ...result }), receivedAt, result.error],
      );
      return { outcome: "applied", kind: row.kind };
    });
  }

  /**
   * mark.state of a list request, under a row lock: each mark of the inquiry goes to the car row of its lot and every
   * row holding its mark id (a car asked for on two lots the collector marked once) - each row once, the newest mark
   * first (the collector lists active first and newest first): active, mark id, since, until; a car the collector
   * tracks is marked, one it stopped tracking without a reason the CRM knows is expired - but a car asked for again
   * (requested, waiting for a newer set's answer) is not ended by an old mark. Cars the CRM does not hold are left out. The first answer and any newer one are applied (a list is always current); an older or the same one is a
   * duplicate. Returns how many cars it updated.
   */
  async answerState(requestId: string, state: MarkState, at: string, receivedAt: string): Promise<{ outcome: MarkAnswerOutcome; updated: number }> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<RawRequest>(`SELECT ${REQUEST_COLUMNS} FROM crm_mark_requests WHERE request_id = $1 FOR UPDATE`, [requestId]);
      const row = rows[0] ? toRequest(rows[0]) : null;
      if (!row || row.kind !== "list") return { outcome: "unknown", updated: 0 };
      if (row.answer && Date.parse(at) <= Date.parse(row.answer.at)) return { outcome: "duplicate", updated: 0 };
      let updated = 0;
      if (!state.error) {
        const done = new Set<string>();
        for (const v of state.vehicles) {
          if (v.inquiryId !== row.inquiry_id) continue;
          // the car of the lot it was marked on and every car that holds the mark
          const hit = await tx.query<{ lot_key: string }>(
            "SELECT lot_key FROM crm_marks WHERE inquiry_id = $1 AND (lot_key = $2 OR mark_id = $3) ORDER BY lot_key",
            [row.inquiry_id, v.lotKey, v.markId],
          );
          for (const { lot_key: key } of hit.rows) {
            if (done.has(key)) continue;
            done.add(key);
            const r = await tx.query(
              `UPDATE crm_marks SET active = $3, mark_id = $4, since = $5, until = $6,
                      status = CASE WHEN $3 AND status NOT IN ('marked', 'already') THEN 'marked' ELSE status END,
                      ended = CASE WHEN $3 THEN NULL WHEN ended IS NULL AND $6::timestamptz IS NOT NULL THEN 'expired' ELSE ended END,
                      updated_at = $7
                WHERE inquiry_id = $1 AND lot_key = $2 AND ($3 OR NOT (status = 'requested' AND ended IS NULL AND NOT active)) RETURNING lot_key`,
              [row.inquiry_id, key, v.active, v.markId, v.since, v.until, receivedAt],
            );
            updated += r.rows.length;
          }
        }
      }
      await tx.query(
        "UPDATE crm_mark_requests SET answer = $2::jsonb, answered_at = coalesce(answered_at, $3), sent_at = coalesce(sent_at, $3), send_error = NULL, error = $4 WHERE request_id = $1",
        [requestId, JSON.stringify({ at, ...state }), receivedAt, state.error],
      );
      return { outcome: "applied", updated };
    });
  }

  /**
   * track.event: each event stored once (a repeat - the same inquiry, mark, kind, time, lot and content - is dropped), for any
   * inquiry (one the CRM does not hold too); EXPIRED ends the inquiry's active car of that mark. Returns how many
   * events were new and how many cars ended.
   */
  async addEvents(track: TrackEvents, requestId: string, receivedAt: string): Promise<{ added: number; expired: number }> {
    let added = 0;
    let expired = 0;
    for (const e of track.events) {
      const data: TrackEventData = { lot: e.lot, history: e.history, price: e.price, result: e.result, other: e.other, expired: e.expired };
      const { rows } = await this.db.query(
        `INSERT INTO crm_track_events (inquiry_id, customer_id, mark_id, kind, at, lot_key, vis, data, request_id, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10) ON CONFLICT DO NOTHING RETURNING id`,
        [track.inquiryId, track.customerRef, e.markId, e.kind, e.at, e.lotKey, e.vis, JSON.stringify(data), requestId, receivedAt],
      );
      added += rows.length;
      if (e.kind !== "EXPIRED") continue;
      const ended = await this.db.query(
        "UPDATE crm_marks SET active = false, until = $3, ended = 'expired', updated_at = $4 WHERE inquiry_id = $1 AND mark_id = $2 AND active RETURNING lot_key",
        [track.inquiryId, e.markId, e.at, receivedAt],
      );
      expired += ended.rows.length;
    }
    return { added, expired };
  }

  /**
   * Requests the broker has not confirmed, made before `before`, oldest first - not a row that cannot be sent (an
   * error of the CRM's own, a set without cars), a set its inquiry was cleared after, nor a clear after a newer set went.
   */
  async unsent(before: string, limit = 20): Promise<MarkRequestRow[]> {
    const { rows } = await this.db.query<RawRequest>(
      `SELECT ${REQUEST_COLUMNS} FROM crm_mark_requests r
        WHERE r.sent_at IS NULL AND r.error IS NULL AND r.created_at < $1 AND (r.kind <> 'set' OR jsonb_array_length(r.vehicles) > 0) AND ${NOT_CLEARED_SINCE} AND ${NOT_SET_SINCE}
        ORDER BY r.created_at, r.request_id LIMIT $2`,
      [before, limit],
    );
    return rows.map(toRequest);
  }

  /** The inquiry's clears not confirmed by the broker, made before `before`, oldest first (a set sends them first) - not one after which a newer set went. */
  async unsentClears(inquiryId: string, before: string): Promise<MarkRequestRow[]> {
    const { rows } = await this.db.query<RawRequest>(
      `SELECT ${REQUEST_COLUMNS} FROM crm_mark_requests r
        WHERE r.inquiry_id = $1 AND r.kind = 'clear' AND r.sent_at IS NULL AND r.error IS NULL AND r.created_at < $2 AND ${NOT_SET_SINCE}
        ORDER BY r.created_at, r.request_id`,
      [inquiryId, before],
    );
    return rows.map(toRequest);
  }

  /**
   * Requests to send again, oldest first: confirmed by the broker with no answer - or a set or a clear the collector
   * answered internal (it keeps no such answer, so the same request id is done again) - not sent again yet and quiet
   * since `firstBefore` (the answer, else the send); or a set or a clear sent again before `againBefore` and made after
   * `since` (a collector installed late answers then). Never a set its inquiry was cleared after, nor a clear after a
   * newer set went.
   */
  async unanswered(firstBefore: string, againBefore: string, since: string, limit = 20): Promise<MarkRequestRow[]> {
    const { rows } = await this.db.query<RawRequest>(
      `SELECT ${REQUEST_COLUMNS} FROM crm_mark_requests r
        WHERE r.sent_at IS NOT NULL AND (r.answered_at IS NULL OR (r.error = 'internal' AND r.kind <> 'list'))
          AND ((r.resent_at IS NULL AND coalesce(r.answered_at, r.sent_at) < $1) OR (r.kind <> 'list' AND r.resent_at < $2 AND r.created_at > $3))
          AND ${NOT_CLEARED_SINCE} AND ${NOT_SET_SINCE}
        ORDER BY r.created_at, r.request_id LIMIT $4`,
      [firstBefore, againBefore, since, limit],
    );
    return rows.map(toRequest);
  }

  /** When 018_marks was applied: vehicle proposals approved before it are not marked; null when it is not recorded. */
  async cutoff(): Promise<string | null> {
    const { rows } = await this.db.query<{ applied_at: Ts }>("SELECT applied_at FROM crm_schema_migrations WHERE version = '018_marks'");
    return rows[0] ? iso(rows[0].applied_at) : null;
  }

  /**
   * Vehicle proposals to mark, oldest decision first: approved at or after `since`, of an inquiry the CRM holds and sent
   * to that inquiry's customer (a cluster broadcast of the inquiry to another customer is not the inquirer's demand),
   * with lots, not a message drafted on the screen, and without a request yet. Kit 0.12.11: a Telegram send still inside
   * its cancel window at `now` waits, and one cancelled before it went ([보내기 취소]) is no proposal.
   */
  async dispatchesToMark(since: string, limit = 20, now = new Date().toISOString()): Promise<DispatchToMark[]> {
    const { rows } = await this.db.query<{ dispatch_id: string; inquiry_id: string; customer_id: string; country: string | null; lot_keys: unknown }>(
      `SELECT d.dispatch_id, d.inquiry_id, i.customer_id, c.country, d.data->'lot_keys' AS lot_keys
         FROM crm_dispatches d JOIN crm_inquiries i ON i.inquiry_id = d.inquiry_id LEFT JOIN crm_customers c ON c.customer_id = i.customer_id
        WHERE d.status = 'approved' AND d.decided_at >= $1 AND d.inquiry_id IS NOT NULL
          AND jsonb_typeof(d.data->'lot_keys') = 'array' AND jsonb_array_length(d.data->'lot_keys') > 0
          AND (d.data->>'kind') IS DISTINCT FROM 'draft'
          AND d.data->'recipient_ids' @> jsonb_build_array(i.customer_id)
          AND NOT EXISTS (SELECT 1 FROM crm_mark_requests r WHERE r.dispatch_id = d.dispatch_id)
          AND ${notCancelledSql("d", "$3::timestamptz")}
        ORDER BY d.decided_at, d.dispatch_id LIMIT $2`,
      [since, limit, now],
    );
    const keys = [...new Set(rows.flatMap((r) => (Array.isArray(r.lot_keys) ? r.lot_keys.filter((k): k is string => typeof k === "string") : [])))];
    const vis = new Map<string, string | null>();
    if (keys.length) {
      const { rows: lots } = await this.db.query<{ lot_key: string; vis: string | null }>("SELECT lot_key, vis FROM crm_lots WHERE lot_key = ANY($1::text[])", [keys]);
      for (const l of lots) vis.set(l.lot_key, l.vis);
    }
    return rows.map((r) => {
      const own = [...new Set(Array.isArray(r.lot_keys) ? r.lot_keys.filter((k): k is string => typeof k === "string") : [])];
      const country = (r.country ?? "").trim().toUpperCase();
      return { dispatch_id: r.dispatch_id, inquiry_id: r.inquiry_id, customer_id: r.customer_id, country: /^[A-Z]{2}$/.test(country) ? country : null, vehicles: own.map((k) => ({ lot_key: k, vis: vis.get(k) ?? null })) };
    });
  }

  /**
   * Inquiries to clear at their customer's deal end, the oldest end first: a customer with cars active or waiting,
   * whose deals have all ended (no deal open or on hold; the end of a done / cancelled deal = the time of the edit that
   * set it, else its last update - as WebDraftRepository.schedulePageRemovals reads it), the inquiry's newest car asked
   * for before that end, a car of it still active or waiting, and no clear request of it made after that end.
   */
  async endedInquiries(limit = 20): Promise<EndedInquiry[]> {
    const { rows } = await this.db.query<{ inquiry_id: string; customer_id: string; ended: Ts }>(
      `WITH open_marks AS (
         SELECT DISTINCT customer_id FROM crm_marks WHERE active OR (status = 'requested' AND ended IS NULL)
       ), deals AS (
         SELECT c.customer_id, c.status IN ('open', 'hold') AS open,
                CASE WHEN c.status IN ('done', 'cancelled') THEN coalesce((SELECT max(e.at) FROM crm_deal_events e
                  WHERE e.deal_id = c.deal_id AND e.kind = 'edit' AND e.data->'changed'->'status'->>'to' IN ('done', 'cancelled')), c.updated_at) END AS ended
           FROM crm_deals c WHERE c.customer_id IN (SELECT customer_id FROM open_marks)
       ), per_customer AS (
         SELECT customer_id, max(ended) AS ended FROM deals GROUP BY customer_id HAVING NOT bool_or(open) AND max(ended) IS NOT NULL
       ), inquiries AS (
         SELECT m.inquiry_id, m.customer_id, p.ended, max(m.created_at) AS newest, bool_or(m.active OR (m.status = 'requested' AND m.ended IS NULL)) AS open
           FROM crm_marks m JOIN per_customer p ON p.customer_id = m.customer_id
          GROUP BY m.inquiry_id, m.customer_id, p.ended
       )
       SELECT i.inquiry_id, i.customer_id, i.ended FROM inquiries i
        WHERE i.open AND i.newest < i.ended
          AND NOT EXISTS (SELECT 1 FROM crm_mark_requests r WHERE r.inquiry_id = i.inquiry_id AND r.kind = 'clear' AND r.created_at > i.ended)
        ORDER BY i.ended, i.inquiry_id LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({ inquiry_id: r.inquiry_id, customer_id: r.customer_id, ended: iso(r.ended)! }));
  }

  /** Cars waiting for the collector's answer and cars it tracks now, and the events received (the studio service's line). */
  async statusCounts(): Promise<{ marks: { requested: number; active: number }; track_events: number }> {
    const m = await this.db.query<{ requested: number; active: number }>(
      "SELECT count(*) FILTER (WHERE status = 'requested' AND ended IS NULL)::int AS requested, count(*) FILTER (WHERE active)::int AS active FROM crm_marks",
    );
    const e = await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_track_events");
    return { marks: { requested: m.rows[0]?.requested ?? 0, active: m.rows[0]?.active ?? 0 }, track_events: e.rows[0]?.n ?? 0 };
  }

  /**
   * Inquiries with cars, events or requests (one the CRM never sent - no lots - too), by their newest activity (a car's
   * change, an event, a request) at or after `since`, newest first (marks.json).
   */
  async recentInquiries(since: string, limit: number): Promise<MarkInquiryActivity[]> {
    const { rows } = await this.db.query<{ inquiry_id: string; customer_id: string; at: Ts }>(
      `WITH u AS (SELECT inquiry_id, customer_id, updated_at AS at FROM crm_marks
                  UNION ALL SELECT inquiry_id, customer_id, at FROM crm_track_events
                  UNION ALL SELECT inquiry_id, customer_id, created_at AS at FROM crm_mark_requests)
       SELECT inquiry_id, min(customer_id) AS customer_id, max(at) AS at FROM u GROUP BY inquiry_id
        HAVING max(at) >= $1 ORDER BY max(at) DESC, inquiry_id LIMIT $2`,
      [since, limit],
    );
    return rows.map((r) => ({ inquiry_id: r.inquiry_id, customer_id: r.customer_id, at: iso(r.at)! }));
  }

  /**
   * The time of each inquiry's newest clear the collector did (answered without an error) - the collector's own time of
   * the answer: marks.json ends the cars of events no car row holds whose newest event is older.
   */
  async lastClears(inquiryIds: readonly string[]): Promise<Map<string, string>> {
    if (!inquiryIds.length) return new Map();
    const { rows } = await this.db.query<{ inquiry_id: string; at: Ts }>(
      `SELECT inquiry_id, max(coalesce((answer->>'at')::timestamptz, answered_at)) AS at FROM crm_mark_requests
        WHERE inquiry_id = ANY($1::text[]) AND kind = 'clear' AND answered_at IS NOT NULL AND error IS NULL GROUP BY inquiry_id`,
      [[...inquiryIds]],
    );
    return new Map(rows.map((r) => [r.inquiry_id, iso(r.at)!]));
  }

  /** The car rows of these inquiries, active first, then the newest asked for. */
  async marksOf(inquiryIds: readonly string[]): Promise<MarkRow[]> {
    if (!inquiryIds.length) return [];
    const { rows } = await this.db.query<RawMark>(`SELECT ${MARK_COLUMNS} FROM crm_marks WHERE inquiry_id = ANY($1::text[]) ORDER BY inquiry_id, active DESC, created_at DESC, lot_key`, [[...inquiryIds]]);
    return rows.map(toMark);
  }

  /** The newest `perInquiry` requests of each of these inquiries, newest first. */
  async requestsOf(inquiryIds: readonly string[], perInquiry: number): Promise<MarkRequestRow[]> {
    if (!inquiryIds.length) return [];
    const { rows } = await this.db.query<RawRequest>(
      `SELECT ${REQUEST_COLUMNS} FROM (SELECT r.*, row_number() OVER (PARTITION BY r.inquiry_id ORDER BY r.created_at DESC, r.request_id) AS n
         FROM crm_mark_requests r WHERE r.inquiry_id = ANY($1::text[])) t WHERE t.n <= $2 ORDER BY t.inquiry_id, t.created_at DESC, t.request_id`,
      [[...inquiryIds], perInquiry],
    );
    return rows.map(toRequest);
  }

  /** The newest `perMark` events of each mark of these inquiries, newest first. */
  async eventsOf(inquiryIds: readonly string[], perMark: number): Promise<TrackEventRow[]> {
    if (!inquiryIds.length) return [];
    const { rows } = await this.db.query<RawEvent>(
      `SELECT ${EVENT_COLUMNS} FROM (SELECT e.*, row_number() OVER (PARTITION BY e.inquiry_id, coalesce(e.mark_oid, e.mark_id::text) ORDER BY e.at DESC, e.id DESC) AS n
         FROM crm_track_events e WHERE e.inquiry_id = ANY($1::text[])) t WHERE t.n <= $2 ORDER BY t.inquiry_id, t.at DESC, t.id DESC`,
      [[...inquiryIds], perMark],
    );
    return rows.map(toEvent);
  }
}
