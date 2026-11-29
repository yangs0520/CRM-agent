/**
 * The Telegram worker's status file (CRM_TG_STATUS_FILE, /run/g9-crm-tg-worker/status.json from the unit's
 * RuntimeDirectory), read by `sudo g9crm status` with jq so that command never loads the bot token. Written every pass,
 * atomically (temporary file + rename), mode 0644. It holds no secret and no customer data: the bot's username, the
 * webhook's state (Telegram's last delivery error scrubbed of tokens and URLs), counts of business accounts, inbox rows
 * and attachments, and when the newest webhook body arrived.
 *
 *   {"at", "bot": {username, business} | null, "webhook": {set, ours, pending, last_error_at, last_error, error_kind} | null,
 *    "connections": {allowed, pending, denied, disabled, allowed_off, can_reply, extra_rights}, "inbox": {pending, held, parked},
 *    "media": {pending, failed, too_large, previews}, "last_update_at", "held_days"}
 *
 * bot / webhook come from the Bot API (getMe hourly, getWebhookInfo every 5 minutes) and are null until a call
 * succeeded. A failed call keeps the last values and sets webhook.error_kind (AUTH = the token is refused); before any
 * success the webhook object then carries only error_kind. Telegram keeps the last delivery error for good, so it is
 * shown only while no update has arrived since it happened. Business accounts are counted once each (allowed, pending
 * = waiting for a decision - `sudo g9crm tg status` → `sudo g9crm tg allow <사용자 ID>` - with a connection that is on,
 * denied, and - kit 0.12.11 review - allowed_off: allowed accounts none of whose connections is on, the company
 * account's connection switched off, the only off connections that need a hand); disabled, can_reply and extra_rights
 * count connections (disabled every one that is off - a stranger who connected the public bot and left, an old
 * connection: information only). inbox.held counts rows waiting for that decision (or for the Bot API to know their
 * connection); a row deferred through a Bot API outage is pending. media.previews (kit 0.12.11) counts the screen
 * copies of customers' images held now (crm_message_previews, kept 14 days). held_days (kit 0.12.11 review) is the
 * worker's TG_HELD_DAYS: held rows are deleted that long after they were held.
 *
 * Kit 0.12.11: readers besides g9crm - `crm tg-status` (its 수신 점검) and the bucket bridge (summary.json
 * telegram_receive) - read it with readTgStatusFile from CRM_TG_STATUS_FILE, by default the worker unit's path.
 */
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tgTime, type TgWebhookInfo } from "@crm/contracts";
import { MessagePreviewRepository } from "../storage/previews.js";
import type { TelegramRepository, TgConnectionWithOwner } from "../storage/telegram.js";
import { redactTg, TgApiError, type TgBotApiLike } from "./bot-api.js";
import { TG_WEBHOOK_PATH } from "./config.js";

const HOUR_MS = 3_600_000;
const FIVE_MINUTES_MS = 300_000;
/** Longest last_error kept in the file. */
export const TG_STATUS_ERROR_MAX = 120;
/** Where the worker's unit has it written (RuntimeDirectory g9-crm-tg-worker): what readers read without CRM_TG_STATUS_FILE. */
export const TG_STATUS_FILE_DEFAULT = "/run/g9-crm-tg-worker/status.json";
/** A file older than this: the worker stopped writing it (it writes every pass, 5 s apart) - as g9crm judges it. */
export const TG_STATUS_FILE_STALE_MS = 10 * 60_000;

/** Rights the receive-only bot may have (the company account's own session sends since 0.10.0); any other right is too much. */
export const TG_READ_RIGHTS: ReadonlySet<string> = new Set(["can_reply", "can_read_messages"]);

/** The granted rights (true booleans), sorted. */
export const grantedRights = (rights: Readonly<Record<string, boolean>>): string[] =>
  Object.keys(rights)
    .filter((k) => rights[k] === true)
    .sort();

/** Granted rights beyond reading and replying (delete, edit, profile, gifts, stars …): "권한을 줄이세요". */
export const extraRights = (granted: readonly string[]): string[] => granted.filter((k) => !TG_READ_RIGHTS.has(k));

export interface TgBotState {
  username: string;
  /** getMe can_connect_to_business: Business Mode is on in @BotFather. */
  business: boolean;
}

export interface TgWebhookState {
  /** A webhook URL is set (null: not known yet - only error_kind is). */
  set: boolean | null;
  /** It is this CRM's (CRM_PUBLIC_URL/webhooks/telegram). */
  ours: boolean | null;
  /** Updates Telegram has not delivered yet (kept 24 hours). */
  pending: number | null;
  last_error_at: string | null;
  /** Telegram's last_error_message without tokens or URLs, at most 120 characters. */
  last_error: string | null;
  /** The kind of the last failed Bot API call (AUTH, NETWORK, RATE …); null when the last calls succeeded. */
  error_kind: string | null;
}

export interface TgConnectionCounts {
  allowed: number;
  pending: number;
  denied: number;
  disabled: number;
  /** Kit 0.12.11 review: allowed accounts with no connection that is on (the company account's connection is off - nothing comes). */
  allowed_off: number;
  can_reply: number;
  extra_rights: number;
}

export interface TgStatusFile {
  at: string;
  bot: TgBotState | null;
  webhook: TgWebhookState | null;
  connections: TgConnectionCounts;
  inbox: { pending: number; held: number; parked: number };
  media: { pending: number; failed: number; too_large: number; previews: number };
  last_update_at: string | null;
  /** The worker's TG_HELD_DAYS (kit 0.12.11 review); null when the writer did not say. */
  held_days: number | null;
}

/** Business accounts and connections by state (see the module comment). */
export function connectionCounts(conns: readonly TgConnectionWithOwner[]): TgConnectionCounts {
  const owners = (status: TgConnectionWithOwner["owner_status"], pred: (c: TgConnectionWithOwner) => boolean) =>
    new Set(conns.filter((c) => c.owner_status === status && pred(c)).map((c) => c.owner_user_id)).size;
  const allowedOn = owners("allowed", (c) => c.is_enabled);
  return {
    allowed: allowedOn,
    pending: owners("pending", (c) => c.is_enabled),
    denied: owners("denied", () => true),
    disabled: conns.filter((c) => !c.is_enabled && c.owner_status !== "denied").length,
    allowed_off: owners("allowed", () => true) - allowedOn,
    can_reply: conns.filter((c) => c.is_enabled && c.owner_status === "allowed" && c.rights.can_reply === true).length,
    extra_rights: conns.filter((c) => c.is_enabled && c.owner_status !== "denied" && extraRights(grantedRights(c.rights)).length > 0).length,
  };
}

/** Whether a webhook URL is this CRM's: equal to the expected one, or (without one) https and our path. */
export function isOurWebhook(url: string, expected: string | null): boolean {
  if (!url) return false;
  if (expected) return url === expected;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.pathname === TG_WEBHOOK_PATH;
  } catch {
    return false;
  }
}

/** Telegram's error text fit for the file and a terminal: no token, URL or control character, at most `max` characters. */
export function scrubTgError(message: string, max = TG_STATUS_ERROR_MAX): string {
  return Array.from(redactTg(message).replace(/[\p{Cc}\p{Cf}]/gu, " ")).slice(0, max).join("").trim();
}

const errorKind = (err: unknown): string => (err instanceof TgApiError ? err.kind : (err as Error)?.name || "Error");

/** getWebhookInfo as the file shows it (error_kind filled in by the caller). */
export function webhookState(info: TgWebhookInfo, expected: string | null): Omit<TgWebhookState, "error_kind"> {
  let lastAt: string | null = null;
  try {
    lastAt = info.last_error_date ? tgTime(info.last_error_date) : null;
  } catch {
    lastAt = null;
  }
  return {
    set: info.url !== "",
    ours: isOurWebhook(info.url, expected),
    pending: info.pending_update_count,
    last_error_at: lastAt,
    last_error: info.last_error_message ? scrubTgError(info.last_error_message) || null : null,
  };
}

export interface TgRemoteOptions {
  /** CRM_PUBLIC_URL/webhooks/telegram when known. */
  expectedUrl: string | null;
  now?: () => Date;
  /** getMe every (default 1 h). */
  meEveryMs?: number;
  /** getWebhookInfo every (default 5 min). */
  infoEveryMs?: number;
  /** After a failed call, the next try (default 5 min). */
  retryMs?: number;
}

/** The Bot API facts of the status file, fetched only when due; a failure keeps the last values and records its kind. */
export class TgRemoteStatus {
  #bot: TgBotState | null = null;
  #webhook: Omit<TgWebhookState, "error_kind"> | null = null;
  #meError: string | null = null;
  #infoError: string | null = null;
  #meDue = 0;
  #infoDue = 0;
  private readonly now: () => Date;

  constructor(
    private readonly api: TgBotApiLike,
    private readonly opts: TgRemoteOptions,
  ) {
    this.now = opts.now ?? (() => new Date());
  }

  /** Call what is due (both at the first call). */
  async refresh(): Promise<void> {
    const now = this.now().getTime();
    const retry = this.opts.retryMs ?? FIVE_MINUTES_MS;
    if (now >= this.#meDue) {
      try {
        const me = await this.api.getMe();
        this.#bot = { username: me.username, business: me.can_connect_to_business === true };
        this.#meError = null;
        this.#meDue = now + (this.opts.meEveryMs ?? HOUR_MS);
      } catch (err) {
        this.#meError = errorKind(err);
        this.#meDue = now + retry;
      }
    }
    if (now >= this.#infoDue) {
      try {
        this.#webhook = webhookState(await this.api.getWebhookInfo(), this.opts.expectedUrl);
        this.#infoError = null;
        this.#infoDue = now + (this.opts.infoEveryMs ?? FIVE_MINUTES_MS);
      } catch (err) {
        this.#infoError = errorKind(err);
        this.#infoDue = now + retry;
      }
    }
  }

  get bot(): TgBotState | null {
    return this.#bot;
  }

  /** null until getWebhookInfo succeeded, unless a call failed: then at least the error's kind. */
  get webhook(): TgWebhookState | null {
    const errorKind = this.#infoError ?? this.#meError;
    if (this.#webhook) return { ...this.#webhook, error_kind: errorKind };
    return errorKind ? { set: null, ours: null, pending: null, last_error_at: null, last_error: null, error_kind: errorKind } : null;
  }
}

/** The file's content: the database counts now and the remote facts as last fetched; `heldDays` the worker's TG_HELD_DAYS. */
export async function buildTgStatus(tg: TelegramRepository, remote: Pick<TgRemoteStatus, "bot" | "webhook"> | null, now: Date, opts: { heldDays?: number | null } = {}): Promise<TgStatusFile> {
  const inbox = await tg.tgInboxCounts();
  const media = await tg.mediaCounts();
  const lastUpdateAt = await tg.lastUpdateAt();
  let webhook = remote?.webhook ?? null;
  // Telegram never clears its last delivery error: once an update has arrived after it, deliveries work again
  if (webhook?.last_error_at && lastUpdateAt && Date.parse(lastUpdateAt) > Date.parse(webhook.last_error_at)) {
    webhook = { ...webhook, last_error_at: null, last_error: null };
  }
  return {
    at: now.toISOString(),
    bot: remote?.bot ?? null,
    webhook,
    connections: connectionCounts(await tg.listConnections()),
    inbox: { pending: inbox.pending, held: inbox.held, parked: inbox.parked },
    media: { pending: media.pending, failed: media.failed, too_large: media.too_large, previews: await new MessagePreviewRepository(tg.db).count() },
    last_update_at: lastUpdateAt,
    held_days: opts.heldDays ?? null,
  };
}

/** The file a reader reads (kit 0.12.11): CRM_TG_STATUS_FILE, else the worker unit's path. */
export const tgStatusFileToRead = (env: Readonly<Record<string, string | undefined>>): string => (env.CRM_TG_STATUS_FILE ?? "").trim() || TG_STATUS_FILE_DEFAULT;

/**
 * The worker's file as a reader finds it (kit 0.12.11): ok (written in the last 10 minutes), stale (older - `at` says
 * when it stopped) or none (missing or unreadable: the worker is off - no bot token yet - or starting). `file` only when
 * ok, as written (read defensively: every field may be missing or of another type).
 */
export function readTgStatusFile(path: string | null, now: Date): { state: "ok" | "stale" | "none"; at: string | null; file: Partial<TgStatusFile> | null } {
  if (!path) return { state: "none", at: null, file: null };
  let file: Partial<TgStatusFile> | null = null;
  try {
    const v: unknown = JSON.parse(readFileSync(path, "utf8"));
    file = v && typeof v === "object" && !Array.isArray(v) ? (v as Partial<TgStatusFile>) : null;
  } catch {
    file = null;
  }
  const t = typeof file?.at === "string" ? Date.parse(file.at) : Number.NaN;
  if (!file || !Number.isFinite(t)) return { state: "none", at: null, file: null };
  const at = new Date(t).toISOString();
  return now.getTime() - t > TG_STATUS_FILE_STALE_MS ? { state: "stale", at, file: null } : { state: "ok", at, file };
}

/** Write the file atomically (temporary file + rename), 0644; a failure is logged by its code only. True when written. */
export function writeTgStatusFile(file: string, status: TgStatusFile, log: (line: string) => void = (l) => console.error(l)): boolean {
  try {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(status, null, 1) + "\n", { mode: 0o644 });
    chmodSync(tmp, 0o644);
    renameSync(tmp, file);
    return true;
  } catch (err) {
    log(`tg-worker status file error=${(err as NodeJS.ErrnoException).code ?? (err as Error).name}`);
    return false;
  }
}
