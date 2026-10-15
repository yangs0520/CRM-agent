/**
 * `crm tg-worker` (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md §5, §10): Telegram Business updates from crm_tg_inbox into
 * the message log. Sending stays off (TG_SEND_ENABLED=false): nothing here sends, marks as read or deletes a Telegram
 * message; the only Bot API calls are getBusinessConnection, getFile and the file download (and getMe / getWebhookInfo
 * for the status file).
 *
 * Inbox rows the webhook stored are claimed under a lease and read one update at a time:
 * - business_connection: the connection (business account, on/off, rights) into crm_tg_connections, logged with its
 *   state and rights only ("권한을 줄이세요" when more than reading and replying is granted); an allowed account's
 *   connection that is on releases the rows held for it.
 * - business_message / edited_business_message / deleted_business_messages: the connection is looked up - one the worker
 *   has not seen (the bot was connected before the webhook, or the update was lost) is asked from the Bot API
 *   (getBusinessConnection; without the API, or when it fails, the row is retried) - and the business account's
 *   decision (`sudo g9crm tg allow|deny`) applies: denied → finished with the body emptied (foreign); not decided yet,
 *   or the connection is off → held (released by tg allow or when it is on again; deleted after TG_HELD_DAYS or by tg
 *   deny); allowed → applied. Group and channel chats and the account's own Saved Messages are foreign too. Anyone can
 *   connect a public bot to their own business account: nothing of an account is recorded before it is allowed.
 * - customer message (from = the chat's user): the customer (customers.ts), the message log row (idempotent by external
 *   id b:<account>:<chat>:<message>), classification, opt-out keywords (/stop, стоп …) as consent withdrawals on channel
 *   telegram, the last inbound time (the 0.9.1 24-hour rule), the attachment download queue, and the inquiry draft;
 * - staff message (from = the business account on Telegram Web or the app, its away message, or the bot): direction
 *   echo, done; never classified, never a draft, never the 24-hour time;
 * - edit: applied when newer than the stored version - a text keeps the previous version (the newest 10), a live
 *   location replaces the point; a customer's changed text still in its draft is classified again (blank or an opt-out:
 *   out of the draft) and an opt-out in it counts; an edit that arrives before its message is logged as the message;
 * - delete: data.deleted_at on the row - the text stays (the CRM keeps the record and shows it deleted); a deleted draft
 *   text leaves the draft; unknown ids are counted (ignored).
 * Updates older than 25 hours when the webhook stored them (Telegram keeps undelivered updates 24 hours; an edit is
 * judged by its edit_date) are logged as stale: no draft, no 24-hour time - an opt-out still counts. More than 5
 * minutes ahead: flagged future. Every write of one chat runs under its user's advisory lock.
 *
 * Attachments (TG_MEDIA on, a bucket and the API): getFile → download (≤ 20 MB) → gs://<bucket>/media/telegram/<YYYY>/
 * <MM>/<file_unique_id>.<ext>, written once (ifGenerationMatch 0), with the declared content type when it is on the
 * allowlist and - for images and PDF - the bytes agree, else application/octet-stream; retried apart from the inbox
 * (5 attempts), too_large past 20 MB. The file path (its URL holds the token) is used once and kept nowhere. Without
 * the media switch, a bucket or the API, queued attachments become skipped.
 *
 * Inquiry drafts: the shared flusher (../messages/drafts.ts) on channel telegram - inquiry source telegram, outbox
 * routing key inquiry.telegram, consent channel telegram.
 *
 * Logs carry inbox and media row ids, customer ids (CTG-…), inquiry ids, counts, error classes and a connection's state
 * and rights - never a user, chat or connection id, a username, a name, a text, the token or a file path.
 */
import { createHash } from "node:crypto";
import { TgBusinessConnection, TgBusinessMessagesDeleted, TgMessage, TgUpdate, tgTime } from "@crm/contracts";
import type { BlobStore } from "../cloud/gcs.js";
import { DraftFlusher, type InquiryParserLike } from "../messages/drafts.js";
import { logMessage, messageLanguage, MessageClassifier } from "../messages/log.js";
import { InquiryParser } from "../parser/index.js";
import type { Db, Queryable } from "../storage/db.js";
import { MessageRepository, type StoredMessage } from "../storage/messages.js";
import { CrmRepository } from "../storage/repository.js";
import { TelegramRepository, tgExternalId, type TgConnection, type TgConnectionInput, type TgMediaRow, type TgOwnerStatus } from "../storage/telegram.js";
import { TG_FILE_MAX_BYTES, TgApiError, type TgBotApiLike } from "./bot-api.js";
import { tgContentOf } from "./content.js";
import { linkTgContactPhone, lockTgUser, resolveTgCustomer, type TgParty } from "./customers.js";
import { buildTgStatus, extraRights, grantedRights, TgRemoteStatus, writeTgStatusFile } from "./status.js";

/** The message channel (crm_messages.channel, consent channel, inquiry source). */
export const TG_CHANNEL = "telegram";
/** Telegram keeps undelivered updates 24 hours: anything older when stored is stale. */
export const TG_STALE_SECONDS = 25 * 3600;
export const TG_FUTURE_SECONDS = 300;
/** Attachments claimed at once, and fetched in one pass at most. */
export const TG_MEDIA_CLAIM = 5;
export const TG_MEDIA_PER_PASS = 20;

export interface TgInboundOptions {
  /** getBusinessConnection on a cache miss, getFile and downloads; null = none (a connection not seen yet is retried). */
  api?: TgBotApiLike | null;
  /** Where attachments go (the CRM bucket); null = attachments are skipped. */
  store?: BlobStore | null;
  /** TG_MEDIA (default on). */
  media?: boolean;
  parser?: InquiryParserLike;
  /** Clock (tests use a fixed one). */
  now?: () => Date;
  log?: (line: string) => void;
  debounceSeconds?: number;
  draftMaxSeconds?: number;
  staleSeconds?: number;
  futureSeconds?: number;
  batchSize?: number;
  leaseSeconds?: number;
  learnedThreshold?: number;
  /** Attachments fetched in one pass at most (default 20). */
  mediaPerPass?: number;
}

export type TgCounts = Record<
  | "messages"
  | "echoes"
  | "edits"
  | "deletes"
  | "connections"
  | "duplicates"
  | "stale"
  | "future"
  | "malformed"
  | "customers_created"
  | "identity_conflicts"
  | "consents"
  | "ignored"
  | "foreign"
  | "held"
  | "released",
  number
>;

export interface TgRunReport extends TgCounts {
  media_stored: number;
  media_failed: number;
  media_too_large: number;
  media_skipped: number;
  inbox_rows: number;
  failed_rows: number;
  parked_rows: number;
  inquiries: number;
  drafts_closed: number;
  model_version: number | null;
}

/** What to do with the inbox row after one update. */
export interface TgUpdateResult {
  counts: TgCounts;
  /** Finish with the body emptied: someone else's or a denied account, not a private chat, not subscribed. */
  blank: boolean;
  /** Hold the row for this connection (its account is not allowed yet, or the connection is off). */
  hold: string | null;
}

const zero = (): TgCounts => ({
  messages: 0, echoes: 0, edits: 0, deletes: 0, connections: 0, duplicates: 0, stale: 0, future: 0, malformed: 0,
  customers_created: 0, identity_conflicts: 0, consents: 0, ignored: 0, foreign: 0, held: 0, released: 0,
});

class TgWorkerError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

/** An error's class (with the Bot API error's kind) for logs and error columns - never its message. */
export function tgErrorTag(err: unknown): string {
  const n = (err as { name?: unknown } | null)?.name;
  const name = typeof n === "string" && /^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(n) ? n : "Error";
  return err instanceof TgApiError ? `${name}:${err.kind}` : name;
}

/** A business_connection (or getBusinessConnection) as stored; rights before Bot API 9.0 were one can_reply. */
export function tgConnectionInput(c: TgBusinessConnection): TgConnectionInput {
  return {
    connection_id: c.id,
    owner_user_id: c.user.id,
    owner_chat_id: c.user_chat_id,
    owner_username: c.user.username ?? null,
    owner_name: [c.user.first_name, c.user.last_name].filter((x) => x?.trim()).join(" ") || null,
    is_enabled: c.is_enabled,
    rights: { ...(c.can_reply !== undefined ? { can_reply: c.can_reply } : {}), ...(c.rights ?? {}) },
    connected_at: tgTime(c.date),
  };
}

// ------------------------------------------------------------------ attachments: content type and object name

const MEDIA_CONTENT_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/quicktime", "audio/ogg", "audio/mpeg", "audio/mp4",
  "application/pdf", "application/zip", "text/plain", "application/msword",
]);
const OOXML_RE = /^application\/vnd\.openxmlformats-officedocument\.[a-z0-9.+-]{1,100}$/u;

const startsWith = (b: Uint8Array, bytes: readonly number[], at = 0): boolean => bytes.every((x, i) => b[at + i] === x);
const ascii = (s: string): number[] => Array.from(s, (ch) => ch.charCodeAt(0));
/** The first bytes the declared image and PDF types must have. */
const MAGIC: Readonly<Record<string, (b: Uint8Array) => boolean>> = {
  "image/jpeg": (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  "image/png": (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/gif": (b) => startsWith(b, ascii("GIF87a")) || startsWith(b, ascii("GIF89a")),
  "image/webp": (b) => startsWith(b, ascii("RIFF")) && startsWith(b, ascii("WEBP"), 8),
  "application/pdf": (b) => startsWith(b, ascii("%PDF-")),
};
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/quicktime": "mov",
  "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "application/pdf": "pdf", "application/zip": "zip", "text/plain": "txt",
  "application/msword": "doc", "application/octet-stream": "bin",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

/**
 * The content type an attachment is stored with: the declared one when it is on the allowlist and - for images and
 * PDF - the bytes start the way that type does; anything else application/octet-stream (never served as what it claims).
 */
export function tgMediaContentType(declared: string | null | undefined, bytes: Uint8Array): string {
  const t = (declared ?? "").split(";")[0]!.trim().toLowerCase();
  if (!MEDIA_CONTENT_TYPES.has(t) && !OOXML_RE.test(t)) return "application/octet-stream";
  const check = MAGIC[t];
  if (check && !check(bytes)) return "application/octet-stream";
  return t;
}

/** media/telegram/<YYYY>/<MM>/<file_unique_id>[.<ext>] (UTC month of `at`; the sha256 when the unique id is odd). */
export function tgMediaObjectName(fileUniqueId: string, sha256: string, contentType: string, at: string): string {
  const d = new Date(Number.isFinite(Date.parse(at)) ? at : 0);
  const month = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const base = /^[A-Za-z0-9_-]{1,128}$/u.test(fileUniqueId) ? fileUniqueId : sha256;
  const ext = EXTENSIONS[contentType];
  return `media/telegram/${month}/${base}${ext ? `.${ext}` : ""}`;
}

// ------------------------------------------------------------------ the worker

interface Keys {
  /** The business account's user id. */
  owner: string;
  chatId: number;
  externalId: string;
  /** The replied-to message's external id. */
  context: string | null;
}

type Gate = { apply: TgConnection } | { foreign: true } | { hold: string };

const partyOf = (chat: TgMessage["chat"], languageCode: string | null): TgParty => ({
  user_id: chat.id,
  first_name: chat.first_name ?? null,
  last_name: chat.last_name ?? null,
  username: chat.username ?? null,
  language_code: languageCode,
});

const fmt = (counts: Record<string, number>): string =>
  Object.entries(counts)
    .filter(([, n]) => n)
    .map(([k, n]) => `${k}=${n}`)
    .join(" ") || "empty";

export class TelegramInbound {
  readonly tg: TelegramRepository;
  readonly messages: MessageRepository;
  readonly crm: CrmRepository;
  readonly classifier: MessageClassifier;
  readonly api: TgBotApiLike | null;
  readonly store: BlobStore | null;
  readonly media: boolean;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  private readonly drafts: DraftFlusher;
  private readonly o: Required<Pick<TgInboundOptions, "staleSeconds" | "futureSeconds" | "batchSize" | "leaseSeconds" | "mediaPerPass">>;

  constructor(
    readonly db: Db,
    opts: TgInboundOptions = {},
  ) {
    this.tg = new TelegramRepository(db);
    this.messages = this.tg.messages;
    this.crm = new CrmRepository(db);
    this.classifier = new MessageClassifier(this.messages, opts.learnedThreshold);
    this.api = opts.api ?? null;
    this.store = opts.store ?? null;
    this.media = opts.media ?? true;
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line: string) => console.log(line));
    this.o = {
      staleSeconds: opts.staleSeconds ?? TG_STALE_SECONDS,
      futureSeconds: opts.futureSeconds ?? TG_FUTURE_SECONDS,
      batchSize: opts.batchSize ?? 20,
      leaseSeconds: opts.leaseSeconds ?? 300,
      mediaPerPass: opts.mediaPerPass ?? TG_MEDIA_PER_PASS,
    };
    this.drafts = new DraftFlusher({
      db,
      messages: this.messages,
      crm: this.crm,
      parser: opts.parser ?? new InquiryParser(),
      log: this.log,
      now: this.now,
      ...(opts.debounceSeconds !== undefined ? { debounceSeconds: opts.debounceSeconds } : {}),
      ...(opts.draftMaxSeconds !== undefined ? { draftMaxSeconds: opts.draftMaxSeconds } : {}),
      channel: TG_CHANNEL,
      logPrefix: "tg-worker",
    });
  }

  /** Everything due now: inbox rows until none is left, the drafts whose quiet period ended, then attachments. */
  async runOnce(): Promise<TgRunReport> {
    const modelVersion = await this.classifier.load();
    if (this.classifier.modelError) this.log(`tg-worker model unreadable (${this.classifier.modelError}); rules only`);
    const report: TgRunReport = {
      ...zero(), media_stored: 0, media_failed: 0, media_too_large: 0, media_skipped: 0,
      inbox_rows: 0, failed_rows: 0, parked_rows: 0, inquiries: 0, drafts_closed: 0, model_version: modelVersion,
    };
    for (;;) {
      const rows = await this.tg.claimTgInbox(this.o.batchSize, this.o.leaseSeconds);
      if (!rows.length) break;
      for (const row of rows) {
        report.inbox_rows += 1;
        try {
          const r = await this.processUpdate(row.raw, row.received_at);
          if (r.hold) await this.tg.holdTgInbox(row.id, r.hold);
          else await this.tg.finishTgInbox(row.id, r.counts, { blank: r.blank });
          for (const k of Object.keys(r.counts) as Array<keyof TgCounts>) report[k] += r.counts[k];
          this.log(`tg-worker inbox=${row.id} ${fmt(r.counts)}${r.blank ? " blanked" : ""}`);
        } catch (err) {
          // the error class only: driver and API messages can quote values
          const tag = tgErrorTag(err);
          const { parked } = await this.tg.failTgInbox(row.id, tag);
          report.failed_rows += 1;
          if (parked) report.parked_rows += 1;
          this.log(`tg-worker inbox=${row.id} failed attempt=${row.attempts} error=${tag}${parked ? " parked" : ""}`);
        }
      }
    }
    const flushed = await this.drafts.flush();
    report.inquiries = flushed.inquiries;
    report.drafts_closed = flushed.closed;
    await this.fetchMedia(report);
    return report;
  }

  /**
   * Apply one webhook body (an Update). Ages are measured from `receivedAt`, when the webhook stored it (the worker's
   * clock if that is earlier), so a body the worker reaches late is judged as when it arrived.
   */
  async processUpdate(raw: Buffer, receivedAt?: string): Promise<TgUpdateResult> {
    const counts = zero();
    const now = this.now().getTime();
    const got = receivedAt ? Date.parse(receivedAt) : Number.NaN;
    const ref = Number.isFinite(got) ? Math.min(got, now) : now;
    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      counts.malformed += 1;
      return { counts, blank: false, hold: null };
    }
    const u = TgUpdate.safeParse(body);
    if (!u.success) {
      counts.malformed += 1;
      return { counts, blank: false, hold: null };
    }
    if (u.data.business_connection) return this.connectionUpdate(u.data.business_connection, counts);
    if (u.data.business_message) return this.messageUpdate(u.data.business_message, ref, counts, false);
    if (u.data.edited_business_message) return this.messageUpdate(u.data.edited_business_message, ref, counts, true);
    if (u.data.deleted_business_messages) return this.deleteUpdate(u.data.deleted_business_messages, ref, counts);
    // bot-direct updates (message, my_chat_member …) are not subscribed in 0.9.0: nothing of them is kept
    counts.ignored += 1;
    return { counts, blank: true, hold: null };
  }

  private logConnection(conn: TgConnection, owner: TgOwnerStatus, fetched: boolean): void {
    const granted = grantedRights(conn.rights);
    this.log(`tg-worker connection ${conn.is_enabled ? "enabled" : "disabled"} owner=${owner} rights=${granted.join(",") || "none"}${fetched ? " (getBusinessConnection)" : ""}`);
    const extra = extraRights(granted);
    if (extra.length && owner !== "denied") {
      this.log(`tg-worker connection rights beyond reading: ${extra.join(",")} — 권한을 줄이세요 (회사 계정 앱 › 설정 › Telegram Business › 챗봇)`);
    }
  }

  private async connectionUpdate(obj: Record<string, unknown>, counts: TgCounts): Promise<TgUpdateResult> {
    const parsed = TgBusinessConnection.safeParse(obj);
    if (!parsed.success) {
      counts.malformed += 1;
      return { counts, blank: false, hold: null };
    }
    const conn = await this.tg.upsertConnection(tgConnectionInput(parsed.data));
    const owner = await this.tg.ownerStatus(conn.owner_user_id);
    counts.connections += 1;
    this.logConnection(conn, owner, false);
    if (owner === "allowed" && conn.is_enabled) counts.released += await this.tg.releaseHeld([conn.connection_id]);
    // a denied account's details are in crm_tg_connections already: the body is not kept
    return { counts, blank: owner === "denied", hold: null };
  }

  /** The connection and its account's decision; a connection not seen yet is asked from the Bot API (else the row is retried). */
  private async gate(connectionId: string): Promise<Gate> {
    let conn = await this.tg.getConnection(connectionId);
    if (!conn) {
      if (!this.api) throw new TgWorkerError("UnknownConnection", "business connection not seen yet and no Bot API to ask");
      const fetched = await this.api.getBusinessConnection(connectionId);
      if (fetched.id !== connectionId) throw new TgWorkerError("ConnectionMismatch", "getBusinessConnection answered another connection");
      conn = await this.tg.upsertConnection(tgConnectionInput(fetched));
      this.logConnection(conn, await this.tg.ownerStatus(conn.owner_user_id), true);
    }
    const owner = await this.tg.ownerStatus(conn.owner_user_id);
    if (owner === "denied") return { foreign: true };
    if (owner === "pending" || !conn.is_enabled) return { hold: conn.connection_id };
    return { apply: conn };
  }

  private async messageUpdate(obj: Record<string, unknown>, ref: number, counts: TgCounts, edited: boolean): Promise<TgUpdateResult> {
    const parsed = TgMessage.safeParse(obj);
    if (!parsed.success) {
      counts.malformed += 1;
      return { counts, blank: false, hold: null };
    }
    const m = parsed.data;
    // business updates only (bot-direct chats are not subscribed in 0.9.0); private chats only
    if (!m.business_connection_id) {
      counts.ignored += 1;
      return { counts, blank: true, hold: null };
    }
    if (m.chat.type !== "private") {
      counts.foreign += 1;
      return { counts, blank: true, hold: null };
    }
    const gate = await this.gate(m.business_connection_id);
    if ("foreign" in gate) {
      counts.foreign += 1;
      return { counts, blank: true, hold: null };
    }
    if ("hold" in gate) {
      counts.held += 1;
      return { counts, blank: false, hold: gate.hold };
    }
    const owner = gate.apply.owner_user_id;
    // the account's own Saved Messages are no customer chat
    if (String(m.chat.id) === owner) {
      counts.foreign += 1;
      return { counts, blank: true, hold: null };
    }
    const k: Keys = {
      owner,
      chatId: m.chat.id,
      externalId: tgExternalId(owner, m.chat.id, m.message_id),
      context: m.reply_to_message ? tgExternalId(owner, m.chat.id, m.reply_to_message.message_id) : null,
    };
    if (edited) await this.edit(m, k, ref, counts);
    else await this.db.transaction((tx) => this.logOne(tx, m, k, ref, counts, null));
    return { counts, blank: false, hold: null };
  }

  /** Stale (older than staleSeconds when stored) and future (more than futureSeconds ahead), from `ref`. */
  private age(at: string, ref: number): { stale: boolean; future: boolean } {
    const age = (ref - Date.parse(at)) / 1000;
    return { stale: age > this.o.staleSeconds, future: -age > this.o.futureSeconds };
  }

  /** Log one message in the caller's transaction: the customer's own, or staff's (echo). Its message id, null when known. */
  private logOne(tx: Queryable, m: TgMessage, k: Keys, ref: number, counts: TgCounts, editedAt: string | null): Promise<string | null> {
    return m.from?.id === m.chat.id ? this.customerMessage(tx, m, k, ref, counts, editedAt) : this.staffMessage(tx, m, k, ref, counts, editedAt);
  }

  private async customerMessage(tx: Queryable, m: TgMessage, k: Keys, ref: number, counts: TgCounts, editedAt: string | null): Promise<string | null> {
    const at = tgTime(m.date);
    const { stale, future } = this.age(editedAt ?? at, ref);
    const c = tgContentOf(m);
    const customer = await resolveTgCustomer(tx, this.crm, this.messages, this.tg, partyOf(m.chat, m.from?.language_code ?? null), {
      at,
      // a bot command says nothing about the language ("/start" reads as English)
      firstText: c.command ? null : c.text,
      evidence: k.externalId,
      create: true,
      ownerUserId: k.owner,
    });
    if (!customer) {
      counts.malformed += 1;
      return null;
    }
    const classified = c.classify ? this.classifier.classify(c.classify) : null;
    const optOut = classified?.labels.some((h) => h.label === "other.opt_out") ?? false;
    const r = await logMessage(tx, this.messages, this.classifier, {
      message: {
        channel: TG_CHANNEL,
        external_id: k.externalId,
        direction: "in",
        source: "live",
        customer_id: customer.customer_id,
        type: c.type,
        sent_at: at,
        text: c.text,
        media: c.media,
        context_id: k.context,
        lang: c.command ? null : messageLanguage(c.text),
        state: stale || c.done ? "done" : "open",
        draft: !stale && c.draftable && !optOut,
        data: {
          ...c.data,
          ...(editedAt ? { edited_at: editedAt } : {}),
          ...(stale ? { stale: true } : {}),
          ...(future ? { future: true } : {}),
          ...(customer.created ? { new_customer: true } : {}),
        },
      },
      classify: c.classify,
      classified,
      // logMessage writes withdrawals only: one counts however late it comes, as on WhatsApp
      consents: true,
      recordedBy: "tg-worker",
    });
    if (!r.id) {
      counts.duplicates += 1;
      return null;
    }
    counts.messages += 1;
    if (customer.created) counts.customers_created += 1;
    counts.consents += r.revoked;
    // their own contact card: a phone identity and merge candidates, never a link
    if (c.senderPhone && (await linkTgContactPhone(tx, this.messages, customer.customer_id, c.senderPhone, at, r.id)) > 0) counts.identity_conflicts += 1;
    if (c.files.length) await this.tg.addMedia(c.files.map((f) => ({ ...f, message_id: r.id! })), tx);
    if (stale) {
      counts.stale += 1;
      return r.id;
    }
    if (future) counts.future += 1;
    const now = this.now().toISOString();
    await this.tg.touchTgInbound(customer.customer_id, Date.parse(at) > Date.parse(now) ? now : at, tx);
    return r.id;
  }

  /** Staff wrote on Telegram Web or the app (or the account's away message, or the bot): logged as echo, done. */
  private async staffMessage(tx: Queryable, m: TgMessage, k: Keys, ref: number, counts: TgCounts, editedAt: string | null): Promise<string | null> {
    const at = tgTime(m.date);
    const { stale } = this.age(editedAt ?? at, ref);
    const c = tgContentOf(m);
    const customer = await resolveTgCustomer(tx, this.crm, this.messages, this.tg, partyOf(m.chat, null), { at, evidence: k.externalId, create: true, ownerUserId: k.owner });
    if (!customer) {
      counts.malformed += 1;
      return null;
    }
    const r = await logMessage(tx, this.messages, this.classifier, {
      message: {
        channel: TG_CHANNEL,
        external_id: k.externalId,
        direction: "echo",
        source: "live",
        customer_id: customer.customer_id,
        type: c.type,
        sent_at: at,
        text: c.text,
        media: c.media,
        context_id: k.context,
        lang: messageLanguage(c.text),
        state: "done",
        data: {
          ...c.data,
          ...(m.is_from_offline ? { away: true } : {}),
          ...(m.sender_business_bot ? { by_bot: true } : {}),
          ...(editedAt ? { edited_at: editedAt } : {}),
          ...(stale ? { stale: true } : {}),
          ...(customer.created ? { new_customer: true } : {}),
        },
      },
      classify: null,
      consents: false,
      recordedBy: "tg-worker",
    });
    if (!r.id) {
      counts.duplicates += 1;
      return null;
    }
    counts.echoes += 1;
    if (stale) counts.stale += 1;
    if (customer.created) counts.customers_created += 1;
    if (c.files.length) await this.tg.addMedia(c.files.map((f) => ({ ...f, message_id: r.id! })), tx);
    return r.id;
  }

  /** edited_business_message: applied to the logged row (locked), or logged as the message when it is not there yet. */
  private async edit(m: TgMessage, k: Keys, ref: number, counts: TgCounts): Promise<void> {
    const editedAt = tgTime(m.edit_date ?? m.date);
    await this.db.transaction(async (tx) => {
      await lockTgUser(tx, m.chat.id);
      let row = await this.tg.getForUpdate(TG_CHANNEL, k.externalId, tx);
      if (!row) {
        // the edit came before its message (two deliveries at once, or the original was lost): the edited text is the message
        if (await this.logOne(tx, m, k, ref, counts, editedAt)) {
          counts.edits += 1;
          return;
        }
        row = await this.tg.getForUpdate(TG_CHANNEL, k.externalId, tx);
        if (!row) return;
      }
      await this.applyEdit(tx, row, m, editedAt, counts);
    });
  }

  private async applyEdit(tx: Queryable, row: StoredMessage, m: TgMessage, editedAt: string, counts: TgCounts): Promise<void> {
    const c = tgContentOf(m);
    // a live location arrives as a stream of edits: the newest point replaces the old one, nothing else changes
    const location = c.type === "location" && !m.venue ? (c.data.location as Record<string, unknown>) : undefined;
    const r = await this.tg.applyEdit(
      row.message_id,
      location ? { edited_at: editedAt, location } : { edited_at: editedAt, text: c.text, lang: c.command ? null : messageLanguage(c.text) },
      tx,
    );
    if (r.outcome === "older") {
      counts.duplicates += 1;
      return;
    }
    counts.edits += 1;
    if (r.outcome !== "edited" || row.direction !== "in" || !row.customer_id) return;
    const classified = c.classify ? this.classifier.classify(c.classify) : null;
    const optOut = classified?.labels.find((h) => h.label === "other.opt_out" && h.source === "rules");
    if (row.draft) {
      // still waiting in its draft: classified again (unless a person labelled it); blank or an opt-out leaves the draft
      if (classified && (row.label_source === null || row.label_source === "rules" || row.label_source === "learned")) {
        const actor = classified.model_version ? `classifier:model-${classified.model_version}` : "classifier";
        await this.messages.setLabels(row.message_id, classified.labels, { source: classified.label_source, actor, model_version: classified.model_version }, tx);
      }
      if (!c.draftable || optOut) await this.messages.closeDraft([row.message_id], null, tx);
    }
    // an edit to STOP withdraws consent like the message would have
    if (optOut) {
      const added = await this.messages.addConsent(
        {
          customer_id: row.customer_id,
          channel: TG_CHANNEL,
          purpose: optOut.opt_out_scope === "marketing" ? "marketing" : "all",
          status: "revoked",
          method: "opt_out_keyword",
          evidence: row.message_id,
          recorded_by: "tg-worker",
          at: editedAt,
        },
        tx,
      );
      if (added) counts.consents += 1;
    }
  }

  private async deleteUpdate(obj: Record<string, unknown>, ref: number, counts: TgCounts): Promise<TgUpdateResult> {
    const parsed = TgBusinessMessagesDeleted.safeParse(obj);
    if (!parsed.success) {
      counts.malformed += 1;
      return { counts, blank: false, hold: null };
    }
    const d = parsed.data;
    if (d.chat.type !== "private") {
      counts.foreign += 1;
      return { counts, blank: true, hold: null };
    }
    const gate = await this.gate(d.business_connection_id);
    if ("foreign" in gate) {
      counts.foreign += 1;
      return { counts, blank: true, hold: null };
    }
    if ("hold" in gate) {
      counts.held += 1;
      return { counts, blank: false, hold: gate.hold };
    }
    const owner = gate.apply.owner_user_id;
    if (String(d.chat.id) === owner) {
      counts.foreign += 1;
      return { counts, blank: true, hold: null };
    }
    // the update has no time of its own: when the webhook stored it
    const at = new Date(ref).toISOString();
    const ids = [...new Set(d.message_ids)].map((id) => tgExternalId(owner, d.chat.id, id));
    await this.db.transaction(async (tx) => {
      await lockTgUser(tx, d.chat.id);
      const rows = await this.tg.markDeleted(TG_CHANNEL, ids, at, tx);
      const drafts = rows.filter((x) => x.was_draft).map((x) => x.message_id);
      if (drafts.length) await this.messages.closeDraft(drafts, null, tx);
      for (const x of rows) {
        if (x.newly) counts.deletes += 1;
        else counts.duplicates += 1;
      }
      // messages the CRM never saw (sent before the bot was connected)
      counts.ignored += ids.length - rows.length;
    });
    return { counts, blank: false, hold: null };
  }

  // ------------------------------------------------------------------ attachments

  /** Fetch due attachments into the bucket (at most mediaPerPass); without the switch, a bucket or the API: skipped. */
  private async fetchMedia(report: TgRunReport): Promise<void> {
    if (!this.media || !this.store || !this.api) {
      const skipped = await this.tg.skipPendingMedia();
      report.media_skipped += skipped;
      if (skipped) this.log(`tg-worker media skipped=${skipped} (${!this.media ? "TG_MEDIA=off" : !this.store ? "no bucket" : "no Bot API"})`);
      return;
    }
    let left = this.o.mediaPerPass;
    while (left > 0) {
      const rows = await this.tg.claimMedia(Math.min(TG_MEDIA_CLAIM, left), this.o.leaseSeconds);
      if (!rows.length) break;
      left -= rows.length;
      for (const row of rows) await this.fetchOne(row, this.api, this.store, report);
    }
  }

  private async tooLarge(row: TgMediaRow, why: string, report: TgRunReport): Promise<void> {
    await this.tg.finishMedia(row.id, { status: "too_large", error: why });
    report.media_too_large += 1;
    this.log(`tg-worker media=${row.id} too_large (${why})`);
  }

  private async fetchOne(row: TgMediaRow, api: TgBotApiLike, store: BlobStore, report: TgRunReport): Promise<void> {
    try {
      if (row.size !== null && row.size > TG_FILE_MAX_BYTES) return await this.tooLarge(row, "declared", report);
      const info = await api.getFile(row.file_id);
      if (info.file_size !== undefined && info.file_size > TG_FILE_MAX_BYTES) return await this.tooLarge(row, "getFile", report);
      if (!info.file_path) throw new TgWorkerError("NoFilePath", "getFile gave no file_path");
      const bytes = await api.downloadFile(info.file_path, TG_FILE_MAX_BYTES);
      if (info.file_size !== undefined && bytes.length !== info.file_size) throw new TgWorkerError("SizeMismatch", "the download is not the declared size");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const type = tgMediaContentType(row.mime_type, bytes);
      const name = tgMediaObjectName(row.file_unique_id, sha256, type, row.created_at);
      // written once: null (412) = the same file is there already (another message, or a retry after a crash)
      await store.putBytes(name, bytes, type, { ifGenerationMatch: 0 });
      await this.tg.finishMedia(row.id, { status: "stored", object_name: name, sha256, stored_size: bytes.length });
      report.media_stored += 1;
    } catch (err) {
      // over 20 MB (counted while reading, or Telegram's "file is too big"): the file stays on Telegram
      if (err instanceof TgApiError && (err.kind === "TOO_LARGE" || (err.kind === "INPUT" && /too big/iu.test(err.message)))) {
        await this.tooLarge(row, "download", report);
        return;
      }
      const tag = tgErrorTag(err);
      const { failed } = await this.tg.failMedia(row.id, tag);
      if (failed) report.media_failed += 1;
      this.log(`tg-worker media=${row.id} failed attempt=${row.attempts} error=${tag}${failed ? " gave up" : ""}`);
    }
  }
}

// ------------------------------------------------------------------ the loop

export interface TgHousekeeping {
  purged: number;
  expired_parked: number;
  expired_held: number;
  dedupe_released: number;
}

/** Hourly: processed bodies past the retention, parked ones too, held ones past TG_HELD_DAYS, update ids 48 h after. */
export async function tgHousekeeping(tg: TelegramRepository, opts: { retentionDays: number; heldDays: number }): Promise<TgHousekeeping> {
  return {
    purged: await tg.purgeTgInbox(opts.retentionDays),
    expired_parked: await tg.expireParkedTgInbox(opts.retentionDays),
    expired_held: await tg.expireHeld(opts.heldDays),
    dedupe_released: await tg.releaseDedupeKeys(48),
  };
}

export interface TgWorkerLoopOptions {
  intervalSeconds: number;
  retentionDays: number;
  heldDays: number;
  signal: AbortSignal;
  /** CRM_TG_STATUS_FILE: rewritten every pass; null = none. */
  statusFile?: string | null;
  /** The Bot API facts of the status file (getMe hourly, getWebhookInfo every 5 minutes); default: from the worker's API. */
  remote?: TgRemoteStatus | null;
  /** CRM_PUBLIC_URL/webhooks/telegram, for the default `remote` (null: a webhook counts as ours by its path). */
  expectedUrl?: string | null;
  log?: (line: string) => void;
}

/** Run the worker until stopped: one pass every `intervalSeconds`, the housekeeping hourly, the status file every pass. */
export async function runTgWorkerLoop(inbound: TelegramInbound, opts: TgWorkerLoopOptions): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const remote = opts.remote !== undefined ? opts.remote : opts.statusFile && inbound.api ? new TgRemoteStatus(inbound.api, { expectedUrl: opts.expectedUrl ?? null }) : null;
  let lastPurge = 0;
  while (!opts.signal.aborted) {
    const r = await inbound.runOnce();
    if (r.inbox_rows || r.inquiries || r.media_stored || r.media_failed || r.media_too_large) {
      log(`tg-worker pass rows=${r.inbox_rows} messages=${r.messages} echoes=${r.echoes} edits=${r.edits} deletes=${r.deletes} held=${r.held} inquiries=${r.inquiries} media=${r.media_stored} failed=${r.failed_rows}`);
    }
    if (Date.now() - lastPurge > 3600_000) {
      const h = await tgHousekeeping(inbound.tg, opts);
      if (h.purged) log(`tg-worker purged inbox rows=${h.purged}`);
      // parked rows are never processed; past the retention they go too, with a line for a person to follow up
      if (h.expired_parked) log(`tg-worker expired parked inbox rows=${h.expired_parked} (never processed)`);
      if (h.expired_held) log(`tg-worker expired held inbox rows=${h.expired_held} (business account never allowed)`);
      lastPurge = Date.now();
    }
    if (opts.statusFile) {
      await remote?.refresh();
      writeTgStatusFile(opts.statusFile, await buildTgStatus(inbound.tg, remote, new Date()), log);
    }
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, opts.intervalSeconds * 1000);
      opts.signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
    });
  }
}
