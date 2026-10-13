/**
 * WhatsApp onboarding commands (PRD §3 D23, kit 0.8.0; docs/WHATSAPP_ONBOARDING_REVIEW.md §5). `sudo g9crm wa …` runs
 * them with only the credential files each one needs:
 *
 *   crm wa-connect --result-fd 3 [--port 8792] [--timeout-minutes 30]   the one-time Embedded Signup page (connect.ts)
 *   crm wa-subscribe                          POST /<WABA>/subscribed_apps again           WA_WABA_ID, WA_ACCESS_TOKEN
 *   crm wa-sync [--type contacts|history|both]   contacts, then history (onboarding.ts gate)  WA_WABA_ID, WA_PHONE_NUMBER_ID,
 *                                                                                           WA_ACCESS_TOKEN
 *   crm wa-status [--remote] [--brief]        connection, subscription, sync, last webhook  ids optional; --remote needs
 *                                                                                           WA_ACCESS_TOKEN (WA_APP_ID opt.)
 *   crm privacy-page --company NAME --contact EMAIL [--date YYYY-MM-DD]   the /privacy page as HTML on stdout (no DB)
 *
 * Exit codes: 0 done; 1 a Graph API or other failure; 2 a refused precondition or bad input (ConfigError for bad flags
 * or environment - the CLI prints it). Output goes through deps.out / deps.err (Korean). The access token is a `Secret`
 * read with `secretFromEnv` (NAME or NAME_FILE); it goes to the Graph host only and is never printed, logged or stored.
 */
import type { Db } from "../storage/db.js";
import { migrate } from "../storage/migrations.js";
import { META_ID_RE, WaOnboardingRepository } from "../storage/wa-onboarding.js";
import { ConfigError, secretFromEnv, type Secret } from "./config.js";
import { CONNECT_PORT, CONNECT_TIMEOUT_MINUTES, runConnectCommand } from "./connect.js";
import { GraphError, graphFromEnv, type WaGraph } from "./graph.js";
import {
  formatBrief,
  formatRemote,
  formatStatus,
  graphFailure,
  kstTime,
  kstToday,
  loadRemote,
  loadStatus,
  requestSyncs,
  SYNC_CHOICES,
  SYNC_LABEL,
  syncTypesFor,
  type AccountIds,
  type SyncChoice,
} from "./onboarding.js";
import { checkPrivacyInput, renderPrivacyPage } from "./privacy-page.js";

export type CliValues = Readonly<Record<string, string | boolean | undefined>>;
export type Env = Readonly<Record<string, string | undefined>>;
export const WA_COMMANDS = ["wa-connect", "wa-subscribe", "wa-sync", "wa-status", "privacy-page"] as const;
export type WaCommand = (typeof WA_COMMANDS)[number];

export interface WaCliDeps {
  /** Opens CRM_DATABASE_URL (or --pglite); the caller closes nothing - the command closes what it opened. */
  openDb: () => Promise<Db>;
  out?: (line: string) => void;
  err?: (line: string) => void;
  /** Clock (tests). */
  now?: () => Date;
}

const ACTOR = "g9crm";
const ACCESS_TOKEN_RE = /^[A-Za-z0-9._|-]{20,1024}$/u;

interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  now: () => Date;
}

export async function waCommand(command: WaCommand, values: CliValues, env: Env, deps: WaCliDeps): Promise<number> {
  const io: Io = {
    out: deps.out ?? ((line) => console.log(line)),
    err: deps.err ?? ((line) => console.error(line)),
    now: deps.now ?? (() => new Date()),
  };
  switch (command) {
    case "privacy-page":
      return privacyPage(values, io);
    case "wa-subscribe":
      return subscribe(env, deps, io);
    case "wa-sync":
      return sync(values, env, deps, io);
    case "wa-status":
      return status(values, env, deps, io);
    case "wa-connect":
      return connect(values, env, deps, io);
    default:
      throw new ConfigError(`unknown WhatsApp command ${JSON.stringify(command)}`);
  }
}

// ------------------------------------------------------------------ environment and flags

function readId(env: Env, name: string, what: string): string | null {
  const v = env[name]?.trim();
  if (!v) return null;
  if (!META_ID_RE.test(v)) throw new ConfigError(`${name}(${what})는 숫자 5~25자리입니다`);
  return v;
}

/** Both ids, or null when neither is set; one without the other is a ConfigError naming the missing one. */
function accountIds(env: Env): AccountIds | null {
  const wabaId = readId(env, "WA_WABA_ID", "WABA ID");
  const phoneNumberId = readId(env, "WA_PHONE_NUMBER_ID", "전화번호 ID");
  if (!wabaId && !phoneNumberId) return null;
  if (!wabaId) throw new ConfigError("WA_WABA_ID 가 없습니다(WA_PHONE_NUMBER_ID 만 있음) — wa-ids.env 를 확인하세요");
  if (!phoneNumberId) throw new ConfigError("WA_PHONE_NUMBER_ID 가 없습니다(WA_WABA_ID 만 있음) — wa-ids.env 를 확인하세요");
  return { wabaId, phoneNumberId };
}

const NOT_CONNECTED = "먼저 sudo g9crm wa connect 로 WhatsApp Business 앱을 연결하세요";

function accessToken(env: Env): Secret | null {
  const token = secretFromEnv(env, "WA_ACCESS_TOKEN", { required: false });
  if (token && !ACCESS_TOKEN_RE.test(token.reveal())) throw new ConfigError("WA_ACCESS_TOKEN 이 접근 토큰 형식이 아닙니다 — wa-token.env 를 확인하세요");
  return token;
}

function graphWith(env: Env, token: Secret): WaGraph {
  try {
    return graphFromEnv(env, token);
  } catch (err) {
    if (err instanceof GraphError) throw new ConfigError(err.message);
    throw err;
  }
}

function intFlag(values: CliValues, name: string, fallback: number, min: number, max: number, what: string): number {
  const raw = values[name];
  if (raw === undefined) return fallback;
  if (typeof raw !== "string" || !/^[0-9]{1,9}$/u.test(raw) || Number(raw) < min || Number(raw) > max) throw new ConfigError(`--${name} 는 ${min}~${max} 의 정수입니다(${what})`);
  return Number(raw);
}

async function withDb<T>(deps: WaCliDeps, fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await deps.openDb();
  try {
    await migrate(db);
    return await fn(db);
  } finally {
    await db.close();
  }
}

// ------------------------------------------------------------------ commands

function privacyPage(values: CliValues, io: Io): number {
  const input = checkPrivacyInput({ company: values.company, contact: values.contact, date: values.date }, kstToday(io.now()));
  io.out(renderPrivacyPage(input).replace(/\n$/u, ""));
  return 0;
}

async function subscribe(env: Env, deps: WaCliDeps, io: Io): Promise<number> {
  const wabaId = readId(env, "WA_WABA_ID", "WABA ID");
  const phoneNumberId = readId(env, "WA_PHONE_NUMBER_ID", "전화번호 ID");
  if (!wabaId) throw new ConfigError(`WA_WABA_ID 가 없습니다 — ${NOT_CONNECTED}`);
  const token = accessToken(env);
  if (!token) throw new ConfigError(`WA_ACCESS_TOKEN 이 없습니다 — ${NOT_CONNECTED}`);
  const graph = graphWith(env, token);
  return withDb(deps, async (db) => {
    let ok: boolean;
    try {
      ok = await graph.subscribeApp(wabaId);
    } catch (err) {
      io.err(`앱 구독 실패: ${graphFailure(err)}`);
      return 1;
    }
    if (!ok) {
      io.err("앱 구독 실패: Meta 가 성공(success)으로 답하지 않았습니다 — 잠시 뒤 sudo g9crm wa subscribe 를 다시 실행하세요");
      return 1;
    }
    const e = await new WaOnboardingRepository(db).add({ kind: "subscribed", waba_id: wabaId, phone_number_id: phoneNumberId, data: {}, actor: ACTOR });
    io.out(`앱 구독을 마쳤습니다(${kstTime(e.at)}) — WABA ${wabaId} 의 웹훅이 이 앱으로 옵니다. 확인: sudo g9crm wa status`);
    return 0;
  });
}

async function sync(values: CliValues, env: Env, deps: WaCliDeps, io: Io): Promise<number> {
  const raw = values.type ?? "both";
  if (typeof raw !== "string" || !(SYNC_CHOICES as readonly string[]).includes(raw)) throw new ConfigError("--type 은 contacts · history · both 중 하나입니다");
  const types = syncTypesFor(raw as SyncChoice);
  const ids = accountIds(env);
  if (!ids) throw new ConfigError(`WA_WABA_ID · WA_PHONE_NUMBER_ID 가 없습니다 — ${NOT_CONNECTED}`);
  const token = accessToken(env);
  if (!token) throw new ConfigError(`WA_ACCESS_TOKEN 이 없습니다 — ${NOT_CONNECTED}`);
  const graph = graphWith(env, token);
  return withDb(deps, async (db) => {
    const steps = await requestSyncs(db, graph, ids, types, { now: io.now, actor: ACTOR });
    let code = 0;
    for (const [i, s] of steps.entries()) {
      const label = SYNC_LABEL[s.type];
      switch (s.status) {
        case "requested":
          io.out(
            s.type === "history"
              ? `이력 동기화를 요청했습니다(요청 ID ${s.request_id ?? "없음"}) — 지난 대화가 몇 분에 걸쳐 웹훅(history)으로 옵니다: 0~1일 · 1~90일 · 90~180일 세 묶음`
              : `연락처 동기화를 요청했습니다(요청 ID ${s.request_id ?? "없음"}) — Business 앱 연락처가 몇 분에 걸쳐 웹훅(smb_app_state_sync)으로 옵니다`,
          );
          break;
        case "skipped":
          io.out(
            s.type === "history"
              ? `이력: 이미 요청했습니다(${kstTime(s.at)}) — 이력은 연결마다 한 번만 요청할 수 있습니다(다시 받으려면 Business 앱에서 연결을 해제하고 sudo g9crm wa connect 로 다시 연결)`
              : `연락처: 이미 요청했습니다(${kstTime(s.at)}) — 연결마다 한 번만 요청합니다`,
          );
          break;
        case "refused":
          // the gate is the same for both types: the label only matters when an earlier type went through
          io.err(`${i ? `${label} ` : ""}동기화를 요청하지 않았습니다: ${s.message}`);
          code = 2;
          break;
        case "failed":
          io.err(`${label} 동기화 요청 실패: ${graphFailure(s.error)}`);
          if (s.type === "smb_app_state_sync" && types.includes("history")) {
            io.err("이력은 요청하지 않았습니다 — 원인을 고친 뒤 sudo g9crm wa sync 를 다시 실행하세요(연락처 없이 이력만: sudo g9crm wa sync history)");
          }
          code = 1;
          break;
      }
    }
    if (steps.some((s) => s.status === "requested")) io.out("확인: sudo g9crm wa status · 들어오는 대로 sudo g9crm log wa-worker");
    else if (code === 0) io.out("새로 요청할 것이 없습니다");
    return code;
  });
}

async function status(values: CliValues, env: Env, deps: WaCliDeps, io: Io): Promise<number> {
  const remote = values.remote === true;
  const brief = values.brief === true;
  if (remote && brief) throw new ConfigError("--remote 와 --brief 는 함께 쓰지 않습니다");
  const ids = accountIds(env);
  const appId = readId(env, "WA_APP_ID", "앱 ID");
  const token = remote ? accessToken(env) : null;
  const graph = token ? graphWith(env, token) : null;
  const report = await withDb(deps, async (db) => loadStatus(db, ids, io.now()));
  for (const line of brief ? formatBrief(report) : formatStatus(report)) io.out(line);
  if (!remote) return 0;
  io.out("[Meta 확인]");
  if (!ids && !token) {
    io.out(`건너뜀 — 연결 전입니다(계정 ID · 접근 토큰 없음). ${NOT_CONNECTED}`);
    return 0;
  }
  if (!ids || !graph) {
    io.err(`건너뜀 — ${ids ? "WA_ACCESS_TOKEN 이" : "WA_WABA_ID · WA_PHONE_NUMBER_ID 가"} 없습니다: wa-ids.env · wa-token.env 를 확인하세요`);
    return 2;
  }
  const r = formatRemote(await loadRemote(graph, ids), appId);
  for (const line of r.lines) io.out(line);
  return r.failed ? 1 : 0;
}

async function connect(values: CliValues, env: Env, deps: WaCliDeps, io: Io): Promise<number> {
  const fd = values["result-fd"];
  if (typeof fd !== "string" || !/^[0-9]{1,9}$/u.test(fd) || Number(fd) < 3) {
    throw new ConfigError("--result-fd 는 3 이상의 정수입니다(결과를 받을 파일 디스크립터 — sudo g9crm wa connect 가 붙임)");
  }
  const port = intFlag(values, "port", CONNECT_PORT, 0, 65535, "연결 페이지 포트");
  const timeoutMinutes = intFlag(values, "timeout-minutes", CONNECT_TIMEOUT_MINUTES, 1, 60, "분");
  return withDb(deps, (db) => runConnectCommand(env, db, { port, timeoutMinutes, resultFd: Number(fd), log: io.err }));
}
