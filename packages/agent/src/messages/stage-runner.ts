/**
 * The message stage service (kit 0.12.6, unit g9-crm-stage - `crm stages run`): reads the stage of each new conversation
 * message with Claude (messages/stages.ts) as it comes, and imports the backfill batches of past messages once Anthropic
 * has run them (`crm stages backfill`). Suggestions only: nothing here moves a deal.
 *
 * Live: messages of the last LIVE_HOURS (48 h), oldest first, PER_TICK a pass, two at a time, at most `dailyMax` billed
 * calls a day (KST, counted in crm_stage_calls - a reading, or an answer that gave none) - an older message waits for a
 * backfill, which takes only messages older than the live window. A call that failed without an answer (429, 5xx, the
 * network) is tried again after 10 minutes, at most 5 times; an answer without a reading (a refusal, no or malformed
 * structured output) is not asked again. The log carries counts and error classes only - never a text, a name, a
 * customer or message id.
 *
 * Batches: one Anthropic has not known for NOT_FOUND_GRACE_MS (404 for 24 h - another workspace's key, deleted; a key
 * put right sooner finds it again) or older than its results window (29 days) is closed as failed and its messages
 * released for the next backfill; `crm stages cancel` closes one by hand. A batch closed while its results are imported
 * keeps its state, and the import saves nothing on a message it no longer holds.
 */
import { createHash } from "node:crypto";
import { kstDayStart } from "../admin/messages.js";
import type { Db } from "../storage/db.js";
import { DEAL_STAGES } from "../storage/deals.js";
import { MessageStageRepository, type StageBatchRow, type StageStats } from "../storage/message-stages.js";
import { billedBatchError, ClaudeStageClassifier, stageText, type StageInput } from "./stages.js";

export const LIVE_HOURS = 48;
export const PER_TICK = 10;
export const CONCURRENCY = 2;
/** Billed live calls a day (KST) - about US$14 a day at the owner's model (estimate, US$9 per 1,000). 0 = no cap. */
export const DAILY_MAX = 1500;
/** Billed calls are kept this long (the cap needs today's). */
export const CALLS_KEEP_MS = 2 * 86_400_000;
/** Anthropic keeps a batch's results 29 days from its creation: an open batch older than this is given up. */
export const BATCH_RESULTS_MS = 29 * 86_400_000;
/** A batch Anthropic does not know (404) is given up once that lasts this long - a key put right sooner finds it again. */
export const NOT_FOUND_GRACE_MS = 24 * 3_600_000;
/**
 * The answers to a cancel that say the batch is done at Anthropic (ended already): closed here all the same. A 404 is
 * taken as gone only once batchTick's NOT_FOUND_GRACE_MS has run out (another workspace's key answers 404 for a batch
 * still running there). Any other (401 · 403 the key, 429, 5xx, the network) means Anthropic was not asked.
 */
const CANCEL_GONE = new Set([400, 409]);
/** The largest backfill batch (the API takes 100,000; one this size runs within the day). */
export const BACKFILL_MAX = 10_000;
/** Rough cost of one reading through a batch (half price) - for the backfill's dry run only. */
export const BATCH_USD_PER_MESSAGE = 0.0045;

export interface StageRunnerOptions {
  classifier: ClaudeStageClassifier;
  now?: () => Date;
  log?: (line: string) => void;
  dailyMax?: number;
  liveHours?: number;
  perTick?: number;
  concurrency?: number;
}

export interface StageTickReport {
  read: number;
  failed: number;
  /** The day's cap is reached: nothing was read. */
  capped: boolean;
  errors: Record<string, number>;
}

/** An error as the log and the row keep it: its class, or the API status (never its message - it could quote a text). */
export function errorClass(err: unknown): string {
  const e = err as { name?: string; status?: number; constructor?: { name?: string } };
  const name = e?.name || e?.constructor?.name || "Error";
  return typeof e?.status === "number" ? `${name}:${e.status}` : name;
}

/** The HTTP status of an API error (null: none - the network, or not from the API). */
export const httpStatus = (err: unknown): number | null => {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : null;
};

/** The API answered and billed the call, but gave no reading (messages/stages.ts MessageStageError `billed`). */
const billedFailure = (err: unknown): boolean => (err as { billed?: unknown } | null)?.billed === true;

export class StageRunner {
  readonly repo: MessageStageRepository;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  lastError: string | null = null;
  lastTickAt: string | null = null;

  constructor(
    readonly db: Db,
    private readonly opts: StageRunnerOptions,
  ) {
    this.repo = new MessageStageRepository(db);
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
  }

  get dailyMax(): number {
    return this.opts.dailyMax ?? DAILY_MAX;
  }

  /** Billed live calls since midnight KST (kept in the database - a restart does not reset the day). */
  async callsToday(): Promise<number> {
    return this.repo.callsSince(kstDayStart(this.now()));
  }

  /** One live pass: up to PER_TICK waiting messages (fewer when the day's cap is near). */
  async tick(): Promise<StageTickReport> {
    const now = this.now();
    this.lastTickAt = now.toISOString();
    const report: StageTickReport = { read: 0, failed: 0, capped: false, errors: {} };
    await this.repo.pruneCalls(new Date(now.getTime() - CALLS_KEEP_MS).toISOString());
    let room = this.opts.perTick ?? PER_TICK;
    if (this.dailyMax > 0) {
      room = Math.min(room, this.dailyMax - (await this.callsToday()));
      if (room <= 0) return { ...report, capped: true };
    }
    const since = new Date(now.getTime() - (this.opts.liveHours ?? LIVE_HOURS) * 3_600_000).toISOString();
    const ids = await this.repo.pendingLive(since, now.toISOString(), room);
    const queue = [...ids];
    const worker = async (): Promise<void> => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const input = await this.repo.input(id);
        if (!input) continue;
        try {
          const r = await this.opts.classifier.classify(input);
          const at = this.now().toISOString();
          await this.db.transaction(async (tx) => {
            await this.repo.recordCall(at, true, tx);
            await this.repo.saveReading(id, r, { model: this.opts.classifier.model, via: "live", at }, tx);
          });
          report.read += 1;
        } catch (err) {
          const cls = errorClass(err);
          const billed = billedFailure(err);
          const at = this.now().toISOString();
          await this.db.transaction(async (tx) => {
            // an answer without a reading: billed (the cap counts it) and not asked again - 429 · 5xx · the network are neither
            if (billed) await this.repo.recordCall(at, false, tx);
            await this.repo.saveFailure(id, cls, at, { final: billed }, tx);
          });
          report.failed += 1;
          report.errors[cls] = (report.errors[cls] ?? 0) + 1;
          this.lastError = cls;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(this.opts.concurrency ?? CONCURRENCY, ids.length || 1)) }, worker));
    if (report.read || report.failed) {
      this.log(`stages live read=${report.read} failed=${report.failed}${Object.keys(report.errors).length ? ` errors=${Object.entries(report.errors).map(([k, v]) => `${k}:${v}`).join(",")}` : ""}`);
    }
    return report;
  }

  /**
   * Submit past messages (sent within `days`, without a reading) as one Message Batch - at most `limit`. A dry run
   * counts them and the estimated cost and submits nothing.
   */
  async backfill(opts: { days: number; limit?: number; by: string; dryRun?: boolean }): Promise<{ count: number; batch_id: string | null; estimate_usd: number }> {
    const now = this.now();
    const since = new Date(now.getTime() - opts.days * 86_400_000).toISOString();
    // the live window is the live reader's: a message in it is never paid for twice (or its reading overwritten)
    const liveSince = new Date(now.getTime() - (this.opts.liveHours ?? LIVE_HOURS) * 3_600_000).toISOString();
    const ids = await this.repo.backfillCandidates(since, liveSince, Math.min(opts.limit ?? BACKFILL_MAX, BACKFILL_MAX));
    const estimate_usd = Math.round(ids.length * BATCH_USD_PER_MESSAGE * 100) / 100;
    if (opts.dryRun || !ids.length) return { count: ids.length, batch_id: null, estimate_usd };
    const items: Array<{ id: string; input: StageInput }> = [];
    for (const id of ids) {
      const input = await this.repo.input(id);
      if (input) items.push({ id, input });
    }
    if (!items.length) return { count: 0, batch_id: null, estimate_usd: 0 };
    const batchId = await this.opts.classifier.submit(items);
    await this.db.transaction((tx) => this.repo.addBatch({ batch_id: batchId, created_at: now.toISOString(), created_by: opts.by, model: this.opts.classifier.model, ids: items.map((x) => x.id) }, tx));
    this.log(`stages backfill submitted requests=${items.length}`);
    return { count: items.length, batch_id: batchId, estimate_usd: Math.round(items.length * BATCH_USD_PER_MESSAGE * 100) / 100 };
  }

  /**
   * Check the open batches; import an ended one. One that can never be read - Anthropic has not known it (404) for
   * NOT_FOUND_GRACE_MS or its results window has passed - is closed as failed and its messages released. Returns how
   * many readings were imported.
   */
  async batchTick(): Promise<number> {
    let imported = 0;
    for (const b of await this.repo.openBatches()) {
      const at = this.now().toISOString();
      const expired = Date.parse(at) - Date.parse(b.created_at) > BATCH_RESULTS_MS;
      let state: string;
      try {
        state = (await this.opts.classifier.status(b.batch_id)).state;
      } catch (err) {
        await this.batchError(b, err, at, expired);
        continue;
      }
      if (state !== "ended") {
        if (expired) await this.giveUp(b, "expired", at);
        // Anthropic knows it (again): a 404 before - a key put right since - is forgotten
        else await this.repo.updateBatch(b.batch_id, { checked_at: at, not_found_since: null });
        continue;
      }
      const ids = await this.repo.batchMessages(b.batch_id);
      const inputs = new Map<string, StageInput>();
      for (const id of ids) {
        const input = await this.repo.input(id);
        if (input) inputs.set(id, input);
      }
      let ok = 0;
      let bad = 0;
      try {
        // only on the messages the batch still holds: one released meanwhile (crm stages cancel) keeps what it has
        for await (const r of this.opts.classifier.results(b.batch_id, inputs)) {
          if (r.reading) {
            if (await this.repo.saveReading(r.id, r.reading, { model: b.model, via: "batch", at, batchId: b.batch_id })) ok += 1;
          } else if (await this.repo.saveFailure(r.id, r.error ?? "errored", at, { batchId: b.batch_id, final: billedBatchError(r.error) })) {
            bad += 1;
          }
        }
      } catch (err) {
        await this.batchError(b, err, at, expired, "ended");
        continue;
      }
      // imported - unless closed meanwhile (crm stages cancel keeps its state); messages the results did not name go
      // back to the live reader / the next backfill
      const done = await this.db.transaction(async (tx) => {
        const open = await this.repo.updateBatch(b.batch_id, { state: "imported", checked_at: at, ended_at: at, imported_at: at, succeeded: ok, errored: bad, error: null, not_found_since: null }, tx);
        if (open) await this.repo.releaseBatch(b.batch_id, tx);
        return open;
      });
      if (!done) continue;
      imported += ok;
      this.log(`stages backfill imported ok=${ok} failed=${bad}`);
    }
    return imported;
  }

  /**
   * A batch call that failed. Anthropic does not know the batch (404): given up once that has lasted NOT_FOUND_GRACE_MS
   * (another workspace's key put right sooner finds it again) - until then kept open with the error, as a passing one
   * (429 · 5xx · the network). Past its results window: given up at once.
   */
  private async batchError(b: StageBatchRow, err: unknown, at: string, expired: boolean, state?: "ended"): Promise<void> {
    const cls = errorClass(err);
    const notFound = httpStatus(err) === 404;
    const since = notFound ? (b.not_found_since ?? at) : null;
    if (expired || (since !== null && Date.parse(at) - Date.parse(since) >= NOT_FOUND_GRACE_MS)) {
      await this.giveUp(b, cls, at);
      return;
    }
    this.lastError = cls;
    await this.repo.updateBatch(b.batch_id, { ...(state ? { state } : {}), checked_at: at, error: cls, ...(since !== null ? { not_found_since: since } : {}) });
  }

  /** A batch that can never be read: failed, its messages back for the next backfill (readings already saved stay). */
  private async giveUp(b: StageBatchRow, error: string, at: string): Promise<void> {
    this.lastError = error;
    const r = await this.repo.closeBatch(b.batch_id, "failed", at, error);
    if (r.closed) this.log(`stages backfill gave up error=${error} released=${r.released}`);
  }

  /**
   * Give up a backfill batch by hand (crm stages cancel): cancel it at Anthropic while it still runs there (requests
   * already run stay billed), close it as canceled and release its messages for the next backfill (results imported
   * after that are not saved). A batch closed already is left as it is (`closed` false - a cancel run again changes
   * nothing); one Anthropic says is done there (CANCEL_GONE - ended already), or has not known for NOT_FOUND_GRACE_MS
   * (404 - deleted), is closed all the same (`anthropic` "refused"). Throws, changing nothing but the start of a 404,
   * when Anthropic could not be asked or does not know the batch yet (401 · 403 the key, 404 within the grace - another
   * workspace's key?, 429, 5xx, the network - it may still run and bill the batch): run it again. Null: no such batch.
   */
  async cancel(batchId: string): Promise<{ state: StageBatchRow["state"]; closed: boolean; released: number; anthropic: "canceled" | "refused" | "not_asked" } | null> {
    const b = await this.repo.batch(batchId);
    if (!b) return null;
    if (b.state !== "submitted" && b.state !== "ended") return { state: b.state, closed: false, released: 0, anthropic: "not_asked" };
    let anthropic: "canceled" | "refused" | "not_asked" = "not_asked";
    if (b.state === "submitted") {
      try {
        await this.opts.classifier.cancel(batchId);
        anthropic = "canceled";
      } catch (err) {
        const status = httpStatus(err);
        if (status === 404) {
          const at = this.now().toISOString();
          const since = b.not_found_since ?? at;
          if (Date.parse(at) - Date.parse(since) < NOT_FOUND_GRACE_MS) {
            if (!b.not_found_since) await this.repo.updateBatch(batchId, { checked_at: at, error: errorClass(err), not_found_since: since });
            throw err;
          }
        } else if (status === null || !CANCEL_GONE.has(status)) throw err;
        anthropic = "refused";
      }
    }
    const at = this.now().toISOString();
    const r = await this.repo.closeBatch(batchId, "canceled", at, anthropic === "refused" ? "canceled by hand (Anthropic refused the cancel)" : "canceled by hand");
    if (!r.closed) return { state: (await this.repo.batch(batchId))?.state ?? b.state, closed: false, released: 0, anthropic };
    this.log(`stages backfill canceled released=${r.released}`);
    return { state: "canceled", closed: true, released: r.released, anthropic };
  }

  async stats(): Promise<StageStats> {
    const now = this.now();
    return this.repo.stats(kstDayStart(now), new Date(now.getTime() - (this.opts.liveHours ?? LIVE_HOURS) * 3_600_000).toISOString(), now.toISOString());
  }
}

const pseudonym = (kind: string, id: string, n: number): string => createHash("sha256").update(`${kind}:${id}`).digest("hex").slice(0, n);

/**
 * The training data (crm stages export) as JSONL lines: per message its stage (staff's correction, else Claude's),
 * both readings and the input as Claude saw it - redacted, with pseudonymous ids (a hash, not the CRM's ids). Stays on
 * the VM (0600); never in the repository.
 */
export async function stageTrainingLines(db: Db, opts: { days: number; manualOnly?: boolean; now?: Date }): Promise<string[]> {
  const repo = new MessageStageRepository(db);
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - opts.days * 86_400_000).toISOString();
  const out: string[] = [];
  for (const t of await repo.training(since, opts.manualOnly === true)) {
    const input = await repo.input(t.message_id);
    if (!input) continue;
    const stage = t.row.manual_stage ?? t.row.claude_stage;
    if (stage === null) continue;
    out.push(JSON.stringify({
      id: pseudonym("m", t.message_id, 16),
      customer: pseudonym("c", t.customer_id, 12),
      direction: t.direction === "in" ? "customer" : "g9",
      date: t.sent_at.slice(0, 10),
      text: stageText(input.target, input.names),
      context: input.before.map((l) => ({ who: l.direction === "in" ? "customer" : "g9", text: stageText(l, input.names) })),
      stage,
      stage_key: stage === 0 ? "none" : (DEAL_STAGES[stage - 1]?.key ?? String(stage)),
      label: t.row.manual_stage !== null ? "manual" : "claude",
      claude_stage: t.row.claude_stage,
      claude_confidence: t.row.claude_confidence,
      manual_stage: t.row.manual_stage,
    }));
  }
  return out;
}
