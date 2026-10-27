/**
 * messages.json's media (kit 0.12.11 ②, owner 2026-10-26 "고객이 송부한 사진 이미지 또는 문자 이미지 CRM 대화창 확인 불가"): what
 * the screen draws under a message's text - one entry per attachment of crm_messages.media, in its order:
 *
 *   {idx, kind, mime_type, size, filename_redacted, state, preview, preview_small}
 *
 * kind as stored (image, video, gif, audio, document, sticker); mime_type the declared type; size the stored file's
 * bytes, else the size the sender's app declared; filename_redacted the file name with personal data masked like the
 * message's text (redactForLabeling with the customer's names - a name can hold a name, a phone or a plate); state where
 * the file is (Telegram's download queue, crm_tg_media: stored · pending · too_large · failed · skipped - the company's
 * own attachments are skipped, metadata only), null on a channel that downloads nothing (WhatsApp keeps Meta's media id
 * only, a chat export marks files omitted); preview true when a screen copy exists (crm_message_previews - customers'
 * images only, kept 14 days), read by [사진 보기] (Code.gs getMediaPreview, the web API's media-preview); preview_small
 * (kit 0.12.11 review) when that copy is only the thumbnail Telegram made of a larger image file (at most 320 px - the
 * screen says the original is on Telegram). Never a file id, a Meta media id, a sha256, an object name or a path.
 */
import { redactForLabeling } from "../messages/dataset.js";
import type { Db } from "../storage/db.js";
import type { StoredMessage } from "../storage/messages.js";
import { MessagePreviewRepository } from "../storage/previews.js";

export type CloudMediaState = "stored" | "pending" | "too_large" | "failed" | "skipped";
const STATES: ReadonlySet<string> = new Set(["stored", "pending", "too_large", "failed", "skipped"]);

export interface CloudMessageMedia {
  /** The attachment's index in the message (previews/<message_id>/<idx>.json). */
  idx: number;
  kind: string;
  mime_type: string | null;
  size: number | null;
  filename_redacted: string | null;
  state: CloudMediaState | null;
  /** A screen copy exists: the screen's [사진 보기] reads it (approvers and staff). */
  preview: boolean;
  /** The copy is only the file's small thumbnail (a larger image file - the original is on Telegram). */
  preview_small: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : typeof v === "string" && /^\d{1,15}$/u.test(v) ? Number(v) : null);

/**
 * The media entries of the exported messages by message id (a message without attachments: none in the map). `namesOf`
 * gives the names masked in a message's file names (its customer's, as for its text).
 */
export async function messageMediaOf<T extends Pick<StoredMessage, "message_id" | "media">>(db: Db, rows: readonly T[], namesOf: (m: T) => readonly string[]): Promise<Map<string, CloudMessageMedia[]>> {
  const withMedia = rows.filter((m) => Array.isArray(m.media) && m.media.length > 0);
  const out = new Map<string, CloudMessageMedia[]>();
  if (!withMedia.length) return out;
  const ids = withMedia.map((m) => m.message_id);
  const { rows: queue } = await db.query<{ message_id: string; idx: number; status: string; stored_size: string | null }>(
    "SELECT message_id, idx, status, stored_size::text AS stored_size FROM crm_tg_media WHERE message_id = ANY($1::text[])",
    [ids],
  );
  const queued = new Map(queue.map((r) => [`${r.message_id}:${r.idx}`, r]));
  const previews = await new MessagePreviewRepository(db).keysOf(ids);
  for (const m of withMedia) {
    const items: CloudMessageMedia[] = [];
    m.media!.forEach((it, idx) => {
      if (!isObject(it)) return;
      const key = `${m.message_id}:${idx}`;
      const q = queued.get(key);
      const filename = typeof it.filename === "string" && it.filename.trim() ? redactForLabeling(it.filename, namesOf(m)) : null;
      items.push({
        idx,
        kind: typeof it.kind === "string" && it.kind ? it.kind : "unsupported",
        mime_type: typeof it.mime_type === "string" && it.mime_type ? it.mime_type : null,
        size: count(q?.stored_size) ?? count((it as Record<string, unknown>).size),
        filename_redacted: filename,
        state: q && STATES.has(q.status) ? (q.status as CloudMediaState) : null,
        preview: previews.has(key),
        preview_small: previews.get(key) === "thumbnail",
      });
    });
    if (items.length) out.set(m.message_id, items);
  }
  return out;
}
