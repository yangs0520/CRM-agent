/**
 * Claude inquiry parser (PRD FR-2.1, Q3).
 *
 * Pinned to the company's account: it only runs with the API key whose SHA-256
 * fingerprint is configured (llm_api_key_sha256), refuses other bearer credentials
 * and other endpoints, and sends only the redacted copy of the text: personal-data
 * patterns (redactPii) and the customer's own names (ParseOptions.names, masked as
 * the screens and exports mask them). Long digit runs stay: they are years and
 * amounts here ("2018 2019 2020", "150 000 000").
 */
import { createHash, timingSafeEqual } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { ACCIDENT_POLICIES, ColorGroup, Inquiry, Need } from "@crm/contracts";
import { z } from "zod";
import { redactPii } from "../privacy.js";
import { escapeRegExp } from "../pyre.js";
import { OPTION_CODES } from "./aliases.js";
import { generationReading, matchModels, newId, type ParseOptions } from "./rules.js";

const HANGUL_WORD = /^\p{Script=Hangul}+$/u;
const CYRILLIC_WORD = /^\p{Script=Cyrillic}+$/u;
const ARABIC_WORD = /^\p{Script=Arabic}+$/u;

/**
 * Where a name word stands in text, with what its script attaches: Korean particles and endings after it (김철수입니다),
 * a Russian case ending in place of a final vowel (Ивану), an Arabic conjunction, preposition or article in front
 * (ومحمد; kept). The same rule as messages/dataset.ts redactForLabeling (a test pins the two together).
 */
function namePattern(w: string): { re: RegExp; keepPrefix: boolean } {
  const START = String.raw`(?<![\p{L}\p{N}])`;
  const END = String.raw`(?![\p{L}\p{N}])`;
  if (HANGUL_WORD.test(w)) return { re: new RegExp(`${START}${escapeRegExp(w)}`, "gu"), keepPrefix: false };
  if (CYRILLIC_WORD.test(w)) {
    const stem = w.length >= 4 && /[аяйьоеыиу]$/iu.test(w) ? w.slice(0, -1) : w;
    return { re: new RegExp(`${START}${escapeRegExp(stem)}\\p{Script=Cyrillic}{0,3}${END}`, "giu"), keepPrefix: false };
  }
  if (ARABIC_WORD.test(w)) return { re: new RegExp(`${START}([وفبلك]?(?:ال)?)${escapeRegExp(w)}${END}`, "gu"), keepPrefix: true };
  return { re: new RegExp(`${START}${escapeRegExp(w)}${END}`, "giu"), keepPrefix: false };
}

/**
 * `text` with the words of the customer's names replaced by [NAME] (words of 2+ characters, longest first), as
 * redactForLabeling masks them - without its other steps, so the years and amounts the parser must read survive.
 * Returns the text and how many words were masked.
 */
export function maskNameWords(text: string, names: readonly string[]): { text: string; masked: number } {
  const words = [...new Set(names.flatMap((n) => n.split(/[\s.,'"()-]+/u)).filter((w) => w.length >= 2 && !/^\[/u.test(w)))].sort((a, b) => b.length - a.length);
  let s = text;
  let masked = 0;
  for (const w of words) {
    const { re, keepPrefix } = namePattern(w);
    s = s.replace(re, (_m, pre: unknown) => {
      masked += 1;
      return `${keepPrefix && typeof pre === "string" ? pre : ""}[NAME]`;
    });
  }
  return { text: s, masked };
}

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
  currency: z.string().nullable().describe("ISO code: KRW, USD or EUR"),
  mileage_max_km: z.number().nullable().describe("Kilometres; 10만km = 100000"),
  fuels: z.array(z.string()).describe("gasoline | diesel | hybrid | electric | lpg | hydrogen"),
  transmissions: z.array(z.string()).describe("auto | manual"),
  body_types: z.array(z.string()).describe("sedan | suv | van | truck | hatchback | coupe"),
  quantity: z.number().int().nullable(),
  destination_country: z.string().nullable(),
  // R3 conditions, null when the message does not state them (no numeric bounds: structured outputs drop them)
  colors: z
    .array(z.object({ group: ColorGroup, need: Need, term: z.string() }))
    .nullable()
    .describe("Wanted colour groups; need 'must' only with only/만/только, else 'prefer'; term = the customer's word"),
  colors_excluded: z.array(ColorGroup).nullable().describe("Colour groups the customer rules out (흰색 말고, no white, кроме белого)"),
  options: z
    .array(z.object({ option: z.enum(["smart_key", "sunroof", "panorama", "navigation"]), need: Need, term: z.string() }))
    .nullable()
    .describe("need 'must' only with must/필수/꼭/обязательно, else 'prefer'; leave out options the customer does without"),
  seats: z
    .object({ values: z.array(z.number().int()).nullable(), min: z.number().int().nullable(), max: z.number().int().nullable() })
    .nullable()
    .describe("Seat counts: 9인승 -> values [9]; 7~9인승 -> [7,8,9]; 12인승 이상 -> min 12"),
  accident: z
    .object({
      policy: z.enum(ACCIDENT_POLICIES),
      n: z.number().int().nullable(),
      op: z.enum(["le", "lt"]).nullable(),
      strict: z.boolean().nullable(),
      frame_clean: z.boolean().nullable(),
      flood_free: z.boolean().nullable(),
      term: z.string(),
    })
    .nullable()
    .describe("Accident condition (the 외판·골격 판정 keys); n = outer panels painted or 판금 for paint_max, op 'lt' for 미만, strict for 무사고 도장 n판, frame_clean for 골격 무사고 도장 n판"),
  // the AAA hierarchy keys, null when the message does not state them
  generations: z.array(z.string()).nullable().describe("Generation codes or names exactly as written: MQ4, 그랜저 IG, 더 뉴 쏘렌토, 4세대, 쏘나타 디 엣지"),
  generation_pref: z.enum(["newer", "older"]).nullable().describe("신형 / 최신형 / latest model = newer, 구형 = older"),
  intent: z.enum(["anything"]).nullable().describe("anything = 아무거나 / any car / 추천 with no make or model named"),
  tiers: z.array(z.enum(["domestic", "import"])).nullable().describe("국산 = domestic, 수입차 / 외제차 = import"),
  displacement_cc: z.number().int().nullable().describe("Engine size in cc: 2.2 = 2200, 1,998cc = 1998"),
  first_registration: z.string().nullable().describe("최초등록 / first registration as YYYY-MM"),
});
export type InquiryExtraction = z.infer<typeof InquiryExtraction>;

export const SYSTEM_PROMPT = `You extract structured purchase inquiries for a Korean used-vehicle exporter that sources cars from auto auctions.
Read the customer's message (Korean or English) and fill the schema.
Normalise: make/model names to lower-case English (현대->hyundai, 기아->kia, 쏘렌토->sorento), fuels to gasoline/diesel/hybrid/electric/lpg/hydrogen,
body types to sedan/suv/van/truck/hatchback/coupe, transmissions to auto/manual.
Money: convert 만원 to KRW (2000만원 = 20000000 KRW) and set currency; dollars -> USD, euros -> EUR. A single stated budget is the maximum.
Mileage: convert to kilometres (10만km = 100000). Leave anything not stated empty or null; never guess.
Colours: CG_WHITE (흰색, 화이트, 진주, pearl white), CG_BLACK (검정, 블랙), CG_GRAYSILVER (은색, 실버, 회색, 그레이), CG_CHROMATIC (any other hue: blue, red, brown, beige, green ...).
A pearl or metallic finish takes its hue (오로라블랙펄 = CG_BLACK); 블랙박스, 블루투스 and 블루링크 are not colours.
Options: smart_key (스마트키, 버튼시동, keyless), sunroof (썬루프, 선루프, sunroof, люк), panorama (파노라마 썬루프, panoramic roof), navigation (네비, 내비, navi, GPS).
Seats: 9인승, 12-seater, 7 мест. Accident (판정 값 = 판금·용접 | 교환 | 도장 on a panel): 무사고 / 완전무사고 / accident-free = no_judgment;
외판 n판 / 외판 n판 도장 / 도장 n판 이하 / n painted panels = paint_max with n (outer panels painted or 판금); 도장 n판 미만 / less than
n panels = paint_max with n and op lt; 무도장 / 도장 이력 없음 / original paint = paint_max with n 0; 외판 교환 n판 / 교환 외판 n판 / n panels replaced is
no accident condition (leave accident null unless another phrase sets it); 무사고 도장 n판 = paint_max with n and strict true;
골격·프레임·차대 무사고 / 차대 사고 없음 / 단순교환 OK / 법정 무사고 / no frame damage = frame_clean; 골격 사고 있는 차 /
frame-damaged = frame_accident, but 골격 사고 있는 차 제외 / no frame-damaged cars = frame_clean; a panel count with a frame-clean
phrase (골격 무사고 도장 2판) = paint_max with n and frame_clean true; 사고 무관 / accident OK / "무사고 아니어도 됨" = any.
When an explicit allowance (단순교환 OK, 사고 무관) appears with a stricter phrase, the allowance wins, but 단순교환 OK with a panel
count (외판 1판 도장 이하 단순교환 가능) = paint_max with n and frame_clean true (no strict); otherwise the strictest wins.
골격 판금 / 수리 / 용접 없는 = frame_clean. 교환 없는 / 판금 없는 alone is no accident condition.
flood_free = true for 침수 없는 / no flood. A requirement the customer waives ("7인승 아니어도 됩니다") is not a condition.
Generations: copy the customer's generation codes and names as written (MQ4, IG, 더 뉴 쏘렌토, 4세대, 디 엣지); never infer one from a year.
신형 / 최신형 = generation_pref newer, 구형 = older. intent anything only for 아무거나 / any car / 추천 without a make or model.
국산 = tiers domestic, 수입차 / 외제차 = import. displacement_cc from 2.2 / 2000cc; first_registration from 최초등록 as YYYY-MM.`;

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

const seatOk = (n: number | null | undefined): n is number => typeof n === "number" && Number.isInteger(n) && n >= 2 && n <= 45;

/** The R3 condition fields of an extraction in Inquiry terms: set only when stated, values out of range dropped. */
export function extractedConditions(p: InquiryExtraction): Pick<Inquiry, "colors" | "colors_excluded" | "options" | "seats" | "accident"> {
  const out: Pick<Inquiry, "colors" | "colors_excluded" | "options" | "seats" | "accident"> = {};
  if (p.colors?.length) out.colors = p.colors.filter((c, i, all) => all.findIndex((x) => x.group === c.group) === i);
  if (p.colors_excluded?.length) out.colors_excluded = [...new Set(p.colors_excluded)];
  if (p.options?.length) out.options = p.options.map((o) => ({ any_of: [...OPTION_CODES[o.option]!], need: o.need, term: o.term }));
  if (p.seats) {
    const values = [...new Set((p.seats.values ?? []).filter(seatOk))].sort((a, b) => a - b);
    const seats = { ...(values.length ? { values } : {}), ...(seatOk(p.seats.min) ? { min: p.seats.min } : {}), ...(seatOk(p.seats.max) ? { max: p.seats.max } : {}) };
    if (Object.keys(seats).length) out.seats = seats;
  }
  if (p.accident) {
    const n = p.accident.n;
    const counted = p.accident.policy === "paint_max";
    const lt = counted && p.accident.op === "lt";
    // a counted key needs a usable count, and "0판 미만" is no filter
    if (!counted || (n !== null && Number.isInteger(n) && n >= (lt ? 1 : 0) && n <= 14)) {
      out.accident = {
        policy: p.accident.policy,
        ...(counted ? { n: n! } : {}),
        ...(lt ? { op: "lt" as const } : {}),
        ...(counted && p.accident.strict ? { strict: true } : {}),
        ...(counted && p.accident.frame_clean ? { frame_clean: true } : {}),
        ...(p.accident.flood_free ? { flood_free: true } : {}),
        term: p.accident.term,
      };
    }
  }
  return out;
}

type HierarchyKeys = Partial<Pick<Inquiry, "generations" | "generations_unresolved" | "generation_pref" | "intent" | "tiers" | "displacement_cc" | "first_registration" | "models">>;

/**
 * The hierarchy keys of an extraction in Inquiry terms, set only when stated: generations resolved against the
 * generation table from the (redacted) text, else from the terms the model copied next to its models - the model
 * never supplies stems; generation words the table cannot resolve; the models without one the text names only as a
 * generation code of another family ("7시리즈 G70" is no Genesis G70); 아무거나 only without a make, model or
 * generation; cc and first registration in range.
 */
export function extractedHierarchy(p: InquiryExtraction, text: string): HierarchyKeys {
  const out: HierarchyKeys = {};
  const years = { year_min: p.year_min, year_max: p.year_max };
  let reading = generationReading(text, years);
  if (!reading.generations.length && p.generations?.length) reading = generationReading(`${p.models.join(" ")} ${p.generations.join(" ")}`, years);
  const generations = reading.generations;
  if (generations.length) out.generations = generations;
  if (reading.unresolved.length) out.generations_unresolved = reading.unresolved;
  if (reading.codeModels.length) out.models = p.models.map((m) => m.toLowerCase()).filter((m) => !reading.codeModels.includes(matchModels(m)[0] ?? m));
  if (p.generation_pref) out.generation_pref = p.generation_pref;
  if (p.intent === "anything" && !p.makes.length && !p.models.length && !generations.length) out.intent = "anything";
  if (p.tiers?.length) out.tiers = [...new Set(p.tiers)];
  const cc = p.displacement_cc;
  if (cc !== null && Number.isInteger(cc) && cc >= 600 && cc <= 8000) out.displacement_cc = cc;
  const reg = p.first_registration?.match(/^(\d{4})-(\d{2})$/);
  if (reg && Number(reg[2]) >= 1 && Number(reg[2]) <= 12) out.first_registration = `${reg[1]}-${reg[2]}`;
  return out;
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
    // only the redacted copy leaves the CRM - personal-data patterns, then the customer's own names; the Inquiry keeps the original
    const pii = redactPii(text);
    const named = maskNameWords(pii.text, opts.names ?? []);
    const outgoing = { text: named.text, counts: named.masked ? { ...pii.counts, customer_name: named.masked } : pii.counts };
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
      ...extractedConditions(p),
      ...extractedHierarchy(p, outgoing.text),
    };
    for (const [k, v] of Object.entries(opts.overrides ?? {})) if (v !== null && v !== undefined) data[k] = v;
    return Inquiry.parse(data);
  }
}
