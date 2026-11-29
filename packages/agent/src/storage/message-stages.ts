/**
 * Message stages in PostgreSQL (kit 0.12.6, migration 020_message_stages; messages/stages.ts): Claude's reading of each
 * conversation message (live or from a batch) and staff's correction, kept side by side - the correction is the label,
 * Claude's reading the other half of the training data. The effective stage of a message is the correction when there
 * is one, else Claude's. No message text is stored here.
 */
import { customerAliases } from "../messages/aliases.js";
import { NO_STAGE, STAGE_CONTEXT, STAGE_CONTEXT_DAYS, STAGE_MAX, type StageInput, type StageLine, type StageReading } from "../messages/stages.js";
import type { Db, Queryable } from "./db.js";

/** A reading that failed is tried again after this long, at most STAGE_MAX_ATTEMPTS times. */
export const STAGE_RETRY_MS = 10 * 60_000;
export const STAGE_MAX_ATTEMPTS = 5;

export interface MessageStageRow {
  message_id: string;
  claude_stage: number | null;
  claude_confidence: number | null;
  claude_evidence: string[];
  claude_via: "live" | "batch" | null;
  claude_at: string | null;
  manual_stage: number | null;
  manual_by: string | null;
  manual_at: string | null;
  error: string | null;
}

export interface StageBatchRow {
  batch_id: string;
  created_at: string;
  created_by: string;
  requests: number;
  model: string;
  state: "submitted" | "ended" | "imported" | "failed" | "canceled";
  checked_at: string | null;
  ended_at: string | null;
  imported_at: string | null;
  succeeded: number;
  errored: number;
  error: string | null;
  /** The first of a run of 404s from Anthropic (it does not know the batch): given up once they last 24 h. */
  not_found_since: string | null;
}

export interface StageStats {
  /** Messages with a reading (Claude's or staff's), by effective stage ("0" = none). */
  by_stage: Record<string, number>;
  claude: number;
  manual: number;
  /** Staff corrections that differ from Claude's reading. */
  corrected: number;
  /** Claude's live readings today (KST) - batch imports apart (today_batch). */
  today: number;
  /** Live calls billed today (KST) - the readings and the answers without one: what the daily cap counts. */
  calls_today: number;
  /** Readings imported from backfill batches today (KST) - not under the cap. */
  today_batch: number;
  /** Messages waiting for a live reading (the live window) and failed ones still to retry. */
  pending: number;
  failed: number;
  batches_open: number;
}

const iso = (v: Date | string | null | undefined): string | null => (v === null || v === undefined ? null : new Date(v).toISOString());
const MESSAGE_KINDS = "('in', 'out', 'echo')";
/** A message the customer deleted in the chat keeps its record, marked (data.deleted_at) - it is not read. */
const NOT_DELETED = "NOT (coalesce(m.data, '{}'::jsonb) ? 'deleted_at')";

export class MessageStageRepository {
  constructor(readonly db: Db) {}

  /**
   * Messages for the live reader, oldest first: of a customer, sent since `since`, not deleted, without a reading, not
   * waiting in a batch, not given up (attempts), due (next_at). A message staff already set is skipped too.
   */
  async pendingLive(since: string, now: string, limit: number, q: Queryable = this.db): Promise<string[]> {
    const { rows } = await q.query<{ message_id: string }>(
      `SELECT m.message_id FROM crm_messages m LEFT JOIN crm_message_stages s ON s.message_id = m.message_id
        WHERE m.customer_id IS NOT NULL AND m.direction IN ${MESSAGE_KINDS} AND m.sent_at >= $1 AND ${NOT_DELETED}
          AND (s.message_id IS NULL OR (s.claude_stage IS NULL AND s.manual_stage IS NULL AND s.batch_id IS NULL
                                        AND s.attempts < $3 AND (s.next_at IS NULL OR s.next_at <= $2)))
        ORDER BY m.sent_at, m.message_id LIMIT $4`,
      [since, now, STAGE_MAX_ATTEMPTS, limit],
    );
    return rows.map((r) => r.message_id);
  }

  /**
   * Messages for a backfill batch, oldest first: as pendingLive but sent from `since` to before `before` (the start of
   * the live window - the live reader's), failed ones included unless final (a billed answer without a reading - a
   * refusal, no or broken output: asking again pays again for the same answer).
   */
  async backfillCandidates(since: string, before: string, limit: number, q: Queryable = this.db): Promise<string[]> {
    const { rows } = await q.query<{ message_id: string }>(
      `SELECT m.message_id FROM crm_messages m LEFT JOIN crm_message_stages s ON s.message_id = m.message_id
        WHERE m.customer_id IS NOT NULL AND m.direction IN ${MESSAGE_KINDS} AND m.sent_at >= $1 AND m.sent_at < $2 AND ${NOT_DELETED}
          AND (s.message_id IS NULL OR (s.claude_stage IS NULL AND s.manual_stage IS NULL AND s.batch_id IS NULL AND NOT s.final))
        ORDER BY m.sent_at, m.message_id LIMIT $3`,
      [since, before, limit],
    );
    return rows.map((r) => r.message_id);
  }

  /** The target message, up to STAGE_CONTEXT earlier messages of its customer (14 days, oldest first) and the names to mask. */
  async input(messageId: string, q: Queryable = this.db): Promise<StageInput | null> {
    const { rows: t } = await q.query<{ customer_id: string | null; direction: string; sent_at: Date | string; text: string | null; type: string }>(
      "SELECT customer_id, direction, sent_at, text, type FROM crm_messages WHERE message_id = $1",
      [messageId],
    );
    const m = t[0];
    if (!m || !m.customer_id) return null;
    const at = iso(m.sent_at)!;
    const from = new Date(Date.parse(at) - STAGE_CONTEXT_DAYS * 86_400_000).toISOString();
    const { rows: before } = await q.query<{ direction: string; sent_at: Date | string; text: string | null; type: string }>(
      `SELECT direction, sent_at, text, type FROM crm_messages
        WHERE customer_id = $1 AND direction IN ${MESSAGE_KINDS} AND message_id <> $2 AND NOT (coalesce(data, '{}'::jsonb) ? 'deleted_at')
          AND (sent_at < $3 OR (sent_at = $3 AND message_id < $2)) AND sent_at >= $4
        ORDER BY sent_at DESC, message_id DESC LIMIT $5`,
      [m.customer_id, messageId, at, from, STAGE_CONTEXT],
    );
    const line = (r: { direction: string; sent_at: Date | string; text: string | null; type: string }): StageLine => ({ direction: r.direction, sent_at: iso(r.sent_at)!, text: r.text, type: r.type });
    const names = (await customerAliases(q, [m.customer_id])).get(m.customer_id) ?? [];
    return { target: line(m), before: before.reverse().map(line), names };
  }

  /**
   * Claude's reading (live or from a batch): replaces an earlier one, keeps staff's correction, clears the error and the
   * batch. `batchId` (a batch import): saved only while the message is still held by that batch - one released meanwhile
   * (the batch closed by crm stages cancel, the message perhaps in a newer batch) keeps what it has. False: not saved.
   */
  async saveReading(messageId: string, r: StageReading, meta: { model: string; via: "live" | "batch"; at: string; batchId?: string }, q: Queryable = this.db): Promise<boolean> {
    const values = [messageId, Math.min(STAGE_MAX, Math.max(NO_STAGE, r.stage)), r.confidence, JSON.stringify(r.evidence), meta.model.slice(0, 80), meta.via, meta.at];
    if (meta.batchId !== undefined) {
      const { rows } = await q.query(
        `UPDATE crm_message_stages SET claude_stage = $2, claude_confidence = $3, claude_evidence = $4, claude_model = $5, claude_via = $6,
           claude_at = $7, error = NULL, next_at = NULL, batch_id = NULL
          WHERE message_id = $1 AND batch_id = $8 RETURNING 1`,
        [...values, meta.batchId],
      );
      return rows.length > 0;
    }
    await q.query(
      `INSERT INTO crm_message_stages (message_id, claude_stage, claude_confidence, claude_evidence, claude_model, claude_via, claude_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (message_id) DO UPDATE SET claude_stage = EXCLUDED.claude_stage, claude_confidence = EXCLUDED.claude_confidence,
         claude_evidence = EXCLUDED.claude_evidence, claude_model = EXCLUDED.claude_model, claude_via = EXCLUDED.claude_via,
         claude_at = EXCLUDED.claude_at, error = NULL, next_at = NULL, batch_id = NULL`,
      values,
    );
    return true;
  }

  /**
   * A reading that failed: counted, tried again after STAGE_RETRY_MS (the error class or token only - never a text).
   * `final`: not tried again, live or by a backfill (an answer that gave no reading - asking again pays again for the
   * same answer).
   * `batchId`: as saveReading's. False: not saved.
   */
  async saveFailure(messageId: string, error: string, at: string, opts: { final?: boolean; batchId?: string } = {}, q: Queryable = this.db): Promise<boolean> {
    const next = new Date(Date.parse(at) + STAGE_RETRY_MS).toISOString();
    const values = [messageId, next, error.slice(0, 200), opts.final === true, STAGE_MAX_ATTEMPTS];
    if (opts.batchId !== undefined) {
      const { rows } = await q.query(
        `UPDATE crm_message_stages SET attempts = CASE WHEN $4 THEN greatest(attempts + 1, $5::smallint) ELSE attempts + 1 END,
           next_at = $2, error = $3, final = final OR $4, batch_id = NULL
          WHERE message_id = $1 AND batch_id = $6 RETURNING 1`,
        [...values, opts.batchId],
      );
      return rows.length > 0;
    }
    await q.query(
      `INSERT INTO crm_message_stages (message_id, attempts, next_at, error, final) VALUES ($1, CASE WHEN $4 THEN $5::smallint ELSE 1 END, $2, $3, $4)
       ON CONFLICT (message_id) DO UPDATE SET attempts = CASE WHEN $4 THEN greatest(crm_message_stages.attempts + 1, $5::smallint) ELSE crm_message_stages.attempts + 1 END,
         next_at = $2, error = $3, final = crm_message_stages.final OR $4, batch_id = NULL`,
      values,
    );
    return true;
  }

  /** One live call Anthropic billed (`ok`: it gave a reading) - the daily cap counts these. */
  async recordCall(at: string, ok: boolean, q: Queryable = this.db): Promise<void> {
    await q.query("INSERT INTO crm_stage_calls (at, ok) VALUES ($1, $2)", [at, ok]);
  }

  /** Billed live calls since `since` (midnight KST for the day's cap). */
  async callsSince(since: string, q: Queryable = this.db): Promise<number> {
    const { rows } = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_stage_calls WHERE at >= $1", [since]);
    return rows[0]?.n ?? 0;
  }

  /** Forget the calls before `before` (the cap needs today's only; kept 2 days). */
  async pruneCalls(before: string, q: Queryable = this.db): Promise<void> {
    await q.query("DELETE FROM crm_stage_calls WHERE at < $1", [before]);
  }

  /**
   * Staff's stage of a message (MESSAGE_STAGE): 0-13. Every applied request id is kept (crm_message_stage_requests, in
   * the same transaction as the stage): a request handled again changes nothing - even after a newer correction.
   * Returns false when the message does not exist. Runs in its own transaction unless given one.
   */
  async setManual(messageId: string, stage: number, by: string, at: string, requestId: string | null, q?: Queryable): Promise<boolean> {
    const apply = async (tx: Queryable): Promise<boolean> => {
      const { rows } = await tx.query("SELECT 1 FROM crm_messages WHERE message_id = $1", [messageId]);
      if (!rows.length) return false;
      if (requestId) {
        const { rows: fresh } = await tx.query(
          "INSERT INTO crm_message_stage_requests (request_id, message_id, stage, at) VALUES ($1, $2, $3, $4) ON CONFLICT (request_id) DO NOTHING RETURNING request_id",
          [requestId, messageId, stage, at],
        );
        if (!fresh.length) return true; // applied before
      }
      await tx.query(
        `INSERT INTO crm_message_stages (message_id, manual_stage, manual_by, manual_at, manual_request) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (message_id) DO UPDATE SET manual_stage = $2, manual_by = $3, manual_at = $4, manual_request = $5`,
        [messageId, stage, by.slice(0, 80), at, requestId],
      );
      return true;
    };
    return q ? apply(q) : this.db.transaction(apply);
  }

  /** The rows of these messages (for messages.json). */
  async rows(ids: readonly string[], q: Queryable = this.db): Promise<Map<string, MessageStageRow>> {
    if (!ids.length) return new Map();
    const { rows } = await q.query<Omit<MessageStageRow, "claude_at" | "manual_at"> & { claude_at: Date | string | null; manual_at: Date | string | null; claude_confidence: number | string | null }>(
      `SELECT message_id, claude_stage, claude_confidence, claude_evidence, claude_via, claude_at, manual_stage, manual_by, manual_at, error
         FROM crm_message_stages WHERE message_id = ANY($1::text[])`,
      [ids],
    );
    return new Map(rows.map((r) => [r.message_id, {
      ...r,
      claude_stage: r.claude_stage === null ? null : Number(r.claude_stage),
      claude_confidence: r.claude_confidence === null ? null : Number(r.claude_confidence),
      claude_evidence: Array.isArray(r.claude_evidence) ? r.claude_evidence.filter((x): x is string => typeof x === "string") : [],
      manual_stage: r.manual_stage === null ? null : Number(r.manual_stage),
      claude_at: iso(r.claude_at),
      manual_at: iso(r.manual_at),
    }]));
  }

  /**
   * Put these messages into a submitted batch (the live reader leaves them alone until the batch is imported) - only
   * those still without a reading, a staff stage or another batch: one read or set while the batch was prepared keeps
   * its value, and its line of the batch is dropped at import. Returns how many the batch holds.
   */
  async addBatch(b: { batch_id: string; created_at: string; created_by: string; model: string; ids: readonly string[] }, q: Queryable = this.db): Promise<number> {
    await q.query(
      "INSERT INTO crm_stage_batches (batch_id, created_at, created_by, requests, model, state) VALUES ($1, $2, $3, $4, $5, 'submitted')",
      [b.batch_id, b.created_at, b.created_by.slice(0, 80), b.ids.length, b.model],
    );
    const { rows } = await q.query<{ n: number }>(
      `WITH held AS (
         INSERT INTO crm_message_stages (message_id, batch_id) SELECT unnest($1::text[]), $2
         ON CONFLICT (message_id) DO UPDATE SET batch_id = $2
          WHERE crm_message_stages.claude_stage IS NULL AND crm_message_stages.manual_stage IS NULL AND crm_message_stages.batch_id IS NULL
            AND NOT crm_message_stages.final
         RETURNING 1)
       SELECT count(*)::int AS n FROM held`,
      [b.ids, b.batch_id],
    );
    return rows[0]?.n ?? 0;
  }

  async batch(batchId: string, q: Queryable = this.db): Promise<StageBatchRow | null> {
    const { rows } = await q.query<StageBatchRow>("SELECT * FROM crm_stage_batches WHERE batch_id = $1", [batchId]);
    return rows[0] ? batchRow(rows[0]) : null;
  }

  async openBatches(q: Queryable = this.db): Promise<StageBatchRow[]> {
    const { rows } = await q.query<StageBatchRow>("SELECT * FROM crm_stage_batches WHERE state IN ('submitted', 'ended') ORDER BY created_at");
    return rows.map(batchRow);
  }

  async batches(limit = 10, q: Queryable = this.db): Promise<StageBatchRow[]> {
    const { rows } = await q.query<StageBatchRow>("SELECT * FROM crm_stage_batches ORDER BY created_at DESC LIMIT $1", [limit]);
    return rows.map(batchRow);
  }

  /** The ids a batch was submitted with (still waiting in it). */
  async batchMessages(batchId: string, q: Queryable = this.db): Promise<string[]> {
    const { rows } = await q.query<{ message_id: string }>("SELECT message_id FROM crm_message_stages WHERE batch_id = $1 ORDER BY message_id", [batchId]);
    return rows.map((r) => r.message_id);
  }

  /**
   * Update a batch still open (submitted · ended): one closed meanwhile - crm stages cancel while its results were being
   * imported - keeps its state. False: not open (nothing changed).
   */
  async updateBatch(id: string, set: Partial<Pick<StageBatchRow, "state" | "checked_at" | "ended_at" | "imported_at" | "succeeded" | "errored" | "error" | "not_found_since">>, q: Queryable = this.db): Promise<boolean> {
    const keys = Object.keys(set) as Array<keyof typeof set>;
    if (!keys.length) return false;
    const { rows } = await q.query(
      `UPDATE crm_stage_batches SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE batch_id = $1 AND state IN ('submitted', 'ended') RETURNING 1`,
      [id, ...keys.map((k) => set[k] ?? null)],
    );
    return rows.length > 0;
  }

  /** Release the messages a batch still holds (the live reader or the next backfill takes them); returns how many. */
  async releaseBatch(batchId: string, q: Queryable = this.db): Promise<number> {
    const { rows } = await q.query<{ n: number }>(
      "WITH r AS (UPDATE crm_message_stages SET batch_id = NULL WHERE batch_id = $1 RETURNING 1) SELECT count(*)::int AS n FROM r",
      [batchId],
    );
    return rows[0]?.n ?? 0;
  }

  /**
   * Close a batch still open (submitted · ended) as failed or canceled and release its messages, in one transaction.
   * False when it was closed already (imported meanwhile, or a cancel run again) - nothing changes then.
   */
  async closeBatch(batchId: string, state: "failed" | "canceled", at: string, error: string | null): Promise<{ closed: boolean; released: number }> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query(
        "UPDATE crm_stage_batches SET state = $2, checked_at = $3, error = $4 WHERE batch_id = $1 AND state IN ('submitted', 'ended') RETURNING 1",
        [batchId, state, at, error === null ? null : error.slice(0, 300)],
      );
      if (!rows.length) return { closed: false, released: 0 };
      return { closed: true, released: await this.releaseBatch(batchId, tx) };
    });
  }

  /** Counts for the status line and summary.json; `today` · `calls_today` · `today_batch` from midnight KST, `liveSince` the live window. */
  async stats(dayStart: string, liveSince: string, now: string, q: Queryable = this.db): Promise<StageStats> {
    const { rows: by } = await q.query<{ stage: number; n: number }>(
      `SELECT coalesce(manual_stage, claude_stage)::int AS stage, count(*)::int AS n FROM crm_message_stages
        WHERE coalesce(manual_stage, claude_stage) IS NOT NULL GROUP BY 1`,
    );
    const { rows: c } = await q.query<{ claude: number; manual: number; corrected: number; today: number; today_batch: number; failed: number }>(
      `SELECT count(*) FILTER (WHERE claude_stage IS NOT NULL)::int AS claude, count(*) FILTER (WHERE manual_stage IS NOT NULL)::int AS manual,
              count(*) FILTER (WHERE manual_stage IS NOT NULL AND claude_stage IS NOT NULL AND manual_stage <> claude_stage)::int AS corrected,
              count(*) FILTER (WHERE claude_via = 'live' AND claude_at >= $1)::int AS today,
              count(*) FILTER (WHERE claude_via = 'batch' AND claude_at >= $1)::int AS today_batch,
              count(*) FILTER (WHERE claude_stage IS NULL AND manual_stage IS NULL AND error IS NOT NULL)::int AS failed
         FROM crm_message_stages`,
      [dayStart],
    );
    const calls_today = await this.callsSince(dayStart, q);
    const pending = (await this.pendingLive(liveSince, now, 10_000, q)).length;
    const { rows: b } = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_stage_batches WHERE state IN ('submitted', 'ended')");
    return {
      by_stage: Object.fromEntries(by.map((r) => [String(r.stage), r.n])),
      claude: c[0]?.claude ?? 0,
      manual: c[0]?.manual ?? 0,
      corrected: c[0]?.corrected ?? 0,
      today: c[0]?.today ?? 0,
      calls_today,
      today_batch: c[0]?.today_batch ?? 0,
      pending,
      failed: c[0]?.failed ?? 0,
      batches_open: b[0]?.n ?? 0,
    };
  }

  /**
   * The training rows (crm stages export), oldest first: every message with a reading or a correction since `since` -
   * its stage (the correction, else Claude's), both readings, and the input as Claude saw it (redacted). `manualOnly`:
   * corrected messages only.
   */
  async training(since: string, manualOnly: boolean, q: Queryable = this.db): Promise<Array<{ message_id: string; customer_id: string; direction: string; sent_at: string; row: MessageStageRow }>> {
    const { rows } = await q.query<{ message_id: string; customer_id: string; direction: string; sent_at: Date | string }>(
      `SELECT m.message_id, m.customer_id, m.direction, m.sent_at FROM crm_message_stages s JOIN crm_messages m ON m.message_id = s.message_id
        WHERE m.customer_id IS NOT NULL AND m.sent_at >= $1 AND ${manualOnly ? "s.manual_stage IS NOT NULL" : "coalesce(s.manual_stage, s.claude_stage) IS NOT NULL"}
        ORDER BY m.sent_at, m.message_id`,
      [since],
    );
    const stages = await this.rows(rows.map((r) => r.message_id), q);
    return rows.flatMap((r) => {
      const row = stages.get(r.message_id);
      return row ? [{ message_id: r.message_id, customer_id: r.customer_id, direction: r.direction, sent_at: iso(r.sent_at)!, row }] : [];
    });
  }
}

const batchRow = (r: StageBatchRow): StageBatchRow => ({
  ...r,
  created_at: iso(r.created_at)!,
  checked_at: iso(r.checked_at),
  ended_at: iso(r.ended_at),
  imported_at: iso(r.imported_at),
  not_found_since: iso(r.not_found_since),
  requests: Number(r.requests),
  succeeded: Number(r.succeeded),
  errored: Number(r.errored),
});

/** The effective stage of a message: staff's correction, else Claude's reading (null: none yet). */
export const effectiveStage = (r: Pick<MessageStageRow, "manual_stage" | "claude_stage"> | undefined): number | null => (r ? (r.manual_stage ?? r.claude_stage ?? null) : null);
