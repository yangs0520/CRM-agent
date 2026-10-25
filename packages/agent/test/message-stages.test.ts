/**
 * Message stages (kit 0.12.6, owner 2026-10-25 - Claude Opus 5.5 at low effort, suggestions only): the request Claude
 * gets (model, effort, server-side fallback, structured output, cached system prompt), the redacted prompt, the checks
 * on a reading, the live reader (48-hour window, daily cap, retry), the batch backfill and its import, staff's
 * correction (MESSAGE_STAGE) in messages.json and summary.json, the training export and `crm stages`. A fake client
 * stands in for Claude - nothing leaves the test. Synthetic data only.
 */
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCloudState, checkRequest, MESSAGE_STAGE_RANGE_ERROR } from "../src/cloud/bridge.js";
import { StageRunner, stageTrainingLines } from "../src/messages/stage-runner.js";
import { stagesCommand, StagesUsageError } from "../src/messages/stages-cli.js";
import {
  ClaudeStageClassifier,
  readingFromExtraction,
  STAGE_SYSTEM_PROMPT,
  stagePrompt,
  type StageBatchResult,
  type StageInput,
} from "../src/messages/stages.js";
import { MessageStageRepository, STAGE_MAX_ATTEMPTS } from "../src/storage/message-stages.js";
import { CrmRepository, MessageRepository, migrate, openPglite, type Db } from "../src/storage/index.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

const NOW = new Date("2026-10-24T03:00:00.000Z");
const CUST = "CWA-stage001";
const APPROVER = "staff@example.com";

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => resetTestDb(db));
afterAll(async () => db?.close());

type Answer = { stage: number; confidence: number; evidence: string[] };

/** A stand-in for the Anthropic client: `parse` answers from the prompt; batches keep their requests and answer the same way. */
function fakeClaude(answer: (prompt: string) => Answer | Error) {
  const calls: Array<Record<string, unknown>> = [];
  const batches: Array<{ id: string; requests: Array<{ custom_id: string; params: Record<string, unknown> }>; betas?: string[] }> = [];
  let state = "in_progress";
  /** Batch results: the first request errors, the last is left out (the API names every request; a lost line must not hang the message). */
  const results = (id: string): AsyncIterable<StageBatchResult> => {
    const reqs = batches.find((b) => b.id === id)!.requests;
    return (async function* () {
      for (const [i, r] of reqs.entries()) {
        if (i === reqs.length - 1) return;
        if (i === 0) {
          yield { custom_id: r.custom_id, result: { type: "errored" } };
          continue;
        }
        const prompt = (r.params.messages as Array<{ content: string }>)[0]!.content;
        const a = answer(prompt);
        yield { custom_id: r.custom_id, result: { type: "succeeded", message: { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(a) }] } } };
      }
    })();
  };
  const client = {
    beta: {
      messages: {
        parse: async (params: Record<string, unknown>) => {
          calls.push(params);
          const a = answer((params.messages as Array<{ content: string }>)[0]!.content);
          if (a instanceof Error) throw a;
          return { stop_reason: "end_turn", parsed_output: a };
        },
        batches: {
          create: async (p: { requests: Array<{ custom_id: string; params: Record<string, unknown> }>; betas?: string[] }) => {
            const id = `msgbatch_test${batches.length + 1}`;
            batches.push({ id, requests: p.requests, ...(p.betas ? { betas: p.betas } : {}) });
            return { id, processing_status: "in_progress" };
          },
          retrieve: async (id: string) => ({ id, processing_status: state, ended_at: state === "ended" ? NOW.toISOString() : null }),
          results: async (id: string) => results(id),
        },
      },
    },
  };
  return { client, calls, batches, end: () => (state = "ended") };
}

/** What the fake reads: money → 6, a photo → 3, anything else → 1 (the first message's quote as evidence). */
const byText = (prompt: string): Answer => {
  const target = prompt.slice(prompt.indexOf("Target message:"));
  if (/sent the money/u.test(target)) return { stage: 6, confidence: 0.9, evidence: ["I sent the money today"] };
  if (/\(사진\)/u.test(target)) return { stage: 3, confidence: 0.6, evidence: [] };
  return { stage: 1, confidence: 0.8, evidence: ["need Sorento 2021"] };
};

const ids: Record<string, string> = {};
/** One WhatsApp customer, five messages in the last 48 hours (one deleted), one older, one without a customer. */
async function seed(target: Db = db): Promise<void> {
  const crm = new CrmRepository(target);
  const messages = new MessageRepository(target);
  await crm.upsertCustomer({ customer_id: CUST, name: "Aziz Karimov", channel: "whatsapp", phone: "+998901234567", country: "UZ", language: "en", created_at: "2026-09-01T00:00:00Z" });
  const msg = async (key: string, m: { direction: "in" | "out"; at: string; text?: string; type?: string; customer?: string | null; data?: Record<string, unknown> }) => {
    ids[key] = (await messages.insertMessage({
      channel: "whatsapp", external_id: `wamid.stage.${key}`, direction: m.direction, source: "live", customer_id: m.customer === undefined ? CUST : m.customer,
      type: m.type ?? "text", sent_at: m.at, text: m.text ?? null, ...(m.data ? { data: m.data } : {}),
    }))!;
  };
  await msg("old", { direction: "in", at: "2026-10-01T01:00:00Z", text: "Do you have Tucson 2020?" });
  await msg("m1", { direction: "in", at: "2026-10-23T01:00:00Z", text: "Hello, I am Aziz Karimov, need Sorento 2021, call me +998 90 123 45 67" });
  await msg("m2", { direction: "out", at: "2026-10-23T01:10:00Z", text: "We are checking the auctions for you" });
  await msg("m3", { direction: "in", at: "2026-10-23T01:20:00Z", type: "image" });
  await msg("m4", { direction: "in", at: "2026-10-23T01:30:00Z", text: "I sent the money today" });
  await msg("gone", { direction: "in", at: "2026-10-23T01:40:00Z", text: "wrong chat", data: { deleted_at: "2026-10-23T01:41:00Z" } });
  await msg("nobody", { direction: "in", at: "2026-10-23T01:50:00Z", text: "Who is this?", customer: null });
}

describe("the Claude request", () => {
  it("Opus 5.5 at low effort with the server-side fallback, structured output and the cached system prompt; the text redacted - no name, no number", async () => {
    await seed();
    const fake = fakeClaude(byText);
    const input = (await new MessageStageRepository(db).input(ids.m4!))!;
    // the context: the customer's earlier messages within 14 days (not the one of 10-01), oldest first; not the deleted one
    expect(input.before.map((l) => l.text)).toEqual(["Hello, I am Aziz Karimov, need Sorento 2021, call me +998 90 123 45 67", "We are checking the auctions for you", null]);
    const reading = await new ClaudeStageClassifier({ client: fake.client }).classify(input);
    expect(reading).toEqual({ stage: 6, confidence: 0.9, evidence: ["I sent the money today"] });
    const p = fake.calls[0]!;
    expect(p).toMatchObject({ model: "claude-opus-5-5", max_tokens: 4096, fallbacks: "default", betas: ["server-side-fallback-2026-07-01"], output_config: { effort: "low", format: { type: "json_schema" } } });
    expect(p.system).toEqual([{ type: "text", text: STAGE_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }]);
    expect(p).not.toHaveProperty("thinking");
    const prompt = (p.messages as Array<{ role: string; content: string }>)[0]!;
    expect(prompt.role).toBe("user");
    expect(prompt.content).toContain("[customer 10-23 10:30] I sent the money today");
    expect(prompt.content).toContain("[G9 10-23 10:10] We are checking the auctions for you");
    expect(prompt.content).toContain("(사진)");
    for (const secret of ["Aziz", "Karimov", "998", "123 45 67", CUST, ids.m1!]) expect(prompt.content).not.toContain(secret);
  });

  it("a reading is kept within its bounds: stage 0-13, confidence 0-1, quotes found in the target's redacted text (no placeholder), at most three", () => {
    const input: StageInput = { target: { direction: "in", sent_at: NOW.toISOString(), text: "PI received, call +998 90 123 45 67, ok ok, thanks", type: "text" }, before: [], names: [] };
    expect(readingFromExtraction({ stage: 14, confidence: 1.7, evidence: [] }, input)).toEqual({ stage: 0, confidence: 1, evidence: [] });
    expect(readingFromExtraction({ stage: -1, confidence: -2, evidence: [] }, input)).toEqual({ stage: 0, confidence: 0, evidence: [] });
    expect(readingFromExtraction({ stage: 5, confidence: 0.555, evidence: ["PI received", "PI received", "not there", "call [PHONE]", "ok ok", "thanks", "x".repeat(121)] }, input))
      .toEqual({ stage: 5, confidence: 0.56, evidence: ["PI received", "ok ok", "thanks"] });
    expect(stagePrompt(input)).toContain("(none)");
  });
});

describe("the live reader", () => {
  it("reads the customer messages of the last 48 hours, oldest first, once - not a deleted one, not one without a customer, not an older one; the log has counts only", async () => {
    await seed();
    const fake = fakeClaude(byText);
    const lines: string[] = [];
    const runner = new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: (l) => lines.push(l) });
    expect(await runner.tick()).toEqual({ read: 4, failed: 0, capped: false, errors: {} });
    expect(await runner.tick()).toEqual({ read: 0, failed: 0, capped: false, errors: {} });
    const rows = await new MessageStageRepository(db).rows(Object.values(ids));
    expect([ids.m1, ids.m2, ids.m3, ids.m4].map((id) => [rows.get(id!)?.claude_stage, rows.get(id!)?.claude_via])).toEqual([[1, "live"], [1, "live"], [3, "live"], [6, "live"]]);
    expect([rows.has(ids.old!), rows.has(ids.gone!), rows.has(ids.nobody!)]).toEqual([false, false, false]);
    expect(lines).toEqual(["stages live read=4 failed=0"]);
    expect(await runner.readToday()).toBe(4);
  });

  it("stops at the day's cap (KST); a failed reading is tried again after 10 minutes, at most five times, and the log names the error class only", async () => {
    await seed();
    let now = NOW;
    const fake = fakeClaude((prompt) => (/sent the money/u.test(prompt.slice(prompt.indexOf("Target message:"))) ? Object.assign(new Error("overloaded: I sent the money today"), { name: "APIError", status: 529 }) : byText(prompt)));
    const lines: string[] = [];
    const runner = new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => now, log: (l) => lines.push(l), dailyMax: 2 });
    expect(await runner.tick()).toMatchObject({ read: 2, capped: false });
    expect(await runner.tick()).toEqual({ read: 0, failed: 0, capped: true, errors: {} });
    // the next KST day: the rest, the failing one counted
    now = new Date("2026-10-24T15:30:00.000Z");
    const capless = new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => now, log: (l) => lines.push(l), dailyMax: 0, liveHours: 72 });
    expect(await capless.tick()).toEqual({ read: 1, failed: 1, capped: false, errors: { "APIError:529": 1 } });
    expect(await capless.tick()).toMatchObject({ read: 0, failed: 0 }); // not due yet
    for (let i = 2; i <= STAGE_MAX_ATTEMPTS; i++) {
      now = new Date(now.getTime() + 11 * 60_000);
      expect(await capless.tick()).toMatchObject({ failed: 1 });
    }
    now = new Date(now.getTime() + 11 * 60_000);
    expect(await capless.tick()).toMatchObject({ read: 0, failed: 0 }); // given up after five
    expect((await new MessageStageRepository(db).rows([ids.m4!])).get(ids.m4!)).toMatchObject({ claude_stage: null, error: "APIError:529" });
    expect(capless.lastError).toBe("APIError:529");
    for (const l of lines) expect(l).not.toMatch(/money|Sorento|M-[0-9a-f]/u);
    expect((await capless.stats()).failed).toBe(1);
  });
});

describe("the batch backfill", () => {
  it("a dry run counts and estimates; a batch holds its messages away from the live reader until imported - an errored line is a failure, a line not returned goes back", async () => {
    await seed();
    const fake = fakeClaude(byText);
    const lines: string[] = [];
    const runner = new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: (l) => lines.push(l) });
    expect(await runner.backfill({ days: 90, by: "test", dryRun: true })).toEqual({ count: 5, batch_id: null, estimate_usd: 0.02 });
    expect(fake.batches).toEqual([]);
    const r = await runner.backfill({ days: 90, by: "test" });
    expect(r).toMatchObject({ count: 5, batch_id: "msgbatch_test1" });
    const b = fake.batches[0]!;
    expect(b.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(b.requests.map((x) => x.custom_id)).toEqual([ids.old, ids.m1, ids.m2, ids.m3, ids.m4]);
    expect(b.requests[0]!.params).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { effort: "low" } });
    for (const x of b.requests) expect(JSON.stringify(x.params)).not.toMatch(/Aziz|Karimov|998 90/u);
    // waiting in the batch: the live reader leaves them alone
    expect(await runner.tick()).toMatchObject({ read: 0 });
    expect(await runner.batchTick()).toBe(0);
    const repo = new MessageStageRepository(db);
    expect((await repo.openBatches()).map((x) => [x.batch_id, x.state, x.requests])).toEqual([["msgbatch_test1", "submitted", 5]]);
    fake.end();
    expect(await runner.batchTick()).toBe(3);
    const rows = await repo.rows(Object.values(ids));
    expect(rows.get(ids.old!)).toMatchObject({ claude_stage: null, error: "errored" });
    expect([ids.m1, ids.m2, ids.m3].map((id) => [rows.get(id!)?.claude_stage, rows.get(id!)?.claude_via])).toEqual([[1, "batch"], [1, "batch"], [3, "batch"]]);
    expect(rows.get(ids.m4!)).toMatchObject({ claude_stage: null, error: null });
    expect(await repo.batchMessages("msgbatch_test1")).toEqual([]);
    expect((await repo.batches())[0]).toMatchObject({ state: "imported", succeeded: 3, errored: 1 });
    // the one not returned is the live reader's again
    expect(await runner.tick()).toMatchObject({ read: 1 });
    expect(lines).toEqual(["stages backfill submitted requests=5", "stages backfill imported ok=3 failed=1", "stages live read=1 failed=0"]);
  });
});

describe("staff's stage and the screen", () => {
  it("MESSAGE_STAGE takes 0-13 and a message id; messages.json shows the stage (staff over Claude, Claude's reading kept) and the inquiry; summary.json counts", async () => {
    const base = { schema_version: 1, id: "stage0000001", actor: APPROVER, kind: "MESSAGE_STAGE" };
    expect(checkRequest({ ...base, message_id: "M-1", stage: 0 }, "stage0000001", [APPROVER])).toEqual({ ok: true, request: { schema_version: 1, id: "stage0000001", kind: "MESSAGE_STAGE", actor: APPROVER, message_id: "M-1", stage: 0 } });
    for (const stage of [14, -1, "3", 2.5, null]) expect(checkRequest({ ...base, message_id: "M-1", stage }, "stage0000001", [APPROVER])).toEqual({ ok: false, error: MESSAGE_STAGE_RANGE_ERROR });
    expect(MESSAGE_STAGE_RANGE_ERROR).toBe("메시지 단계는 0(해당 없음) ~ 13 입니다");
    expect(checkRequest({ ...base, stage: 3 }, "stage0000001", [APPROVER])).toEqual({ ok: false, error: "메시지 번호가 없습니다" });

    await seed();
    await db.query("INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data) VALUES ('Q-stage-1', $1, $2, 'open', 'whatsapp', '{}')", [CUST, "2026-10-23T01:00:00Z"]);
    await db.query("UPDATE crm_messages SET inquiry_id = 'Q-stage-1' WHERE message_id = $1", [ids.m1]);
    const fake = fakeClaude(byText);
    await new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: () => {} }).tick();
    const repo = new MessageStageRepository(db);
    expect(await repo.setManual(ids.m3!, 2, "apps-script:kim@example.com", NOW.toISOString(), "stage0000002")).toBe(true);
    expect(await repo.setManual(ids.m3!, 5, "apps-script:kim@example.com", NOW.toISOString(), "stage0000002")).toBe(true); // the same request again: unchanged
    expect(await repo.setManual("M-0000000000000000", 2, "apps-script:kim@example.com", NOW.toISOString(), "stage0000003")).toBe(false);
    const state = await buildCloudState(db, { now: () => NOW });
    const m = (id: string) => state.messages.messages.find((x) => x.message_id === id)!;
    expect(m(ids.m1!)).toMatchObject({ inquiry_id: "Q-stage-1", stage: { no: 1, by: "claude", claude_no: 1, conf: 0.8, why: ["need Sorento 2021"] } });
    expect(m(ids.m3!)).toMatchObject({ inquiry_id: null, stage: { no: 2, by: "staff", claude_no: 3, conf: 0.6, why: [] } });
    expect(m(ids.m2!).stage).toMatchObject({ no: 1, by: "claude" });
    expect(state.messages.messages.find((x) => x.message_id === ids.old)).toBeUndefined(); // older than the file's 14 days
    expect(state.summary.counts.stages).toEqual({ claude: 4, manual: 1, corrected: 1, today: 4, pending: 0, failed: 0 });
  });
});

describe("the training data and crm stages", () => {
  it("export: one JSONL line per read message - staff's stage over Claude's, pseudonymous ids, the redacted text and context; nothing of the customer", async () => {
    await seed();
    const fake = fakeClaude(byText);
    await new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: () => {} }).tick();
    await new MessageStageRepository(db).setManual(ids.m3!, 2, "apps-script:kim@example.com", NOW.toISOString(), null);
    const lines = await stageTrainingLines(db, { days: 30, now: NOW });
    expect(lines).toHaveLength(4);
    const rows = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(rows.map((r) => [r.stage, r.stage_key, r.label, r.claude_stage, r.direction])).toEqual([
      [1, "inquiry", "claude", 1, "customer"],
      [1, "inquiry", "claude", 1, "g9"],
      [2, "searching", "manual", 3, "customer"],
      [6, "fund_transfer", "claude", 6, "customer"],
    ]);
    expect(rows[0]).toMatchObject({ date: "2026-10-23", context: [] }); // 10-01 is beyond the 14-day context
    expect(rows[3]!.context).toEqual([{ who: "customer", text: "Hello, I am [NAME] [NAME], need Sorento 2021, call me [PHONE]" }, { who: "g9", text: "We are checking the auctions for you" }, { who: "customer", text: "(사진)" }]);
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{16}$/u);
    expect(rows[0]!.customer).toMatch(/^[0-9a-f]{12}$/u);
    const all = lines.join("\n");
    for (const secret of ["Aziz", "Karimov", "998", CUST, ...Object.values(ids)]) expect(all).not.toContain(secret);
    expect(await stageTrainingLines(db, { days: 30, manualOnly: true, now: NOW })).toHaveLength(1);
  });

  it("crm stages: run --once reads with the given client, status --brief says it in one line, export writes 0600, bad input stops with a usage error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-stages-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const own = async () => {
        const d = await openPglite();
        await migrate(d);
        return d;
      };
      const d1 = await own();
      await seed(d1);
      const fake = fakeClaude(byText);
      const deps = (d: Db) => ({ openDb: async () => ({ db: d, location: "test" }), client: fake.client, now: () => NOW });
      expect(await stagesCommand("run", { once: true }, { CRM_STAGE_STATUS_FILE: join(dir, "status.json") }, deps(d1))).toBe(0);
      const status = JSON.parse(readFileSync(join(dir, "status.json"), "utf8"));
      expect(status.stages).toMatchObject({ on: true, model: "claude-opus-5-5", daily_max: 1500, claude: 4, pending: 0, last_error: null });
      const d2 = await own();
      await seed(d2);
      await new StageRunner(d2, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: () => {} }).tick();
      log.mockClear();
      expect(await stagesCommand("status", { brief: true }, { CRM_STAGE_CLASSIFY: "off" }, deps(d2))).toBe(0);
      expect(log.mock.calls.map((c) => c[0])).toEqual(["단계 분류: 꺼짐(CRM_STAGE_CLASSIFY=off) · Claude 4건 (오늘 4 / 상한 1500) · 담당자 0건 (Claude 와 다름 0) · 기다림 0 · 실패 0 · 일괄 진행 0"]);
      const d3 = await own();
      await seed(d3);
      await new StageRunner(d3, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: () => {} }).tick();
      const out = join(dir, "train.jsonl");
      expect(await stagesCommand("export", { out, days: "30" }, {}, deps(d3))).toBe(0);
      expect(readFileSync(out, "utf8").trim().split("\n")).toHaveLength(4);
      expect(statSync(out).mode & 0o777).toBe(0o600);
      // usage errors before any database is opened
      const never = { openDb: async () => { throw new Error("opened"); } };
      await expect(stagesCommand("nope", {}, {}, never)).rejects.toThrow(StagesUsageError);
      await expect(stagesCommand("export", {}, {}, never)).rejects.toThrow("stages export needs --out <jsonl>");
      await expect(stagesCommand("status", {}, { CRM_STAGE_DAILY_MAX: "-3" }, never)).rejects.toThrow("CRM_STAGE_DAILY_MAX 는 0 이상의 정수입니다");
      const d4 = await own();
      await expect(stagesCommand("backfill", {}, { CRM_STAGE_CLASSIFY: "off" }, deps(d4))).rejects.toThrow("단계 분류가 꺼져 있습니다");
    } finally {
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
