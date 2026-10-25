/**
 * crm_thumb_jobs · crm_thumb_photos (migration 016_photo_thumbs, kit 0.12.4): the thumbnail step of the screen's
 * [사진 페이지 요청]. The screen's STUDIO_THUMBS (cloud/bridge.ts) records a job of 1-10 cars of a customer (and the
 * dispatch whose card it came from); the fetcher in g9-crm-sync (cloud/thumbs.ts) takes the jobs one at a time, writes
 * the photo rows from the collector's photos.ready thumbs (storage/photo-info.ts latestThumbs - lots in the answer's
 * order, photo numbers ascending, 48 a car at most), fetches each photo over X5 (x5/thumbs.ts) and writes them in packs
 * to thumbs/<job>/<VIS>/<k>.json; a photo's state, size and pack are recorded when its pack is written, so a fetcher that
 * stopped picks the job up again with the photos not yet in a pack.
 *
 * Kit 0.12.6: a view job (purpose view - SEARCH_THUMBS from a search result) has no customer, no dispatch and nothing
 * picked from it; its cars' lots come with it (view_lots: VIS -> lot key, from the search) instead of a photo info answer.
 *
 * One job per id (32 lowercase hex, derived from the screen's request id): create is idempotent. The rows keep lot keys
 * and photo numbers - the screen's picks (STUDIO_PICKS) are turned into photos.extract from them - and nothing else of
 * the collector's: no photo address, object name, plate number or full VIN. Jobs go after 24 hours (prune).
 */
import type { PhotoSite } from "../studio/contract.js";
import type { Db, Queryable } from "./db.js";

/** Jobs (their rows, packs and state files) are kept this long. */
export const THUMB_JOB_KEEP_MS = 24 * 3_600_000;

export const THUMB_JOB_STATES = ["queued", "fetch", "done", "failed"] as const;
export type ThumbJobState = (typeof THUMB_JOB_STATES)[number];
export const THUMB_PHOTO_STATES = ["queued", "ok", "expired", "pending", "missing", "failed", "cap"] as const;
export type ThumbPhotoState = (typeof THUMB_PHOTO_STATES)[number];

/**
 * One car of a job as shown: its lots (the order of the collector's answer, the house, how many photos - null when X5
 * could not list the lot: kit 0.12.4 third review) and the total.
 */
export interface ThumbCar {
  vis: string;
  lots: Array<{ lot_no: number; site: PhotoSite | null; photos: number | null }>;
  /** Photos of all its lots of a known count; at most 48 are shown (rows). */
  total: number;
}

export interface ThumbJobRow {
  job_id: string;
  /** The Apps Script request id (requests/<id>.json) that made it. */
  screen_request: string;
  /** null for a view job (kit 0.12.6). */
  customer_id: string | null;
  dispatch_id: string | null;
  /** pick: [사진 페이지 요청]'s thumbnails (photos can be picked); view: a search result's (kit 0.12.6). */
  purpose: "pick" | "view";
  /** A view job's lot of each car (VIS -> lot key); null for a pick job. */
  view_lots: Record<string, string> | null;
  vis: string[];
  /** The VIS sorted, joined by "," (a job of the same cars is reused for an hour). */
  vis_key: string;
  requested_by: string;
  created_at: string;
  state: ThumbJobState;
  /** Why it failed (Korean); null otherwise. */
  error: string | null;
  done_at: string | null;
  /** Set when the fetcher starts it ([] before). */
  cars: ThumbCar[];
  photos: number;
  fetched: number;
  failed: number;
  bytes: number;
}

export interface ThumbPhotoRow {
  job_id: string;
  vis: string;
  lot_no: number;
  idx: number;
  /** The collector's lot key and photo number - database and requests to the collector only. */
  lot_key: string;
  seq: number;
  state: ThumbPhotoState;
  bytes: number;
  /** The pack it was written in (thumbs/<job>/<VIS>/<pack>.json); null = not yet. */
  pack: number | null;
}

/**
 * A photo row as the fetcher plans it; `state` "failed" marks a row of a lot X5 could not list (never fetched - kit
 * 0.12.4 second review), else it starts queued.
 */
export type ThumbPlanRow = Pick<ThumbPhotoRow, "vis" | "lot_no" | "idx" | "lot_key" | "seq"> & { state?: "failed" };

/** The VIS of a job as one key: sorted, joined by ",". */
export const visKey = (vis: readonly string[]): string => [...vis].sort().join(",");

const COLUMNS = "job_id, screen_request, customer_id, dispatch_id, purpose, view_lots, vis, vis_key, requested_by, created_at, state, error, done_at, cars, photos, fetched, failed, bytes::float8 AS bytes";
const PHOTO_COLUMNS = "job_id, vis, lot_no, idx, lot_key, seq, state, bytes, pack";

type Ts = Date | string | null;
type Raw = Omit<ThumbJobRow, "created_at" | "done_at" | "bytes"> & { created_at: Ts; done_at: Ts; bytes: number | string };
const iso = (v: Ts): string | null => (v === null ? null : new Date(v).toISOString());
const toRow = (r: Raw): ThumbJobRow => ({
  ...r,
  vis: [...r.vis],
  cars: Array.isArray(r.cars) ? r.cars : [],
  view_lots: r.view_lots && typeof r.view_lots === "object" && !Array.isArray(r.view_lots) ? r.view_lots : null,
  created_at: iso(r.created_at)!,
  done_at: iso(r.done_at),
  bytes: Number(r.bytes),
});

export class ThumbJobRepository {
  constructor(readonly db: Db) {}

  /**
   * A new job (state queued); when the id exists already, that job as it is (`created` false). A view job (kit 0.12.6):
   * `view_lots` (VIS -> lot key) and no customer or dispatch.
   */
  async create(p: { job_id: string; screen_request: string; customer_id: string | null; dispatch_id: string | null; vis: readonly string[]; requested_by: string; at: string; view_lots?: Readonly<Record<string, string>> }): Promise<{ row: ThumbJobRow; created: boolean }> {
    const view = p.view_lots ?? null;
    const { rows } = await this.db.query<Raw>(
      `INSERT INTO crm_thumb_jobs (job_id, screen_request, customer_id, dispatch_id, vis, vis_key, requested_by, created_at, purpose, view_lots)
       VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8, $9, $10) ON CONFLICT (job_id) DO NOTHING RETURNING ${COLUMNS}`,
      [p.job_id, p.screen_request, view ? null : p.customer_id, view ? null : p.dispatch_id, [...p.vis], visKey(p.vis), p.requested_by, p.at, view ? "view" : "pick", view ? JSON.stringify(view) : null],
    );
    return rows[0] ? { row: toRow(rows[0]), created: true } : { row: (await this.get(p.job_id))!, created: false };
  }

  async get(jobId: string, q: Queryable = this.db): Promise<ThumbJobRow | null> {
    const { rows } = await q.query<Raw>(`SELECT ${COLUMNS} FROM crm_thumb_jobs WHERE job_id = $1`, [jobId]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  /**
   * The newest job of the same customer, dispatch and cars made at or after `since` that is queued, being fetched, or
   * done (reused). Not reused - asking again fetches again: a failed job, and a done one with a photo of a car's newest
   * lot (lot_no 1) not ok (pending · failed · missing · cap - and expired, which [원본 받기] can change), with a photo of
   * any lot failed or capped (a lot X5 could not list, a photo that did not come: asking again can bring it - kit 0.12.4
   * third review) or with a car whose answer named lots but that got no row at all. The other rows of older lots
   * (expired · missing · pending) never keep a job from being reused: they are shown only, and their expiry does not
   * change (kit 0.12.4 second review).
   */
  async findReusable(customerId: string, dispatchId: string | null, key: string, since: string): Promise<ThumbJobRow | null> {
    return this.reusable("purpose = 'pick' AND customer_id = $1 AND dispatch_id IS NOT DISTINCT FROM $2", [customerId, dispatchId], key, since);
  }

  /** A view job of the same cars on the same lots (kit 0.12.6), reused as findReusable reuses a pick job. */
  async findReusableView(viewLots: Readonly<Record<string, string>>, key: string, since: string): Promise<ThumbJobRow | null> {
    return this.reusable("purpose = 'view' AND view_lots = $1::jsonb AND $2::text IS NULL", [JSON.stringify(viewLots), null], key, since);
  }

  private async reusable(who: string, params: readonly unknown[], key: string, since: string): Promise<ThumbJobRow | null> {
    const { rows } = await this.db.query<Raw>(
      `SELECT ${COLUMNS} FROM crm_thumb_jobs j
        WHERE ${who} AND vis_key = $3 AND created_at >= $4
          AND (state IN ('queued', 'fetch')
               OR (state = 'done'
                   AND NOT EXISTS (SELECT 1 FROM crm_thumb_photos p
                                    WHERE p.job_id = j.job_id AND ((p.lot_no = 1 AND p.state <> 'ok') OR p.state IN ('failed', 'cap')))
                   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.cars) c
                                    WHERE jsonb_array_length(c->'lots') > 0
                                      AND NOT EXISTS (SELECT 1 FROM crm_thumb_photos p WHERE p.job_id = j.job_id AND p.vis = c->>'vis'))))
        ORDER BY created_at DESC, job_id LIMIT 1`,
      [...params, key, since],
    );
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** Pick jobs made at or after `since`: of this customer and dispatch, and in all (the request limits). */
  async counts(customerId: string, dispatchId: string | null, since: string): Promise<{ mine: number; all: number }> {
    const { rows } = await this.db.query<{ mine: number; everyone: number }>(
      `SELECT count(*) FILTER (WHERE customer_id = $1 AND dispatch_id IS NOT DISTINCT FROM $2)::int AS mine, count(*)::int AS everyone
         FROM crm_thumb_jobs WHERE created_at >= $3 AND purpose = 'pick'`,
      [customerId, dispatchId, since],
    );
    return { mine: rows[0]?.mine ?? 0, all: rows[0]?.everyone ?? 0 };
  }

  /** View jobs made at or after `since` (kit 0.12.6 - their own daily limit). */
  async viewCount(since: string): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_thumb_jobs WHERE created_at >= $1 AND purpose = 'view'", [since]);
    return rows[0]?.n ?? 0;
  }

  /** The job to work on: the oldest one queued or being fetched. */
  async next(): Promise<ThumbJobRow | null> {
    const { rows } = await this.db.query<Raw>(`SELECT ${COLUMNS} FROM crm_thumb_jobs WHERE state IN ('queued', 'fetch') ORDER BY created_at, job_id LIMIT 1`);
    return rows[0] ? toRow(rows[0]) : null;
  }

  /**
   * The fetcher starts a queued job: its cars as shown and its photo rows (queued, or failed when the plan says so),
   * state fetch - in one transaction, only while it is still queued (false otherwise: nothing written).
   */
  async start(jobId: string, cars: readonly ThumbCar[], photos: readonly ThumbPlanRow[]): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query("UPDATE crm_thumb_jobs SET state = 'fetch', cars = $2::jsonb, photos = $3 WHERE job_id = $1 AND state = 'queued' RETURNING job_id", [
        jobId,
        JSON.stringify(cars),
        photos.length,
      ]);
      if (!rows.length) return false;
      for (const p of photos) {
        await tx.query("INSERT INTO crm_thumb_photos (job_id, vis, lot_no, idx, lot_key, seq, state) VALUES ($1, $2, $3, $4, $5, $6, $7)", [
          jobId,
          p.vis,
          p.lot_no,
          p.idx,
          p.lot_key,
          p.seq,
          p.state ?? "queued",
        ]);
      }
      return true;
    });
  }

  /** The job is done or failed (with why, Korean); returns false when it was not queued or being fetched. */
  async finish(jobId: string, state: "done" | "failed", at: string, error: string | null = null): Promise<boolean> {
    const { rows } = await this.db.query("UPDATE crm_thumb_jobs SET state = $2, error = left($3, 200), done_at = $4 WHERE job_id = $1 AND state IN ('queued', 'fetch') RETURNING job_id", [
      jobId,
      state,
      error,
      at,
    ]);
    return rows.length > 0;
  }

  /** The job's photo rows, car by car in the job's order, then by idx. */
  async photos(jobId: string, q: Queryable = this.db): Promise<ThumbPhotoRow[]> {
    const { rows } = await q.query<ThumbPhotoRow>(
      `SELECT ${PHOTO_COLUMNS} FROM crm_thumb_photos p WHERE job_id = $1
        ORDER BY array_position((SELECT vis FROM crm_thumb_jobs j WHERE j.job_id = p.job_id), p.vis), idx`,
      [jobId],
    );
    return rows.map((r) => ({ ...r }));
  }

  /**
   * A pack was written: its photos' states and sizes, the pack number; then the job's counts (fetched = ok, failed =
   * anything else that is not queued, bytes) from the rows - in one transaction.
   */
  async markPack(jobId: string, vis: string, k: number, entries: ReadonlyArray<{ idx: number; state: Exclude<ThumbPhotoState, "queued">; bytes: number }>): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (const e of entries) {
        await tx.query("UPDATE crm_thumb_photos SET state = $4, bytes = $5, pack = $6 WHERE job_id = $1 AND vis = $2 AND idx = $3", [jobId, vis, e.idx, e.state, e.bytes, k]);
      }
      await tx.query(
        `UPDATE crm_thumb_jobs j SET fetched = c.ok, failed = c.bad, bytes = c.bytes
           FROM (SELECT count(*) FILTER (WHERE state = 'ok')::int AS ok, count(*) FILTER (WHERE state NOT IN ('ok', 'queued'))::int AS bad,
                        coalesce(sum(bytes), 0)::bigint AS bytes FROM crm_thumb_photos WHERE job_id = $1) c
          WHERE j.job_id = $1`,
        [jobId],
      );
    });
  }

  /** Delete the jobs made before `before` (their photo rows go with them); returns their ids. */
  async prune(before: string): Promise<string[]> {
    const { rows } = await this.db.query<{ job_id: string }>("DELETE FROM crm_thumb_jobs WHERE created_at < $1 RETURNING job_id", [before]);
    return rows.map((r) => r.job_id).sort();
  }
}
