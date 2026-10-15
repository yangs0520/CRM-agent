/**
 * `crm tg-user` (systemd g9-crm-tg-user, kit 0.10.0, spec §3.4): the one process that holds the company Telegram
 * account's session. Each pass:
 *
 *   1. the account: me() at start and every 10 minutes (a failed connection is tried again after 30 s, 1, 2, then 5
 *      minutes); AUTH (the session ended: logged out on the phone, revoked) stops every Telegram call until the service
 *      is started again - the status says "다시 로그인";
 *   2. the contact list (contacts.ts) at start, every TG_CONTACTS_INTERVAL_HOURS, when crm_tg_account_status asks for
 *      it (`crm tg-contacts-sync` - the request is cleared once handled), and on the pass after a newer successful ERP
 *      import (the buyers changed: contacts that match them now - or no longer - are not left for hours); FLOOD waits
 *      Telegram's seconds, other failures 5 minutes;
 *   3. the sender (sender.ts), only while TG_SEND_ENABLED is true;
 *   4. the status row (status.ts), at most once in 30 s while it does not change. The PEER_FLOOD stop and the last sync
 *      time are read back from it at start, so a restart keeps the 24-hour stop.
 *
 * Other `crm` commands never open the session (two connections with one session make Telegram drop both): they read
 * and write the database, which this service reads every pass. Log lines: counts, dispatch ids and error tags only.
 */
import { relinkBuyers } from "../../buyers/link.js";
import type { Db } from "../../storage/db.js";
import { last4, TgUserError, type TgUserApi, type TgUserMe } from "./api.js";
import type { TgUserServiceConfig } from "./config.js";
import { storedContactCounts, syncTgContacts, type ContactsSyncReport, type Relink } from "./contacts.js";
import { TgSender, type TgSendPassReport } from "./sender.js";
import { clearSyncRequest, pendingSyncRequest, readTgAccountStatus, sendCounts, TG_STATUS_MIN_WRITE_MS, writeTgAccountStatus, type TgAccountStatus } from "./status.js";

/** me() again after this long (the status's "connected", and an ended session noticed without a send). */
export const TG_ACCOUNT_CHECK_MS = 10 * 60_000;
/** Waits before trying a failed connection again: 30 s, 1, 2, then 5 minutes. */
export const TG_RECONNECT_MS: readonly number[] = [30_000, 60_000, 120_000, 300_000];
/** A failed contacts sync is tried again after this long (FLOOD: Telegram's seconds). */
export const TG_CONTACTS_RETRY_MS = 5 * 60_000;
export const RELOGIN = "다시 로그인: sudo g9crm cred set tg-user";

export interface TgUserServiceOptions extends TgUserServiceConfig {
  now?: () => Date;
  log?: (line: string) => void;
  /** buyers/link.ts relinkBuyers after each contacts sync (tests substitute it). */
  relink?: Relink;
  /** The sender's waits between sends (tests record them). */
  sleep?: (ms: number) => Promise<void>;
}

export interface TgUserPassReport {
  connected: boolean | null;
  contacts: Omit<ContactsSyncReport, "relink"> | null;
  send: TgSendPassReport | null;
  status_written: boolean;
  error: string | null;
}

/** The newest successful ERP import (crm_erp_imports), or null before any. */
async function latestErpImport(db: Db): Promise<string | null> {
  const { rows } = await db.query<{ id: string | null }>("SELECT max(import_id)::text AS id FROM crm_erp_imports WHERE status = 'ok'");
  return rows[0]?.id ?? null;
}

/** An error's class name for a log line, never its text. */
const className = (err: unknown): string => {
  const n = (err as { name?: unknown } | null)?.name;
  return typeof n === "string" && /^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(n) ? n : "Error";
};
const tagOf = (err: unknown): string => (err instanceof TgUserError ? err.tag : className(err));

export class TgUserService {
  account: TgUserMe | null = null;
  connected: boolean | null = null;
  contactsSyncedAt: string | null = null;
  readonly sender: TgSender;
  #accountError: string | null = null;
  #contactsError: string | null = null;
  #lastMeAt = 0;
  #retryAt = 0;
  #failures = 0;
  #nextContactsAt = 0;
  /** The newest ok ERP import when the contacts were last read (undefined before the first sync). */
  #syncedImport: string | null | undefined = undefined;
  /** After a failed sync: no sync before this, whatever asks for one. */
  #contactsRetryAt = 0;
  #loaded = false;
  #stopping = false;
  #lastStatus: string | null = null;
  #lastStatusAt = 0;
  readonly #now: () => Date;
  readonly #log: (line: string) => void;
  readonly #relink: Relink;

  constructor(
    readonly db: Db,
    readonly api: TgUserApi,
    readonly opts: TgUserServiceOptions,
  ) {
    this.#now = opts.now ?? (() => new Date());
    this.#log = opts.log ?? ((line) => console.log(line));
    this.#relink = opts.relink ?? relinkBuyers;
    this.sender = new TgSender(db, api, {
      minGapSeconds: opts.minGapSeconds,
      dailyMax: opts.dailyMax,
      now: this.#now,
      log: this.#log,
      stopping: () => this.#stopping,
      ...(opts.sleep ? { sleep: opts.sleep } : {}),
    });
  }

  /** SIGTERM: the pass under way sends nothing more (the session is closed right after it). */
  stop(): void {
    this.#stopping = true;
  }

  /** Nothing is called on Telegram any more: the session ended (AUTH) - until the service starts again. */
  get stopped(): boolean {
    return this.sender.authFailed;
  }

  async runOnce(): Promise<TgUserPassReport> {
    if (!this.#loaded) await this.#load();
    const report: TgUserPassReport = { connected: null, contacts: null, send: null, status_written: false, error: null };
    if (!this.stopped) await this.#checkAccount();
    if (!this.stopped && this.account && this.connected) {
      report.contacts = await this.#contacts();
      if (this.opts.sendEnabled && !this.stopped) report.send = await this.#send();
    }
    report.connected = this.connected;
    report.error = this.error();
    report.status_written = await this.#writeStatus();
    return report;
  }

  /** The error the status shows: the session, the connection, a send stop, the contacts - the first that applies. */
  error(): string | null {
    const now = this.#now();
    const s = this.sender;
    if (s.authFailed) return s.lastError ?? `세션이 끝났습니다 — ${RELOGIN}`;
    if (this.#accountError) return this.#accountError;
    if (s.stoppedUntil && s.stoppedUntil > now) return s.lastError ?? "Telegram 이 회사 계정의 보내기를 제한했습니다(PEER_FLOOD)";
    if (s.floodUntil && s.floodUntil > now) return s.lastError;
    return this.#contactsError;
  }

  async #load(): Promise<void> {
    const prev = await readTgAccountStatus(this.db);
    const until = prev?.stopped_until ? Date.parse(prev.stopped_until) : Number.NaN;
    if (Number.isFinite(until) && until > this.#now().getTime()) {
      this.sender.stoppedUntil = new Date(until);
      this.sender.lastError = "Telegram 이 회사 계정의 보내기를 제한했습니다(PEER_FLOOD) — 24시간 보내지 않습니다";
    }
    if (prev?.contacts_synced_at) this.contactsSyncedAt = prev.contacts_synced_at;
    this.#loaded = true;
  }

  async #checkAccount(): Promise<void> {
    const now = this.#now().getTime();
    if (this.account && this.connected && now - this.#lastMeAt < TG_ACCOUNT_CHECK_MS) return;
    if (now < this.#retryAt) return;
    try {
      const me = await this.api.me();
      if (!this.account || this.account.user_id !== me.user_id) this.#log(`tg-user account …${last4(me.user_id) ?? "?"} connected`);
      this.account = me;
      this.connected = true;
      this.#accountError = null;
      this.#lastMeAt = now;
      this.#failures = 0;
    } catch (err) {
      this.connected = false;
      if (err instanceof TgUserError && err.kind === "AUTH") {
        this.sender.authFailed = true;
        this.sender.lastError = `세션이 끝났습니다(${err.rpc ?? "AUTH"}) — ${RELOGIN}`;
        this.#log(`tg-user session ended error=${err.tag}: no Telegram call until the service starts again`);
        return;
      }
      const wait = err instanceof TgUserError && err.kind === "FLOOD" && err.seconds !== null ? err.seconds * 1000 : TG_RECONNECT_MS[Math.min(this.#failures, TG_RECONNECT_MS.length - 1)]!;
      this.#failures += 1;
      this.#retryAt = now + wait;
      this.#accountError = `Telegram 에 연결하지 못했습니다(${tagOf(err)}) — ${Math.round(wait / 1000)}초 뒤 다시`;
      this.#log(`tg-user connect failed error=${tagOf(err)} retry_in=${Math.round(wait / 1000)}s`);
    }
  }

  async #contacts(): Promise<Omit<ContactsSyncReport, "relink"> | null> {
    const now = this.#now();
    const requested = await pendingSyncRequest(this.db);
    // a newer ERP import changed the buyers: contacts that match them now (or no longer) are read again at once
    const imported = await latestErpImport(this.db);
    const newBuyers = imported !== null && this.#syncedImport !== undefined && imported !== this.#syncedImport;
    if (!requested && !newBuyers && now.getTime() < this.#nextContactsAt) return null;
    // after a failure nothing is tried before its time (FLOOD: Telegram's seconds) - a request waits until then
    if (now.getTime() < this.#contactsRetryAt) return null;
    let out: Omit<ContactsSyncReport, "relink"> | null = null;
    try {
      const list = await this.api.contacts();
      const { relink: _relink, ...r } = await syncTgContacts(this.db, list, now, this.#relink);
      out = r;
      this.contactsSyncedAt = now.toISOString();
      this.#syncedImport = imported;
      this.#contactsRetryAt = 0;
      this.#contactsError = null;
      this.#nextContactsAt = now.getTime() + this.opts.contactsIntervalHours * 3_600_000;
      this.#log(
        `tg-user contacts fetched=${r.fetched} stored=${r.stored} deleted=${r.deleted} dropped=${r.dropped} phone=${r.phone} username=${r.username} customer=${r.customer} decided=${r.decided} name=${r.name}${requested ? " (requested)" : newBuyers ? " (new ERP import)" : ""}`,
      );
    } catch (err) {
      if (err instanceof TgUserError && err.kind === "AUTH") {
        this.connected = false;
        this.sender.authFailed = true;
        this.sender.lastError = `세션이 끝났습니다(${err.rpc ?? "AUTH"}) — ${RELOGIN}`;
      }
      const wait = err instanceof TgUserError && err.kind === "FLOOD" && err.seconds !== null ? err.seconds * 1000 : TG_CONTACTS_RETRY_MS;
      this.#nextContactsAt = now.getTime() + wait;
      this.#contactsRetryAt = now.getTime() + wait;
      if (err instanceof TgUserError && err.kind === "NETWORK") this.connected = false;
      this.#contactsError = err instanceof TgUserError ? `연락처를 읽지 못했습니다(${err.tag})` : `연락처를 저장하지 못했습니다(${className(err)})`;
      this.#log(`tg-user contacts failed error=${tagOf(err)} retry_in=${Math.round(wait / 1000)}s`);
    }
    if (requested) await clearSyncRequest(this.db, requested);
    return out;
  }

  async #send(): Promise<TgSendPassReport | null> {
    try {
      const r = await this.sender.run(this.account!.user_id);
      if (r.sent || r.failed || r.requeued || r.recovered) this.#log(`tg-user send sent=${r.sent} failed=${r.failed} requeued=${r.requeued} recovered=${r.recovered}${r.stopped ? ` stopped=${r.stopped}` : ""}`);
      if (this.sender.authFailed) this.connected = false;
      return r;
    } catch (err) {
      this.#log(`tg-user send pass failed error=${className(err)}`);
      return null;
    }
  }

  /** The status row; skipped while nothing changed and the last write is younger than 30 s. */
  async #writeStatus(): Promise<boolean> {
    const now = this.#now();
    const stopped = this.sender.stoppedUntil && this.sender.stoppedUntil > now ? this.sender.stoppedUntil.toISOString() : null;
    const s: TgAccountStatus = {
      connected: this.connected,
      account: this.account ? { first_name: this.account.first_name, username: this.account.username, user_id_last4: last4(this.account.user_id) } : null,
      contacts_synced_at: this.contactsSyncedAt,
      contacts: await storedContactCounts(this.db),
      send_enabled: this.opts.sendEnabled,
      ...(await sendCounts(this.db, now)),
      stopped_until: stopped,
      error: this.error(),
      at: now.toISOString(),
    };
    const { at: _at, ...rest } = s;
    const key = JSON.stringify(rest);
    if (key === this.#lastStatus && now.getTime() - this.#lastStatusAt < TG_STATUS_MIN_WRITE_MS) return false;
    await writeTgAccountStatus(this.db, s);
    this.#lastStatus = key;
    this.#lastStatusAt = now.getTime();
    return true;
  }
}

/** Run passes every `intervalSeconds` until the signal; an unexpected failure is logged (class only) and the loop goes on. */
export async function runTgUserLoop(service: TgUserService, opts: { intervalSeconds: number; signal: AbortSignal; log?: (line: string) => void }): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  // a stop ends the sends of the pass under way (systemd waits for this process before it starts the next one)
  opts.signal.addEventListener("abort", () => service.stop(), { once: true });
  while (!opts.signal.aborted) {
    try {
      await service.runOnce();
    } catch (err) {
      log(`tg-user pass failed error=${className(err)}`);
    }
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, opts.intervalSeconds * 1000);
      opts.signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
    });
  }
}
