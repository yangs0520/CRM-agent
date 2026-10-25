/**
 * The message stage service (kit 0.12.6, unit g9-crm-stage - `crm stages run`): reads the stage of each new conversation
 * message with Claude (messages/stages.ts) as it comes, and imports the backfill batches of past messages once Anthropic
 * has run them (`crm stages backfill`). Suggestions only: nothing here moves a deal.
 *
 * Live: messages of the last LIVE_HOURS (48 h), oldest first, PER_TICK a pass, two at a time, at most `dailyMax` a day
 * (KST) - an older message waits for a backfill. A failed reading is tried again after 10 minutes, at most 5 times; the
 * log carries counts and error classes only - never a text, a name, a customer or message id.
 */
import { createHash } from "node:crypto";
import { kstDayStart } from "../admin/messages.js";
import type { Db } from "../storage/db.js";
import { DEAL_STAGES } from "../storage/deals.js";
import { MessageStageRepository, type StageStats } from "../storage/message-stages.js";
import { ClaudeStageClassifier, stageText, type StageInput } from "./stages.js";

export const LIVE_HOURS = 48;
export const PER_TICK = 10;
export const CONCURRENCY = 2;
/** Live readings a day (KST) - about US$14 a day at the owner's model (estimate, US$9 per 1,000). 0 = no cap. */
export const DAILY_MAX = 1500;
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

  /** Live readings since midnight KST. */
  async readToday(): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_message_stages WHERE claude_via = 'live' AND claude_at >= $1", [kstDayStart(this.now())]);
    return rows[0]?.n ?? 0;
  }

  /** One live pass: up to PER_TICK waiting messages (fewer when the day's cap is near). */
  async tick(): Promise<StageTickReport> {
    const now = this.now();
    this.lastTickAt = now.toISOString();
    const report: StageTickReport = { read: 0, failed: 0, capped: false, errors: {} };
    let room = this.opts.perTick ?? PER_TICK;
    if (this.dailyMax > 0) {
      room = Math.min(room, this.dailyMax - (await this.readToday()));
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
          await this.repo.saveReading(id, r, { model: this.opts.classifier.model, via: "live", at: this.now().toISOString() });
          report.read += 1;
        } catch (err) {
          const cls = errorClass(err);
          await this.repo.saveFailure(id, cls, this.now().toISOString());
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
    const ids = await this.repo.backfillCandidates(since, Math.min(opts.limit ?? BACKFILL_MAX, BACKFILL_MAX));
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

  /** Check the open batches; import an ended one. Returns how many readings were imported. */
  async batchTick(): Promise<number> {
    let imported = 0;
    for (const b of await this.repo.openBatches()) {
      const at = this.now().toISOString();
      let state: string;
      try {
        state = (await this.opts.classifier.status(b.batch_id)).state;
      } catch (err) {
        this.lastError = errorClass(err);
        await this.repo.updateBatch(b.batch_id, { checked_at: at, error: this.lastError });
        continue;
      }
      if (state !== "ended") {
        await this.repo.updateBatch(b.batch_id, { checked_at: at });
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
        for await (const r of this.opts.classifier.results(b.batch_id, inputs)) {
          if (r.reading) {
            await this.repo.saveReading(r.id, r.reading, { model: b.model, via: "batch", at });
            ok += 1;
          } else {
            await this.repo.saveFailure(r.id, r.error ?? "errored", at);
            bad += 1;
          }
        }
      } catch (err) {
        this.lastError = errorClass(err);
        await this.repo.updateBatch(b.batch_id, { state: "ended", checked_at: at, error: this.lastError });
        continue;
      }
      // messages the results did not name go back to the live reader / the next backfill
      await this.repo.releaseBatch(b.batch_id);
      await this.repo.updateBatch(b.batch_id, { state: "imported", checked_at: at, ended_at: at, imported_at: at, succeeded: ok, errored: bad, error: null });
      imported += ok;
      this.log(`stages backfill imported ok=${ok} failed=${bad}`);
    }
    return imported;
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
