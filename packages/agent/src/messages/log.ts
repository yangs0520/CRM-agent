/**
 * Writing customer messages into the message log (impl-decisions R7, R8): classification with the
 * keyword rules plus the newest learned model from crm_classifier_models, the insert (idempotent by
 * channel + external id) and the consent record an opt-out keyword makes. Shared by the WhatsApp
 * worker (live and coexistence history) and the chat-export import.
 */
import type { Queryable } from "../storage/db.js";
import type { MessageRepository, NewMessage } from "../storage/messages.js";
import { detectLanguage } from "../v6/language.js";
import { classifyMessage, type AttachmentType, type ClassifyInput, type ItemRef, type LabelHit } from "./classify.js";
import { combineLabels, DEFAULT_LEARNED_THRESHOLD, parseModel, predictMessageLabels, type LearnedModel } from "./learn.js";
import type { LabelSource } from "./taxonomy.js";

export interface ClassifiedMessage {
  labels: LabelHit[];
  refs: ItemRef[];
  /** "learned" when the learned model added a label, else "rules". */
  label_source: Extract<LabelSource, "rules" | "learned">;
  model_version: number | null;
}

/** Keyword rules first, then the newest learned model (learn.ts combineLabels). */
export class MessageClassifier {
  private current: { version: number; model: LearnedModel } | null = null;
  /** Set when the stored model could not be read (rules only until a valid one is saved). */
  modelError: string | null = null;

  constructor(
    private readonly repo: MessageRepository,
    private readonly threshold = DEFAULT_LEARNED_THRESHOLD,
  ) {}

  /** (Re)load the newest model; call before a batch. */
  async load(): Promise<number | null> {
    const stored = await this.repo.latestModel();
    this.modelError = null;
    if (!stored) {
      this.current = null;
      return null;
    }
    if (this.current?.version === stored.version) return stored.version;
    try {
      this.current = { version: stored.version, model: parseModel(stored.model) };
    } catch (err) {
      this.current = null;
      this.modelError = (err as Error).name;
    }
    return this.current?.version ?? null;
  }

  get modelVersion(): number | null {
    return this.current?.version ?? null;
  }

  classify(input: ClassifyInput): ClassifiedMessage {
    const rules = classifyMessage(input);
    // the learned tokens drop digit and e-mail runs themselves, so evidence spans can point into the original text
    const learned = this.current && input.text ? predictMessageLabels(this.current.model, input.text) : [];
    const labels = combineLabels(rules.labels, learned, { threshold: this.threshold });
    return {
      labels,
      refs: rules.refs,
      label_source: labels.some((h) => h.source === "learned") ? "learned" : "rules",
      model_version: this.current?.version ?? null,
    };
  }
}

/** Attachment type the classifier understands, from a WhatsApp or chat-export media kind. */
export function attachmentType(kind: string): AttachmentType {
  switch (kind) {
    case "image":
    case "video":
    case "audio":
    case "document":
    case "sticker":
      return kind;
    case "gif":
      return "video";
    default:
      return "other";
  }
}

/** Message language by script; null when the text has no letters. */
export function messageLanguage(text: string | null | undefined): string | null {
  if (!text) return null;
  const lang = detectLanguage(text);
  return lang === "other" ? null : lang;
}

export interface LogInput {
  message: Omit<NewMessage, "labels" | "label_source" | "model_version">;
  /** What the classifier reads; null = not classified (staff messages, statuses, system notices). */
  classify: ClassifyInput | null;
  /** The classification of `classify` when the caller already has it. */
  classified?: ClassifiedMessage | null;
  /** Record an opt-out keyword as a consent withdrawal (customer messages that are not stale). */
  consents: boolean;
  recordedBy: string;
}

export interface LogResult {
  /** Null when the message was already in the log (redelivery, re-import). */
  id: string | null;
  classified: ClassifiedMessage | null;
  /** Consent withdrawals written now. */
  revoked: number;
}

/** Classify and insert one message in the caller's transaction; side effects only for a new row. */
export async function logMessage(tx: Queryable, repo: MessageRepository, classifier: MessageClassifier, input: LogInput): Promise<LogResult> {
  const classified = input.classified ?? (input.classify ? classifier.classify(input.classify) : null);
  const data = { ...(input.message.data ?? {}), ...(classified?.refs.length ? { refs: classified.refs.map((r) => ({ kind: r.kind, value: r.value })) } : {}) };
  const id = await repo.insertMessage(
    {
      ...input.message,
      data,
      labels: classified?.labels ?? [],
      label_source: classified?.label_source ?? null,
      model_version: classified?.model_version ?? null,
    },
    tx,
  );
  let revoked = 0;
  if (id && input.consents && input.message.customer_id) {
    // rules only: the learned model never sets opt-out (learn.ts NOT_LEARNED)
    const optOut = classified?.labels.find((h) => h.label === "other.opt_out" && h.source === "rules");
    if (optOut) {
      const added = await repo.addConsent(
        {
          customer_id: input.message.customer_id,
          channel: input.message.channel,
          purpose: optOut.opt_out_scope === "marketing" ? "marketing" : "all",
          status: "revoked",
          method: "opt_out_keyword",
          evidence: id,
          recorded_by: input.recordedBy,
          at: input.message.sent_at,
        },
        tx,
      );
      if (added) revoked += 1;
    }
  }
  return { id, classified, revoked };
}
