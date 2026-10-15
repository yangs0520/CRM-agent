/**
 * Telegram commands (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md §10.4). `sudo g9crm tg …` runs them with only the
 * credential files each one needs:
 *
 *   crm tg-setwebhook [--force]        getMe → getWebhookInfo → setWebhook → getWebhookInfo     TG_BOT_TOKEN,
 *                                      (no database)                                            TG_WEBHOOK_SECRET,
 *                                                                                               CRM_PUBLIC_URL
 *   crm tg-unsetwebhook                deleteWebhook - pending updates are kept (no database)   TG_BOT_TOKEN
 *   crm tg-status [--remote] [--brief] business accounts, inbox, attachments; --remote adds      (--remote: TG_BOT_TOKEN)
 *                                      getMe and getWebhookInfo
 *   crm tg-allow [--user ID]           allow a business account (owner user id): its held updates are processed
 *   crm tg-deny --user ID              deny one: its held updates are deleted, later ones are finished without a body
 *
 * Exit codes: 0 done; 1 a Bot API or network failure; 2 a refused precondition or bad input (ConfigError - the CLI
 * prints it). Output goes through deps.out / deps.err (Korean). The token and the webhook secret are `Secret`s: they go
 * to the Bot API host only and are never printed, logged or stored; Telegram's error texts are printed without tokens
 * or URLs. Commands holding the token refuse TG_SEND_ENABLED first. The business accounts are the company's own (or
 * strangers who connected the public bot): their user id, @username and name are printed so a person can decide -
 * never a customer's.
 */
import { tgTime } from "@crm/contracts";
import type { Db } from "../storage/db.js";
import { migrate } from "../storage/migrations.js";
import { TelegramRepository, type TgConnection, type TgConnectionWithOwner, type TgPendingOwner } from "../storage/telegram.js";
import { ConfigError } from "../whatsapp/config.js";
import { kstTime, plain } from "../whatsapp/onboarding.js";
import { TG_ALLOWED_UPDATES, TG_MAX_CONNECTIONS, TgApiError, TgBotApi } from "./bot-api.js";
import { tgCliConfigFromEnv, tgWebhookSecretFromEnv, tgWebhookUrlFromEnv } from "./config.js";
import { connectionCounts, extraRights, grantedRights, isOurWebhook, scrubTgError } from "./status.js";

export type TgCliValues = Readonly<Record<string, string | boolean | undefined>>;
type Env = Readonly<Record<string, string | undefined>>;
export const TG_COMMANDS = ["tg-setwebhook", "tg-unsetwebhook", "tg-status", "tg-allow", "tg-deny"] as const;
export type TgCommand = (typeof TG_COMMANDS)[number];

export interface TgCliDeps {
  /** Opens CRM_DATABASE_URL (or --pglite); the command closes what it opened. */
  openDb: () => Promise<Db>;
  out?: (line: string) => void;
  err?: (line: string) => void;
  /** Clock (tests). */
  now?: () => Date;
  /** fetch for the Bot API (tests). */
  fetchImpl?: typeof fetch;
}

interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  now: () => Date;
}

const ACTOR = "g9crm";
/** A Telegram user id as `--user` takes it. */
const USER_ID_RE = /^[0-9]{5,20}$/u;
/** How the company account connects the bot (`bot` = "@username" when known). */
const nextConnect = (bot?: string): string =>
  `회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇 에서 ${bot ? `${bot} 을` : "이 봇을"} 연결하고 권한은 모두 끄세요(받기만)`;

export async function tgCommand(command: TgCommand, values: TgCliValues, env: Env, deps: TgCliDeps): Promise<number> {
  const io: Io = {
    out: deps.out ?? ((line) => console.log(line)),
    err: deps.err ?? ((line) => console.error(line)),
    now: deps.now ?? (() => new Date()),
  };
  switch (command) {
    case "tg-setwebhook":
      return setWebhook(values, env, deps, io);
    case "tg-unsetwebhook":
      return unsetWebhook(env, deps, io);
    case "tg-status":
      return status(values, env, deps, io);
    case "tg-allow":
      return allow(values, deps, io);
    case "tg-deny":
      return deny(values, deps, io);
    default:
      throw new ConfigError(`unknown Telegram command ${JSON.stringify(command)}`);
  }
}

// ------------------------------------------------------------------ helpers

/** The Bot API client of the token commands; TG_SEND_ENABLED is refused before the token is read. */
function botApi(env: Env, deps: TgCliDeps): TgBotApi {
  const cfg = tgCliConfigFromEnv(env);
  return new TgBotApi({ base: cfg.apiBase, token: cfg.token, ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) });
}

/** A Bot API failure in Korean with what to check (the message is already free of tokens and URLs). */
export function tgFailure(err: unknown): string {
  if (!(err instanceof TgApiError)) return (err as Error).name || "Error";
  let hint = "";
  if (err.kind === "AUTH") hint = " — 봇 토큰이 거절됩니다: @BotFather 에서 토큰을 확인하고 sudo g9crm cred set telegram";
  else if (err.kind === "RATE") hint = ` — 요청이 너무 잦습니다: ${err.retryAfter ?? 30}초 뒤 다시 실행하세요`;
  else if (err.kind === "NETWORK") hint = " — VM 에서 api.telegram.org 로 나가는 연결을 확인하세요";
  else if (err.kind === "CONFLICT") hint = " — 다른 프로그램이 이 봇의 업데이트를 받고 있습니다(getUpdates): CRM 전용 봇인지 확인하세요";
  return `${err.message}${hint}`;
}

/** A username fit for a terminal ("@name"), or "" when there is none or it is not one. */
const at = (username: string | null | undefined): string => (username && /^[A-Za-z0-9_]{1,64}$/u.test(username) ? `@${username}` : "");

/** "@g9_motors (G9 Motors) · 사용자 ID 7000000001" - a business account as the operator recognises it. */
function describeOwner(o: { owner_user_id: string; owner_username: string | null; owner_name: string | null }): string {
  const name = plain(o.owner_name, 60);
  const who = [at(o.owner_username), name ? `(${name})` : ""].filter(Boolean).join(" ");
  return `${who ? `${who} · ` : ""}사용자 ID ${o.owner_user_id}`;
}

const OWNER_STATE: Readonly<Record<TgConnectionWithOwner["owner_status"], string>> = { allowed: "허용", pending: "허용 대기", denied: "거부" };

function rightsText(rights: Readonly<Record<string, boolean>>): string {
  const granted = grantedRights(rights);
  if (!granted.length) return "권한 없음(받기만)";
  const extra = extraRights(granted);
  return `권한 ${granted.join(", ")}${extra.length ? " — !! 받기에 필요 없는 권한: 휴대폰 앱에서 끄세요" : ""}`;
}

/** The host of a URL (never its path or query - another program's URL may carry its own token). */
function hostOf(url: string): string {
  try {
    return new URL(url).host || "?";
  } catch {
    return "?";
  }
}

function readUserId(values: TgCliValues): string | null {
  const raw = values.user;
  if (raw === undefined) return null;
  if (typeof raw !== "string" || !USER_ID_RE.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new ConfigError("--user 는 Telegram 사용자 ID(숫자 5~20자리)입니다 — sudo g9crm tg status 에서 확인");
  }
  return String(Number(raw));
}

function expectedUrl(env: Env): string | null {
  try {
    return env.CRM_PUBLIC_URL?.trim() ? tgWebhookUrlFromEnv(env) : null;
  } catch {
    return null;
  }
}

async function withDb<T>(deps: TgCliDeps, fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await deps.openDb();
  try {
    await migrate(db);
    return await fn(db);
  } finally {
    await db.close();
  }
}

// ------------------------------------------------------------------ tg-setwebhook / tg-unsetwebhook (no database)

async function setWebhook(values: TgCliValues, env: Env, deps: TgCliDeps, io: Io): Promise<number> {
  const api = botApi(env, deps);
  const secret = tgWebhookSecretFromEnv(env);
  const url = tgWebhookUrlFromEnv(env);
  const force = values.force === true;

  let me;
  try {
    me = await api.getMe();
  } catch (err) {
    io.err(`봇 확인(getMe) 실패: ${tgFailure(err)}`);
    return 1;
  }
  const bot = at(me.username) || "@?";
  io.out(`봇 ${bot}`);
  if (me.can_connect_to_business !== true) {
    io.out("!! Business Mode 가 꺼져 있습니다 — @BotFather › /mybots › 이 봇 › Bot Settings › Business Mode 를 켜세요(웹훅은 그대로 등록합니다)");
  }
  let before;
  try {
    before = await api.getWebhookInfo();
  } catch (err) {
    io.err(`웹훅 확인(getWebhookInfo) 실패: ${tgFailure(err)}`);
    return 1;
  }
  if (before.url && before.url !== url && !force) {
    io.err(
      `이 봇에는 이미 다른 웹훅(${hostOf(before.url)})이 걸려 있습니다 — 다른 프로그램이 이 봇을 쓰고 있을 수 있습니다. ` +
        "경매 분석(g9-collector) 알림 봇이 아닌지 확인하세요(그 봇에 걸면 그쪽 받기가 멈춤). CRM 전용 봇이 맞으면: sudo g9crm tg webhook --force",
    );
    return 2;
  }
  try {
    const ok = await api.setWebhook({ url, secret_token: secret, allowed_updates: TG_ALLOWED_UPDATES, max_connections: TG_MAX_CONNECTIONS });
    if (!ok) {
      io.err("웹훅 등록 실패: Telegram 이 성공(true)으로 답하지 않았습니다 — 잠시 뒤 sudo g9crm tg webhook 을 다시 실행하세요");
      return 1;
    }
  } catch (err) {
    io.err(`웹훅 등록(setWebhook) 실패: ${tgFailure(err)}`);
    return 1;
  }
  let after;
  try {
    after = await api.getWebhookInfo();
  } catch (err) {
    io.err(`웹훅을 등록했지만 확인(getWebhookInfo)하지 못했습니다: ${tgFailure(err)} — sudo g9crm tg status 로 다시 확인하세요`);
    return 1;
  }
  const matches = after.url === url;
  io.out(`웹훅 ${url} — ${matches ? "등록됨(주소 일치)" : `!! Telegram 에 다른 주소(${hostOf(after.url)})가 남아 있습니다`}`);
  io.out(`받을 업데이트 ${TG_ALLOWED_UPDATES.join(" · ")} · 동시 연결 ${TG_MAX_CONNECTIONS} · 아직 전달 안 된 업데이트 ${after.pending_update_count}`);
  if (after.last_error_message) {
    const when = after.last_error_date ? kstTime(tgTime(after.last_error_date)) : "시각 모름";
    io.out(`Telegram 의 마지막 전달 오류(${when}): ${scrubTgError(after.last_error_message)} — 몇 분 뒤 sudo g9crm tg status 로 다시 확인`);
  }
  io.out(`다음: ${nextConnect(bot)} → sudo g9crm tg status → sudo g9crm tg allow`);
  return matches ? 0 : 1;
}

async function unsetWebhook(env: Env, deps: TgCliDeps, io: Io): Promise<number> {
  const api = botApi(env, deps);
  try {
    if (!(await api.deleteWebhook())) {
      io.err("웹훅 끄기 실패: Telegram 이 성공(true)으로 답하지 않았습니다 — 잠시 뒤 다시 실행하세요");
      return 1;
    }
  } catch (err) {
    io.err(`웹훅 끄기(deleteWebhook) 실패: ${tgFailure(err)}`);
    return 1;
  }
  io.out("웹훅을 껐습니다 — 아직 전달 안 된 업데이트는 Telegram 이 24시간 보관합니다(다시 켜기: sudo g9crm tg webhook)");
  return 0;
}

// ------------------------------------------------------------------ tg-status

interface LocalStatus {
  connections: TgConnectionWithOwner[];
  pending: TgPendingOwner[];
  inbox: Awaited<ReturnType<TelegramRepository["tgInboxCounts"]>>;
  media: Awaited<ReturnType<TelegramRepository["mediaCounts"]>>;
  lastUpdateAt: string | null;
}

async function loadLocal(db: Db): Promise<LocalStatus> {
  const tg = new TelegramRepository(db);
  return {
    connections: await tg.listConnections(),
    pending: await tg.pendingOwners(),
    inbox: await tg.tgInboxCounts(),
    media: await tg.mediaCounts(),
    lastUpdateAt: await tg.lastUpdateAt(),
  };
}

function formatLocal(s: LocalStatus): string[] {
  const lines: string[] = [];
  if (!s.connections.length) lines.push(`[Telegram 회사 계정] 연결 없음 — ${nextConnect()}(먼저 sudo g9crm tg webhook)`);
  else {
    lines.push("[Telegram 회사 계정]");
    for (const c of s.connections) {
      const state = `${OWNER_STATE[c.owner_status]} · 연결 ${c.is_enabled ? "켜짐" : "꺼짐"} · ${rightsText(c.rights)}`;
      const todo = c.owner_status === "pending" ? ` — 허용: sudo g9crm tg allow ${c.owner_user_id} · 거부: sudo g9crm tg deny ${c.owner_user_id}` : "";
      lines.push(`  ${describeOwner(c)} · ${state}${todo}`);
    }
  }
  const last = s.lastUpdateAt ? kstTime(s.lastUpdateAt) : "없음";
  lines.push(`[Telegram 수신함] 대기 ${s.inbox.pending} · 보류(허용 전) ${s.inbox.held} · 처리 못 함 ${s.inbox.parked} · 처리 ${s.inbox.processed} · 마지막 수신 ${last}`);
  lines.push(`[Telegram 첨부] 받을 것 ${s.media.pending} · 저장 ${s.media.stored} · 20MB 넘음 ${s.media.too_large} · 실패 ${s.media.failed} · 건너뜀 ${s.media.skipped}`);
  return lines;
}

/** At most three lines (the g9crm status summary). */
function formatBrief(s: LocalStatus): string[] {
  const c = connectionCounts(s.connections);
  const last = s.lastUpdateAt ? kstTime(s.lastUpdateAt) : "없음";
  return [
    `회사 계정 허용 ${c.allowed} · 허용 대기 ${c.pending} · 거부 ${c.denied} · 연결 꺼짐 ${c.disabled}${c.pending ? " — sudo g9crm tg allow" : ""}`,
    `수신함 대기 ${s.inbox.pending} · 보류 ${s.inbox.held} · 처리 못 함 ${s.inbox.parked} · 마지막 수신 ${last}`,
    `첨부 받을 것 ${s.media.pending} · 실패 ${s.media.failed} · 20MB 넘음 ${s.media.too_large}`,
  ];
}

async function status(values: TgCliValues, env: Env, deps: TgCliDeps, io: Io): Promise<number> {
  const remote = values.remote === true;
  const brief = values.brief === true;
  if (remote && brief) throw new ConfigError("--remote 와 --brief 는 함께 쓰지 않습니다");
  const api = remote ? botApi(env, deps) : null;
  const local = await withDb(deps, loadLocal);
  for (const line of brief ? formatBrief(local) : formatLocal(local)) io.out(line);
  if (!api) return 0;
  io.out("[Telegram 확인]");
  let failed = false;
  try {
    const me = await api.getMe();
    io.out(`  봇 ${at(me.username) || "@?"} · Business Mode ${me.can_connect_to_business === true ? "켜짐" : "꺼짐 — @BotFather › Bot Settings › Business Mode"}`);
  } catch (err) {
    io.err(`  봇 확인(getMe) 실패: ${tgFailure(err)}`);
    failed = true;
  }
  try {
    const info = await api.getWebhookInfo();
    const expected = expectedUrl(env);
    if (!info.url) io.out("  웹훅 없음 — sudo g9crm tg webhook");
    else if (isOurWebhook(info.url, expected)) io.out(`  웹훅 ${info.url} (이 CRM) · 아직 전달 안 된 업데이트 ${info.pending_update_count} · 동시 연결 ${info.max_connections ?? "?"}`);
    else io.out(`  !! 웹훅이 다른 주소(${hostOf(info.url)})입니다 — CRM 전용 봇이 맞으면 sudo g9crm tg webhook --force`);
    if (info.last_error_message) {
      const when = info.last_error_date ? kstTime(tgTime(info.last_error_date)) : "시각 모름";
      io.out(`  Telegram 의 마지막 전달 오류(${when}): ${scrubTgError(info.last_error_message)}`);
    }
  } catch (err) {
    io.err(`  웹훅 확인(getWebhookInfo) 실패: ${tgFailure(err)}`);
    failed = true;
  }
  return failed ? 1 : 0;
}

// ------------------------------------------------------------------ tg-allow / tg-deny (database only)

async function allow(values: TgCliValues, deps: TgCliDeps, io: Io): Promise<number> {
  const given = readUserId(values);
  const by = typeof values.by === "string" && values.by.trim() ? values.by.trim().slice(0, 80) : ACTOR;
  return withDb(deps, async (db) => {
    const tg = new TelegramRepository(db);
    let ownerId = given;
    if (ownerId === null) {
      const pending = await tg.pendingOwners();
      if (!pending.length) {
        io.err(`허용 대기 중인 Telegram 계정이 없습니다 — ${nextConnect()}(먼저 sudo g9crm tg webhook), 그다음 sudo g9crm tg allow`);
        return 2;
      }
      if (pending.length > 1) {
        io.err("허용 대기 중인 계정이 여럿입니다 — 회사 계정의 사용자 ID 를 붙여 다시 실행하세요(모르는 계정은 sudo g9crm tg deny <ID>):");
        for (const p of pending) io.err(`  sudo g9crm tg allow ${p.owner_user_id}   ${describeOwner(p)} · 연결 ${p.connections}(켜짐 ${p.enabled})`);
        return 2;
      }
      ownerId = pending[0]!.owner_user_id;
    }
    const before = await tg.ownerStatus(ownerId);
    const conns: TgConnection[] = await tg.connectionsOf(ownerId);
    await tg.setOwner(ownerId, "allowed", by);
    const released = await tg.releaseHeld(conns.map((c) => c.connection_id));
    const who = conns[0] ? describeOwner(conns[0]) : `사용자 ID ${ownerId}`;
    io.out(`허용했습니다: ${who}${before === "allowed" ? " (이미 허용됨)" : ""} — 보류했던 업데이트 ${released}건을 작업(tg-worker)이 곧 처리합니다`);
    if (before === "denied") io.out("거부했던 계정을 허용으로 바꿨습니다 — 거부 동안 온 대화는 남아 있지 않습니다");
    if (!conns.length) io.out(`이 계정의 연결은 아직 보지 못했습니다 — ${nextConnect()}. 연결하면 바로 기록합니다`);
    else if (!conns.some((c) => c.is_enabled)) io.out("이 계정의 연결이 꺼져 있습니다 — 회사 계정 앱 › 설정 › Telegram Business › 챗봇 에서 다시 켜면 기록합니다");
    else if (conns.some((c) => c.is_enabled && extraRights(grantedRights(c.rights)).length)) io.out("!! 봇 권한이 넓습니다 — 휴대폰 앱에서 받기에 필요 없는 권한을 끄세요");
    io.out("확인: sudo g9crm status · 다른 계정에서 회사 계정으로 시험 메시지 → CRM 화면");
    return 0;
  });
}

async function deny(values: TgCliValues, deps: TgCliDeps, io: Io): Promise<number> {
  const ownerId = readUserId(values);
  if (ownerId === null) throw new ConfigError("--user <사용자 ID> 가 필요합니다 — 거부할 계정은 sudo g9crm tg status 에서 확인");
  const by = typeof values.by === "string" && values.by.trim() ? values.by.trim().slice(0, 80) : ACTOR;
  return withDb(deps, async (db) => {
    const tg = new TelegramRepository(db);
    const before = await tg.ownerStatus(ownerId);
    const conns = await tg.connectionsOf(ownerId);
    await tg.setOwner(ownerId, "denied", by);
    const deleted = await tg.deleteHeld(conns.map((c) => c.connection_id));
    const who = conns[0] ? describeOwner(conns[0]) : `사용자 ID ${ownerId}`;
    io.out(`거부했습니다: ${who} — 보류했던 업데이트 ${deleted}건을 지웠고, 앞으로 이 계정의 대화는 본문 없이 끝냅니다`);
    if (before === "allowed") io.out("허용했던 계정입니다 — 이미 기록한 대화는 그대로 남습니다");
    return 0;
  });
}
