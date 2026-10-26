/**
 * Telegram commands (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md §10.4). `sudo g9crm tg …` runs them with only the
 * credential files each one needs:
 *
 *   crm tg-botinfo                     getMe → getWebhookInfo: which bot a token belongs to     TG_BOT_TOKEN (cred set
 *                                      (no database; `cred set telegram` runs it before it      telegram: the typed
 *                                      saves the token)                                         one, environment only)
 *   crm tg-setwebhook [--force]        getMe → getWebhookInfo → setWebhook → getWebhookInfo     TG_BOT_TOKEN,
 *     [--previous-url URL]             (no database)                                            TG_WEBHOOK_SECRET,
 *                                                                                               CRM_PUBLIC_URL
 *   crm tg-unsetwebhook                deleteWebhook - pending updates are kept (no database)   TG_BOT_TOKEN
 *   crm tg-status [--remote] [--brief] business accounts, inbox, attachments; --remote adds      (--remote: TG_BOT_TOKEN)
 *                                      getMe and getWebhookInfo; kit 0.12.9 review: "!!" lines when
 *                                      the sending account (tg-user) is not the allowed, connected
 *                                      one or the bot never delivered its sends back
 *   crm tg-allow --user ID             allow a business account (owner user id): its held updates are processed;
 *                                      without --user nothing is allowed - the accounts waiting are listed (exit 2)
 *   crm tg-deny --user ID              deny one: its held updates are deleted, later ones are finished without a body
 *   crm tg-media-retry                 attachments marked failed back in line (the worker fetches them again)
 *
 * Exit codes: 0 done; 1 a Bot API or network failure; 2 a refused precondition or bad input (ConfigError - the CLI
 * prints it). Output goes through deps.out / deps.err (Korean). The token and the webhook secret are `Secret`s: they go
 * to the Bot API host only and are never printed, logged or stored; Telegram's error texts are printed without tokens
 * or URLs. Commands holding the token check TG_SEND_ENABLED first (either value; a typo is refused). The business
 * accounts are the company's own (or strangers who connected the public bot): their user id, @username and name are
 * printed so a person can decide - never a customer's.
 */
import { tgTime } from "@crm/contracts";
import type { Db } from "../storage/db.js";
import { migrate } from "../storage/migrations.js";
import { TelegramRepository, type TgConnection, type TgConnectionWithOwner, type TgPendingOwner } from "../storage/telegram.js";
import { ConfigError } from "../whatsapp/config.js";
import { kstTime, plain } from "../whatsapp/onboarding.js";
import { TG_ALLOWED_UPDATES, TG_MAX_CONNECTIONS, TG_RETRY_DELAYS_MS, TgApiError, TgBotApi } from "./bot-api.js";
import { TG_WEBHOOK_PATH, tgCliConfigFromEnv, tgWebhookSecretFromEnv, tgWebhookUrlFromEnv } from "./config.js";
import { connectionCounts, extraRights, grantedRights, isOurWebhook, scrubTgError } from "./status.js";
import { missingEchoes, readTgAccountStatus, tgBotChecks } from "./user/status.js";

export type TgCliValues = Readonly<Record<string, string | boolean | undefined>>;
type Env = Readonly<Record<string, string | undefined>>;
export const TG_COMMANDS = ["tg-botinfo", "tg-setwebhook", "tg-unsetwebhook", "tg-status", "tg-allow", "tg-deny", "tg-media-retry"] as const;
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
  /** Waits before repeating a Bot API call that got no answer (default TG_RETRY_DELAYS_MS: 1.5 s, 3 s; tests). */
  retryDelaysMs?: readonly number[];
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
/** Never `tg allow` alone: the operator first sees who is waiting (anyone can connect the public bot to their account). */
const ALLOW_BY_ID = "sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>";
/** How attachments marked failed are fetched again (their file ids stay valid). */
const MEDIA_RETRY = "실패한 첨부 다시 받기: sudo g9crm tg media-retry";

export async function tgCommand(command: TgCommand, values: TgCliValues, env: Env, deps: TgCliDeps): Promise<number> {
  const io: Io = {
    out: deps.out ?? ((line) => console.log(line)),
    err: deps.err ?? ((line) => console.error(line)),
    now: deps.now ?? (() => new Date()),
  };
  switch (command) {
    case "tg-botinfo":
      return botInfo(env, deps, io);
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
    case "tg-media-retry":
      return mediaRetry(deps, io);
    default:
      throw new ConfigError(`unknown Telegram command ${JSON.stringify(command)}`);
  }
}

// ------------------------------------------------------------------ helpers

/**
 * The Bot API client of the token commands; TG_SEND_ENABLED is checked before the token is read. A call that got no
 * answer is tried up to three times (1.5 s, then 3 s apart): one command run should not fail on one dropped connection.
 */
function botApi(env: Env, deps: TgCliDeps): TgBotApi {
  const cfg = tgCliConfigFromEnv(env);
  return new TgBotApi({
    base: cfg.apiBase,
    token: cfg.token,
    retryDelaysMs: deps.retryDelaysMs ?? TG_RETRY_DELAYS_MS,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });
}

/** A Bot API failure in Korean with what to check (the message is already free of tokens and URLs). */
export function tgFailure(err: unknown): string {
  if (!(err instanceof TgApiError)) return (err as Error).name || "Error";
  let hint = "";
  if (err.kind === "AUTH") hint = " — 봇 토큰이 거절됩니다: @BotFather 에서 토큰을 확인하고 sudo g9crm cred set telegram";
  else if (err.kind === "RATE") hint = ` — 요청이 너무 잦습니다: ${err.retryAfter ?? 30}초 뒤 다시 실행하세요`;
  else if (err.kind === "NETWORK") hint = " — VM 에서 api.telegram.org 로 나가는 연결을 확인하세요(토큰 없이 시험: curl -sI https://api.telegram.org — 첫 줄에 302 가 나오면 닿음)";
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

/**
 * --previous-url: this CRM's webhook at its previous public address (`https://<old CRM_PUBLIC_URL>/webhooks/telegram`),
 * passed by the VM setup when the address changed. A webhook still at exactly that URL may be replaced without --force;
 * any other one still may not (another program's webhook is never overwritten that way).
 */
function readPreviousUrl(values: TgCliValues): string | null {
  const raw = values["previous-url"];
  if (raw === undefined) return null;
  let u: URL | null = null;
  try {
    u = typeof raw === "string" ? new URL(raw) : null;
  } catch {
    u = null;
  }
  if (!u || u.protocol !== "https:" || u.username || u.password || u.search || u.hash || u.pathname !== TG_WEBHOOK_PATH) {
    throw new ConfigError(`--previous-url 는 이 CRM 의 전 웹훅 주소(https://<전 공개 주소>${TG_WEBHOOK_PATH})입니다`);
  }
  return raw as string;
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

// ------------------------------------------------------------------ tg-botinfo (no database)

/**
 * Which bot a token belongs to - `sudo g9crm cred set telegram` runs this BEFORE it saves the typed token: getMe →
 * getWebhookInfo. The first line has a fixed shape (g9crm reads the username from it for its yes question):
 *   봇 @<username> (표시 이름 <first_name>) · Business Mode 켜짐|꺼짐 · 웹훅: 없음|이 CRM 주소|다른 주소(<host>)
 * then what the operator should weigh: a bot without a webhook may be read with getUpdates by another program (the
 * auction-analysis alert bot is one) - a webhook stops it; another program's webhook; Business Mode off. "이 CRM 주소"
 * only when it equals CRM_PUBLIC_URL/webhooks/telegram. A refused token: "토큰이 맞지 않습니다", exit 1 (nothing is saved).
 */
async function botInfo(env: Env, deps: TgCliDeps, io: Io): Promise<number> {
  const api = botApi(env, deps);
  let me;
  try {
    me = await api.getMe();
  } catch (err) {
    if (err instanceof TgApiError && err.kind === "AUTH") {
      io.err(`토큰이 맞지 않습니다 — Telegram 이 거절했습니다(${err.message}): @BotFather › /mybots › 봇 › API Token 에서 확인하세요`);
    } else io.err(`봇 확인(getMe) 실패: ${tgFailure(err)}`);
    return 1;
  }
  let info;
  try {
    info = await api.getWebhookInfo();
  } catch (err) {
    io.err(`웹훅 확인(getWebhookInfo) 실패: ${tgFailure(err)}`);
    return 1;
  }
  const expected = expectedUrl(env);
  const ours = !!info.url && !!expected && info.url === expected;
  const name = plain(me.first_name, 64);
  const business = me.can_connect_to_business === true;
  const webhook = !info.url ? "없음" : ours ? "이 CRM 주소" : `다른 주소(${hostOf(info.url)})`;
  io.out(`봇 ${at(me.username) || "?"}${name ? ` (표시 이름 ${name})` : ""} · Business Mode ${business ? "켜짐" : "꺼짐"} · 웹훅: ${webhook}`);
  if (!info.url) {
    io.out("웹훅이 없는 봇입니다 — getUpdates 로 이 봇을 쓰는 프로그램(예: 경매 분석 g9-collector 의 알림 봇)이 있으면 웹훅을 거는 순간 그 프로그램이 메시지를 못 받습니다");
  } else if (!ours) {
    io.out("다른 주소의 웹훅이 걸려 있습니다 — 이 CRM 의 전 주소가 아니면 다른 프로그램이 이 봇을 쓰고 있습니다(그 프로그램의 봇이면 쓰지 마세요)");
  }
  if (!business) io.out("Business Mode 가 꺼져 있습니다 — 회사 계정에 연결하기 전에 @BotFather › /mybots › 이 봇 › Bot Settings › Business Mode 를 켜세요");
  return 0;
}

// ------------------------------------------------------------------ tg-setwebhook / tg-unsetwebhook (no database)

async function setWebhook(values: TgCliValues, env: Env, deps: TgCliDeps, io: Io): Promise<number> {
  const api = botApi(env, deps);
  const secret = tgWebhookSecretFromEnv(env);
  const url = tgWebhookUrlFromEnv(env);
  const force = values.force === true;
  const previous = readPreviousUrl(values);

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
    if (previous === null || before.url !== previous) {
      io.err(
        `이 봇에는 이미 다른 웹훅(${hostOf(before.url)})이 걸려 있습니다 — 다른 프로그램이 이 봇을 쓰고 있을 수 있습니다. ` +
          "경매 분석(g9-collector) 알림 봇이 아닌지 확인하세요(그 봇에 걸면 그쪽 받기가 멈춤). CRM 전용 봇이 맞으면: sudo g9crm tg webhook --force",
      );
      return 2;
    }
    // this CRM's own webhook at its previous public address (the setup after a change of address)
    io.out(`이 CRM 의 전 주소(${hostOf(previous)})에 걸린 웹훅을 새 주소로 바꿉니다`);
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
  io.out(`다음: ${nextConnect(bot)} → ${ALLOW_BY_ID}`);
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
  /**
   * Kit 0.12.9 review: whether the bot sees what the company account's session (tg-user) sends - the sending account is
   * not the allowed, connected one; sends the bot never delivered back (telegram/user/status.ts tgBotChecks).
   */
  checks: string[];
}

async function loadLocal(db: Db, now: Date): Promise<LocalStatus> {
  const tg = new TelegramRepository(db);
  return {
    connections: await tg.listConnections(),
    pending: await tg.pendingOwners(),
    inbox: await tg.tgInboxCounts(),
    media: await tg.mediaCounts(),
    lastUpdateAt: await tg.lastUpdateAt(),
    checks: tgBotChecks(await readTgAccountStatus(db), await missingEchoes(db, now), now),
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
  for (const c of s.checks) lines.push(`  !! ${c}`);
  const last = s.lastUpdateAt ? kstTime(s.lastUpdateAt) : "없음";
  lines.push(`[Telegram 수신함] 대기 ${s.inbox.pending} · 보류(허용 전) ${s.inbox.held} · 처리 못 함 ${s.inbox.parked} · 처리 ${s.inbox.processed} · 마지막 수신 ${last}`);
  lines.push(
    `[Telegram 첨부] 받을 것 ${s.media.pending} · 저장 ${s.media.stored} · 20MB 넘음 ${s.media.too_large} · 실패 ${s.media.failed} · 건너뜀 ${s.media.skipped}${s.media.failed ? ` — ${MEDIA_RETRY}` : ""}`,
  );
  return lines;
}

/** Three lines (the g9crm status summary), then the Business-bot checks as "!!" lines (kit 0.12.9 review, at most two). */
function formatBrief(s: LocalStatus): string[] {
  const c = connectionCounts(s.connections);
  const last = s.lastUpdateAt ? kstTime(s.lastUpdateAt) : "없음";
  return [
    `회사 계정 허용 ${c.allowed} · 허용 대기 ${c.pending} · 거부 ${c.denied} · 연결 꺼짐 ${c.disabled}${c.pending ? ` — ${ALLOW_BY_ID}` : ""}`,
    `수신함 대기 ${s.inbox.pending} · 보류 ${s.inbox.held} · 처리 못 함 ${s.inbox.parked} · 마지막 수신 ${last}`,
    `첨부 받을 것 ${s.media.pending} · 실패 ${s.media.failed} · 20MB 넘음 ${s.media.too_large}${s.media.failed ? ` — ${MEDIA_RETRY}` : ""}`,
    ...s.checks.map((x) => `!! ${x}`),
  ];
}

async function status(values: TgCliValues, env: Env, deps: TgCliDeps, io: Io): Promise<number> {
  const remote = values.remote === true;
  const brief = values.brief === true;
  if (remote && brief) throw new ConfigError("--remote 와 --brief 는 함께 쓰지 않습니다");
  const api = remote ? botApi(env, deps) : null;
  const local = await withDb(deps, (db) => loadLocal(db, io.now()));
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

/**
 * `tg-allow --user ID`. Without --user nothing is allowed, even when one account is waiting: anyone can connect the
 * public bot to their own business account, and allowing records that account's chats at once (its held updates
 * included) - the operator picks the company account by its @username and name. The accounts waiting are listed with
 * their exact allow / deny commands (exit 2).
 */
async function allow(values: TgCliValues, deps: TgCliDeps, io: Io): Promise<number> {
  const ownerId = readUserId(values);
  const by = typeof values.by === "string" && values.by.trim() ? values.by.trim().slice(0, 80) : ACTOR;
  return withDb(deps, async (db) => {
    const tg = new TelegramRepository(db);
    if (ownerId === null) {
      const pending = await tg.pendingOwners();
      if (!pending.length) {
        io.err(`허용 대기 중인 Telegram 계정이 없습니다 — ${nextConnect()}(먼저 sudo g9crm tg webhook), 그다음 ${ALLOW_BY_ID}`);
        return 2;
      }
      io.err(`허용 대기 중인 Telegram 계정 ${pending.length} — 아무것도 허용하지 않았습니다. 회사 계정(@사용자 이름 · 이름)이 맞는지 확인하고 그 줄의 명령을 실행하세요:`);
      for (const p of pending) {
        io.err(`  ${describeOwner(p)} · 연결 ${p.connections}(켜짐 ${p.enabled}) — 허용: sudo g9crm tg allow ${p.owner_user_id} · 모르는 계정이면 거부: sudo g9crm tg deny ${p.owner_user_id}`);
      }
      return 2;
    }
    const before = await tg.ownerStatus(ownerId);
    const conns: TgConnection[] = await tg.connectionsOf(ownerId);
    // Two statements, not one transaction: the decision is committed first, then the held rows are released - chosen
    // inside the statement (every connection of the account, one recorded a moment ago included), so the count takes in
    // a row the worker held a moment before. A worker that read "pending" before the decision and holds a row only after
    // the release sees the decision in its own sweep right after the hold and releases the row itself (inside a
    // transaction the decision stayed invisible to that sweep until COMMIT, and such a row waited for the next pass).
    // Should the release fail, the worker's sweep at the start of every pass settles it: none stays held either way.
    await tg.setOwner(ownerId, "allowed", by);
    const released = await tg.releaseHeldForOwner(ownerId);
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
    // like allow: the decision committed first, then the held rows (chosen inside the statement) deleted - a row the
    // worker holds after that is deleted by its own sweep right after the hold, so no body of a denied account stays
    await tg.setOwner(ownerId, "denied", by);
    const deleted = await tg.deleteHeldForOwner(ownerId);
    const who = conns[0] ? describeOwner(conns[0]) : `사용자 ID ${ownerId}`;
    io.out(`거부했습니다: ${who} — 보류했던 업데이트 ${deleted}건을 지웠고, 앞으로 이 계정의 대화는 본문 없이 끝냅니다`);
    if (before === "allowed") io.out("허용했던 계정입니다 — 이미 기록한 대화는 그대로 남습니다");
    return 0;
  });
}

// ------------------------------------------------------------------ tg-media-retry (database only)

/**
 * Attachments marked failed back in line (pending, attempts 0, due now): the worker fetches them again. Their file ids
 * stay valid, so a failure that outlasted the retries (a long Bot API, download or bucket outage) can be undone once it
 * is over. Prints the count.
 */
async function mediaRetry(deps: TgCliDeps, io: Io): Promise<number> {
  return withDb(deps, async (db) => {
    const n = await new TelegramRepository(db).requeueFailedMedia();
    io.out(n ? `받지 못한 첨부 ${n}건을 다시 받을 차례로 돌렸습니다 — 작업(tg-worker)이 곧 다시 받습니다(확인: sudo g9crm tg status)` : "다시 받을 첨부가 없습니다(실패 0)");
    return 0;
  });
}
