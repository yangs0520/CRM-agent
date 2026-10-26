/**
 * The Telegram sender of the tg-user service (kit 0.10.0, spec §3.4.2): approved Telegram dispatches go out from the
 * company account, one at a time, exactly as approved. Only while TG_SEND_ENABLED is true (the service runs only the
 * housekeeping otherwise).
 *
 * A dispatch is due when channel = 'telegram', status = 'approved' (a person approved it), send_state = 'queued',
 * next_send_at <= now (v6/approvals.ts queues it on approval) and its approval (decided_at) is younger than
 * TG_SEND_MAX_AGE_HOURS (72 h). It is claimed with FOR UPDATE SKIP LOCKED and set `sending` (send_attempts + 1,
 * next_send_at = the claim time) in a short transaction; the send happens outside it, then the row becomes
 *   sent      sent_at, sent_message_id ("<company account's user id>:<Telegram's message id>" - message ids count per
 *             account; null when the answer carried none), send_error cleared; and the message in the customer's
 *             conversation (kit 0.12.9 review, owner "TG>고객 발송 메세지>고객 대화 확인 불가"): an echo of it the Business
 *             bot already logged is marked as the CRM's (data.origin 'crm', dispatch_id), else the row that echo would
 *             make is written now (#logSent - data.logged_by 'tg-user'; the bot's later echo is a duplicate of it that
 *             only sets data.bot_echo_at) - so a send shows at its time whether or not the bot ever sees the chat
 *   queued    FLOOD (next_send_at = now + Telegram's seconds; the whole sender waits as long) or NETWORK (30 s, 2 min,
 *             10 min, then 1 h) - failed after 8 attempts; PEER_FLOOD (the account is limited: nothing is sent for
 *             24 h, the stop is kept in the status row across restarts) and AUTH (the session is gone: nothing is sent
 *             until the service is started again after a new login) leave it queued with the attempt not counted
 *   failed    PRIVACY (the recipient's privacy settings, a block, a deleted account) or INPUT (Telegram refused it, the
 *             body is empty or longer than 4,096 characters, the recipient has no Telegram id or is not among the
 *             account's contacts and 200 newest dialogs, more than one recipient) at once, with a Korean send_error
 *             (≤ 300 characters); next_send_at keeps the time. Also when the recipient may not be written to (v6/
 *             approvals.ts withdrawnCustomers: their newest consent record is a withdrawal and they wrote nothing since
 *             - the rule of the draft and its approval, whatever the dispatch's times), for a draft to an ERP buyer
 *             (data.buyer_code) when any customer linked to that buyer is so (buyerWithdrawn), when a draft fails the
 *             draft gates again (kit 0.12.0, messages/gates.ts: a proposal to someone who withdrew from marketing, a
 *             recipient no longer linked to the draft's buyer, an invisible character, an account number that is not
 *             G9's seller account, a STUDIO address outside a page link, G9's seller account or a type's ERP values
 *             changed since - "ERP 값이 바뀜 — 같은 유형으로 다시 만드세요" - or a STUDIO page link no longer valid), and when
 *             the approval is older than TG_SEND_MAX_AGE_HOURS (housekeeping, every pass: approve it again).
 * The recipient is the dispatch's only customer → its tg_user_id identity → the access hash stored with the account's
 * contacts, else TgUserApi.resolveUser (the 200 newest dialogs). Only a user is ever sent to (InputPeerUser).
 *
 * Each dispatch is sent with a random id derived from its dispatch id: when an earlier try went out after all (an
 * answer lost, a claim left in `sending` by a crash - put back after 5 minutes), Telegram refuses the repeat
 * (RANDOM_ID_DUPLICATE, which comes with code 500 - decided by its name) and the row becomes sent - no message id,
 * said in send_error and the log line - instead of the customer getting the message twice.
 *
 * Limits: at least TG_SEND_MIN_GAP_SECONDS between two sends - a pass waits at most 15 s for the gap, a longer one
 * ends the pass and a later pass sends - at most TG_SEND_DAILY_MAX sends per KST day (the rest wait for the next day),
 * at most 20 per pass; one delivery (finding the access hash and the send, with any wait for a connection) at most
 * 60 s, so a stop (SIGTERM) waits for at most one bounded delivery. `onSettled` runs after each dispatch (the service
 * writes its status row: a long queue never looks like a stopped service). Log lines carry dispatch ids, attempts and
 * error tags - never a body, a phone number, a name, a username or a Telegram id.
 */
import { BUYER_PROPOSAL_WITHDRAWN, buyerProposalWithdrawn, draftGates, DraftGateError, isProposalDraft, PROPOSAL_WITHDRAWN, proposalWithdrawn } from "../../messages/gates.js";
import { messageLanguage } from "../../messages/log.js";
import type { Db, Queryable } from "../../storage/db.js";
import { TelegramRepository, TG_SENT_LOGGED_BY, tgExternalId } from "../../storage/telegram.js";
import { buyerWithdrawn, withdrawnCustomers } from "../../v6/approvals.js";
import { lockTgUser } from "../customers.js";
import { stableLong, TG_TEXT_MAX, TG_USER_ID_RE, TgUserError, type TgUserApi } from "./api.js";
import { DEFAULT_TG_SEND_MAX_AGE_HOURS } from "./config.js";

export const TG_SEND_MAX_ATTEMPTS = 8;
/** Waits after the 1st, 2nd, 3rd and later failed tries (NETWORK). */
export const TG_SEND_BACKOFF_SECONDS: readonly number[] = [30, 120, 600, 3600];
/** How long PEER_FLOOD stops every send. */
export const TG_PEER_FLOOD_STOP_MS = 24 * 3_600_000;
/** A claim left in `sending` longer than this (the process died mid-send) is put back in line. */
export const TG_SENDING_STALE_MS = 5 * 60_000;
export const TG_SEND_PER_PASS = 20;
/** One delivery - the access hash (dialogs) and the send, each with any wait for a connection - at most this long. */
export const TG_SEND_DELIVERY_MS = 60_000;
/** The longest wait for the gap inside a pass; a longer one ends the pass (a later pass sends when the gap is over). */
export const TG_SEND_PASS_WAIT_MS = 15_000;
const ERROR_MAX = 300;

export interface TgSenderOptions {
  minGapSeconds: number;
  dailyMax: number;
  /** TG_SEND_MAX_AGE_HOURS: an approval older than this is not sent (default 72). */
  maxAgeHours?: number;
  now?: () => Date;
  log?: (line: string) => void;
  /** Waits (tests: recorded instead of slept). */
  sleep?: (ms: number) => Promise<void>;
  perPass?: number;
  /** One delivery's time limit (default 60 s). */
  deliveryMs?: number;
  /** True once the service is stopping: no further send in this pass. */
  stopping?: () => boolean;
  /** After each dispatch the pass settled (the service writes its status row); a failure here is logged, not thrown. */
  onSettled?: () => Promise<void>;
}

export interface TgSendPassReport {
  sent: number;
  failed: number;
  requeued: number;
  /** Claims left in `sending` put back in line. */
  recovered: number;
  /** Queued dispatches whose approval was older than TG_SEND_MAX_AGE_HOURS, failed. */
  expired: number;
  /**
   * Why the pass stopped early: the daily limit, the gap (longer than a pass waits), Telegram's wait, the account
   * limit, the session.
   */
  stopped: "daily_max" | "gap" | "flood" | "peer_flood" | "auth" | null;
}

/** What housekeeping did (every pass, whether sending is on or not). */
export interface TgSendHousekeeping {
  recovered: number;
  expired: number;
}

interface Claimed {
  dispatch_id: string;
  attempts: number;
  data: Record<string, unknown>;
}

type Outcome =
  | { state: "sent"; message_id: string | null; duplicate: boolean; customer_id: string; user_id: string }
  | { state: "failed"; error: string }
  | { state: "queued"; after_ms: number; error: string; count_attempt: boolean };

/** send_error of a dispatch Telegram said it already has (RANDOM_ID_DUPLICATE): recorded sent, without a message id. */
export const TG_SEND_DUPLICATE_NOTE = "Telegram 이 이 메시지를 이미 받았다고 답했습니다(RANDOM_ID_DUPLICATE) — 보낸 것으로 기록, 메시지 ID 모름";
/** send_error of a dispatch to a buyer one of whose linked customers (on any channel) withdrew consent. */
export const TG_SEND_BUYER_WITHDRAWN = "이 바이어(다른 채널의 고객)가 수신을 거부했습니다 — 보내지 않았습니다";
/** send_error of an approval older than TG_SEND_MAX_AGE_HOURS. */
export const tgSendExpired = (hours: number): string => `승인 뒤 ${hours}시간이 지나 보내지 않았습니다 — 다시 [승인 요청] 하세요`;

/** sent_message_id as stored: "<account's user id>:<message id>" (the column holds ≤ 40 characters). */
export function tgSentMessageId(accountUserId: string, messageId: string): string {
  return TG_USER_ID_RE.test(accountUserId) && /^[1-9][0-9]{0,18}$/u.test(messageId) ? `${accountUserId}:${messageId}` : messageId;
}

/** Korean, one line, at most 300 characters (no value of the dispatch). */
const sendError = (s: string): string => Array.from(s.replace(/\s+/gu, " ").trim()).slice(0, ERROR_MAX).join("");

const KST_MS = 9 * 3_600_000;
/** When the KST day of `now` began (ISO): the daily limit counts from there. */
export const kstDayStartOf = (now: Date): string => new Date(Math.floor((now.getTime() + KST_MS) / 86_400_000) * 86_400_000 - KST_MS).toISOString();
const dayStart = kstDayStartOf;

/**
 * The dispatch of the account's own message the Business bot delivered (telegram/inbound.ts): a Telegram dispatch to
 * this customer that this business account sent as this message - sent_message_id "<owner>:<message id>" (message ids
 * count per account: another connected account's message with the same id is not the CRM's). A bare "<message id>"
 * (written before the account was recorded with it) still matches by the id alone. Null when there is none.
 */
export async function crmDispatchForEcho(q: Queryable, customerId: string, ownerUserId: number | string, messageId: number | string): Promise<string | null> {
  const id = String(messageId);
  const { rows } = await q.query<{ dispatch_id: string }>(
    `SELECT dispatch_id FROM crm_dispatches
      WHERE channel = 'telegram' AND sent_message_id IN ($1, $2) AND data->'recipient_ids' @> jsonb_build_array($3::text)
      ORDER BY sent_at DESC NULLS LAST, dispatch_id LIMIT 1`,
    [tgSentMessageId(String(ownerUserId), id), id, customerId],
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
  readonly #maxAgeHours: number;
  /** The message log of the customer's conversation (#logSent). */
  readonly #tg: TelegramRepository;

  constructor(
    readonly db: Db,
    readonly api: TgUserApi,
    readonly opts: TgSenderOptions,
  ) {
    this.#now = opts.now ?? (() => new Date());
    this.#log = opts.log ?? ((line) => console.log(line));
    this.#sleep = opts.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
    this.#maxAgeHours = opts.maxAgeHours ?? DEFAULT_TG_SEND_MAX_AGE_HOURS;
    this.#tg = new TelegramRepository(db);
  }

  /** Sends this KST day (the daily limit counts them). */
  async sentToday(q: Queryable = this.db): Promise<number> {
    const { rows } = await q.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM crm_dispatches WHERE channel = 'telegram' AND send_state = 'sent' AND sent_at >= $1::timestamptz",
      [dayStart(this.#now())],
    );
    return rows[0]?.n ?? 0;
  }

  /**
   * The housekeeping, then due dispatches sent until one of the limits or stops; `accountUserId` is the company account
   * (stored with each sent message, and for echoes).
   */
  async run(accountUserId: string): Promise<TgSendPassReport> {
    const report: TgSendPassReport = { sent: 0, failed: 0, requeued: 0, ...(await this.housekeeping()), stopped: null };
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
      // a long gap is not waited out inside the pass (the status row and a stop would wait for it): a later pass sends
      const wait = this.#lastSendAt + this.opts.minGapSeconds * 1000 - this.#now().getTime();
      if (wait > TG_SEND_PASS_WAIT_MS) {
        report.stopped = "gap";
        break;
      }
      if (wait > 0) await this.#sleep(wait);
      if (this.opts.stopping?.()) break;
      const row = await this.#claim();
      if (!row) break;
      const outcome = await this.#deliver(row);
      await this.#settle(row, outcome, accountUserId);
      if (outcome.state === "sent") report.sent += 1;
      else if (outcome.state === "failed") report.failed += 1;
      else report.requeued += 1;
      if (this.opts.onSettled) {
        try {
          await this.opts.onSettled();
        } catch (err) {
          this.#log(`tg-user status write failed error=${(err as Error)?.name || "Error"}`);
        }
      }
    }
    return report;
  }

  /**
   * Every pass, whether sending is on or not and whatever the connection: claims left in `sending` back in line, and
   * approvals older than TG_SEND_MAX_AGE_HOURS failed - so no row waits in `sending` for ever, and an approval made
   * long ago is not sent days later at the next `tg send on`.
   */
  async housekeeping(): Promise<TgSendHousekeeping> {
    return { recovered: await this.recoverStale(), expired: await this.expireOld() };
  }

  /** Queued dispatches approved more than TG_SEND_MAX_AGE_HOURS ago: failed (approve them again). */
  async expireOld(): Promise<number> {
    const now = this.#now();
    const { rows } = await this.db.query<{ dispatch_id: string }>(
      `UPDATE crm_dispatches SET send_state = 'failed', send_error = $3, next_send_at = $2::timestamptz
        WHERE channel = 'telegram' AND status = 'approved' AND send_state = 'queued' AND (decided_at IS NULL OR decided_at < $1::timestamptz)
        RETURNING dispatch_id`,
      [this.#approvedSince(now), now.toISOString(), sendError(tgSendExpired(this.#maxAgeHours))],
    );
    for (const r of rows) this.#log(`tg-user dispatch=${r.dispatch_id} approval older than ${this.#maxAgeHours} h → failed`);
    return rows.length;
  }

  /** The oldest approval time that may still be sent. */
  #approvedSince(now: Date): string {
    return new Date(now.getTime() - this.#maxAgeHours * 3_600_000).toISOString();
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
    const now = this.#now();
    const { rows } = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM crm_dispatches
        WHERE channel = 'telegram' AND status = 'approved' AND send_state = 'queued' AND next_send_at <= $1::timestamptz AND decided_at >= $2::timestamptz`,
      [now.toISOString(), this.#approvedSince(now)],
    );
    return (rows[0]?.n ?? 0) > 0;
  }

  /**
   * One due dispatch, set `sending` (attempts + 1) in a short transaction; null when none is due or all are taken. An
   * approval past TG_SEND_MAX_AGE_HOURS is never claimed (the next housekeeping fails it).
   */
  async #claim(): Promise<Claimed | null> {
    const now = this.#now();
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ dispatch_id: string; send_attempts: number; data: Record<string, unknown> }>(
        `SELECT dispatch_id, send_attempts, data FROM crm_dispatches
          WHERE channel = 'telegram' AND status = 'approved' AND send_state = 'queued' AND next_send_at <= $1::timestamptz AND decided_at >= $2::timestamptz
          ORDER BY next_send_at, created_at, dispatch_id
          LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [now.toISOString(), this.#approvedSince(now)],
      );
      const r = rows[0];
      if (!r) return null;
      await tx.query("UPDATE crm_dispatches SET send_state = 'sending', send_attempts = send_attempts + 1, next_send_at = $2::timestamptz WHERE dispatch_id = $1", [
        r.dispatch_id,
        now.toISOString(),
      ]);
      return { dispatch_id: r.dispatch_id, attempts: r.send_attempts + 1, data: r.data ?? {} };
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
    // consent as it stands now (the draft's and the approval's rule), and a buyer is one person across channels
    if ((await withdrawnCustomers(this.db, [customerId])).size) return { state: "failed", error: "받는 사람이 수신을 거부했습니다(승인 뒤) — 보내지 않았습니다" };
    if (typeof row.data.buyer_code === "string" && (await buyerWithdrawn(this.db, row.data.buyer_code))) return { state: "failed", error: TG_SEND_BUYER_WITHDRAWN };
    // a draft: the draft gates once more (kit 0.12.0) - a proposal's marketing rule, the text, the ERP values, the page link
    if (row.data.kind === "draft") {
      const refused = await this.#draftRefusal(row, customerId);
      if (refused) return { state: "failed", error: refused };
    }
    const userId = await this.#tgUserId(customerId);
    if (!userId) return { state: "failed", error: "이 고객에게는 Telegram 사용자 ID 가 없습니다" };
    // one delivery - the dialogs and the send, each with any wait for a connection - within its limit (wall clock)
    const until = Date.now() + (this.opts.deliveryMs ?? TG_SEND_DELIVERY_MS);
    const left = () => Math.max(0, until - Date.now());
    let tried = false;
    try {
      const hash = (await this.#storedHash(userId)) ?? (await this.api.resolveUser(userId, { timeoutMs: left() }));
      if (!hash) return { state: "failed", error: "회사 계정의 연락처 · 최근 대화 200개에서 받는 사람을 찾지 못했습니다 — Telegram 에서 먼저 대화를 여세요" };
      tried = true;
      const messageId = await this.api.sendText(userId, hash, body, { randomId: stableLong(row.dispatch_id), timeoutMs: left() });
      return { state: "sent", message_id: messageId, duplicate: false, customer_id: customerId, user_id: userId };
    } catch (err) {
      return this.#failure(err, row, customerId, userId);
    } finally {
      // the gap counts from every send Telegram saw, refused ones too
      if (tried) this.#lastSendAt = this.#now().getTime();
    }
  }

  /**
   * Why a draft may not go now (Korean - the dispatch's send_error), or null: a proposal to a customer (or a buyer) who
   * withdrew from marketing, and the draft gates (messages/gates.ts: invisible characters, an account that is not G9's,
   * a type's ERP values changed - "ERP 값이 바뀜 — 같은 유형으로 다시 만드세요" - and the STUDIO page link).
   */
  async #draftRefusal(row: Claimed, customerId: string): Promise<string | null> {
    if (isProposalDraft(row.data)) {
      if ((await proposalWithdrawn(this.db, [customerId])).size) return PROPOSAL_WITHDRAWN;
      if (typeof row.data.buyer_code === "string" && (await buyerProposalWithdrawn(this.db, row.data.buyer_code))) return BUYER_PROPOSAL_WITHDRAWN;
    }
    try {
      await draftGates(this.db, row.data, { now: this.#now() });
      return null;
    } catch (err) {
      if (err instanceof DraftGateError) return err.message;
      throw err;
    }
  }

  #failure(err: unknown, row: Claimed, customerId: string, userId: string): Outcome {
    const e = err instanceof TgUserError ? err : new TgUserError("NETWORK", (err as Error)?.name || "Error");
    // the same random id went out before: Telegram refuses the copy - the message is there. By the name, whatever the
    // kind it was mapped to: Telegram sends it with code 500, which is no outage - it is never tried again
    if (e.rpc === "RANDOM_ID_DUPLICATE") return { state: "sent", message_id: null, duplicate: true, customer_id: customerId, user_id: userId };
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
        return { state: "failed", error: `Telegram 이 거절했습니다(${e.rpc ?? e.kind})` };
    }
  }

  async #settle(row: Claimed, o: Outcome, accountUserId: string): Promise<void> {
    const now = this.#now();
    if (o.state === "sent") {
      // the sending account with the message id: ids count per account (inbound.ts matches an echo by both)
      const sentId = o.message_id ? tgSentMessageId(accountUserId, o.message_id) : null;
      // under the chat's lock (the worker logs the account's messages under it): the echo is logged either before -
      // then marked here - or after, when inbound.ts finds sent_message_id already set and this row logged
      await this.db.transaction(async (tx) => {
        await lockTgUser(tx, o.user_id);
        await tx.query(
          "UPDATE crm_dispatches SET send_state = 'sent', sent_at = $2::timestamptz, sent_message_id = $3, send_error = $4 WHERE dispatch_id = $1 AND send_state = 'sending'",
          [row.dispatch_id, now.toISOString(), sentId, o.duplicate ? TG_SEND_DUPLICATE_NOTE : null],
        );
        // the message went out: it is in the customer's conversation now (a message id unknown - RANDOM_ID_DUPLICATE or
        // an answer without one - names no message: nothing is logged)
        if (o.message_id) {
          await this.#logSent(tx, {
            dispatchId: row.dispatch_id, customerId: o.customer_id, accountUserId, userId: o.user_id, messageId: o.message_id,
            text: typeof row.data.body === "string" ? row.data.body : "", at: now.toISOString(),
          });
        }
      });
      const note = o.duplicate ? " (already sent: RANDOM_ID_DUPLICATE, message id unknown)" : o.message_id ? "" : " (no message id in the answer)";
      this.#log(`tg-user dispatch=${row.dispatch_id} sent attempt=${row.attempts}${note}`);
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

  /**
   * The sent message in the customer's conversation (kit 0.12.9 review, owner "TG>고객 발송 메세지>고객 대화 확인 불가"):
   * until then only the Business bot's echo put it there - none when the bot does not see the chat (another account,
   * a chat left out of its access), and the screen's dispatch bubble stood at the draft's time, only within 14 days of
   * the draft. In the settle's transaction, under the chat's lock:
   *   - the Business bot logged it already (direction echo, the same external id, this customer): marked the CRM's
   *     message (data.origin 'crm', dispatch_id) - nothing else is written;
   *   - else the row that echo would make (inbound.ts staffMessage): channel telegram, direction echo, external id
   *     b:<account>:<chat>:<message> (tgExternalId - the echo's own, so the bot's later echo is a duplicate of it, which
   *     sets data.bot_echo_at only), the recipient, the text as sent, sent_at = the send, done, dispatch_id, data
   *     {dispatch_id, origin 'crm', logged_by 'tg-user'} - and data.deleted_at when a delete of it came first.
   * Ids that are not Telegram ids log nothing (as the echo would not exist).
   */
  async #logSent(
    tx: Queryable,
    s: { dispatchId: string; customerId: string; accountUserId: string; userId: string; messageId: string; text: string; at: string },
  ): Promise<void> {
    let externalId: string;
    try {
      externalId = tgExternalId(s.accountUserId, s.userId, s.messageId);
    } catch {
      return;
    }
    const { rows } = await tx.query<{ message_id: string }>(
      `UPDATE crm_messages SET dispatch_id = $1, data = data || jsonb_build_object('dispatch_id', $1::text, 'origin', 'crm')
        WHERE channel = 'telegram' AND external_id = $2 AND direction = 'echo' AND customer_id = $3
        RETURNING message_id`,
      [s.dispatchId, externalId, s.customerId],
    );
    if (rows.length) return;
    const deletedAt = await this.#tg.deleteMark(externalId, tx);
    await this.#tg.messages.insertMessage(
      {
        channel: "telegram",
        external_id: externalId,
        direction: "echo",
        source: "live",
        customer_id: s.customerId,
        type: "text",
        sent_at: s.at,
        text: s.text,
        lang: messageLanguage(s.text),
        state: "done",
        dispatch_id: s.dispatchId,
        data: { dispatch_id: s.dispatchId, origin: "crm", logged_by: TG_SENT_LOGGED_BY, ...(deletedAt ? { deleted_at: deletedAt } : {}) },
      },
      tx,
    );
  }
}
