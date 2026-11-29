/**
 * One `crm tg-user` per database (kit 0.10.0 review) against a real PostgreSQL server, as postgres-live.test.ts runs
 * one: a scratch cluster made with initdb on a free loopback port, removed again. The service takes
 * pg_try_advisory_lock(TG_USER_LOCK_KEY) on a node-postgres connection of its own (CRM_DATABASE_URL) for the whole
 * run, before it opens the session; a second run - the unit going, a --once by hand - stops with exit 2 and never
 * opens a client; the lock is free again once the first run ends. A fake account client (no GramJS, no network).
 *
 * Skipped when the server binaries are missing (CRM_TEST_PG_BIN, default /usr/lib/postgresql/16/bin) or pgvector is
 * not installed (the migrations need it). Synthetic data only.
 */
import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RelinkReport } from "../src/buyers/link.js";
import { pgDb } from "../src/storage/index.js";
import type { TgUserApi, TgUserContact, TgUserMe } from "../src/telegram/user/api.js";
import { TG_USER_LOCK_KEY, TG_USER_RUNNING, tgUserCommand, type TgUserCliDeps } from "../src/telegram/user/cli.js";

const BIN = process.env.CRM_TEST_PG_BIN ?? "/usr/lib/postgresql/16/bin";
const ENV = { TG_USER_API_ID: "123456", TG_USER_API_HASH: "0123456789abcdef0123456789abcdef", TG_USER_SESSION: `1${"A".repeat(340)}-not-real` };
const ACCOUNT: TgUserMe = { user_id: "7000000001", first_name: "G9 Test", last_name: null, username: "g9_motors_test", phone_last4: "0001" };
const NO_RELINK = async (): Promise<RelinkReport> => ({ linked: { phone: 0, tg_contact: 0 }, contacts: { phone: 0, username: 0, name: 0 }, ambiguous: 0, moved: 0 });

/** The account as the service sees it, without GramJS: who it is, no contacts, nothing to send. */
class FakeApi implements TgUserApi {
  calls: string[] = [];
  async me(): Promise<TgUserMe> {
    this.calls.push("me");
    return ACCOUNT;
  }
  async contacts(): Promise<TgUserContact[]> {
    this.calls.push("contacts");
    return [];
  }
  async resolveUser(): Promise<string | null> {
    return null;
  }
  async sendText(): Promise<string | null> {
    throw new Error("nothing is sent here");
  }
  async logout(): Promise<void> {}
  async close(): Promise<void> {}
}

function postgresUid(): { uid: number; gid: number } | null {
  try {
    const uid = Number(execFileSync("id", ["-u", "postgres"], { encoding: "utf8" }).trim());
    const gid = Number(execFileSync("id", ["-g", "postgres"], { encoding: "utf8" }).trim());
    return Number.isInteger(uid) && Number.isInteger(gid) ? { uid, gid } : null;
  } catch {
    return null;
  }
}

function vectorInstalled(): boolean {
  try {
    const share = execFileSync(join(BIN, "pg_config"), ["--sharedir"], { encoding: "utf8" }).trim();
    return existsSync(join(share, "extension", "vector.control"));
  } catch {
    return false;
  }
}

const isRoot = userInfo().uid === 0;
const owner = isRoot ? postgresUid() : null;
const why = !existsSync(join(BIN, "initdb")) ? `no PostgreSQL server binaries in ${BIN}` : !vectorInstalled() ? "pgvector is not installed" : isRoot && !owner ? "running as root without a postgres user" : null;

/** A server command, as the postgres user when this runs as root. */
function run(cmd: string, args: string[]): string {
  const [file, argv] = isRoot ? ["runuser", ["-u", "postgres", "--", join(BIN, cmd), ...args]] : [join(BIN, cmd), args];
  return execFileSync(file, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Whether the postgres user can write into `dir`. */
function reachable(dir: string): boolean {
  try {
    execFileSync("runuser", ["-u", "postgres", "--", "test", "-w", dir], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

async function until(ok: () => boolean, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe.skipIf(why !== null)(`one crm tg-user per database on PostgreSQL (${why ?? BIN})`, () => {
  let dir = "";
  let data = "";
  let url = "";
  let started = false;

  beforeAll(async () => {
    dir = mkdtempSync(join(process.env.CRM_TEST_PG_DIR ?? tmpdir(), "crm-pg-lock-"));
    if (owner) {
      chownSync(dir, owner.uid, owner.gid);
      if (!reachable(dir)) {
        // a parent the postgres user cannot enter (a 0700 home or session folder): use /tmp
        rmSync(dir, { recursive: true, force: true });
        dir = mkdtempSync("/tmp/crm-pg-lock-");
        chownSync(dir, owner.uid, owner.gid);
      }
    }
    data = join(dir, "data");
    run("initdb", ["-D", data, "-U", "crm_test", "--auth=trust", "-E", "UTF8", "--no-locale", "--no-sync"]);
    const port = await freePort();
    run("pg_ctl", ["-D", data, "-l", join(dir, "server.log"), "-w", "-t", "60", "-o", `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, "start"]);
    started = true;
    const admin = pgDb(`postgresql://crm_test@127.0.0.1:${port}/postgres`, { max: 1 });
    await admin.query("CREATE DATABASE crm");
    await admin.close();
    url = `postgresql://crm_test@127.0.0.1:${port}/crm`;
  }, 120_000);

  afterAll(async () => {
    if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it("holds pg_try_advisory_lock on a connection of its own for the whole run: a second tg-user stops with exit 2 before it opens the session; free again after", async () => {
    const env = { ...ENV, CRM_DATABASE_URL: url };
    const deps = (api: FakeApi, over: Partial<TgUserCliDeps> = {}): TgUserCliDeps => ({
      openDb: async () => pgDb(url, { max: 2 }),
      openApi: () => api,
      out: () => {},
      err: () => {},
      log: () => {},
      relink: NO_RELINK,
      ...over,
    });
    const probe = new pg.Client({ connectionString: url });
    await probe.connect();
    try {
      // the lock as the server shows it: the two-key space (objsubid 2), granted to the service's own backend
      const holders = async () =>
        (await probe.query<{ pid: number }>(
          "SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND classid::bigint = $1 AND objid::bigint = $2 AND objsubid = 2 AND granted",
          [TG_USER_LOCK_KEY[0], TG_USER_LOCK_KEY[1]],
        )).rows;
      const stop = new AbortController();
      const first = new FakeApi();
      const loop = tgUserCommand("tg-user", { interval: "1" }, env, deps(first, { signal: stop.signal }));
      await until(() => first.calls.includes("contacts"));
      expect(await holders()).toHaveLength(1);
      const lockPid = (await holders())[0]!.pid;
      const { rows: apps } = await probe.query<{ application_name: string }>("SELECT application_name FROM pg_stat_activity WHERE pid = $1", [lockPid]);
      expect(apps).toEqual([{ application_name: "g9-crm-tg-user lock" }]);
      // the unit runs: a --once by hand stops at once - no client opened, nothing asked of Telegram
      const second = new FakeApi();
      const said: string[] = [];
      let opened = 0;
      expect(await tgUserCommand("tg-user", { once: true }, env, deps(second, { err: (l) => said.push(l), openApi: () => (opened++, second) }))).toBe(2);
      expect(said).toEqual([TG_USER_RUNNING]);
      expect([opened, second.calls]).toEqual([0, []]);
      // the first one ends: the lock goes with it, and the next run takes it (and gives it back)
      stop.abort();
      expect(await loop).toBe(0);
      expect(await holders()).toEqual([]);
      const third = new FakeApi();
      expect(await tgUserCommand("tg-user", { once: true }, env, deps(third))).toBe(0);
      expect(third.calls).toContain("me");
      expect(await holders()).toEqual([]);
    } finally {
      await probe.end();
    }
  }, 120_000);
});
