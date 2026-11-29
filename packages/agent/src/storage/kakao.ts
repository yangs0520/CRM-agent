/**
 * KakaoTalk webhook inbox (migration 031_kakao_inbox, docs/KAKAO_REVIEW.md §2). The webhook (kakao/webhook-server.ts,
 * role crm_kakao_ingest: INSERT and SELECT (id) only) inserts the raw body; a worker reads it later. The body holds
 * user keys and message texts: it stays in this database and is never logged.
 */
import type { Db, Queryable } from "./db.js";

const EVENT_KEY_RE = /^[0-9a-f]{64}$/u;

export class KakaoRepository {
  constructor(readonly db: Db) {}

  /**
   * One insert per delivery; the same bytes again are a no-op (`inserted` false). The conflict has no target on
   * purpose: naming event_key needs SELECT on that column, which the webhook role does not get; event_key is the only
   * key it can hit.
   */
  async insertKakaoInbox(eventKey: string, raw: Buffer, q: Queryable = this.db): Promise<{ id: string | null; inserted: boolean }> {
    if (!EVENT_KEY_RE.test(eventKey)) throw new RangeError("event key is not a SHA-256 in lower-case hex");
    const { rows } = await q.query<{ id: string }>(
      "INSERT INTO crm_kakao_inbox (event_key, raw) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id::text AS id",
      [eventKey, raw],
    );
    return { id: rows[0]?.id ?? null, inserted: rows.length > 0 };
  }
}
