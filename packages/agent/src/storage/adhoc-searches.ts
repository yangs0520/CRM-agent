/**
 * Ad-hoc searches (임의 검색, kit 0.12.6 - migration 020_message_stages, crm_adhoc_searches): every INQUIRY_TEST the
 * screen ran, kept ADHOC_DAYS (90) days - who ran it, the redacted text, the result as the screen showed it, or why it
 * failed - for the 문의·검색 tab's history (inquiries.json adhoc). `lots` (VIS -> lot key of the hits) stays in the
 * database: the search's photos (SEARCH_THUMBS) are fetched by it; it is never exported.
 */
import type { Db, Queryable } from "./db.js";

export const ADHOC_DAYS = 90;
/** History entries in inquiries.json (and test files kept in the bucket - state/tests/<id>.json). */
export const MAX_ADHOC = 200;

export interface AdhocSearchRow {
  search_id: string;
  at: string;
  actor: string;
  text_redacted: string;
  aaa_date: string | null;
  backend: string;
  hits_total: number;
  picks: number;
  error: string | null;
}

export interface AdhocSearchSave extends AdhocSearchRow {
  /** The result as the test file holds it (null for a failed search). */
  result: unknown;
  lots: ReadonlyArray<{ vis: string; lot_key: string }>;
}

const iso = (v: Date | string): string => new Date(v).toISOString();

export class AdhocSearchRepository {
  constructor(readonly db: Db) {}

  /** One search; a retried request (the same id) changes nothing. */
  async save(s: AdhocSearchSave, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_adhoc_searches (search_id, at, actor, text_redacted, aaa_date, backend, hits_total, picks, error, result, lots)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (search_id) DO NOTHING`,
      [s.search_id, s.at, s.actor.slice(0, 80), s.text_redacted, s.aaa_date, s.backend, s.hits_total, s.picks, s.error ? s.error.slice(0, 300) : null, s.result === null ? null : JSON.stringify(s.result), JSON.stringify(s.lots)],
    );
  }

  /** The history, newest first: since `since`, at most `limit`. */
  async list(since: string, limit = MAX_ADHOC, q: Queryable = this.db): Promise<AdhocSearchRow[]> {
    const { rows } = await q.query<Omit<AdhocSearchRow, "at" | "aaa_date"> & { at: Date | string; aaa_date: string | null }>(
      `SELECT search_id, at, actor, text_redacted, to_char(aaa_date, 'YYYY-MM-DD') AS aaa_date, backend, hits_total, picks, error
         FROM crm_adhoc_searches WHERE at >= $1 ORDER BY at DESC, search_id DESC LIMIT $2`,
      [since, limit],
    );
    return rows.map((r) => ({ ...r, at: iso(r.at), hits_total: Number(r.hits_total), picks: Number(r.picks) }));
  }

  /** VIS -> lot key of a search's hits (empty: no such search, or a failed one). */
  async lots(searchId: string, q: Queryable = this.db): Promise<Map<string, string>> {
    const { rows } = await q.query<{ lots: unknown }>("SELECT lots FROM crm_adhoc_searches WHERE search_id = $1", [searchId]);
    const out = new Map<string, string>();
    for (const x of Array.isArray(rows[0]?.lots) ? (rows[0]!.lots as unknown[]) : []) {
      const r = x as { vis?: unknown; lot_key?: unknown };
      if (typeof r.vis === "string" && typeof r.lot_key === "string" && !out.has(r.vis)) out.set(r.vis, r.lot_key);
    }
    return out;
  }

  /** Delete the searches made before `before`; returns their ids (their result files go with them). */
  async prune(before: string, q: Queryable = this.db): Promise<string[]> {
    const { rows } = await q.query<{ search_id: string }>("DELETE FROM crm_adhoc_searches WHERE at < $1 RETURNING search_id", [before]);
    return rows.map((r) => r.search_id);
  }
}
