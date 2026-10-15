/**
 * The customer message log, WhatsApp inbox, identities, window, consents and learned classifier
 * models in PostgreSQL (migration 004_whatsapp; whatsapp-design §6, impl-decisions R1, R7, R8), and
 * the WhatsApp Business app's address book (migration 008, field smb_app_state_sync).
 *
 * Message texts, numbers, BSUIDs, profile names and address-book names are personal data: they are
 * stored here and nowhere else. Errors written to the inbox carry an error class only, never a value.
 */
import { createHash, randomBytes } from "node:crypto";
import type { LabelHit } from "../messages/classify.js";
import type { LearnedModel } from "../messages/learn.js";
import type { LabelSource } from "../messages/taxonomy.js";
import type { Db, Queryable } from "./db.js";

const json = (v: unknown): string => JSON.stringify(v);
const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

export type MessageDirection = "in" | "out" | "echo";
export type MessageSource = "live" | "history" | "import";
export type MessageState = "open" | "doing" | "done";
export const MESSAGE_STATES: readonly MessageState[] = ["open", "doing", "done"];

export type IdentityKind = "wa_id" | "wa_bsuid" | "wa_parent_bsuid" | "wa_username" | "phone_e164" | "email" | "tg_user_id" | "tg_username";

/** Attachment metadata; the bytes are never stored here. */
export interface MediaMeta {
  kind: string;
  id?: string | null;
  mime_type?: string | null;
  sha256?: string | null;
  filename?: string | null;
  /** Chat export: the file was not included ("<Media omitted>"). */
  omitted?: boolean;
}

export interface NewMessage {
  channel: string;
  external_id: string;
  direction: MessageDirection;
  source: MessageSource;
  customer_id: string | null;
  type: string;
  sent_at: string;
  text?: string | null;
  media?: MediaMeta[] | null;
  context_id?: string | null;
  lang?: string | null;
  labels?: LabelHit[];
  label_source?: LabelSource | null;
  model_version?: number | null;
  state?: MessageState;
  draft?: boolean;
  inquiry_id?: string | null;
  dispatch_id?: string | null;
  data?: Record<string, unknown>;
}

export interface StoredMessage {
  message_id: string;
  channel: string;
  external_id: string;
  direction: MessageDirection;
  source: MessageSource;
  customer_id: string | null;
  type: string;
  sent_at: string;
  received_at: string;
  text: string | null;
  media: MediaMeta[] | null;
  context_id: string | null;
  lang: string | null;
  inquiry_id: string | null;
  dispatch_id: string | null;
  labels: LabelHit[];
  label_source: LabelSource | null;
  model_version: number | null;
  state: MessageState;
  assignee: string | null;
  note: string | null;
  status: string | null;
  status_at: string | null;
  draft: boolean;
  data: Record<string, unknown>;
}

export interface MessageFilter {
  customer_id?: string;
  direction?: MessageDirection;
  source?: MessageSource;
  state?: MessageState;
  channel?: string;
  limit?: number;
}

/** The log screen's filters (docs/ui-drafts/message-log.html); every field is optional. */
export interface LogQuery {
  /** Messages carrying any of these labels: one label, or every label of a group. */
  labels?: readonly string[] | null;
  /** File requests (file.*) whose labels name this object (engine, exterior, interior, part). */
  object?: string | null;
  states?: readonly MessageState[] | null;
  channel?: string | null;
  direction?: MessageDirection | null;
  /** Source of the message's labels; "none" = never classified (buttons, locations, staff messages). */
  label_source?: LabelSource | "none" | null;
  /** Sent at or after this time. */
  since?: string | null;
  /** Customer name or id, country code, or a word of the text; 4 or more digits also match the end of the customer's number. */
  q?: string | null;
  limit?: number;
}

/** A log row with the customer fields the list shows (the screen masks the number). */
export interface LogRow extends StoredMessage {
  customer_name: string | null;
  customer_country: string | null;
  customer_phone: string | null;
}

/** Customer messages not done yet (open or in progress), per label group and label: the screen's tiles. */
export interface OpenCounts {
  /** All customer messages not done. */
  todo: number;
  /** Customer messages sent since the given time (the "today" line). */
  since: number;
  /** Label id prefix ("inquiry", "file", "doc", "fund", "other") -> messages with any such label. */
  prefixes: Record<string, number>;
  /** Label id -> messages. */
  labels: Record<string, number>;
  /** fund.transfer kind (notice / proof) -> messages. */
  transfer: Record<string, number>;
}

export interface LabelLogEntry {
  at: string;
  actor: string;
  source: string;
  old_labels: string[] | null;
  new_labels: string[] | null;
  old_state: string | null;
  new_state: string | null;
  note: string | null;
}

export interface InboxRow {
  id: string;
  raw: Buffer;
  attempts: number;
  /** When the webhook stored the body: event ages are measured from here, not from when the worker runs. */
  received_at: string;
}

export interface ConsentRecord {
  customer_id: string;
  channel: string;
  purpose: "marketing" | "service" | "all";
  status: "granted" | "revoked";
  method: string;
  evidence: string | null;
  recorded_by: string;
  at: string;
}

export interface MergeCandidate {
  customer_a: string;
  customer_b: string;
  reason: string;
  evidence: string | null;
  created_at: string;
}

/** Delivery states in order; failed overrides sent but never delivered or read (whatsapp-design §8.7). */
export const STATUS_RANK: Readonly<Record<string, number>> = { accepted: 0, sent: 1, failed: 1.5, delivered: 2, read: 3 };
const RANK_SQL = (col: string) =>
  `CASE ${col} WHEN 'accepted' THEN 0 WHEN 'sent' THEN 1 WHEN 'failed' THEN 1.5 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE -1 END`;

/** After this many failed attempts an inbox row is parked for a person. */
export const INBOX_MAX_ATTEMPTS = 5;

export const newMessageId = (): string => `M-${randomBytes(8).toString("hex")}`;

/** Longest address-book name kept (the column's CHECK). */
export const ADDRESS_BOOK_NAME_MAX = 200;

/** An address-book name as stored: control characters blanked, trimmed, at most 200 code points; empty → null. */
export function cleanAddressBookName(v: string | null | undefined): string | null {
  const clean = (v ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").trim();
  if (!clean) return null;
  return Array.from(clean).slice(0, ADDRESS_BOOK_NAME_MAX).join("").trim() || null;
}

const labelIds = (labels: readonly LabelHit[] | null | undefined): string[] => (labels ?? []).map((h) => h.label);

const MESSAGE_COLUMNS = `message_id, channel, external_id, direction, source, customer_id, type, sent_at, received_at, text, media, context_id, lang,
  inquiry_id, dispatch_id, labels, label_source, model_version, state, assignee, note, status, status_at, draft, data`;

type MessageRow = Omit<StoredMessage, "sent_at" | "received_at" | "status_at" | "model_version"> & {
  sent_at: Date | string;
  received_at: Date | string;
  status_at: Date | string | null;
  model_version: number | string | null;
};

const toMessage = (r: MessageRow): StoredMessage => ({
  ...r,
  sent_at: iso(r.sent_at)!,
  received_at: iso(r.received_at)!,
  status_at: iso(r.status_at),
  model_version: r.model_version === null ? null : Number(r.model_version),
});

export class MessageRepository {
  constructor(readonly db: Db) {}

  // ------------------------------------------------------------------ inbox (webhook → worker)

  /**
   * One insert per webhook body; a byte-identical redelivery is a no-op (`inserted` false). The conflict has
   * no target on purpose: naming body_sha256 needs SELECT on that column, which the webhook role
   * crm_wa_ingest does not get (INSERT and SELECT (id) only); body_sha256 is the only key it can hit.
   */
  async insertInbox(raw: Buffer, q: Queryable = this.db): Promise<{ id: string | null; inserted: boolean }> {
    const sha = createHash("sha256").update(raw).digest();
    const { rows } = await q.query<{ id: string }>(
      "INSERT INTO crm_wa_inbox (body_sha256, raw) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id::text AS id",
      [sha, raw],
    );
    return { id: rows[0]?.id ?? null, inserted: rows.length > 0 };
  }

  /**
   * Claim due rows under a lease: next_attempt_at moves `leaseSeconds` ahead, so another worker skips
   * them until the lease ends (SKIP LOCKED for the claim itself). Processing is idempotent, so a row
   * whose worker died is simply processed again.
   */
  async claimInbox(limit = 20, leaseSeconds = 300): Promise<InboxRow[]> {
    const { rows } = await this.db.query<{ id: string; raw: Uint8Array; attempts: number; received_at: Date | string }>(
      `UPDATE crm_wa_inbox SET attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => $2)
        WHERE id IN (SELECT id FROM crm_wa_inbox WHERE processed_at IS NULL AND parked_at IS NULL AND next_attempt_at <= now()
                      ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING id::text AS id, raw, attempts, received_at`,
      [limit, leaseSeconds],
    );
    return rows
      .map((r) => ({ id: r.id, raw: Buffer.from(r.raw), attempts: r.attempts, received_at: iso(r.received_at)! }))
      .sort((a, b) => Number(a.id) - Number(b.id));
  }

  async finishInbox(id: string, result: Record<string, number>): Promise<void> {
    await this.db.query("UPDATE crm_wa_inbox SET processed_at = now(), last_error = NULL, result = $2 WHERE id = $1::bigint", [id, json(result)]);
  }

  /** Back off exponentially (capped at 1 h); park the row after INBOX_MAX_ATTEMPTS. `errorClass` is a class name, never a message. */
  async failInbox(id: string, errorClass: string): Promise<{ parked: boolean }> {
    const { rows } = await this.db.query<{ parked: boolean }>(
      `UPDATE crm_wa_inbox SET last_error = left($2, 80),
         next_attempt_at = now() + least(interval '1 hour', interval '1 second' * power(2, attempts)),
         parked_at = CASE WHEN attempts >= $3 THEN now() ELSE NULL END
       WHERE id = $1::bigint RETURNING parked_at IS NOT NULL AS parked`,
      [id, errorClass, INBOX_MAX_ATTEMPTS],
    );
    return { parked: rows[0]?.parked ?? false };
  }

  /** Delete processed bodies older than `days` (they hold personal data); returns the count. */
  async purgeInbox(days: number): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `WITH gone AS (DELETE FROM crm_wa_inbox WHERE processed_at IS NOT NULL AND received_at < now() - make_interval(days => $1) RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
      [days],
    );
    return rows[0]?.n ?? 0;
  }

  /**
   * Delete parked bodies received more than `days` ago: never processed, but they hold personal data and
   * Meta no longer redelivers them. Returns the count, which the worker logs for a person to look into.
   */
  async expireParkedInbox(days: number): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `WITH gone AS (DELETE FROM crm_wa_inbox WHERE parked_at IS NOT NULL AND processed_at IS NULL AND received_at < now() - make_interval(days => $1) RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
      [days],
    );
    return rows[0]?.n ?? 0;
  }

  async inboxCounts(): Promise<{ pending: number; processed: number; parked: number }> {
    const { rows } = await this.db.query<{ pending: number; processed: number; parked: number }>(
      `SELECT count(*) FILTER (WHERE processed_at IS NULL AND parked_at IS NULL)::int AS pending,
              count(*) FILTER (WHERE processed_at IS NOT NULL)::int AS processed,
              count(*) FILTER (WHERE parked_at IS NOT NULL)::int AS parked FROM crm_wa_inbox`,
    );
    return rows[0]!;
  }

  // ------------------------------------------------------------------ identities

  async findIdentity(kind: IdentityKind, value: string, q: Queryable = this.db): Promise<string | null> {
    const { rows } = await q.query<{ customer_id: string }>("SELECT customer_id FROM crm_customer_identities WHERE kind = $1 AND value = $2", [kind, value]);
    return rows[0]?.customer_id ?? null;
  }

  /** Link (kind, value) to the customer unless it already belongs to another; returns the owner. */
  async linkIdentity(kind: IdentityKind, value: string, customerId: string, at: string, q: Queryable = this.db): Promise<string> {
    await q.query(
      `INSERT INTO crm_customer_identities (kind, value, customer_id, first_seen, last_seen) VALUES ($1, $2, $3, $4, $4)
       ON CONFLICT (kind, value) DO UPDATE SET last_seen = greatest(crm_customer_identities.last_seen, EXCLUDED.last_seen)
         WHERE crm_customer_identities.customer_id = EXCLUDED.customer_id`,
      [kind, value, customerId, at],
    );
    return (await this.findIdentity(kind, value, q)) ?? customerId;
  }

  async listIdentities(customerId: string): Promise<Array<{ kind: IdentityKind; value: string }>> {
    const { rows } = await this.db.query<{ kind: IdentityKind; value: string }>(
      "SELECT kind, value FROM crm_customer_identities WHERE customer_id = $1 ORDER BY kind, value",
      [customerId],
    );
    return rows;
  }

  /** Customers whose stored phone has exactly these digits (the sample data stores "+41…"). */
  async customersByPhoneDigits(digits: string, q: Queryable = this.db): Promise<string[]> {
    const { rows } = await q.query<{ customer_id: string }>(
      `SELECT customer_id FROM crm_customers WHERE regexp_replace(coalesce(data->>'phone', ''), '\\D', '', 'g') = $1 ORDER BY customer_id`,
      [digits],
    );
    return rows.map((r) => r.customer_id);
  }

  async addMergeCandidate(a: string, b: string, reason: string, evidence: string | null, q: Queryable = this.db): Promise<void> {
    const [x, y] = a < b ? [a, b] : [b, a];
    await q.query(
      `INSERT INTO crm_customer_merge_candidates (customer_a, customer_b, reason, evidence) VALUES ($1, $2, $3, $4)
       ON CONFLICT (customer_a, customer_b, reason) DO NOTHING`,
      [x, y, reason, evidence],
    );
  }

  /** Unresolved merge candidates that involve this customer. */
  async mergeCandidatesOf(customerId: string): Promise<MergeCandidate[]> {
    const { rows } = await this.db.query<Omit<MergeCandidate, "created_at"> & { created_at: Date | string }>(
      "SELECT customer_a, customer_b, reason, evidence, created_at FROM crm_customer_merge_candidates WHERE resolved_at IS NULL AND $1 IN (customer_a, customer_b) ORDER BY id",
      [customerId],
    );
    return rows.map((r) => ({ ...r, created_at: iso(r.created_at)! }));
  }

  async listMergeCandidates(): Promise<MergeCandidate[]> {
    const { rows } = await this.db.query<Omit<MergeCandidate, "created_at"> & { created_at: Date | string }>(
      "SELECT customer_a, customer_b, reason, evidence, created_at FROM crm_customer_merge_candidates WHERE resolved_at IS NULL ORDER BY id",
    );
    return rows.map((r) => ({ ...r, created_at: iso(r.created_at)! }));
  }

  // ------------------------------------------------------------------ messages

  /** Insert one message; a known (channel, external_id) is a no-op and returns null. The classifier's labels are logged. */
  async insertMessage(m: NewMessage, q: Queryable = this.db): Promise<string | null> {
    const id = newMessageId();
    const { rows } = await q.query<{ message_id: string }>(
      `INSERT INTO crm_messages (message_id, channel, external_id, direction, source, customer_id, type, sent_at, text, media, context_id, lang,
         inquiry_id, dispatch_id, labels, label_source, model_version, state, draft, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
       ON CONFLICT (channel, external_id) DO NOTHING RETURNING message_id`,
      [
        id, m.channel, m.external_id, m.direction, m.source, m.customer_id, m.type, m.sent_at, m.text ?? null,
        m.media ? json(m.media) : null, m.context_id ?? null, m.lang ?? null, m.inquiry_id ?? null, m.dispatch_id ?? null,
        json(m.labels ?? []), m.label_source ?? null, m.model_version ?? null, m.state ?? "open", m.draft ?? false, json(m.data ?? {}),
      ],
    );
    if (!rows.length) return null;
    if (m.labels?.length) {
      await q.query(
        "INSERT INTO crm_message_label_log (message_id, actor, source, new_labels, new_state) VALUES ($1, $2, $3, $4, $5)",
        [id, m.model_version ? `classifier:model-${m.model_version}` : "classifier", m.label_source ?? "rules", json(labelIds(m.labels)), m.state ?? "open"],
      );
    }
    return id;
  }

  async getMessage(id: string, q: Queryable = this.db): Promise<StoredMessage | null> {
    const { rows } = await q.query<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM crm_messages WHERE message_id = $1`, [id]);
    return rows[0] ? toMessage(rows[0]) : null;
  }

  async getMessageByExternalId(channel: string, externalId: string): Promise<StoredMessage | null> {
    const { rows } = await this.db.query<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM crm_messages WHERE channel = $1 AND external_id = $2`, [channel, externalId]);
    return rows[0] ? toMessage(rows[0]) : null;
  }

  /** Newest first. */
  async listMessages(f: MessageFilter = {}): Promise<StoredMessage[]> {
    const { rows } = await this.db.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM crm_messages
        WHERE ($1::text IS NULL OR customer_id = $1) AND ($2::text IS NULL OR direction = $2) AND ($3::text IS NULL OR source = $3)
          AND ($4::text IS NULL OR state = $4) AND ($5::text IS NULL OR channel = $5)
        ORDER BY sent_at DESC, message_id LIMIT $6`,
      [f.customer_id ?? null, f.direction ?? null, f.source ?? null, f.state ?? null, f.channel ?? null, f.limit ?? 500],
    );
    return rows.map(toMessage);
  }

  /** Replace a message's labels (classifier, Claude session, staff) and log the change. */
  async setLabels(id: string, labels: LabelHit[], who: { source: LabelSource; actor: string; note?: string | null; model_version?: number | null }, q?: Queryable): Promise<void> {
    const run = async (tx: Queryable) => {
      const { rows } = await tx.query<{ labels: LabelHit[] }>("SELECT labels FROM crm_messages WHERE message_id = $1 FOR UPDATE", [id]);
      if (!rows[0]) throw new RangeError(`message ${id} not found`);
      await tx.query("UPDATE crm_messages SET labels = $2, label_source = $3, model_version = $4 WHERE message_id = $1", [id, json(labels), who.source, who.model_version ?? null]);
      await tx.query(
        "INSERT INTO crm_message_label_log (message_id, actor, source, old_labels, new_labels, note) VALUES ($1, $2, $3, $4, $5, $6)",
        [id, who.actor.slice(0, 80), who.source, json(labelIds(rows[0].labels)), json(labelIds(labels)), who.note?.slice(0, 200) ?? null],
      );
    };
    if (q) await run(q);
    else await this.db.transaction(run);
  }

  /** Processing state and assignee as on the log screen (미처리 / 처리 중 / 완료); logged. */
  async setState(id: string, change: { state: MessageState; by: string; assignee?: string | null; note?: string | null }): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ state: MessageState }>("SELECT state FROM crm_messages WHERE message_id = $1 FOR UPDATE", [id]);
      if (!rows[0]) throw new RangeError(`message ${id} not found`);
      await tx.query("UPDATE crm_messages SET state = $2, assignee = coalesce($3, assignee), note = coalesce($4, note) WHERE message_id = $1", [
        id, change.state, change.assignee?.slice(0, 80) ?? null, change.note?.slice(0, 200) ?? null,
      ]);
      await tx.query("INSERT INTO crm_message_label_log (message_id, actor, source, old_state, new_state, note) VALUES ($1, $2, 'state', $3, $4, $5)", [
        id, change.by.slice(0, 80), rows[0].state, change.state, change.note?.slice(0, 200) ?? null,
      ]);
    });
  }

  /** Oldest first. */
  async labelLog(id: string): Promise<LabelLogEntry[]> {
    const { rows } = await this.db.query<Omit<LabelLogEntry, "at"> & { at: Date | string }>(
      "SELECT at, actor, source, old_labels, new_labels, old_state, new_state, note FROM crm_message_label_log WHERE message_id = $1 ORDER BY id",
      [id],
    );
    return rows.map((r) => ({ ...r, at: iso(r.at)! }));
  }

  /**
   * Staff relabel from the log screen (source manual): labels, processing state and assignee in one
   * transaction with one audit row (old and new label ids; old and new state when it changed). `consent` is
   * written in the same transaction (an opt-out the staff member added).
   */
  async relabel(id: string, change: { labels: LabelHit[]; state: MessageState; by: string; note?: string | null; consent?: ConsentRecord | null }): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ labels: LabelHit[]; state: MessageState }>("SELECT labels, state FROM crm_messages WHERE message_id = $1 FOR UPDATE", [id]);
      if (!rows[0]) throw new RangeError(`message ${id} not found`);
      const by = change.by.slice(0, 80);
      const note = change.note?.slice(0, 200) || null;
      await tx.query(
        "UPDATE crm_messages SET labels = $2, label_source = 'manual', model_version = NULL, state = $3, assignee = $4, note = coalesce($5, note) WHERE message_id = $1",
        [id, json(change.labels), change.state, by, note],
      );
      const moved = rows[0].state !== change.state;
      await tx.query(
        "INSERT INTO crm_message_label_log (message_id, actor, source, old_labels, new_labels, old_state, new_state, note) VALUES ($1, $2, 'manual', $3, $4, $5, $6, $7)",
        [id, by, json(labelIds(rows[0].labels)), json(labelIds(change.labels)), moved ? rows[0].state : null, moved ? change.state : null, note],
      );
      if (change.consent) await this.addConsent(change.consent, tx);
    });
  }

  /** Customer messages not done (the navigation count). */
  async todoCount(): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_messages WHERE direction = 'in' AND state <> 'done'");
    return rows[0]?.n ?? 0;
  }

  /** The log screen's list, newest first, with the number of matching messages before the limit. */
  async searchLog(f: LogQuery = {}): Promise<{ rows: LogRow[]; total: number }> {
    const q = f.q?.trim() || null;
    const digits = q && /^\+?[\d\s().-]{4,}$/u.test(q) ? q.replace(/\D/gu, "") : null;
    const like = q ? `%${q.replace(/[\\%_]/gu, (c) => `\\${c}`)}%` : null;
    const { rows } = await this.db.query<MessageRow & { customer_name: string | null; customer_country: string | null; customer_phone: string | null; total: number }>(
      `SELECT ${MESSAGE_COLUMNS.replace(/(\w+)/gu, "m.$1")}, c.data->>'name' AS customer_name, c.country AS customer_country, c.data->>'phone' AS customer_phone,
              count(*) OVER ()::int AS total
         FROM crm_messages m LEFT JOIN crm_customers c ON c.customer_id = m.customer_id
        WHERE ($1::text[] IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(m.labels) e WHERE e->>'label' = ANY($1::text[])))
          AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(m.labels) e
                                           WHERE e->>'label' LIKE 'file.%' AND coalesce(e->'objects', '[]'::jsonb) @> jsonb_build_array($2::text)))
          AND ($3::text[] IS NULL OR m.state = ANY($3::text[]))
          AND ($4::text IS NULL OR m.channel = $4)
          AND ($5::text IS NULL OR m.direction = $5)
          AND ($6::text IS NULL OR m.label_source = $6 OR ($6 = 'none' AND m.label_source IS NULL))
          AND ($7::timestamptz IS NULL OR m.sent_at >= $7)
          AND ($8::text IS NULL OR m.text ILIKE $8 OR c.data->>'name' ILIKE $8 OR m.customer_id = $9::text OR c.country = upper($9::text)
               OR ($10::text IS NOT NULL AND regexp_replace(coalesce(c.data->>'phone', ''), '\\D', '', 'g') LIKE '%' || $10))
        ORDER BY m.sent_at DESC, m.message_id LIMIT $11`,
      [
        f.labels?.length ? [...f.labels] : null, f.object ?? null, f.states?.length ? [...f.states] : null, f.channel ?? null, f.direction ?? null,
        f.label_source ?? null, f.since ?? null, like, q, digits, f.limit ?? 200,
      ],
    );
    return {
      rows: rows.map(({ customer_name, customer_country, customer_phone, total: _total, ...r }) => ({ ...toMessage(r), customer_name, customer_country, customer_phone })),
      total: rows[0]?.total ?? 0,
    };
  }

  /** Customer messages (direction in) not done, per label prefix, label and transfer kind; and those sent since `since`. */
  async openCounts(since: string): Promise<OpenCounts> {
    const totals = await this.db.query<{ todo: number; since: number }>(
      "SELECT count(*) FILTER (WHERE state <> 'done')::int AS todo, count(*) FILTER (WHERE sent_at >= $1)::int AS since FROM crm_messages WHERE direction = 'in'",
      [since],
    );
    const prefixes = await this.db.query<{ prefix: string; n: number }>(
      `SELECT split_part(e->>'label', '.', 1) AS prefix, count(DISTINCT m.message_id)::int AS n
         FROM crm_messages m CROSS JOIN LATERAL jsonb_array_elements(m.labels) e
        WHERE m.direction = 'in' AND m.state <> 'done' GROUP BY 1`,
    );
    const labels = await this.db.query<{ label: string; transfer: string | null; n: number }>(
      `SELECT e->>'label' AS label, e->>'transfer' AS transfer, count(DISTINCT m.message_id)::int AS n
         FROM crm_messages m CROSS JOIN LATERAL jsonb_array_elements(m.labels) e
        WHERE m.direction = 'in' AND m.state <> 'done' GROUP BY 1, 2`,
    );
    const out: OpenCounts = { todo: totals.rows[0]?.todo ?? 0, since: totals.rows[0]?.since ?? 0, prefixes: {}, labels: {}, transfer: {} };
    for (const r of prefixes.rows) out.prefixes[r.prefix] = r.n;
    for (const r of labels.rows) {
      out.labels[r.label] = (out.labels[r.label] ?? 0) + r.n;
      if (r.label === "fund.transfer" && r.transfer) out.transfer[r.transfer] = (out.transfer[r.transfer] ?? 0) + r.n;
    }
    return out;
  }

  /** Channels present in the log, for the filter. */
  async channels(): Promise<string[]> {
    const { rows } = await this.db.query<{ channel: string }>("SELECT DISTINCT channel FROM crm_messages ORDER BY channel");
    return rows.map((r) => r.channel);
  }

  /** Message counts of one customer by direction, and their customer messages not done. */
  async customerCounts(customerId: string): Promise<{ in: number; out: number; echo: number; todo: number; total: number }> {
    const { rows } = await this.db.query<{ in: number; out: number; echo: number; todo: number; total: number }>(
      `SELECT count(*) FILTER (WHERE direction = 'in')::int AS in, count(*) FILTER (WHERE direction = 'out')::int AS out,
              count(*) FILTER (WHERE direction = 'echo')::int AS echo, count(*) FILTER (WHERE direction = 'in' AND state <> 'done')::int AS todo,
              count(*)::int AS total
         FROM crm_messages WHERE customer_id = $1`,
      [customerId],
    );
    return rows[0]!;
  }

  /** The WhatsApp window row: newest live user message and the profile name it carried. */
  async waContact(customerId: string): Promise<{ last_inbound_at: string; profile_name: string | null } | null> {
    const { rows } = await this.db.query<{ last_inbound_at: Date | string; profile_name: string | null }>(
      "SELECT last_inbound_at, profile_name FROM crm_wa_contacts WHERE customer_id = $1",
      [customerId],
    );
    return rows[0] ? { last_inbound_at: iso(rows[0].last_inbound_at)!, profile_name: rows[0].profile_name } : null;
  }

  /** Move an outbound message's delivery state forward by rank (out-of-order callbacks are harmless); true when it changed. */
  async applyStatus(wamid: string, status: string, at: string, q: Queryable = this.db): Promise<boolean> {
    if (!(status in STATUS_RANK)) return false;
    const { rows } = await q.query<{ message_id: string }>(
      `UPDATE crm_messages SET status = $2, status_at = $3
        WHERE channel = 'whatsapp' AND external_id = $1 AND direction IN ('out', 'echo') AND ${RANK_SQL("$2")} > ${RANK_SQL("coalesce(status, '')")}
        RETURNING message_id`,
      [wamid, status, at],
    );
    return rows.length > 0;
  }

  /** Record a status callback once per (wamid, status); true when new. `data` holds codes and pricing, never a number. */
  async addStatusEvent(wamid: string, status: string, at: string, stale: boolean, data: Record<string, unknown>, q: Queryable = this.db): Promise<boolean> {
    const { rows } = await q.query<{ wamid: string }>(
      "INSERT INTO crm_wa_status_events (wamid, status, at, stale, data) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (wamid, status) DO NOTHING RETURNING wamid",
      [wamid, status, at, stale, json(data)],
    );
    return rows.length > 0;
  }

  // ------------------------------------------------------------------ inquiry drafts (debounce)

  /** Customers with draft messages on this channel (each worker flushes its own channel: messages/drafts.ts). */
  async draftCustomers(channel: string): Promise<string[]> {
    const { rows } = await this.db.query<{ customer_id: string }>(
      "SELECT DISTINCT customer_id FROM crm_messages WHERE draft AND customer_id IS NOT NULL AND channel = $1 ORDER BY customer_id",
      [channel],
    );
    return rows.map((r) => r.customer_id);
  }

  /** The customer's draft messages on this channel in order, locked for the caller's transaction. */
  async draftMessages(customerId: string, channel: string, q: Queryable): Promise<StoredMessage[]> {
    const { rows } = await q.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM crm_messages WHERE draft AND customer_id = $1 AND channel = $2 ORDER BY sent_at, message_id FOR UPDATE`,
      [customerId, channel],
    );
    return rows.map(toMessage);
  }

  async closeDraft(ids: readonly string[], inquiryId: string | null, q: Queryable): Promise<void> {
    if (ids.length) await q.query("UPDATE crm_messages SET draft = false, inquiry_id = coalesce($2, inquiry_id) WHERE message_id = ANY($1::text[])", [ids, inquiryId]);
  }

  // ------------------------------------------------------------------ window and consents

  /** last_inbound_at only moves forward. */
  async touchWindow(customerId: string, at: string, profileName: string | null, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_wa_contacts (customer_id, last_inbound_at, profile_name) VALUES ($1, $2, $3)
       ON CONFLICT (customer_id) DO UPDATE SET last_inbound_at = greatest(crm_wa_contacts.last_inbound_at, EXCLUDED.last_inbound_at),
         profile_name = coalesce(EXCLUDED.profile_name, crm_wa_contacts.profile_name)`,
      [customerId, at, profileName],
    );
  }

  async windowOf(customerId: string): Promise<string | null> {
    const { rows } = await this.db.query<{ at: Date | string }>("SELECT last_inbound_at AS at FROM crm_wa_contacts WHERE customer_id = $1", [customerId]);
    return rows[0] ? iso(rows[0].at) : null;
  }

  /** One row per (customer, channel, purpose, status, evidence): reprocessing the same message adds nothing. */
  async addConsent(c: ConsentRecord, q: Queryable = this.db): Promise<boolean> {
    const { rows } = await q.query<{ id: string }>(
      `INSERT INTO crm_consents (customer_id, channel, purpose, status, method, evidence, recorded_by, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (customer_id, channel, purpose, status, evidence) DO NOTHING RETURNING id::text AS id`,
      [c.customer_id, c.channel, c.purpose, c.status, c.method, c.evidence, c.recorded_by, c.at],
    );
    return rows.length > 0;
  }

  /** When the customer's newest "all" consent record on the channel is a withdrawal, its time; else null. */
  async revokedAllAt(customerId: string, channel: string, q: Queryable = this.db): Promise<string | null> {
    const { rows } = await q.query<{ status: string; at: Date | string }>(
      "SELECT status, at FROM crm_consents WHERE customer_id = $1 AND channel = $2 AND purpose = 'all' ORDER BY at DESC, id DESC LIMIT 1",
      [customerId, channel],
    );
    return rows[0]?.status === "revoked" ? iso(rows[0].at) : null;
  }

  /** Newest first. */
  async listConsents(customerId: string): Promise<ConsentRecord[]> {
    const { rows } = await this.db.query<Omit<ConsentRecord, "at"> & { at: Date | string }>(
      "SELECT customer_id, channel, purpose, status, method, evidence, recorded_by, at FROM crm_consents WHERE customer_id = $1 ORDER BY at DESC, id DESC",
      [customerId],
    );
    return rows.map((r) => ({ ...r, at: iso(r.at)! }));
  }

  // ------------------------------------------------------------------ address book (coexistence contacts)

  /**
   * A contact staff saved in the WhatsApp Business app, applied only when `at` (Meta's timestamp of the
   * change) is not older than the stored one, so deliveries out of order keep the newest state. Names are
   * trimmed, control characters blanked, cut to 200 characters; empty → null. True when applied.
   */
  async upsertAddressBookEntry(
    phoneDigits: string,
    names: { full_name?: string | null; first_name?: string | null },
    at: string,
    q: Queryable = this.db,
  ): Promise<boolean> {
    const { rows } = await q.query<{ phone_digits: string }>(
      `INSERT INTO crm_wa_address_book (phone_digits, full_name, first_name, synced_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (phone_digits) DO UPDATE SET full_name = EXCLUDED.full_name, first_name = EXCLUDED.first_name,
         synced_at = EXCLUDED.synced_at, updated_at = now()
         WHERE crm_wa_address_book.synced_at <= EXCLUDED.synced_at
       RETURNING phone_digits`,
      [phoneDigits, cleanAddressBookName(names.full_name), cleanAddressBookName(names.first_name), at],
    );
    return rows.length > 0;
  }

  /**
   * The contact was removed in the Business app (same ordering rule as the upsert). The names go at once;
   * the number stays as a nameless marker with the change time, so an older "add" delivered late cannot
   * bring the name back, until purgeAddressBookMarkers removes it. True when applied.
   */
  async removeAddressBookEntry(phoneDigits: string, at: string, q: Queryable = this.db): Promise<boolean> {
    return this.upsertAddressBookEntry(phoneDigits, {}, at, q);
  }

  /** The saved name for these digits: full name, else first name; null when none (or removed). */
  async addressBookName(phoneDigits: string, q: Queryable = this.db): Promise<string | null> {
    const { rows } = await q.query<{ name: string | null }>(
      "SELECT coalesce(full_name, first_name) AS name FROM crm_wa_address_book WHERE phone_digits = $1",
      [phoneDigits],
    );
    return rows[0]?.name ?? null;
  }

  /** Delete the nameless markers of removed contacts last changed more than `days` ago; returns the count. */
  async purgeAddressBookMarkers(days: number): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `WITH gone AS (DELETE FROM crm_wa_address_book WHERE full_name IS NULL AND first_name IS NULL AND updated_at < now() - make_interval(days => $1) RETURNING 1)
       SELECT count(*)::int AS n FROM gone`,
      [days],
    );
    return rows[0]?.n ?? 0;
  }

  // ------------------------------------------------------------------ labelled dataset and models

  /**
   * Customer messages with text that only a machine has labelled (rules, learned, single-message Claude): the
   * labelling export. Button replies and other unclassified types (label_source null) are left out.
   */
  async messagesToLabel(limit = 5000): Promise<StoredMessage[]> {
    const { rows } = await this.db.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM crm_messages
        WHERE direction = 'in' AND coalesce(text, '') <> '' AND label_source IN ('rules', 'learned', 'claude')
        ORDER BY sent_at, message_id LIMIT $1`,
      [limit],
    );
    return rows.map(toMessage);
  }

  /** Customer messages labelled by a Claude session or staff: the training set. */
  async labelledMessages(): Promise<StoredMessage[]> {
    const { rows } = await this.db.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM crm_messages
        WHERE direction = 'in' AND coalesce(text, '') <> '' AND label_source IN ('claude-session', 'manual') ORDER BY sent_at, message_id`,
    );
    return rows.map(toMessage);
  }

  /** Customer messages the classifier labelled (rules or learned): re-labelled when a new model is applied. */
  async machineLabelledMessages(): Promise<StoredMessage[]> {
    const { rows } = await this.db.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM crm_messages WHERE direction = 'in' AND label_source IN ('rules', 'learned') ORDER BY sent_at, message_id`,
    );
    return rows.map(toMessage);
  }

  async saveModel(model: LearnedModel, createdBy: string): Promise<number> {
    const { rows } = await this.db.query<{ version: string }>(
      "INSERT INTO crm_classifier_models (created_by, examples, customers, vocabulary, model) VALUES ($1, $2, $3, $4, $5) RETURNING version::text AS version",
      [createdBy.slice(0, 80), model.examples, model.customers, model.vocabulary, json(model)],
    );
    return Number(rows[0]!.version);
  }

  async latestModel(): Promise<{ version: number; model: unknown } | null> {
    const { rows } = await this.db.query<{ version: string; model: unknown }>("SELECT version::text AS version, model FROM crm_classifier_models ORDER BY version DESC LIMIT 1");
    return rows[0] ? { version: Number(rows[0].version), model: rows[0].model } : null;
  }
}
