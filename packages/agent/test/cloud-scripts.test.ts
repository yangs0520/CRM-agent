/**
 * The cloud scripts and the pieces they install, checked locally without a cloud (kit 0.8.0):
 * - cloud/*.sh, g9crm, g9mq: `bash -n`, and `shellcheck -S warning` when /usr/bin/shellcheck exists;
 * - both caddy templates: `caddy validate` (caddy 2.6.2, as on Debian 12), and the relay one served for real on a
 *   loopback port in front of two stub upstreams (bytes and signature header unchanged, body limits, /privacy and its
 *   headers, 404 everywhere else, 502 while the connect page is not running);
 * - the systemd units: which credential files each service reads (and `systemd-analyze verify` when it exists);
 * - setup_crm_vm.sh's ingest grants (the SQL between `# BEGIN ingest-grants` and `# END ingest-grants`) on a live
 *   PostgreSQL 16 scratch cluster with every migration: crm_wa_ingest inserts into crm_wa_inbox and reads the new id,
 *   nothing else; as root also the real ensure_database + grant_ingest, logging in with the passwords it wrote;
 * - setup_crm_vm.sh functions (G9_CRM_LIB=1): read_settings, migrate_wa_creds, write_env, setup_caddy;
 * - g9crm functions (G9CRM_LIB=1): store_connect_result, wa_app, cred status; as root the real commands with a stub
 *   node and systemctl: `wa connect` (result on descriptor 3, page log on the terminal), privacy, wa status / sync /
 *   subscribe, erp, and the status lines - each with only the credential files it may read;
 * - bootstrap.sh against a fake gcloud: cloudrun / domain / off / keep, the Cloud Run deploy, the VM metadata, the
 *   summary, and the refusals.
 * Each part is skipped when its tool is missing; the root-only parts without root. All values are made up.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, chownSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MessageRepository, migrate, pgDb, type Db } from "../src/storage/index.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CLOUD = join(ROOT, "cloud");
const SETUP = join(CLOUD, "setup_crm_vm.sh");
const G9CRM = join(CLOUD, "g9crm");
const isRoot = userInfo().uid === 0;

function which(bin: string): string | null {
  try {
    return execFileSync("sh", ["-c", `command -v ${bin}`], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}
const SHELLCHECK = existsSync("/usr/bin/shellcheck") ? "/usr/bin/shellcheck" : null;
const CADDY = which("caddy");
const SYSTEMD_ANALYZE = which("systemd-analyze");
const JQ = which("jq");

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

/** bash -c SCRIPT with a small, explicit environment (nothing from the test process leaks into the scripts). */
function bash(script: string, env: Record<string, string | undefined> = {}, input?: string): Run {
  const clean: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", HOME: tmpdir() };
  for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v;
  const r = spawnSync("bash", ["-c", script], { env: clean, input: input ?? "", encoding: "utf8", timeout: 120_000 });
  return { code: r.status ?? -1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

const mode = (path: string) => statSync(path).mode & 0o777;
const tmp = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

// made-up values in the shapes Meta uses
const APP_SECRET = "0123456789abcdef0123456789abcdef";
const VERIFY = "verify-token-for-tests-only";
const WABA = "200000000000002";
const PHONE = "100000000000001";
const TOKEN = "EAAtestonly0123456789abcdefghijTOKEN";
const RUN_URL = "https://g9-crm-wa-relay-123456789012.asia-northeast3.run.app";

// ------------------------------------------------------------------ syntax

const SCRIPTS = [...readdirSync(CLOUD).filter((f) => f.endsWith(".sh")).sort(), "g9crm", "g9mq"];

describe("cloud scripts: syntax", () => {
  it.each(SCRIPTS)("bash -n cloud/%s", (f) => {
    const r = bash('bash -n "$F"', { F: join(CLOUD, f) });
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
  });

  it.skipIf(!SHELLCHECK)("shellcheck -S warning finds nothing", () => {
    const r = spawnSync(SHELLCHECK!, ["-S", "warning", ...SCRIPTS.map((f) => join(CLOUD, f))], { encoding: "utf8" });
    expect(r.stdout + r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});

// ------------------------------------------------------------------ caddy

const TEMPLATE = readFileSync(join(CLOUD, "caddy/Caddyfile.tmpl"), "utf8");
const RELAY = readFileSync(join(CLOUD, "caddy/Caddyfile.relay.tmpl"), "utf8");

describe("caddy templates", () => {
  it("serve the same three routes, 404 elsewhere, no access log, and carry setup's marker", () => {
    for (const t of [TEMPLATE, RELAY]) {
      expect(t.startsWith("# G9 CRM")).toBe(true);
      for (const line of [
        "handle /webhooks/whatsapp {",
        "max_size 3584KiB",
        "reverse_proxy 127.0.0.1:8790",
        "handle /connect/* {",
        "max_size 64KiB",
        "reverse_proxy 127.0.0.1:8792",
        "handle /privacy {",
        "root * /srv/g9-crm/public",
        "rewrite * /privacy.html",
        "file_server",
        "respond 404",
        "admin localhost:2019",
      ]) {
        expect(t).toContain(line);
      }
      // no access log; the only log block is the global one that drops http.log.error (it would write the request URI,
      // and the handshake query carries the verify token, /connect/ the one-time link)
      expect(t.split("\n").filter((l) => /^\s*log\b/u.test(l))).toEqual(["\tlog default {"]);
      expect(t).toContain("\t\texclude http.log.error\n");
      expect(t.match(/reverse_proxy/gu)).toHaveLength(2);
    }
    expect(RELAY).toContain("auto_https off");
    expect(RELAY).toContain("http://:8791 {");
    expect(RELAY).not.toContain("__WEBHOOK_HOST__");
    expect(TEMPLATE.match(/__WEBHOOK_HOST__/gu)).toHaveLength(1);
    expect(TEMPLATE).toContain("disable_http_challenge");
  });

  it.skipIf(!CADDY)("caddy validate accepts both rendered templates (relay: plain HTTP on :8791; domain: TLS-ALPN only)", () => {
    const dir = tmp("g9-caddy-validate-");
    try {
      const files = { domain: TEMPLATE.replaceAll("__WEBHOOK_HOST__", "wa.example.com"), relay: RELAY };
      for (const [name, text] of Object.entries(files)) {
        const f = join(dir, `${name}.Caddyfile`);
        writeFileSync(f, text);
        const env = { ...process.env, HOME: dir, XDG_DATA_HOME: join(dir, "data"), XDG_CONFIG_HOME: join(dir, "config") };
        const v = spawnSync(CADDY!, ["validate", "--config", f, "--adapter", "caddyfile"], { encoding: "utf8", env });
        expect(v.status, `${name}: ${v.stderr}`).toBe(0);
        const json = JSON.parse(execFileSync(CADDY!, ["adapt", "--config", f, "--adapter", "caddyfile"], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }));
        const server = Object.values(json.apps.http.servers as Record<string, { listen: string[]; automatic_https?: { disable?: boolean } }>)[0]!;
        if (name === "relay") {
          expect(server.listen).toEqual([":8791"]);
          expect(server.automatic_https?.disable).toBe(true);
        } else {
          expect(server.listen).toEqual([":443"]);
          expect(json.apps.tls.automation.policies[0].issuers[0].challenges.http.disabled).toBe(true);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

/** A stub upstream that records each completed request and answers `reply`. */
function stubServer(seen: Seen[], reply: string): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) });
        res.end(reply);
      });
      req.on("error", () => {});
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as AddressInfo).port }));
  });
}

/** A raw HTTP request (the path is sent as given, without normalisation). */
function raw(port: number, method: string, path: string, body?: Buffer, headers: Record<string, string> = {}): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { ...headers, ...(body ? { "content-length": String(body.length) } : {}) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

describe.skipIf(!CADDY)("the relay Caddyfile served by caddy (W2′ path on the VM)", () => {
  let dir = "";
  let port = 0;
  let caddy: ChildProcess | null = null;
  const hookSeen: Seen[] = [];
  const connectSeen: Seen[] = [];
  let hook: { server: Server; port: number };
  let connect: { server: Server; port: number };

  beforeAll(async () => {
    dir = tmp("g9-caddy-run-");
    mkdirSync(join(dir, "public"));
    hook = await stubServer(hookSeen, "ok-hook");
    connect = await stubServer(connectSeen, "ok-connect");
    port = await freePort();
    const conf = RELAY.replace("http://:8791 {", `http://:${port} {`)
      .replace("admin localhost:2019", "admin off")
      .replaceAll("127.0.0.1:8790", `127.0.0.1:${hook.port}`)
      .replaceAll("127.0.0.1:8792", `127.0.0.1:${connect.port}`)
      .replaceAll("/srv/g9-crm/public", join(dir, "public"));
    const directives = conf.split("\n").filter((l) => !l.startsWith("#")).join("\n");
    expect(directives).not.toMatch(/:8791|:8790|:8792|\/srv\/g9-crm|localhost:2019/u);
    writeFileSync(join(dir, "Caddyfile"), conf);
    caddy = spawn(CADDY!, ["run", "--config", join(dir, "Caddyfile"), "--adapter", "caddyfile"], {
      env: { ...process.env, HOME: dir, XDG_DATA_HOME: join(dir, "data"), XDG_CONFIG_HOME: join(dir, "config") },
      stdio: "ignore",
    });
    for (let i = 0; i < 100; i++) {
      try {
        await raw(port, "GET", "/");
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    throw new Error("caddy did not start");
  }, 30_000);

  afterAll(async () => {
    if (caddy && caddy.exitCode === null) {
      const done = new Promise((r) => caddy!.once("exit", r));
      caddy.kill("SIGTERM");
      await done;
    }
    hook?.server.close();
    connect?.server.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("passes a webhook POST through unchanged: bytes, signature header, query", async () => {
    const body = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: WABA, changes: [] }] }));
    const r = await raw(port, "POST", "/webhooks/whatsapp", body, { "content-type": "application/json", "x-hub-signature-256": "sha256=" + "ab".repeat(32) });
    expect([r.status, r.body]).toEqual([200, "ok-hook"]);
    const got = hookSeen.at(-1)!;
    expect([got.method, got.url]).toEqual(["POST", "/webhooks/whatsapp"]);
    expect(got.body.equals(body)).toBe(true);
    expect(got.headers["x-hub-signature-256"]).toBe("sha256=" + "ab".repeat(32));
    expect(got.headers["content-type"]).toBe("application/json");
    const q = "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=made-up-verify&hub.challenge=12345";
    expect((await raw(port, "GET", q)).body).toBe("ok-hook");
    expect(hookSeen.at(-1)!.url).toBe(q);
  });

  it("keeps a body over 3.5 MiB from the receiver, and takes one of 3 MB", async () => {
    const before = hookSeen.length;
    const big = await raw(port, "POST", "/webhooks/whatsapp", Buffer.alloc(3584 * 1024 + 1, 0x20), { "content-type": "application/json" });
    expect(big.status).toBeGreaterThanOrEqual(400);
    expect(hookSeen.length).toBe(before); // the upstream never saw a complete request
    const ok = await raw(port, "POST", "/webhooks/whatsapp", Buffer.alloc(3_000_000, 0x20), { "content-type": "application/json" });
    expect(ok.status).toBe(200);
    expect(hookSeen.at(-1)!.body.length).toBe(3_000_000);
  });

  it("sends /connect/<link> and /connect/<link>/finish to the connect page, up to 64 KiB", async () => {
    expect((await raw(port, "GET", "/connect/AbC-dEf_123")).body).toBe("ok-connect");
    expect(connectSeen.at(-1)!.url).toBe("/connect/AbC-dEf_123");
    const body = Buffer.from(JSON.stringify({ code: "made-up-code" }));
    const r = await raw(port, "POST", "/connect/AbC-dEf_123/finish", body, { "content-type": "application/json", origin: RUN_URL });
    expect(r.body).toBe("ok-connect");
    expect(connectSeen.at(-1)!.headers.origin).toBe(RUN_URL);
    expect(connectSeen.at(-1)!.body.equals(body)).toBe(true);
    const before = connectSeen.length;
    const big = await raw(port, "POST", "/connect/AbC-dEf_123/finish", Buffer.alloc(64 * 1024 + 1, 0x20), { "content-type": "application/json" });
    expect(big.status).toBeGreaterThanOrEqual(400);
    expect(connectSeen.length).toBe(before);
  });

  it("serves /privacy from the public folder only (404 until it exists), with a strict CSP", async () => {
    expect((await raw(port, "GET", "/privacy")).status).toBe(404);
    const html = "<!doctype html>\n<html lang=\"ko\"><title>개인정보 처리방침</title><p>made-up</p></html>\n";
    writeFileSync(join(dir, "public", "privacy.html"), html);
    writeFileSync(join(dir, "secret.env"), "WA_APP_SECRET=not-served\n");
    const r = await raw(port, "GET", "/privacy");
    expect(r.status).toBe(200);
    expect(r.body).toBe(html);
    expect(r.headers["content-type"]).toMatch(/^text\/html/u);
    expect(r.headers["content-security-policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["referrer-policy"]).toBe("no-referrer");
  });

  it("answers 404 to everything else", async () => {
    const hooks = hookSeen.length;
    const connects = connectSeen.length;
    for (const path of ["/", "/privacy.html", "/privacy/", "/public/privacy.html", "/secret.env", "/../secret.env", "/%2e%2e/secret.env", "/webhooks/whatsapp/x", "/webhooks", "/connect", "/admin", "/.creds/db.env"]) {
      const r = await raw(port, "GET", path);
      expect([path, r.status]).toEqual([path, 404]);
      expect(r.body).not.toContain("not-served");
    }
    expect([hookSeen.length, connectSeen.length]).toEqual([hooks, connects]);
  });

  it("answers 502 while the connect page is not running", async () => {
    await new Promise((r) => connect.server.close(r));
    expect((await raw(port, "GET", "/connect/AbC-dEf_123")).status).toBe(502);
  });
});

// ------------------------------------------------------------------ systemd units

const unit = (name: string) => readFileSync(join(CLOUD, "systemd", name), "utf8");
const values = (text: string, key: string) => text.split("\n").filter((l) => l.startsWith(`${key}=`)).map((l) => l.slice(key.length + 1));
const UNIT_FILES = readdirSync(join(CLOUD, "systemd")).filter((f) => f.endsWith(".service"));

describe("systemd units", () => {
  it("webhook: the two secrets and the insert-only role, ids optional; no db.env, no access token", () => {
    const u = unit("g9-crm-wa-webhook.service");
    expect(values(u, "ConditionPathExists")).toEqual(["/srv/g9-crm/.creds/wa-hook.env", "/srv/g9-crm/.creds/ingest-db.env"]);
    expect(values(u, "EnvironmentFile")).toEqual(["/etc/g9-crm/crm.env", "/srv/g9-crm/.creds/ingest-db.env", "/srv/g9-crm/.creds/wa-hook.env", "-/srv/g9-crm/.creds/wa-ids.env"]);
    expect(values(u, "ExecStart")[0]).toContain("wa-webhook --host 127.0.0.1 --port 8790");
  });

  it("worker: only with the account ids; no app secret, no access token", () => {
    const u = unit("g9-crm-wa-worker.service");
    expect(values(u, "ConditionPathExists")).toEqual(["/srv/g9-crm/.creds/wa-ids.env"]);
    expect(values(u, "EnvironmentFile")).toEqual(["/etc/g9-crm/crm.env", "-/srv/g9-crm/.creds/db.env", "-/srv/g9-crm/.creds/anthropic.env", "/srv/g9-crm/.creds/wa-ids.env"]);
  });

  it("every unit has the hardening block and reads neither the old wa.env nor a token file; the webhook has its own uid", () => {
    expect(UNIT_FILES.sort()).toEqual(["g9-crm-admin.service", "g9-crm-sync.service", "g9-crm-wa-webhook.service", "g9-crm-wa-worker.service"]);
    for (const f of UNIT_FILES) {
      const u = unit(f);
      if (f === "g9-crm-wa-webhook.service") {
        // the internet-facing process must not share g9crm's uid (it could read the other services' environ)
        expect(values(u, "DynamicUser")).toEqual(["yes"]);
        expect(values(u, "User")).toEqual([]);
        expect(values(u, "Group")).toEqual([]);
      } else {
        expect(values(u, "User")).toEqual(["g9crm"]);
      }
      for (const line of ["NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "CapabilityBoundingSet=", "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX", "UMask=0077"]) {
        expect(u.split("\n")).toContain(line);
      }
      expect(u).not.toMatch(/wa\.env|wa-token\.env/u);
    }
  });

  it.skipIf(!SYSTEMD_ANALYZE)("systemd-analyze verify finds nothing but the missing node binary", () => {
    const dir = tmp("g9-units-");
    try {
      for (const f of UNIT_FILES) cpSync(join(CLOUD, "systemd", f), join(dir, f));
      const r = spawnSync(SYSTEMD_ANALYZE!, ["verify", "--man=no", ...UNIT_FILES.map((f) => join(dir, f))], { encoding: "utf8" });
      const left = (r.stdout + r.stderr).split("\n").filter((l) => l.trim() && !/is not executable: No such file or directory/u.test(l));
      expect(left).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ------------------------------------------------------------------ ingest grants on PostgreSQL 16

/** The SQL setup_crm_vm.sh runs after every migration (lines strictly between the markers). */
function ingestGrantsSql(): string {
  const lines = readFileSync(SETUP, "utf8").split("\n");
  const a = lines.indexOf("# BEGIN ingest-grants");
  const b = lines.indexOf("# END ingest-grants");
  expect(a).toBeGreaterThan(0);
  expect(b).toBeGreaterThan(a);
  expect(lines.indexOf("# BEGIN ingest-grants", a + 1)).toBe(-1);
  return lines.slice(a + 1, b).join("\n");
}

const PG_BIN = process.env.CRM_TEST_PG_BIN ?? "/usr/lib/postgresql/16/bin";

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
    const share = execFileSync(join(PG_BIN, "pg_config"), ["--sharedir"], { encoding: "utf8" }).trim();
    return existsSync(join(share, "extension", "vector.control"));
  } catch {
    return false;
  }
}

const pgOwner = isRoot ? postgresUid() : null;
const pgWhy = !existsSync(join(PG_BIN, "initdb")) ? `no PostgreSQL server binaries in ${PG_BIN}` : !vectorInstalled() ? "pgvector is not installed" : isRoot && !pgOwner ? "running as root without a postgres user" : null;

function pgRun(cmd: string, args: string[]): string {
  const [file, argv] = isRoot ? ["runuser", ["-u", "postgres", "--", join(PG_BIN, cmd), ...args]] : [join(PG_BIN, cmd), args];
  return execFileSync(file, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

describe.skipIf(pgWhy !== null)(`ingest grants on a live PostgreSQL (${pgWhy ?? PG_BIN})`, () => {
  let dir = "";
  let data = "";
  let port = 0;
  let started = false;
  const opened: Db[] = [];
  /** A connection through the cluster's socket (local connections are trusted; TCP needs a scram password). */
  const sock = (user: string, database: string) => {
    const db = pgDb(`postgresql://${user}@/${database}?host=${encodeURIComponent(dir)}&port=${port}`, { max: 2 });
    opened.push(db);
    return db;
  };
  const denied = async (db: Db, sql: string) => {
    await expect(db.query(sql), sql).rejects.toThrow(/permission denied/u);
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(process.env.CRM_TEST_PG_DIR ?? tmpdir(), "g9-pg-ingest-"));
    if (pgOwner) {
      chownSync(dir, pgOwner.uid, pgOwner.gid);
      try {
        execFileSync("runuser", ["-u", "postgres", "--", "test", "-w", dir], { stdio: "ignore" });
      } catch {
        rmSync(dir, { recursive: true, force: true });
        dir = mkdtempSync("/tmp/g9-pg-ingest-");
        chownSync(dir, pgOwner.uid, pgOwner.gid);
      }
    }
    data = join(dir, "data");
    pgRun("initdb", ["-D", data, "-U", "crm_test", "--auth-local=trust", "--auth-host=scram-sha-256", "-E", "UTF8", "--no-locale", "--no-sync"]);
    port = await freePort();
    pgRun("pg_ctl", ["-D", data, "-l", join(dir, "server.log"), "-w", "-t", "60", "-o", `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, "start"]);
    started = true;
  }, 120_000);

  afterAll(async () => {
    for (const db of opened) await db.close().catch(() => {});
    if (started) pgRun("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it("crm_wa_ingest inserts into crm_wa_inbox and reads the new id - nothing else (the extracted SQL, run twice)", async () => {
    const sql = ingestGrantsSql();
    expect(sql).not.toMatch(/^#/mu);
    expect(sql.trim().split("\n")[0]).toBe("BEGIN;");
    expect(sql.trim().split("\n").at(-1)).toBe("COMMIT;");
    // the production layout: role crm owns database crm (no superuser), the superuser created pgvector
    const admin = sock("crm_test", "postgres");
    for (const stmt of ["CREATE ROLE crm LOGIN NOSUPERUSER", "CREATE ROLE crm_wa_ingest LOGIN NOSUPERUSER", "CREATE DATABASE crm OWNER crm", "REVOKE ALL ON DATABASE crm FROM PUBLIC"]) await admin.exec(stmt);
    const superCrm = sock("crm_test", "crm");
    await superCrm.exec("CREATE EXTENSION IF NOT EXISTS vector");
    const crm = sock("crm", "crm");
    await migrate(crm);
    await superCrm.exec(sql);
    await superCrm.exec(sql); // every setup run applies it again

    const ingest = sock("crm_wa_ingest", "crm");
    const inbox = new MessageRepository(ingest);
    const body = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "0", changes: [] }] }));
    const first = await inbox.insertInbox(body);
    expect(first.inserted).toBe(true);
    expect(first.id).toMatch(/^[0-9]+$/u);
    expect(await inbox.insertInbox(body)).toEqual({ id: null, inserted: false });
    expect((await inbox.insertInbox(Buffer.from("{\"object\":\"whatsapp_business_account\",\"entry\":[]}"))).inserted).toBe(true);
    expect((await ingest.query("SELECT id FROM crm_wa_inbox")).rows).toHaveLength(2);

    await denied(ingest, "SELECT raw FROM crm_wa_inbox");
    await denied(ingest, "SELECT * FROM crm_wa_inbox");
    await denied(ingest, "UPDATE crm_wa_inbox SET attempts = attempts + 1");
    await denied(ingest, "DELETE FROM crm_wa_inbox");
    await denied(ingest, "SELECT 1 FROM crm_customers");
    await denied(ingest, "SELECT 1 FROM crm_messages");
    await denied(ingest, "INSERT INTO crm_messages (message_id, channel, external_id, direction, source, type, sent_at) VALUES ('m1', 'whatsapp', 'x', 'in', 'live', 'text', now())");
    await denied(ingest, "SELECT 1 FROM crm_wa_onboarding_events");
    await denied(ingest, "CREATE TABLE crm_ingest_probe (a int)");
    // a grant someone added by hand is taken back by the next setup run
    await superCrm.exec("GRANT SELECT ON crm_customers TO crm_wa_ingest");
    expect((await ingest.query("SELECT count(*) FROM crm_customers")).rows).toHaveLength(1);
    await superCrm.exec(sql);
    await denied(ingest, "SELECT 1 FROM crm_customers");
  }, 60_000);

  it.skipIf(!isRoot)("setup's ensure_database writes both URL files (0600) and grant_ingest applies the block - logins use those passwords", async () => {
    const root = tmp("g9-crm-root-");
    try {
      const env = { G9_CRM_LIB: "1", CRM_ROOT: root, PSQL_ADMIN: `${join(PG_BIN, "psql")} -h ${dir} -p ${port} -U crm_test`, PG_HOST: "127.0.0.1", PG_PORT: String(port) };
      const run = (fn: string) => bash(`set -euo pipefail; source "$SETUP"; ${fn}`, { ...env, SETUP });
      const r1 = run("ensure_database");
      expect(r1.stderr).toBe("");
      expect(r1.code).toBe(0);
      const dbEnv = readFileSync(join(root, ".creds/db.env"), "utf8");
      const ingestEnv = readFileSync(join(root, ".creds/ingest-db.env"), "utf8");
      expect(dbEnv).toMatch(new RegExp(`^CRM_DATABASE_URL=postgresql://crm:[0-9a-f]{48}@127\\.0\\.0\\.1:${port}/crm\\n$`, "u"));
      expect(ingestEnv).toMatch(new RegExp(`^CRM_WA_INGEST_DATABASE_URL=postgresql://crm_wa_ingest:[0-9a-f]{48}@127\\.0\\.0\\.1:${port}/crm\\n$`, "u"));
      expect([mode(join(root, ".creds")), mode(join(root, ".creds/db.env")), mode(join(root, ".creds/ingest-db.env"))]).toEqual([0o700, 0o600, 0o600]);
      expect(r1.stdout).not.toContain(dbEnv.split(":")[2]!.split("@")[0]!);
      // a second run keeps both passwords
      expect(run("ensure_database").code).toBe(0);
      expect([readFileSync(join(root, ".creds/db.env"), "utf8"), readFileSync(join(root, ".creds/ingest-db.env"), "utf8")]).toEqual([dbEnv, ingestEnv]);
      // as setup does: migrate as crm (over TCP with scram - the written password works), then the grants
      const crmUrl = dbEnv.trim().slice("CRM_DATABASE_URL=".length);
      const ingestUrl = ingestEnv.trim().slice("CRM_WA_INGEST_DATABASE_URL=".length);
      const crm = pgDb(crmUrl, { max: 1 });
      opened.push(crm);
      expect((await crm.query<{ u: string }>("SELECT current_user AS u")).rows[0]!.u).toBe("crm");
      await migrate(crm);
      const r2 = run("grant_ingest");
      expect([r2.code, r2.stderr]).toEqual([0, ""]);
      const ingest = pgDb(ingestUrl, { max: 1 });
      opened.push(ingest);
      expect((await new MessageRepository(ingest).insertInbox(Buffer.from("{\"object\":\"whatsapp_business_account\",\"entry\":[{\"id\":\"1\"}]}"))).inserted).toBe(true);
      await denied(ingest, "SELECT raw FROM crm_wa_inbox");
      const wrong = pgDb(ingestUrl.replace(/:[0-9a-f]{48}@/u, `:${"0".repeat(48)}@`), { max: 1 });
      opened.push(wrong);
      await expect(wrong.query("SELECT 1")).rejects.toThrow(/password authentication failed/u);
      const roles = await crm.query<{ rolname: string; rolsuper: boolean; rolcreatedb: boolean; rolcreaterole: boolean; rolreplication: boolean; rolconnlimit: number }>(
        "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolconnlimit FROM pg_roles WHERE rolname IN ('crm', 'crm_wa_ingest') ORDER BY rolname",
      );
      expect(roles.rows).toEqual([
        { rolname: "crm", rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolconnlimit: -1 },
        { rolname: "crm_wa_ingest", rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolconnlimit: 16 },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

// ------------------------------------------------------------------ setup_crm_vm.sh functions

/** setup_crm_vm.sh's functions with the metadata server switched off. */
function setupLib(fn: string, env: Record<string, string | undefined> = {}): Run {
  return bash(`set -euo pipefail; source "$SETUP"; meta() { :; }; ${fn}`, { G9_CRM_LIB: "1", SETUP, ...env });
}
const SHOW = 'read_settings; printf "%s|%s|%s\\n" "$WEBHOOK_MODE" "$PUBLIC_URL" "$WEBHOOK_HOST"';

describe("setup_crm_vm.sh (G9_CRM_LIB=1)", () => {
  it("read_settings: webhook mode and public URL from the metadata (cloudrun, domain, off)", () => {
    expect(setupLib(SHOW, { WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL }).stdout).toBe(`cloudrun|${RUN_URL}|\n`);
    expect(setupLib(SHOW, { WEBHOOK_HOST: "wa.example.com" }).stdout).toBe("domain|https://wa.example.com|wa.example.com\n");
    expect(setupLib(SHOW, { WEBHOOK_HOST: "wa.example.com", WEBHOOK_MODE: "domain", CRM_PUBLIC_URL: "https://wa.example.com" }).stdout).toBe("domain|https://wa.example.com|wa.example.com\n");
    expect(setupLib(SHOW).stdout).toBe("||\n");
    expect(setupLib(SHOW, { WEBHOOK_MODE: "off", CRM_PUBLIC_URL: RUN_URL }).stdout).toBe("||\n");
    expect(setupLib(SHOW, { WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: "https://relay.example.com:8443" }).stdout).toBe("cloudrun|https://relay.example.com:8443|\n");
  });

  it("read_settings refuses a bad public URL (it goes into crm.env) and a bad or conflicting mode", () => {
    for (const url of ["http://g9.run.app", `${RUN_URL}/`, `${RUN_URL}/webhooks`, "https://G9.run.app", `${RUN_URL}?x=1`, "https://user@g9.run.app", "https://g9.run.app:1", `${RUN_URL}\nWA_SEND_ENABLED=true`, "https://g9 .run.app", "g9.run.app"]) {
      const r = setupLib(SHOW, { WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: url });
      expect([url, r.code]).toEqual([url, 1]);
      expect(r.stderr).toContain("공개 주소가 이상합니다");
      expect(r.stdout).toBe("");
    }
    const bad = (env: Record<string, string>, msg: string) => {
      const r = setupLib(SHOW, env);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(msg);
    };
    bad({ WEBHOOK_MODE: "relay", CRM_PUBLIC_URL: RUN_URL }, "웹훅 방식이 이상합니다");
    bad({ WEBHOOK_MODE: "cloudrun" }, "공개 주소(g9-crm-public-url)가 없습니다");
    bad({ WEBHOOK_MODE: "domain" }, "웹훅 도메인(g9-crm-webhook-host)이 없습니다");
    bad({ WEBHOOK_HOST: "wa.example.com", WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL }, "함께 쓸 수 없습니다");
    bad({ WEBHOOK_HOST: "wa.example.com", CRM_PUBLIC_URL: RUN_URL }, "웹훅 도메인(wa.example.com)과 다릅니다");
    bad({ WEBHOOK_HOST: "wa_example.com" }, "웹훅 도메인이 이상합니다");
  });

  it("read_settings stops when the metadata server fails (an empty value would turn settings off); a missing key is empty", () => {
    const bin = tmp("g9-meta-");
    try {
      writeFileSync(join(bin, "curl"), "#!/bin/bash\nexit \"$(cat " + join(bin, "rc") + ")\"\n");
      chmodSync(join(bin, "curl"), 0o755);
      const run = () => bash('set -euo pipefail; source "$SETUP"; read_settings; printf "%s|%s\\n" "$WEBHOOK_MODE" "$BUCKET"', { G9_CRM_LIB: "1", SETUP, PATH: `${bin}:${process.env.PATH}` });
      writeFileSync(join(bin, "rc"), "22");
      expect(run()).toMatchObject({ code: 0, stdout: "|\n" });
      writeFileSync(join(bin, "rc"), "28");
      const r = run();
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("메타데이터 서버에서 g9-crm-bucket 을 읽지 못했습니다(curl 28)");
      expect(r.stdout).toBe("");
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it("migrate_wa_creds splits 0.7.0's wa.env into wa-hook / wa-ids / wa-token (0600) and removes it, printing no value", () => {
    const root = tmp("g9-creds-");
    try {
      const creds = join(root, ".creds");
      mkdirSync(creds, { mode: 0o700 });
      writeFileSync(join(creds, "wa.env"), `WA_APP_SECRET=${APP_SECRET}\nWA_WEBHOOK_VERIFY_TOKEN=${VERIFY}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_WABA_ID=${WABA}\nWA_ACCESS_TOKEN=${TOKEN}\n`, { mode: 0o600 });
      const r = setupLib("migrate_wa_creds", { CRM_ROOT: root });
      expect(r.code).toBe(0);
      expect(readFileSync(join(creds, "wa-hook.env"), "utf8")).toBe(`WA_APP_SECRET=${APP_SECRET}\nWA_WEBHOOK_VERIFY_TOKEN=${VERIFY}\n`);
      expect(readFileSync(join(creds, "wa-ids.env"), "utf8")).toBe(`WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\n`);
      expect(readFileSync(join(creds, "wa-token.env"), "utf8")).toBe(`WA_ACCESS_TOKEN=${TOKEN}\n`);
      for (const f of ["wa-hook.env", "wa-ids.env", "wa-token.env"]) expect([f, mode(join(creds, f))]).toEqual([f, 0o600]);
      expect(existsSync(join(creds, "wa.env"))).toBe(false);
      expect(readdirSync(creds).sort()).toEqual(["wa-hook.env", "wa-ids.env", "wa-token.env"]);
      for (const secret of [APP_SECRET, VERIFY, TOKEN]) expect(r.stdout + r.stderr).not.toContain(secret);
      // nothing to do the next time
      expect(setupLib("migrate_wa_creds", { CRM_ROOT: root })).toEqual({ code: 0, stdout: "", stderr: "" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("migrate_wa_creds keeps a newer file, carries the previous app secret and drops a value of the wrong shape", () => {
    const root = tmp("g9-creds-");
    try {
      const creds = join(root, ".creds");
      mkdirSync(creds, { mode: 0o700 });
      writeFileSync(join(creds, "wa-ids.env"), "WA_WABA_ID=300000000000003\nWA_PHONE_NUMBER_ID=400000000000004\n", { mode: 0o600 });
      writeFileSync(join(creds, "wa.env"), `WA_APP_SECRET=${APP_SECRET}\nWA_APP_SECRET_PREVIOUS=fedcba9876543210fedcba9876543210\nWA_WEBHOOK_VERIFY_TOKEN=${VERIFY}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_WABA_ID=${WABA}\nWA_ACCESS_TOKEN=bad token with spaces 0123456789\n`, { mode: 0o600 });
      const r = setupLib("migrate_wa_creds", { CRM_ROOT: root });
      expect(r.code).toBe(0);
      expect(readFileSync(join(creds, "wa-hook.env"), "utf8")).toBe(`WA_APP_SECRET=${APP_SECRET}\nWA_WEBHOOK_VERIFY_TOKEN=${VERIFY}\nWA_APP_SECRET_PREVIOUS=fedcba9876543210fedcba9876543210\n`);
      expect(readFileSync(join(creds, "wa-ids.env"), "utf8")).toBe("WA_WABA_ID=300000000000003\nWA_PHONE_NUMBER_ID=400000000000004\n");
      expect(existsSync(join(creds, "wa-token.env"))).toBe(false);
      expect(existsSync(join(creds, "wa.env"))).toBe(false);
      expect(r.stdout).not.toContain("bad token");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(!isRoot)("write_env records CRM_WEBHOOK_MODE and CRM_PUBLIC_URL in crm.env", () => {
    const etc = tmp("g9-etc-");
    try {
      const r = setupLib("read_settings; write_env", { ETC_DIR: etc, WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL, CRM_BUCKET: "g9-crm-data-test" });
      expect(r.code).toBe(0);
      const env = readFileSync(join(etc, "crm.env"), "utf8").split("\n");
      expect(env).toContain("CRM_WEBHOOK_MODE=cloudrun");
      expect(env).toContain(`CRM_PUBLIC_URL=${RUN_URL}`);
      expect(env).toContain("WA_SEND_ENABLED=false");
      expect(mode(join(etc, "crm.env"))).toBe(0o644);
      expect(setupLib("read_settings; write_env", { ETC_DIR: etc }).code).toBe(0);
      const off = readFileSync(join(etc, "crm.env"), "utf8").split("\n");
      expect(off).toContain("CRM_WEBHOOK_MODE=");
      expect(off).toContain("CRM_PUBLIC_URL=");
    } finally {
      rmSync(etc, { recursive: true, force: true });
    }
  });

  it.skipIf(!isRoot || !CADDY)("setup_caddy writes the relay or the domain Caddyfile, creates the public folder, and turns off only its own caddy", () => {
    const root = tmp("g9-caddy-setup-");
    try {
      const env = { CRM_ROOT: join(root, "srv"), CADDY_DIR: join(root, "caddy"), G9_NO_SYSTEMD: "1", HOME: root, XDG_DATA_HOME: join(root, "data"), XDG_CONFIG_HOME: join(root, "config") };
      mkdirSync(env.CRM_ROOT);
      const r1 = setupLib("read_settings; setup_caddy", { ...env, WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL });
      expect([r1.code, r1.stderr]).toEqual([0, ""]);
      expect(readFileSync(join(env.CADDY_DIR, "Caddyfile"), "utf8")).toBe(RELAY);
      expect(mode(join(env.CADDY_DIR, "Caddyfile"))).toBe(0o644);
      expect(mode(join(env.CRM_ROOT, "public"))).toBe(0o755);
      const r2 = setupLib("read_settings; setup_caddy", { ...env, WEBHOOK_HOST: "wa.example.com" });
      expect(r2.code).toBe(0);
      expect(readFileSync(join(env.CADDY_DIR, "Caddyfile"), "utf8")).toBe(TEMPLATE.replaceAll("__WEBHOOK_HOST__", "wa.example.com"));
      expect(existsSync(join(env.CADDY_DIR, "Caddyfile.new"))).toBe(false);
      expect(setupLib("read_settings; setup_caddy", env).stdout).toContain("웹훅 꺼짐 — caddy 끔");
      writeFileSync(join(env.CADDY_DIR, "Caddyfile"), ":80 {\n\trespond \"someone else's\"\n}\n");
      expect(setupLib("read_settings; setup_caddy", env).stdout).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// ------------------------------------------------------------------ g9crm functions

function g9crmLib(fn: string, env: Record<string, string | undefined> = {}, input?: string): Run {
  return bash(`set -euo pipefail; source "$G9CRM"; ${fn}`, { G9CRM_LIB: "1", G9CRM, ...env }, input);
}
const RESULT = `WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_ACCESS_TOKEN=${TOKEN}`;

describe("g9crm (G9CRM_LIB=1)", () => {
  it("store_connect_result writes wa-ids.env and wa-token.env (0600) from the three lines, printing the ids only", () => {
    for (const out of [RESULT, `${RESULT}\n`, `WA_ACCESS_TOKEN=${TOKEN}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_WABA_ID=${WABA}`]) {
      const root = tmp("g9crm-");
      try {
        const r = g9crmLib('store_connect_result "$OUT"', { CRM_ROOT: root, OUT: out });
        expect([r.code, r.stderr]).toEqual([0, ""]);
        expect(r.stdout).toContain(`WABA ${WABA}`);
        expect(r.stdout).not.toContain(TOKEN);
        expect(readFileSync(join(root, ".creds/wa-ids.env"), "utf8")).toBe(`WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\n`);
        expect(readFileSync(join(root, ".creds/wa-token.env"), "utf8")).toBe(`WA_ACCESS_TOKEN=${TOKEN}\n`);
        expect([mode(join(root, ".creds/wa-ids.env")), mode(join(root, ".creds/wa-token.env"))]).toEqual([0o600, 0o600]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  it("store_connect_result refuses anything but exactly the three lines and writes nothing", () => {
    const malformed = [
      "",
      `${RESULT}\nEXTRA=1`,
      `${RESULT}\n\n`.replace(/\n\n$/u, "\n\nWA_WABA_ID=1"),
      `${RESULT}\nWA_WABA_ID=${WABA}`,
      `WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}`,
      `WA_WABA_ID=12ab45678901\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_ACCESS_TOKEN=${TOKEN}`,
      `WA_WABA_ID=${"1".repeat(26)}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_ACCESS_TOKEN=${TOKEN}`,
      `WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_ACCESS_TOKEN=short`,
      `WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_ACCESS_TOKEN=${TOKEN} x`,
      `WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_ACCESS_TOKEN=${TOKEN}$(id)`,
      RESULT.replaceAll("\n", "\r\n"),
      `WA_WABA_ID=${WABA}\n\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_ACCESS_TOKEN=${TOKEN}`,
      `WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_ACCESS_TOKEN`,
      `export WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\nWA_ACCESS_TOKEN=${TOKEN}`,
      `WA_WABA_ID=${WABA}\nWA_WABA_ID=${WABA}\nWA_ACCESS_TOKEN=${TOKEN}`,
      `${RESULT}\n${RESULT}`,
    ];
    for (const out of malformed) {
      const root = tmp("g9crm-");
      try {
        mkdirSync(join(root, ".creds"));
        writeFileSync(join(root, ".creds/wa-ids.env"), "WA_WABA_ID=300000000000003\nWA_PHONE_NUMBER_ID=400000000000004\n");
        const r = g9crmLib('store_connect_result "$OUT"', { CRM_ROOT: root, OUT: out });
        expect([JSON.stringify(out), r.code]).toEqual([JSON.stringify(out), 2]);
        expect(r.stderr).toContain("형식이 맞지 않습니다");
        expect(r.stdout + r.stderr).not.toContain(TOKEN);
        expect(readdirSync(join(root, ".creds"))).toEqual(["wa-ids.env"]);
        expect(readFileSync(join(root, ".creds/wa-ids.env"), "utf8")).toBe("WA_WABA_ID=300000000000003\nWA_PHONE_NUMBER_ID=400000000000004\n");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  it("wa app stores the two public values (0644) and refuses anything else", () => {
    const etc = tmp("g9crm-etc-");
    try {
      const r = g9crmLib("wa_app 123456789012345 987654321098765", { ETC_DIR: etc, CRM_ROOT: etc });
      expect(r.code).toBe(0);
      expect(readFileSync(join(etc, "wa-app.env"), "utf8").split("\n").filter((l) => !l.startsWith("#"))).toEqual(["WA_APP_ID=123456789012345", "WA_ES_CONFIG_ID=987654321098765", ""]);
      expect(mode(join(etc, "wa-app.env"))).toBe(0o644);
      // no public URL (webhook off): no host-less callback URL, but how to get one
      expect(r.stdout).not.toContain(" /webhooks/whatsapp");
      expect(r.stdout).toContain("WEBHOOK_MODE=cloudrun");
      writeFileSync(join(etc, "crm.env"), `CRM_PUBLIC_URL=${RUN_URL}\n`);
      const on = g9crmLib("wa_app 123456789012345 987654321098765", { ETC_DIR: etc, CRM_ROOT: etc });
      expect(on.stdout).toContain(`콜백 URL ${RUN_URL}/webhooks/whatsapp`);
      for (const args of ["abc 1234567", "1234567", "1234567 1234567 1234567", "1234 1234567", "'1234567;id' 1234567"]) {
        const bad = g9crmLib(`wa_app ${args}`, { ETC_DIR: join(etc, "other"), CRM_ROOT: etc });
        expect([args, bad.code]).toEqual([args, 2]);
        expect(existsSync(join(etc, "other"))).toBe(false);
      }
    } finally {
      rmSync(etc, { recursive: true, force: true });
    }
  });

  it("cred status lists every credential file as `name 있음|없음` (bootstrap reads it)", () => {
    const root = tmp("g9crm-");
    try {
      mkdirSync(join(root, ".creds"));
      writeFileSync(join(root, ".creds/db.env"), "CRM_DATABASE_URL=x\n");
      writeFileSync(join(root, ".creds/wa-hook.env"), "WA_APP_SECRET=x\n");
      writeFileSync(join(root, ".creds/wa-ids.env"), "");
      const r = g9crmLib("cred_status", { CRM_ROOT: root });
      expect(r.stdout.trim().split("\n").map((l) => l.split(/\s+/u))).toEqual([
        ["db", "있음"],
        ["ingest-db", "없음"],
        ["anthropic", "없음"],
        ["wa-hook", "있음"],
        ["wa-ids", "없음"],
        ["wa-token", "없음"],
        ["mq", "없음"],
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the library mode skips the root check and the dispatch", () => {
    const r = bash('G9CRM_LIB=1 source "$G9CRM" status; echo "after:$?"', { G9CRM });
    expect(r.stdout).toBe("after:0\n");
  });
});

// ------------------------------------------------------------------ g9crm commands with a stub node (root: runuser)

/**
 * A VM layout in a temporary folder: crm.env, wa-app.env and the credential files, a stub `node` (it records its
 * arguments and the names of its environment variables, then acts by the `mode` file) and a stub `systemctl`.
 */
function fakeVm() {
  const root = tmp("g9crm-vm-");
  const etc = join(root, "etc");
  const crmRoot = join(root, "srv");
  const creds = join(crmRoot, ".creds");
  const bin = join(root, "bin");
  const stub = join(root, "stub");
  for (const d of [etc, creds, bin, stub, join(root, "opt/node/bin")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(etc, "crm.env"), `CRM_BUCKET=g9-crm-data-test\nCRM_WEBHOOK_MODE=cloudrun\nCRM_PUBLIC_URL=${RUN_URL}\nWA_SEND_ENABLED=false\n`);
  writeFileSync(join(etc, "wa-app.env"), "WA_APP_ID=123456789012345\nWA_ES_CONFIG_ID=987654321098765\n");
  writeFileSync(join(creds, "db.env"), "CRM_DATABASE_URL=postgresql://crm:made-up@127.0.0.1:5432/crm\n");
  writeFileSync(join(creds, "ingest-db.env"), "CRM_WA_INGEST_DATABASE_URL=postgresql://crm_wa_ingest:made-up@127.0.0.1:5432/crm\n");
  writeFileSync(join(creds, "wa-hook.env"), `WA_APP_SECRET=${APP_SECRET}\nWA_WEBHOOK_VERIFY_TOKEN=${VERIFY}\n`);
  writeFileSync(join(stub, "mode"), "ok");
  writeFileSync(
    join(root, "opt/node/bin/node"),
    `#!/bin/bash
D=${stub}
shift   # the cli.js path
printf '%s\\n' "$*" >> "$D/node.args"
env | cut -d= -f1 | sort > "$D/node.env"
case "$(cat "$D/mode")" in
  ok) echo "page: 연결 페이지를 엽니다"; echo "page: stderr" >&2
      if [ -e /proc/self/fd/4 ]; then echo "fd4-open"; fi
      printf 'WA_WABA_ID=${WABA}\\nWA_PHONE_NUMBER_ID=${PHONE}\\nWA_ACCESS_TOKEN=${TOKEN}\\n' >&3; exit 0 ;;
  late) printf 'WA_WABA_ID=${WABA}\\nWA_PHONE_NUMBER_ID=${PHONE}\\nWA_ACCESS_TOKEN=${TOKEN}\\n' >&3; exit 3 ;;
  timeout) echo "page: 시간이 지났습니다" >&2; exit 3 ;;
  garbage) printf 'WA_WABA_ID=2000\\nhello\\n' >&3; exit 0 ;;
  config) echo "WA_APP_ID 가 없습니다" >&2; exit 2 ;;
  privacy) printf '<!doctype html>\\n<html lang="ko"><body>%s</body></html>\\n' "$*" ;;
  refused) echo "동기화를 요청하지 않았습니다: 연결 기록이 없습니다" >&2; exit 2 ;;
  lines) printf 'line1\\nline2\\nline3\\nline4\\n' ;;
  *) echo "stub: unknown mode" >&2; exit 9 ;;
esac
`,
  );
  chmodSync(join(root, "opt/node/bin/node"), 0o755);
  writeFileSync(join(bin, "systemctl"), `#!/bin/bash\nprintf '%s\\n' "$*" >> ${stub}/systemctl.log\n[ "$1" = is-active ] && [ -e ${stub}/caddy-down ] && exit 3\nexit 0\n`);
  chmodSync(join(bin, "systemctl"), 0o755);
  const env = { CRM_ROOT: crmRoot, ETC_DIR: etc, NODE_PREFIX: join(root, "opt"), RUN_AS: "root", PATH: `${bin}:${process.env.PATH}` };
  const read = (f: string) => (existsSync(join(stub, f)) ? readFileSync(join(stub, f), "utf8") : "");
  return {
    root,
    creds,
    crmRoot,
    env,
    setMode: (m: string) => writeFileSync(join(stub, "mode"), m),
    caddyDown: () => writeFileSync(join(stub, "caddy-down"), ""),
    args: () => read("node.args").trim().split("\n").filter(Boolean),
    envNames: () => read("node.env").trim().split("\n"),
    systemctl: () => read("systemctl.log").trim().split("\n").filter(Boolean),
    g9crm: (args: string, input?: string) => bash(`bash "$G9CRM" ${args}`, { ...env, G9CRM }, input),
    lib: (fn: string) => bash(`set -euo pipefail; source "$G9CRM"; ${fn}`, { ...env, G9CRM_LIB: "1", G9CRM }),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

describe.skipIf(!isRoot)("g9crm commands (stub node and systemctl)", () => {
  it("wa connect: the result comes back on descriptor 3, the page log goes to the terminal, both files are written, the services restart", () => {
    const vm = fakeVm();
    try {
      const r = vm.g9crm("wa connect");
      expect(r.stderr).toContain("page: stderr");
      expect([r.code, r.stdout]).toEqual([0, expect.stringContaining("page: 연결 페이지를 엽니다")]);
      expect(r.stdout).toContain(`저장했습니다: WABA ${WABA} · 전화번호 ID ${PHONE}`);
      expect(r.stdout).not.toContain("fd4-open");
      expect(r.stdout + r.stderr).not.toContain(TOKEN);
      expect(vm.args()).toEqual(["wa-connect --result-fd 3"]);
      const names = vm.envNames();
      for (const k of ["WA_APP_ID", "WA_ES_CONFIG_ID", "WA_APP_SECRET", "WA_WEBHOOK_VERIFY_TOKEN", "CRM_DATABASE_URL", "CRM_PUBLIC_URL"]) expect(names).toContain(k);
      for (const k of ["WA_ACCESS_TOKEN", "CRM_WA_INGEST_DATABASE_URL", "WA_WABA_ID"]) expect(names).not.toContain(k);
      expect(readFileSync(join(vm.creds, "wa-ids.env"), "utf8")).toBe(`WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\n`);
      expect(readFileSync(join(vm.creds, "wa-token.env"), "utf8")).toBe(`WA_ACCESS_TOKEN=${TOKEN}\n`);
      expect(vm.systemctl()).toEqual(["is-active --quiet caddy", "enable g9-crm-wa-webhook", "restart g9-crm-wa-webhook", "enable g9-crm-wa-worker", "restart g9-crm-wa-worker"]);
      expect(r.stdout).toContain("sudo g9crm wa sync");

      // connected already: asks first; "n" changes nothing
      writeFileSync(join(vm.creds, "wa-ids.env"), "WA_WABA_ID=300000000000003\nWA_PHONE_NUMBER_ID=400000000000004\n");
      const no = vm.g9crm("wa connect", "n\n");
      expect([no.code, no.stdout]).toEqual([0, expect.stringContaining("그만뒀습니다")]);
      expect(vm.args()).toHaveLength(1);
      expect(readFileSync(join(vm.creds, "wa-ids.env"), "utf8")).toContain("300000000000003");
      const yes = vm.g9crm("wa connect", "y\n");
      expect(yes.code).toBe(0);
      expect(readFileSync(join(vm.creds, "wa-ids.env"), "utf8")).toContain(WABA);
    } finally {
      vm.cleanup();
    }
  });

  it("wa connect: a result handed over just before an interrupt is still stored; timeout, garbage and config errors store nothing", () => {
    const vm = fakeVm();
    try {
      vm.setMode("late");
      expect(vm.g9crm("wa connect").code).toBe(0);
      expect(existsSync(join(vm.creds, "wa-token.env"))).toBe(true);
      for (const f of ["wa-ids.env", "wa-token.env"]) rmSync(join(vm.creds, f));
      for (const [m, code, msg] of [["timeout", 3, "시간이 지났거나"], ["garbage", 1, "형식이 맞지 않습니다"], ["config", 2, "연결하지 못했습니다"]] as const) {
        vm.setMode(m);
        const r = vm.g9crm("wa connect");
        expect([m, r.code]).toEqual([m, code]);
        expect(r.stdout + r.stderr).toContain(msg);
        expect(readdirSync(vm.creds).sort()).toEqual(["db.env", "ingest-db.env", "wa-hook.env"]);
      }
    } finally {
      vm.cleanup();
    }
  });

  it("wa connect refuses to start without wa-hook.env, wa-app.env, a public URL or caddy", () => {
    const vm = fakeVm();
    try {
      vm.caddyDown();
      expect(vm.g9crm("wa connect")).toMatchObject({ code: 1, stdout: expect.stringContaining("caddy 가 꺼져 있어") });
      rmSync(join(vm.env.ETC_DIR, "wa-app.env"));
      expect(vm.g9crm("wa connect")).toMatchObject({ code: 1, stdout: expect.stringContaining("sudo g9crm wa app") });
      rmSync(join(vm.creds, "wa-hook.env"));
      expect(vm.g9crm("wa connect")).toMatchObject({ code: 1, stdout: expect.stringContaining("sudo g9crm cred set wa-hook") });
      expect(vm.args()).toEqual([]);
    } finally {
      vm.cleanup();
    }
  });

  it("privacy: values passed in = form, the page installed 0644 through a temporary file; a refusal keeps the old page", () => {
    const vm = fakeVm();
    try {
      vm.setMode("privacy");
      const r = vm.g9crm("privacy", "G9 AUTO TRADERS -x\nprivacy@example.com\n");
      expect(r.code).toBe(0);
      expect(r.stdout).toContain(`공개했습니다: ${RUN_URL}/privacy`);
      expect(vm.args()).toEqual(["privacy-page --company=G9 AUTO TRADERS -x --contact=privacy@example.com"]);
      expect(vm.envNames()).not.toContain("CRM_DATABASE_URL");
      const page = join(vm.crmRoot, "public/privacy.html");
      const html = readFileSync(page, "utf8");
      expect(html.startsWith("<!doctype html>")).toBe(true);
      expect(mode(page)).toBe(0o644);
      vm.setMode("config");
      expect(vm.g9crm("privacy", "G9\nprivacy@example.com\n").code).toBe(2);
      for (const input of ["<b>G9</b>\nprivacy@example.com\n", "G9\nnot-an-email\n", "\nprivacy@example.com\n"]) expect(vm.g9crm("privacy", input).code).toBe(2);
      expect(vm.args()).toHaveLength(2);
      expect(readFileSync(page, "utf8")).toBe(html);
      expect(readdirSync(join(vm.crmRoot, "public"))).toEqual(["privacy.html"]);
    } finally {
      vm.cleanup();
    }
  });

  it("wa status / sync / subscribe and erp get only the files they need and pass the exit code through", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      expect(vm.g9crm("wa sync").code).toBe(2); // not connected yet: refused before crm runs
      expect(vm.g9crm("wa subscribe").code).toBe(2);
      expect(vm.g9crm("wa status").code).toBe(0);
      expect(vm.args()).toEqual(["wa-status --remote"]);
      expect(vm.envNames()).toContain("WA_APP_ID");
      expect(vm.envNames()).not.toContain("WA_APP_SECRET");
      writeFileSync(join(vm.creds, "wa-ids.env"), `WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\n`);
      writeFileSync(join(vm.creds, "wa-token.env"), `WA_ACCESS_TOKEN=${TOKEN}\n`);
      expect(vm.g9crm("wa sync history").code).toBe(0);
      expect(vm.args().at(-1)).toBe("wa-sync --type history");
      const names = vm.envNames();
      for (const k of ["WA_WABA_ID", "WA_PHONE_NUMBER_ID", "WA_ACCESS_TOKEN", "CRM_DATABASE_URL"]) expect(names).toContain(k);
      for (const k of ["WA_APP_SECRET", "WA_WEBHOOK_VERIFY_TOKEN", "CRM_WA_INGEST_DATABASE_URL"]) expect(names).not.toContain(k);
      expect(vm.g9crm("wa sync everything").code).toBe(2);
      expect(vm.g9crm("wa subscribe").code).toBe(0);
      expect(vm.args().at(-1)).toBe("wa-subscribe");
      expect(vm.g9crm("erp feed --after 3 --limit 10").code).toBe(0);
      expect(vm.args().at(-1)).toBe("erp feed --after 3 --limit 10");
      expect(vm.envNames()).not.toContain("WA_ACCESS_TOKEN");
      vm.setMode("refused");
      expect(vm.g9crm("wa sync").code).toBe(2);
      expect(vm.args().at(-1)).toBe("wa-sync --type both");
    } finally {
      vm.cleanup();
    }
  });

  it("status lines: webhook mode and URL, the connection (three lines, ids only) and the ERP access point", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      const before = vm.lib("webhook_status; link_status");
      expect(before.stdout.split("\n")).toEqual([`[WhatsApp 웹훅] Cloud Run 전달(W2′) · ${RUN_URL}/webhooks/whatsapp`, expect.stringContaining("확인 전용"), "[WhatsApp 연결] 연결 전 — sudo g9crm wa connect", ""]);
      writeFileSync(join(vm.creds, "wa-ids.env"), `WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE}\n`);
      writeFileSync(join(vm.creds, "wa-token.env"), `WA_ACCESS_TOKEN=${TOKEN}\n`);
      const after = vm.lib("link_status");
      expect(after.stdout).toBe("[WhatsApp 연결]\n  line1\n  line2\n  line3\n");
      expect(vm.args().at(-1)).toBe("wa-status --brief");
      expect(vm.envNames()).toContain("WA_WABA_ID");
      for (const k of ["WA_ACCESS_TOKEN", "WA_APP_SECRET", "WA_APP_ID"]) expect(vm.envNames()).not.toContain(k);
      expect(vm.lib("erp_status").stdout).toBe("[ERP 접속 포인트]\n  line1\n  line2\n  line3\n");
      expect(vm.args().at(-1)).toBe("erp status --brief");
      writeFileSync(join(vm.env.ETC_DIR, "crm.env"), "CRM_WEBHOOK_MODE=\nCRM_PUBLIC_URL=\n");
      expect(vm.lib("webhook_status").stdout).toContain("[WhatsApp 웹훅] 꺼짐");
    } finally {
      vm.cleanup();
    }
  });

  it("cred set wa-hook needs the ingest role file, stores the two values and starts the webhook (pending mode)", () => {
    const vm = fakeVm();
    try {
      rmSync(join(vm.creds, "wa-hook.env"));
      rmSync(join(vm.creds, "ingest-db.env"));
      expect(vm.g9crm("cred set wa-hook", `${APP_SECRET}\n${VERIFY}\n`)).toMatchObject({ code: 1, stdout: expect.stringContaining("bootstrap 을 다시 실행") });
      expect(existsSync(join(vm.creds, "wa-hook.env"))).toBe(false);
      writeFileSync(join(vm.creds, "ingest-db.env"), "CRM_WA_INGEST_DATABASE_URL=postgresql://x:y@127.0.0.1:5432/crm\n");
      expect(vm.g9crm("cred set wa-hook", `short\n${VERIFY}\n`).code).toBe(2);
      const r = vm.g9crm("cred set wa-hook", `${APP_SECRET}\n${VERIFY}\n`);
      expect(r.code).toBe(0);
      expect(r.stdout + r.stderr).not.toContain(APP_SECRET);
      expect(r.stdout + r.stderr).not.toContain(VERIFY);
      expect(readFileSync(join(vm.creds, "wa-hook.env"), "utf8")).toBe(`WA_APP_SECRET=${APP_SECRET}\nWA_WEBHOOK_VERIFY_TOKEN=${VERIFY}\n`);
      expect(mode(join(vm.creds, "wa-hook.env"))).toBe(0o600);
      expect(vm.systemctl()).toEqual(["enable g9-crm-wa-webhook", "restart g9-crm-wa-webhook"]);
      expect(r.stdout).toContain("확인 전용");
    } finally {
      vm.cleanup();
    }
  });
});

// ------------------------------------------------------------------ bootstrap.sh against a fake gcloud

/**
 * A kit folder (cloud/ only) and a fake gcloud that keeps a little state: whether the VMs and the relay service exist,
 * the CRM VM's metadata, the firewall rules. Every call is recorded (arguments separated by \x1f).
 */
function fakeCloud(state: { vm?: boolean; relay?: boolean; relayImage?: string; relayReady?: string; relayCreated?: string; meta?: Record<string, string>; nat?: string; deployFail?: string; noAllUsers?: boolean; exclusion?: boolean } = {}) {
  const root = tmp("g9-boot-");
  const kit = join(root, "kit/g9-crm-kit");
  const s = join(root, "state");
  const bin = join(root, "bin");
  for (const d of [kit, s, bin]) mkdirSync(d, { recursive: true });
  cpSync(CLOUD, join(kit, "cloud"), { recursive: true });
  const kv = readFileSync(join(CLOUD, "VERSION"), "utf8").trim();
  if (state.vm) for (const vm of ["g9-crm", "g9-mq"]) writeFileSync(join(s, `vm_${vm}`), "");
  if (state.relay) writeFileSync(join(s, "relay_url"), RUN_URL);
  writeFileSync(join(s, "relay_image"), state.relayImage ?? "docker.io/library/caddy:2.11.2-alpine");
  writeFileSync(join(s, "relay_ready"), state.relayReady ?? "g9-crm-wa-relay-00001-abc");
  writeFileSync(join(s, "relay_created"), state.relayCreated ?? state.relayReady ?? "g9-crm-wa-relay-00001-abc");
  writeFileSync(join(s, "meta.json"), JSON.stringify(Object.entries(state.meta ?? {}).map(([key, value]) => ({ key, value }))));
  writeFileSync(join(s, "nat"), state.nat ?? "");
  if (state.deployFail) writeFileSync(join(s, "deploy_fail"), state.deployFail);
  if (state.noAllUsers) writeFileSync(join(s, "no_allusers"), "");
  writeFileSync(join(s, "sink.json"), JSON.stringify({ name: "_Default", exclusions: state.exclusion ? [{ name: "g9-crm-wa-relay-logs" }] : [] }));
  writeFileSync(join(s, "cred_status"), "db         있음\ningest-db  있음\nanthropic  없음\nwa-hook    없음\nwa-ids     없음\nwa-token   없음\nmq         있음\n");
  writeFileSync(
    join(bin, "gcloud"),
    `#!/bin/bash
S=${s}
{ printf '%s\\x1f' "$@"; printf '\\n'; } >> "$S/calls"
a="$*"
case "$a" in
  "run services describe g9-crm-wa-relay"*"--format=json"*) [ -s "$S/relay_url" ] || { echo "ERROR: Cannot find service" >&2; exit 1; }
     jq -n --arg u "$(cat "$S/relay_url")" --arg i "$(cat "$S/relay_image")" --arg r "$(cat "$S/relay_ready")" --arg c "$(cat "$S/relay_created")" '{metadata: {name: "g9-crm-wa-relay"}, spec: {template: {spec: {containers: [{image: $i}]}}}, status: {url: $u, latestReadyRevisionName: $r, latestCreatedRevisionName: $c}}'; exit 0 ;;
  "run services describe g9-crm-wa-relay"*) [ -s "$S/relay_url" ] && { cat "$S/relay_url"; echo; exit 0; }; echo "ERROR: Cannot find service" >&2; exit 1 ;;
  "run deploy g9-crm-wa-relay"*) if [ -s "$S/deploy_fail" ]; then cat "$S/deploy_fail" >&2; exit 1; fi
     echo "Deploying container to Cloud Run service [g9-crm-wa-relay]" >&2; printf '%s' "${RUN_URL}" > "$S/relay_url"; echo "Service URL: ${RUN_URL}"; exit 0 ;;
  "run services get-iam-policy"*) if [ -e "$S/no_allusers" ]; then echo '{"bindings":[]}'; else echo '{"bindings":[{"role":"roles/run.invoker","members":["allUsers"]}]}'; fi; exit 0 ;;
  "run services delete"*) rm -f "$S/relay_url"; exit 0 ;;
  "compute networks subnets list"*) printf 'default\\t10.178.0.0/20\\n'; exit 0 ;;
  "compute firewall-rules describe "*) grep -qx "$4" "$S/fw" 2>/dev/null && { echo 800; exit 0; }; exit 1 ;;
  "compute firewall-rules create "*) echo "$4" >> "$S/fw"; exit 0 ;;
  "compute instances describe g9-crm "*"--format=json"*) [ -e "$S/vm_g9-crm" ] || exit 1; jq -n --slurpfile m "$S/meta.json" '{name: "g9-crm", metadata: {items: $m[0]}}'; exit 0 ;;
  "compute instances describe g9-crm "*"networkIP"*) echo 10.178.0.5; exit 0 ;;
  "compute instances describe g9-crm "*"natIP"*) cat "$S/nat"; echo; exit 0 ;;
  "compute instances describe "*) [ -e "$S/vm_$4" ] && exit 0; exit 1 ;;
  "compute instances create "*) touch "$S/vm_$4"; exit 0 ;;
  "compute addresses describe"*"value(address)"*) echo 34.64.0.10; exit 0 ;;
  "compute ssh "*)
    cmd=""; prev=""; for x in "$@"; do [ "$prev" = --command ] && cmd="$x"; prev="$x"; done
    case "$cmd" in
      *"g9mq cred export"*) echo '{"user":"crm"}' ;;
      *"g9crm cred import-mq"*) cat > /dev/null ;;
      *"g9crm version"*) printf '%s\\n키트 %s · crm %s\\n' "${kv}" "${kv}" "${kv}" ;;
      *"cat /srv/g9-mq/.kit_version"*) echo "${kv}" ;;
      *"g9crm cred status"*) cat "$S/cred_status" ;;
    esac
    exit 0 ;;
  "logging sinks describe"*) cat "$S/sink.json"; exit 0 ;;
  "storage buckets get-iam-policy"*) echo '{"bindings":[],"etag":"BwX"}'; exit 0 ;;
  "projects get-iam-policy"*) echo '{"bindings":[]}'; exit 0 ;;
  *) exit 0 ;;
esac
`,
  );
  writeFileSync(join(bin, "curl"), "#!/bin/bash\nprintf 404\n");
  for (const f of ["gcloud", "curl"]) chmodSync(join(bin, f), 0o755);
  const run = (env: Record<string, string> = {}) =>
    bash(`bash "${join(kit, "cloud/bootstrap.sh")}" 2>&1`, { PATH: `${bin}:${process.env.PATH}`, HOME: root, PROJECT: "g9test", APPROVERS: "owner@example.com", ...env });
  const calls = () => (existsSync(join(s, "calls")) ? readFileSync(join(s, "calls"), "utf8").split("\n").filter(Boolean).map((l) => l.split("\x1f").slice(0, -1)) : []);
  const find = (...prefix: string[]) => calls().filter((c) => prefix.every((p, i) => c[i] === p));
  const index = (pred: (c: string[]) => boolean) => calls().findIndex(pred);
  return { run, calls, find, index, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const DEPLOY = [
  "run", "deploy", "g9-crm-wa-relay", "--project", "g9test", "--region", "asia-northeast3", "--image", "docker.io/library/caddy:2.11.2-alpine",
  "--command", "caddy", "--args", "reverse-proxy,--from,:8080,--to,http://10.178.0.5:8791", "--port", "8080",
  "--allow-unauthenticated", "--ingress", "all", "--network", "default", "--subnet", "default", "--vpc-egress", "private-ranges-only",
  "--service-account", "g9-crm-relay@g9test.iam.gserviceaccount.com", "--execution-environment", "gen2", "--cpu", "1", "--memory", "512Mi", "--concurrency", "40",
  "--min-instances", "0", "--max-instances", "3", "--timeout", "120", "--quiet",
];
const metadataOf = (c: string[]) => c[c.indexOf("--metadata") + 1] ?? "";

describe.skipIf(!JQ)("bootstrap.sh with a fake gcloud", () => {
  it("WEBHOOK_MODE=cloudrun: relay account, firewall 8791 from the subnet, deploy before the CRM setup, metadata, log exclusion, summary", () => {
    const c = fakeCloud();
    try {
      const r = c.run({ WEBHOOK_MODE: "cloudrun" });
      expect(r.code, r.stdout).toBe(0);
      expect(c.find("services", "enable")[0]).toContain("run.googleapis.com");
      expect(c.find("iam", "service-accounts", "describe", "g9-crm-relay@g9test.iam.gserviceaccount.com").length).toBeGreaterThan(0);
      expect(c.find("projects", "add-iam-policy-binding").filter((x) => x.includes("serviceAccount:g9-crm-relay@g9test.iam.gserviceaccount.com"))).toEqual([]);
      const fw = c.find("compute", "firewall-rules", "create", "g9-allow-wa-relay")[0]!;
      for (const [k, v] of [["--rules", "tcp:8791"], ["--source-ranges", "10.178.0.0/20"], ["--target-tags", "g9-crm"], ["--priority", "800"], ["--action", "ALLOW"], ["--direction", "INGRESS"]]) expect(fw[fw.indexOf(k!) + 1]).toBe(v);
      expect(c.find("compute", "firewall-rules", "create", "g9-allow-https")).toEqual([]);
      expect(metadataOf(c.find("compute", "instances", "create", "g9-crm")[0]!)).toContain("|g9-crm-webhook-host=|g9-crm-webhook-mode=cloudrun|g9-crm-public-url=|");
      expect(c.find("run", "deploy")).toEqual([DEPLOY]);
      const meta = c.find("compute", "instances", "add-metadata", "g9-crm").map(metadataOf);
      expect(meta).toContain(`^|^g9-crm-webhook-mode=cloudrun|g9-crm-public-url=${RUN_URL}`);
      const deployAt = c.index((x) => x[0] === "run" && x[1] === "deploy");
      const metaAt = c.index((x) => x[2] === "add-metadata" && metadataOf(x).includes(RUN_URL));
      const setupAt = c.index((x) => x[1] === "scp" && x.some((a) => a.endsWith("crm.tgz")));
      expect(deployAt).toBeGreaterThan(c.index((x) => x[2] === "create" && x[3] === "g9-crm"));
      expect(metaAt).toBeGreaterThan(deployAt);
      expect(setupAt).toBeGreaterThan(metaAt);
      const excl = c.find("logging", "sinks", "update", "_Default")[0]!;
      expect(excl.find((a) => a.startsWith("--add-exclusion="))).toMatch(/^--add-exclusion=name=g9-crm-wa-relay-logs,filter=resource\.type="cloud_run_revision" AND resource\.labels\.service_name="g9-crm-wa-relay" AND \(log_id\("run\.googleapis\.com\/requests"\)/u);
      expect(c.find("compute", "addresses", "create")).toEqual([]);
      // each VM setup's journal is followed from this run's start only (a failed earlier run's '!!' line is not replayed)
      const cmdOf = (x: string[]) => x[x.indexOf("--command") + 1] ?? "";
      const sshCmds = c.find("compute", "ssh").map(cmdOf);
      // (the start command spans several lines, which this fake's call log splits: check it in the script itself)
      expect(readFileSync(join(CLOUD, "bootstrap.sh"), "utf8")).toContain(
        "echo @\\$(date +%s) | sudo tee /var/lib/g9-kit/$unit.since >/dev/null\n    sudo systemd-run --quiet --unit $unit",
      );
      for (const unit of ["g9-mq-setup", "g9-crm-setup"]) {
        const follow = sshCmds.find((x) => x.includes(`journalctl -u ${unit} `))!;
        expect(follow).toContain(`S=$(cat /var/lib/g9-kit/${unit}.since 2>/dev/null || echo -1h); journalctl -u ${unit} --since "$S" -n all -f -o cat --no-pager`);
        expect(spawnSync("bash", ["-n", "-c", follow]).status).toBe(0);
      }
      expect(r.stdout).toContain(`Meta 콜백 URL:           ${RUN_URL}/webhooks/whatsapp`);
      expect(r.stdout).toContain(`개인정보처리방침 URL:    ${RUN_URL}/privacy`);
      expect(r.stdout).toContain("앱 도메인:               g9-crm-wa-relay-123456789012.asia-northeast3.run.app   (JavaScript SDK 허용 도메인: https://g9-crm-wa-relay-123456789012.asia-northeast3.run.app · 유효한 OAuth 리디렉션 URI: https://g9-crm-wa-relay-123456789012.asia-northeast3.run.app/)");
      expect(r.stdout).toContain("유효한 OAuth 리디렉션 URI https://g9-crm-wa-relay-123456789012.asia-northeast3.run.app/ · JavaScript SDK 허용 도메인");
      // the Meta app comes first: its secret and the Embedded Signup configuration are what steps 1 and 2 ask for
      expect(r.stdout.indexOf("먼저 Meta 개발자 앱")).toBeLessThan(r.stdout.indexOf("1. sudo g9crm cred set wa-hook"));
      expect(r.stdout).toContain("JavaScript SDK로 로그인 '예'");
      expect(r.stdout).toContain(`전달 확인: ${RUN_URL} → g9-crm caddy 응답함 (/privacy 404)`);
      for (const step of ["sudo g9crm cred set wa-hook", "sudo g9crm wa app <앱 ID> <설정 ID>", "sudo g9crm privacy", "Verify and save", "smb_app_state_sync", "sudo g9crm wa connect", "sudo g9crm wa status", "sudo g9crm wa sync"]) expect(r.stdout).toContain(step);
      expect(r.stdout).toContain("아직 없는 것: anthropic");
      expect(r.stdout).not.toMatch(/아직 없는 것:.*wa-/u);
      expect(r.stdout).toContain("crm-ok mq-ok");
    } finally {
      c.cleanup();
    }
  });

  it("refuses WEBHOOK_HOST with cloudrun, an unknown mode and a strange RELAY_IMAGE before touching anything", () => {
    for (const [env, msg] of [
      [{ WEBHOOK_HOST: "wa.example.com", WEBHOOK_MODE: "cloudrun" }, "함께 쓰지 않습니다"],
      [{ WEBHOOK_MODE: "relay" }, "WEBHOOK_MODE 는 cloudrun 또는 off"],
      [{ WEBHOOK_MODE: "domain" }, "WEBHOOK_HOST=<도메인>"],
      [{ WEBHOOK_MODE: "cloudrun", RELAY_IMAGE: "caddy;id" }, "RELAY_IMAGE"],
    ] as const) {
      const c = fakeCloud();
      try {
        const r = c.run(env);
        expect([JSON.stringify(env), r.code]).toEqual([JSON.stringify(env), 1]);
        expect(r.stdout).toContain(msg);
        expect(c.calls()).toEqual([]);
      } finally {
        c.cleanup();
      }
    }
  });

  it("nothing given: keeps the relay (or the mode the VM recorded), keeps a domain, else stays off", () => {
    const kept = fakeCloud({ vm: true, relay: true, meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true });
    try {
      const r = kept.run();
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).toContain("지금 설정 유지");
      expect(kept.find("run", "deploy")).toHaveLength(1);
      expect(kept.find("run", "services", "delete")).toEqual([]);
      expect(kept.find("logging", "sinks", "update")).toEqual([]);
    } finally {
      kept.cleanup();
    }
    const recorded = fakeCloud({ vm: true, meta: { "g9-crm-webhook-mode": "cloudrun" } });
    try {
      expect(recorded.run().code).toBe(0);
      expect(recorded.find("run", "deploy")).toHaveLength(1);
    } finally {
      recorded.cleanup();
    }
    const domain = fakeCloud({ vm: true, meta: { "g9-crm-webhook-host": "wa.example.com" } });
    try {
      const r = domain.run();
      expect(r.code, r.stdout).toBe(0);
      expect(domain.find("run", "deploy")).toEqual([]);
      expect(domain.find("compute", "firewall-rules", "create", "g9-allow-https")).toHaveLength(1);
      expect(domain.find("compute", "firewall-rules", "create", "g9-allow-wa-relay")).toEqual([]);
      expect(metadataOf(domain.find("compute", "instances", "add-metadata", "g9-crm")[0]!)).toContain("|g9-crm-webhook-host=wa.example.com|g9-crm-webhook-mode=domain|g9-crm-public-url=https://wa.example.com|");
      expect(r.stdout).toContain("DNS A 레코드: wa.example.com -> 34.64.0.10");
      expect(r.stdout).toContain("Meta 콜백 URL:           https://wa.example.com/webhooks/whatsapp");
    } finally {
      domain.cleanup();
    }
    const off = fakeCloud({ vm: true });
    try {
      const r = off.run();
      expect(r.code, r.stdout).toBe(0);
      expect(off.find("run", "deploy")).toEqual([]);
      expect(off.find("services", "enable")[0]).not.toContain("run.googleapis.com");
      expect(metadataOf(off.find("compute", "instances", "add-metadata", "g9-crm")[0]!)).toContain("|g9-crm-webhook-host=|g9-crm-webhook-mode=|g9-crm-public-url=|");
      expect(r.stdout).toContain("WhatsApp 웹훅: 꺼짐");
    } finally {
      off.cleanup();
    }
  });

  it("WEBHOOK_MODE=off removes the relay service and points at a left-over external IP", () => {
    const c = fakeCloud({ vm: true, relay: true, nat: "34.64.0.10", meta: { "g9-crm-webhook-mode": "cloudrun" } });
    try {
      const r = c.run({ WEBHOOK_MODE: "off" });
      expect(r.code, r.stdout).toBe(0);
      expect(c.find("run", "services", "delete", "g9-crm-wa-relay")).toHaveLength(1);
      expect(c.find("run", "deploy")).toEqual([]);
      expect(metadataOf(c.find("compute", "instances", "add-metadata", "g9-crm")[0]!)).toContain("|g9-crm-webhook-mode=|g9-crm-public-url=|");
      expect(r.stdout).toContain("외부 IP 34.64.0.10 가 남아 있습니다");
      expect(c.find("compute", "instances", "delete-access-config")).toEqual([]);
    } finally {
      c.cleanup();
    }
  });

  it("a kept relay is redeployed with the image it runs; if that redeploy fails, the running one stays and the install goes on", () => {
    const kept = fakeCloud({ vm: true, relay: true, relayImage: "docker.io/library/caddy:2.10.2-alpine", meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true });
    try {
      expect(kept.run().code).toBe(0);
      const deploy = kept.find("run", "deploy")[0]!;
      expect(deploy).toContain("docker.io/library/caddy:2.10.2-alpine");
    } finally {
      kept.cleanup();
    }
    const given = fakeCloud({ vm: true, relay: true, relayImage: "docker.io/library/caddy:2.10.2-alpine", meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true });
    try {
      expect(given.run({ RELAY_IMAGE: "asia-northeast3-docker.pkg.dev/p/r/caddy:2.11.2-alpine" }).code).toBe(0);
      expect(given.find("run", "deploy")[0]).toContain("asia-northeast3-docker.pkg.dev/p/r/caddy:2.11.2-alpine");
    } finally {
      given.cleanup();
    }
    // the template holds the image of a failed deploy (newest revision is not the ready one): back to the kit's image
    const failedLast = fakeCloud({ vm: true, relay: true, relayImage: "docker.io/library/caddy:typo", relayReady: "g9-crm-wa-relay-00001-abc", relayCreated: "g9-crm-wa-relay-00002-xyz", meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true });
    try {
      expect(failedLast.run().code).toBe(0);
      expect(failedLast.find("run", "deploy")[0]).toContain("docker.io/library/caddy:2.11.2-alpine");
    } finally {
      failedLast.cleanup();
    }
    // a relay that never served (its only revision failed) is not "running": a failed redeploy still stops the run
    const never = fakeCloud({ vm: true, relay: true, relayReady: "", relayCreated: "g9-crm-wa-relay-00001-abc", meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true, deployFail: "ERROR: (gcloud.run.deploy) toomanyrequests: You have reached your pull rate limit." });
    try {
      const r = never.run();
      expect(r.code).toBe(1);
      expect(r.stdout).not.toContain("지금 돌고 있는 판");
      expect(r.stdout).toContain("RELAY_IMAGE=");
      expect(never.find("compute", "scp")).toEqual([]);
    } finally {
      never.cleanup();
    }
    const failing = fakeCloud({ vm: true, relay: true, meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true, deployFail: "ERROR: (gcloud.run.deploy) toomanyrequests: You have reached your pull rate limit." });
    try {
      const r = failing.run();
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).toContain("지금 돌고 있는 판");
      expect(failing.find("compute", "scp").length).toBeGreaterThan(0);
      expect(metadataOf(failing.find("compute", "instances", "add-metadata", "g9-crm").at(-1)!)).toContain(`g9-crm-public-url=${RUN_URL}`);
    } finally {
      failing.cleanup();
    }
  });

  it("a failed deploy or a relay without public access stops before the CRM setup, with the hint", () => {
    const pull = fakeCloud({ deployFail: "ERROR: (gcloud.run.deploy) toomanyrequests: You have reached your pull rate limit." });
    try {
      const r = pull.run({ WEBHOOK_MODE: "cloudrun" });
      expect(r.code).toBe(1);
      expect(r.stdout).toContain("RELAY_IMAGE=");
      expect(pull.find("compute", "scp")).toEqual([]);
    } finally {
      pull.cleanup();
    }
    const policy = fakeCloud({ deployFail: "ERROR: (gcloud.run.deploy) FAILED_PRECONDITION: One or more users named in the policy do not belong to a permitted customer, perhaps due to an organization policy (constraints/iam.allowedPolicyMemberDomains)." });
    try {
      const r = policy.run({ WEBHOOK_MODE: "cloudrun" });
      expect(r.code).toBe(1);
      expect(r.stdout).toContain("WEBHOOK_HOST=<도메인>");
      expect(policy.find("compute", "scp")).toEqual([]);
    } finally {
      policy.cleanup();
    }
    const closed = fakeCloud({ noAllUsers: true });
    try {
      const r = closed.run({ WEBHOOK_MODE: "cloudrun" });
      expect(r.code).toBe(1);
      expect(r.stdout).toContain("공개 호출(allUsers → roles/run.invoker)이 없습니다");
      expect(closed.find("compute", "scp")).toEqual([]);
      expect(closed.find("compute", "instances", "add-metadata").filter((x) => metadataOf(x).includes(RUN_URL))).toEqual([]);
    } finally {
      closed.cleanup();
    }
  });
});
