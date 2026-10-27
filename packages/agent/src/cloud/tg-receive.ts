/**
 * summary.json telegram_receive (kit 0.12.11, owner 2026-10-26 ② "고객 메세지 수신 불가"): whether customers' Telegram
 * messages can reach the CRM, for the screen's 요약 › Telegram 받기 - what `sudo g9crm status` and `sudo g9crm tg status`
 * (수신 점검) say, as facts the screen turns into its own lines with the command that fixes each.
 *
 * From the tg-worker's status file (telegram/status.ts readTgStatusFile - the bridge runs as the same user and reads
 * /run/g9-crm-tg-worker/status.json, 0644): whether the worker writes it, the bot's getMe and Business Mode, the
 * webhook's registration and Telegram's last delivery failure (its time only, while no update arrived after it) and the
 * kind of a failed Bot API call, and (kit 0.12.11 review) the worker's TG_HELD_DAYS. From the database: the business
 * accounts allowed / waiting, the connections that are off and the allowed accounts none of whose connections is on
 * (only these need a hand - an off connection of a stranger who connected the public bot, or an old one, is
 * information), held and parked updates, the newest update, attachments that failed (all time - information); and
 * from the tg-user service's row the customer chats the Business bot never delivered (telegram/user/status.ts
 * missedChats) while that row is fresh.
 *
 * Never the bot's username, the webhook's URL, Telegram's error text, a secret or anything of a customer. Nothing here
 * changes between passes unless the state does (the worker's own time only once it stopped), so summary.json is not
 * uploaded again for it.
 */
import type { Db } from "../storage/db.js";
import { TelegramRepository } from "../storage/telegram.js";
import { connectionCounts, readTgStatusFile } from "../telegram/status.js";
import { readTgAccountStatus, TG_STATUS_STALE_MS } from "../telegram/user/status.js";

export interface CloudTelegramReceive {
  /** The worker's status file: ok (written in the last 10 minutes), stale (it stopped), none (no bot token yet, or starting). */
  worker: "ok" | "stale" | "none";
  /** stale: when the worker last wrote it; else null. */
  worker_at: string | null;
  /** getMe answered (the worker calls it hourly); false once Telegram refused the token (AUTH); null when not known. */
  bot_ok: boolean | null;
  /** Business Mode in @BotFather (getMe can_connect_to_business); null when not known. */
  business_mode: boolean | null;
  /** The webhook as Telegram reports it: ok (this CRM's address), none (not registered), other (another address); null when not known. */
  webhook: "ok" | "none" | "other" | null;
  /** Telegram's last delivery failure while no update has arrived after it (its time only); null otherwise. */
  webhook_error_at: string | null;
  /** The kind of the worker's last failed Bot API call (AUTH, NETWORK, RATE …); null when its calls succeed. */
  api_error: string | null;
  /**
   * Business accounts allowed and waiting (with a connection that is on), connections that are off (information), and
   * (kit 0.12.11 review) allowed accounts with no connection that is on - the company account's connection is off.
   */
  connections: { allowed: number; pending: number; disabled: number; allowed_off: number };
  /** Updates held for an account not allowed yet (deleted after held_days), and updates the worker gave up on. */
  held: number;
  /** The worker's TG_HELD_DAYS from its status file (kit 0.12.11 review); null when not known (no fresh file, or an older worker). */
  held_days: number | null;
  parked: number;
  /** When the newest webhook body arrived; null before any. */
  last_update_at: string | null;
  /** Customers' attachments that could not be fetched, all time (sudo g9crm tg media-retry) - information. */
  media_failed: number;
  /** Customer chats the Business bot never delivered (the tg-user service's check, every 30 minutes); null when not known. */
  missed_chats: number | null;
}

const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);
const isoOrNull = (v: unknown): string | null => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);

/** The block (see the module comment); `statusFile` = the worker's file (null: not read - the worker counts as none). */
export async function buildTelegramReceive(db: Db, now: Date, opts: { statusFile?: string | null } = {}): Promise<CloudTelegramReceive> {
  const tg = new TelegramRepository(db);
  const worker = readTgStatusFile(opts.statusFile ?? null, now);
  const f = worker.file;
  const bot = f?.bot && typeof f.bot === "object" ? f.bot : null;
  const wh = f?.webhook && typeof f.webhook === "object" ? f.webhook : null;
  const kind = typeof wh?.error_kind === "string" && /^[A-Z_]{1,24}$/u.test(wh.error_kind) ? wh.error_kind : null;
  const c = connectionCounts(await tg.listConnections());
  const inbox = await tg.tgInboxCounts();
  const media = await tg.mediaCounts();
  // the tg-user service's count while its row is fresh (a stopped service's last word is no longer the account's state)
  const account = await readTgAccountStatus(db);
  const at = typeof account?.at === "string" ? Date.parse(account.at) : Number.NaN;
  const fresh = Number.isFinite(at) && now.getTime() - at < TG_STATUS_STALE_MS;
  const missed = fresh && typeof account?.missed_chats === "number" && Number.isInteger(account.missed_chats) && account.missed_chats >= 0 ? account.missed_chats : null;
  return {
    worker: worker.state,
    worker_at: worker.state === "stale" ? worker.at : null,
    bot_ok: bot ? true : kind === "AUTH" ? false : null,
    business_mode: bot && typeof bot.business === "boolean" ? bot.business : null,
    webhook: wh && typeof wh.set === "boolean" ? (!wh.set ? "none" : wh.ours === true ? "ok" : "other") : null,
    webhook_error_at: wh?.last_error ? isoOrNull(wh.last_error_at) : null,
    api_error: kind,
    connections: { allowed: count(c.allowed), pending: count(c.pending), disabled: count(c.disabled), allowed_off: count(c.allowed_off) },
    held: count(inbox.held),
    held_days: typeof f?.held_days === "number" && Number.isInteger(f.held_days) && f.held_days >= 1 && f.held_days <= 365 ? f.held_days : null,
    parked: count(inbox.parked),
    last_update_at: await tg.lastUpdateAt(),
    media_failed: count(media.failed),
    missed_chats: missed,
  };
}
