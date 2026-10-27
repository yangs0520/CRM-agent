/**
 * crm_message_previews (migration 028_message_previews, kit 0.12.11 ②): which customer images have a screen copy in the
 * CRM bucket (previews/<message_id>/<idx>.json - messages/previews.ts) - channel-neutral, so WhatsApp media can feed it
 * once that channel downloads anything. One row per (message, attachment index); the object name, the image type, its
 * pixels (null when unknown), the raw bytes and what it was made from: photo (another size of a Telegram photo),
 * original (the stored file itself) or thumbnail (an image document's). The bridge reads it for messages.json's
 * media[].preview; the Telegram worker writes it after the copy is in the bucket and prunes it hourly with the objects
 * (expire). A replaced attachment (a Telegram edit) loses its row until the new file's copy is written.
 */
import { PREVIEW_DAYS } from "../messages/previews.js";
import type { Db, Queryable } from "./db.js";

export type PreviewSource = "photo" | "original" | "thumbnail";

export interface MessagePreview {
  message_id: string;
  idx: number;
  object_name: string;
  mime: string;
  w: number | null;
  h: number | null;
  bytes: number;
  source: PreviewSource;
}

export class MessagePreviewRepository {
  constructor(readonly db: Db) {}

  /** Record a copy written to the bucket (a row already there - the same attachment's earlier copy - is replaced). */
  async record(p: MessagePreview, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_message_previews (message_id, idx, object_name, mime, w, h, bytes, source) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (message_id, idx) DO UPDATE SET object_name = EXCLUDED.object_name, mime = EXCLUDED.mime, w = EXCLUDED.w, h = EXCLUDED.h,
              bytes = EXCLUDED.bytes, source = EXCLUDED.source, created_at = now()`,
      [p.message_id, p.idx, p.object_name, p.mime, p.w, p.h, p.bytes, p.source],
    );
  }

  /** The (message, index) pairs of these messages that have a copy, as "<message_id>:<idx>" - each with what it was made from. */
  async keysOf(messageIds: readonly string[]): Promise<Map<string, PreviewSource>> {
    if (!messageIds.length) return new Map();
    const { rows } = await this.db.query<{ message_id: string; idx: number; source: PreviewSource }>(
      "SELECT message_id, idx, source FROM crm_message_previews WHERE message_id = ANY($1::text[])",
      [[...messageIds]],
    );
    return new Map(rows.map((r) => [`${r.message_id}:${r.idx}`, r.source]));
  }

  /** The attachment's copy row is gone (its file was replaced); returns the object name it named, or null. */
  async remove(messageId: string, idx: number, q: Queryable = this.db): Promise<string | null> {
    const { rows } = await q.query<{ object_name: string }>("DELETE FROM crm_message_previews WHERE message_id = $1 AND idx = $2 RETURNING object_name", [messageId, idx]);
    return rows[0]?.object_name ?? null;
  }

  /** Rows older than `days` (default PREVIEW_DAYS), oldest first, at most `limit` - the prune deletes their objects, then them. */
  async expired(days = PREVIEW_DAYS, limit = 500): Promise<Array<{ message_id: string; idx: number; object_name: string }>> {
    const { rows } = await this.db.query<{ message_id: string; idx: number; object_name: string }>(
      "SELECT message_id, idx, object_name FROM crm_message_previews WHERE created_at < now() - make_interval(days => $1) ORDER BY created_at, message_id, idx LIMIT $2",
      [days, limit],
    );
    return rows;
  }

  /** Delete one row the prune handled (only while it is still the expired copy: a newer one written meanwhile stays). */
  async drop(messageId: string, idx: number, objectName: string, days = PREVIEW_DAYS): Promise<boolean> {
    const { rows } = await this.db.query(
      "DELETE FROM crm_message_previews WHERE message_id = $1 AND idx = $2 AND object_name = $3 AND created_at < now() - make_interval(days => $4) RETURNING 1",
      [messageId, idx, objectName, days],
    );
    return rows.length > 0;
  }

  /** Copies held now (the worker's status file). */
  async count(): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_message_previews");
    return rows[0]?.n ?? 0;
  }
}
