/**
 * `crm stages <sub>` (kit 0.12.6): the message stage service and its tools.
 *
 *   run [--interval 20] [--once]   read new messages' stages (unit g9-crm-stage) and import finished backfill batches
 *   backfill [--days 90] [--limit N] [--dry-run] [--by NAME]
 *                                  past messages through the Message Batches API (one batch, at most 10,000)
 *   export --out F [--days 365] [--manual-only]
 *                                  the training data, JSONL (redacted, pseudonymous ids) - written 0600, never committed;
 *                                  --out - writes the lines to standard output and the count to standard error (`sudo
 *                                  g9crm stages export` writes the file as root)
 *   status [--brief]               counts (by stage, Claude, staff, corrected, today, waiting, failed, open batches)
 *
 * Settings from the environment: the company Claude key as the other Claude calls (ANTHROPIC_API_KEY, pinned by `crm
 * llm-pin` - llm_api_key_sha256), CRM_STAGE_CLASSIFY=off pauses the reading (batches already run are still imported),
 * CRM_STAGE_DAILY_MAX (default 1500 live readings a day, 0 = no cap), CRM_STAGE_STATUS_FILE for `g9crm status`.
 * Output: counts only.
 */
import { writeFileSync } from "node:fs";
import type { Db } from "../storage/db.js";
import { DEAL_STAGES } from "../storage/deals.js";
import { migrate } from "../storage/migrations.js";
import { SettingsStore } from "../storage/settings.js";
import { writeServiceStatus } from "../cloud/status-file.js";
import { DAILY_MAX, errorClass, StageRunner, stageTrainingLines } from "./stage-runner.js";
import { ClaudeStageClassifier, type ClaudeStageClassifierOptions } from "./stages.js";

export class StagesUsageError extends Error {
  override name = "StagesUsageError";
}

export interface StagesArgs {
  pglite?: string;
  interval?: string;
  once?: boolean;
  days?: string;
  limit?: string;
  "dry-run"?: boolean;
  out?: string;
  "manual-only"?: boolean;
  by?: string;
  brief?: boolean;
}

export interface StagesDeps {
  openDb: (pglite: string | undefined) => Promise<{ db: Db; location: string }>;
  /** Tests: the Anthropic client the classifier uses (else the pinned company key). */
  client?: ClaudeStageClassifierOptions["client"];
  /** Tests: the clock. */
  now?: () => Date;
}

/** CRM_STAGE_CLASSIFY: on unless "off" (or 0 / false / no). */
export function stageClassifyOn(env: NodeJS.ProcessEnv): boolean {
  const v = (env.CRM_STAGE_CLASSIFY ?? "").trim().toLowerCase();
  return !["off", "0", "false", "no"].includes(v);
}

/** CRM_STAGE_DAILY_MAX: a whole number ≥ 0 (default 1500). */
export function stageDailyMax(env: NodeJS.ProcessEnv): number {
  const raw = (env.CRM_STAGE_DAILY_MAX ?? "").trim();
  if (!raw) return DAILY_MAX;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw new StagesUsageError(`CRM_STAGE_DAILY_MAX 는 0 이상의 정수입니다: ${JSON.stringify(raw)}`);
  return n;
}

const positive = (v: string | undefined, name: string, dflt: number, max: number): number => {
  if (v === undefined) return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new StagesUsageError(`invalid --${name} ${v} (1-${max})`);
  return n;
};

export async function stagesCommand(sub: string | undefined, values: StagesArgs, env: NodeJS.ProcessEnv, deps: StagesDeps): Promise<number> {
  const subs = ["run", "backfill", "export", "status"];
  if (!sub || !subs.includes(sub)) throw new StagesUsageError(`stages needs one of: ${subs.join(", ")}`);
  if (sub === "export" && !values.out) throw new StagesUsageError("stages export needs --out <jsonl>");
  const dailyMax = stageDailyMax(env);
  const { db, location } = await deps.openDb(values.pglite);
  try {
    await migrate(db);
    const now = deps.now ?? (() => new Date());
    if (sub === "export") {
      const days = positive(values.days, "days", 365, 3650);
      const lines = await stageTrainingLines(db, { days, manualOnly: values["manual-only"] === true, now: now() });
      const body = lines.join("\n") + (lines.length ? "\n" : "");
      if (values.out === "-") {
        process.stdout.write(body);
        console.error(JSON.stringify({ written: lines.length }));
        return 0;
      }
      writeFileSync(values.out!, body, { mode: 0o600 });
      console.log(JSON.stringify({ written: lines.length, out: values.out }));
      return 0;
    }
    if (sub === "status") {
      // counts need no Claude key
      const runner = new StageRunner(db, { classifier: { model: "-" } as ClaudeStageClassifier, now, dailyMax });
      const s = await runner.stats();
      if (values.brief) {
        console.log(`단계 분류: ${stageClassifyOn(env) ? "켜짐" : "꺼짐(CRM_STAGE_CLASSIFY=off)"} · Claude ${s.claude}건 (오늘 ${s.today}${dailyMax ? ` / 상한 ${dailyMax}` : ""}) · 담당자 ${s.manual}건 (Claude 와 다름 ${s.corrected}) · 기다림 ${s.pending} · 실패 ${s.failed} · 일괄 진행 ${s.batches_open}`);
      } else {
        const by = DEAL_STAGES.map((d) => `${d.no} ${d.ko} ${s.by_stage[String(d.no)] ?? 0}`).concat(`0 해당 없음 ${s.by_stage["0"] ?? 0}`);
        console.log(JSON.stringify({ ...s, on: stageClassifyOn(env), daily_max: dailyMax, by_stage_text: by }));
      }
      return 0;
    }
    const cfg = await new SettingsStore(db, location).loadConfig();
    const classifier = new ClaudeStageClassifier({ ...(deps.client ? { client: deps.client } : { apiKeySha256: cfg.llm_api_key_sha256, apiKeyEnv: cfg.llm_api_key_env }) });
    const log = (line: string) => console.log(line);
    const runner = new StageRunner(db, { classifier, now, log, dailyMax });
    if (sub === "backfill") {
      if (!stageClassifyOn(env)) throw new StagesUsageError("단계 분류가 꺼져 있습니다 (CRM_STAGE_CLASSIFY=off) — sudo g9crm stages on 뒤에 하세요");
      const days = positive(values.days, "days", 90, 3650);
      const limit = positive(values.limit, "limit", 10_000, 10_000);
      const r = await runner.backfill({ days, limit, by: values.by ?? "crm stages backfill", dryRun: values["dry-run"] === true });
      console.log(JSON.stringify({ messages: r.count, batch_id: r.batch_id, estimate_usd: r.estimate_usd, dry_run: values["dry-run"] === true }));
      return 0;
    }
    // run
    const interval = positive(values.interval, "interval", 20, 3600);
    const statusFile = (env.CRM_STAGE_STATUS_FILE ?? "").trim();
    const on = stageClassifyOn(env);
    const writeStatus = async (): Promise<void> => {
      if (!statusFile) return;
      const s = await runner.stats().catch(() => null);
      writeServiceStatus(statusFile, { stages: { on, model: classifier.model, daily_max: dailyMax, last_tick_at: runner.lastTickAt, last_error: runner.lastError, ...(s ?? {}) } }, now());
    };
    const pass = async (withBatches: boolean): Promise<void> => {
      try {
        if (on) await runner.tick();
        if (withBatches) await runner.batchTick();
      } catch (err) {
        runner.lastError = errorClass(err);
        log(`stages pass error=${runner.lastError}`);
      }
      await writeStatus();
    };
    if (values.once) {
      await pass(true);
      return 0;
    }
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    log(`stages: every ${interval} s, ${on ? `Claude ${classifier.model} (low effort), at most ${dailyMax || "no cap"} a day` : "reading off (CRM_STAGE_CLASSIFY=off), batches still imported"} (Ctrl+C to stop)`);
    let n = 0;
    while (!stop.signal.aborted) {
      // finished batches every 5 minutes (and at start)
      await pass(n % Math.max(1, Math.round(300 / interval)) === 0);
      n += 1;
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, interval * 1000);
        stop.signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
      });
    }
    return 0;
  } finally {
    await db.close();
  }
}
