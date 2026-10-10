/**
 * Claude classification of one customer message - the log screen's "Claude 재분류" action (impl-decisions
 * R6 source "claude").
 *
 * Off unless use_llm and the pinned key fingerprint are configured. Runs only on the pinned company
 * account (parser/claude.ts pinnedClient) and sends only the redacted copy of the text
 * (dataset.ts redactForLabeling: personal-data patterns, long digit runs, the customer's name words);
 * attachments are never sent. The model quotes its evidence; each quote is located in the original
 * text, and a quote that is not found there (e.g. one spanning a redaction) is dropped.
 */
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { pinnedClient, type MessagesParseClient } from "../parser/claude.js";
import type { EvidenceSpan, LabelHit } from "./classify.js";
import { redactForLabeling } from "./dataset.js";
import { FILE_OBJECTS, FILE_PARTS, MESSAGE_LABELS, OPT_OUT_SCOPES, PRICE_TOPICS, TRANSFER_KINDS, type MessageLabel } from "./taxonomy.js";

/** Structured-output schema the model fills in. */
export const MessageLabelExtraction = z.object({
  labels: z.array(
    z.object({
      label: z.enum(MESSAGE_LABELS),
      confidence: z.number().describe("0 to 1"),
      evidence: z.array(z.string()).describe("Exact quotes from the message that show this label"),
      objects: z.array(z.enum(FILE_OBJECTS)).describe("file.photo / file.video only: what the photo or video should show"),
      parts: z.array(z.enum(FILE_PARTS)).describe("file.photo / file.video with object part: the parts named"),
      transfer: z.enum(TRANSFER_KINDS).nullable().describe("fund.transfer only"),
      topic: z.enum(PRICE_TOPICS).nullable().describe("inquiry.price only: price of the vehicle or of shipping"),
      opt_out_scope: z.enum(OPT_OUT_SCOPES).nullable().describe("other.opt_out only"),
    }),
  ),
});
export type MessageLabelExtraction = z.infer<typeof MessageLabelExtraction>;

export const MESSAGE_SYSTEM_PROMPT = `You label one customer message sent to a Korean used-vehicle exporter (WhatsApp; any language).
Return every label that applies (a message can have several), each with exact quotes from the message as evidence:
- inquiry.stock: asks whether a vehicle is available; inquiry.price: asks a price (topic vehicle or shipping). "How much km" is not a price question.
- file.photo / file.video: asks us to send photos or videos of a vehicle; objects engine, exterior, interior, or part (then name the parts).
  A photo of a document or payment is that document or payment; a video call is no file. Photos the customer sends or thanks for are no request.
- doc.contract, doc.registration (car registration certificate), doc.deregistration (말소증), doc.export_declaration (수출신고필증): asks for that document.
- fund.transfer: says a payment was made (notice) or sends its proof (proof).
- other.greeting / other.thanks: only when the message has no other content; other.opt_out: asks to stop messages (scope all or marketing).
- other.unknown: nothing above applies.
Bracketed tokens such as [PHONE] or [NAME] replace personal data; never quote them. Never guess beyond the text.`;

export class MessageLabelError extends Error {
  override name = "MessageLabelError";
}

/** What the admin screen needs: labels for one message text. */
export interface ClaudeMessageLabeler {
  /** `names`: the customer's name words, removed from the copy that is sent. */
  classify(text: string, names: readonly string[]): Promise<LabelHit[]>;
}

export interface ClaudeMessageClassifierOptions {
  /** From the CRM configuration (llm_model). */
  model: string;
  client?: MessagesParseClient;
  apiKeySha256?: string | null;
  apiKeyEnv?: string;
}

/** The first occurrence of `quote` in `text` (exact, else ignoring case) as an evidence span. */
function locate(text: string, quote: string): EvidenceSpan | null {
  const q = quote.trim();
  if (!q) return null;
  let start = text.indexOf(q);
  // the case-folded search only where folding keeps every offset (one UTF-16 unit stays one)
  if (start < 0 && text.toLowerCase().length === text.length && q.toLowerCase().length === q.length) start = text.toLowerCase().indexOf(q.toLowerCase());
  if (start < 0) return null;
  return { where: "text", start, end: start + q.length, text: text.slice(start, start + q.length) };
}

/** The model's labels as stored hits: one per label, confidence clamped, evidence located in the original text. */
export function hitsFromExtraction(extraction: MessageLabelExtraction, text: string): LabelHit[] {
  const seen = new Set<MessageLabel>();
  const hits: LabelHit[] = [];
  for (const l of extraction.labels) {
    if (seen.has(l.label)) continue;
    seen.add(l.label);
    const confidence = Math.round(Math.min(1, Math.max(0, Number.isFinite(l.confidence) ? l.confidence : 0)) * 100) / 100;
    const file = l.label === "file.photo" || l.label === "file.video";
    const objects = file ? [...new Set([...l.objects, ...(l.parts.length ? (["part"] as const) : [])])] : [];
    hits.push({
      label: l.label,
      confidence,
      source: "claude",
      sources: { claude: confidence },
      evidence: l.evidence.map((q) => locate(text, q)).filter((e): e is EvidenceSpan => e !== null),
      ...(objects.length ? { objects } : {}),
      ...(file && l.parts.length ? { parts: [...new Set(l.parts)] } : {}),
      ...(l.label === "fund.transfer" && l.transfer ? { transfer: l.transfer } : {}),
      ...(l.label === "inquiry.price" && l.topic ? { topic: l.topic } : {}),
      ...(l.label === "other.opt_out" ? { opt_out_scope: l.opt_out_scope ?? "all" } : {}),
    });
  }
  if (hits.length > 1) return hits.filter((h) => h.label !== "other.unknown");
  return hits.length ? hits : [{ label: "other.unknown", confidence: 0.5, source: "claude", sources: { claude: 0.5 }, evidence: [] }];
}

export class ClaudeMessageClassifier implements ClaudeMessageLabeler {
  readonly model: string;
  private readonly client: MessagesParseClient;

  constructor(opts: ClaudeMessageClassifierOptions) {
    this.model = opts.model;
    this.client = opts.client ?? (pinnedClient(opts.apiKeySha256, { apiKeyEnv: opts.apiKeyEnv }) as unknown as MessagesParseClient);
  }

  async classify(text: string, names: readonly string[]): Promise<LabelHit[]> {
    const outgoing = redactForLabeling(text, names); // only this copy leaves the CRM
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 4096,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // re-run on Anthropic's recommended model if a safety classifier declines
      output_config: { effort: "low", format: betaZodOutputFormat(MessageLabelExtraction) },
      system: MESSAGE_SYSTEM_PROMPT,
      messages: [{ role: "user", content: outgoing }],
    });
    if (response.stop_reason === "refusal") throw new MessageLabelError(`model declined to label the message (${response.stop_details?.category ?? null})`);
    if (response.parsed_output === null || response.parsed_output === undefined) throw new MessageLabelError("no structured output returned");
    return hitsFromExtraction(MessageLabelExtraction.parse(response.parsed_output), text);
  }
}
