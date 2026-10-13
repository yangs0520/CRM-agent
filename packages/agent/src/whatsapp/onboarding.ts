/**
 * WhatsApp coexistence onboarding after the connection (PRD §3 D23, docs/WHATSAPP_ONBOARDING_REVIEW.md §5): the gate of
 * `crm wa-sync` (contacts and chat history from the WhatsApp Business app, each once) and the facts `crm wa-status`
 * prints. The decision is a pure function of facts read from crm_wa_onboarding_events and crm_wa_inbox.
 *
 * wa-sync gate, in this order (a refusal names the reason and what to do, in Korean):
 *   1. a `connected` event exists                                          else NOT_CONNECTED
 *   2. WA_WABA_ID / WA_PHONE_NUMBER_ID equal the latest connection's ids   else IDS_MISMATCH
 *   -  a type already requested after that connection is skipped with a note (history: once per connection);
 *      nothing left to request → done, no Graph call, no refusal
 *   3. now ≤ connected_at + 24 h (Meta takes the requests only then)       else WINDOW_CLOSED
 *   4. a webhook of this WABA was stored after connected_at                else NO_WEBHOOK
 *      (Meta delivers this account to the CRM - the once-only history is never asked into the void)
 * Each type is requested in its own transaction under an advisory lock, with the gate read again inside it: two runs
 * at once cannot both ask Meta, and a failed history call keeps the contacts record. Contacts go first (their names
 * stand in for missing profile names when the history creates customers); a failed contacts request ends the run.
 *
 * Printed: Meta ids, KST times, counts, the business number's last 4 digits and its verified name - never a token,
 * a customer's number or name. Strings Meta returns are stripped of control characters before they reach a terminal.
 */
import type { Db, Queryable } from "../storage/db.js";
import { MessageRepository } from "../storage/messages.js";
import { SYNC_WINDOW_HOURS, WaOnboardingRepository, type OnboardingEvent, type SyncType } from "../storage/wa-onboarding.js";
import { GraphError, type PhoneNumber, type WaGraph } from "./graph.js";

export const SYNC_CHOICES = ["contacts", "history", "both"] as const;
export type SyncChoice = (typeof SYNC_CHOICES)[number];
/** Contacts first: the address-book names are in place before the history creates customers. */
export const syncTypesFor = (choice: SyncChoice): SyncType[] =>
  choice === "contacts" ? ["smb_app_state_sync"] : choice === "history" ? ["history"] : ["smb_app_state_sync", "history"];
export const SYNC_LABEL: Readonly<Record<SyncType, string>> = { smb_app_state_sync: "연락처", history: "이력" };

const HOUR_MS = 3_600_000;
const KST_MS = 9 * HOUR_MS;
const SYNC_LOCK = "crm_wa_sync";
const EVENT_PAGE = 200;
const EVENT_PAGES_MAX = 100;
const ACCOUNT_EVENT_RE = /^[A-Z0-9_]{1,64}$/u;

export interface AccountIds {
  wabaId: string;
  phoneNumberId: string;
}

// ------------------------------------------------------------------ formatting

/** "2026-10-13 15:42 KST". */
export const kstTime = (iso: string): string => `${new Date(Date.parse(iso) + KST_MS).toISOString().slice(0, 16).replace("T", " ")} KST`;
/** The KST calendar date of an instant ("2026-10-13"). */
export const kstToday = (now: Date): string => new Date(now.getTime() + KST_MS).toISOString().slice(0, 10);
export const syncDeadline = (connectedAt: string): string => new Date(Date.parse(connectedAt) + SYNC_WINDOW_HOURS * HOUR_MS).toISOString();

/** "23시간 12분 남음" / "40분 남음" / "지남". */
export function remaining(deadline: string, now: Date): string {
  const ms = Date.parse(deadline) - now.getTime();
  if (ms <= 0) return "지남";
  const h = Math.floor(ms / HOUR_MS);
  const m = Math.floor((ms % HOUR_MS) / 60_000);
  return h ? `${h}시간 ${m}분 남음` : `${Math.max(m, 1)}분 남음`;
}

/** A Meta-supplied string fit for a terminal: no control or format characters, at most `max` characters. */
export function plain(value: string | null | undefined, max = 80): string | null {
  if (typeof value !== "string") return null;
  const s = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/gu, " ").trim();
  return s ? [...s].slice(0, max).join("") : null;
}

/** A failure in Korean with what to check (Meta's codes: 190 token, 10 / 200-299 permission, 4 / 17 / 32 / 613 rate). */
export function graphFailure(err: unknown): string {
  if (!(err instanceof GraphError)) return (err as Error).message;
  let hint = "";
  if (err.code === 190) hint = " — 접근 토큰이 만료됐거나 무효입니다: sudo g9crm wa connect 로 다시 연결하세요";
  else if (err.code === 10 || (err.code !== null && err.code >= 200 && err.code <= 299)) hint = " — 권한이 없습니다: 연결 때 앱에 준 WhatsApp 권한을 확인하세요";
  else if (err.code === 4 || err.code === 17 || err.code === 32 || err.code === 613) hint = " — 요청이 너무 잦습니다: 잠시 뒤 다시 실행하세요";
  else if (err.kind === "NETWORK" || err.kind === "TIMEOUT") hint = " — VM 에서 graph.facebook.com 으로 나가는 연결을 확인하세요";
  return `${err.message}${hint}`;
}

/** The last 4 digits of a display number ("+82 10-1234-5678" → "5678"); null when it has fewer. */
export function lastFour(display: string | null | undefined): string | null {
  const digits = (display ?? "").replace(/[^0-9]/gu, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

// ------------------------------------------------------------------ the sync gate

export interface SyncFacts {
  now: Date;
  ids: AccountIds;
  connection: OnboardingEvent | null;
  /** Requests of each type made after that connection. */
  requested: Partial<Record<SyncType, OnboardingEvent>>;
  /** Newest stored webhook of the connection's WABA after connected_at. */
  webhook: { inbox_id: string; received_at: string } | null;
}

export type SyncRefusal = "NOT_CONNECTED" | "IDS_MISMATCH" | "WINDOW_CLOSED" | "NO_WEBHOOK";

export type SyncDecision =
  | { ok: false; reason: SyncRefusal; message: string }
  | { ok: true; connection: OnboardingEvent; deadline: string; request: SyncType[]; skipped: Array<{ type: SyncType; at: string }> };

export const idsMatch = (ids: AccountIds, c: OnboardingEvent): boolean => c.waba_id === ids.wabaId && c.phone_number_id === ids.phoneNumberId;

export function decideSync(facts: SyncFacts, types: readonly SyncType[]): SyncDecision {
  const c = facts.connection;
  if (!c) return { ok: false, reason: "NOT_CONNECTED", message: "아직 연결 기록이 없습니다 — 먼저 sudo g9crm wa connect 로 WhatsApp Business 앱을 연결하세요" };
  if (!idsMatch(facts.ids, c)) {
    return {
      ok: false,
      reason: "IDS_MISMATCH",
      message:
        `VM 의 계정 ID(WABA ${facts.ids.wabaId} · 전화번호 ID ${facts.ids.phoneNumberId})가 마지막 연결(${kstTime(c.at)} · WABA ${c.waba_id ?? "없음"} · ` +
        `전화번호 ID ${c.phone_number_id ?? "없음"})과 다릅니다 — sudo g9crm wa connect 로 다시 연결하거나 wa-ids.env 를 확인하세요`,
    };
  }
  const deadline = syncDeadline(c.at);
  const skipped: Array<{ type: SyncType; at: string }> = [];
  const request: SyncType[] = [];
  for (const t of types) {
    const done = facts.requested[t];
    if (done) skipped.push({ type: t, at: done.at });
    else request.push(t);
  }
  if (request.length) {
    if (facts.now.getTime() > Date.parse(deadline)) {
      return {
        ok: false,
        reason: "WINDOW_CLOSED",
        message:
          `연결(${kstTime(c.at)}) 후 ${SYNC_WINDOW_HOURS}시간이 지났습니다(마감 ${kstTime(deadline)}) — Meta 는 연결 후 ${SYNC_WINDOW_HOURS}시간 안의 연락처 · 이력 요청만 받습니다. ` +
          `WhatsApp Business 앱에서 연결을 해제한 뒤 sudo g9crm wa connect 로 다시 연결하고 ${SYNC_WINDOW_HOURS}시간 안에 다시 실행하세요`,
      };
    }
    if (!facts.webhook) {
      return {
        ok: false,
        reason: "NO_WEBHOOK",
        message:
          `연결(${kstTime(c.at)}) 뒤 이 계정(WABA ${c.waba_id})의 웹훅이 아직 한 건도 오지 않았습니다 — 다른 휴대폰에서 이 번호로 시험 메시지를 보내고 ` +
          `sudo g9crm wa status 의 '마지막 웹훅'을 확인한 뒤 다시 실행하세요(받을 곳 없이 요청하면 한 번뿐인 이력을 잃습니다). 마감 ${kstTime(deadline)}`,
      };
    }
  }
  return { ok: true, connection: c, deadline, request, skipped };
}

/** The facts `decideSync` needs, read through `repo`. */
export async function loadSyncFacts(repo: WaOnboardingRepository, ids: AccountIds, types: readonly SyncType[], now: Date): Promise<SyncFacts> {
  const connection = await repo.latestConnection();
  const requested: Partial<Record<SyncType, OnboardingEvent>> = {};
  let webhook: SyncFacts["webhook"] = null;
  if (connection && idsMatch(ids, connection)) {
    for (const t of types) {
      const e = await repo.syncRequestedAfter(connection.id, t);
      if (e) requested[t] = e;
    }
    webhook = await repo.webhookSeenSince(ids.wabaId, connection.at);
  }
  return { now, ids, connection, requested, webhook };
}

export type SyncStep =
  | { type: SyncType; status: "requested"; request_id: string | null }
  | { type: SyncType; status: "skipped"; at: string }
  | { type: SyncType; status: "refused"; reason: SyncRefusal; message: string }
  | { type: SyncType; status: "failed"; error: Error };

/** A Db view of an open transaction (the repositories take a Db; nothing nests or closes it). */
const onTransaction = (tx: Queryable): Db => ({ ...tx, transaction: (fn) => fn(tx), close: async () => {} });

/**
 * Ask Meta for each type in order (gate → POST smb_app_data → event sync_requested), stopping at the first refusal or
 * failure. A database error after Meta accepted a request is thrown with the request named, so nobody retries it blind.
 */
export async function requestSyncs(
  db: Db,
  graph: WaGraph,
  ids: AccountIds,
  types: readonly SyncType[],
  opts: { now?: () => Date; actor?: string } = {},
): Promise<SyncStep[]> {
  const now = opts.now ?? (() => new Date());
  const steps: SyncStep[] = [];
  for (const type of types) {
    const step = await db.transaction(async (tx): Promise<SyncStep> => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [SYNC_LOCK]);
      const repo = new WaOnboardingRepository(onTransaction(tx));
      const d = decideSync(await loadSyncFacts(repo, ids, [type], now()), [type]);
      if (!d.ok) return { type, status: "refused", reason: d.reason, message: d.message };
      if (!d.request.length) return { type, status: "skipped", at: d.skipped[0]!.at };
      let requestId: string | null;
      try {
        requestId = (await graph.requestSync(ids.phoneNumberId, type)).request_id;
      } catch (err) {
        return { type, status: "failed", error: err as Error };
      }
      try {
        await repo.add({ kind: "sync_requested", waba_id: ids.wabaId, phone_number_id: ids.phoneNumberId, sync_type: type, data: { request_id: requestId }, actor: opts.actor ?? "g9crm" }, tx);
      } catch (err) {
        throw new Error(`${SYNC_LABEL[type]} 동기화 요청은 Meta 가 받았지만(요청 ID ${requestId ?? "없음"}) 기록하지 못했습니다 — 같은 종류를 다시 요청하지 마세요 (${(err as Error).message})`);
      }
      return { type, status: "requested", request_id: requestId };
    });
    steps.push(step);
    if (step.status === "refused" || step.status === "failed") break;
  }
  return steps;
}

// ------------------------------------------------------------------ status

export interface WaStatus {
  now: Date;
  ids: AccountIds | null;
  connection: OnboardingEvent | null;
  deadline: string | null;
  /** Latest `subscribed` of the connection's WABA after the connection. */
  subscribed: OnboardingEvent | null;
  sync: Record<SyncType, OnboardingEvent | null>;
  /** Latest account_update (of the connection's WABA once connected): event name (checked) and time. */
  accountUpdate: { event: string | null; at: string } | null;
  webhook: { inbox_id: string; received_at: string } | null;
  inbox: { pending: number; processed: number; parked: number };
}

async function allEvents(repo: WaOnboardingRepository): Promise<OnboardingEvent[]> {
  const out: OnboardingEvent[] = [];
  let after = "0";
  for (let page = 0; page < EVENT_PAGES_MAX; page++) {
    const rows = await repo.eventsAfter(after, EVENT_PAGE);
    out.push(...rows);
    if (rows.length < EVENT_PAGE) break;
    after = rows[rows.length - 1]!.id;
  }
  return out;
}

export async function loadStatus(db: Db, ids: AccountIds | null, now: Date): Promise<WaStatus> {
  const repo = new WaOnboardingRepository(db);
  const connection = await repo.latestConnection();
  const events = await allEvents(repo);
  const after = connection ? events.filter((e) => BigInt(e.id) > BigInt(connection.id)) : [];
  const last = (xs: OnboardingEvent[]) => xs[xs.length - 1] ?? null;
  const subscribed = connection ? last(after.filter((e) => e.kind === "subscribed" && e.waba_id === connection.waba_id)) : null;
  const firstSync = (t: SyncType) => (connection ? (after.find((e) => e.kind === "sync_requested" && e.sync_type === t) ?? null) : null);
  const au = last(events.filter((e) => e.kind === "account_update" && (!connection || e.waba_id === connection.waba_id)));
  const ev = au?.data.event;
  return {
    now,
    ids,
    connection,
    deadline: connection ? syncDeadline(connection.at) : null,
    subscribed,
    sync: { smb_app_state_sync: firstSync("smb_app_state_sync"), history: firstSync("history") },
    accountUpdate: au ? { event: typeof ev === "string" && ACCOUNT_EVENT_RE.test(ev) ? ev : null, at: au.at } : null,
    webhook: connection?.waba_id ? await repo.webhookSeenSince(connection.waba_id, connection.at) : null,
    inbox: await new MessageRepository(db).inboxCounts(),
  };
}

const inboxLine = (i: WaStatus["inbox"]): string => `대기 ${i.pending} · 처리 ${i.processed} · 보류 ${i.parked}`;
const syncDone = (s: WaStatus): boolean => !!(s.sync.smb_app_state_sync && s.sync.history);
const windowOpen = (s: WaStatus): boolean => !!s.deadline && s.now.getTime() <= Date.parse(s.deadline);

/** What to do next, or null when nothing is pending. */
export function nextStep(s: WaStatus): string | null {
  const c = s.connection;
  if (!c) return "sudo g9crm wa connect 로 WhatsApp Business 앱 연결";
  if (!s.ids) return "VM 에 계정 ID(wa-ids.env)가 없습니다 — sudo g9crm wa connect 로 다시 연결";
  if (!idsMatch(s.ids, c)) return "wa-ids.env 의 계정 ID 가 마지막 연결과 다릅니다 — sudo g9crm wa status 로 확인";
  if (!s.subscribed) return "앱 구독 — sudo g9crm wa subscribe";
  if (!syncDone(s) && windowOpen(s)) {
    const left = `마감 ${kstTime(s.deadline!)}, ${remaining(s.deadline!, s.now)}`;
    return s.webhook ? `연락처 · 이력 동기화 — sudo g9crm wa sync (${left})` : `다른 휴대폰에서 시험 메시지를 보내 웹훅 도착을 확인한 뒤 sudo g9crm wa sync (${left})`;
  }
  return null;
}

const syncWord = (s: WaStatus, t: SyncType, brief: boolean): string => {
  const e = s.sync[t];
  if (e) return brief ? "요청함" : kstTime(e.at);
  return windowOpen(s) ? "아직" : "안 함(기한 지남)";
};

/** The full wa-status report. */
export function formatStatus(s: WaStatus): string[] {
  const c = s.connection;
  const account = s.ids ? `WABA ${s.ids.wabaId} · 전화번호 ID ${s.ids.phoneNumberId}` : c ? "없음 (wa-ids.env 의 WA_WABA_ID · WA_PHONE_NUMBER_ID)" : "연결 전 (WA_WABA_ID · WA_PHONE_NUMBER_ID 없음)";
  const lines = [`계정: ${account}`];
  if (!c) {
    lines.push("연결: 기록 없음 — sudo g9crm wa connect");
  } else {
    lines.push(`연결: ${kstTime(c.at)} (WABA ${c.waba_id ?? "없음"} · 전화번호 ID ${c.phone_number_id ?? "없음"}) · 동기화 마감 ${kstTime(s.deadline!)} (${remaining(s.deadline!, s.now)})`);
    if (s.ids && !idsMatch(s.ids, c)) lines.push("주의: 위 계정 ID 가 마지막 연결과 다릅니다 — sudo g9crm wa connect 로 다시 연결하거나 wa-ids.env 를 확인하세요");
    lines.push(`앱 구독: ${s.subscribed ? kstTime(s.subscribed.at) : "아직 — sudo g9crm wa subscribe"}`);
    lines.push(`동기화 요청: 연락처 ${syncWord(s, "smb_app_state_sync", false)} · 이력 ${syncWord(s, "history", false)}`);
  }
  lines.push(`계정 알림(account_update): ${s.accountUpdate ? `${s.accountUpdate.event ?? "(이름 없음)"} · ${kstTime(s.accountUpdate.at)}` : "없음"}`);
  if (c) lines.push(`마지막 웹훅(이 계정, 연결 뒤): ${s.webhook ? kstTime(s.webhook.received_at) : "아직 없음 — 다른 휴대폰에서 이 번호로 시험 메시지를 보내 보세요"}`);
  lines.push(`수신함: ${inboxLine(s.inbox)}`);
  const todo = c ? nextStep(s) : null;
  if (todo) lines.push(`할 일: ${todo}`);
  return lines;
}

/** At most 3 short lines for `g9crm status`. */
export function formatBrief(s: WaStatus): string[] {
  const c = s.connection;
  if (!c) return ["연결 기록 없음 — sudo g9crm wa connect", `수신함 ${inboxLine(s.inbox)}`];
  const lines = [
    `연결 ${kstTime(c.at)} · 앱 구독 ${s.subscribed ? "됨" : "안 됨"} · 연락처 ${syncWord(s, "smb_app_state_sync", true)} · 이력 ${syncWord(s, "history", true)}`,
    `마지막 웹훅 ${s.webhook ? kstTime(s.webhook.received_at) : "없음"} · 수신함 ${inboxLine(s.inbox)}`,
  ];
  const todo = nextStep(s);
  if (todo) lines.push(`할 일: ${todo}`);
  return lines;
}

// ------------------------------------------------------------------ --remote

export interface RemoteStatus {
  phone: PhoneNumber | { error: string };
  apps: Array<{ id: string | null; name: string | null }> | { error: string };
}

const isError = (v: unknown): v is { error: string } => typeof v === "object" && v !== null && "error" in v;

/** What Meta says about the number and the WABA's subscribed apps (Graph errors become lines, not exceptions). */
export async function loadRemote(graph: WaGraph, ids: AccountIds): Promise<RemoteStatus> {
  const settle = async <T>(p: Promise<T>): Promise<T | { error: string }> => {
    try {
      return await p;
    } catch (err) {
      return { error: graphFailure(err) };
    }
  };
  return { phone: await settle(graph.phoneInfo(ids.phoneNumberId)), apps: await settle(graph.subscribedApps(ids.wabaId)) };
}

export function formatRemote(r: RemoteStatus, appId: string | null): { lines: string[]; failed: boolean } {
  const lines: string[] = [];
  let failed = false;
  if (isError(r.phone)) {
    failed = true;
    lines.push(`번호: Meta 확인 실패 — ${r.phone.error}`);
  } else {
    const four = lastFour(r.phone.display_phone_number);
    const platform = plain(r.phone.platform_type, 40);
    const quality = plain(r.phone.quality_rating, 40);
    lines.push(
      `번호: ${four ? `끝 ${four}` : "알 수 없음"} · 이름 ${plain(r.phone.verified_name) ?? "없음"} · 플랫폼 ${platform ?? "알 수 없음"}` +
        `${platform === "CLOUD_API" ? "" : " (CLOUD_API 가 아님 — 공존 연결을 확인하세요)"} · 품질 ${quality ?? "알 수 없음"}`,
    );
  }
  if (isError(r.apps)) {
    failed = true;
    lines.push(`구독 앱: Meta 확인 실패 — ${r.apps.error}`);
  } else if (!appId) {
    lines.push(`구독 앱: ${r.apps.length}개 (WA_APP_ID 가 없어 이 앱인지는 확인하지 않음)`);
  } else {
    const ours = r.apps.some((a) => a.id === appId);
    lines.push(`구독 앱: ${r.apps.length}개 · 이 앱(${appId}) ${ours ? "있음" : "없음 — sudo g9crm wa subscribe"}`);
  }
  return { lines, failed };
}
