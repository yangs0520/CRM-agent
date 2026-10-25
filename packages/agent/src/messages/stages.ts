/**
 * Message stages (kit 0.12.6, owner 2026-10-25): the deal stage (storage/deals.ts DEAL_STAGES, 1-13 - 인쿼리 · 계약 · 물류)
 * each conversation message belongs to, read by Claude from the message and the messages before it - "Claude API 적용
 * 대화 내역 별 단계 속성 값 자동 분류 > 분류 모델 사전 학습 데이터 생성". The owner chose Claude Opus 5.5 at low effort; new
 * messages are read as they come (messages/stage-runner.ts), past ones through the Message Batches API (half price).
 * The readings and staff's corrections (MESSAGE_STAGE) are the training data of a classifier of our own later (crm
 * stages export) - nothing moves a deal by itself (owner: "모두 제안"; ERP-only automatic moves are planned once the
 * data has grown).
 *
 * Privacy as the other Claude calls (parser/claude.ts, messages/claude.ts): only the pinned company account, only the
 * redacted copy of each text (dataset.ts redactForLabeling - personal-data patterns, long digit runs, the customer's
 * names), never attachments (a photo is "(사진)"), never a customer id, a name or a number of the CRM - a batch request's
 * custom_id is a hash of the message id (batchCustomId), not the id. The model quotes its evidence from the target
 * message; a quote not found in the redacted text is dropped.
 */
import { createHash } from "node:crypto";
import { AnthropicError, APIError } from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { DEFAULT_LLM_MODEL, pinnedClient, type MessagesParseClient } from "../parser/claude.js";
import { DEAL_STAGES } from "../storage/deals.js";
import { redactForLabeling } from "./dataset.js";

/** The owner's choice (2026-10-25): Claude Opus 5.5 at low effort. */
export const STAGE_MODEL = DEFAULT_LLM_MODEL;
export const STAGE_EFFORT = "low";
/** Messages before the target that go with it (the same customer, newest last). */
export const STAGE_CONTEXT = 8;
/** Only messages of the last 14 days before the target are context. */
export const STAGE_CONTEXT_DAYS = 14;
/** Characters of one message in the prompt (a longer one is cut, marked "…"). */
export const STAGE_TEXT_MAX = 600;
/** Evidence quotes kept (each at most 120 characters). */
export const STAGE_EVIDENCE_MAX = 3;
/** 0 = the message is about no sale at all. */
export const NO_STAGE = 0;
export const STAGE_MAX = DEAL_STAGES.length;
/** Live calls only: the Batches API rejects `fallbacks` (and needs no beta header). */
const BETAS = ["server-side-fallback-2026-07-01"];

/** Structured-output schema the model fills in. */
export const MessageStageExtraction = z.object({
  stage: z.number().int().describe("1-13: the deal stage of the conversation at the target message; 0: nothing about a sale"),
  confidence: z.number().describe("0 to 1"),
  evidence: z.array(z.string()).describe("Exact quotes from the TARGET message that show the stage (none when only the earlier messages tell)"),
});
export type MessageStageExtraction = z.infer<typeof MessageStageExtraction>;

export const STAGE_SYSTEM_PROMPT = `You read one message of a conversation between G9, a Korean used-vehicle exporter, and a customer abroad (WhatsApp or Telegram; any language), and say which stage of the sale the conversation is in when that message is written. One deal is one sale; its stages:
1 inquiry - the customer asks for a vehicle (make, model, year, budget, stock, price) or starts a new request.
2 searching - G9 is looking for vehicles for the request: follow-ups while waiting ("any news?"), G9 saying it is checking auctions.
3 proposal - G9 offers concrete vehicles (lists, photos, prices, links) and the customer reacts: choosing, asking details, photos or videos of an offered car, bargaining over it.
4 contract request - the customer decides to buy and asks for the contract, the invoice or how to pay.
5 PI sent - G9 sends the proforma invoice or the contract draft or its bank details; questions about the PI.
6 fund transfer - the customer says they paid or sends a payment proof (TT or SWIFT copy) before G9 confirms it.
7 transfer confirmed - G9 confirms a payment arrived (deposit).
8 contract signed - the contract is signed or confirmed by both sides.
9 full payment - the balance or final payment is made or confirmed.
10 stock-in - the vehicle arrives at G9's yard.
11 awaiting shipment - waiting for the vessel or container: booking, loading schedule, port.
12 release - the vehicle is shipped or released: B/L, vessel, ETA, tracking.
13 documents - the export declaration, the deregistration certificate or shipping documents are asked for or sent.
0 none - nothing about a sale (spam, a wrong number, an unrelated personal chat).
Rules: the earlier messages are there only to understand the target message. Answer the stage of the deal at the target message: a greeting, "ok" or "thanks" gets the stage the conversation is in, not 0. A request for another vehicle during a later stage is 1. Quote evidence only from the target message, exactly. Bracketed tokens such as [PHONE] or [NAME] replace personal data; never quote them. Never guess beyond the text. confidence: how sure you are, 0 to 1.`;

export class MessageStageError extends Error {
  override name = "MessageStageError";
  /**
   * @param billed the API answered - and billed the call - but gave no usable reading (a refusal, no structured output,
   *   an answer cut off or off the schema): the daily cap counts it and it is not tried again
   */
  constructor(
    message: string,
    readonly billed = false,
  ) {
    super(message);
  }
}

/** The SDK parses the structured output itself: an answer cut off (max_tokens) or not JSON throws there, after the call was billed. */
const unparsedAnswer = (err: unknown): boolean =>
  err instanceof AnthropicError && !(err instanceof APIError) && /^Failed to parse structured output/u.test(err.message);

/** One message as the prompt shows it. */
export interface StageLine {
  /** in = the customer; out / echo = G9 (the CRM's message, or staff's from the phone app). */
  direction: string;
  sent_at: string;
  /** The stored text (original - redacted here before it leaves); null for a message without text. */
  text: string | null;
  /** The message type (text, image, video, document, audio, sticker, location …). */
  type: string;
}

export interface StageInput {
  target: StageLine;
  /** Earlier messages of the same customer, oldest first (at most STAGE_CONTEXT). */
  before: StageLine[];
  /** The customer's name words, masked in every text that is sent. */
  names: readonly string[];
}

export interface StageReading {
  /** 0-13 (0 = none). */
  stage: number;
  confidence: number;
  /** Quotes found in the target message's redacted text. */
  evidence: string[];
}

const MEDIA: Readonly<Record<string, string>> = {
  image: "(사진)", photo: "(사진)", video: "(동영상)", document: "(문서)", audio: "(음성)", voice: "(음성)", sticker: "(스티커)",
  location: "(위치)", contacts: "(연락처)", reaction: "(반응)",
};
const kst = (iso: string): string => {
  const d = new Date(Date.parse(iso) + 9 * 3_600_000);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(5, 16).replace("T", " ");
};
const cut = (s: string): string => ([...s].length > STAGE_TEXT_MAX ? [...s].slice(0, STAGE_TEXT_MAX).join("") + "…" : s);

/** A message's text as it may leave the CRM: redacted and cut; a message without text is its kind ("(사진)"). */
export function stageText(line: StageLine, names: readonly string[]): string {
  const t = (line.text ?? "").trim();
  if (!t) return MEDIA[line.type] ?? `(${line.type || "내용 없음"})`;
  const red = cut(redactForLabeling(t, names).replace(/\s+/gu, " ").trim());
  const kind = line.type !== "text" && MEDIA[line.type] ? `${MEDIA[line.type]} ` : "";
  return kind + red;
}

const who = (direction: string): string => (direction === "in" ? "customer" : "G9");

/** The user turn: the earlier messages, then the target - redacted, with who wrote each and when (KST). */
export function stagePrompt(input: StageInput): string {
  const line = (l: StageLine) => `[${who(l.direction)} ${kst(l.sent_at)}] ${stageText(l, input.names)}`;
  const before = input.before.length ? input.before.map(line).join("\n") : "(none)";
  return `Earlier messages (oldest first):\n${before}\n\nTarget message:\n${line(input.target)}`;
}

/** The model's answer as stored: the stage clamped to 0-13 (anything else is none), confidence 0-1, quotes found in the target. */
export function readingFromExtraction(x: MessageStageExtraction, input: StageInput): StageReading {
  const stage = Number.isInteger(x.stage) && x.stage >= 0 && x.stage <= STAGE_MAX ? x.stage : NO_STAGE;
  const confidence = Math.round(Math.min(1, Math.max(0, Number.isFinite(x.confidence) ? x.confidence : 0)) * 100) / 100;
  const sent = stageText(input.target, input.names);
  const evidence = [...new Set(x.evidence.map((q) => q.trim()).filter((q) => q.length > 0 && q.length <= 120 && sent.includes(q) && !/\[[A-Z_]+\]/u.test(q)))].slice(0, STAGE_EVIDENCE_MAX);
  return { stage, confidence, evidence };
}

/**
 * The request body of one reading. A live call (`live`) adds `fallbacks: "default"` - re-run on Anthropic's
 * recommended model if a safety classifier declines; a batch request cannot carry it (the Batches API rejects the
 * field), so a refusal in a backfill is final.
 */
export function stageRequest(input: StageInput, model: string = STAGE_MODEL, opts: { live?: boolean } = {}): Record<string, unknown> {
  return {
    model,
    max_tokens: 4096,
    ...(opts.live ? { fallbacks: "default" } : {}),
    output_config: { effort: STAGE_EFFORT, format: betaZodOutputFormat(MessageStageExtraction) },
    system: [{ type: "text", text: STAGE_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: stagePrompt(input) }],
  };
}

/** What the batch backfill needs of the client (the SDK's beta.messages.batches). */
export interface StageBatchClient {
  beta: {
    messages: {
      batches: {
        create(params: { requests: Array<{ custom_id: string; params: Record<string, unknown> }>; betas?: string[] }): PromiseLike<{ id: string; processing_status: string }>;
        retrieve(id: string, params?: { betas?: string[] }): PromiseLike<{ id: string; processing_status: string; ended_at?: string | null; request_counts?: Record<string, number> }>;
        results(id: string, params?: { betas?: string[] }): PromiseLike<AsyncIterable<StageBatchResult>>;
        cancel?(id: string, params?: { betas?: string[] }): PromiseLike<unknown>;
      };
    };
  };
}

/** One line of a batch's results (only what is read). */
export interface StageBatchResult {
  custom_id: string;
  result: { type: string; message?: { stop_reason?: string | null; content?: Array<{ type: string; text?: string }> } | null };
}

export interface ClaudeStageClassifierOptions {
  model?: string;
  client?: MessagesParseClient & Partial<StageBatchClient>;
  apiKeySha256?: string | null;
  apiKeyEnv?: string;
}

/** Claude reads the stage of one message (live), or many through a batch. */
export class ClaudeStageClassifier {
  readonly model: string;
  readonly client: MessagesParseClient & Partial<StageBatchClient>;

  constructor(opts: ClaudeStageClassifierOptions = {}) {
    this.model = opts.model ?? STAGE_MODEL;
    this.client = opts.client ?? (pinnedClient(opts.apiKeySha256, { apiKeyEnv: opts.apiKeyEnv }) as unknown as MessagesParseClient & StageBatchClient);
  }

  /** One live reading. An answer without a reading throws MessageStageError with `billed`; an HTTP or network error as is. */
  async classify(input: StageInput): Promise<StageReading> {
    let response: Awaited<ReturnType<MessagesParseClient["beta"]["messages"]["parse"]>>;
    try {
      response = await this.client.beta.messages.parse({ ...stageRequest(input, this.model, { live: true }), betas: BETAS });
    } catch (err) {
      if (unparsedAnswer(err)) throw new MessageStageError("structured output could not be parsed", true);
      throw err;
    }
    if (response.stop_reason === "refusal") throw new MessageStageError(`model declined (${response.stop_details?.category ?? null})`, true);
    if (response.parsed_output === null || response.parsed_output === undefined) throw new MessageStageError("no structured output returned", true);
    const x = MessageStageExtraction.safeParse(response.parsed_output);
    if (!x.success) throw new MessageStageError("structured output off the schema", true);
    return readingFromExtraction(x.data, input);
  }

  private batches(): StageBatchClient["beta"]["messages"]["batches"] {
    const b = this.client.beta.messages as Partial<StageBatchClient["beta"]["messages"]>;
    if (!b.batches) throw new MessageStageError("this client has no Message Batches API");
    return b.batches;
  }

  /** Submit one batch: `custom_id` = batchCustomId(the message id) - never the CRM's id. Returns the batch id. */
  async submit(items: ReadonlyArray<{ id: string; input: StageInput }>): Promise<string> {
    const requests = items.map(({ id, input }) => ({ custom_id: batchCustomId(id), params: stageRequest(input, this.model) }));
    const b = await this.batches().create({ requests });
    return b.id;
  }

  /** Cancel a batch Anthropic still runs (requests already run stay billed). */
  async cancel(batchId: string): Promise<void> {
    const b = this.batches();
    if (!b.cancel) throw new MessageStageError("this client cannot cancel a batch");
    await b.cancel(batchId);
  }

  async status(batchId: string): Promise<{ state: string; ended_at: string | null }> {
    const b = await this.batches().retrieve(batchId);
    return { state: b.processing_status, ended_at: b.ended_at ?? null };
  }

  /**
   * The results of an ended batch: per message id (of `inputs`) a reading, or why there is none. A custom id is the hash
   * of one of the ids; the id itself is taken too (a batch submitted by kit 0.12.6 before the hash). Any other is skipped.
   */
  async *results(batchId: string, inputs: ReadonlyMap<string, StageInput>): AsyncGenerator<{ id: string; reading: StageReading | null; error: string | null }> {
    const byKey = new Map([...inputs.keys()].map((id) => [batchCustomId(id), id]));
    for await (const r of await this.batches().results(batchId)) {
      const id = byKey.get(r.custom_id) ?? (inputs.has(r.custom_id) ? r.custom_id : undefined);
      if (id === undefined) continue;
      yield { id, ...batchReading(r, inputs.get(id)!) };
    }
  }
}

/**
 * A batch line that Anthropic billed without a reading - a refusal (a batch has no server-side fallback) or an answer off
 * the schema: final, never asked again. Errored, expired or canceled lines are not billed and are asked again.
 */
export const billedBatchError = (error: string | null): boolean => error === "refusal" || error === "malformed";

/** One batch result as a reading (succeeded with a schema-valid answer), else the reason (Korean-free token for the log). */
export function batchReading(r: StageBatchResult, input: StageInput): { reading: StageReading | null; error: string | null } {
  if (r.result.type !== "succeeded" || !r.result.message) return { reading: null, error: r.result.type || "errored" };
  if (r.result.message.stop_reason === "refusal") return { reading: null, error: "refusal" };
  const text = (r.result.message.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
  try {
    return { reading: readingFromExtraction(MessageStageExtraction.parse(JSON.parse(text)), input), error: null };
  } catch {
    return { reading: null, error: "malformed" };
  }
}

/**
 * A batch request's custom_id: a hash of the message id (40 hex characters - within the API's 1-64 of A-Z a-z 0-9 _ -),
 * so Anthropic never holds the CRM's ids; results() maps it back.
 */
export const batchCustomId = (messageId: string): string => createHash("sha256").update(`stage:${messageId}`).digest("hex").slice(0, 40);
