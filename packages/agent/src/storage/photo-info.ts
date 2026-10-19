/**
 * crm_photo_info (migration 015_photo_info, kit 0.12.3): the photo info step before a customer's photo page. The screen's
 * STUDIO_PHOTOS (cloud/bridge.ts) records a row and studio/flow.ts publishes photos.info {stockIds} over MQ /studio; the
 * collector answers photos.ready, which the studio service (`crm studio events`) applies here; the bridge waits a few
 * seconds for it and exports the last hour (cloud/photo-info.ts -> state/photo_info.json). Rows older than 24 hours are
 * pruned by the studio service.
 *
 * One row per request id (32 lowercase hex, derived from the screen's request id): create is idempotent. An answer is
 * applied once; a later one is a duplicate (the row keeps the answer with the newer envelope time), an answer to a
 * request the CRM does not hold is unknown (acked, nothing written). An answer keeps only the VIS the request asked for.
 * The row holds VIS, counts, flags and short tokens only - no photo address, object name, plate number or full VIN.
 * Kit 0.12.4: the answer also keeps each vehicle's thumbs (lot keys and photo numbers - database only, never in a state
 * file), thumbsSupported (true · false · null = unknown) and the collector's error token; latestThumbs() gives the
 * thumbnail step (STUDIO_THUMBS, cloud/thumbs.ts) what to show.
 */
import type { PhotosReady, PhotoVehicle, ThumbLot } from "../studio/contract.js";
import type { Db, Queryable } from "./db.js";

/** Rows are kept this long (the studio service prunes older ones). */
export const PHOTO_INFO_KEEP_MS = 24 * 3_600_000;

export interface PhotoInfoAnswer extends Omit<PhotosReady, "thumbsSupported" | "error"> {
  /** photos.ready's envelope time. */
  at: string;
  /**
   * Kit 0.12.4 (absent in rows answered before it - read as false): the collector serves thumbnails (true), does not
   * (false), or the answer cannot tell (null: no vehicle in it, or an error answer).
   */
  thumbsSupported?: boolean | null;
  /** Kit 0.12.4 (absent before it): the collector's error token; null = none. */
  error?: string | null;
}

/**
 * What the newest answered request of a customer / dispatch says of one VIS for the thumbnail step: no answer covers it
 * (none), the collector does not serve thumbnails (unsupported), the collector answered with an error (failed, its
 * token), or its lots (empty when the car has none, or the collector had no data for it).
 */
export type VisThumbs = { kind: "none" } | { kind: "unsupported" } | { kind: "failed"; error: string } | { kind: "lots"; lots: ThumbLot[]; request_id: string };

export interface PhotoInfoRow {
  request_id: string;
  /** The Apps Script request id (requests/<id>.json) the row came from. */
  screen_request: string;
  customer_id: string;
  dispatch_id: string | null;
  vis: string[];
  requested_by: string;
  requested_at: string;
  /** photos.info confirmed by the broker; null = not (send_error says why). */
  sent_at: string | null;
  send_error: string | null;
  answered_at: string | null;
  answer: PhotoInfoAnswer | null;
}

/** What an answer did: applied (the first), duplicate (already answered), unknown (no such request). */
export type PhotoAnswerOutcome = "applied" | "duplicate" | "unknown";

const COLUMNS = "request_id, screen_request, customer_id, dispatch_id, vis, requested_by, requested_at, sent_at, send_error, answered_at, answer";

type Ts = Date | string | null;
type Raw = Omit<PhotoInfoRow, "requested_at" | "sent_at" | "answered_at"> & { requested_at: Ts; sent_at: Ts; answered_at: Ts };
const iso = (v: Ts): string | null => (v === null ? null : new Date(v).toISOString());
const toRow = (r: Raw): PhotoInfoRow => ({ ...r, vis: [...r.vis], requested_at: iso(r.requested_at)!, sent_at: iso(r.sent_at), answered_at: iso(r.answered_at) });

export class PhotoInfoRepository {
  constructor(readonly db: Db) {}

  /** A new row; when the request id exists already, that row as it is (nothing changed). */
  async create(p: { request_id: string; screen_request: string; customer_id: string; dispatch_id: string | null; vis: readonly string[]; requested_by: string; at: string }): Promise<PhotoInfoRow> {
    const { rows } = await this.db.query<Raw>(
      `INSERT INTO crm_photo_info (request_id, screen_request, customer_id, dispatch_id, vis, requested_by, requested_at)
       VALUES ($1, $2, $3, $4, $5::text[], $6, $7) ON CONFLICT (request_id) DO NOTHING RETURNING ${COLUMNS}`,
      [p.request_id, p.screen_request, p.customer_id, p.dispatch_id, [...p.vis], p.requested_by, p.at],
    );
    return rows[0] ? toRow(rows[0]) : (await this.get(p.request_id))!;
  }

  async get(requestId: string, q: Queryable = this.db): Promise<PhotoInfoRow | null> {
    const { rows } = await q.query<Raw>(`SELECT ${COLUMNS} FROM crm_photo_info WHERE request_id = $1`, [requestId]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** The broker confirmed photos.info. */
  async markSent(requestId: string, at: string): Promise<void> {
    await this.db.query("UPDATE crm_photo_info SET sent_at = coalesce(sent_at, $2), send_error = NULL WHERE request_id = $1", [requestId, at]);
  }

  /** photos.info was not confirmed: why (Korean, no secret). */
  async markError(requestId: string, error: string): Promise<void> {
    await this.db.query("UPDATE crm_photo_info SET send_error = left($2, 200) WHERE request_id = $1", [requestId, error]);
  }

  /**
   * photos.ready of a request, under a row lock (two consumers may deliver it twice): the first answer is applied; a
   * later one is a duplicate and replaces the stored answer only when its envelope time is newer. Only the VIS the
   * request asked for are kept. An answer proves photos.info arrived (a broker confirm can be lost after routing).
   */
  async answer(requestId: string, ready: PhotosReady, at: string, receivedAt: string): Promise<PhotoAnswerOutcome> {
    return this.db.transaction(async (tx): Promise<PhotoAnswerOutcome> => {
      const { rows } = await tx.query<Raw>(`SELECT ${COLUMNS} FROM crm_photo_info WHERE request_id = $1 FOR UPDATE`, [requestId]);
      const row = rows[0] ? toRow(rows[0]) : null;
      if (!row) return "unknown";
      const asked = new Set(row.vis);
      const answer: PhotoInfoAnswer = {
        at,
        vehicles: ready.vehicles.filter((v: PhotoVehicle) => asked.has(v.stockId)).map((v) => ({ ...v })),
        missing: ready.missing.filter((v) => asked.has(v)),
        thumbsSupported: ready.thumbsSupported === true ? true : ready.thumbsSupported === false ? false : null,
        error: ready.error ?? null,
      };
      if (row.answer && Date.parse(row.answer.at) >= Date.parse(at)) return "duplicate";
      await tx.query("UPDATE crm_photo_info SET answer = $2::jsonb, answered_at = coalesce(answered_at, $3), sent_at = coalesce(sent_at, $3), send_error = NULL WHERE request_id = $1", [
        requestId,
        JSON.stringify(answer),
        receivedAt,
      ]);
      return row.answer ? "duplicate" : "applied";
    });
  }

  /** Requests made at or after `since`, newest first (state/photo_info.json). */
  async recent(since: string, limit = 50): Promise<PhotoInfoRow[]> {
    const { rows } = await this.db.query<Raw>(`SELECT ${COLUMNS} FROM crm_photo_info WHERE requested_at >= $1 ORDER BY requested_at DESC, request_id LIMIT $2`, [since, limit]);
    return rows.map(toRow);
  }

  /**
   * Kit 0.12.4: per VIS, what the newest answered request of the customer and dispatch (null = none) made at or after
   * `since` that asked for it says of its thumbnails (VisThumbs). The thumbnail step reads lot keys from here only.
   */
  async latestThumbs(customerId: string, dispatchId: string | null, vis: readonly string[], since: string): Promise<Map<string, VisThumbs>> {
    const { rows } = await this.db.query<Raw>(
      `SELECT ${COLUMNS} FROM crm_photo_info
        WHERE customer_id = $1 AND dispatch_id IS NOT DISTINCT FROM $2 AND answered_at IS NOT NULL AND requested_at >= $3 AND vis && $4::text[]
        ORDER BY requested_at DESC, request_id LIMIT 50`,
      [customerId, dispatchId, since, [...vis]],
    );
    const out = new Map<string, VisThumbs>();
    for (const v of vis) {
      const row = rows.map(toRow).find((r) => r.vis.includes(v));
      if (!row?.answer) out.set(v, { kind: "none" });
      else if (row.answer.error) out.set(v, { kind: "failed", error: row.answer.error });
      // false, or absent (an answer stored before kit 0.12.4); null (no vehicle came - the VIS missing) goes on as lots
      else if (row.answer.thumbsSupported === false || row.answer.thumbsSupported === undefined) out.set(v, { kind: "unsupported" });
      else {
        const car = row.answer.vehicles.find((x) => x.stockId === v);
        out.set(v, { kind: "lots", lots: (car?.thumbs ?? []).map((t) => ({ lot_key: t.lot_key, seqs: [...t.seqs] })), request_id: row.request_id });
      }
    }
    return out;
  }

  /** Delete the rows requested before `before` (24 hours ago in the studio service); returns how many went. */
  async prune(before: string): Promise<number> {
    const { rows } = await this.db.query<{ request_id: string }>("DELETE FROM crm_photo_info WHERE requested_at < $1 RETURNING request_id", [before]);
    return rows.length;
  }
}
