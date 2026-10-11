/**
 * Labelled dataset for the learned classifier (impl-decisions R8, user decision 3):
 *
 *   export-for-labeling  customer messages nobody has labelled yet, PII-redacted, as JSONL - labelled
 *                        in a Claude session (or by staff), never committed to the repository
 *   import-labels        the labels back into the log (source claude-session or manual), with an audit row
 *   train                a learned model from the labelled messages, stored in crm_classifier_models;
 *                        `apply` re-labels the classifier-labelled messages with it
 *
 * Redaction for the export and for training: redactPii (e-mail, phone shapes, messenger handles, ids,
 * cards, plates, labelled names), then any remaining run of 9 or more digits (a bare international number
 * such as "15550100001"), then the customer's own name words with the endings each script attaches
 * (김철수입니다, Ивану, ومحمد). The learned tokens drop digit runs as well.
 */
import { redactPii } from "../privacy.js";
import { escapeRegExp } from "../text.js";
import type { MessageRepository, StoredMessage } from "../storage/messages.js";
import type { LabelHit } from "./classify.js";
import { trainMessageModel, type LearnedModel, type TrainOptions } from "./learn.js";
import { attachmentType, type MessageClassifier } from "./log.js";
import {
  FILE_OBJECTS,
  FILE_PARTS,
  isMessageLabel,
  OPT_OUT_SCOPES,
  PRICE_TOPICS,
  TRANSFER_KINDS,
  type LabelSource,
  type MessageLabel,
} from "./taxonomy.js";

/**
 * A run of at least 9 digits with up to three separators (spaces, dots, dashes, brackets) between them, as people type
 * numbers: "010-1234-5678", "010 - 1234 - 5678", "(02) 1234-5678", "(415) 555-0134". Line breaks end a run.
 */
const LONG_DIGITS = /(?<![\p{N}])\+?\(?\p{N}(?:[\p{Zs}\t.\-()]{0,3}\p{N}){8,}(?![\p{N}])/gu;

const HANGUL_WORD = /^\p{Script=Hangul}+$/u;
const CYRILLIC_WORD = /^\p{Script=Cyrillic}+$/u;
const ARABIC_WORD = /^\p{Script=Arabic}+$/u;

/**
 * Where a name word stands in text, with what its script attaches: Korean particles and endings after it
 * (김철수입니다, 철수야), a Russian case ending in place of a final vowel (Ивану, Марию), an Arabic
 * conjunction, preposition or article in front (ومحمد, بالحسن; kept in the output). Never inside another
 * word's start.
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

/** Text safe to show outside the CRM DB: PII patterns, long digit runs and the customer's name words replaced. */
export function redactForLabeling(text: string, names: readonly string[] = []): string {
  let s = redactPii(text).text.replace(LONG_DIGITS, "[PHONE]");
  const words = [...new Set(names.flatMap((n) => n.split(/[\s.,'"()-]+/u)).filter((w) => w.length >= 2 && !/^\[/u.test(w)))].sort((a, b) => b.length - a.length);
  for (const w of words) {
    const { re, keepPrefix } = namePattern(w);
    s = s.replace(re, (_m, pre: unknown) => `${keepPrefix && typeof pre === "string" ? pre : ""}[NAME]`);
  }
  return s;
}

export interface LabelingRow {
  id: string;
  text: string;
  type: string;
  direction: string;
  lang: string | null;
  /** What the classifier thinks now (a hint for the labeller, not ground truth). */
  suggested: MessageLabel[];
}

async function customerNames(repo: MessageRepository): Promise<Map<string, string[]>> {
  const { rows } = await repo.db.query<{ customer_id: string; name: string | null; profile_name: string | null }>(
    `SELECT c.customer_id, c.data->>'name' AS name, w.profile_name FROM crm_customers c LEFT JOIN crm_wa_contacts w ON w.customer_id = c.customer_id`,
  );
  return new Map(rows.map((r) => [r.customer_id, [r.name, r.profile_name].filter((x): x is string => !!x && x !== "WhatsApp user")]));
}

const redacted = (m: StoredMessage, names: Map<string, string[]>): string => redactForLabeling(m.text ?? "", m.customer_id ? (names.get(m.customer_id) ?? []) : []);

/** Unlabelled customer messages as JSONL rows (message id, redacted text, type, direction, language, suggestion). */
export async function exportForLabeling(repo: MessageRepository, opts: { limit?: number } = {}): Promise<LabelingRow[]> {
  const names = await customerNames(repo);
  return (await repo.messagesToLabel(opts.limit)).map((m) => ({
    id: m.message_id,
    text: redacted(m, names),
    type: m.type,
    direction: m.direction,
    lang: m.lang,
    suggested: m.labels.map((h) => h.label),
  }));
}

export interface LabelImportReport {
  lines: number;
  applied: number;
  unchanged: number;
  unknown_id: number;
  invalid: number;
}

type LabelEntry = MessageLabel | { label: MessageLabel; objects?: string[]; parts?: string[]; transfer?: string; opt_out_scope?: string; topic?: string };

const pick = <T extends string>(allowed: readonly T[], v: unknown): T | undefined => (typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : undefined);
const pickAll = <T extends string>(allowed: readonly T[], v: unknown): T[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const out = v.map((x) => pick(allowed, x)).filter((x): x is T => !!x);
  return out.length ? out : undefined;
};

/** One label of an import line as a LabelHit of `source`, or null when the label id is unknown. */
function toHit(entry: unknown, source: LabelSource): LabelHit | null {
  const e = (typeof entry === "string" ? { label: entry } : entry) as Exclude<LabelEntry, string> | null;
  if (!e || typeof e !== "object" || !isMessageLabel(e.label)) return null;
  const hit: LabelHit = { label: e.label, confidence: 1, source, sources: { [source]: 1 }, evidence: [] };
  const objects = pickAll(FILE_OBJECTS, e.objects);
  const parts = pickAll(FILE_PARTS, e.parts);
  const transfer = pick(TRANSFER_KINDS, e.transfer);
  const scope = pick(OPT_OUT_SCOPES, e.opt_out_scope);
  const topic = pick(PRICE_TOPICS, e.topic);
  if (objects) hit.objects = objects;
  if (parts) hit.parts = parts;
  if (transfer) hit.transfer = transfer;
  if (scope) hit.opt_out_scope = scope;
  if (topic) hit.topic = topic;
  return hit;
}

/**
 * Labels from a labelling pass: one JSON object per line, { "id": "<message id>", "labels": [...] } with
 * label ids ("file.video") or objects ({ "label": "file.video", "objects": ["engine"] }). A line with
 * an unknown message or an unknown label changes nothing. Opt-out labels set here never change consent.
 */
export async function importLabels(repo: MessageRepository, jsonl: string, source: Extract<LabelSource, "claude-session" | "manual">, actor: string): Promise<LabelImportReport> {
  const report: LabelImportReport = { lines: 0, applied: 0, unchanged: 0, unknown_id: 0, invalid: 0 };
  for (const line of jsonl.split(/\r?\n/u)) {
    if (!line.trim()) continue;
    report.lines += 1;
    let row: { id?: unknown; labels?: unknown };
    try {
      row = JSON.parse(line) as typeof row;
    } catch {
      report.invalid += 1;
      continue;
    }
    if (typeof row.id !== "string" || !Array.isArray(row.labels) || !row.labels.length) {
      report.invalid += 1;
      continue;
    }
    const hits = row.labels.map((l) => toHit(l, source));
    if (hits.some((h) => !h)) {
      report.invalid += 1;
      continue;
    }
    const message = await repo.getMessage(row.id);
    if (!message || message.direction !== "in") {
      report.unknown_id += 1;
      continue;
    }
    const next = [...new Map((hits as LabelHit[]).map((h) => [h.label, h])).values()];
    const same = message.label_source === source && JSON.stringify(message.labels.map((h) => h.label).sort()) === JSON.stringify(next.map((h) => h.label).sort());
    if (same) {
      report.unchanged += 1;
      continue;
    }
    await repo.setLabels(row.id, next, { source, actor: actor || source });
    report.applied += 1;
  }
  return report;
}

export class TrainError extends Error {
  override name = "TrainError";
}

export interface TrainReport {
  version: number;
  examples: number;
  customers: number;
  vocabulary: number;
  /** Positive examples per modelled label. */
  labels: Partial<Record<MessageLabel, number>>;
}

/** Train on the labelled customer messages (redacted) and store the model; the newest version is applied from then on. */
export async function trainFromLog(repo: MessageRepository, opts: TrainOptions & { by?: string } = {}): Promise<TrainReport & { model: LearnedModel }> {
  const names = await customerNames(repo);
  const rows = await repo.labelledMessages();
  const examples = rows.map((m) => ({ text: redacted(m, names), labels: m.labels.map((h) => h.label), customer: m.customer_id ?? m.message_id }));
  const { by, ...train } = opts;
  const model = trainMessageModel(examples, train);
  const labels = Object.fromEntries(Object.entries(model.labels).map(([k, v]) => [k, v!.positives])) as TrainReport["labels"];
  if (!Object.keys(labels).length) throw new TrainError(`no label has enough labelled examples (${rows.length} labelled messages)`);
  const version = await repo.saveModel(model, by ?? "crm messages train");
  return { version, examples: model.examples, customers: model.customers, vocabulary: model.vocabulary, labels, model };
}

/** Re-label the messages the classifier labelled (rules / learned) with the classifier's current model; returns how many changed. */
export async function applyModel(repo: MessageRepository, classifier: MessageClassifier): Promise<{ checked: number; changed: number }> {
  await classifier.load();
  let changed = 0;
  const rows = await repo.machineLabelledMessages();
  for (const m of rows) {
    const media = m.media ?? [];
    const c = classifier.classify({ text: m.text, attachments: media.map((x) => ({ type: attachmentType(x.kind), filename: x.filename ?? null })) });
    const before = m.labels.map((h) => `${h.label}:${h.source}`).join(",");
    const after = c.labels.map((h) => `${h.label}:${h.source}`).join(",");
    if (before === after) continue;
    await repo.setLabels(m.message_id, c.labels, { source: c.label_source, actor: `classifier:model-${c.model_version ?? 0}`, model_version: c.model_version });
    changed += 1;
  }
  return { checked: rows.length, changed };
}

