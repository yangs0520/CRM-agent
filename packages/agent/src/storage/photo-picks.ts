/**
 * crm_photo_picks (migration 016_photo_thumbs, kit 0.12.4): the photos a person ticked on the screen's thumbnails
 * (STUDIO_PICKS, cloud/bridge.ts) sent to the collector as photos.extract over MQ /studio (studio/flow.ts photosExtract),
 * and its answer photos.extracted (applied by the studio service). A STUDIO_REQUEST naming the pick (picks_request) then
 * asks STUDIO for the page with draft_request_id as its request id - the collector keys the saved photos by it - and the
 * pick is marked used by that screen request (one page per pick).
 *
 * One row per pick id (32 lowercase hex = the photos.extract request id, derived from the screen's request id): create
 * is idempotent. An answer is applied once; a later one is a duplicate (the row keeps the answer with the newer
 * envelope time); an answer to a pick the CRM does not hold is unknown (acked, nothing written). An answer keeps only the
 * VIS the pick sent. The vehicles keep lot keys and photo numbers (database only - never in a state file); the studio
 * service sends an unanswered pick once more after 30 minutes and drops picks after 30 days.
 */
import type { PhotosExtracted } from "../studio/contract.js";
import type { Db, Queryable } from "./db.js";

/** Picks are kept this long (the studio service prunes older ones). */
export const PICKS_KEEP_MS = 30 * 86_400_000;

/**
 * One vehicle of a pick as sent: the lot and photo numbers (photos.extract), and the thumbnail job and idx it was picked
 * from; `all` (seqs and idx []) = every photo of the car's newest lot, asked without numbers (the screen's [원본 받기] for
 * a car whose thumbnails are gone - absent in rows before it = false).
 */
export interface PickVehicle {
  stockId: string;
  lot_key: string;
  seqs: number[];
  job: string;
  idx: number[];
  all?: boolean;
}

export interface PickAnswer extends PhotosExtracted {
  /** photos.extracted's envelope time. */
  at: string;
}

export interface PhotoPickRow {
  pick_id: string;
  /** The draft.request id a page made with the pick uses (photos.extract draftRequestId). */
  draft_request_id: string;
  /** The Apps Script request id (requests/<id>.json) of the STUDIO_PICKS. */
  screen_request: string;
  customer_id: string;
  dispatch_id: string | null;
  vehicles: PickVehicle[];
  requested_by: string;
  requested_at: string;
  /** photos.extract confirmed by the broker; null = not (send_error says why). */
  sent_at: string | null;
  send_error: string | null;
  /** Sent once more (no answer after 30 minutes). */
  resent_at: string | null;
  answered_at: string | null;
  answer: PickAnswer | null;
  /** A page request (STUDIO_REQUEST picks_request) used it, and which. */
  used_at: string | null;
  used_by_request: string | null;
}

export type PickAnswerOutcome = "applied" | "duplicate" | "unknown";

const COLUMNS = "pick_id, draft_request_id, screen_request, customer_id, dispatch_id, vehicles, requested_by, requested_at, sent_at, send_error, resent_at, answered_at, answer, used_at, used_by_request";

type Ts = Date | string | null;
type Raw = Omit<PhotoPickRow, "requested_at" | "sent_at" | "resent_at" | "answered_at" | "used_at"> & { requested_at: Ts; sent_at: Ts; resent_at: Ts; answered_at: Ts; used_at: Ts };
const iso = (v: Ts): string | null => (v === null ? null : new Date(v).toISOString());
const toRow = (r: Raw): PhotoPickRow => ({
  ...r,
  vehicles: Array.isArray(r.vehicles) ? r.vehicles : [],
  requested_at: iso(r.requested_at)!,
  sent_at: iso(r.sent_at),
  resent_at: iso(r.resent_at),
  answered_at: iso(r.answered_at),
  used_at: iso(r.used_at),
});

export class PhotoPickRepository {
  constructor(readonly db: Db) {}

  /** A new pick; when the pick id exists already, that row as it is (nothing changed). */
  async create(p: {
    pick_id: string;
    draft_request_id: string;
    screen_request: string;
    customer_id: string;
    dispatch_id: string | null;
    vehicles: readonly PickVehicle[];
    requested_by: string;
    at: string;
  }): Promise<PhotoPickRow> {
    const { rows } = await this.db.query<Raw>(
      `INSERT INTO crm_photo_picks (pick_id, draft_request_id, screen_request, customer_id, dispatch_id, vehicles, requested_by, requested_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8) ON CONFLICT (pick_id) DO NOTHING RETURNING ${COLUMNS}`,
      [p.pick_id, p.draft_request_id, p.screen_request, p.customer_id, p.dispatch_id, JSON.stringify(p.vehicles), p.requested_by, p.at],
    );
    return rows[0] ? toRow(rows[0]) : (await this.get(p.pick_id))!;
  }

  async get(pickId: string, q: Queryable = this.db): Promise<PhotoPickRow | null> {
    const { rows } = await q.query<Raw>(`SELECT ${COLUMNS} FROM crm_photo_picks WHERE pick_id = $1`, [pickId]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** The pick a screen request (STUDIO_PICKS) made. */
  async getByScreen(screenRequest: string): Promise<PhotoPickRow | null> {
    const { rows } = await this.db.query<Raw>(`SELECT ${COLUMNS} FROM crm_photo_picks WHERE screen_request = $1`, [screenRequest]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** The broker confirmed photos.extract. */
  async markSent(pickId: string, at: string): Promise<void> {
    await this.db.query("UPDATE crm_photo_picks SET sent_at = coalesce(sent_at, $2), send_error = NULL WHERE pick_id = $1", [pickId, at]);
  }

  /** photos.extract was not confirmed: why (Korean, no secret). */
  async markError(pickId: string, error: string): Promise<void> {
    await this.db.query("UPDATE crm_photo_picks SET send_error = left($2, 200) WHERE pick_id = $1", [pickId, error]);
  }

  /** photos.extract went once more (no answer for 30 minutes). */
  async markResent(pickId: string, at: string): Promise<void> {
    await this.db.query("UPDATE crm_photo_picks SET resent_at = coalesce(resent_at, $2) WHERE pick_id = $1", [pickId, at]);
  }

  /**
   * photos.extracted of a pick, under a row lock: the first answer is applied; a later one is a duplicate and replaces
   * the stored answer only when its envelope time is newer. Only the VIS the pick sent are kept. An answer proves
   * photos.extract arrived.
   */
  async answer(pickId: string, extracted: PhotosExtracted, at: string, receivedAt: string): Promise<PickAnswerOutcome> {
    return this.db.transaction(async (tx): Promise<PickAnswerOutcome> => {
      const { rows } = await tx.query<Raw>(`SELECT ${COLUMNS} FROM crm_photo_picks WHERE pick_id = $1 FOR UPDATE`, [pickId]);
      const row = rows[0] ? toRow(rows[0]) : null;
      if (!row) return "unknown";
      const sent = new Set(row.vehicles.map((v) => v.stockId));
      const answer: PickAnswer = {
        at,
        vehicles: extracted.vehicles.filter((v) => sent.has(v.stockId)).map((v) => ({ ...v, seqs: [...v.seqs] })),
        missing: extracted.missing.filter((v) => sent.has(v)),
        error: extracted.error,
      };
      if (row.answer && Date.parse(row.answer.at) >= Date.parse(at)) return "duplicate";
      await tx.query("UPDATE crm_photo_picks SET answer = $2::jsonb, answered_at = coalesce(answered_at, $3), sent_at = coalesce(sent_at, $3), send_error = NULL WHERE pick_id = $1", [
        pickId,
        JSON.stringify(answer),
        receivedAt,
      ]);
      return row.answer ? "duplicate" : "applied";
    });
  }

  /**
   * A page request used the pick: true when it was free or this screen request had it already (a retry), false when
   * another one took it (atomic - two requests at once cannot both have it).
   */
  async markUsed(pickId: string, screenRequest: string, at: string): Promise<boolean> {
    const { rows } = await this.db.query(
      `UPDATE crm_photo_picks SET used_at = coalesce(used_at, $3), used_by_request = $2
        WHERE pick_id = $1 AND (used_at IS NULL OR used_by_request = $2) RETURNING pick_id`,
      [pickId, screenRequest, at],
    );
    return rows.length > 0;
  }

  /** Picks made at or after `since`, newest first (state/photo_picks.json). */
  async recent(since: string, limit = 50): Promise<PhotoPickRow[]> {
    const { rows } = await this.db.query<Raw>(`SELECT ${COLUMNS} FROM crm_photo_picks WHERE requested_at >= $1 ORDER BY requested_at DESC, pick_id LIMIT $2`, [since, limit]);
    return rows.map(toRow);
  }

  /** Picks the broker confirmed before `sentBefore` with no answer and not sent again yet (the studio service's resend). */
  async unanswered(sentBefore: string, limit = 20): Promise<PhotoPickRow[]> {
    const { rows } = await this.db.query<Raw>(
      `SELECT ${COLUMNS} FROM crm_photo_picks WHERE sent_at IS NOT NULL AND sent_at < $1 AND answered_at IS NULL AND resent_at IS NULL
        ORDER BY sent_at, pick_id LIMIT $2`,
      [sentBefore, limit],
    );
    return rows.map(toRow);
  }

  /** Delete the picks made before `before` (30 days ago in the studio service); returns how many went. */
  async prune(before: string): Promise<number> {
    const { rows } = await this.db.query<{ pick_id: string }>("DELETE FROM crm_photo_picks WHERE requested_at < $1 RETURNING pick_id", [before]);
    return rows.length;
  }
}
