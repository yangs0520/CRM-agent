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
 * parked after INBOX_MAX_ATTEMPTS), or held for a business account not allowed yet (released by `g9crm tg allow`,
 * deleted by `g9crm tg deny` or after TG_HELD_DAYS) → update_id released 48 h after the row is finished or parked →
 * deleted after TG_INBOX_RETENTION_DAYS.
 */
import type { MediaMeta, StoredMessage } from "./messages.js";
import { cleanAddressBookName, INBOX_MAX_ATTEMPTS, MessageRepository } from "./messages.js";
import type { Db, Queryable } from "./db.js";

const json = (v: unknown): string => JSON.stringify(v);
const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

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

/** A username as kept for display: without "@", at most 64 characters of Telegram's alphabet; anything else → null. */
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
  /** Waiting for `g9crm tg allow` or for the connection to be enabled again. */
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
}

/** older = not newer than the stored version (nothing changed); same = same text (only data.edited_at moved). */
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

/** After this many failed download attempts a media row becomes failed. */
export const TG_MEDIA_MAX_ATTEMPTS = 5;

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
}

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

  /** Back off exponentially (capped at 1 h); park the row after INBOX_MAX_ATTEMPTS. `errorClass` is a class name, never a message. */
  async failTgInbox(id: string, errorClass: string): Promise<{ parked: boolean }> {
    const { rows } = await this.db.query<{ parked: boolean }>(
      `UPDATE crm_tg_inbox SET last_error = left($2, 80),
         next_attempt_at = now() + least(interval '1 hour', interval '1 second' * power(2, attempts)),
         parked_at = CASE WHEN attempts >= $3 THEN now() ELSE NULL END
       WHERE id = $1::bigint RETURNING parked_at IS NOT NULL AS parked`,
      [id, errorClass, INBOX_MAX_ATTEMPTS],
    );
    return { parked: rows[0]?.parked ?? false };
  }

  /**
   * Keep a claimed row aside for this business connection (its account is not allowed yet, or the connection is
   * disabled). Not an attempt: the claim's count is given back, and the row is due at once when released. held_at
   * keeps the first hold, so TG_HELD_DAYS counts from there.
   */
  async holdTgInbox(id: string, connectionId: string): Promise<void> {
    await this.db.query(
      `UPDATE crm_tg_inbox SET held_connection = $2, held_at = coalesce(held_at, now()), attempts = greatest(attempts - 1, 0),
              next_attempt_at = now(), last_error = NULL
        WHERE id = $1::bigint`,
      [id, connectionId],
    );
  }

  /** Release the rows held for these connections (the account was allowed, the connection enabled); returns the count. */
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

  /** Delete the rows held for these connections (`g9crm tg deny`); returns the count. */
  async deleteHeld(connectionIds: readonly string[]): Promise<number> {
    if (!connectionIds.length) return 0;
    const { rows } = await this.db.query<{ n: number }>(
      "WITH gone AS (DELETE FROM crm_tg_inbox WHERE held_connection = ANY($1::text[]) RETURNING 1) SELECT count(*)::int AS n FROM gone",
      [[...connectionIds]],
    );
    return rows[0]?.n ?? 0;
  }

  /** Delete rows held longer than `days` (nobody allowed the account): they hold someone else's chats. Returns the count. */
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

  /** The newest live customer message (the 0.9.1 24-hour rule); last_inbound_at only moves forward. */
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
   * Point a display username at this customer, in the caller's transaction under the advisory lock on
   * "tg_username:<name>" (taken here). Usernames are reassignable, so they are never resolved or merged on: the
   * username leaves any other customer, this customer's other usernames go, then it is linked here. A username that is
   * not one (or null) only removes this customer's.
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
   * text only moves data.edited_at; a new text pushes the previous version ({at, text}) to data.edits (the newest 10
   * are kept) and replaces text (and lang when given). Labels are the caller's (a message still in its draft is
   * re-classified with MessageRepository.setLabels).
   */
  async applyEdit(id: string, edit: TgEditInput, q: Queryable): Promise<{ outcome: TgEditOutcome; message: StoredMessage }> {
    const at = Date.parse(edit.edited_at);
    if (!Number.isFinite(at)) throw new RangeError("edited_at is not a time");
    await q.query("SELECT 1 FROM crm_messages WHERE message_id = $1 FOR UPDATE", [id]);
    const m = await this.messages.getMessage(id, q);
    if (!m) throw new RangeError(`message ${id} not found`);
    const previousAt = typeof m.data.edited_at === "string" && Number.isFinite(Date.parse(m.data.edited_at)) ? m.data.edited_at : m.sent_at;
    if (at <= Math.max(Date.parse(m.sent_at), Date.parse(previousAt))) return { outcome: "older", message: m };
    const data: Record<string, unknown> = { ...m.data, edited_at: new Date(at).toISOString() };
    let text = m.text;
    let lang = m.lang;
    let outcome: TgEditOutcome;
    if (edit.location !== undefined) {
      data.location = edit.location;
      outcome = "location";
    } else if (edit.text === undefined || (edit.text ?? null) === (m.text ?? null)) {
      outcome = "same";
    } else {
      const edits = Array.isArray(m.data.edits) ? (m.data.edits as unknown[]).filter(isObject) : [];
      data.edits = [...edits, { at: previousAt, text: m.text }].slice(-TG_EDITS_KEPT);
      text = edit.text ?? null;
      if (edit.lang !== undefined) lang = edit.lang;
      outcome = "edited";
    }
    await q.query("UPDATE crm_messages SET text = $2, lang = $3, data = $4 WHERE message_id = $1", [id, text, lang, json(data)]);
    return { outcome, message: { ...m, text, lang, data } };
  }

  /**
   * Mark deleted messages (deleted_business_messages): data.deleted_at is set once (the first delete wins) and the text
   * stays - the CRM keeps the record and shows it as deleted. A message still in its inquiry draft leaves it (draft
   * false, no inquiry). Unknown external ids are not returned.
   */
  async markDeleted(channel: string, externalIds: readonly string[], at: string, q: Queryable): Promise<TgDeleted[]> {
    if (!externalIds.length) return [];
    const { rows } = await q.query<TgDeleted>(
      `WITH old AS (SELECT message_id, draft, data ? 'deleted_at' AS had FROM crm_messages
                     WHERE channel = $1 AND external_id = ANY($2::text[]) FOR UPDATE)
       UPDATE crm_messages m SET draft = false,
              data = CASE WHEN old.had THEN m.data ELSE m.data || jsonb_build_object('deleted_at', $3::text) END
         FROM old WHERE m.message_id = old.message_id
       RETURNING m.message_id, m.external_id, old.draft AS was_draft, NOT old.had AS newly`,
      [channel, [...externalIds], new Date(at).toISOString()],
    );
    return rows.sort((a, b) => externalIds.indexOf(a.external_id) - externalIds.indexOf(b.external_id));
  }

  // ------------------------------------------------------------------ attachments (getFile → the CRM bucket)

  /** Queue attachments of a logged message; an (message, idx) already queued is kept. Returns how many were added. */
  async addMedia(rows: readonly TgMediaInput[], q: Queryable = this.db): Promise<number> {
    let added = 0;
    for (const r of rows) {
      const { rows: ins } = await q.query<{ id: string }>(
        `INSERT INTO crm_tg_media (message_id, idx, file_id, file_unique_id, kind, mime_type, size) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (message_id, idx) DO NOTHING RETURNING id::text AS id`,
        [r.message_id, r.idx, r.file_id, r.file_unique_id, r.kind, r.mime_type ?? null, r.size ?? null],
      );
      added += ins.length;
    }
    return added;
  }

  /** Claim due pending rows under a lease (SKIP LOCKED), oldest first; each claim counts as an attempt. */
  async claimMedia(limit = 5, leaseSeconds = 300): Promise<TgMediaRow[]> {
    const { rows } = await this.db.query<Omit<TgMediaRow, "size" | "created_at"> & { size: string | null; created_at: Date | string }>(
      `UPDATE crm_tg_media SET attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => $2), updated_at = now()
        WHERE id IN (SELECT id FROM crm_tg_media WHERE status = 'pending' AND next_attempt_at <= now() ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING id::text AS id, message_id, idx, file_id, file_unique_id, kind, mime_type, size::text AS size, attempts, created_at`,
      [limit, leaseSeconds],
    );
    return rows
      .map((r) => ({ ...r, size: r.size === null ? null : Number(r.size), created_at: iso(r.created_at)! }))
      .sort((a, b) => Number(a.id) - Number(b.id));
  }

  /**
   * Record the outcome of a row. `stored` also marks the message's media item (crm_messages.media[idx]) with
   * stored: true and its sha256, in the same transaction; the object name stays in this table only.
   */
  async finishMedia(id: string, r: TgMediaResult): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ message_id: string; idx: number }>(
        `UPDATE crm_tg_media SET status = $2, object_name = $3, sha256 = $4, stored_size = $5, last_error = left($6, 80), updated_at = now()
          WHERE id = $1::bigint RETURNING message_id, idx`,
        [id, r.status, r.object_name ?? null, r.sha256 ?? null, r.stored_size ?? null, r.error ?? null],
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
   * A failed download: back off (30 s, doubling, capped at 1 h) and give up as failed after TG_MEDIA_MAX_ATTEMPTS.
   * `errorClass` is a class or kind, never a message.
   */
  async failMedia(id: string, errorClass: string): Promise<{ failed: boolean }> {
    const { rows } = await this.db.query<{ failed: boolean }>(
      `UPDATE crm_tg_media SET last_error = left($2, 80), updated_at = now(),
              next_attempt_at = now() + least(interval '1 hour', interval '30 seconds' * power(2, attempts - 1)),
              status = CASE WHEN attempts >= $3 THEN 'failed' ELSE status END
        WHERE id = $1::bigint RETURNING status = 'failed' AS failed`,
      [id, errorClass, TG_MEDIA_MAX_ATTEMPTS],
    );
    return { failed: rows[0]?.failed ?? false };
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
