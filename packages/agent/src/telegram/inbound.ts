/**
 * `crm tg-worker` (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md §5, §10): Telegram Business updates from crm_tg_inbox into
 * the message log. Nothing here sends, marks as read or deletes a Telegram message (approved messages go out from the
 * company account through the tg-user service, kit 0.10.0); the only Bot API calls are getBusinessConnection, getFile
 * and the file download (and getMe / getWebhookInfo for the status file).
 *
 * Inbox rows the webhook stored are claimed under a lease and read one update at a time:
 * - business_connection: the connection (business account, on/off, rights) into crm_tg_connections, logged with its
 *   state and rights only ("권한을 줄이세요" when more than reading and replying is granted); an allowed account's
 *   connection releases the rows held for it.
 * - business_message / edited_business_message / deleted_business_messages: the connection is looked up - one the worker
 *   has not seen (the bot was connected before the webhook, or the update was lost) is asked from the Bot API
 *   (getBusinessConnection; without the API the row is retried; while the API is unreachable, overloaded, rate-limiting
 *   or refusing the token the row is deferred - no attempt counted, Telegram's retry_after honoured, parked only after
 *   TG_TRANSIENT_DAYS; a connection the Bot API does not know is held) - and the business account's decision
 *   (`sudo g9crm tg allow|deny <사용자 ID>`) applies: denied → finished with the body emptied (foreign); not decided
 *   yet → held (released by tg allow; deleted after TG_HELD_DAYS or by tg deny); allowed → applied, whatever the stored
 *   connection state (Telegram sends business updates only while a connection is on, so a row that finds it off was
 *   sent before; is_enabled is for the status). Every pass, and right after each hold, the held
 *   rows of decided accounts are swept (released or deleted), so a decision that lands while a row is being held is
 *   never missed. Group and channel chats and the account's own Saved Messages are foreign too. Anyone can connect a
 *   public bot to their own business account: nothing of an account is recorded before it is allowed.
 * - customer message (from = the chat's user): the customer (customers.ts), the message log row (idempotent by external
 *   id b:<account>:<chat>:<message>), classification, opt-out keywords (/stop, стоп …) as consent withdrawals on channel
 *   telegram, the last inbound time (shown on the screen), the attachment download queue, and the inquiry draft. One
 *   their account sent by itself (is_from_offline: their away or greeting message, or one they scheduled) is
 *   data.automatic: logged and classified, done (it needs nothing from staff), never a draft, never the customer's
 *   language;
 * - staff message (from = the business account on Telegram Web or the app, or the bot): direction echo, done; never
 *   classified, never a draft, never the 24-hour time; data.automatic for the account's away, greeting or scheduled
 *   messages (is_from_offline), data.by_bot for the bot's; the account's own message that the tg-user service sent for
 *   a dispatch (the dispatch's sent_message_id names this business account and this message id - ids count per
 *   account - same customer) gets data.dispatch_id and data.origin 'crm'. Since the kit 0.12.10 the sender logs
 *   that message itself at the send (data.logged_by 'tg-user'): the echo is then a duplicate of it, and it - or an edit
 *   of it - sets data.bot_echo_at (the bot sees the chat; the tg-user status counts sends it never delivered);
 * - edit: applied when newer than the stored version - a text keeps the previous version (the newest 10), a replaced
 *   attachment (another file or kind) keeps the earlier item with it and queues the new file, a live location replaces
 *   the point; a customer's changed text still in its draft is classified again (blank or an opt-out: out of the draft)
 *   and an opt-out in it counts; an edit that arrives before its message is logged as the message;
 * - delete: data.deleted_at on the row - the text stays (the CRM keeps the record and shows it deleted); a deleted draft
 *   text leaves the draft; unknown ids are counted (ignored) and marked for TG_DELETE_MARK_DAYS: a message whose row
 *   comes after its delete's (rows are retried on their own clocks) is logged already marked deleted, never a draft -
 *   a customer's message, a staff echo and an edit logged as the message alike.
 * Updates older than 25 hours when the webhook stored them (Telegram keeps undelivered updates 24 hours; an edit is
 * judged by its edit_date) are logged as stale: no draft, no 24-hour time - an opt-out still counts. More than 5
 * minutes ahead: flagged future. Every write of one chat runs under its user's advisory lock.
 *
 * Attachments (TG_MEDIA on, a bucket and the API): getFile → download (≤ 20 MB) → gs://<bucket>/media/telegram/<YYYY>/
 * <MM>/<file_unique_id>.<ext>, written once (ifGenerationMatch 0), with the declared content type when it is on the
 * allowlist (concrete types only, no "+xml" kind) and - for images and PDF - the bytes agree, else
 * application/octet-stream; retried apart from the inbox - failed after 5 errors about the file (temporary ones are not
 * counted); a temporary one (the Bot API or the bucket unreachable, overloaded, rate-limiting or refusing credentials,
 * Telegram's 400 "… the file is temporarily unavailable", a broken transfer) is retried with a backoff capped at 1 h
 * and Telegram's retry_after until the row is TG_TRANSIENT_DAYS old (`crm tg-media-retry` puts failed rows back) -
 * too_large past 20 MB. The file path (its URL holds the token) is used once and kept nowhere.
 * Without the media switch, a bucket or the API, queued attachments become skipped. The attachments of the company
 * account's own messages (echoes - staff on the app or Telegram Web, the account's automatic messages, the CRM's own
 * sends) are recorded metadata-only (status skipped, never downloaded, kit 0.12.0); customers' attachments as above.
 *
 * Screen copies (kit 0.12.11 ②, owner 2026-10-26 "눌러서 보기 · 14일"; messages/previews.ts): right after a customer's photo
 * or image document (JPEG, PNG, WebP) is stored, a copy of at most 600 KB goes to previews/<message_id>/<idx>.json
 * (written once) and crm_message_previews - the stored file itself when it is small enough, else a photo's smaller size
 * content.ts chose or a document's thumbnail, fetched the same way (getFile, download). Once: a failure is logged by
 * its class (the file stays stored). When the loop starts, customers'
 * images stored in the last 14 days that have no copy get one from the stored file when it is at most 600 KB (the
 * bucket only - no Telegram call for old messages). Hourly, copies older than PREVIEW_DAYS go - objects, then rows (the
 * bucket's own lifecycle rule deletes previews/ at 14 days too).
 *
 * Inquiry drafts: the shared flusher (../messages/drafts.ts) on channel telegram - inquiry source telegram, outbox
 * routing key inquiry.telegram, consent channel telegram.
 *
 * Logs carry inbox and media row ids, customer ids (CTG-…), inquiry ids, counts, error classes and a connection's state
 * and rights - never a user, chat or connection id, a username, a name, a text, the token or a file path.
 */
import { createHash } from "node:crypto";
import { TgBusinessConnection, TgBusinessMessagesDeleted, TgMessage, TgUpdate, tgTime } from "@crm/contracts";
import { GcsError, type BlobStore } from "../cloud/gcs.js";
import { DraftFlusher, type InquiryParserLike } from "../messages/drafts.js";
import { logMessage, messageLanguage, MessageClassifier } from "../messages/log.js";
import { InquiryParser } from "../parser/index.js";
import { isPreviewIdx, MESSAGE_ID_RE, PREVIEW_DAYS, PREVIEW_MAX_BYTES, PREVIEW_MIMES, previewDoc, previewFits, previewObjectName, type PreviewDoc } from "../messages/previews.js";
import type { Db, Queryable } from "../storage/db.js";
import { MessageRepository, type StoredMessage } from "../storage/messages.js";
import { MessagePreviewRepository, type PreviewSource } from "../storage/previews.js";
import { CrmRepository } from "../storage/repository.js";
import {
  TelegramRepository,
  TG_DELETE_MARK_DAYS,
  TG_TRANSIENT_DAYS,
  tgExternalId,
  type TgConnection,
  type TgConnectionInput,
  type TgMediaRow,
  type TgOwnerStatus,
} from "../storage/telegram.js";
import { TG_FILE_MAX_BYTES, TgApiError, type TgBotApiLike } from "./bot-api.js";
import { tgContentOf } from "./content.js";
import { linkTgContactPhone, lockTgUser, resolveTgCustomer, type TgParty } from "./customers.js";
import { buildTgStatus, extraRights, grantedRights, TgRemoteStatus, writeTgStatusFile } from "./status.js";
import { crmDispatchForEcho } from "./user/sender.js";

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
  /** Kit 0.12.11: screen copies written this pass, and copies that failed (logged by class; the file stays stored). */
  media_previews: number;
  media_previews_failed: number;
  inbox_rows: number;
  /** Rows that failed this pass (deferred ones included). */
  failed_rows: number;
  /** Of those, rows deferred without an attempt counted (the Bot API unreachable or refusing for now). */
  deferred_rows: number;
  parked_rows: number;
  /** Held rows deleted because their account was denied (the sweep). */
  held_deleted: number;
  inquiries: number;
  drafts_closed: number;
  model_version: number | null;
}

/** What to do with the inbox row after one update. */
export interface TgUpdateResult {
  counts: TgCounts;
  /** Finish with the body emptied: someone else's or a denied account, not a private chat, not subscribed. */
  blank: boolean;
  /** Hold the row for this connection (its account is not decided yet, or the Bot API does not know the connection). */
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

/** Bot API errors that say nothing about the request: unreachable, overloaded, rate-limiting, or the token refused for now. */
const TRANSIENT_API_KINDS: ReadonlySet<string> = new Set(["NETWORK", "SERVER", "RATE", "AUTH"]);

/**
 * Telegram's answer when it could not get a file from its own servers for now: the Bot API server reports every
 * upstream failure of a file request - their 5xx and 429 too - as 400 "Bad Request: wrong file_id or the file is
 * temporarily unavailable". The file id may still be good: such a 400 is retried like any temporary error.
 */
const FILE_TEMPORARILY_UNAVAILABLE = /temporarily unavailable/iu;

/**
 * An attachment error that says nothing about the file - retried until the row is TG_TRANSIENT_DAYS old, not counted
 * toward TG_MEDIA_MAX_ATTEMPTS: the Bot API unreachable, overloaded, rate-limiting or refusing the token, or answering
 * 400 "… the file is temporarily unavailable"; the bucket unreachable, timing out, overloaded or refusing the VM's
 * credentials (GCS 0, 408, 429, 5xx, 401, 403); a download that ended short of its size.
 */
export function tgTransientMediaError(err: unknown): boolean {
  if (err instanceof TgApiError) {
    if (TRANSIENT_API_KINDS.has(err.kind)) return true;
    return err.kind === "INPUT" && (err.code ?? err.status) === 400 && FILE_TEMPORARILY_UNAVAILABLE.test(err.message);
  }
  if (err instanceof GcsError) return err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500 || err.status === 401 || err.status === 403;
  return err instanceof TgWorkerError && err.name === "SizeMismatch";
}

/** getBusinessConnection failed for a reason that says nothing about the connection: the row is deferred, not failed. */
class TgDeferred extends TgWorkerError {
  /** The cause's tag (TgApiError:NETWORK …). */
  readonly tag: string;
  readonly retryAfter: number | null;
  constructor(cause: TgApiError) {
    super("TgDeferred", "the Bot API is unavailable for now");
    this.tag = tgErrorTag(cause);
    this.retryAfter = cause.retryAfter;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The business connection an inbox body names (a business update's business_connection_id, a connection's id); null when none or unreadable. */
export function tgConnectionIdOf(raw: Buffer): string | null {
  try {
    const u: unknown = JSON.parse(raw.toString("utf8"));
    if (!isObject(u)) return null;
    for (const k of ["business_message", "edited_business_message", "deleted_business_messages"]) {
      const v = u[k];
      if (isObject(v) && typeof v.business_connection_id === "string") return v.business_connection_id;
    }
    const c = u.business_connection;
    return isObject(c) && typeof c.id === "string" ? c.id : null;
  } catch {
    return null;
  }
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

/**
 * The content types an attachment may be stored with: concrete types only - no pattern, no "+xml" or other structured
 * suffix a browser might render as a document (the sender declares the type).
 */
const MEDIA_CONTENT_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/quicktime", "audio/ogg", "audio/mpeg", "audio/mp4",
  "application/pdf", "application/zip", "text/plain", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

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
  if (!MEDIA_CONTENT_TYPES.has(t)) return "application/octet-stream";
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
  /** Screen copies of attachments an edit replaced this pass, deleted before the new files are fetched (kit 0.12.11). */
  private readonly staleCopies: string[] = [];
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
      ...zero(), media_stored: 0, media_failed: 0, media_too_large: 0, media_skipped: 0, media_previews: 0, media_previews_failed: 0,
      inbox_rows: 0, failed_rows: 0, deferred_rows: 0, parked_rows: 0, held_deleted: 0, inquiries: 0, drafts_closed: 0, model_version: modelVersion,
    };
    // held rows of accounts decided since (also rows an older version held for a connection that was off)
    this.swept(await this.tg.sweepHeld(), report);
    for (;;) {
      const rows = await this.tg.claimTgInbox(this.o.batchSize, this.o.leaseSeconds);
      if (!rows.length) break;
      for (const row of rows) {
        report.inbox_rows += 1;
        try {
          const r = await this.processUpdate(row.raw, row.received_at);
          const s = await this.settle(row.id, r);
          for (const k of Object.keys(r.counts) as Array<keyof TgCounts>) report[k] += r.counts[k];
          this.log(`tg-worker inbox=${row.id} ${fmt(r.counts)}${r.blank ? " blanked" : ""}`);
          this.swept(s, report);
        } catch (err) {
          // the error class only: driver and API messages can quote values; a parked body is kept only for an allowed account
          const connectionId = tgConnectionIdOf(row.raw);
          report.failed_rows += 1;
          if (err instanceof TgDeferred) {
            const { parked, seconds } = await this.tg.deferTgInbox(row.id, err.tag, { retryAfter: err.retryAfter, connectionId });
            report.deferred_rows += 1;
            if (parked) report.parked_rows += 1;
            this.log(`tg-worker inbox=${row.id} deferred error=${err.tag} retry_in=${seconds}s${parked ? ` parked (${TG_TRANSIENT_DAYS} days)` : ""}`);
            continue;
          }
          const tag = tgErrorTag(err);
          const { parked } = await this.tg.failTgInbox(row.id, tag, { connectionId });
          if (parked) report.parked_rows += 1;
          this.log(`tg-worker inbox=${row.id} failed attempt=${row.attempts} error=${tag}${parked ? " parked" : ""}`);
        }
      }
    }
    const flushed = await this.drafts.flush();
    report.inquiries = flushed.inquiries;
    report.drafts_closed = flushed.closed;
    await this.dropStaleCopies();
    await this.fetchMedia(report);
    return report;
  }

  /**
   * Record a processed update on its claimed inbox row: finished, or held - and right after a hold, the held rows of
   * decided accounts are swept. `tg allow|deny` commits the decision before it releases or deletes, so a decision
   * committed between the read in gate() and the hold is seen by this sweep, and one committed later finds the row
   * already held. Returns what the sweep did.
   */
  async settle(rowId: string, r: TgUpdateResult): Promise<{ released: number; deleted: number }> {
    if (!r.hold) {
      await this.tg.finishTgInbox(rowId, r.counts, { blank: r.blank });
      return { released: 0, deleted: 0 };
    }
    await this.tg.holdTgInbox(rowId, r.hold);
    return this.tg.sweepHeld();
  }

  private swept(s: { released: number; deleted: number }, report: TgRunReport): void {
    report.released += s.released;
    report.held_deleted += s.deleted;
    if (s.released || s.deleted) this.log(`tg-worker held rows of decided accounts released=${s.released} deleted=${s.deleted}`);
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
    // on or off: what was held for an allowed account's connection was sent while it was on (or before the Bot API knew it)
    if (owner === "allowed") counts.released += await this.tg.releaseHeld([conn.connection_id]);
    // a denied account's details are in crm_tg_connections already: the body is not kept
    return { counts, blank: owner === "denied", hold: null };
  }

  /**
   * The connection and its account's decision. Held only while nobody has decided on the account (or the Bot API does
   * not know the connection); an allowed account's update is applied whatever the stored is_enabled - Telegram sends
   * business updates only while a connection is on, so one that finds it stored as off was sent before the switch, or
   * the stored state is older than it. A connection not seen yet is asked from the Bot API: without the API the row is
   * retried; a temporary API failure defers it (TgDeferred, no attempt counted); a refusal (INPUT: "business connection
   * not found") holds it under that id - released if a business_connection for it comes and its account is allowed,
   * else deleted after TG_HELD_DAYS.
   */
  private async gate(connectionId: string): Promise<Gate> {
    let conn = await this.tg.getConnection(connectionId);
    if (!conn) {
      if (!this.api) throw new TgWorkerError("UnknownConnection", "business connection not seen yet and no Bot API to ask");
      let fetched: TgBusinessConnection;
      try {
        fetched = await this.api.getBusinessConnection(connectionId);
      } catch (err) {
        if (err instanceof TgApiError && TRANSIENT_API_KINDS.has(err.kind)) throw new TgDeferred(err);
        if (err instanceof TgApiError && err.kind === "INPUT") {
          this.log(`tg-worker connection unknown to the Bot API (${tgErrorTag(err)}): held until it is seen (TG_HELD_DAYS)`);
          return { hold: connectionId };
        }
        throw err;
      }
      if (fetched.id !== connectionId) throw new TgWorkerError("ConnectionMismatch", "getBusinessConnection answered another connection");
      conn = await this.tg.upsertConnection(tgConnectionInput(fetched));
      this.logConnection(conn, await this.tg.ownerStatus(conn.owner_user_id), true);
    }
    const owner = await this.tg.ownerStatus(conn.owner_user_id);
    if (owner === "denied") return { foreign: true };
    if (owner === "pending") return { hold: conn.connection_id };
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
    // sent by their account itself (their away or greeting message, or one they scheduled): no request, no language
    const automatic = m.is_from_offline === true;
    const customer = await resolveTgCustomer(tx, this.crm, this.messages, this.tg, partyOf(m.chat, automatic ? null : (m.from?.language_code ?? null)), {
      at,
      // a bot command says nothing about the language ("/start" reads as English)
      firstText: c.command || automatic ? null : c.text,
      evidence: k.externalId,
      create: true,
      ownerUserId: k.owner,
    });
    if (!customer) {
      counts.malformed += 1;
      return null;
    }
    // a delete that came first (its row was due before this one): logged already marked, never a draft (under the
    // chat's lock, which the delete took too)
    const deletedAt = await this.tg.deleteMark(k.externalId, tx);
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
        // their own automatic reply needs nothing from staff
        state: stale || c.done || automatic ? "done" : "open",
        draft: !stale && !automatic && !deletedAt && c.draftable && !optOut,
        data: {
          ...c.data,
          ...(automatic ? { automatic: true } : {}),
          ...(editedAt ? { edited_at: editedAt } : {}),
          ...(deletedAt ? { deleted_at: deletedAt } : {}),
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
    if (deletedAt) counts.deletes += 1;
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

  /**
   * Staff wrote on Telegram Web or the app - or the account sent its away, greeting or a scheduled message
   * (is_from_offline: data.automatic), or the bot did (data.by_bot): logged as echo, done. The account's own message
   * whose id is the sent_message_id of a Telegram dispatch to this customer is the one the tg-user service sent for it
   * (kit 0.10.0): data.dispatch_id and data.origin 'crm' (the screen shows it as the CRM's message).
   */
  private async staffMessage(tx: Queryable, m: TgMessage, k: Keys, ref: number, counts: TgCounts, editedAt: string | null): Promise<string | null> {
    const at = tgTime(m.date);
    const { stale } = this.age(editedAt ?? at, ref);
    const c = tgContentOf(m);
    const customer = await resolveTgCustomer(tx, this.crm, this.messages, this.tg, partyOf(m.chat, null), { at, evidence: k.externalId, create: true, ownerUserId: k.owner });
    if (!customer) {
      counts.malformed += 1;
      return null;
    }
    // sent by the account itself (not the bot, not its away or scheduled message): maybe the CRM's dispatch (under the
    // chat's lock, which the sender takes too when it records sent_message_id)
    const own = !m.sender_business_bot && !m.is_from_offline && String(m.from?.id ?? "") === k.owner;
    const dispatchId = own ? await crmDispatchForEcho(tx, customer.customer_id, k.owner, m.message_id) : null;
    // deleted before it was logged (see customerMessage)
    const deletedAt = await this.tg.deleteMark(k.externalId, tx);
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
        ...(dispatchId ? { dispatch_id: dispatchId } : {}),
        data: {
          ...c.data,
          ...(dispatchId ? { dispatch_id: dispatchId, origin: "crm" } : {}),
          ...(m.is_from_offline ? { automatic: true } : {}),
          ...(m.sender_business_bot ? { by_bot: true } : {}),
          ...(editedAt ? { edited_at: editedAt } : {}),
          ...(deletedAt ? { deleted_at: deletedAt } : {}),
          ...(stale ? { stale: true } : {}),
          ...(customer.created ? { new_customer: true } : {}),
        },
      },
      classify: null,
      consents: false,
      recordedBy: "tg-worker",
    });
    if (!r.id) {
      // kit 0.12.10: the tg-user sender logged the CRM's message itself at the send - the bot delivering it too
      // says the bot sees this chat (data.bot_echo_at; `g9crm status` counts sends it never delivered)
      await this.tg.markBotEcho(k.externalId, this.now().toISOString(), tx);
      counts.duplicates += 1;
      return null;
    }
    counts.echoes += 1;
    if (deletedAt) counts.deletes += 1;
    if (stale) counts.stale += 1;
    if (customer.created) counts.customers_created += 1;
    // the company's own attachments (a contract PDF staff sent from the app, the CRM's sends): metadata only, never copied
    if (c.files.length) await this.tg.addMedia(c.files.map((f) => ({ ...f, message_id: r.id! })), tx, { skip: true });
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
      // an edit of the CRM's message the tg-user sender logged (kit 0.12.10): the bot sees this chat too
      if (row.direction === "echo") await this.tg.markBotEcho(k.externalId, this.now().toISOString(), tx);
    });
  }

  private async applyEdit(tx: Queryable, row: StoredMessage, m: TgMessage, editedAt: string, counts: TgCounts): Promise<void> {
    const c = tgContentOf(m);
    // a live location arrives as a stream of edits: the newest point replaces the old one, nothing else changes
    const location = c.type === "location" && !m.venue ? (c.data.location as Record<string, unknown>) : undefined;
    // the attachment as the edit carries it: another file or kind than media[0] replaces it ("replace photo / file")
    const item = c.media?.[0];
    const r = await this.tg.applyEdit(
      row.message_id,
      location
        ? { edited_at: editedAt, location }
        : { edited_at: editedAt, text: c.text, lang: c.command ? null : messageLanguage(c.text), ...(item ? { media: item, type: c.type } : {}) },
      tx,
    );
    if (r.outcome === "older") {
      counts.duplicates += 1;
      return;
    }
    counts.edits += 1;
    // the new file is fetched like any attachment (an echo's: metadata only); the earlier copy stays in the bucket
    const file = c.files[0];
    if (r.replaced && file && (await this.tg.replaceMedia({ ...file, message_id: row.message_id }, tx, { skip: row.direction === "echo" }))) {
      // kit 0.12.11: the earlier file's screen copy goes from the bucket before the new file is fetched (its row went with replaceMedia)
      if (row.direction === "in" && MESSAGE_ID_RE.test(row.message_id) && isPreviewIdx(file.idx)) this.staleCopies.push(previewObjectName(row.message_id, file.idx));
    }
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
      // messages the log has not seen: sent before the bot was connected - or their own rows are still to come (each
      // row is retried on its own clock): markDeleted left a mark, so such a message is logged already marked
      counts.ignored += ids.length - rows.length;
    });
    return { counts, blank: false, hold: null };
  }

  // ------------------------------------------------------------------ attachments

  /**
   * Fetch due attachments into the bucket (at most mediaPerPass); without the switch, a bucket or the API: skipped. An
   * echo's attachment still pending (queued by an earlier kit) is skipped first: the company's own files are not copied.
   */
  private async fetchMedia(report: TgRunReport): Promise<void> {
    const echoes = await this.tg.skipEchoMedia();
    report.media_skipped += echoes;
    if (echoes) this.log(`tg-worker media skipped=${echoes} (echo: metadata only)`);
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
    // kit 0.12.11 review: screen copies that failed for a temporary reason, again (5 · 15 · 45 minutes later) - from the
    // stored file when it is small enough, else the photo size or thumbnail through the Bot API
    for (const row of await this.tg.claimPreviewRetries(TG_MEDIA_CLAIM, this.o.leaseSeconds)) {
      let original: Uint8Array = new Uint8Array(0);
      try {
        if (row.object_name && row.stored_size !== null && row.stored_size <= PREVIEW_MAX_BYTES && this.store.getBytes) original = (await this.store.getBytes(row.object_name)) ?? original;
      } catch (err) {
        if (tgTransientMediaError(err)) {
          await this.tg.deferPreview(row.id, row.file_unique_id);
          this.log(`tg-worker media=${row.id} preview failed error=${tgErrorTag(err)} temporary`);
          continue;
        }
      }
      await this.screenCopy(row, original, this.api, this.store, report);
    }
  }

  private async tooLarge(row: TgMediaRow, why: string, report: TgRunReport): Promise<void> {
    await this.tg.finishMedia(row.id, { status: "too_large", error: why }, { fileUniqueId: row.file_unique_id });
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
      await this.tg.finishMedia(row.id, { status: "stored", object_name: name, sha256, stored_size: bytes.length }, { fileUniqueId: row.file_unique_id });
      report.media_stored += 1;
      await this.screenCopy(row, bytes, api, store, report);
    } catch (err) {
      // over 20 MB (counted while reading, or Telegram's "file is too big"): the file stays on Telegram
      if (err instanceof TgApiError && (err.kind === "TOO_LARGE" || (err.kind === "INPUT" && /too big/iu.test(err.message)))) {
        await this.tooLarge(row, "download", report);
        return;
      }
      // a temporary error is no verdict on the file (its id stays valid): retried until the row is TG_TRANSIENT_DAYS old
      const tag = tgErrorTag(err);
      const transient = tgTransientMediaError(err);
      const retryAfter = err instanceof TgApiError ? err.retryAfter : null;
      const { failed } = await this.tg.failMedia(row.id, tag, { transient, retryAfter, fileUniqueId: row.file_unique_id });
      if (failed) report.media_failed += 1;
      this.log(`tg-worker media=${row.id} failed attempt=${row.attempts} error=${tag}${transient ? " temporary" : ""}${failed ? " gave up" : ""}`);
    }
  }

  // ------------------------------------------------------------------ screen copies (kit 0.12.11 ②)

  /** The copies of replaced attachments (a failure leaves the object to the bucket's 14-day rule; a new copy replaces it anyway). */
  private async dropStaleCopies(): Promise<void> {
    const names = this.staleCopies.splice(0);
    if (!this.store?.delete) return;
    for (const name of names) {
      try {
        await this.store.delete(name);
      } catch (err) {
        this.log(`tg-worker preview delete failed error=${tgErrorTag(err)}`);
      }
    }
  }

  /**
   * A customer's image's screen copy, right after its file is stored (`original`, its bytes): the stored file itself when
   * it is a JPEG, PNG or WebP of at most PREVIEW_MAX_BYTES, else a photo's smaller size content.ts chose or an image
   * document's thumbnail, fetched like the file (getFile, download capped at PREVIEW_MAX_BYTES), once; a failure is
   * counted and logged by its class only. Never for the company's own attachments (an echo's rows are never fetched, and
   * none is copied here either).
   */
  private async screenCopy(row: TgMediaRow, original: Uint8Array, api: TgBotApiLike, store: BlobStore, report: TgRunReport): Promise<void> {
    if (row.direction !== "in" || !(row.kind === "image" || (row.kind === "document" && PREVIEW_MIMES.includes(row.mime_type ?? "")))) return;
    // kit 0.12.11 review: never for a message older than the copies are kept (tg media-retry of an old row, a late edit
    // of an old photo) - nobody could open it (messages.json holds 14 days)
    if (row.sent_at && Date.parse(row.sent_at) < this.now().getTime() - PREVIEW_DAYS * 86_400_000) return await this.tg.settlePreview(row.id);
    try {
      const p = row.preview;
      const px = p ? { w: p.w, h: p.h } : null;
      let pick: { bytes: Uint8Array; source: PreviewSource; px: { w: number; h: number } | null } | null = null;
      // the photo's own size is Telegram's (the copy's size when the chosen size is the file itself); else the header's.
      // The file itself only when it fits (≤ 600 KB and a picture of at most 8000 px a side, 25 Mpx - review): a larger
      // picture of few bytes would hang the viewer's browser - the smaller size or thumbnail then
      if (previewFits(original)) pick = { bytes: original, source: "original", px: row.kind === "image" && p?.file_unique_id === row.file_unique_id ? px : null };
      else if (p && p.file_unique_id !== row.file_unique_id) pick = await this.smallFile(api, p.file_id, row.kind === "image" ? "photo" : "thumbnail", px);
      const doc = pick ? previewDoc(row.message_id, row.idx, pick.bytes, pick.px) : null;
      // too large and no smaller size, or not an image after all: the bubble keeps its chip
      if (!pick || !doc) return await this.tg.settlePreview(row.id);
      await writePreview(store, doc);
      await new MessagePreviewRepository(this.db).record({ message_id: doc.message_id, idx: doc.idx, object_name: previewObjectName(doc.message_id, doc.idx), mime: doc.mime, w: doc.w, h: doc.h, bytes: pick.bytes.length, source: pick.source });
      await this.tg.settlePreview(row.id);
      report.media_previews += 1;
    } catch (err) {
      report.media_previews_failed += 1;
      // a temporary failure (the bucket, Telegram's network or 5xx) is tried again on a later pass, three times (review)
      const again = tgTransientMediaError(err) ? await this.tg.deferPreview(row.id, row.file_unique_id) : (await this.tg.settlePreview(row.id), false);
      this.log(`tg-worker media=${row.id} preview failed error=${tgErrorTag(err)}${again ? " temporary" : ""}`);
    }
  }

  /** A photo size or thumbnail for a screen copy (getFile, download ≤ PREVIEW_MAX_BYTES); null when it is larger. */
  private async smallFile(api: TgBotApiLike, fileId: string, source: PreviewSource, px: { w: number; h: number } | null): Promise<{ bytes: Uint8Array; source: PreviewSource; px: { w: number; h: number } | null } | null> {
    const info = await api.getFile(fileId);
    if ((info.file_size !== undefined && info.file_size > PREVIEW_MAX_BYTES) || !info.file_path) return null;
    try {
      return { bytes: await api.downloadFile(info.file_path, PREVIEW_MAX_BYTES), source, px };
    } catch (err) {
      if (err instanceof TgApiError && err.kind === "TOO_LARGE") return null;
      throw err;
    }
  }

  /** Kit 0.12.11 review: the backfill's place (the last row id it took - newest first), and whether it has gone through them all. */
  #backfillFrom: string | null = null;
  #backfillDone = false;

  /**
   * Customers' images stored in the last PREVIEW_DAYS without a screen copy, whose stored file fits a copy as it is (a
   * JPEG, PNG or WebP of at most PREVIEW_MAX_BYTES, its picture within the limits), get one from the bucket's copy - no
   * Telegram call for old messages; a larger file stays without one. In slices after the loop's passes (kit 0.12.11
   * review - never before the first, so receiving never waits for it): at most `limit` rows and `budgetMs` a call,
   * newest first, going on where the last call stopped; a temporary bucket error ends the call there (that row is taken
   * again next time). Returns how many were written; once through all, it does nothing.
   */
  async backfillPreviews(limit = PREVIEW_BACKFILL_PER_PASS, budgetMs = PREVIEW_PASS_BUDGET_MS): Promise<number> {
    const store = this.store;
    if (this.#backfillDone || !this.media || !store?.getBytes) return 0;
    const started = Date.now();
    const { rows } = await this.db.query<{ id: string; message_id: string; idx: number; kind: string; object_name: string; preview_w: number | null; preview_h: number | null; preview_unique: string | null; file_unique_id: string }>(
      `SELECT x.id::text AS id, x.message_id, x.idx, x.kind, x.object_name, x.preview_w, x.preview_h, x.preview_file_unique_id AS preview_unique, x.file_unique_id
         FROM crm_tg_media x JOIN crm_messages m ON m.message_id = x.message_id
        WHERE x.status = 'stored' AND x.object_name IS NOT NULL AND x.stored_size <= $1 AND m.direction = 'in'
          AND (x.kind = 'image' OR (x.kind = 'document' AND x.mime_type = ANY($2::text[])))
          AND m.sent_at >= now() - make_interval(days => $3)
          AND ($5::bigint IS NULL OR x.id < $5::bigint)
          AND NOT EXISTS (SELECT 1 FROM crm_message_previews p WHERE p.message_id = x.message_id AND p.idx = x.idx)
        ORDER BY x.id DESC LIMIT $4`,
      [PREVIEW_MAX_BYTES, [...PREVIEW_MIMES], PREVIEW_DAYS, limit, this.#backfillFrom],
    );
    if (!rows.length) {
      this.#backfillDone = true;
      return 0;
    }
    let written = 0;
    for (const r of rows) {
      if (Date.now() - started > budgetMs) break;
      try {
        const bytes = await store.getBytes(r.object_name);
        const px = r.kind === "image" && r.preview_unique === r.file_unique_id && r.preview_w && r.preview_h ? { w: r.preview_w, h: r.preview_h } : null;
        const doc = bytes ? previewDoc(r.message_id, r.idx, bytes, px) : null;
        if (bytes && doc) {
          await writePreview(store, doc);
          await new MessagePreviewRepository(this.db).record({ message_id: doc.message_id, idx: doc.idx, object_name: previewObjectName(doc.message_id, doc.idx), mime: doc.mime, w: doc.w, h: doc.h, bytes: bytes.length, source: "original" });
          written += 1;
        }
      } catch (err) {
        this.log(`tg-worker media=${r.id} preview failed error=${tgErrorTag(err)}`);
        // the bucket is slow or away: stop here, this row first next time
        if (tgTransientMediaError(err)) break;
      }
      this.#backfillFrom = r.id;
    }
    if (written) this.log(`tg-worker previews=${written} (earlier images, from the bucket)`);
    return written;
  }
}

/**
 * Write a screen copy once (ifGenerationMatch 0). One already there is an earlier copy of this attachment - a file an
 * edit replaced (its row is gone, replaceMedia) or a write whose row a crash lost: deleted, then written again once.
 */
async function writePreview(store: BlobStore, doc: PreviewDoc): Promise<void> {
  const name = previewObjectName(doc.message_id, doc.idx);
  const body = Buffer.from(JSON.stringify(doc), "utf8");
  if (await store.putBytes(name, body, "application/json", { ifGenerationMatch: 0 })) return;
  if (!store.delete) throw new TgWorkerError("PreviewExists", "an earlier screen copy is in the way");
  await store.delete(name);
  if (!(await store.putBytes(name, body, "application/json", { ifGenerationMatch: 0 }))) throw new TgWorkerError("PreviewExists", "an earlier screen copy is in the way");
}

// ------------------------------------------------------------------ the loop

/** Kit 0.12.11 review: the screen-copy backfill takes at most this many rows after a pass … */
export const PREVIEW_BACKFILL_PER_PASS = 20;
/** … and the backfill (a pass) or the prune (an hour) at most this long - a slow or failing bucket never holds receiving. */
export const PREVIEW_PASS_BUDGET_MS = 20_000;

export interface TgHousekeeping {
  purged: number;
  expired_parked: number;
  expired_held: number;
  dedupe_released: number;
  /** Marks of deletes whose message never came (TG_DELETE_MARK_DAYS). */
  expired_delete_marks: number;
  /** Kit 0.12.11: screen copies past PREVIEW_DAYS deleted (object and row). */
  expired_previews: number;
}

/**
 * Hourly: processed bodies past the retention, parked ones too, held ones past TG_HELD_DAYS (an account nobody allowed
 * in time, or a connection the Bot API never knew), update ids 48 h after, delete marks past TG_DELETE_MARK_DAYS, and
 * (kit 0.12.11) screen copies past PREVIEW_DAYS - the object first (already gone is fine), then its row; one whose
 * object cannot be deleted now stays for the next hour (without the bucket - TG_MEDIA off - only the rows go: the
 * bucket's lifecycle rule deletes previews/ at 14 days).
 */
export async function tgHousekeeping(tg: TelegramRepository, opts: { retentionDays: number; heldDays: number; store?: BlobStore | null }): Promise<TgHousekeeping> {
  return {
    purged: await tg.purgeTgInbox(opts.retentionDays),
    expired_parked: await tg.expireParkedTgInbox(opts.retentionDays),
    expired_held: await tg.expireHeld(opts.heldDays),
    dedupe_released: await tg.releaseDedupeKeys(48),
    expired_delete_marks: await tg.expireDeleteMarks(TG_DELETE_MARK_DAYS),
    expired_previews: await expirePreviews(new MessagePreviewRepository(tg.db), opts.store ?? null),
  };
}

async function expirePreviews(previews: MessagePreviewRepository, store: BlobStore | null, budgetMs = PREVIEW_PASS_BUDGET_MS): Promise<number> {
  let n = 0;
  const started = Date.now();
  for (const r of await previews.expired(PREVIEW_DAYS)) {
    // kit 0.12.11 review: bounded - a bucket that fails (or is slow) ends this hour's prune; the rest wait for the next
    // hour (the bucket's own 14-day rule deletes the objects meanwhile) and receiving never waits for it
    if (Date.now() - started > budgetMs) break;
    try {
      if (store?.delete) await store.delete(r.object_name);
    } catch {
      break;
    }
    if (await previews.drop(r.message_id, r.idx, r.object_name, PREVIEW_DAYS)) n += 1;
  }
  return n;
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
    // kit 0.12.11: images received before this kit (or whose copy a stop interrupted) get their screen copy from the
    // bucket - after the pass, a slice at a time (review: receiving never waits for it)
    try {
      await inbound.backfillPreviews();
    } catch (err) {
      log(`tg-worker previews backfill error=${tgErrorTag(err)}`);
    }
    if (Date.now() - lastPurge > 3600_000) {
      const h = await tgHousekeeping(inbound.tg, { ...opts, store: inbound.store });
      if (h.purged) log(`tg-worker purged inbox rows=${h.purged}`);
      // parked rows are never processed; past the retention they go too, with a line for a person to follow up
      if (h.expired_parked) log(`tg-worker expired parked inbox rows=${h.expired_parked} (never processed)`);
      if (h.expired_held) log(`tg-worker expired held inbox rows=${h.expired_held} — 허용되지 않은 회사 계정의 보류 업데이트 ${h.expired_held}건 삭제(TG_HELD_DAYS)`);
      if (h.expired_delete_marks) log(`tg-worker expired delete marks=${h.expired_delete_marks} (their messages never came)`);
      if (h.expired_previews) log(`tg-worker expired previews=${h.expired_previews} (${PREVIEW_DAYS} days)`);
      lastPurge = Date.now();
    }
    if (opts.statusFile) {
      await remote?.refresh();
      writeTgStatusFile(opts.statusFile, await buildTgStatus(inbound.tg, remote, new Date(), { heldDays: opts.heldDays }), log);
    }
    // the wait's abort listener goes when its timer fires (one per pass would pile up on the signal)
    await new Promise<void>((resolve) => {
      const stop = () => {
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(() => {
        opts.signal.removeEventListener("abort", stop);
        resolve();
      }, opts.intervalSeconds * 1000);
      opts.signal.addEventListener("abort", stop, { once: true });
    });
  }
}
