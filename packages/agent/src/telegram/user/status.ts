/**
 * crm_tg_account_status (id 1, kit 0.10.0, spec §3.4.3): what the tg-user service last saw, for `sudo g9crm tg user`,
 * `sudo g9crm status` and the screen's buyers.json. The service writes it every pass (at most once in 30 s while it
 * does not change); `crm tg-contacts-sync` only adds `sync_requested` (the service clears it once it has synced).
 *
 *   data = {connected, account: {first_name, username, user_id_last4}, business: {state, others_last4},
 *           contacts_synced_at, contacts: {stored, phone, username, customer, name_candidates, manual, dismissed},
 *           send_enabled, sent_today, queued, failed_24h, stopped_until, error, at[, sync_requested]}
 *
 * No secret and no contact's data: the company account's first name and username, the last four digits of its user
 * id, counts, times and a Korean error line.
 *
 * Kit 0.12.10 (owner "TG>고객 발송 메세지>고객 대화 확인 불가"): the account's messages typed in the Telegram app,
 * the customers' replies and the echoes of the CRM's own sends reach the CRM only through the Business bot (the
 * tg-worker) - this service only sends. Two signals say when the bot does not see them, never anything of a message:
 *   business      the sending account's own Business connection, judged by its whole user id (the service knows it;
 *                 only the state and last four digits are kept): allowed (and on) - fine; off, pending (not allowed
 *                 yet), denied, other (the bot is connected to another account - its last four digits) or none
 *   missing echo  the sends of the last 24 hours (sent at least 10 minutes ago) the sender logged itself and the bot
 *                 never delivered back (crm_messages data.logged_by 'tg-user' without data.bot_echo_at)
 * tgBotChecks turns them into the Korean lines `crm tg-user-status`, `crm tg-status` and buyers.json show.
 *
 * Kit 0.12.11 (owner 2026-10-26 ② "고객 메세지 수신 불가"): a third signal, the only one for a chat outside the chatbot's
 * chat scope (Telegram tells the bot nothing about the chats it leaves out):
 *   missed chats  while the bot is connected to this very account and allowed, every 30 minutes the service reads the
 *                 account's newest dialogs (messages.GetDialogs - the request a send's lookup makes anyway) and counts
 *                 the customer chats whose last message came in after the connection, 10 minutes to 24 hours ago, and
 *                 is not in the message log (b:<account>:<user>:<message> - ids count per account, as the bot's).
 *                 A customer chat: a person the account has not saved as a contact, or a contact who is a CRM customer
 *                 or tied to an ERP buyer - a saved personal contact is not counted (the owner leaves personal chats
 *                 out of the scope on purpose). Only the count is kept (data.missed_chats, missed_checked_at).
 */
import type { Queryable } from "../../storage/db.js";
import { SEND_CANCELLED } from "../../storage/repository.js";
import { TG_SENT_LOGGED_BY } from "../../storage/telegram.js";
import { kstTime, plain } from "../../whatsapp/onboarding.js";
import { last4, TG_USER_ID_RE, type TgUserDialog } from "./api.js";
import type { StoredContactCounts } from "./contacts.js";
import { kstDayStartOf } from "./sender.js";

/** At most one write in this long while nothing changed. */
export const TG_STATUS_MIN_WRITE_MS = 30_000;
/** A status older than this means the service is not running (it writes at least every 30 s). */
export const TG_STATUS_STALE_MS = 3 * 60_000;

/**
 * The sending account's own Business-bot connection (crm_tg_connections · crm_tg_owners), judged by its whole user id:
 * allowed (its account allowed and a connection of it on), off (allowed, every connection off), pending (connected,
 * nobody allowed it yet), denied, other (no connection of it; the bot is connected to other allowed accounts) or none.
 */
export type TgBusinessState = "allowed" | "off" | "pending" | "denied" | "other" | "none";
export const TG_BUSINESS_STATES: readonly TgBusinessState[] = ["allowed", "off", "pending", "denied", "other", "none"];

export interface TgBusinessLink {
  state: TgBusinessState;
  /** state other: the last four digits of the allowed accounts whose connection is on (at most three) - never more. */
  others_last4: string[];
}

export interface TgAccountStatus {
  connected: boolean | null;
  account: { first_name: string | null; username: string | null; user_id_last4: string | null } | null;
  /** Kit 0.12.10: the sending account's Business connection (null before the account is known). */
  business?: TgBusinessLink | null;
  /**
   * Kit 0.12.11: customer chats the Business bot never delivered (missedChats) at the last dialogs check and its time;
   * absent before a check succeeded, while the bot is not connected to this account and allowed, or after a failed one.
   */
  missed_chats?: number;
  missed_checked_at?: string;
  contacts_synced_at: string | null;
  contacts: StoredContactCounts | null;
  send_enabled: boolean;
  sent_today: number;
  queued: number;
  failed_24h: number;
  stopped_until: string | null;
  error: string | null;
  at: string;
  /** Set by `crm tg-contacts-sync` (the request time); the service syncs and clears it. */
  sync_requested?: string;
}

/** The row's data, or null when the service never wrote it. */
export async function readTgAccountStatus(q: Queryable): Promise<Partial<TgAccountStatus> | null> {
  const { rows } = await q.query<{ data: Partial<TgAccountStatus> }>("SELECT data FROM crm_tg_account_status WHERE id = 1");
  return rows[0]?.data ?? null;
}

/** Replace the status, keeping a sync request that arrived meanwhile. */
export async function writeTgAccountStatus(q: Queryable, s: TgAccountStatus): Promise<void> {
  const { sync_requested: _drop, ...data } = s;
  await q.query(
    `INSERT INTO crm_tg_account_status (id, data, updated_at) VALUES (1, $1::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET
       data = EXCLUDED.data || CASE WHEN crm_tg_account_status.data ? 'sync_requested'
                                    THEN jsonb_build_object('sync_requested', crm_tg_account_status.data->'sync_requested') ELSE '{}'::jsonb END,
       updated_at = now()`,
    [JSON.stringify(data)],
  );
}

/** `crm tg-contacts-sync`: ask the running service to read the contact list on its next pass. */
export async function requestContactsSync(q: Queryable, now: Date): Promise<void> {
  await q.query(
    `INSERT INTO crm_tg_account_status (id, data, updated_at) VALUES (1, jsonb_build_object('sync_requested', $1::text), now())
     ON CONFLICT (id) DO UPDATE SET data = crm_tg_account_status.data || jsonb_build_object('sync_requested', $1::text), updated_at = now()`,
    [now.toISOString()],
  );
}

/** The pending sync request (its time), or null. */
export async function pendingSyncRequest(q: Queryable): Promise<string | null> {
  const { rows } = await q.query<{ r: string | null }>("SELECT data->>'sync_requested' AS r FROM crm_tg_account_status WHERE id = 1");
  return rows[0]?.r ?? null;
}

/** Clear the request the service handled - not a newer one made while it synced. */
export async function clearSyncRequest(q: Queryable, seen: string): Promise<void> {
  await q.query("UPDATE crm_tg_account_status SET data = data - 'sync_requested', updated_at = now() WHERE id = 1 AND data->>'sync_requested' = $1", [seen]);
}

/**
 * Telegram dispatches: sent this KST day, waiting to be sent, failed in the last 24 hours (kit 0.12.11: a send cancelled
 * before it went - [보내기 취소] - is no failure).
 */
export async function sendCounts(q: Queryable, now: Date): Promise<{ sent_today: number; queued: number; failed_24h: number }> {
  const { rows } = await q.query<{ sent_today: number; queued: number; failed_24h: number }>(
    `SELECT count(*) FILTER (WHERE send_state = 'sent' AND sent_at >= $1::timestamptz)::int AS sent_today,
            count(*) FILTER (WHERE send_state IN ('queued', 'sending') AND status = 'approved')::int AS queued,
            count(*) FILTER (WHERE send_state = 'failed' AND next_send_at >= $2::timestamptz AND send_error IS DISTINCT FROM $3)::int AS failed_24h
       FROM crm_dispatches WHERE channel = 'telegram' AND send_state IS NOT NULL`,
    [kstDayStartOf(now), new Date(now.getTime() - 86_400_000).toISOString(), SEND_CANCELLED],
  );
  return rows[0] ?? { sent_today: 0, queued: 0, failed_24h: 0 };
}

// ------------------------------------------------------------------ does the Business bot see what the account sends?

/** A send the bot has not delivered back counts once it is this old (its echo comes within seconds). */
export const TG_ECHO_WAIT_MS = 10 * 60_000;
/** … and while it is younger than this: the bot never delivers older ones, so a mended connection clears the line within a day. */
export const TG_ECHO_WINDOW_MS = 24 * 3_600_000;

/**
 * Sends the tg-user sender logged itself (data.logged_by 'tg-user') between 24 hours and 10 minutes ago that the
 * Business bot never delivered back (no data.bot_echo_at) - a count.
 */
export async function missingEchoes(q: Queryable, now: Date): Promise<number> {
  const { rows } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM crm_messages
      WHERE channel = 'telegram' AND direction = 'echo' AND data->>'logged_by' = $1 AND NOT (data ? 'bot_echo_at')
        AND sent_at <= $2::timestamptz AND sent_at > $3::timestamptz`,
    [TG_SENT_LOGGED_BY, new Date(now.getTime() - TG_ECHO_WAIT_MS).toISOString(), new Date(now.getTime() - TG_ECHO_WINDOW_MS).toISOString()],
  );
  return rows[0]?.n ?? 0;
}

/**
 * The sending account's own Business connection (TgBusinessLink), compared by its whole user id - read here, never
 * kept: the status keeps the state and other accounts' last four digits only. Null for an id that is not one.
 */
export async function businessLink(q: Queryable, accountUserId: string): Promise<TgBusinessLink | null> {
  if (!TG_USER_ID_RE.test(accountUserId)) return null;
  const { rows } = await q.query<{ owner_user_id: string; status: string | null; enabled: boolean }>(
    `SELECT c.owner_user_id::text AS owner_user_id, o.status, bool_or(c.is_enabled) AS enabled
       FROM crm_tg_connections c LEFT JOIN crm_tg_owners o ON o.owner_user_id = c.owner_user_id
      GROUP BY c.owner_user_id, o.status ORDER BY max(c.updated_at) DESC, c.owner_user_id`,
  );
  const mine = rows.find((r) => r.owner_user_id === accountUserId);
  if (mine) {
    const state: TgBusinessState = mine.status === "denied" ? "denied" : mine.status !== "allowed" ? "pending" : mine.enabled === true ? "allowed" : "off";
    return { state, others_last4: [] };
  }
  const others = rows.filter((r) => r.status === "allowed" && r.enabled === true).flatMap((r) => last4(r.owner_user_id) ?? []).slice(0, 3);
  return { state: others.length ? "other" : "none", others_last4: others };
}

// ------------------------------------------------------------------ customer chats the Business bot never delivered (kit 0.12.11)

/** The service reads the dialogs this often (and at its first pass with the bot connected to its account). */
export const TG_DIALOGS_CHECK_MS = 30 * 60_000;
/** A customer's last message counts once it is this old (the bot delivers within seconds) … */
export const TG_MISSED_WAIT_MS = 10 * 60_000;
/** … and while it is younger than this: Telegram keeps undelivered updates 24 hours, so a mended scope clears the line within a day. */
export const TG_MISSED_WINDOW_MS = 24 * 3_600_000;
/** A saved contact who is a CRM customer counts with an inquiry this recent (or an open or held deal). */
export const TG_MISSED_CUSTOMER_DAYS = 30;
/** A user or message id as the log stores it (a safe integer - storage/telegram.ts tgIdText). */
const SAFE_ID_RE = /^[1-9][0-9]{0,15}$/u;

/**
 * The customer chats among `dialogs` (recentDialogs) the Business bot never delivered (see the module comment): a count,
 * or null when the bot is not connected to this account (a connection that is on, the account allowed) - the business
 * line says why then. The ids go to the database as parameters only; nothing is kept or logged.
 */
export async function missedChats(q: Queryable, accountUserId: string, dialogs: readonly TgUserDialog[], now: Date): Promise<number | null> {
  if (!TG_USER_ID_RE.test(accountUserId)) return null;
  // since when the bot sees this account's chats: its newest connection that is on, and the allow decision (what came
  // while the account was denied - or held for more than a week before it was allowed - never reaches the log)
  const { rows } = await q.query<{ since: Date | string | null }>(
    `SELECT greatest(max(coalesce(c.connected_at, c.updated_at)), max(o.decided_at)) AS since
       FROM crm_tg_connections c JOIN crm_tg_owners o ON o.owner_user_id = c.owner_user_id AND o.status = 'allowed'
      WHERE c.owner_user_id = $1::bigint AND c.is_enabled`,
    [accountUserId],
  );
  const since = rows[0]?.since ? new Date(rows[0].since).getTime() : Number.NaN;
  if (!Number.isFinite(since)) return null;
  const from = Math.max(since, now.getTime() - TG_MISSED_WINDOW_MS);
  const until = now.getTime() - TG_MISSED_WAIT_MS;
  const due = dialogs.filter((d) => {
    const t = Date.parse(d.at);
    return d.incoming === true && SAFE_ID_RE.test(d.user_id) && SAFE_ID_RE.test(d.message_id) && t > from && t <= until;
  });
  if (!due.length) return 0;
  // kit 0.12.11 review: updates the worker has not logged yet (stopped, busy, a Bot API outage, parked rows) would read as
  // missed chats - no count then (the worker's own lines say what is wrong); a stranger's held rows do not stop it
  const { rows: backlog } = await q.query("SELECT 1 FROM crm_tg_inbox WHERE processed_at IS NULL AND held_connection IS NULL AND received_at <= $1::timestamptz LIMIT 1", [
    new Date(until).toISOString(),
  ]);
  if (backlog.length) return null;
  // a saved contact counts only as a customer being dealt with - an ERP buyer's contact, or a CRM customer with an open
  // (or held) deal or an inquiry in the last 30 days: the personal chats the owner leaves out of the scope (family,
  // friends - logged as customers before 0.12.11 maybe) never raise the line (kit 0.12.11 review)
  const { rows: n } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM unnest($2::text[], $3::text[], $4::boolean[]) AS d(user_id, message_id, contact)
      WHERE NOT EXISTS (SELECT 1 FROM crm_messages m WHERE m.channel = 'telegram' AND m.external_id = 'b:' || $1 || ':' || d.user_id || ':' || d.message_id)
        AND (NOT d.contact
             OR EXISTS (SELECT 1 FROM crm_customer_identities i
                         WHERE i.kind = 'tg_user_id' AND i.value = d.user_id
                           AND (EXISTS (SELECT 1 FROM crm_deals dl WHERE dl.customer_id = i.customer_id AND dl.status IN ('open', 'hold'))
                                OR EXISTS (SELECT 1 FROM crm_inquiries iq WHERE iq.customer_id = i.customer_id AND iq.created_at > $5::timestamptz)))
             OR EXISTS (SELECT 1 FROM crm_tg_account_contacts a WHERE a.user_id = d.user_id AND a.buyer_code IS NOT NULL AND a.match IS DISTINCT FROM 'dismissed'))`,
    [accountUserId, due.map((d) => d.user_id), due.map((d) => d.message_id), due.map((d) => d.contact === true), new Date(now.getTime() - TG_MISSED_CUSTOMER_DAYS * 86_400_000).toISOString()],
  );
  return n[0]?.n ?? 0;
}

/** The missed-chats line (kit 0.12.11). */
export const missedChatLine = (n: number): string => `Business 봇이 받지 못한 고객 대화 ${n}개 — 챗봇 대화 범위(모든 1:1 대화)를 확인하세요`;

/** An account as the check lines name it: "…0001" (the last four digits only). */
const tail = (v: unknown): string => (typeof v === "string" && /^[0-9]{4}$/u.test(v) ? `…${v}` : "…?");

/** The line of each state but allowed (`me` = "발송 계정(MTProto …0001)", `others` = "…0002 · …0003"). */
const BUSINESS_LINE: Readonly<Record<Exclude<TgBusinessState, "allowed">, (me: string, others: string) => string>> = {
  off: (me) => `${me}의 Business 봇 연결이 꺼져 있습니다 — 앱에서 쓴 메시지 · 고객 답장이 들어오지 않습니다(회사 계정 앱 › 설정 › Telegram Business › 챗봇 에서 다시 켜기)`,
  pending: (me) => `${me}의 Business 봇 연결을 아직 허용하지 않았습니다 — 앱에서 쓴 메시지 · 고객 답장이 보류됩니다(sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>)`,
  denied: (me) => `${me}을 Business 봇에서 거부했습니다 — 앱에서 쓴 메시지 · 고객 답장을 기록하지 않습니다(허용: sudo g9crm tg allow <사용자 ID>)`,
  other: (me, others) => `${me}이 Business 봇을 연결한 허용 계정(${others})이 아닙니다 — 앱에서 쓴 메시지 · 고객 답장이 들어오지 않습니다(같은 계정에 봇을 연결하거나 그 계정으로 sudo g9crm cred set tg-user)`,
  none: (me) => `${me}에 Business 봇이 연결되어 있지 않습니다 — 앱에서 쓴 메시지 · 고객 답장이 들어오지 않습니다(회사 계정 앱 › 설정 › Telegram Business › 챗봇)`,
};

/** The missing-echo line (kit 0.12.10). */
export const missingEchoLine = (n: number): string =>
  `Business 봇이 보낸 메시지를 받지 못함 ${n}건(최근 24시간) — 앱에서 쓴 메시지 · 고객 답장도 들어오지 않을 수 있음 · 봇 연결 확인`;

/**
 * The Korean lines of the signals (see the module comment) - none when nothing is wrong. The business line and (kit
 * 0.12.11) the missed-chats line only while the status row is fresh (a stale one is said by its own line, and its
 * account may have changed); the missing-echo line whenever there are such sends. `s` is the status row as stored
 * (read defensively); `missing` = missingEchoes.
 */
export function tgBotChecks(s: Partial<TgAccountStatus> | null | undefined, missing: number, now: Date): string[] {
  const out: string[] = [];
  const at = typeof s?.at === "string" ? Date.parse(s.at) : Number.NaN;
  const fresh = Number.isFinite(at) && now.getTime() - at < TG_STATUS_STALE_MS;
  const b = s?.business;
  if (fresh && b && typeof b === "object" && (TG_BUSINESS_STATES as readonly unknown[]).includes(b.state) && b.state !== "allowed") {
    const account = s?.account && typeof s.account === "object" ? s.account : null;
    const others = (Array.isArray(b.others_last4) ? b.others_last4 : []).map(tail).filter((x) => x !== "…?").join(" · ") || "…?";
    out.push(BUSINESS_LINE[b.state](`발송 계정(MTProto ${tail(account?.user_id_last4)})`, others));
  }
  const missed = s?.missed_chats;
  if (fresh && typeof missed === "number" && Number.isInteger(missed) && missed > 0) out.push(missedChatLine(missed));
  if (Number.isInteger(missing) && missing > 0) out.push(missingEchoLine(missing));
  return out;
}

// ------------------------------------------------------------------ crm tg-user-status

const at = (u: string | null | undefined): string => (u && /^[A-Za-z0-9_]{1,64}$/u.test(u) ? `@${u}` : "");
const when = (iso: string | null | undefined): string => (iso && Number.isFinite(Date.parse(iso)) ? kstTime(iso) : "없음");

/** "G9 @g9_motors · 사용자 ID …0001" - the company account as the operator knows it. */
export function describeAccount(a: { first_name?: string | null; username?: string | null; user_id_last4?: string | null } | null | undefined): string {
  if (!a) return "계정 모름";
  const who = [plain(a.first_name, 60), at(a.username)].filter(Boolean).join(" ");
  return [who, a.user_id_last4 ? `사용자 ID …${a.user_id_last4}` : ""].filter(Boolean).join(" · ") || "계정 모름";
}

/**
 * Lines of `crm tg-user-status` (Korean); `brief` = at most three, then the `checks` (tgBotChecks - kit 0.12.10, at
 * most three since 0.12.11) as "!!" lines: the g9crm status block shows six.
 */
export function formatTgAccountStatus(s: Partial<TgAccountStatus> | null, now: Date, opts: { brief?: boolean; checks?: readonly string[] } = {}): string[] {
  if (!s || !s.at) return ["기록 없음 — g9-crm-tg-user 가 아직 돌지 않았습니다(먼저 sudo g9crm cred set tg-user)"];
  const age = now.getTime() - Date.parse(s.at);
  const stale = !(age < TG_STATUS_STALE_MS);
  const conn = s.connected === true ? "연결됨" : s.connected === false ? "연결 안 됨" : "연결 확인 전";
  const c = s.contacts;
  const contacts = c
    ? `연락처 저장 ${c.stored} (전화 ${c.phone} · 사용자 이름 ${c.username} · 고객 ${c.customer} · 이름 후보 ${c.name_candidates} · 직접 연결 ${c.manual} · 아님 ${c.dismissed}) · 동기화 ${when(s.contacts_synced_at)}`
    : `연락처 아직 안 읽음 · 동기화 ${when(s.contacts_synced_at)}`;
  const stopped = s.stopped_until && Date.parse(s.stopped_until) > now.getTime() ? ` · 멈춤 ${when(s.stopped_until)} 까지(계정 제한)` : "";
  const send = s.send_enabled
    ? `발송 켜짐 · 오늘 보냄 ${s.sent_today ?? 0} · 보낼 차례 ${s.queued ?? 0} · 실패(24시간) ${s.failed_24h ?? 0}${stopped}`
    : `발송 꺼짐(sudo g9crm tg send on) · 보낼 차례 ${s.queued ?? 0}`;
  const staleLine = stale ? `!! 상태가 ${when(s.at)} 뒤로 갱신되지 않았습니다 — 서비스가 멈췄을 수 있습니다: sudo g9crm log tg-user` : null;
  const error = s.error ? `오류: ${plain(s.error, 200)}` : null;
  const checks = (opts.checks ?? []).map((c) => `!! ${c}`);
  if (opts.brief) {
    return [`${conn} · ${describeAccount(s.account)} · ${contacts}`, send, staleLine ?? error, ...checks].filter((l): l is string => !!l);
  }
  return [
    `[Telegram 계정(MTProto)] ${conn} · ${describeAccount(s.account)}`,
    contacts,
    send,
    ...(s.sync_requested ? [`연락처 다시 읽기 요청됨(${when(s.sync_requested)}) — 서비스가 곧 읽습니다`] : []),
    ...(error ? [error] : []),
    ...(staleLine ? [staleLine] : []),
    ...checks,
    `상태 기록 ${when(s.at)}`,
  ];
}
