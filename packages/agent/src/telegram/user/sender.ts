/**
 * The Telegram sender of the tg-user service (kit 0.10.0, spec §3.4.2): approved Telegram dispatches go out from the
 * company account, one at a time, exactly as approved. Only while TG_SEND_ENABLED is true (the service does not run
 * this otherwise).
 *
 * A dispatch is due when channel = 'telegram', status = 'approved' (a person approved it), send_state = 'queued' and
 * next_send_at <= now (v6/approvals.ts queues it on approval). It is claimed with FOR UPDATE SKIP LOCKED and set
 * `sending` (send_attempts + 1, next_send_at = the claim time) in a short transaction; the send happens outside it, then
 * the row becomes
 *   sent      sent_at, sent_message_id (Telegram's message id; null when the answer carried none), send_error cleared;
 *             an echo of it the Business bot already logged is marked as the CRM's (data.origin 'crm', dispatch_id)
 *   queued    FLOOD (next_send_at = now + Telegram's seconds; the whole sender waits as long) or NETWORK (30 s, 2 min,
 *             10 min, then 1 h) - failed after 8 attempts; PEER_FLOOD (the account is limited: nothing is sent for
 *             24 h, the stop is kept in the status row across restarts) and AUTH (the session is gone: nothing is sent
 *             until the service is started again after a new login) leave it queued with the attempt not counted
 *   failed    PRIVACY (the recipient's privacy settings, a block, a deleted account) or INPUT (Telegram refused it, the
 *             body is empty or longer than 4,096 characters, the recipient has no Telegram id or is not among the
 *             account's contacts and 200 newest dialogs, more than one recipient, or they withdrew consent after the
 *             dispatch was made) at once, with a Korean send_error (≤ 300 characters); next_send_at keeps the time.
 * The recipient is the dispatch's only customer → its tg_user_id identity → the access hash stored with the account's
 * contacts, else TgUserApi.resolveUser (the 200 newest dialogs). Only a user is ever sent to (InputPeerUser).
 *
 * Each dispatch is sent with a random id derived from its dispatch id: when an earlier try went out after all (an
 * answer lost, a claim left in `sending` by a crash - put back after 5 minutes), Telegram refuses the repeat
 * (RANDOM_ID_DUPLICATE) and the row becomes sent instead of the customer getting the message twice.
 *
 * Limits: at least TG_SEND_MIN_GAP_SECONDS between two sends, at most TG_SEND_DAILY_MAX sends per KST day (the rest
 * wait for the next day), at most 20 per pass. Log lines carry dispatch ids, attempts and error tags - never a body, a
 * phone number, a name, a username or a Telegram id.
 */
import type { Db, Queryable } from "../../storage/db.js";
import { tgExternalId } from "../../storage/telegram.js";
import { lockTgUser } from "../customers.js";
import { stableLong, TG_TEXT_MAX, TG_USER_ID_RE, TgUserError, type TgUserApi } from "./api.js";

export const TG_SEND_MAX_ATTEMPTS = 8;
/** Waits after the 1st, 2nd, 3rd and later failed tries (NETWORK). */
export const TG_SEND_BACKOFF_SECONDS: readonly number[] = [30, 120, 600, 3600];
/** How long PEER_FLOOD stops every send. */
export const TG_PEER_FLOOD_STOP_MS = 24 * 3_600_000;
/** A claim left in `sending` longer than this (the process died mid-send) is put back in line. */
export const TG_SENDING_STALE_MS = 5 * 60_000;
export const TG_SEND_PER_PASS = 20;
const ERROR_MAX = 300;

export interface TgSenderOptions {
  minGapSeconds: number;
  dailyMax: number;
  now?: () => Date;
  log?: (line: string) => void;
  /** Waits (tests: recorded instead of slept). */
  sleep?: (ms: number) => Promise<void>;
  perPass?: number;
  /** True once the service is stopping: no further send in this pass. */
  stopping?: () => boolean;
}

export interface TgSendPassReport {
  sent: number;
  failed: number;
  requeued: number;
  /** Claims left in `sending` put back in line. */
  recovered: number;
  /** Why the pass stopped early: the daily limit, Telegram's wait, the account limit, the session. */
  stopped: "daily_max" | "flood" | "peer_flood" | "auth" | null;
}

interface Claimed {
  dispatch_id: string;
  attempts: number;
  created_at: string;
  data: Record<string, unknown>;
}

type Outcome =
  | { state: "sent"; message_id: string | null; customer_id: string; user_id: string }
  | { state: "failed"; error: string }
  | { state: "queued"; after_ms: number; error: string; count_attempt: boolean };

/** Korean, one line, at most 300 characters (no value of the dispatch). */
const sendError = (s: string): string => Array.from(s.replace(/\s+/gu, " ").trim()).slice(0, ERROR_MAX).join("");

const KST_MS = 9 * 3_600_000;
/** When the KST day of `now` began (ISO): the daily limit counts from there. */
export const kstDayStartOf = (now: Date): string => new Date(Math.floor((now.getTime() + KST_MS) / 86_400_000) * 86_400_000 - KST_MS).toISOString();
const dayStart = kstDayStartOf;

/**
 * The dispatch of the account's own message the Business bot delivered (telegram/inbound.ts): a Telegram dispatch to
 * this customer whose sent_message_id is that message's id; null when there is none.
 */
export async function crmDispatchForEcho(q: Queryable, customerId: string, messageId: number | string): Promise<string | null> {
  const { rows } = await q.query<{ dispatch_id: string }>(
    `SELECT dispatch_id FROM crm_dispatches
      WHERE channel = 'telegram' AND sent_message_id = $1 AND data->'recipient_ids' @> jsonb_build_array($2::text)
      ORDER BY sent_at DESC NULLS LAST, dispatch_id LIMIT 1`,
    [String(messageId), customerId],
  );
  return rows[0]?.dispatch_id ?? null;
}

export class TgSender {
  /** Nothing is sent before this (FLOOD_WAIT on sending). */
  floodUntil: Date | null = null;
  /** PEER_FLOOD: nothing is sent before this (persisted in the status row by the service). */
  stoppedUntil: Date | null = null;
  /** AUTH: nothing is sent until the process starts again. */
  authFailed = false;
  /** The last error that stopped or slowed sending (Korean), for the status row. */
  lastError: string | null = null;
  #lastSendAt = 0;
  readonly #now: () => Date;
  readonly #log: (line: string) => void;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(
    readonly db: Db,
    readonly api: TgUserApi,
    readonly opts: TgSenderOptions,
  ) {
    this.#now = opts.now ?? (() => new Date());
    this.#log = opts.log ?? ((line) => console.log(line));
    this.#sleep = opts.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  }

  /** Sends this KST day (the daily limit counts them). */
  async sentToday(q: Queryable = this.db): Promise<number> {
    const { rows } = await q.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM crm_dispatches WHERE channel = 'telegram' AND send_state = 'sent' AND sent_at >= $1::timestamptz",
      [dayStart(this.#now())],
    );
    return rows[0]?.n ?? 0;
  }

  /** Due dispatches and sends until one of the limits or stops; `accountUserId` is the company account (for echoes). */
  async run(accountUserId: string): Promise<TgSendPassReport> {
    const report: TgSendPassReport = { sent: 0, failed: 0, requeued: 0, recovered: await this.recoverStale(), stopped: null };
    const perPass = this.opts.perPass ?? TG_SEND_PER_PASS;
    for (let i = 0; i < perPass; i += 1) {
      const now = this.#now();
      if (this.opts.stopping?.()) break;
      if (this.authFailed) {
        report.stopped = "auth";
        break;
      }
      if (this.stoppedUntil && this.stoppedUntil > now) {
        report.stopped = "peer_flood";
        break;
      }
      if (this.floodUntil && this.floodUntil > now) {
        report.stopped = "flood";
        break;
      }
      if (!(await this.#due())) break;
      if ((await this.sentToday()) >= this.opts.dailyMax) {
        report.stopped = "daily_max";
        break;
      }
      const wait = this.#lastSendAt + this.opts.minGapSeconds * 1000 - this.#now().getTime();
      if (wait > 0) await this.#sleep(wait);
      if (this.opts.stopping?.()) break;
      const row = await this.#claim();
      if (!row) break;
      const outcome = await this.#deliver(row);
      await this.#settle(row, outcome, accountUserId);
      if (outcome.state === "sent") report.sent += 1;
      else if (outcome.state === "failed") report.failed += 1;
      else report.requeued += 1;
    }
    return report;
  }

  /** Claims left in `sending` for more than 5 minutes back in line (failed when out of attempts). */
  async recoverStale(): Promise<number> {
    const now = this.#now();
    const stale = new Date(now.getTime() - TG_SENDING_STALE_MS).toISOString();
    const { rows } = await this.db.query<{ dispatch_id: string; send_state: string }>(
      `UPDATE crm_dispatches
          SET send_state = CASE WHEN send_attempts >= $3 THEN 'failed' ELSE 'queued' END,
              next_send_at = $2::timestamptz,
              send_error = CASE WHEN send_attempts >= $3 THEN $4 ELSE $5 END
        WHERE channel = 'telegram' AND send_state = 'sending' AND next_send_at < $1::timestamptz
        RETURNING dispatch_id, send_state`,
      [
        stale,
        now.toISOString(),
        TG_SEND_MAX_ATTEMPTS,
        sendError("보내는 중에 멈췄고 시도 횟수를 다 썼습니다 — 회사 Telegram 대화에서 갔는지 확인하세요"),
        sendError("보내는 중에 멈춰 다시 보냅니다(이미 갔다면 Telegram 이 거절하고 보냄으로 기록)"),
      ],
    );
    for (const r of rows) this.#log(`tg-user dispatch=${r.dispatch_id} sending claim left over → ${r.send_state}`);
    return rows.length;
  }

  async #due(): Promise<boolean> {
    const { rows } = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM crm_dispatches
        WHERE channel = 'telegram' AND status = 'approved' AND send_state = 'queued' AND next_send_at <= $1::timestamptz`,
      [this.#now().toISOString()],
    );
    return (rows[0]?.n ?? 0) > 0;
  }

  /** One due dispatch, set `sending` (attempts + 1) in a short transaction; null when none is due or all are taken. */
  async #claim(): Promise<Claimed | null> {
    const now = this.#now().toISOString();
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ dispatch_id: string; send_attempts: number; created_at: Date | string; data: Record<string, unknown> }>(
        `SELECT dispatch_id, send_attempts, created_at, data FROM crm_dispatches
          WHERE channel = 'telegram' AND status = 'approved' AND send_state = 'queued' AND next_send_at <= $1::timestamptz
          ORDER BY next_send_at, created_at, dispatch_id
          LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [now],
      );
      const r = rows[0];
      if (!r) return null;
      await tx.query("UPDATE crm_dispatches SET send_state = 'sending', send_attempts = send_attempts + 1, next_send_at = $2::timestamptz WHERE dispatch_id = $1", [r.dispatch_id, now]);
      return { dispatch_id: r.dispatch_id, attempts: r.send_attempts + 1, created_at: new Date(r.created_at).toISOString(), data: r.data ?? {} };
    });
  }

  /** Check the dispatch, find the recipient, send the approved body exactly; what to record. */
  async #deliver(row: Claimed): Promise<Outcome> {
    const recipients = Array.isArray(row.data.recipient_ids) ? row.data.recipient_ids.map(String) : [];
    if (recipients.length !== 1) return { state: "failed", error: "받는 사람이 한 명이 아닙니다 — Telegram 은 한 사람에게만 보냅니다" };
    const customerId = recipients[0]!;
    // the exact text the approver saw (the screen's approval card shows data.body as is)
    const body = typeof row.data.body === "string" ? row.data.body : "";
    if (!body.trim()) return { state: "failed", error: "보낼 본문이 비어 있습니다" };
    if (body.length > TG_TEXT_MAX) return { state: "failed", error: `본문이 Telegram 한도(${TG_TEXT_MAX}자)를 넘습니다 — 나눠서 다시 쓰세요` };
    if (await this.#withdrawn(customerId, row.created_at)) return { state: "failed", error: "받는 사람이 수신을 거부했습니다(승인 뒤) — 보내지 않았습니다" };
    const userId = await this.#tgUserId(customerId);
    if (!userId) return { state: "failed", error: "이 고객에게는 Telegram 사용자 ID 가 없습니다" };
    let tried = false;
    try {
      const hash = (await this.#storedHash(userId)) ?? (await this.api.resolveUser(userId));
      if (!hash) return { state: "failed", error: "회사 계정의 연락처 · 최근 대화 200개에서 받는 사람을 찾지 못했습니다 — Telegram 에서 먼저 대화를 여세요" };
      tried = true;
      const messageId = await this.api.sendText(userId, hash, body, { randomId: stableLong(row.dispatch_id) });
      return { state: "sent", message_id: messageId, customer_id: customerId, user_id: userId };
    } catch (err) {
      return this.#failure(err, row, customerId, userId);
    } finally {
      // the gap counts from every send Telegram saw, refused ones too
      if (tried) this.#lastSendAt = this.#now().getTime();
    }
  }

  #failure(err: unknown, row: Claimed, customerId: string, userId: string): Outcome {
    const e = err instanceof TgUserError ? err : new TgUserError("NETWORK", (err as Error)?.name || "Error");
    const now = this.#now();
    const backoff = (s: number) => s * 1000;
    switch (e.kind) {
      case "FLOOD": {
        const seconds = Math.max(1, e.seconds ?? 60);
        this.floodUntil = new Date(now.getTime() + seconds * 1000);
        this.lastError = `Telegram 이 보내기를 ${seconds}초 막았습니다(FLOOD_WAIT)`;
        if (row.attempts >= TG_SEND_MAX_ATTEMPTS) return { state: "failed", error: `Telegram 이 계속 막아 ${TG_SEND_MAX_ATTEMPTS}번 만에 그만뒀습니다(FLOOD_WAIT)` };
        return { state: "queued", after_ms: backoff(seconds), error: this.lastError, count_attempt: true };
      }
      case "NETWORK": {
        if (row.attempts >= TG_SEND_MAX_ATTEMPTS) return { state: "failed", error: `Telegram 에 ${TG_SEND_MAX_ATTEMPTS}번 닿지 못해 그만뒀습니다` };
        const s = TG_SEND_BACKOFF_SECONDS[Math.min(row.attempts, TG_SEND_BACKOFF_SECONDS.length) - 1]!;
        return { state: "queued", after_ms: backoff(s), error: `Telegram 에 닿지 못했습니다 — ${s < 60 ? `${s}초` : `${s / 60}분`} 뒤 다시`, count_attempt: true };
      }
      case "PEER_FLOOD":
        this.stoppedUntil = new Date(now.getTime() + TG_PEER_FLOOD_STOP_MS);
        this.lastError = "Telegram 이 회사 계정의 보내기를 제한했습니다(PEER_FLOOD) — 24시간 보내지 않습니다";
        return { state: "queued", after_ms: TG_PEER_FLOOD_STOP_MS, error: this.lastError, count_attempt: false };
      case "AUTH":
        this.authFailed = true;
        this.lastError = `세션이 끝났습니다(${e.rpc ?? "AUTH"}) — 다시 로그인: sudo g9crm cred set tg-user`;
        return { state: "queued", after_ms: 0, error: this.lastError, count_attempt: false };
      case "PRIVACY":
        return { state: "failed", error: `받는 사람의 개인정보 설정 · 차단으로 보낼 수 없습니다(${e.rpc ?? "PRIVACY"})` };
      default:
        // the same random id went out before: Telegram refuses the copy - the message is there
        if (e.rpc === "RANDOM_ID_DUPLICATE") return { state: "sent", message_id: null, customer_id: customerId, user_id: userId };
        return { state: "failed", error: `Telegram 이 거절했습니다(${e.rpc ?? e.kind})` };
    }
  }

  async #settle(row: Claimed, o: Outcome, accountUserId: string): Promise<void> {
    const now = this.#now();
    if (o.state === "sent") {
      // under the chat's lock (the worker logs the account's messages under it): the echo is logged either before -
      // then marked here - or after, when inbound.ts finds sent_message_id already set
      await this.db.transaction(async (tx) => {
        await lockTgUser(tx, o.user_id);
        await tx.query(
          "UPDATE crm_dispatches SET send_state = 'sent', sent_at = $2::timestamptz, sent_message_id = $3, send_error = NULL WHERE dispatch_id = $1 AND send_state = 'sending'",
          [row.dispatch_id, now.toISOString(), o.message_id],
        );
        if (o.message_id) await this.#markEcho(tx, row.dispatch_id, o.customer_id, accountUserId, o.user_id, o.message_id);
      });
      this.#log(`tg-user dispatch=${row.dispatch_id} sent attempt=${row.attempts}${o.message_id ? "" : " (already sent)"}`);
      return;
    }
    if (o.state === "failed") {
      await this.db.query(
        "UPDATE crm_dispatches SET send_state = 'failed', send_error = $2, next_send_at = $3::timestamptz WHERE dispatch_id = $1 AND send_state = 'sending'",
        [row.dispatch_id, sendError(o.error), now.toISOString()],
      );
      this.#log(`tg-user dispatch=${row.dispatch_id} failed attempt=${row.attempts}`);
      return;
    }
    await this.db.query(
      `UPDATE crm_dispatches SET send_state = 'queued', send_error = $2, next_send_at = $3::timestamptz,
              send_attempts = send_attempts - CASE WHEN $4::boolean THEN 0 ELSE 1 END
        WHERE dispatch_id = $1 AND send_state = 'sending'`,
      [row.dispatch_id, sendError(o.error), new Date(now.getTime() + o.after_ms).toISOString(), o.count_attempt],
    );
    this.#log(`tg-user dispatch=${row.dispatch_id} queued again attempt=${row.attempts} retry_in=${Math.round(o.after_ms / 1000)}s`);
  }

  /** An "all" withdrawal at or after the dispatch was made (approval checked the earlier ones). */
  async #withdrawn(customerId: string, createdAt: string): Promise<boolean> {
    const { rows } = await this.db.query<{ status: string; at: Date | string }>(
      "SELECT status, at FROM crm_consents WHERE customer_id = $1 AND purpose = 'all' ORDER BY at DESC, id DESC LIMIT 1",
      [customerId],
    );
    const r = rows[0];
    return !!r && r.status === "revoked" && new Date(r.at).getTime() >= Date.parse(createdAt);
  }

  async #tgUserId(customerId: string): Promise<string | null> {
    const { rows } = await this.db.query<{ value: string }>(
      "SELECT value FROM crm_customer_identities WHERE kind = 'tg_user_id' AND customer_id = $1 ORDER BY last_seen DESC, value LIMIT 1",
      [customerId],
    );
    const v = rows[0]?.value ?? null;
    return v && TG_USER_ID_RE.test(v) ? v : null;
  }

  async #storedHash(userId: string): Promise<string | null> {
    const { rows } = await this.db.query<{ access_hash: string | null }>("SELECT access_hash FROM crm_tg_account_contacts WHERE user_id = $1", [userId]);
    return rows[0]?.access_hash ?? null;
  }

  /** The Business bot logged our message before this row became sent: it is the CRM's message, not staff's. */
  async #markEcho(tx: Queryable, dispatchId: string, customerId: string, accountUserId: string, userId: string, messageId: string): Promise<void> {
    let externalId: string;
    try {
      externalId = tgExternalId(accountUserId, userId, messageId);
    } catch {
      return;
    }
    await tx.query(
      `UPDATE crm_messages SET dispatch_id = $1, data = data || jsonb_build_object('dispatch_id', $1::text, 'origin', 'crm')
        WHERE channel = 'telegram' AND external_id = $2 AND direction = 'echo' AND customer_id = $3`,
      [dispatchId, externalId, customerId],
    );
  }
}
