/**
 * Message stages (kit 0.12.6, owner 2026-10-25 - Claude Opus 5.5 at low effort, suggestions only): the request Claude
 * gets (model, effort, server-side fallback, structured output, cached system prompt), the redacted prompt, the checks
 * on a reading, the live reader (48-hour window, daily cap of billed calls, retry), the batch backfill (older than the
 * live window, hashed custom ids) and its import, a batch given up or cancelled, staff's correction (MESSAGE_STAGE, once
 * per request) in messages.json and summary.json, the training export and `crm stages`. A fake client stands in for
 * Claude - nothing leaves the test. Synthetic data only.
 */
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnthropicError } from "@anthropic-ai/sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCloudState, checkRequest, MESSAGE_STAGE_RANGE_ERROR } from "../src/cloud/bridge.js";
import { main } from "../src/cli.js";
import { StageRunner, stageTrainingLines } from "../src/messages/stage-runner.js";
import { stagesCommand, StagesUsageError } from "../src/messages/stages-cli.js";
import {
  batchCustomId,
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
/** What the fake `parse` gives: an answer, an error it throws, or a refusal (stop_reason "refusal", no output). */
type Reply = Answer | Error | "refusal";

/** An API error as the SDK throws it (its class name and HTTP status). */
const apiError = (name: string, status: number): Error => Object.assign(new Error(`${status} status code (no body)`), { name, status });

/**
 * A stand-in for the Anthropic client: `parse` answers from the prompt; batches keep their requests and answer the same
 * way; `fail` makes a batch call throw; `canceled` lists the batches cancelled.
 */
function fakeClaude(answer: (prompt: string) => Reply) {
  const calls: Array<Record<string, unknown>> = [];
  const batches: Array<{ id: string; requests: Array<{ custom_id: string; params: Record<string, unknown> }>; betas?: string[] }> = [];
  const canceled: string[] = [];
  const fail: { retrieve?: Error; results?: Error; cancel?: Error } = {};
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
        if (a === "refusal") {
          yield { custom_id: r.custom_id, result: { type: "succeeded", message: { stop_reason: "refusal", content: [] } } };
          continue;
        }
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
          if (a === "refusal") return { stop_reason: "refusal", stop_details: { category: "cyber" }, parsed_output: null };
          return { stop_reason: "end_turn", parsed_output: a };
        },
        batches: {
          create: async (p: { requests: Array<{ custom_id: string; params: Record<string, unknown> }>; betas?: string[] }) => {
            // the Batches API rejects the server-side fallback
            if (p.requests.some((r) => "fallbacks" in r.params)) throw apiError("BadRequestError", 400);
            const id = `msgbatch_test${batches.length + 1}`;
            batches.push({ id, requests: p.requests, ...(p.betas ? { betas: p.betas } : {}) });
            return { id, processing_status: "in_progress" };
          },
          retrieve: async (id: string) => {
            if (fail.retrieve) throw fail.retrieve;
            return { id, processing_status: state, ended_at: state === "ended" ? NOW.toISOString() : null };
          },
          results: async (id: string) => {
            if (fail.results) throw fail.results;
            return results(id);
          },
          cancel: async (id: string) => {
            if (fail.cancel) throw fail.cancel;
            canceled.push(id);
            return { id, processing_status: "canceling" };
          },
        },
      },
    },
  };
  return { client, calls, batches, canceled, fail, end: () => (state = "ended") };
}

/** The target message of a prompt (the earlier messages left out). */
const target = (prompt: string): string => prompt.slice(prompt.indexOf("Target message:"));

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
    expect(await runner.callsToday()).toBe(4);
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

  it("the day's cap counts every billed call - a refusal and an answer cut off too, neither asked again - but not a 429; the count survives a restart and is kept two days", async () => {
    await seed();
    let limited = true;
    const fake = fakeClaude((prompt) => {
      const t = target(prompt);
      if (/sent the money/u.test(t)) return "refusal";
      if (/\(사진\)/u.test(t)) return new AnthropicError("Failed to parse structured output: SyntaxError: Unexpected end of JSON input");
      if (/checking the auctions/u.test(t) && limited) return apiError("RateLimitError", 429);
      return byText(prompt);
    });
    const lines: string[] = [];
    let now = NOW;
    const make = () => new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => now, log: (l) => lines.push(l), dailyMax: 4 });
    const runner = make();
    expect(await runner.tick()).toEqual({ read: 1, failed: 3, capped: false, errors: { MessageStageError: 2, "RateLimitError:429": 1 } });
    expect(await runner.callsToday()).toBe(3); // m1's reading, the answer cut off and the refusal - not the 429
    const rows = await new MessageStageRepository(db).rows([ids.m3!, ids.m4!]);
    expect([rows.get(ids.m3!), rows.get(ids.m4!)].map((r) => [r?.claude_stage, r?.error])).toEqual([[null, "MessageStageError"], [null, "MessageStageError"]]);
    // ten minutes on: the 429 is asked again (and read), the two answers without a reading are not
    now = new Date(NOW.getTime() + 11 * 60_000);
    limited = false;
    expect(await runner.tick()).toEqual({ read: 1, failed: 0, capped: false, errors: {} });
    expect(fake.calls).toHaveLength(5);
    expect(await runner.tick()).toEqual({ read: 0, failed: 0, capped: true, errors: {} });
    // a restart the same day: still capped (the calls are in the database)
    expect(await make().tick()).toMatchObject({ capped: true });
    expect(await make().stats()).toMatchObject({ today: 2, calls_today: 4 }); // two readings, four billed calls
    // the next KST day: room again, nothing left to ask
    now = new Date("2026-10-24T15:30:00.000Z");
    expect(await make().tick()).toEqual({ read: 0, failed: 0, capped: false, errors: {} });
    expect(fake.calls).toHaveLength(5);
    // kept two days
    now = new Date(NOW.getTime() + 3 * 86_400_000);
    await make().tick();
    expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_stage_calls")).rows[0]!.n).toBe(0);
    for (const l of lines) expect(l).not.toMatch(/money|Sorento|M-[0-9a-f]/u);
  });
});

describe("the batch backfill", () => {
  it("a dry run counts and estimates - not the live window (the live reader's); a batch holds its messages away from the live reader until imported - an errored line is a failure, a line not returned goes back; custom ids are hashes, never the CRM's ids", async () => {
    await seed();
    const fake = fakeClaude(byText);
    const lines: string[] = [];
    const classifier = new ClaudeStageClassifier({ client: fake.client });
    const runner = new StageRunner(db, { classifier, now: () => NOW, log: (l) => lines.push(l) });
    // the last 48 hours are the live reader's: only the message of 10-01
    expect(await runner.backfill({ days: 90, by: "test", dryRun: true })).toEqual({ count: 1, batch_id: null, estimate_usd: 0 });
    // a live window of one hour leaves all five to the backfill
    const late = new StageRunner(db, { classifier, now: () => NOW, log: (l) => lines.push(l), liveHours: 1 });
    expect(await late.backfill({ days: 90, by: "test", dryRun: true })).toEqual({ count: 5, batch_id: null, estimate_usd: 0.02 });
    expect(fake.batches).toEqual([]);
    const r = await late.backfill({ days: 90, by: "test" });
    expect(r).toMatchObject({ count: 5, batch_id: "msgbatch_test1" });
    const b = fake.batches[0]!;
    // no server-side fallback in a batch (the Batches API rejects it): no field, no beta header
    expect(b.betas).toBeUndefined();
    for (const x of b.requests) expect(x.params).not.toHaveProperty("fallbacks");
    // custom_id: a hash of the message id - Anthropic never holds the CRM's ids
    expect(b.requests.map((x) => x.custom_id)).toEqual([ids.old, ids.m1, ids.m2, ids.m3, ids.m4].map((id) => batchCustomId(id!)));
    for (const x of b.requests) expect(x.custom_id).toMatch(/^[0-9a-f]{40}$/u);
    expect(JSON.stringify(b.requests)).not.toMatch(/M-[0-9a-f]{16}/u);
    expect(b.requests[0]!.params).toMatchObject({ model: "claude-opus-5-5", output_config: { effort: "low" } });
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
    // today: the live calls (the cap's count) apart from the readings a batch brought
    expect(await runner.stats()).toMatchObject({ today: 0, calls_today: 0, today_batch: 3 });
    // the one not returned is the live reader's again
    expect(await runner.tick()).toMatchObject({ read: 1 });
    expect(await runner.stats()).toMatchObject({ today: 1, calls_today: 1, today_batch: 3 });
    expect(lines).toEqual(["stages backfill submitted requests=5", "stages backfill imported ok=3 failed=1", "stages live read=1 failed=0"]);
  });

  it("a batch submitted with the message ids themselves (kit 0.12.6 before the hash) is still read; a line of no message of the batch is skipped", async () => {
    await seed();
    const input = (await new MessageStageRepository(db).input(ids.m1!))!;
    const line = (custom_id: string): StageBatchResult => ({ custom_id, result: { type: "succeeded", message: { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ stage: 1, confidence: 0.8, evidence: [] }) }] } } });
    const client = {
      beta: {
        messages: {
          parse: async () => ({ stop_reason: "end_turn", parsed_output: null }),
          batches: {
            create: async () => ({ id: "msgbatch_old", processing_status: "in_progress" }),
            retrieve: async (id: string) => ({ id, processing_status: "ended" }),
            results: async () => (async function* () {
              yield line(ids.m1!);
              yield line("M-ffffffffffffffff");
              yield line(batchCustomId("M-ffffffffffffffff"));
            })(),
          },
        },
      },
    };
    const got: unknown[] = [];
    for await (const r of new ClaudeStageClassifier({ client }).results("msgbatch_old", new Map([[ids.m1!, input]]))) got.push(r);
    expect(got).toEqual([{ id: ids.m1, reading: { stage: 1, confidence: 0.8, evidence: [] }, error: null }]);
  });

  it("a batch takes only the messages still free: one read live, set by staff or held by another batch while it was prepared keeps its value", async () => {
    await seed();
    const repo = new MessageStageRepository(db);
    await repo.saveReading(ids.m1!, { stage: 1, confidence: 0.8, evidence: [] }, { model: "claude-opus-5-5", via: "live", at: NOW.toISOString() });
    await repo.setManual(ids.m2!, 4, "apps-script:kim@example.com", NOW.toISOString(), "stage0000010");
    const batch = (batch_id: string, list: Array<string | undefined>) => repo.addBatch({ batch_id, created_at: NOW.toISOString(), created_by: "test", model: "claude-opus-5-5", ids: list.map((x) => x!) });
    expect(await batch("msgbatch_a", [ids.m3])).toBe(1);
    expect(await batch("msgbatch_b", [ids.old, ids.m1, ids.m2, ids.m3, ids.m4])).toBe(2);
    expect((await repo.batchMessages("msgbatch_b")).sort()).toEqual([ids.old!, ids.m4!].sort());
    expect(await repo.batchMessages("msgbatch_a")).toEqual([ids.m3]);
    const rows = await repo.rows([ids.m1!, ids.m2!]);
    expect(rows.get(ids.m1!)).toMatchObject({ claude_stage: 1, claude_via: "live" });
    expect(rows.get(ids.m2!)).toMatchObject({ manual_stage: 4, claude_stage: null });
  });

  it("a billed answer without a reading is final for the backfill too: a live refusal and a batch's refusal line are not sent again (a batch has no server-side fallback); a message whose retries ran out on errors that were not billed (5xx, the network) or an errored batch line still is", async () => {
    await seed();
    const repo = new MessageStageRepository(db);
    const at = NOW.toISOString();
    // the live reader's answers: a refusal of the 10-01 message (billed - final), five network errors on m1 (not billed)
    await repo.saveFailure(ids.old!, "MessageStageError", at, { final: true });
    for (let i = 0; i < STAGE_MAX_ATTEMPTS; i += 1) await repo.saveFailure(ids.m1!, "APIConnectionError", at);
    // a final row is not taken by a batch either
    expect(await repo.addBatch({ batch_id: "msgbatch_held", created_at: at, created_by: "test", model: "claude-opus-5-5", ids: [ids.old!] })).toBe(0);
    // Claude refuses m2 in the batch
    const fake = fakeClaude((prompt) => (/checking the auctions/u.test(target(prompt)) ? "refusal" : byText(prompt)));
    const runner = new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: () => {}, liveHours: 1 });
    expect(await runner.backfill({ days: 90, by: "test", dryRun: true })).toMatchObject({ count: 4 });
    expect((await runner.backfill({ days: 90, by: "test" })).count).toBe(4);
    expect(fake.batches.at(-1)!.requests.map((x) => x.custom_id)).toEqual([ids.m1, ids.m2, ids.m3, ids.m4].map((id) => batchCustomId(id!)));
    fake.end();
    // m1's line errored (not billed), m2 refused (billed - final), m3 read, m4 not returned (released)
    expect(await runner.batchTick()).toBe(1);
    const { rows } = await db.query<{ message_id: string; final: boolean; error: string | null }>(
      "SELECT message_id, final, error FROM crm_message_stages WHERE message_id = ANY($1::text[]) ORDER BY message_id",
      [[ids.old, ids.m1, ids.m2]],
    );
    expect(new Map(rows.map((r) => [r.message_id, [r.final, r.error]]))).toEqual(new Map([[ids.old, [true, "MessageStageError"]], [ids.m1, [false, "errored"]], [ids.m2, [true, "refusal"]]]));
    // the next backfill: m1 and m4 only - never the two refusals, nor the message read
    expect(await runner.backfill({ days: 90, by: "test", dryRun: true })).toMatchObject({ count: 2 });
    expect(await repo.backfillCandidates("2026-07-01T00:00:00.000Z", at, 100)).toEqual([ids.m1, ids.m4]);
    // staff can still set the stage of a refused message
    expect(await repo.setManual(ids.m2!, 2, APPROVER, at, "req-final-1")).toBe(true);
  });

  it("a batch Anthropic has not known (404) for 24 hours or past its 29-day results window is closed as failed and its messages released for the next backfill; a 404 that ends sooner (the key put right) or a passing error (5xx) leaves it open", async () => {
    await seed();
    const fake = fakeClaude(byText);
    const lines: string[] = [];
    let now = NOW;
    const hours = (h: number, from = NOW) => new Date(from.getTime() + h * 3_600_000);
    const runner = new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => now, log: (l) => lines.push(l), liveHours: 1 });
    const repo = new MessageStageRepository(db);
    await runner.backfill({ days: 90, by: "test" });
    fake.fail.retrieve = apiError("InternalServerError", 500);
    expect(await runner.batchTick()).toBe(0);
    expect((await repo.openBatches()).map((b) => [b.batch_id, b.state, b.error, b.not_found_since])).toEqual([["msgbatch_test1", "submitted", "InternalServerError:500", null]]);
    expect(await repo.batchMessages("msgbatch_test1")).toHaveLength(5);
    // a key of another workspace: Anthropic answers 404 - kept open while the key may still be put right
    fake.fail.retrieve = apiError("NotFoundError", 404);
    expect(await runner.batchTick()).toBe(0);
    expect(await repo.batch("msgbatch_test1")).toMatchObject({ state: "submitted", error: "NotFoundError:404", not_found_since: NOW.toISOString() });
    now = hours(23);
    expect(await runner.batchTick()).toBe(0);
    expect(await repo.batch("msgbatch_test1")).toMatchObject({ state: "submitted", not_found_since: NOW.toISOString() });
    expect(await repo.batchMessages("msgbatch_test1")).toHaveLength(5);
    // the right key again: Anthropic knows the batch - its 404s are forgotten
    delete fake.fail.retrieve;
    expect(await runner.batchTick()).toBe(0);
    expect(await repo.batch("msgbatch_test1")).toMatchObject({ state: "submitted", not_found_since: null });
    // 404s again, for 24 hours on end (a 5xx between them does not reset the count): given up
    fake.fail.retrieve = apiError("NotFoundError", 404);
    now = hours(24);
    expect(await runner.batchTick()).toBe(0);
    fake.fail.retrieve = apiError("InternalServerError", 502);
    now = hours(30);
    expect(await runner.batchTick()).toBe(0);
    fake.fail.retrieve = apiError("NotFoundError", 404);
    now = hours(48, new Date(NOW.getTime() - 60_000));
    expect(await runner.batchTick()).toBe(0);
    expect(await repo.batch("msgbatch_test1")).toMatchObject({ state: "submitted", not_found_since: hours(24).toISOString() });
    expect(lines.filter((l) => l.includes("gave up"))).toEqual([]);
    now = hours(48);
    expect(await runner.batchTick()).toBe(0);
    expect(await repo.openBatches()).toEqual([]);
    expect(await repo.batch("msgbatch_test1")).toMatchObject({ state: "failed", error: "NotFoundError:404" });
    expect(await repo.batchMessages("msgbatch_test1")).toEqual([]);
    expect(await runner.backfill({ days: 90, by: "test", dryRun: true })).toMatchObject({ count: 5 });
    // results Anthropic cannot find once the batch ended (404), then a passing error: tried again while young, given up
    // after 29 days
    delete fake.fail.retrieve;
    expect(await runner.backfill({ days: 90, by: "test" })).toMatchObject({ batch_id: "msgbatch_test2" });
    const created = now;
    fake.end();
    fake.fail.results = apiError("NotFoundError", 404);
    expect(await runner.batchTick()).toBe(0);
    expect(await repo.batch("msgbatch_test2")).toMatchObject({ state: "ended", error: "NotFoundError:404", not_found_since: created.toISOString() });
    fake.fail.results = apiError("InternalServerError", 503);
    expect(await runner.batchTick()).toBe(0);
    expect((await repo.openBatches()).map((b) => [b.batch_id, b.state, b.error])).toEqual([["msgbatch_test2", "ended", "InternalServerError:503"]]);
    now = new Date(created.getTime() + 30 * 86_400_000);
    fake.fail.results = new Error("no results_url");
    expect(await runner.batchTick()).toBe(0);
    expect(await repo.batch("msgbatch_test2")).toMatchObject({ state: "failed", error: "Error" });
    expect(await repo.batchMessages("msgbatch_test2")).toEqual([]);
    expect(lines.filter((l) => l.includes("gave up"))).toEqual(["stages backfill gave up error=NotFoundError:404 released=5", "stages backfill gave up error=Error released=5"]);
    for (const l of lines) expect(l).not.toMatch(/M-[0-9a-f]/u);
  });

  it("cancel by hand: cancelled at Anthropic while it runs, closed and released; again - nothing; Anthropic out of reach or refusing the key (401 · 403) - nothing changes; one it does not know (404) only after 24 hours; one ended there (409) is closed all the same", async () => {
    await seed();
    const fake = fakeClaude(byText);
    const lines: string[] = [];
    const runner = new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: (l) => lines.push(l), liveHours: 1 });
    const repo = new MessageStageRepository(db);
    await runner.backfill({ days: 90, by: "test" });
    expect(await runner.cancel("msgbatch_nope")).toBeNull();
    fake.fail.cancel = Object.assign(new Error("Connection error."), { name: "APIConnectionError" });
    await expect(runner.cancel("msgbatch_test1")).rejects.toThrow("Connection error.");
    expect(await repo.batch("msgbatch_test1")).toMatchObject({ state: "submitted" });
    expect(await repo.batchMessages("msgbatch_test1")).toHaveLength(5);
    delete fake.fail.cancel;
    expect(await runner.cancel("msgbatch_test1")).toEqual({ state: "canceled", closed: true, released: 5, anthropic: "canceled" });
    expect(fake.canceled).toEqual(["msgbatch_test1"]);
    expect(await repo.batchMessages("msgbatch_test1")).toEqual([]);
    expect(await runner.cancel("msgbatch_test1")).toEqual({ state: "canceled", closed: false, released: 0, anthropic: "not_asked" });
    expect(fake.canceled).toEqual(["msgbatch_test1"]);
    expect(await repo.openBatches()).toEqual([]);
    // the key refused (401) or not allowed (403), a rate limit: Anthropic was not asked - it may still run and bill the
    // batch, so nothing is closed here
    await runner.backfill({ days: 90, by: "test" });
    for (const e of [apiError("AuthenticationError", 401), apiError("PermissionDeniedError", 403), apiError("RateLimitError", 429), apiError("InternalServerError", 500)]) {
      fake.fail.cancel = e;
      await expect(runner.cancel("msgbatch_test2")).rejects.toBe(e);
    }
    expect(await repo.batch("msgbatch_test2")).toMatchObject({ state: "submitted", error: null });
    expect(await repo.batchMessages("msgbatch_test2")).toHaveLength(5);
    // Anthropic does not know the batch (404 - another workspace's key? it may still run and bill there): nothing closed
    // within the 24 hours batchTick waits too, only when the 404 started is kept; past them closed all the same
    const notFound = apiError("NotFoundError", 404);
    fake.fail.cancel = notFound;
    await expect(runner.cancel("msgbatch_test2")).rejects.toBe(notFound);
    expect(await repo.batch("msgbatch_test2")).toMatchObject({ state: "submitted", not_found_since: NOW.toISOString() });
    expect(await repo.batchMessages("msgbatch_test2")).toHaveLength(5);
    const later = (h: number) => new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => new Date(NOW.getTime() + h * 3_600_000), log: (l) => lines.push(l), liveHours: 1 });
    await expect(later(23).cancel("msgbatch_test2")).rejects.toBe(notFound);
    expect(await repo.batch("msgbatch_test2")).toMatchObject({ state: "submitted", not_found_since: NOW.toISOString() });
    expect(await later(24).cancel("msgbatch_test2")).toEqual({ state: "canceled", closed: true, released: 5, anthropic: "refused" });
    expect(await repo.batch("msgbatch_test2")).toMatchObject({ state: "canceled", error: "canceled by hand (Anthropic refused the cancel)" });
    // ended there already (409): the same
    await runner.backfill({ days: 90, by: "test" });
    fake.fail.cancel = apiError("ConflictError", 409);
    expect(await runner.cancel("msgbatch_test3")).toEqual({ state: "canceled", closed: true, released: 5, anthropic: "refused" });
    expect(lines.filter((l) => l.includes("canceled"))).toEqual(["stages backfill canceled released=5", "stages backfill canceled released=5", "stages backfill canceled released=5"]);
  });

  it("a batch closed by hand while its results are imported keeps its state, and the import saves nothing on a message it no longer holds - released, or held by a newer batch", async () => {
    await seed();
    const fake = fakeClaude(byText);
    const lines: string[] = [];
    const runner = new StageRunner(db, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: (l) => lines.push(l), liveHours: 1 });
    const repo = new MessageStageRepository(db);
    // crm stages cancel and a new backfill, run while the service imports the batch (after its first result line)
    const batches = fake.client.beta.messages.batches;
    const results = batches.results;
    let meanwhile: (() => Promise<void>) | null = async () => {
      expect(await runner.cancel("msgbatch_test1")).toEqual({ state: "canceled", closed: true, released: 4, anthropic: "canceled" });
      expect(await runner.backfill({ days: 90, by: "test" })).toMatchObject({ count: 5, batch_id: "msgbatch_test2" });
    };
    batches.results = async (id: string) => {
      const got = await results(id);
      return (async function* () {
        let n = 0;
        for await (const r of got) {
          if (n++ === 1 && meanwhile) {
            const run = meanwhile;
            meanwhile = null;
            await run();
          }
          yield r;
        }
      })();
    };
    expect(await runner.backfill({ days: 90, by: "test" })).toMatchObject({ count: 5, batch_id: "msgbatch_test1" });
    fake.end();
    expect(await runner.batchTick()).toBe(0);
    expect(meanwhile).toBeNull();
    // the canceled batch stays canceled (not imported), its later lines (m1 · m2 · m3) saved nothing: the newer batch holds them
    expect(await repo.batch("msgbatch_test1")).toMatchObject({ state: "canceled", succeeded: 0, imported_at: null });
    expect((await repo.batchMessages("msgbatch_test2")).sort()).toEqual([ids.old!, ids.m1!, ids.m2!, ids.m3!, ids.m4!].sort());
    const rows = await repo.rows([ids.m1!, ids.m2!, ids.m3!]);
    for (const id of [ids.m1!, ids.m2!, ids.m3!]) expect(rows.get(id)).toMatchObject({ claude_stage: null });
    expect(lines.filter((l) => l.includes("imported"))).toEqual([]);
    // the newer batch brings them in
    expect(await runner.batchTick()).toBe(3);
    expect(await repo.batch("msgbatch_test2")).toMatchObject({ state: "imported", succeeded: 3, errored: 1 });
    const after = await repo.rows([ids.m1!, ids.m2!, ids.m3!]);
    expect([ids.m1, ids.m2, ids.m3].map((id) => after.get(id!)?.claude_via)).toEqual(["batch", "batch", "batch"]);
    expect(lines.filter((l) => l.includes("imported"))).toEqual(["stages backfill imported ok=3 failed=1"]);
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

  it("MESSAGE_STAGE applies once per request id for good: a request handled again after a newer correction changes nothing; one of no message leaves no trace", async () => {
    await seed();
    const repo = new MessageStageRepository(db);
    const at = NOW.toISOString();
    expect(await repo.setManual(ids.m4!, 5, "apps-script:kim@example.com", at, "stageReq0001")).toBe(true);
    expect(await repo.setManual(ids.m4!, 7, "apps-script:lee@example.com", at, "stageReq0002")).toBe(true);
    // R1 again (its claim gone stale after a restart): the newer 7 stays
    expect(await repo.setManual(ids.m4!, 5, "apps-script:kim@example.com", at, "stageReq0001")).toBe(true);
    expect((await repo.rows([ids.m4!])).get(ids.m4!)).toMatchObject({ manual_stage: 7, manual_by: "apps-script:lee@example.com" });
    expect(await repo.setManual("M-0000000000000000", 2, "apps-script:kim@example.com", at, "stageReq0003")).toBe(false);
    const kept = await db.query<{ request_id: string; stage: number }>("SELECT request_id, stage FROM crm_message_stage_requests ORDER BY request_id");
    expect(kept.rows).toEqual([{ request_id: "stageReq0001", stage: 5 }, { request_id: "stageReq0002", stage: 7 }]);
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

      // an open batch: its own line (the id, for cancel); readings a batch brought today apart from the cap's count
      await expect(stagesCommand("cancel", {}, {}, never)).rejects.toThrow("stages cancel needs one batch id");
      await expect(stagesCommand("cancel", {}, {}, never, ["msgbatch_1", "msgbatch_2"])).rejects.toThrow("stages cancel needs one batch id");
      await expect(stagesCommand("cancel", {}, {}, never, ["a;b"])).rejects.toThrow("stages cancel needs one batch id");
      const d5 = await own();
      await seed(d5);
      // stagesCommand closes the database it opened: this one stays open across the calls
      const kept: Db = { query: (sql, params) => d5.query(sql, params), exec: (sql) => d5.exec(sql), transaction: (fn) => d5.transaction(fn), close: async () => {} };
      const runner5 = new StageRunner(d5, { classifier: new ClaudeStageClassifier({ client: fake.client }), now: () => NOW, log: () => {}, liveHours: 1 });
      expect(await runner5.backfill({ days: 90, by: "test" })).toMatchObject({ count: 5, batch_id: "msgbatch_test1" });
      log.mockClear();
      expect(await stagesCommand("status", { brief: true }, {}, deps(kept))).toBe(0);
      expect(log.mock.calls.map((c) => c[0])).toEqual([
        "단계 분류: 켜짐 · Claude 0건 (오늘 0 / 상한 1500) · 담당자 0건 (Claude 와 다름 0) · 기다림 0 · 실패 0 · 일괄 진행 1",
        "  일괄 msgbatch_test1 · 5건 · 처리 중 · 보냄 10-24 12:00 — 그만두기: sudo g9crm stages cancel msgbatch_test1",
      ]);
      // Anthropic does not know it (404 - the key?): said on its line, with when it began
      fake.fail.retrieve = apiError("NotFoundError", 404);
      await runner5.batchTick();
      delete fake.fail.retrieve;
      log.mockClear();
      expect(await stagesCommand("status", { brief: true }, {}, deps(kept))).toBe(0);
      expect(log.mock.calls.map((c) => c[0])[1]).toBe("  일괄 msgbatch_test1 · 5건 · 처리 중 · 보냄 10-24 12:00 · Anthropic 이 모름(10-24 12:00부터 — 24시간 계속되면 실패로 닫음, 키 확인: sudo g9crm cred set anthropic) — 그만두기: sudo g9crm stages cancel msgbatch_test1");
      fake.end();
      await runner5.batchTick();
      log.mockClear();
      expect(await stagesCommand("status", { brief: true }, {}, deps(kept))).toBe(0);
      expect(log.mock.calls.map((c) => c[0])).toEqual(["단계 분류: 켜짐 · Claude 3건 (오늘 0 / 상한 1500 · 일괄 받음 3) · 담당자 0건 (Claude 와 다름 0) · 기다림 1 · 실패 1 · 일괄 진행 0"]); // m4 (not returned) is the live reader's
      // cancel: the two left (the errored line and the one not returned) in a new batch, given up by hand
      expect(await runner5.backfill({ days: 90, by: "test" })).toMatchObject({ count: 2, batch_id: "msgbatch_test2" });
      // the key refused: exit 1, the error class only, nothing closed
      fake.fail.cancel = apiError("AuthenticationError", 401);
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(await stagesCommand("cancel", {}, {}, deps(kept), ["msgbatch_test2"])).toBe(1);
        expect(err.mock.calls.map((c) => c[0])).toEqual(["crm: 일괄 msgbatch_test2 을(를) 취소하지 못했습니다(AuthenticationError:401) — 바꾼 것 없음(Anthropic 에서는 계속 처리될 수 있음): 회사 Claude 키를 확인한 뒤(sudo g9crm cred set anthropic) 다시 하세요"]);
      } finally {
        err.mockRestore();
      }
      delete fake.fail.cancel;
      expect(await new MessageStageRepository(d5).batch("msgbatch_test2")).toMatchObject({ state: "submitted" });
      log.mockClear();
      expect(await stagesCommand("cancel", {}, {}, deps(kept), ["msgbatch_test2"])).toBe(0);
      expect(log.mock.calls.map((c) => c[0])).toEqual(["stages backfill canceled released=2", JSON.stringify({ batch_id: "msgbatch_test2", state: "canceled", closed: true, released: 2, anthropic: "canceled" })]);
      await expect(stagesCommand("cancel", {}, {}, deps(kept), ["msgbatch_zzz"])).rejects.toThrow("일괄 msgbatch_zzz 이(가) 없습니다");
      await d5.close();
    } finally {
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("crm stages cancel <batch_id> on the command line (main): the batch id reaches the command - a batch ended at Anthropic, not yet imported, is closed without asking it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-stages-main-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    // the classifier takes the pinned company key from the process's environment (no other Anthropic setting)
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-stage-cli");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
    vi.stubEnv("ANTHROPIC_BASE_URL", "");
    try {
      expect(await main(["--pglite", dir, "llm-pin", "--save"], { ANTHROPIC_API_KEY: "sk-ant-stage-cli" })).toBe(0);
      const d = await openPglite(dir);
      await seed(d);
      const repo = new MessageStageRepository(d);
      expect(await repo.addBatch({ batch_id: "msgbatch_cli1", created_at: NOW.toISOString(), created_by: "test", model: "claude-opus-5-5", ids: [ids.old!, ids.m1!] })).toBe(2);
      expect(await repo.updateBatch("msgbatch_cli1", { state: "ended" })).toBe(true);
      await d.close();
      log.mockClear();
      expect(await main(["--pglite", dir, "stages", "cancel", "msgbatch_cli1"], {})).toBe(0);
      expect(log.mock.calls.map((c) => c[0])).toContain(JSON.stringify({ batch_id: "msgbatch_cli1", state: "canceled", closed: true, released: 2, anthropic: "not_asked" }));
      err.mockClear();
      expect(await main(["--pglite", dir, "stages", "cancel"], {})).toBe(2);
      expect(err.mock.calls.map((c) => String(c[0])).join("\n")).toContain("stages cancel needs one batch id");
      const d2 = await openPglite(dir);
      try {
        expect(await new MessageStageRepository(d2).batch("msgbatch_cli1")).toMatchObject({ state: "canceled", error: "canceled by hand" });
        expect(await new MessageStageRepository(d2).batchMessages("msgbatch_cli1")).toEqual([]);
      } finally {
        await d2.close();
      }
    } finally {
      vi.unstubAllEnvs();
      log.mockRestore();
      err.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
