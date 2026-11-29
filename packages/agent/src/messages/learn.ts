/**
 * Learned message labels (impl-decisions R6, R8): one multinomial naive Bayes model per label,
 * kept as token log-odds, trained on labelled messages (`claude-session` or `manual` labels on
 * PII-redacted text). The keyword rules (./classify.ts) stay first; the learned model only adds a
 * label above a probability threshold and fills `other.unknown` - see combineLabels.
 *
 * Tokens: folded words (./fold.ts); a run with a digit or "@" is dropped whole (phone numbers,
 * amounts, e-mail addresses, VIN fragments), as are the redaction placeholders ([PHONE], [NAME], [HANDLE] …)
 * and links. Hangul words become syllable bigrams (particles attach), Cyrillic words their first
 * six letters, Arabic words lose و and ال in front. A token is used only when it occurs in at
 * least `min_doc_freq` messages (3) of at least `min_customers` customers (2), so no customer's
 * own words (a name, a street) become a feature. Each message counts a token once.
 *
 * The model is plain JSON (serializeModel / parseModel); it is stored in the CRM DB, never in
 * the repository. opt-out is never learned: a consent change needs an explicit keyword.
 */
import type { EvidenceSpan, LabelHit } from "./classify.js";
import { fold, originalSpan } from "./fold.js";
import { isMessageLabel, LABEL_GROUP, MESSAGE_LABELS, type MessageLabel } from "./taxonomy.js";

export interface LabelledMessage {
  /** PII-redacted message text. */
  text: string;
  labels: readonly MessageLabel[];
  /** Customer id (or a stable pseudonym): the document-frequency rule counts distinct customers. */
  customer: string;
}

export interface TrainOptions {
  /** Laplace smoothing. */
  alpha?: number;
  min_doc_freq?: number;
  min_customers?: number;
  /** Labels with fewer positive messages are not modelled. */
  min_positives?: number;
}

export interface LabelModel {
  positives: number;
  negatives: number;
  /** log((positives + 1) / (negatives + 1)) */
  prior: number;
  /** log P(token | label) - log P(token | not label) */
  weights: Record<string, number>;
}

export interface LearnedModel {
  format: "crm-message-labels";
  version: 1;
  tokenizer: "fold-v1";
  params: Required<TrainOptions>;
  examples: number;
  customers: number;
  vocabulary: number;
  labels: Partial<Record<MessageLabel, LabelModel>>;
}

export interface LearnedPrediction {
  label: MessageLabel;
  probability: number;
  /** The tokens that pushed the label up most, as spans of the text. */
  evidence: EvidenceSpan[];
}

export const DEFAULT_TRAIN_OPTIONS: Required<TrainOptions> = { alpha: 1, min_doc_freq: 3, min_customers: 2, min_positives: 3 };
/** A learned label is added at or above this probability. */
export const DEFAULT_LEARNED_THRESHOLD = 0.8;
/** Labels the model never sets. */
export const NOT_LEARNED: ReadonlySet<MessageLabel> = new Set<MessageLabel>(["other.opt_out", "other.unknown"]);

export interface Token {
  token: string;
  /** Span in the original text. */
  start: number;
  end: number;
}

const PLACEHOLDER = /\[(?:PHONE|EMAIL|NAME|HANDLE|ID|CARD|PLATE)\]|(?:https?:\/\/|www\.)\S+/giu;
const RUN = /\S+/gu;
const WORD = /\p{L}+/gu;
const HANGUL = /^\p{Script=Hangul}+$/u;
const CYRILLIC = /^\p{Script=Cyrillic}+$/u;
const ARABIC = /^\p{Script=Arabic}+$/u;
const LATIN = /^\p{Script=Latin}+$/u;

/** Model tokens of a text with their spans; see the module comment for the rules. */
export function tokenize(text: string): Token[] {
  const clean = text.replace(PLACEHOLDER, (m) => " ".repeat(m.length));
  const f = fold(clean);
  const out: Token[] = [];
  const push = (token: string, start: number, end: number) => {
    const [s, e] = originalSpan(f, start, end);
    out.push({ token, start: s, end: e });
  };
  for (const run of f.text.matchAll(RUN)) {
    if (/[\p{N}@]/u.test(run[0])) continue;
    for (const w of run[0].matchAll(WORD)) {
      const word = w[0];
      const at = run.index + w.index;
      if (HANGUL.test(word)) {
        if (word.length === 1) push(word, at, at + 1);
        for (let i = 0; i + 1 < word.length; i += 1) push(word.slice(i, i + 2), at + i, at + i + 2);
      } else if (CYRILLIC.test(word)) {
        if (word.length >= 2) push(word.slice(0, 6), at, at + word.length);
      } else if (ARABIC.test(word)) {
        let stem = word;
        if (stem.length > 3 && stem.startsWith("و")) stem = stem.slice(1);
        if (stem.length > 4 && stem.startsWith("ال")) stem = stem.slice(2);
        push(stem, at, at + word.length);
      } else if (LATIN.test(word)) {
        if (word.length < 2) continue;
        push(word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word, at, at + word.length);
      } else if (word.length >= 2) {
        push(word, at, at + word.length);
      }
    }
  }
  return out;
}

const uniqueTokens = (text: string): Map<string, Token> => {
  const m = new Map<string, Token>();
  for (const t of tokenize(text)) if (!m.has(t.token)) m.set(t.token, t);
  return m;
};

const round = (x: number): number => Math.round(x * 1e4) / 1e4;

/** Train the per-label log-odds model from labelled, redacted messages. */
export function trainMessageModel(examples: ReadonlyArray<LabelledMessage>, opts: TrainOptions = {}): LearnedModel {
  const params = { ...DEFAULT_TRAIN_OPTIONS, ...opts };
  const docs = examples.map((e) => ({ tokens: new Set(uniqueTokens(e.text).keys()), labels: new Set(e.labels), customer: e.customer }));
  const df = new Map<string, { docs: number; customers: Set<string> }>();
  for (const d of docs) {
    for (const t of d.tokens) {
      const s = df.get(t) ?? { docs: 0, customers: new Set<string>() };
      s.docs += 1;
      s.customers.add(d.customer);
      df.set(t, s);
    }
  }
  const vocab = [...df.entries()].filter(([, s]) => s.docs >= params.min_doc_freq && s.customers.size >= params.min_customers).map(([t]) => t).sort();
  const vocabSet = new Set(vocab);
  const labels: Partial<Record<MessageLabel, LabelModel>> = {};
  for (const label of MESSAGE_LABELS) {
    if (NOT_LEARNED.has(label)) continue;
    const pos = docs.filter((d) => d.labels.has(label));
    const neg = docs.filter((d) => !d.labels.has(label));
    if (pos.length < params.min_positives || neg.length === 0) continue;
    const count = (set: typeof docs) => {
      const c = new Map<string, number>();
      let total = 0;
      for (const d of set) {
        for (const t of d.tokens) {
          if (!vocabSet.has(t)) continue;
          c.set(t, (c.get(t) ?? 0) + 1);
          total += 1;
        }
      }
      return { c, total };
    };
    const p = count(pos);
    const n = count(neg);
    const v = vocab.length;
    const weights: Record<string, number> = {};
    for (const t of vocab) {
      const lp = Math.log(((p.c.get(t) ?? 0) + params.alpha) / (p.total + params.alpha * v));
      const ln = Math.log(((n.c.get(t) ?? 0) + params.alpha) / (n.total + params.alpha * v));
      weights[t] = round(lp - ln);
    }
    labels[label] = { positives: pos.length, negatives: neg.length, prior: round(Math.log((pos.length + 1) / (neg.length + 1))), weights };
  }
  return {
    format: "crm-message-labels",
    version: 1,
    tokenizer: "fold-v1",
    params,
    examples: docs.length,
    customers: new Set(docs.map((d) => d.customer)).size,
    vocabulary: vocab.length,
    labels,
  };
}

const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/** Probability per modelled label, highest first. */
export function predictMessageLabels(model: LearnedModel, text: string): LearnedPrediction[] {
  const tokens = uniqueTokens(text);
  const out: LearnedPrediction[] = [];
  for (const label of MESSAGE_LABELS) {
    const lm = model.labels[label];
    if (!lm) continue;
    let score = lm.prior;
    const contrib: Array<[Token, number]> = [];
    for (const [t, tok] of tokens) {
      // own keys only: the weights are a plain object, and "constructor" is a word customers write
      if (!Object.hasOwn(lm.weights, t)) continue;
      const w = lm.weights[t]!;
      score += w;
      if (w > 0) contrib.push([tok, w]);
    }
    contrib.sort((x, y) => y[1] - x[1]);
    out.push({
      label,
      probability: round(sigmoid(score)),
      evidence: contrib
        .slice(0, 3)
        .sort((x, y) => x[0].start - y[0].start)
        .map(([tok]) => ({ where: "text" as const, start: tok.start, end: tok.end, text: text.slice(tok.start, tok.end) })),
    });
  }
  return out.sort((x, y) => y.probability - x.probability);
}

const isContent = (label: MessageLabel): boolean => LABEL_GROUP[label] !== "other";

/**
 * Rules first, the learned model second: a learned label at or above `threshold` that the rules
 * did not set is added with source "learned"; one the rules set records the learned probability
 * in `sources`. opt-out and unknown are never learned. greeting / thanks stay only on a message
 * without content labels, and `other.unknown` goes once anything else is set.
 */
export function combineLabels(rules: ReadonlyArray<LabelHit>, learned: ReadonlyArray<LearnedPrediction>, opts: { threshold?: number } = {}): LabelHit[] {
  const threshold = opts.threshold ?? DEFAULT_LEARNED_THRESHOLD;
  const out: LabelHit[] = rules.filter((h) => h.label !== "other.unknown").map((h) => ({ ...h, sources: { ...(h.sources ?? { [h.source]: h.confidence }) } }));
  for (const p of learned) {
    // written so that a NaN probability never passes
    if (NOT_LEARNED.has(p.label) || !(p.probability >= threshold)) continue;
    const have = out.find((h) => h.label === p.label);
    if (have) {
      have.sources = { ...have.sources, learned: p.probability };
      continue;
    }
    out.push({ label: p.label, confidence: p.probability, source: "learned", sources: { learned: p.probability }, evidence: p.evidence });
  }
  const content = out.some((h) => isContent(h.label));
  const final = content ? out.filter((h) => h.label !== "other.greeting" && h.label !== "other.thanks") : out;
  if (!final.length) {
    const unknown = rules.find((h) => h.label === "other.unknown");
    final.push(unknown ? { ...unknown } : { label: "other.unknown", confidence: 0.5, source: "rules", sources: { rules: 0.5 }, evidence: [] });
  }
  return final.sort((x, y) => MESSAGE_LABELS.indexOf(x.label) - MESSAGE_LABELS.indexOf(y.label));
}

export function serializeModel(model: LearnedModel): string {
  return JSON.stringify(model);
}

/** Read a stored model; throws on anything that is not a model of this format and version. */
export function parseModel(json: string | unknown): LearnedModel {
  const m = (typeof json === "string" ? JSON.parse(json) : json) as Partial<LearnedModel> | null;
  if (!m || typeof m !== "object" || m.format !== "crm-message-labels" || m.version !== 1 || m.tokenizer !== "fold-v1") {
    throw new Error("not a crm-message-labels v1 model");
  }
  if (!m.labels || typeof m.labels !== "object") throw new Error("model has no labels");
  for (const [label, lm] of Object.entries(m.labels)) {
    if (!isMessageLabel(label) || NOT_LEARNED.has(label)) throw new Error(`model has an unknown label: ${label}`);
    if (!lm || typeof lm.prior !== "number" || !lm.weights || typeof lm.weights !== "object") throw new Error(`model label ${label} is malformed`);
    for (const w of Object.values(lm.weights)) if (typeof w !== "number" || !Number.isFinite(w)) throw new Error(`model label ${label} has a non-numeric weight`);
  }
  return m as LearnedModel;
}
