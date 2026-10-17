/**
 * crm_tg_account_status (id 1, kit 0.10.0, spec §3.4.3): what the tg-user service last saw, for `sudo g9crm tg user`,
 * `sudo g9crm status` and the screen's buyers.json. The service writes it every pass (at most once in 30 s while it
 * does not change); `crm tg-contacts-sync` only adds `sync_requested` (the service clears it once it has synced).
 *
 *   data = {connected, account: {first_name, username, user_id_last4}, contacts_synced_at,
 *           contacts: {stored, phone, username, customer, name_candidates, manual, dismissed},
 *           send_enabled, sent_today, queued, failed_24h, stopped_until, error, at[, sync_requested]}
 *
 * No secret and no contact's data: the company account's first name and username, the last four digits of its user
 * id, counts, times and a Korean error line.
 */
import type { Queryable } from "../../storage/db.js";
import { kstTime, plain } from "../../whatsapp/onboarding.js";
import type { StoredContactCounts } from "./contacts.js";
import { kstDayStartOf } from "./sender.js";

/** At most one write in this long while nothing changed. */
export const TG_STATUS_MIN_WRITE_MS = 30_000;
/** A status older than this means the service is not running (it writes at least every 30 s). */
export const TG_STATUS_STALE_MS = 3 * 60_000;

export interface TgAccountStatus {
  connected: boolean | null;
  account: { first_name: string | null; username: string | null; user_id_last4: string | null } | null;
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

/** Telegram dispatches: sent this KST day, waiting to be sent, failed in the last 24 hours. */
export async function sendCounts(q: Queryable, now: Date): Promise<{ sent_today: number; queued: number; failed_24h: number }> {
  const { rows } = await q.query<{ sent_today: number; queued: number; failed_24h: number }>(
    `SELECT count(*) FILTER (WHERE send_state = 'sent' AND sent_at >= $1::timestamptz)::int AS sent_today,
            count(*) FILTER (WHERE send_state IN ('queued', 'sending') AND status = 'approved')::int AS queued,
            count(*) FILTER (WHERE send_state = 'failed' AND next_send_at >= $2::timestamptz)::int AS failed_24h
       FROM crm_dispatches WHERE channel = 'telegram' AND send_state IS NOT NULL`,
    [kstDayStartOf(now), new Date(now.getTime() - 86_400_000).toISOString()],
  );
  return rows[0] ?? { sent_today: 0, queued: 0, failed_24h: 0 };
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

/** Lines of `crm tg-user-status` (Korean); `brief` = at most three (the g9crm status block). */
export function formatTgAccountStatus(s: Partial<TgAccountStatus> | null, now: Date, opts: { brief?: boolean } = {}): string[] {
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
  if (opts.brief) {
    return [`${conn} · ${describeAccount(s.account)} · ${contacts}`, send, staleLine ?? error].filter((l): l is string => !!l);
  }
  return [
    `[Telegram 계정(MTProto)] ${conn} · ${describeAccount(s.account)}`,
    contacts,
    send,
    ...(s.sync_requested ? [`연락처 다시 읽기 요청됨(${when(s.sync_requested)}) — 서비스가 곧 읽습니다`] : []),
    ...(error ? [error] : []),
    ...(staleLine ? [staleLine] : []),
    `상태 기록 ${when(s.at)}`,
  ];
}
