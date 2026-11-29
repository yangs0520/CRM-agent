/**
 * Telegram receive storage (migration 010_telegram, kit 0.9.0): the webhook inbox, the business connections the bot
 * has seen with the allowlist of business accounts, the customers' Telegram profiles, edits and deletes on the
 * message log, and the attachment download queue.
 *
 * Ids, usernames, names and texts are personal data: they are stored here and nowhere else. Errors written to inbox
 * and media rows carry an error class only, never a value. Telegram ids are bigint columns read back as decimal
 * strings (node-postgres and PGlite disagree on bigint; text does not); they are taken as numbers or digit strings.
 *
 * Inbox row life: inserted by the webhook (role crm_tg_ingest: INSERT and SELECT (id) only, so the insert names no
 * conflict target) → claimed under a lease → finished (raw emptied when the whole update was foreign), failed (backoff,
 * parked after INBOX_MAX_ATTEMPTS), deferred (the Bot API is unreachable or refusing for now: no attempt counted, parked
 * only past TG_TRANSIENT_DAYS), or held for a business account nobody has decided on yet - or for a connection the Bot
 * API does not know (released by `g9crm tg allow <사용자 ID>` or the worker's sweep once the account is allowed, deleted
 * by `g9crm tg deny <사용자 ID>`, the sweep once it is denied, or after TG_HELD_DAYS) → update_id released 48 h after
 * the row is finished or parked → deleted after TG_INBOX_RETENTION_DAYS. A parked row keeps its body only when its
 * connection's account is allowed: anything else may be someone else's chat.
 *
 * Attachment row life: queued with the message → claimed under a lease (each claim counts in `attempts`, which drives
 * the backoff) → stored, too_large, or failed: after TG_MEDIA_MAX_ATTEMPTS failures about the file (`hard_attempts`;
 * temporary failures are not counted there), or past TG_TRANSIENT_DAYS of temporary ones (the Bot API or the bucket
 * unreachable, overloaded or refusing credentials, Telegram's "file is temporarily unavailable") - Telegram's file ids
 * stay valid, so a long outage only delays the copy; `crm tg-media-retry` puts failed rows back. An edit that replaces
 * the attachment re-queues the row with the new file (the earlier object stays in the bucket). Kit 0.12.11: a customer's
 * image row also names the size its screen copy is made from (preview_* - storage/previews.ts, messages/previews.ts); a
 * replaced attachment drops the earlier copy's row. A copy that failed for a temporary reason is made again on a later
 * pass (review): preview_tries, preview_retry_at - at most TG_PREVIEW_RETRIES more times, 5 · 15 · 45 minutes after.
 *
 * A delete that comes before its message (inbox rows are retried on their own clocks, so a deferred message can come
 * after its delete) leaves a mark under the message's external id (crm_tg_deleted, TG_DELETE_MARK_DAYS): the message
 * is then logged already marked deleted - never a draft.
 */
import type { MediaMeta, StoredMessage } from "./messages.js";
import { cleanAddressBookName, INBOX_MAX_ATTEMPTS, MessageRepository } from "./messages.js";
import type { Db, Queryable } from "./db.js";
import { MessagePreviewRepository } from "./previews.js";

const json = (v: unknown): string => JSON.stringify(v);
const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * How long a row is retried through temporary errors (the Bot API or the bucket unreachable, overloaded or refusing
 * credentials) before an inbox row is parked or an attachment failed. Telegram's file ids stay valid that long.
 */
export const TG_TRANSIENT_DAYS = 7;
/** The longest retry_after honoured (a larger one is Telegram's mistake, and an interval past it could overflow). */
export const TG_RETRY_AFTER_MAX_SECONDS = 86_400;
/**
 * How long the mark of a delete whose message the log has not seen is kept: longer than TG_TRANSIENT_DAYS, so a
 * message deferred through a whole Bot API outage still finds it; a message that never came leaves it to expire.
 */
export const TG_DELETE_MARK_DAYS = 8;

/** Telegram's retry_after as seconds to wait: 0 without one, at most TG_RETRY_AFTER_MAX_SECONDS. */
const retrySeconds = (v: number | null | undefined): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.ceil(v), TG_RETRY_AFTER_MAX_SECONDS) : 0;

/**
 * SQL: true when the connection in parameter `$n` is known and its account allowed - the only parked bodies kept (a
 * NULL connection is no match).
 */
const ALLOWED_CONNECTION = (n: number): string =>
  `EXISTS (SELECT 1 FROM crm_tg_connections c JOIN crm_tg_owners o ON o.owner_user_id = c.owner_user_id
            WHERE c.connection_id = $${n}::text AND o.status = 'allowed')`;

/** A Telegram user or chat id as Telegram sends it (a safe integer) or as stored (its decimal string). */
export type TgIdInput = number | string;

/** The id as a decimal string; RangeError for anything else (the message never shows the value). */
export function tgIdText(v: TgIdInput): string {
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new RangeError("Telegram id is not a safe integer");
    return String(v);
  }
  if (!/^-?(0|[1-9][0-9]{0,15})$/u.test(v) || !Number.isSafeInteger(Number(v))) throw new RangeError("Telegram id is not an integer");
  return v;
}

/**
 * A username as stored: without "@", at most 64 characters of Telegram's alphabet; anything else → null. A business
 * account's is shown by `g9crm tg status`; a customer's is never shown - it only masks their names in texts.
 */
export function cleanTgUsername(v: string | null | undefined): string | null {
  const u = (v ?? "").trim().replace(/^@/u, "");
  return /^[A-Za-z0-9_]{1,64}$/u.test(u) ? u : null;
}

/**
 * A username as an identity value (crm_customer_identities kind tg_username): lower case, without "@", 5-32 of a-z 0-9 _
 * (Telegram's rule; usernames are case-insensitive); anything else → null.
 */
export function normalizeTgUsername(v: string | null | undefined): string | null {
  const u = (v ?? "").trim().replace(/^@/u, "").toLowerCase();
  return /^[a-z0-9_]{5,32}$/u.test(u) ? u : null;
}

/**
 * crm_messages.external_id of a Business-mode message: "b:<owner user id>:<chat id>:<message id>" (message ids are
 * unique only per chat and per account; "b:" leaves room for a bot-direct "d:"). Also the reply-to context_id, and how
 * edits and deletes find the row.
 */
export function tgExternalId(ownerUserId: TgIdInput, chatId: TgIdInput, messageId: TgIdInput): string {
  return `b:${tgIdText(ownerUserId)}:${tgIdText(chatId)}:${tgIdText(messageId)}`;
}

/**
 * data.logged_by of a message the tg-user sender wrote into the log itself at the send (kit 0.12.10): the row the
 * Business bot's echo would make, written whether or not the bot ever delivers it; data.bot_echo_at once it did
 * (markBotEcho).
 */
export const TG_SENT_LOGGED_BY = "tg-user";

/** An IETF language tag as Telegram sends it ("ko", "en-US"); anything else → null. */
const cleanLanguage = (v: string | null | undefined): string | null => {
  const l = (v ?? "").trim();
  return /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/u.test(l) ? l : null;
};

/** Granted / refused rights only (booleans under can_… names); other keys are dropped. */
function cleanRights(v: Record<string, unknown> | null | undefined): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [k, x] of Object.entries(v ?? {})) if (/^can_[a-z0-9_]{1,60}$/u.test(k) && typeof x === "boolean") out[k] = x;
  return out;
}

// ------------------------------------------------------------------ types

export interface TgInboxRow {
  id: string;
  raw: Buffer;
  attempts: number;
  /** When the webhook stored the body: ages (stale, future) are measured from here, not from the worker's pass. */
  received_at: string;
}

export interface TgInboxCounts {
  /** Waiting for the worker (not held, not parked). */
  pending: number;
  /** Waiting for a decision on the business account (`g9crm tg allow|deny`), or for the Bot API to know the connection. */
  held: number;
  parked: number;
  processed: number;
}

export type TgOwnerStatus = "allowed" | "denied" | "pending";

export interface TgConnectionInput {
  connection_id: string;
  owner_user_id: TgIdInput;
  /** The owner's private chat with the bot (business_connection.user_chat_id). */
  owner_chat_id?: TgIdInput | null;
  owner_username?: string | null;
  /** First and last name of the business account. */
  owner_name?: string | null;
  is_enabled: boolean;
  /** business_connection.rights as Telegram sent it (unknown rights are kept when they are booleans). */
  rights?: Record<string, unknown> | null;
  /** business_connection.date as ISO. */
  connected_at?: string | null;
}

export interface TgConnection {
  connection_id: string;
  owner_user_id: string;
  owner_chat_id: string | null;
  owner_username: string | null;
  owner_name: string | null;
  is_enabled: boolean;
  rights: Record<string, boolean>;
  connected_at: string | null;
  updated_at: string;
}

export interface TgConnectionWithOwner extends TgConnection {
  owner_status: TgOwnerStatus;
}

/** A business account seen in connections that nobody has allowed or denied yet. */
export interface TgPendingOwner {
  owner_user_id: string;
  /** From its most recently updated connection. */
  owner_username: string | null;
  owner_name: string | null;
  connections: number;
  enabled: number;
  updated_at: string;
}

export interface TgContactInput {
  customer_id: string;
  tg_user_id: TgIdInput;
  username?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  /** From a customer's own message (`from.language_code`); null keeps the stored one. */
  language_code?: string | null;
  /** The business account the chat is with; null keeps the stored one. */
  owner_user_id?: TgIdInput | null;
}

export interface TgContact {
  customer_id: string;
  tg_user_id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  language_code: string | null;
  owner_user_id: string | null;
  last_inbound_at: string | null;
  updated_at: string;
}

/** At most this many previous versions are kept in data.edits. */
export const TG_EDITS_KEPT = 10;

export interface TgEditInput {
  /** edit_date as ISO: applied only when newer than the stored version (data.edited_at, else sent_at). */
  edited_at: string;
  /** The new text or caption; undefined = not a text edit. */
  text?: string | null;
  /** A live-location update: replaces data.location, the text and data.edits stay as they are. */
  location?: Record<string, unknown> | null;
  /** The language of the new text (crm_messages.lang), set only when the text changes. */
  lang?: string | null;
  /**
   * The edit's attachment (crm_messages.media[0]); undefined = the edit has none. When its kind or file_unique_id
   * differs from the stored item, it replaces it (Telegram's "replace photo / file") and the earlier item goes to
   * data.edits with the text.
   */
  media?: TgMediaMeta | null;
  /** crm_messages.type of the edit, set only when the attachment is replaced (a photo replaced by a document). */
  type?: string;
}

/** older = not newer than the stored version (nothing changed); same = same text and attachment (only data.edited_at moved). */
export type TgEditOutcome = "older" | "same" | "edited" | "location";

export interface TgDeleted {
  message_id: string;
  external_id: string;
  /** It was waiting in the customer's inquiry draft (now closed: draft false, no inquiry). */
  was_draft: boolean;
  /** False when an earlier delete already marked it (a redelivery). */
  newly: boolean;
}

/**
 * A media item as crm_messages.media keeps it for a Telegram attachment: {kind, mime_type, size, file_unique_id,
 * filename?, voice?}, after the download also stored and sha256 - never the file_id or a download path.
 */
export type TgMediaMeta = Omit<MediaMeta, "id" | "omitted"> & { file_unique_id?: string; size?: number | null; voice?: boolean; stored?: boolean };

export type TgMediaStatus = "pending" | "stored" | "too_large" | "failed" | "skipped";

/**
 * After this many failures about the file (a refused file id, a reply of the wrong shape, anything not temporary -
 * counted in hard_attempts) a media row becomes failed. Temporary failures are not counted there: they end a row only
 * past TG_TRANSIENT_DAYS.
 */
export const TG_MEDIA_MAX_ATTEMPTS = 5;

/** Kit 0.12.11 review: a screen copy that failed for a temporary reason is tried this many more times (5, 15, 45 minutes after a failure). */
export const TG_PREVIEW_RETRIES = 3;

/** How a failed attempt is recorded (failMedia). */
export interface TgMediaFailure {
  /**
   * The Bot API or the bucket was unreachable, overloaded or refused the credentials, Telegram could not get the file
   * for now, or the transfer broke: retried with the backoff (and Telegram's retry_after) until the row is
   * TG_TRANSIENT_DAYS old, never counted toward TG_MEDIA_MAX_ATTEMPTS.
   */
  transient?: boolean;
  /** Seconds Telegram asked to wait (429 retry_after). */
  retryAfter?: number | null;
  /** The file the attempt was for: nothing is recorded when an edit has replaced the row's file meanwhile. */
  fileUniqueId?: string | null;
}

export interface TgMediaInput {
  message_id: string;
  /** The item's index in crm_messages.media. */
  idx: number;
  file_id: string;
  file_unique_id: string;
  /** image, video, gif, audio, document, sticker (crm_messages.media[].kind). */
  kind: string;
  mime_type?: string | null;
  /** file_size as the sender's app declared it. */
  size?: number | null;
  /** Kit 0.12.11: the photo size or thumbnail a customer's image's screen copy is made from (null = none, or the file itself). */
  preview?: TgMediaPreviewSource | null;
}

/** crm_tg_media.preview_* (kit 0.12.11). */
export interface TgMediaPreviewSource {
  file_id: string;
  file_unique_id: string;
  size: number | null;
  w: number;
  h: number;
}

export interface TgMediaRow {
  id: string;
  message_id: string;
  idx: number;
  file_id: string;
  file_unique_id: string;
  kind: string;
  mime_type: string | null;
  size: number | null;
  attempts: number;
  created_at: string;
  /** Kit 0.12.11: the message's direction (in = a customer's: the only ones with a screen copy). */
  direction: string | null;
  /** Kit 0.12.11 review: the message's time (no screen copy for a message older than the copies are kept). */
  sent_at: string | null;
  preview: TgMediaPreviewSource | null;
}

/** A stored attachment whose screen copy is due again (claimPreviewRetries): where the stored file is and its size. */
export interface TgPreviewRetryRow extends TgMediaRow {
  object_name: string | null;
  stored_size: number | null;
}

type MediaRowRaw = Omit<TgMediaRow, "size" | "created_at" | "sent_at" | "preview"> & {
  size: string | null;
  created_at: Date | string;
  sent_at: Date | string | null;
  preview_file_id: string | null;
  preview_file_unique_id: string | null;
  preview_size: string | null;
  preview_w: number | null;
  preview_h: number | null;
};

/** The columns a claimed attachment row is read with (claimMedia, claimPreviewRetries): its message's direction and time too. */
const MEDIA_ROW_COLUMNS = `id::text AS id, message_id, idx, file_id, file_unique_id, kind, mime_type, size::text AS size, attempts, created_at,
                  (SELECT m.direction FROM crm_messages m WHERE m.message_id = crm_tg_media.message_id) AS direction,
                  (SELECT m.sent_at FROM crm_messages m WHERE m.message_id = crm_tg_media.message_id) AS sent_at,
                  preview_file_id, preview_file_unique_id, preview_size::text AS preview_size, preview_w, preview_h`;

const toMediaRow = ({ preview_file_id, preview_file_unique_id, preview_size, preview_w, preview_h, ...r }: MediaRowRaw): TgMediaRow => ({
  ...r,
  size: r.size === null ? null : Number(r.size),
  created_at: iso(r.created_at)!,
  sent_at: iso(r.sent_at),
  preview:
    preview_file_id && preview_file_unique_id && preview_w && preview_h
      ? { file_id: preview_file_id, file_unique_id: preview_file_unique_id, size: preview_size === null ? null : Number(preview_size), w: preview_w, h: preview_h }
      : null,
});

export interface TgMediaResult {
  status: Exclude<TgMediaStatus, "pending">;
  object_name?: string | null;
  /** Lower-case hex of the stored bytes. */
  sha256?: string | null;
  stored_size?: number | null;
  /** An error class or kind (too_large, failed), never a message. */
  error?: string | null;
}

type ConnectionRow = {
  connection_id: string;
  owner_user_id: string;
  owner_chat_id: string | null;
  owner_username: string | null;
  owner_name: string | null;
  is_enabled: boolean;
  rights: Record<string, boolean> | string | null;
  connected_at: Date | string | null;
  updated_at: Date | string;
};

const CONNECTION_COLUMNS = `c.connection_id, c.owner_user_id::text AS owner_user_id, c.owner_chat_id::text AS owner_chat_id, c.owner_username, c.owner_name,
  c.is_enabled, c.rights, c.connected_at, c.updated_at`;

const toConnection = (r: ConnectionRow): TgConnection => ({
  connection_id: r.connection_id,
  owner_user_id: r.owner_user_id,
  owner_chat_id: r.owner_chat_id,
  owner_username: r.owner_username,
  owner_name: r.owner_name,
  is_enabled: r.is_enabled,
  rights: cleanRights(typeof r.rights === "string" ? (JSON.parse(r.rights) as Record<string, unknown>) : r.rights),
  connected_at: iso(r.connected_at),
  updated_at: iso(r.updated_at)!,
});

export class TelegramRepository {
  readonly messages: MessageRepository;

  constructor(readonly db: Db) {
    this.messages = new MessageRepository(db);
  }

  // ------------------------------------------------------------------ inbox (webhook → worker)

  /**
   * One insert per update; a redelivered update_id is a no-op (`inserted` false), whatever its bytes. The conflict has
   * no target on purpose: naming update_id needs SELECT on that column, which the webhook role crm_tg_ingest does not
   * get (INSERT and SELECT (id) only); update_id is the only key it can hit.
   */
  async insertTgInbox(updateId: number | string, raw: Buffer, q: Queryable = this.db): Promise<{ id: string | null; inserted: boolean }> {
    const id = tgIdText(updateId);
    if (id.startsWith("-")) throw new RangeError("update_id is negative");
    const { rows } = await q.query<{ id: string }>(
      "INSERT INTO crm_tg_inbox (update_id, raw) VALUES ($1::bigint, $2) ON CONFLICT DO NOTHING RETURNING id::text AS id",
      [id, raw],
    );
    return { id: rows[0]?.id ?? null, inserted: rows.length > 0 };
  }

  /**
   * Claim due rows under a lease (next_attempt_at moves `leaseSeconds` ahead; SKIP LOCKED for the claim itself), held
   * rows excluded, oldest first. Processing is idempotent, so a row whose worker died is simply processed again.
   */
  async claimTgInbox(limit = 20, leaseSeconds = 300): Promise<TgInboxRow[]> {
    const { rows } = await this.db.query<{ id: string; raw: Uint8Array; attempts: number; received_at: Date | string }>(
      `UPDATE crm_tg_inbox SET attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => $2)
        WHERE id IN (SELECT id FROM crm_tg_inbox
                      WHERE processed_at IS NULL AND parked_at IS NULL AND held_connection IS NULL AND next_attempt_at <= now()
                      ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING id::text AS id, raw, attempts, received_at`,
      [limit, leaseSeconds],
    );
    return rows
      .map((r) => ({ id: r.id, raw: Buffer.from(r.raw), attempts: r.attempts, received_at: iso(r.received_at)! }))
      .sort((a, b) => Number(a.id) - Number(b.id));
  }

  /**
   * Done with the row. `blank`: the update was foreign (a business account that is not ours, a denied one, a group) -
   * its body is emptied now instead of being kept for the retention period.
   */
  async finishTgInbox(id: string, result: Record<string, number>, opts: { blank?: boolean } = {}): Promise<void> {
    await this.db.query(
      `UPDATE crm_tg_inbox SET processed_at = now(), last_error = NULL, result = $2, held_connection = NULL,
              raw = CASE WHEN $3::boolean THEN ''::bytea ELSE raw END
        WHERE id = $1::bigint`,
      [id, json(result), opts.blank === true],
    );
  }

  /**
   * Back off exponentially (capped at 1 h); park the row after INBOX_MAX_ATTEMPTS. `errorClass` is a class name, never a
   * message. `connectionId` is the business connection the update names (null when unknown): a parked body is kept
   * only when that connection's account is allowed, else emptied - it may be someone else's chat.
   */
  async failTgInbox(id: string, errorClass: string, opts: { connectionId?: string | null } = {}): Promise<{ parked: boolean }> {
    const { rows } = await this.db.query<{ parked: boolean }>(
      `UPDATE crm_tg_inbox SET last_error = left($2, 80), result = NULL,
         next_attempt_at = now() + least(interval '1 hour', interval '1 second' * power(2, least(attempts, 12))),
         parked_at = CASE WHEN attempts >= $3 THEN now() ELSE NULL END,
         raw = CASE WHEN attempts >= $3 AND NOT ${ALLOWED_CONNECTION(4)} THEN ''::bytea ELSE raw END
       WHERE id = $1::bigint RETURNING parked_at IS NOT NULL AS parked`,
      [id, errorClass, INBOX_MAX_ATTEMPTS, opts.connectionId ?? null],
    );
    return { parked: rows[0]?.parked ?? false };
  }

  /**
   * A temporary failure (the Bot API unreachable, overloaded, rate-limiting or refusing the token): not an attempt -
   * the claim's count is given back - and due again after greatest(retry_after, least(1 h, 30 s × 2^min(n, 7))), n =
   * the row's deferrals before this one in a row (kept as result {"deferred": n}; a counted failure, a hold or the
   * finish ends the run). Parked only when the row is TG_TRANSIENT_DAYS old, its body then emptied unless the
   * connection's account is allowed. Returns whether it was parked and the seconds until it is due.
   */
  async deferTgInbox(
    id: string,
    errorClass: string,
    opts: { retryAfter?: number | null; connectionId?: string | null } = {},
  ): Promise<{ parked: boolean; seconds: number }> {
    const { rows } = await this.db.query<{ parked: boolean; seconds: number }>(
      `UPDATE crm_tg_inbox SET last_error = left($2, 80), attempts = greatest(attempts - 1, 0),
         result = jsonb_build_object('deferred', coalesce((result ->> 'deferred')::int, 0) + 1),
         next_attempt_at = now() + greatest(make_interval(secs => $3::double precision),
                                            least(interval '1 hour', interval '30 seconds' * power(2, least(coalesce((result ->> 'deferred')::int, 0), 7)))),
         parked_at = CASE WHEN received_at < now() - make_interval(days => $5::int) THEN now() ELSE NULL END,
         raw = CASE WHEN received_at < now() - make_interval(days => $5::int) AND NOT ${ALLOWED_CONNECTION(4)} THEN ''::bytea ELSE raw END
       WHERE id = $1::bigint
       RETURNING parked_at IS NOT NULL AS parked, round(extract(epoch FROM next_attempt_at - now()))::int AS seconds`,
      [id, errorClass, retrySeconds(opts.retryAfter), opts.connectionId ?? null, TG_TRANSIENT_DAYS],
    );
    return { parked: rows[0]?.parked ?? false, seconds: rows[0]?.seconds ?? 0 };
  }

  /**
   * Keep a claimed row aside for this business connection (its account is not decided yet, or the Bot API does not
   * know the connection). Not an attempt: the claim's count is given back, and the row is due at once when released.
   * held_at keeps the first hold, so TG_HELD_DAYS counts from there.
   */
  async holdTgInbox(id: string, connectionId: string): Promise<void> {
    await this.db.query(
      `UPDATE crm_tg_inbox SET held_connection = $2, held_at = coalesce(held_at, now()), attempts = greatest(attempts - 1, 0),
              next_attempt_at = now(), last_error = NULL, result = NULL
        WHERE id = $1::bigint`,
      [id, connectionId],
    );
  }

  /**
   * The held rows of decided accounts, settled: released (due at once) when the connection's account is allowed,
   * deleted when it is denied - the body of a denied account's chat is not kept. Rows of undecided accounts and of
   * connections nobody knows stay. The worker runs this right after each hold and at the start of every pass, which
   * closes the race with `g9crm tg allow|deny`, which commits the decision before it releases or deletes: a decision
   * committed before the sweep is seen by it; one committed later finds the row already held when it releases or
   * deletes.
   */
  async sweepHeld(q: Queryable = this.db): Promise<{ released: number; deleted: number }> {
    const { rows } = await q.query<{ released: number; deleted: number }>(
      `WITH decided AS (SELECT c.connection_id, o.status FROM crm_tg_connections c JOIN crm_tg_owners o ON o.owner_user_id = c.owner_user_id),
            rel AS (UPDATE crm_tg_inbox i SET held_connection = NULL, next_attempt_at = now()
                      FROM decided d WHERE i.held_connection = d.connection_id AND d.status = 'allowed' RETURNING 1),
            del AS (DELETE FROM crm_tg_inbox i USING decided d WHERE i.held_connection = d.connection_id AND d.status = 'denied' RETURNING 1)
       SELECT (SELECT count(*) FROM rel)::int AS released, (SELECT count(*) FROM del)::int AS deleted`,
    );
    return { released: rows[0]?.released ?? 0, deleted: rows[0]?.deleted ?? 0 };
  }

  /**
   * Release the rows held for any connection of this business account (`g9crm tg allow <사용자 ID>`); the connections
   * are chosen inside the statement, so one first seen a moment ago is included. Returns the count.
   */
  async releaseHeldForOwner(ownerUserId: TgIdInput, q: Queryable = this.db): Promise<number> {
    const { rows } = await q.query<{ n: number }>(
      `WITH r AS (UPDATE crm_tg_inbox SET held_connection = NULL, next_attempt_at = now()
                   WHERE held_connection IN (SELECT connection_id FROM crm_tg_connections WHERE owner_user_id = $1::bigint) RETURNING 1)
       SELECT count(*)::int AS n FROM r`,
      [tgIdText(ownerUserId)],
    );
    return rows[0]?.n ?? 0;
  }

  /** Delete the rows held for any connection of this business account (`g9crm tg deny`), chosen inside the statement. */
  async deleteHeldForOwner(ownerUserId: TgIdInput, q: Queryable = this.db): Promise<number> {
    const { rows } = await q.query<{ n: number }>(
      `WITH gone AS (DELETE FROM crm_tg_inbox
                      WHERE held_connection IN (SELECT connection_id FROM crm_tg_connections WHERE owner_user_id = $1::bigint) RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
      [tgIdText(ownerUserId)],
    );
    return rows[0]?.n ?? 0;
  }

  /** Release the rows held for these connections (their account is allowed); returns the count. */
  async releaseHeld(connectionIds: readonly string[]): Promise<number> {
    if (!connectionIds.length) return 0;
    const { rows } = await this.db.query<{ n: number }>(
      `WITH r AS (UPDATE crm_tg_inbox SET held_connection = NULL, next_attempt_at = now()
                   WHERE held_connection = ANY($1::text[]) RETURNING 1)
       SELECT count(*)::int AS n FROM r`,
      [[...connectionIds]],
    );
    return rows[0]?.n ?? 0;
  }

  /** Delete the rows held for these connections (their account is denied); returns the count. */
  async deleteHeld(connectionIds: readonly string[]): Promise<number> {
    if (!connectionIds.length) return 0;
    const { rows } = await this.db.query<{ n: number }>(
      "WITH gone AS (DELETE FROM crm_tg_inbox WHERE held_connection = ANY($1::text[]) RETURNING 1) SELECT count(*)::int AS n FROM gone",
      [[...connectionIds]],
    );
    return rows[0]?.n ?? 0;
  }

  /**
   * Delete rows held longer than `days`: their account was not allowed in time, or the Bot API never knew their
   * connection - they may hold someone else's chats. Returns the count.
   */
  async expireHeld(days: number): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `WITH gone AS (DELETE FROM crm_tg_inbox WHERE held_connection IS NOT NULL AND held_at < now() - make_interval(days => $1) RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
      [days],
    );
    return rows[0]?.n ?? 0;
  }

  /**
   * Free the dedupe key of rows finished or parked more than `hours` ago (update_id → NULL). Telegram stops redelivering
   * after 24 hours, and after a week without updates it restarts update ids at random: a kept key could swallow a new
   * update. Returns the count.
   */
  async releaseDedupeKeys(hours = 48): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `WITH r AS (UPDATE crm_tg_inbox SET update_id = NULL
                   WHERE update_id IS NOT NULL
                     AND ((processed_at IS NOT NULL AND processed_at < now() - make_interval(hours => $1))
                       OR (parked_at IS NOT NULL AND parked_at < now() - make_interval(hours => $1)))
                   RETURNING 1)
       SELECT count(*)::int AS n FROM r`,
      [hours],
    );
    return rows[0]?.n ?? 0;
  }

  /** Delete processed bodies received more than `days` ago (they hold personal data); returns the count. */
  async purgeTgInbox(days: number): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `WITH gone AS (DELETE FROM crm_tg_inbox WHERE processed_at IS NOT NULL AND received_at < now() - make_interval(days => $1) RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
      [days],
    );
    return rows[0]?.n ?? 0;
  }

  /** Delete parked, never processed bodies received more than `days` ago; returns the count (the worker logs it). */
  async expireParkedTgInbox(days: number): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `WITH gone AS (DELETE FROM crm_tg_inbox WHERE parked_at IS NOT NULL AND processed_at IS NULL AND received_at < now() - make_interval(days => $1) RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
      [days],
    );
    return rows[0]?.n ?? 0;
  }

  async tgInboxCounts(): Promise<TgInboxCounts> {
    const { rows } = await this.db.query<TgInboxCounts>(
      `SELECT count(*) FILTER (WHERE processed_at IS NULL AND parked_at IS NULL AND held_connection IS NULL)::int AS pending,
              count(*) FILTER (WHERE processed_at IS NULL AND parked_at IS NULL AND held_connection IS NOT NULL)::int AS held,
              count(*) FILTER (WHERE parked_at IS NOT NULL AND processed_at IS NULL)::int AS parked,
              count(*) FILTER (WHERE processed_at IS NOT NULL)::int AS processed
         FROM crm_tg_inbox`,
    );
    return rows[0]!;
  }

  /** When the newest webhook body arrived (null when the inbox is empty). */
  async lastUpdateAt(): Promise<string | null> {
    const { rows } = await this.db.query<{ at: Date | string | null }>("SELECT max(received_at) AS at FROM crm_tg_inbox");
    return iso(rows[0]?.at ?? null);
  }

  /** Kit 0.12.11: when the oldest row still held was first held (TG_HELD_DAYS counts from there); null when none is. */
  async oldestHeldAt(): Promise<string | null> {
    const { rows } = await this.db.query<{ at: Date | string | null }>(
      "SELECT min(held_at) AS at FROM crm_tg_inbox WHERE held_connection IS NOT NULL AND processed_at IS NULL AND parked_at IS NULL",
    );
    return iso(rows[0]?.at ?? null);
  }

  // ------------------------------------------------------------------ business connections and the allowlist

  /** Record a business_connection (or a getBusinessConnection reply); the newest one wins. Returns the stored row. */
  async upsertConnection(conn: TgConnectionInput, q: Queryable = this.db): Promise<TgConnection> {
    if (!/^[\x21-\x7e]{1,512}$/u.test(conn.connection_id)) throw new RangeError("business connection id is not one");
    await q.query(
      `INSERT INTO crm_tg_connections (connection_id, owner_user_id, owner_chat_id, owner_username, owner_name, is_enabled, rights, connected_at, updated_at)
       VALUES ($1, $2::bigint, $3::bigint, $4, $5, $6, $7, $8, now())
       ON CONFLICT (connection_id) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id, owner_chat_id = coalesce(EXCLUDED.owner_chat_id, crm_tg_connections.owner_chat_id),
         owner_username = EXCLUDED.owner_username, owner_name = coalesce(EXCLUDED.owner_name, crm_tg_connections.owner_name),
         is_enabled = EXCLUDED.is_enabled, rights = EXCLUDED.rights,
         connected_at = coalesce(EXCLUDED.connected_at, crm_tg_connections.connected_at), updated_at = now()`,
      [
        conn.connection_id, tgIdText(conn.owner_user_id), conn.owner_chat_id == null ? null : tgIdText(conn.owner_chat_id),
        cleanTgUsername(conn.owner_username), cleanAddressBookName(conn.owner_name), conn.is_enabled, json(cleanRights(conn.rights)),
        conn.connected_at ?? null,
      ],
    );
    return (await this.getConnection(conn.connection_id, q))!;
  }

  async getConnection(id: string, q: Queryable = this.db): Promise<TgConnection | null> {
    const { rows } = await q.query<ConnectionRow>(`SELECT ${CONNECTION_COLUMNS} FROM crm_tg_connections c WHERE c.connection_id = $1`, [id]);
    return rows[0] ? toConnection(rows[0]) : null;
  }

  /** allowed / denied by `g9crm tg allow|deny`; pending = no decision yet (nothing of it is recorded). */
  async ownerStatus(ownerUserId: TgIdInput, q: Queryable = this.db): Promise<TgOwnerStatus> {
    const { rows } = await q.query<{ status: "allowed" | "denied" }>("SELECT status FROM crm_tg_owners WHERE owner_user_id = $1::bigint", [tgIdText(ownerUserId)]);
    return rows[0]?.status ?? "pending";
  }

  async setOwner(ownerUserId: TgIdInput, status: "allowed" | "denied", by: string, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_tg_owners (owner_user_id, status, decided_by) VALUES ($1::bigint, $2, $3)
       ON CONFLICT (owner_user_id) DO UPDATE SET status = EXCLUDED.status, decided_at = now(), decided_by = EXCLUDED.decided_by`,
      [tgIdText(ownerUserId), status, by.slice(0, 80)],
    );
  }

  /** Business accounts seen in connections with no decision yet, the most recently seen first. */
  async pendingOwners(): Promise<TgPendingOwner[]> {
    const { rows } = await this.db.query<Omit<TgPendingOwner, "updated_at"> & { updated_at: Date | string }>(
      `SELECT c.owner_user_id::text AS owner_user_id,
              (array_agg(c.owner_username ORDER BY c.updated_at DESC, c.connection_id))[1] AS owner_username,
              (array_agg(c.owner_name ORDER BY c.updated_at DESC, c.connection_id))[1] AS owner_name,
              count(*)::int AS connections, count(*) FILTER (WHERE c.is_enabled)::int AS enabled, max(c.updated_at) AS updated_at
         FROM crm_tg_connections c LEFT JOIN crm_tg_owners o ON o.owner_user_id = c.owner_user_id
        WHERE o.owner_user_id IS NULL
        GROUP BY c.owner_user_id
        ORDER BY max(c.updated_at) DESC, c.owner_user_id`,
    );
    return rows.map((r) => ({ ...r, updated_at: iso(r.updated_at)! }));
  }

  async connectionsOf(ownerUserId: TgIdInput, q: Queryable = this.db): Promise<TgConnection[]> {
    const { rows } = await q.query<ConnectionRow>(
      `SELECT ${CONNECTION_COLUMNS} FROM crm_tg_connections c WHERE c.owner_user_id = $1::bigint ORDER BY c.updated_at DESC, c.connection_id`,
      [tgIdText(ownerUserId)],
    );
    return rows.map(toConnection);
  }

  /** Every connection with its account's decision (tg-status, the status file). */
  async listConnections(): Promise<TgConnectionWithOwner[]> {
    const { rows } = await this.db.query<ConnectionRow & { owner_status: TgOwnerStatus }>(
      `SELECT ${CONNECTION_COLUMNS}, coalesce(o.status, 'pending') AS owner_status
         FROM crm_tg_connections c LEFT JOIN crm_tg_owners o ON o.owner_user_id = c.owner_user_id
        ORDER BY c.updated_at DESC, c.connection_id`,
    );
    return rows.map((r) => ({ ...toConnection(r), owner_status: r.owner_status }));
  }

  // ------------------------------------------------------------------ customers' Telegram profiles

  /**
   * The customer's profile as the chat shows it now: username and names are replaced (a removed username becomes
   * null); language_code and the business account are kept when the new value is null (a staff echo carries none).
   */
  async upsertTgContact(c: TgContactInput, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_tg_contacts (customer_id, tg_user_id, username, first_name, last_name, language_code, owner_user_id, updated_at)
       VALUES ($1, $2::bigint, $3, $4, $5, $6, $7::bigint, now())
       ON CONFLICT (customer_id) DO UPDATE SET tg_user_id = EXCLUDED.tg_user_id, username = EXCLUDED.username,
         first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name,
         language_code = coalesce(EXCLUDED.language_code, crm_tg_contacts.language_code),
         owner_user_id = coalesce(EXCLUDED.owner_user_id, crm_tg_contacts.owner_user_id), updated_at = now()`,
      [
        c.customer_id, tgIdText(c.tg_user_id), cleanTgUsername(c.username), cleanAddressBookName(c.first_name), cleanAddressBookName(c.last_name),
        cleanLanguage(c.language_code), c.owner_user_id == null ? null : tgIdText(c.owner_user_id),
      ],
    );
  }

  /** The newest live customer message (shown on the screen); last_inbound_at only moves forward. */
  async touchTgInbound(customerId: string, at: string, q: Queryable = this.db): Promise<void> {
    await q.query(
      "UPDATE crm_tg_contacts SET last_inbound_at = greatest(coalesce(last_inbound_at, $2::timestamptz), $2::timestamptz) WHERE customer_id = $1",
      [customerId, at],
    );
  }

  async tgContact(customerId: string, q: Queryable = this.db): Promise<TgContact | null> {
    const { rows } = await q.query<Omit<TgContact, "last_inbound_at" | "updated_at"> & { last_inbound_at: Date | string | null; updated_at: Date | string }>(
      `SELECT customer_id, tg_user_id::text AS tg_user_id, username, first_name, last_name, language_code, owner_user_id::text AS owner_user_id,
              last_inbound_at, updated_at
         FROM crm_tg_contacts WHERE customer_id = $1`,
      [customerId],
    );
    const r = rows[0];
    return r ? { ...r, last_inbound_at: iso(r.last_inbound_at), updated_at: iso(r.updated_at)! } : null;
  }

  /**
   * Point a username (identity kind tg_username - never shown; it masks the customer's names in texts) at this
   * customer, in the caller's transaction under the advisory lock on "tg_username:<name>" (taken here). Usernames are
   * reassignable, so they are never resolved or merged on: the username leaves any other customer, this customer's
   * other usernames go, then it is linked here. A username that is not one (or null) only removes this customer's.
   */
  async repointTgUsername(customerId: string, username: string | null | undefined, at: string, q: Queryable): Promise<string | null> {
    const name = normalizeTgUsername(username);
    if (name) await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`tg_username:${name}`]);
    await q.query(
      "DELETE FROM crm_customer_identities WHERE kind = 'tg_username' AND ((value = $1 AND customer_id <> $2) OR (customer_id = $2 AND value IS DISTINCT FROM $1))",
      [name, customerId],
    );
    if (name) await this.messages.linkIdentity("tg_username", name, customerId, at, q);
    return name;
  }

  // ------------------------------------------------------------------ edits and deletes on the message log

  /** The message with this (channel, external_id), locked FOR UPDATE in the caller's transaction; null when unknown. */
  async getForUpdate(channel: string, externalId: string, q: Queryable): Promise<StoredMessage | null> {
    const { rows } = await q.query<{ message_id: string }>("SELECT message_id FROM crm_messages WHERE channel = $1 AND external_id = $2 FOR UPDATE", [channel, externalId]);
    return rows[0] ? this.messages.getMessage(rows[0].message_id, q) : null;
  }

  /**
   * Apply an edit to a logged message (in the caller's transaction; the row is locked here too). Only an edit newer
   * than the stored version counts (else "older", nothing changes). A live location replaces data.location; the same
   * text and attachment only move data.edited_at; a new text, or an attachment of another kind or file_unique_id than
   * media[0] (Telegram's "replace photo / file"), pushes the previous version ({at, text}, plus media: the earlier item
   * when it was replaced) to data.edits (the newest 10 are kept) and replaces text (and lang when given), media[0] and
   * the type. `replaced`: the attachment changed - the caller queues the new file (replaceMedia); the earlier stored
   * object stays in the bucket as that version. Labels are the caller's (a message still in its draft is re-classified
   * with MessageRepository.setLabels).
   */
  async applyEdit(id: string, edit: TgEditInput, q: Queryable): Promise<{ outcome: TgEditOutcome; message: StoredMessage; replaced: boolean }> {
    const at = Date.parse(edit.edited_at);
    if (!Number.isFinite(at)) throw new RangeError("edited_at is not a time");
    await q.query("SELECT 1 FROM crm_messages WHERE message_id = $1 FOR UPDATE", [id]);
    const m = await this.messages.getMessage(id, q);
    if (!m) throw new RangeError(`message ${id} not found`);
    const previousAt = typeof m.data.edited_at === "string" && Number.isFinite(Date.parse(m.data.edited_at)) ? m.data.edited_at : m.sent_at;
    if (at <= Math.max(Date.parse(m.sent_at), Date.parse(previousAt))) return { outcome: "older", message: m, replaced: false };
    const data: Record<string, unknown> = { ...m.data, edited_at: new Date(at).toISOString() };
    let text = m.text;
    let lang = m.lang;
    let media = m.media;
    let type = m.type;
    let replaced = false;
    let outcome: TgEditOutcome;
    if (edit.location !== undefined) {
      data.location = edit.location;
      outcome = "location";
    } else {
      const old = Array.isArray(m.media) && isObject(m.media[0]) ? (m.media[0] as TgMediaMeta) : null;
      const next = edit.media ?? null;
      replaced = next !== null && (old === null || old.kind !== next.kind || (old.file_unique_id ?? null) !== (next.file_unique_id ?? null));
      const textChanged = edit.text !== undefined && (edit.text ?? null) !== (m.text ?? null);
      if (!textChanged && !replaced) {
        outcome = "same";
      } else {
        const edits = Array.isArray(m.data.edits) ? (m.data.edits as unknown[]).filter(isObject) : [];
        data.edits = [...edits, { at: previousAt, text: m.text, ...(replaced ? { media: old } : {}) }].slice(-TG_EDITS_KEPT);
        if (textChanged) {
          text = edit.text ?? null;
          if (edit.lang !== undefined) lang = edit.lang;
        }
        if (replaced) {
          media = [next!, ...(m.media ?? []).slice(1)];
          if (edit.type) type = edit.type;
        }
        outcome = "edited";
      }
    }
    // the media column is written only when the attachment is replaced (a stored mark landing meanwhile is kept)
    await q.query(
      `UPDATE crm_messages SET text = $2, lang = $3, data = $4,
              media = CASE WHEN $5::boolean THEN $6::jsonb ELSE media END, type = CASE WHEN $5::boolean THEN $7 ELSE type END
        WHERE message_id = $1`,
      [id, text, lang, json(data), replaced, replaced ? json(media) : null, type],
    );
    return { outcome, message: { ...m, text, lang, data, media, type }, replaced };
  }

  /**
   * Mark deleted messages (deleted_business_messages): data.deleted_at is set once (the first delete wins) and the text
   * stays - the CRM keeps the record and shows it as deleted. A message still in its inquiry draft leaves it (draft
   * false, no inquiry). Unknown external ids are not returned; each gets a mark in crm_tg_deleted (the first delete
   * wins), so a message that comes after its delete is logged already marked (deleteMark). In the caller's transaction,
   * under the chat's lock - the one every insert of that chat's messages takes.
   */
  async markDeleted(channel: string, externalIds: readonly string[], at: string, q: Queryable): Promise<TgDeleted[]> {
    if (!externalIds.length) return [];
    const when = new Date(at).toISOString();
    const { rows } = await q.query<TgDeleted>(
      `WITH old AS (SELECT message_id, draft, data ? 'deleted_at' AS had FROM crm_messages
                     WHERE channel = $1 AND external_id = ANY($2::text[]) FOR UPDATE)
       UPDATE crm_messages m SET draft = false,
              data = CASE WHEN old.had THEN m.data ELSE m.data || jsonb_build_object('deleted_at', $3::text) END
         FROM old WHERE m.message_id = old.message_id
       RETURNING m.message_id, m.external_id, old.draft AS was_draft, NOT old.had AS newly`,
      [channel, [...externalIds], when],
    );
    const found = new Set(rows.map((r) => r.external_id));
    // delete marks are Telegram's (crm_tg_deleted is keyed by the external id alone)
    const early = channel === "telegram" ? [...new Set(externalIds)].filter((x) => !found.has(x)) : [];
    if (early.length) {
      await q.query(
        "INSERT INTO crm_tg_deleted (external_id, deleted_at) SELECT x, $2::timestamptz FROM unnest($1::text[]) AS x ON CONFLICT (external_id) DO NOTHING",
        [early, when],
      );
    }
    return rows.sort((a, b) => externalIds.indexOf(a.external_id) - externalIds.indexOf(b.external_id));
  }

  /**
   * When a delete that came before this message marked it (crm_tg_deleted), as ISO; null when none did. Every path that
   * logs a message (a customer's, a staff echo, an edit logged as the message) reads it under the chat's lock and
   * stores the message already marked: data.deleted_at, never a draft.
   */
  async deleteMark(externalId: string, q: Queryable = this.db): Promise<string | null> {
    const { rows } = await q.query<{ deleted_at: Date | string }>("SELECT deleted_at FROM crm_tg_deleted WHERE external_id = $1", [externalId]);
    return rows[0] ? iso(rows[0].deleted_at) : null;
  }

  /**
   * The Business bot delivered a message the tg-user sender logged itself at the send (kit 0.12.10 - data.logged_by
   * TG_SENT_LOGGED_BY, telegram/user/sender.ts): data.bot_echo_at is set once - the bot sees that chat. Any other row (the
   * bot's own, a customer's) is left as it is. True when it was set now.
   */
  async markBotEcho(externalId: string, at: string, q: Queryable = this.db): Promise<boolean> {
    const { rows } = await q.query<{ message_id: string }>(
      `UPDATE crm_messages SET data = data || jsonb_build_object('bot_echo_at', $2::text)
        WHERE channel = 'telegram' AND external_id = $1 AND data->>'logged_by' = $3 AND NOT (data ? 'bot_echo_at')
        RETURNING message_id`,
      [externalId, new Date(at).toISOString(), TG_SENT_LOGGED_BY],
    );
    return rows.length > 0;
  }

  /** Delete marks older than `days` (their message never came); returns the count. */
  async expireDeleteMarks(days: number = TG_DELETE_MARK_DAYS): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      "WITH gone AS (DELETE FROM crm_tg_deleted WHERE created_at < now() - make_interval(days => $1) RETURNING 1) SELECT count(*)::int AS n FROM gone",
      [days],
    );
    return rows[0]?.n ?? 0;
  }

  // ------------------------------------------------------------------ attachments (getFile → the CRM bucket)

  /**
   * Queue attachments of a logged message; an (message, idx) already queued is kept. Returns how many were added.
   * `skip` (kit 0.12.0): recorded metadata-only, never downloaded - the attachments of the company account's own
   * messages (echoes: staff on the app, the account's automatic messages, the CRM's sends).
   */
  async addMedia(rows: readonly TgMediaInput[], q: Queryable = this.db, opts: { skip?: boolean } = {}): Promise<number> {
    let added = 0;
    for (const r of rows) {
      // a skipped (echo) attachment gets no screen copy: its preview source is not kept
      const p = opts.skip ? null : (r.preview ?? null);
      const { rows: ins } = await q.query<{ id: string }>(
        `INSERT INTO crm_tg_media (message_id, idx, file_id, file_unique_id, kind, mime_type, size, status, preview_file_id, preview_file_unique_id, preview_size, preview_w, preview_h)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (message_id, idx) DO NOTHING RETURNING id::text AS id`,
        [r.message_id, r.idx, r.file_id, r.file_unique_id, r.kind, r.mime_type ?? null, r.size ?? null, opts.skip ? "skipped" : "pending", p?.file_id ?? null, p?.file_unique_id ?? null, p?.size ?? null, p?.w ?? null, p?.h ?? null],
      );
      added += ins.length;
    }
    return added;
  }

  /**
   * An edit replaced the message's attachment: the (message, idx) row takes the new file and is due at once (pending,
   * both attempt counts 0, the earlier object name, sha256 and size cleared); a row not queued yet is added. Only when
   * the file_unique_id differs - the same file needs no new copy. The earlier object stays in the bucket. True when queued.
   * `skip`: the new file is recorded metadata-only (an echo's attachment, kit 0.12.0). Kit 0.12.11: the earlier file's
   * screen copy row goes (messages.json shows no [사진 보기] until the new file's copy is written over it).
   */
  async replaceMedia(r: TgMediaInput, q: Queryable = this.db, opts: { skip?: boolean } = {}): Promise<boolean> {
    const p = opts.skip ? null : (r.preview ?? null);
    const { rows } = await q.query<{ id: string }>(
      `INSERT INTO crm_tg_media (message_id, idx, file_id, file_unique_id, kind, mime_type, size, status, preview_file_id, preview_file_unique_id, preview_size, preview_w, preview_h)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (message_id, idx) DO UPDATE SET file_id = EXCLUDED.file_id, file_unique_id = EXCLUDED.file_unique_id, kind = EXCLUDED.kind,
              mime_type = EXCLUDED.mime_type, size = EXCLUDED.size, status = EXCLUDED.status, attempts = 0, hard_attempts = 0, next_attempt_at = now(),
              object_name = NULL, sha256 = NULL, stored_size = NULL, last_error = NULL, updated_at = now(),
              preview_file_id = EXCLUDED.preview_file_id, preview_file_unique_id = EXCLUDED.preview_file_unique_id, preview_size = EXCLUDED.preview_size,
              preview_w = EXCLUDED.preview_w, preview_h = EXCLUDED.preview_h, preview_tries = 0, preview_retry_at = NULL
        WHERE crm_tg_media.file_unique_id IS DISTINCT FROM EXCLUDED.file_unique_id
       RETURNING id::text AS id`,
      [r.message_id, r.idx, r.file_id, r.file_unique_id, r.kind, r.mime_type ?? null, r.size ?? null, opts.skip ? "skipped" : "pending", p?.file_id ?? null, p?.file_unique_id ?? null, p?.size ?? null, p?.w ?? null, p?.h ?? null],
    );
    if (rows.length) await new MessagePreviewRepository(this.db).remove(r.message_id, r.idx, q);
    return rows.length > 0;
  }

  /** Claim due pending rows under a lease (SKIP LOCKED), oldest first; each claim counts as an attempt. */
  async claimMedia(limit = 5, leaseSeconds = 300): Promise<TgMediaRow[]> {
    const { rows } = await this.db.query<MediaRowRaw>(
      `UPDATE crm_tg_media SET attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => $2), updated_at = now()
        WHERE id IN (SELECT id FROM crm_tg_media WHERE status = 'pending' AND next_attempt_at <= now() ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING ${MEDIA_ROW_COLUMNS}`,
      [limit, leaseSeconds],
    );
    return rows.map(toMediaRow).sort((a, b) => Number(a.id) - Number(b.id));
  }

  /**
   * Kit 0.12.11 review: a screen copy failed for a temporary reason - one more failed try; due again 5, 15 or 45 minutes
   * later while at most TG_PREVIEW_RETRIES tries have failed since the first, else given up (preview_retry_at NULL).
   * Only while the row still holds that file and is stored. True when it will be tried again.
   */
  async deferPreview(id: string, fileUniqueId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ again: boolean }>(
      `UPDATE crm_tg_media SET preview_tries = preview_tries + 1, updated_at = now(),
              preview_retry_at = CASE WHEN preview_tries < $3 THEN now() + interval '5 minutes' * power(3, preview_tries) ELSE NULL END
        WHERE id = $1::bigint AND status = 'stored' AND file_unique_id = $2
        RETURNING preview_retry_at IS NOT NULL AS again`,
      [id, fileUniqueId, TG_PREVIEW_RETRIES],
    );
    return rows[0]?.again ?? false;
  }

  /** Kit 0.12.11 review: stored rows whose screen copy is due again, claimed under a lease (SKIP LOCKED), the longest due first. */
  async claimPreviewRetries(limit = 5, leaseSeconds = 300): Promise<TgPreviewRetryRow[]> {
    const { rows } = await this.db.query<MediaRowRaw & { object_name: string | null; stored_size: string | null }>(
      `UPDATE crm_tg_media SET preview_retry_at = now() + make_interval(secs => $2)
        WHERE id IN (SELECT id FROM crm_tg_media WHERE preview_retry_at <= now() AND status = 'stored' ORDER BY preview_retry_at, id LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING ${MEDIA_ROW_COLUMNS}, object_name, stored_size::text AS stored_size`,
      [limit, leaseSeconds],
    );
    return rows.map(({ object_name, stored_size, ...r }) => ({ ...toMediaRow(r), object_name, stored_size: stored_size === null ? null : Number(stored_size) }));
  }

  /** Kit 0.12.11 review: no more tries of this row's screen copy (made, nothing to copy, or failed for good). */
  async settlePreview(id: string): Promise<void> {
    await this.db.query("UPDATE crm_tg_media SET preview_retry_at = NULL WHERE id = $1::bigint AND preview_retry_at IS NOT NULL", [id]);
  }

  /**
   * Record the outcome of a row. `stored` also marks the message's media item (crm_messages.media[idx]) with
   * stored: true and its sha256, in the same transaction; the object name stays in this table only. With
   * `fileUniqueId` (the file the attempt was for), nothing is recorded when an edit has replaced the row's file meanwhile.
   */
  async finishMedia(id: string, r: TgMediaResult, opts: { fileUniqueId?: string | null } = {}): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ message_id: string; idx: number }>(
        `UPDATE crm_tg_media SET status = $2, object_name = $3, sha256 = $4, stored_size = $5, last_error = left($6, 80), updated_at = now()
          WHERE id = $1::bigint AND ($7::text IS NULL OR file_unique_id = $7::text) RETURNING message_id, idx`,
        [id, r.status, r.object_name ?? null, r.sha256 ?? null, r.stored_size ?? null, r.error ?? null, opts.fileUniqueId ?? null],
      );
      const row = rows[0];
      if (r.status !== "stored" || !row) return;
      await tx.query(
        `UPDATE crm_messages SET media = jsonb_set(media, ARRAY[$2::text], (media -> $3::int) || jsonb_build_object('stored', true, 'sha256', $4::text))
          WHERE message_id = $1 AND jsonb_typeof(media) = 'array' AND jsonb_typeof(media -> $3::int) = 'object'`,
        [row.message_id, String(row.idx), row.idx, r.sha256 ?? null],
      );
    });
  }

  /**
   * A failed download: due again after greatest(retry_after, least(1 h, 30 s × 2^min(attempts - 1, 7))) - every try
   * counts there, and the exponent is capped, so the interval never overflows however long a row retries. An error
   * about the file adds one to hard_attempts and fails the row at TG_MEDIA_MAX_ATTEMPTS of those, however many
   * temporary tries came before; a temporary one (`transient`) is not counted there and fails the row only once it is
   * TG_TRANSIENT_DAYS old. `errorClass` is a class or kind, never a message.
   */
  async failMedia(id: string, errorClass: string, f: TgMediaFailure = {}): Promise<{ failed: boolean }> {
    const { rows } = await this.db.query<{ failed: boolean }>(
      `UPDATE crm_tg_media SET last_error = left($2, 80), updated_at = now(),
              hard_attempts = hard_attempts + CASE WHEN $3::boolean THEN 0 ELSE 1 END,
              next_attempt_at = now() + greatest(make_interval(secs => $4::double precision),
                                                 least(interval '1 hour', interval '30 seconds' * power(2, least(greatest(attempts - 1, 0), 7)))),
              status = CASE WHEN $3::boolean AND created_at < now() - make_interval(days => $6::int) THEN 'failed'
                            WHEN NOT $3::boolean AND hard_attempts + 1 >= $5 THEN 'failed'
                            ELSE status END
        WHERE id = $1::bigint AND status = 'pending' AND ($7::text IS NULL OR file_unique_id = $7::text)
        RETURNING status = 'failed' AS failed`,
      [id, errorClass, f.transient === true, retrySeconds(f.retryAfter), TG_MEDIA_MAX_ATTEMPTS, TG_TRANSIENT_DAYS, f.fileUniqueId ?? null],
    );
    return { failed: rows[0]?.failed ?? false };
  }

  /**
   * `crm tg-media-retry`: every failed row back to pending, due at once, both attempt counts and the error cleared.
   * Returns the count.
   */
  async requeueFailedMedia(q: Queryable = this.db): Promise<number> {
    const { rows } = await q.query<{ n: number }>(
      `WITH r AS (UPDATE crm_tg_media SET status = 'pending', attempts = 0, hard_attempts = 0, next_attempt_at = now(), last_error = NULL, updated_at = now()
                   WHERE status = 'failed' RETURNING 1)
       SELECT count(*)::int AS n FROM r`,
    );
    return rows[0]?.n ?? 0;
  }

  /**
   * Pending attachments of the company account's own messages (echoes - queued by an earlier kit) become skipped
   * without an attempt: echo attachments are metadata-only (kit 0.12.0). Returns the count.
   */
  async skipEchoMedia(): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `WITH s AS (UPDATE crm_tg_media x SET status = 'skipped', updated_at = now()
                   WHERE x.status = 'pending' AND EXISTS (SELECT 1 FROM crm_messages m WHERE m.message_id = x.message_id AND m.direction = 'echo') RETURNING 1)
       SELECT count(*)::int AS n FROM s`,
    );
    return rows[0]?.n ?? 0;
  }

  /** Every pending row becomes skipped without an attempt (no bucket, no token, or TG_MEDIA=off); returns the count. */
  async skipPendingMedia(): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      "WITH s AS (UPDATE crm_tg_media SET status = 'skipped', updated_at = now() WHERE status = 'pending' RETURNING 1) SELECT count(*)::int AS n FROM s",
    );
    return rows[0]?.n ?? 0;
  }

  async mediaCounts(): Promise<Record<TgMediaStatus, number>> {
    const { rows } = await this.db.query<{ status: TgMediaStatus; n: number }>("SELECT status, count(*)::int AS n FROM crm_tg_media GROUP BY status");
    const out: Record<TgMediaStatus, number> = { pending: 0, stored: 0, too_large: 0, failed: 0, skipped: 0 };
    for (const r of rows) out[r.status] = r.n;
    return out;
  }
}
