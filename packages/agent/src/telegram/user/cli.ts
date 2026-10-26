/**
 * The company Telegram account's commands (kit 0.10.0, PRD Q92 - MTProto, spec §3.3 · §3.4 · §7.1). `sudo g9crm cred
 * set tg-user` / `cred clear tg-user` / `tg contacts` / `tg user` / `status` run them; the unit g9-crm-tg-user runs
 * `crm tg-user`:
 *
 *   crm tg-user-login --result-fd 3     a new session: code, then the 2-step password   TG_USER_API_ID, TG_USER_API_HASH,
 *                                       (prompts on the terminal) → the session string   TG_USER_PHONE
 *                                       to fd 3 only, the account line to stdout; no database
 *   crm tg-user-logout                  auth.LogOut of the session; no database          TG_USER_API_ID, TG_USER_API_HASH,
 *   crm tg-user-whoami                  the account line; no database                    TG_USER_SESSION
 *   crm tg-user [--once] [--interval 5] the service (service.ts)                         the same + CRM_DATABASE_URL,
 *                                                                                        TG_SEND_ENABLED, TG_CONTACTS_INTERVAL_
 *                                                                                        HOURS, TG_SEND_MIN_GAP_SECONDS,
 *                                                                                        TG_SEND_DAILY_MAX
 *   crm tg-user-status [--brief]        crm_tg_account_status in Korean, with the Business-bot checks (kit 0.12.9
 *                                       review: "!!" lines); database only
 *   crm tg-contacts-sync                asks the running service to read the contacts now; database only
 *
 * A session may be used by one connection at a time (Telegram drops both of two: AUTH_KEY_DUPLICATED), so only the
 * service holds it while it runs: login runs before it starts, logout after it stopped, whoami right after login; the
 * status and the sync request go through the database. And only one `crm tg-user` runs per database - the unit, or a
 * `--once` by hand, not both: the service takes pg_try_advisory_lock(TG_USER_LOCK_KEY) on a connection of its own for
 * the whole run (a pooled connection could go back to the pool and lose it) before it opens the session, and gives it
 * back when it ends; when another process holds it, the command stops with exit 2 (`g9-crm-tg-user 가 실행 중입니다`;
 * systemd's RestartPreventExitStatus=2 does not start it again). A lost lock connection stops the loop with exit 1
 * (systemd starts it again). login, logout and whoami open no database, write nothing to disk and never ask for HOME
 * (g9crm runs them as a user of their own with HOME=/nonexistent): GramJS gets a StringSession object, and the session
 * leaves only through the result descriptor. GramJS is loaded only by the four commands that open the session. Exit
 * codes: 0 done; 1 Telegram refused or could not be reached; 2 bad input (ConfigError - the CLI prints it), or the
 * service is running. The api hash and the session are never printed; output is Korean, with the account's name,
 * @username and the last four digits of its user id - no contact's data.
 */
import pg from "pg";
import type { Db } from "../../storage/db.js";
import { migrate } from "../../storage/migrations.js";
import { ConfigError, type Secret } from "../../whatsapp/config.js";
import { TgUserError, type TgUserApi, type TgUserLoginApi } from "./api.js";
import { tgUserCredentialsFromEnv, tgUserPhoneFromEnv, tgUserServiceConfigFromEnv, tgUserSessionFromEnv, type TgUserCredentials } from "./config.js";
import type { Relink } from "./contacts.js";
import { accountLine, checkTgResultFd, runTgUserLogin, TerminalPrompter, writeSession, type Prompter } from "./login.js";
import { RELOGIN, runTgUserLoop, TgUserService } from "./service.js";
import { formatTgAccountStatus, missingEchoes, readTgAccountStatus, requestContactsSync, tgBotChecks } from "./status.js";

export type TgUserCliValues = Readonly<Record<string, string | boolean | undefined>>;
type Env = Readonly<Record<string, string | undefined>>;
export const TG_USER_COMMANDS = ["tg-user-login", "tg-user-logout", "tg-user-whoami", "tg-user", "tg-user-status", "tg-contacts-sync"] as const;
export type TgUserCommand = (typeof TG_USER_COMMANDS)[number];

/**
 * The service's advisory lock: the two-key form ("G9CR", 1), a key space of its own - the CRM's other advisory locks
 * use one key (hashtext), and the two never meet.
 */
export const TG_USER_LOCK_KEY: readonly [number, number] = [0x47394352, 1];
/** Why `crm tg-user` stops at once (exit 2): another process holds the lock. */
export const TG_USER_RUNNING = "g9-crm-tg-user 가 실행 중입니다 — 한 세션은 한 프로세스만 씁니다";

/** A database connection of the service's own, for its lock (held as long as the connection is open). */
export interface TgUserLockConnection {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
  /** Close the connection (the server gives the lock back with it). */
  end(): Promise<void>;
  /** Called when the connection breaks while the service runs (the lock is gone with it). */
  onLost?(listener: (err: unknown) => void): void;
}

/**
 * The lock's connection: a node-postgres client of its own for CRM_DATABASE_URL; with --pglite (or no URL: tests) the
 * database itself, which is one session per process.
 */
async function lockConnection(db: Db, values: TgUserCliValues, env: Env): Promise<TgUserLockConnection> {
  const url = env.CRM_DATABASE_URL;
  if (typeof values.pglite === "string" || !url) return { query: (sql, params) => db.query(sql, params), end: async () => {} };
  const client = new pg.Client({ connectionString: url, application_name: "g9-crm-tg-user lock" });
  let lost: ((err: unknown) => void) | null = null;
  // a broken connection must not become an uncaught 'error' event
  client.on("error", (err) => lost?.(err));
  await client.connect();
  return {
    query: async <R>(sql: string, params?: unknown[]) => ({ rows: (await client.query(sql, params)).rows as R[] }),
    end: () => client.end(),
    onLost: (listener) => void (lost = listener),
  };
}

export interface TgUserCliDeps {
  /** Opens CRM_DATABASE_URL (or --pglite); the command closes what it opened. */
  openDb: () => Promise<Db>;
  out?: (line: string) => void;
  err?: (line: string) => void;
  now?: () => Date;
  /** The account's client for TG_USER_SESSION (tests: a fake); default GramJS (gramjs.ts, loaded on first use). */
  openApi?: (creds: TgUserCredentials, session: Secret) => TgUserApi | Promise<TgUserApi>;
  /** A new, empty session for the login (tests: a fake); default GramJS. */
  openLogin?: (creds: TgUserCredentials & { phone: string }) => TgUserLoginApi | Promise<TgUserLoginApi>;
  /** The login's prompts (tests); default stdin / stderr. */
  prompter?: Prompter;
  /** The result descriptor's check and write (tests). */
  checkFd?: (fd: number) => void;
  writeResult?: (fd: number, session: string) => void;
  /** Stops the service loop (tests); default SIGINT / SIGTERM. */
  signal?: AbortSignal;
  /** The service lock's own connection (tests); default node-postgres for CRM_DATABASE_URL, else the database itself. */
  lockConnection?: (db: Db) => Promise<TgUserLockConnection>;
  relink?: Relink;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  now: () => Date;
}

export async function tgUserCommand(command: TgUserCommand, values: TgUserCliValues, env: Env, deps: TgUserCliDeps): Promise<number> {
  const io: Io = {
    out: deps.out ?? ((line) => console.log(line)),
    err: deps.err ?? ((line) => console.error(line)),
    now: deps.now ?? (() => new Date()),
  };
  switch (command) {
    case "tg-user-login":
      return login(values, env, deps, io);
    case "tg-user-logout":
      return logout(env, deps, io);
    case "tg-user-whoami":
      return whoami(env, deps, io);
    case "tg-user":
      return service(values, env, deps, io);
    case "tg-user-status":
      return status(values, deps, io);
    case "tg-contacts-sync":
      return contactsSync(deps, io);
    default:
      throw new ConfigError(`unknown Telegram account command ${JSON.stringify(command)}`);
  }
}

// ------------------------------------------------------------------ helpers

async function openApi(env: Env, deps: TgUserCliDeps): Promise<TgUserApi> {
  // variables first: a bad one stops the command before anything is loaded or connected
  const creds = tgUserCredentialsFromEnv(env);
  const session = tgUserSessionFromEnv(env);
  if (deps.openApi) return deps.openApi(creds, session);
  const { openGramJsTgUserApi } = await import("./gramjs.js");
  return openGramJsTgUserApi(creds, session);
}

async function withDb<T>(deps: TgUserCliDeps, fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await deps.openDb();
  try {
    await migrate(db);
    return await fn(db);
  } finally {
    await db.close();
  }
}

/** A failure of whoami / logout in Korean, with what to do. */
function failure(err: unknown): string {
  if (!(err instanceof TgUserError)) return `오류(${(err as Error)?.name || "Error"})`;
  if (err.kind === "AUTH") return `세션이 끝났습니다(${err.rpc ?? "AUTH"}) — ${RELOGIN}`;
  if (err.kind === "NETWORK") return `${err.message} — VM 에서 Telegram 으로 나가는 연결을 확인하세요`;
  if (err.kind === "FLOOD") return `Telegram 이 잠시 막았습니다(${err.seconds ?? "?"}초) — 잠시 뒤 다시`;
  return `Telegram 이 거절했습니다(${err.rpc ?? err.kind})`;
}

// ------------------------------------------------------------------ tg-user-login / logout / whoami (no database)

async function login(values: TgUserCliValues, env: Env, deps: TgUserCliDeps, io: Io): Promise<number> {
  const raw = values["result-fd"];
  if (typeof raw !== "string" || !/^[0-9]{1,9}$/u.test(raw) || Number(raw) < 3) {
    throw new ConfigError("--result-fd 는 3 이상의 정수입니다(세션을 받을 파일 디스크립터 — sudo g9crm cred set tg-user 가 붙임)");
  }
  const fd = Number(raw);
  const creds = tgUserCredentialsFromEnv(env);
  const phone = tgUserPhoneFromEnv(env);
  (deps.checkFd ?? checkTgResultFd)(fd);
  let api: TgUserLoginApi;
  if (deps.openLogin) api = await deps.openLogin({ ...creds, phone });
  else {
    const { openGramJsTgUserLogin } = await import("./gramjs.js");
    api = openGramJsTgUserLogin({ ...creds, phone });
  }
  const write = deps.writeResult ?? writeSession;
  return runTgUserLogin(api, deps.prompter ?? new TerminalPrompter(), io, (session) => write(fd, session));
}

/** auth.LogOut: the session ends on Telegram's side (`sudo g9crm cred clear tg-user`, after the service stopped). */
async function logout(env: Env, deps: TgUserCliDeps, io: Io): Promise<number> {
  const api = await openApi(env, deps);
  try {
    await api.logout();
    io.out("로그아웃했습니다(이 VM 의 세션 종료)");
    return 0;
  } catch (err) {
    if (err instanceof TgUserError && err.kind === "AUTH") {
      io.out(`세션이 이미 끝나 있습니다(${err.rpc ?? "AUTH"}) — 로그아웃할 것이 없습니다`);
      return 0;
    }
    io.err(`로그아웃하지 못했습니다: ${failure(err)} — 세션이 남아 있으면 휴대폰 앱 › 설정 › 기기 에서 'G9 CRM (VM)' 을 끊으세요`);
    return 1;
  } finally {
    await api.close();
  }
}

/** The account line (g9crm runs it right after login, before the service starts). */
async function whoami(env: Env, deps: TgUserCliDeps, io: Io): Promise<number> {
  const api = await openApi(env, deps);
  try {
    io.out(accountLine(await api.me()));
    return 0;
  } catch (err) {
    io.err(`계정을 확인하지 못했습니다: ${failure(err)}`);
    return 1;
  } finally {
    await api.close();
  }
}

// ------------------------------------------------------------------ tg-user (the service)

async function service(values: TgUserCliValues, env: Env, deps: TgUserCliDeps, io: Io): Promise<number> {
  const cfg = tgUserServiceConfigFromEnv(env);
  const interval = Number(values.interval ?? 5);
  if (!Number.isFinite(interval) || interval < 1 || interval > 3600) throw new ConfigError(`invalid --interval ${String(values.interval)} (1-3600 s)`);
  // the credentials are checked before the database is opened
  tgUserCredentialsFromEnv(env);
  tgUserSessionFromEnv(env);
  const log = deps.log ?? ((line: string) => console.log(line));
  return withDb(deps, async (db) => {
    // one tg-user per database: the lock first, on a connection of its own, before the session is opened
    const lock = await (deps.lockConnection ? deps.lockConnection(db) : lockConnection(db, values, env));
    let locked = false;
    try {
      const { rows } = await lock.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1::int, $2::int) AS ok", [...TG_USER_LOCK_KEY]);
      locked = rows[0]?.ok === true;
      if (!locked) {
        io.err(TG_USER_RUNNING);
        return 2;
      }
      const api = await openApi(env, deps);
      try {
        const svc = new TgUserService(db, api, {
          ...cfg,
          now: io.now,
          log,
          ...(deps.relink ? { relink: deps.relink } : {}),
          ...(deps.sleep ? { sleep: deps.sleep } : {}),
        });
        if (values.once === true) {
          const r = await svc.runOnce();
          io.out(JSON.stringify(r));
          return r.connected ? 0 : 1;
        }
        const stop = new AbortController();
        if (deps.signal) deps.signal.addEventListener("abort", () => stop.abort(), { once: true });
        else {
          process.once("SIGINT", () => stop.abort());
          process.once("SIGTERM", () => stop.abort());
        }
        // the lock went with its connection: stop (exit 1), systemd starts the service again and it takes the lock anew
        let lost = false;
        lock.onLost?.((err) => {
          if (lost) return;
          lost = true;
          log(`tg-user lock connection lost error=${(err as Error)?.name || "Error"}: stopping (the service is started again)`);
          stop.abort();
        });
        log(
          `tg-user: every ${interval} s; contacts every ${cfg.contactsIntervalHours} h; sending ${cfg.sendEnabled ? `on (gap ${cfg.minGapSeconds} s, ${cfg.dailyMax} a KST day, approvals for ${cfg.maxAgeHours} h)` : "off (TG_SEND_ENABLED=false)"} (Ctrl+C to stop)`,
        );
        await runTgUserLoop(svc, { intervalSeconds: interval, signal: stop.signal, log });
        return lost ? 1 : 0;
      } finally {
        await api.close();
      }
    } finally {
      if (locked) await lock.query("SELECT pg_advisory_unlock($1::int, $2::int)", [...TG_USER_LOCK_KEY]).catch(() => {});
      await lock.end().catch(() => {});
    }
  });
}

// ------------------------------------------------------------------ tg-user-status / tg-contacts-sync (database only)

async function status(values: TgUserCliValues, deps: TgUserCliDeps, io: Io): Promise<number> {
  return withDb(deps, async (db) => {
    const now = io.now();
    const s = await readTgAccountStatus(db);
    // kit 0.12.9 review: whether the Business bot sees what the account sends (status.ts tgBotChecks) - "!!" lines
    const checks = tgBotChecks(s, await missingEchoes(db, now), now);
    for (const line of formatTgAccountStatus(s, now, { brief: values.brief === true, checks })) io.out(line);
    return 0;
  });
}

async function contactsSync(deps: TgUserCliDeps, io: Io): Promise<number> {
  return withDb(deps, async (db) => {
    await requestContactsSync(db, io.now());
    io.out("연락처 다시 읽기를 요청했습니다 — 실행 중인 g9-crm-tg-user 가 몇 초 안에 읽습니다(확인: sudo g9crm tg user)");
    return 0;
  });
}
