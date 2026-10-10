/**
 * Claude inquiry parser (port of crm_agent/llm.py ClaudeInquiryParser, PRD FR-2.1, Q3).
 *
 * Pinned to the company's account: it only runs with the API key whose SHA-256
 * fingerprint is configured (llm_api_key_sha256), refuses other bearer credentials
 * and other endpoints, and sends only the PII-redacted copy of the text.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { Inquiry } from "@crm/contracts";
import { z } from "zod";
import { redactPii } from "../privacy.js";
import { newId, type ParseOptions } from "./rules.js";

export const DEFAULT_LLM_MODEL = "claude-opus-5-5";
export const ANTHROPIC_API_BASE = "https://api.anthropic.com";

export class InquiryParseError extends Error {
  override name = "InquiryParseError";
}

/** The Claude client would not run on the pinned company account. */
export class AccountPinError extends Error {
  override name = "AccountPinError";
}

/** Fingerprint stored in config instead of the key: `sha256:<hex>`. */
export function keyFingerprint(apiKey: string): string {
  return "sha256:" + createHash("sha256").update(apiKey, "utf8").digest("hex");
}

function normaliseFingerprint(value: string): string {
  const v = value.trim().toLowerCase();
  return v.startsWith("sha256:") ? v : "sha256:" + v;
}

function sameFingerprint(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface PinOptions {
  apiKeyEnv?: string;
  env?: NodeJS.ProcessEnv;
  /** For tests: the fetch implementation the client uses. */
  fetch?: typeof fetch;
}

/**
 * Anthropic client bound to the one pinned API key (PRD Q3), or AccountPinError.
 * The key is passed explicitly and every other credential source is switched off,
 * so requests authenticate with that key and go to the Anthropic API only.
 */
export function pinnedClient(expectedFingerprint: string | null | undefined, opts: PinOptions = {}): Anthropic {
  const env = opts.env ?? process.env;
  const keyEnv = opts.apiKeyEnv ?? "ANTHROPIC_API_KEY";
  if (!expectedFingerprint) throw new AccountPinError("no pinned key fingerprint configured (llm_api_key_sha256); Claude parsing stays off");
  const key = env[keyEnv];
  if (!key) throw new AccountPinError(`${keyEnv} is not set`);
  if (!sameFingerprint(keyFingerprint(key), normaliseFingerprint(expectedFingerprint))) {
    throw new AccountPinError(`${keyEnv} is not the pinned account key`);
  }
  if (env.ANTHROPIC_AUTH_TOKEN) throw new AccountPinError("ANTHROPIC_AUTH_TOKEN is set; only the pinned API key may authenticate");
  const baseUrl = env.ANTHROPIC_BASE_URL;
  if (baseUrl && baseUrl.replace(/\/+$/, "") !== ANTHROPIC_API_BASE) {
    throw new AccountPinError("ANTHROPIC_BASE_URL points away from the Anthropic API");
  }
  return new Anthropic({
    apiKey: key,
    authToken: null,
    credentials: null,
    config: null,
    baseURL: ANTHROPIC_API_BASE,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}

/** Structured-output schema the model fills in. */
export const InquiryExtraction = z.object({
  makes: z.array(z.string()).describe("Lower-case English make names, e.g. hyundai, kia, genesis"),
  models: z.array(z.string()).describe("Lower-case English model names, e.g. sorento, santa fe"),
  year_min: z.number().int().nullable(),
  year_max: z.number().int().nullable(),
  budget_min: z.number().nullable().describe("In the stated currency; 1만원 = 10000 KRW"),
  budget_max: z.number().nullable(),
  currency: z.string().nullable().describe("ISO code: KRW or USD"),
  mileage_max_km: z.number().nullable().describe("Kilometres; 10만km = 100000"),
  fuels: z.array(z.string()).describe("gasoline | diesel | hybrid | electric | lpg"),
  transmissions: z.array(z.string()).describe("auto | manual"),
  body_types: z.array(z.string()).describe("sedan | suv | van | truck | hatchback | coupe"),
  quantity: z.number().int().nullable(),
  destination_country: z.string().nullable(),
});
export type InquiryExtraction = z.infer<typeof InquiryExtraction>;

export const SYSTEM_PROMPT = `You extract structured purchase inquiries for a Korean used-vehicle exporter that sources cars from auto auctions.
Read the customer's message (Korean or English) and fill the schema.
Normalise: make/model names to lower-case English (현대->hyundai, 기아->kia, 쏘렌토->sorento), fuels to gasoline/diesel/hybrid/electric/lpg,
body types to sedan/suv/van/truck/hatchback/coupe, transmissions to auto/manual.
Money: convert 만원 to KRW (2000만원 = 20000000 KRW) and set currency; dollars -> USD. A single stated budget is the maximum.
Mileage: convert to kilometres (10만km = 100000). Leave anything not stated empty or null; never guess.`;

/** The slice of the SDK the parser uses, so tests can pass a fake. */
export interface MessagesParseClient {
  beta: {
    messages: {
      parse(params: Record<string, unknown>): PromiseLike<{
        stop_reason: string | null;
        stop_details?: { category?: string | null } | null;
        parsed_output: unknown;
      }>;
    };
  };
}

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
}

export interface ClaudeParserOptions {
  model?: string;
  client?: MessagesParseClient;
  apiKeySha256?: string | null;
  apiKeyEnv?: string;
  logger?: Logger;
}

export class ClaudeInquiryParser {
  readonly model: string;
  private readonly client: MessagesParseClient;
  private readonly logger: Logger;

  constructor(opts: ClaudeParserOptions = {}) {
    this.model = opts.model ?? DEFAULT_LLM_MODEL;
    this.logger = opts.logger ?? console;
    this.client = opts.client ?? (pinnedClient(opts.apiKeySha256, { apiKeyEnv: opts.apiKeyEnv }) as unknown as MessagesParseClient);
  }

  async parse(text: string, customerId: string, opts: ParseOptions = {}): Promise<Inquiry> {
    const outgoing = redactPii(text); // only the redacted copy leaves the CRM; the Inquiry keeps the original
    const total = Object.values(outgoing.counts).reduce((a, b) => a + b, 0);
    if (total) this.logger.info(`redacted personal data before Claude parsing: ${JSON.stringify(outgoing.counts)}`);
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 4096,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // re-run on Anthropic's recommended model if a safety classifier declines
      output_config: { effort: "low", format: betaZodOutputFormat(InquiryExtraction) },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: outgoing.text }],
    });
    if (response.stop_reason === "refusal") {
      throw new InquiryParseError(`model declined to parse the inquiry (${response.stop_details?.category ?? null})`);
    }
    if (response.parsed_output === null || response.parsed_output === undefined) throw new InquiryParseError("no structured output returned");
    const p = InquiryExtraction.parse(response.parsed_output);
    const data: Record<string, unknown> = {
      inquiry_id: opts.inquiry_id ?? newId("Q"),
      customer_id: customerId,
      created_at: opts.now ?? new Date().toISOString(),
      text,
      source: "llm",
      makes: p.makes.map((m) => m.toLowerCase()),
      models: p.models.map((m) => m.toLowerCase()),
      year_min: p.year_min,
      year_max: p.year_max,
      budget_min: p.budget_min,
      budget_max: p.budget_max,
      currency: (p.currency || opts.currency || "KRW").toUpperCase(),
      mileage_max: p.mileage_max_km,
      fuels: p.fuels.map((f) => f.toLowerCase()),
      transmissions: p.transmissions.map((t) => t.toLowerCase()),
      body_types: p.body_types.map((b) => b.toLowerCase()),
      quantity: p.quantity || 1,
      destination_country: p.destination_country,
    };
    for (const [k, v] of Object.entries(opts.overrides ?? {})) if (v !== null && v !== undefined) data[k] = v;
    return Inquiry.parse(data);
  }
}
