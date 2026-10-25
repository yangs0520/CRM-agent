/**
 * Message stages in PostgreSQL (kit 0.12.6, migration 020_message_stages; messages/stages.ts): Claude's reading of each
 * conversation message (live or from a batch) and staff's correction, kept side by side - the correction is the label,
 * Claude's reading the other half of the training data. The effective stage of a message is the correction when there
 * is one, else Claude's. No message text is stored here.
 */
import { customerAliases } from "../messages/aliases.js";
import { BATCH_ID_RE, NO_STAGE, STAGE_CONTEXT, STAGE_CONTEXT_DAYS, STAGE_MAX, type StageInput, type StageLine, type StageReading } from "../messages/stages.js";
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
}

export interface StageStats {
  /** Messages with a reading (Claude's or staff's), by effective stage ("0" = none). */
  by_stage: Record<string, number>;
  claude: number;
  manual: number;
  /** Staff corrections that differ from Claude's reading. */
  corrected: number;
  /** Messages read today (KST) by Claude, live and from batches. */
  today: number;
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

  /** Messages for a backfill batch, oldest first: as pendingLive but any age since `since`, failed ones included. */
  async backfillCandidates(since: string, limit: number, q: Queryable = this.db): Promise<string[]> {
    const { rows } = await q.query<{ message_id: string }>(
      `SELECT m.message_id FROM crm_messages m LEFT JOIN crm_message_stages s ON s.message_id = m.message_id
        WHERE m.customer_id IS NOT NULL AND m.direction IN ${MESSAGE_KINDS} AND m.sent_at >= $1 AND ${NOT_DELETED}
          AND (s.message_id IS NULL OR (s.claude_stage IS NULL AND s.manual_stage IS NULL AND s.batch_id IS NULL))
        ORDER BY m.sent_at, m.message_id LIMIT $2`,
      [since, limit],
    );
    return rows.map((r) => r.message_id).filter((id) => BATCH_ID_RE.test(id));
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

  /** Claude's reading (live or from a batch): replaces an earlier one, keeps staff's correction, clears the error and the batch. */
  async saveReading(messageId: string, r: StageReading, meta: { model: string; via: "live" | "batch"; at: string }, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_message_stages (message_id, claude_stage, claude_confidence, claude_evidence, claude_model, claude_via, claude_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (message_id) DO UPDATE SET claude_stage = EXCLUDED.claude_stage, claude_confidence = EXCLUDED.claude_confidence,
         claude_evidence = EXCLUDED.claude_evidence, claude_model = EXCLUDED.claude_model, claude_via = EXCLUDED.claude_via,
         claude_at = EXCLUDED.claude_at, error = NULL, next_at = NULL, batch_id = NULL`,
      [messageId, Math.min(STAGE_MAX, Math.max(NO_STAGE, r.stage)), r.confidence, JSON.stringify(r.evidence), meta.model.slice(0, 80), meta.via, meta.at],
    );
  }

  /** A reading that failed: counted, tried again after STAGE_RETRY_MS (the error class or token only - never a text). */
  async saveFailure(messageId: string, error: string, at: string, q: Queryable = this.db): Promise<void> {
    const next = new Date(Date.parse(at) + STAGE_RETRY_MS).toISOString();
    await q.query(
      `INSERT INTO crm_message_stages (message_id, attempts, next_at, error) VALUES ($1, 1, $2, $3)
       ON CONFLICT (message_id) DO UPDATE SET attempts = crm_message_stages.attempts + 1, next_at = $2, error = $3, batch_id = NULL`,
      [messageId, next, error.slice(0, 200)],
    );
  }

  /**
   * Staff's stage of a message (MESSAGE_STAGE): 0-13. A retried screen request finds its row and changes nothing.
   * Returns false when the message does not exist.
   */
  async setManual(messageId: string, stage: number, by: string, at: string, requestId: string | null, q: Queryable = this.db): Promise<boolean> {
    if (requestId) {
      const { rows } = await q.query("SELECT 1 FROM crm_message_stages WHERE manual_request = $1", [requestId]);
      if (rows.length) return true;
    }
    const { rows } = await q.query("SELECT 1 FROM crm_messages WHERE message_id = $1", [messageId]);
    if (!rows.length) return false;
    await q.query(
      `INSERT INTO crm_message_stages (message_id, manual_stage, manual_by, manual_at, manual_request) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (message_id) DO UPDATE SET manual_stage = $2, manual_by = $3, manual_at = $4, manual_request = $5`,
      [messageId, stage, by.slice(0, 80), at, requestId],
    );
    return true;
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

  /** Put these messages into a submitted batch (the live reader leaves them alone until the batch is imported). */
  async addBatch(b: { batch_id: string; created_at: string; created_by: string; model: string; ids: readonly string[] }, q: Queryable = this.db): Promise<void> {
    await q.query(
      "INSERT INTO crm_stage_batches (batch_id, created_at, created_by, requests, model, state) VALUES ($1, $2, $3, $4, $5, 'submitted')",
      [b.batch_id, b.created_at, b.created_by.slice(0, 80), b.ids.length, b.model],
    );
    await q.query(
      `INSERT INTO crm_message_stages (message_id, batch_id) SELECT unnest($1::text[]), $2
       ON CONFLICT (message_id) DO UPDATE SET batch_id = $2`,
      [b.ids, b.batch_id],
    );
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

  async updateBatch(id: string, set: Partial<Pick<StageBatchRow, "state" | "checked_at" | "ended_at" | "imported_at" | "succeeded" | "errored" | "error">>, q: Queryable = this.db): Promise<void> {
    const keys = Object.keys(set) as Array<keyof typeof set>;
    if (!keys.length) return;
    await q.query(`UPDATE crm_stage_batches SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE batch_id = $1`, [id, ...keys.map((k) => set[k] ?? null)]);
  }

  /** Release the messages a failed or canceled batch still holds (the live reader or the next backfill takes them). */
  async releaseBatch(batchId: string, q: Queryable = this.db): Promise<void> {
    await q.query("UPDATE crm_message_stages SET batch_id = NULL WHERE batch_id = $1", [batchId]);
  }

  /** Counts for the status line and summary.json; `today` from midnight KST, `liveSince` the live window. */
  async stats(dayStart: string, liveSince: string, now: string, q: Queryable = this.db): Promise<StageStats> {
    const { rows: by } = await q.query<{ stage: number; n: number }>(
      `SELECT coalesce(manual_stage, claude_stage)::int AS stage, count(*)::int AS n FROM crm_message_stages
        WHERE coalesce(manual_stage, claude_stage) IS NOT NULL GROUP BY 1`,
    );
    const { rows: c } = await q.query<{ claude: number; manual: number; corrected: number; today: number; failed: number }>(
      `SELECT count(*) FILTER (WHERE claude_stage IS NOT NULL)::int AS claude, count(*) FILTER (WHERE manual_stage IS NOT NULL)::int AS manual,
              count(*) FILTER (WHERE manual_stage IS NOT NULL AND claude_stage IS NOT NULL AND manual_stage <> claude_stage)::int AS corrected,
              count(*) FILTER (WHERE claude_at >= $1)::int AS today,
              count(*) FILTER (WHERE claude_stage IS NULL AND manual_stage IS NULL AND error IS NOT NULL)::int AS failed
         FROM crm_message_stages`,
      [dayStart],
    );
    const pending = (await this.pendingLive(liveSince, now, 10_000, q)).length;
    const { rows: b } = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_stage_batches WHERE state IN ('submitted', 'ended')");
    return {
      by_stage: Object.fromEntries(by.map((r) => [String(r.stage), r.n])),
      claude: c[0]?.claude ?? 0,
      manual: c[0]?.manual ?? 0,
      corrected: c[0]?.corrected ?? 0,
      today: c[0]?.today ?? 0,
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
  requests: Number(r.requests),
  succeeded: Number(r.succeeded),
  errored: Number(r.errored),
});

/** The effective stage of a message: staff's correction, else Claude's reading (null: none yet). */
export const effectiveStage = (r: Pick<MessageStageRow, "manual_stage" | "claude_stage"> | undefined): number | null => (r ? (r.manual_stage ?? r.claude_stage ?? null) : null);
