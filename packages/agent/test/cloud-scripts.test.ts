/**
 * The cloud scripts and the pieces they install, checked locally without a cloud (kit 0.8.0, Telegram receive 0.9.0, the
 * ERP ledger from Google Drive and the company Telegram account over MTProto 0.10.0):
 * - cloud/*.sh, g9crm, g9mq: `bash -n`, and `shellcheck -S warning` when /usr/bin/shellcheck exists;
 * - both caddy templates: `caddy validate` (caddy 2.6.2, as on Debian 12), and the relay one served for real on a
 *   loopback port in front of three stub upstreams (bytes, signature and secret headers unchanged, body limits,
 *   /privacy and its headers, 404 everywhere else, 502 while the connect page is not running);
 * - the systemd units: which credential files each service reads (and `systemd-analyze verify` when it exists);
 * - setup_crm_vm.sh's ingest grants (the SQL between `# BEGIN ingest-grants` / `# END ingest-grants` and between
 *   `# BEGIN tg-ingest-grants` / `# END tg-ingest-grants`) on a live PostgreSQL 16 scratch cluster with every
 *   migration: crm_wa_ingest inserts into crm_wa_inbox, crm_tg_ingest into crm_tg_inbox, each reads the new id and
 *   nothing else (not the other's inbox); as root also the real ensure_database + grant_ingest, logging in with the
 *   passwords it wrote;
 * - setup_crm_vm.sh functions (G9_CRM_LIB=1): read_settings, migrate_wa_creds, write_env, install_units (the company
 *   Telegram account's unit under g9crm's lock), setup_caddy, ensure_service_user (the Telegram session commands' own
 *   account), drop_native_prebuilds (and GramJS loading without them), and (as root, stub node) the Telegram webhook
 *   registered again when the public address changed (the change kept pending across runs until a registration
 *   succeeded);
 * - g9crm functions (G9CRM_LIB=1): store_connect_result, wa_app, cred status, the Telegram status lines, the Drive
 *   folder address, the send switch; as root the real commands with a stub node, systemctl and curl: `wa connect`
 *   (result on descriptor 3, page log on the terminal), privacy, wa status / sync / subscribe, erp, `cred set telegram`
 *   (the token's bot shown before anything is saved), tg webhook / status / allow / deny / media-retry, log, status;
 *   0.10.0: erp drive / import (a private copy of a local file, capped), `cred set tg-user` (the session on descriptor 3,
 *   the account shown before the service starts, an old session replaced only after that, one run at a time, a full
 *   disk on a private tmpfs), cred clear tg-user, tg send / contacts / user - each with only the credential files it may
 *   read, the session commands as their own account (a fake runuser records it; once through the real one as nobody),
 *   and never a session, an api hash or a phone number on the terminal; 0.12.0: templates list / seed / approve / retire
 *   (the type checked and the decider's name asked before crm runs), the status lines [정형 문구] and [STUDIO] (the
 *   studio service's file), the ledger's four lines, and the merged web line - cred set web, web-approval, web-sync,
 *   studio, studio-sync, log web-posts | studio - each with only the files it needs; setup's seed_templates;
 * - bootstrap.sh against a fake gcloud: cloudrun / domain / off / keep, the Cloud Run deploy, the VM metadata, the ERP
 *   Drive reader account (g9-crm-drive) and its one binding, the summary (WhatsApp, Telegram, the ERP share address,
 *   the STUDIO and templates lines, web.env optional), and the refusals;
 * - make_kit.sh's secret patterns: what they catch (MTProto sessions and api hashes, the web secrets, MQ passwords and a
 *   saved approval key too), and no false alarm on what the kit ships.
 * Each part is skipped when its tool is missing; the root-only parts without root. All values are made up.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, chownSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MessageRepository, migrate, pgDb, type Db } from "../src/storage/index.js";
import { TelegramRepository } from "../src/storage/telegram.js";
import { templatesSummary } from "../src/messages/templates.js";
import { studioKeyFromEnv } from "../src/studio/vm-key.js";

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
// a mount namespace of a test's own (a full tmpfs for one run, gone with it) - where this machine allows one
const UNSHARE = which("unshare") && spawnSync("unshare", ["-m", "true"]).status === 0 ? which("unshare") : null;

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

/**
 * flock(1)'s exclusive lock on `file`, held by one process (bash that becomes sleep, the lock on its descriptor 9 - so
 * killing it releases the lock and leaves nothing running); resolves once held, with the function that releases it.
 */
async function holdFlock(file: string, seconds = 120): Promise<() => Promise<void>> {
  const holder = spawn("bash", ["-c", 'exec 9>>"$1" && flock 9 && echo locked && exec sleep "$2"', "holder", file, String(seconds)], { stdio: ["ignore", "pipe", "ignore"] });
  const gone = new Promise<void>((res) => holder.once("close", () => res()));
  await new Promise<void>((res, rej) => {
    holder.stdout!.on("data", (b: Buffer) => b.toString().includes("locked") && res());
    holder.once("close", () => rej(new Error("the lock holder ended before it held the lock")));
  });
  return async () => {
    holder.kill("SIGKILL");
    await gone;
  };
}

// made-up values in the shapes Meta uses
const APP_SECRET = "0123456789abcdef0123456789abcdef";
const VERIFY = "verify-token-for-tests-only";
const WABA = "200000000000002";
const PHONE = "100000000000001";
const TOKEN = "EAAtestonly0123456789abcdefghijTOKEN";
const RUN_URL = "https://g9-crm-wa-relay-123456789012.asia-northeast3.run.app";
// made-up values in the shapes Telegram uses (a bot token is <bot id>:<30-64 characters>; never "AA" after the colon)
const TG_TOKEN = "123456:TEST-not-real-0000000000000000000000000";
const TG_SECRET = "0123456789abcdef".repeat(4);
const TG_INGEST_URL = "CRM_TG_INGEST_DATABASE_URL=postgresql://crm_tg_ingest:made-up@127.0.0.1:5432/crm\n";
// made-up values in the shapes the company account's session uses (kit 0.10.0): an api id and a 32-hex api hash as
// my.telegram.org shows them, and GramJS StringSession strings ("1" + base64 of DC id, address length, address, port and
// a 256-byte auth key - here a constant, not a key), ending "-not-real"
const TG_API_ID = "1234567";
const TG_API_HASH = "abcdef0123456789abcdef0123456789";
function gramjsSession(dc: number, address: string, fill: number): string {
  const a = Buffer.from(address);
  const b = Buffer.alloc(1 + 2 + a.length + 2 + 256, fill);
  b[0] = dc;
  b.writeUInt16BE(a.length, 1);
  a.copy(b, 3);
  b.writeUInt16BE(443, 3 + a.length);
  return `1${b.toString("base64")}`;
}
// (without the base64 padding, so that the "-not-real" tail keeps them in crm's TG_SESSION_RE shape)
const TG_SESSION = `${gramjsSession(2, "149.154.167.51", 0x5a).replace(/=+$/u, "")}-not-real`;
const TG_SESSION_OLD = `${gramjsSession(4, "149.154.167.91", 0x11).replace(/=+$/u, "")}-not-real`;
const TG_USER_FILE = `TG_USER_API_ID=${TG_API_ID}\nTG_USER_API_HASH=${TG_API_HASH}\nTG_USER_SESSION=${TG_SESSION}\n`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
// a made-up Google Drive folder ID (the ERP's day-close ledger folder)
const FOLDER = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";
// kit 0.12.0: the [STUDIO] line under status while customer pages are off (studio pages - the default); kit 0.12.4: the
// installs it waits for (this kit is the CRM's part), and the photo info step and thumbnails that work meanwhile
const PAGES_OFF_LINE =
  "  고객 사진 페이지 꺼짐 — STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 전에는 공개 홍보 사이트를 덮어쓰고 자동 게시됨: 화면의 [사진 페이지 요청]은 사진 정보 · 썸네일까지만(요청은 VM 이 거절), 관리 화면에서 고객 시안은 승인 안 함 (설치 뒤 sudo g9crm studio pages on)";
// kit 0.12.11: the STUDIO 승인키 line under [STUDIO] without studio-key.env (the dedicated address's [사진 페이지 승인] uses it)
const KEY_NONE_LINE = "  STUDIO 승인키: 없음 — 전용 주소 [사진 페이지 승인]에 씀 (sudo g9crm cred set studio-key)";
// kit 0.12.4: and while they are on, what a customer page is now (its own address, the plate check, the deal-end removal)
const PAGES_ON_LINE = (days: number) =>
  `  고객 페이지: 고객 전용 주소(…/p/<번호>/) · 승인 때 번호판 · VIN 라벨 확인 · 거래 종료 + ${days}일 뒤 삭제 (sudo g9crm studio pages keep <일수>)`;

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

// the Telegram route as both templates carry it: its own exact-path handle, 1 MiB, the receiver on 8793
const TG_ROUTE = "\thandle /webhooks/telegram {\n\t\trequest_body {\n\t\t\tmax_size 1MiB\n\t\t}\n\t\treverse_proxy 127.0.0.1:8793\n\t}\n";

/** Every route object in caddy's adapted JSON (subroutes included). */
function routesOf(node: unknown): Array<{ match?: Array<{ path?: string[] }>; handle?: unknown[] }> {
  const out: Array<{ match?: Array<{ path?: string[] }>; handle?: unknown[] }> = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.handle)) out.push(o as { match?: Array<{ path?: string[] }>; handle?: unknown[] });
    Object.values(o).forEach(walk);
  };
  walk(node);
  return out;
}

/** Every handler object under a route (subroutes included). */
function handlersOf(node: unknown): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (typeof o.handler === "string") out.push(o);
    Object.values(o).forEach(walk);
  };
  walk(node);
  return out;
}

describe("caddy templates", () => {
  it("serve the same four routes, 404 elsewhere, no access log, and carry setup's marker", () => {
    for (const t of [TEMPLATE, RELAY]) {
      expect(t.startsWith("# G9 CRM")).toBe(true);
      for (const line of [
        "handle /webhooks/whatsapp {",
        "max_size 3584KiB",
        "reverse_proxy 127.0.0.1:8790",
        "handle /webhooks/telegram {",
        "max_size 1MiB",
        "reverse_proxy 127.0.0.1:8793",
        "#   /webhooks/telegram → 127.0.0.1:8793  crm tg-webhook (checks X-Telegram-Bot-Api-Secret-Token itself), body ≤ 1 MiB",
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
      expect(t.match(/reverse_proxy/gu)).toHaveLength(4);
      // KakaoTalk: its own route and port, between Telegram's and /connect/*
      expect(t).toContain("\thandle /webhooks/kakao {\n\t\trequest_body {\n\t\t\tmax_size 1MiB\n\t\t}\n\t\treverse_proxy 127.0.0.1:8795\n\t}\n");
      expect(t.indexOf("handle /webhooks/kakao {")).toBeGreaterThan(t.indexOf(TG_ROUTE));
      expect(t.indexOf("handle /webhooks/kakao {")).toBeLessThan(t.indexOf("handle /connect/* {"));
      // Telegram: one more route next to WhatsApp's, ahead of /connect/*
      expect(t).toContain(TG_ROUTE);
      expect(t.indexOf(TG_ROUTE)).toBeGreaterThan(t.indexOf("handle /webhooks/whatsapp {"));
      expect(t.indexOf(TG_ROUTE)).toBeLessThan(t.indexOf("handle /connect/* {"));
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
        // the Telegram route as caddy reads it: 1 MiB = 1048576 bytes, then the receiver on 8793
        const tg = routesOf(server).filter((r) => r.match?.some((m) => m.path?.includes("/webhooks/telegram")));
        expect(tg).toHaveLength(1);
        const handlers = handlersOf(tg[0]);
        expect(handlers.filter((h) => h.handler === "request_body").map((h) => h.max_size)).toEqual([1048576]);
        expect(handlers.filter((h) => h.handler === "reverse_proxy").map((h) => h.upstreams)).toEqual([[{ dial: "127.0.0.1:8793" }]]);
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
  const tgSeen: Seen[] = [];
  let hook: { server: Server; port: number };
  let connect: { server: Server; port: number };
  let tg: { server: Server; port: number };

  beforeAll(async () => {
    dir = tmp("g9-caddy-run-");
    mkdirSync(join(dir, "public"));
    hook = await stubServer(hookSeen, "ok-hook");
    connect = await stubServer(connectSeen, "ok-connect");
    tg = await stubServer(tgSeen, "ok-tg");
    port = await freePort();
    const conf = RELAY.replace("http://:8791 {", `http://:${port} {`)
      .replace("admin localhost:2019", "admin off")
      .replaceAll("127.0.0.1:8790", `127.0.0.1:${hook.port}`)
      .replaceAll("127.0.0.1:8792", `127.0.0.1:${connect.port}`)
      .replaceAll("127.0.0.1:8793", `127.0.0.1:${tg.port}`)
      .replaceAll("/srv/g9-crm/public", join(dir, "public"));
    const directives = conf.split("\n").filter((l) => !l.startsWith("#")).join("\n");
    expect(directives).not.toMatch(/:8791|:8790|:8792|:8793|\/srv\/g9-crm|localhost:2019/u);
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
    tg?.server.close();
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

  it("passes a Telegram webhook POST through unchanged to its own receiver: bytes, the secret header, content type", async () => {
    const hooks = hookSeen.length;
    const body = Buffer.from(JSON.stringify({ update_id: 900000001, business_message: { message_id: 7, date: 1760000000, chat: { id: 7000000001, type: "private" }, text: "made-up" } }));
    const r = await raw(port, "POST", "/webhooks/telegram", body, { "content-type": "application/json", "x-telegram-bot-api-secret-token": TG_SECRET });
    expect([r.status, r.body]).toEqual([200, "ok-tg"]);
    const got = tgSeen.at(-1)!;
    expect([got.method, got.url]).toEqual(["POST", "/webhooks/telegram"]);
    expect(got.body.equals(body)).toBe(true);
    expect(got.headers["x-telegram-bot-api-secret-token"]).toBe(TG_SECRET);
    expect(got.headers["content-type"]).toBe("application/json");
    // a request without the header reaches the receiver too: the receiver, not caddy, answers 401
    await raw(port, "POST", "/webhooks/telegram", body, { "content-type": "application/json" });
    expect(tgSeen.at(-1)!.headers["x-telegram-bot-api-secret-token"]).toBeUndefined();
    expect(hookSeen.length).toBe(hooks);
  });

  it("keeps a Telegram body over 1 MiB from the receiver, and takes one of exactly 1 MiB", async () => {
    const before = tgSeen.length;
    const big = await raw(port, "POST", "/webhooks/telegram", Buffer.alloc(1024 * 1024 + 1, 0x20), { "content-type": "application/json", "x-telegram-bot-api-secret-token": TG_SECRET });
    expect(big.status).toBeGreaterThanOrEqual(400);
    expect(tgSeen.length).toBe(before); // the upstream never saw a complete request
    const ok = await raw(port, "POST", "/webhooks/telegram", Buffer.alloc(1024 * 1024, 0x20), { "content-type": "application/json", "x-telegram-bot-api-secret-token": TG_SECRET });
    expect(ok.status).toBe(200);
    expect(tgSeen.at(-1)!.body.length).toBe(1024 * 1024);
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
    const tgs = tgSeen.length;
    for (const path of ["/", "/privacy.html", "/privacy/", "/public/privacy.html", "/secret.env", "/../secret.env", "/%2e%2e/secret.env", "/webhooks/whatsapp/x", "/webhooks/telegram/x", "/webhooks/telegram/", "/webhooks/telegramx", "/webhooks", "/connect", "/admin", "/.creds/db.env"]) {
      const r = await raw(port, "GET", path);
      expect([path, r.status]).toEqual([path, 404]);
      expect(r.body).not.toContain("not-served");
    }
    const post = await raw(port, "POST", "/webhooks/telegram/x", Buffer.from("{}"), { "content-type": "application/json", "x-telegram-bot-api-secret-token": TG_SECRET });
    expect(post.status).toBe(404);
    expect([hookSeen.length, connectSeen.length, tgSeen.length]).toEqual([hooks, connects, tgs]);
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

  it("KakaoTalk webhook: the secret and its own insert-only role on 127.0.0.1:8795; no db.env, no API key", () => {
    const u = unit("g9-crm-kakao-webhook.service");
    expect(values(u, "Description")).toEqual(["G9 CRM KakaoTalk webhook (127.0.0.1:8795, behind caddy)"]);
    expect(values(u, "ConditionPathExists")).toEqual(["/srv/g9-crm/.creds/kakao-hook.env", "/srv/g9-crm/.creds/kakao-ingest-db.env"]);
    expect(values(u, "EnvironmentFile")).toEqual(["/etc/g9-crm/crm.env", "/srv/g9-crm/.creds/kakao-ingest-db.env", "/srv/g9-crm/.creds/kakao-hook.env"]);
    expect(values(u, "ExecStart")).toEqual(["/opt/node/bin/node /srv/g9-crm/app/packages/agent/dist/cli.js kakao-webhook --host 127.0.0.1 --port 8795"]);
    expect(values(u, "DynamicUser")).toEqual(["yes"]);
  });

  it("Telegram webhook: the secret and its own insert-only role on 127.0.0.1:8793; no db.env, no bot token", () => {
    const u = unit("g9-crm-tg-webhook.service");
    expect(values(u, "Description")).toEqual(["G9 CRM Telegram webhook (127.0.0.1:8793, behind caddy)"]);
    expect(values(u, "ConditionPathExists")).toEqual(["/srv/g9-crm/.creds/tg-hook.env", "/srv/g9-crm/.creds/tg-ingest-db.env"]);
    expect(values(u, "EnvironmentFile")).toEqual(["/etc/g9-crm/crm.env", "/srv/g9-crm/.creds/tg-ingest-db.env", "/srv/g9-crm/.creds/tg-hook.env"]);
    expect(values(u, "ExecStart")).toEqual(["/opt/node/bin/node /srv/g9-crm/app/packages/agent/dist/cli.js tg-webhook --host 127.0.0.1 --port 8793"]);
    // started like the WhatsApp webhook (network, PostgreSQL) and on at boot once enabled
    const wa = unit("g9-crm-wa-webhook.service");
    for (const k of ["After", "Wants", "WantedBy", "Restart", "RestartSec", "TimeoutStopSec", "WorkingDirectory"]) expect([k, values(u, k)]).toEqual([k, values(wa, k)]);
  });

  it("Telegram worker: the bot token only (no webhook secret, no ingest role), as g9crm, with its status file under /run", () => {
    const u = unit("g9-crm-tg-worker.service");
    expect(values(u, "ConditionPathExists")).toEqual(["/srv/g9-crm/.creds/tg-token.env"]);
    expect(values(u, "EnvironmentFile")).toEqual(["/etc/g9-crm/crm.env", "-/srv/g9-crm/.creds/db.env", "-/srv/g9-crm/.creds/anthropic.env", "/srv/g9-crm/.creds/tg-token.env"]);
    expect([values(u, "User"), values(u, "Group")]).toEqual([["g9crm"], ["g9crm"]]);
    expect(values(u, "RuntimeDirectory")).toEqual(["g9-crm-tg-worker"]);
    expect(values(u, "RuntimeDirectoryMode")).toEqual(["0755"]);
    expect(values(u, "Environment")).toEqual(["CRM_TG_STATUS_FILE=/run/g9-crm-tg-worker/status.json"]);
    expect(values(u, "ExecStart")).toEqual(["/opt/node/bin/node /srv/g9-crm/app/packages/agent/dist/cli.js tg-worker --interval 5"]);
    const wa = unit("g9-crm-wa-worker.service");
    for (const k of ["After", "Wants", "WantedBy", "Restart", "RestartSec", "TimeoutStopSec", "WorkingDirectory"]) expect([k, values(u, k)]).toEqual([k, values(wa, k)]);
  });

  it("Telegram company account (MTProto): its own uid, the database, the session file and the optional send switch - nothing else; outbound network, 30 s between restarts", () => {
    const u = unit("g9-crm-tg-user.service");
    expect(values(u, "ConditionPathExists")).toEqual(["/srv/g9-crm/.creds/tg-user.env"]);
    // tg-send.env after crm.env: its TG_SEND_ENABLED wins over the false the setup writes into crm.env
    expect(values(u, "EnvironmentFile")).toEqual(["/etc/g9-crm/crm.env", "/srv/g9-crm/.creds/db.env", "/srv/g9-crm/.creds/tg-user.env", "-/etc/g9-crm/tg-send.env"]);
    expect([values(u, "DynamicUser"), values(u, "User"), values(u, "Group")]).toEqual([["yes"], [], []]);
    expect(values(u, "ExecStart")).toEqual(["/opt/node/bin/node /srv/g9-crm/app/packages/agent/dist/cli.js tg-user --interval 5"]);
    expect([values(u, "Restart"), values(u, "RestartSec")]).toEqual([["on-failure"], ["30"]]);
    // a bad setting (crm exits 2) is no reason to restart every 30 s
    expect(values(u, "RestartPreventExitStatus")).toEqual(["2"]);
    expect(values(u, "RestrictAddressFamilies")).toEqual(["AF_INET AF_INET6 AF_UNIX"]);
    // its status goes to the database: no runtime directory, no status file
    expect([values(u, "RuntimeDirectory"), values(u, "Environment")]).toEqual([[], []]);
    const worker = unit("g9-crm-tg-worker.service");
    for (const k of ["After", "Wants", "WantedBy", "WorkingDirectory"]) expect([k, values(u, k)]).toEqual([k, values(worker, k)]);
    // a send in flight ends before SIGKILL (the service caps one send well under 90 s) - not the worker's 30 s
    expect([values(u, "TimeoutStopSec"), values(worker, "TimeoutStopSec")]).toEqual([["120"], ["30"]]);
    // GramJS reaches Telegram on TCP 80, and on 443 once it has switched data centre
    expect(u).toContain("(outbound TCP 80 - and 443 once GramJS has switched data centre");
  });

  it("the settings the setup keeps: the bridge loads erp.env, tg-send.env and studio-pages.env, the admin screen tg-send.env and studio-pages.env - optional, right after crm.env", () => {
    expect(values(unit("g9-crm-sync.service"), "EnvironmentFile")).toEqual([
      "/etc/g9-crm/crm.env",
      "-/etc/g9-crm/erp.env",
      "-/etc/g9-crm/erp-auto.env", // kit 0.12.9: sudo g9crm erp auto on|off
      "-/etc/g9-crm/auto-search.env", // kit 0.12.10: sudo g9crm search auto on|off
      "-/etc/g9-crm/tg-send.env",
      "-/etc/g9-crm/send-delay.env", // kit 0.12.11: sudo g9crm tg send delay <초>
      "-/etc/g9-crm/studio-pages.env",
      "-/srv/g9-crm/.creds/db.env",
      "-/srv/g9-crm/.creds/mq.env",
    ]);
    // the admin screen's 웹 시안 page: MQ /studio (requests) and the web functions + secret (crmApproveDraft); the
    // customer pages switch (kit 0.12.0: a customer's draft is approved only while it is on)
    expect(values(unit("g9-crm-admin.service"), "EnvironmentFile")).toEqual([
      "/etc/g9-crm/crm.env",
      "-/etc/g9-crm/tg-send.env",
      "-/etc/g9-crm/send-delay.env", // kit 0.12.11: the admin page's approvals wait the same cancel window
      "-/etc/g9-crm/studio-pages.env",
      "-/srv/g9-crm/.creds/db.env",
      "-/srv/g9-crm/.creds/anthropic.env",
      "-/srv/g9-crm/.creds/mq.env",
      "-/srv/g9-crm/.creds/web.env",
    ]);
    expect(values(unit("g9-crm-web-posts.service"), "EnvironmentFile")).toEqual(["/etc/g9-crm/crm.env", "-/srv/g9-crm/.creds/db.env", "-/srv/g9-crm/.creds/web.env"]);
    // kit 0.12.4: the studio service takes customer pages down at the deal's end (crmRemovePage: web.env) after the keep
    // days (studio-pages.env STUDIO_PAGE_KEEP_DAYS)
    // kit 0.12.11: and the STUDIO 승인키 (cred set studio-key) - this unit only, on its own uid
    expect(values(unit("g9-crm-studio.service"), "EnvironmentFile")).toEqual([
      "/etc/g9-crm/crm.env",
      "-/etc/g9-crm/studio-pages.env",
      "-/srv/g9-crm/.creds/db.env",
      "-/srv/g9-crm/.creds/mq.env",
      "-/srv/g9-crm/.creds/web.env",
      "-/srv/g9-crm/.creds/studio-key.env",
    ]);
  });

  it("every unit has the hardening block and reads neither the old wa.env nor a token file it does not need; each webhook and the company account have their own uid", () => {
    expect(UNIT_FILES.sort()).toEqual([
      "g9-crm-admin.service",
      "g9-crm-kakao-webhook.service",
      "g9-crm-stage.service",
      "g9-crm-studio.service",
      "g9-crm-sync.service",
      "g9-crm-tg-user.service",
      "g9-crm-tg-webhook.service",
      "g9-crm-tg-worker.service",
      "g9-crm-wa-webhook.service",
      "g9-crm-wa-worker.service",
      "g9-crm-web-posts.service",
    ]);
    const hardening = unit("g9-crm-wa-webhook.service").split("\n").filter((l) => /^(NoNewPrivileges|Protect|Private|Restrict|LockPersonality|CapabilityBoundingSet|SystemCallArchitectures|UMask)/u.test(l));
    expect(hardening).toHaveLength(19);
    for (const f of UNIT_FILES) {
      const u = unit(f);
      if (f === "g9-crm-wa-webhook.service" || f === "g9-crm-tg-webhook.service" || f === "g9-crm-kakao-webhook.service" || f === "g9-crm-tg-user.service" || f === "g9-crm-studio.service") {
        // the internet-facing processes must not share g9crm's uid (they could read the other services' environ), nor
        // the one holding the company Telegram account's session or (kit 0.12.11) the STUDIO 승인키 (the others could read it)
        expect(values(u, "DynamicUser")).toEqual(["yes"]);
        expect(values(u, "User")).toEqual([]);
        expect(values(u, "Group")).toEqual([]);
      } else {
        expect(values(u, "DynamicUser")).toEqual([]);
        expect(values(u, "User")).toEqual(["g9crm"]);
      }
      for (const line of ["NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "CapabilityBoundingSet=", "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX", "UMask=0077"]) {
        expect(u.split("\n")).toContain(line);
      }
      for (const line of hardening) expect([f, u.split("\n")]).toEqual([f, expect.arrayContaining([line])]);
      expect(u).not.toMatch(/wa\.env|wa-token\.env/u);
      // the Telegram files: the bot token in the Telegram worker only, the secret and the ingest role in its webhook only
      const files = [...values(u, "EnvironmentFile"), ...values(u, "ConditionPathExists")].map((p) => p.replace(/^-/u, "").split("/").at(-1));
      expect([f, files.includes("tg-token.env")]).toEqual([f, f === "g9-crm-tg-worker.service"]);
      expect([f, files.includes("tg-hook.env")]).toEqual([f, f === "g9-crm-tg-webhook.service"]);
      expect([f, files.includes("tg-ingest-db.env")]).toEqual([f, f === "g9-crm-tg-webhook.service"]);
      expect([f, files.includes("kakao-hook.env")]).toEqual([f, f === "g9-crm-kakao-webhook.service"]);
      expect([f, files.includes("kakao-ingest-db.env")]).toEqual([f, f === "g9-crm-kakao-webhook.service"]);
      expect([f, files.includes("ingest-db.env")]).toEqual([f, f === "g9-crm-wa-webhook.service"]);
      expect([f, files.includes("db.env")]).toEqual([f, !f.includes("webhook")]);
      expect([f, /\btg-token\.env\b/u.test(u)]).toEqual([f, f === "g9-crm-tg-worker.service"]);
      // the company account's session in its own service only; the kept settings where they are used: the ERP folder
      // in the bridge, the send switch in what drafts, approves (bridge, admin) and sends (the account's service)
      expect([f, files.includes("tg-user.env")]).toEqual([f, f === "g9-crm-tg-user.service"]);
      expect([f, /\btg-user\.env\b/u.test(u)]).toEqual([f, f === "g9-crm-tg-user.service"]);
      expect([f, files.includes("erp.env")]).toEqual([f, f === "g9-crm-sync.service"]);
      expect([f, files.includes("tg-send.env")]).toEqual([f, ["g9-crm-sync.service", "g9-crm-admin.service", "g9-crm-tg-user.service"].includes(f)]);
      // kit 0.12.11: the cancel window where Telegram sends are approved (bridge, admin) - the sender reads next_send_at
      expect([f, files.includes("send-delay.env")]).toEqual([f, ["g9-crm-sync.service", "g9-crm-admin.service"].includes(f)]);
      // the customer pages switch where requests are taken (bridge) and drafts approved (admin) - kit 0.12.0; the keep
      // days where pages are taken down (studio) - kit 0.12.4
      expect([f, files.includes("studio-pages.env")]).toEqual([f, ["g9-crm-sync.service", "g9-crm-admin.service", "g9-crm-studio.service"].includes(f)]);
      // the web functions secret where drafts are approved (admin), posts handed on (web-posts) and pages taken down (studio)
      expect([f, files.includes("web.env")]).toEqual([f, ["g9-crm-admin.service", "g9-crm-web-posts.service", "g9-crm-studio.service"].includes(f)]);
      // kit 0.12.11: the STUDIO 승인키 in the studio service only - never the sync service (the web API) or the admin screen
      expect([f, files.includes("studio-key.env")]).toEqual([f, f === "g9-crm-studio.service"]);
      expect([f, /\bstudio-key\.env\b/u.test(u)]).toEqual([f, f === "g9-crm-studio.service"]);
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

/** The SQL setup_crm_vm.sh runs for one webhook role after every migration (lines strictly between the markers). */
function grantsSql(name: "ingest-grants" | "tg-ingest-grants" | "kakao-ingest-grants"): string {
  const lines = readFileSync(SETUP, "utf8").split("\n");
  const a = lines.indexOf(`# BEGIN ${name}`);
  const b = lines.indexOf(`# END ${name}`);
  expect(a).toBeGreaterThan(0);
  expect(b).toBeGreaterThan(a);
  expect(lines.indexOf(`# BEGIN ${name}`, a + 1)).toBe(-1);
  const sql = lines.slice(a + 1, b).join("\n");
  expect(sql).not.toMatch(/^#/mu);
  expect(sql.trim().split("\n")[0]).toBe("BEGIN;");
  expect(sql.trim().split("\n").at(-1)).toBe("COMMIT;");
  return sql;
}
const ingestGrantsSql = () => grantsSql("ingest-grants");
const tgGrantsSql = () => grantsSql("tg-ingest-grants");

describe("setup_crm_vm.sh: the KakaoTalk webhook role", () => {
  it("may insert into crm_kakao_inbox and read back the id, nothing else", () => {
    const sql = grantsSql("kakao-ingest-grants");
    const grants = sql.split("\n").filter((l) => l.startsWith("GRANT "));
    expect(grants).toEqual([
      "GRANT CONNECT ON DATABASE crm TO crm_kakao_ingest;",
      "GRANT USAGE ON SCHEMA public TO crm_kakao_ingest;",
      "GRANT INSERT ON TABLE crm_kakao_inbox TO crm_kakao_ingest;",
      "GRANT SELECT (id) ON TABLE crm_kakao_inbox TO crm_kakao_ingest;",
      "GRANT USAGE ON SEQUENCE crm_kakao_inbox_id_seq TO crm_kakao_ingest;",
    ]);
    expect(sql).toContain("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM crm_kakao_ingest;");
    expect(sql).not.toMatch(/crm_(wa|tg)_/u);
  });
});

// the ingest role's insert, exactly as the Telegram webhook sends it: no conflict target (the role cannot read update_id)
const TG_INSERT = "INSERT INTO crm_tg_inbox (update_id, raw) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id::text AS id";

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

  /**
   * The production layout, once for the tests below: role crm owns database crm (no superuser), the superuser created
   * pgvector, every migration (010_telegram among them), then both grant blocks - twice, as every setup run applies them.
   */
  let prepared: Promise<Db> | null = null;
  const prepare = () =>
    (prepared ??= (async () => {
      const admin = sock("crm_test", "postgres");
      for (const stmt of ["CREATE ROLE crm LOGIN NOSUPERUSER", "CREATE ROLE crm_wa_ingest LOGIN NOSUPERUSER", "CREATE ROLE crm_tg_ingest LOGIN NOSUPERUSER", "CREATE DATABASE crm OWNER crm", "REVOKE ALL ON DATABASE crm FROM PUBLIC"]) await admin.exec(stmt);
      const superCrm = sock("crm_test", "crm");
      await superCrm.exec("CREATE EXTENSION IF NOT EXISTS vector");
      const crm = sock("crm", "crm");
      await migrate(crm);
      for (let i = 0; i < 2; i++) {
        await superCrm.exec(ingestGrantsSql());
        await superCrm.exec(tgGrantsSql());
      }
      return superCrm;
    })());

  it("crm_wa_ingest inserts into crm_wa_inbox and reads the new id - nothing else (the extracted SQL, run twice)", async () => {
    const sql = ingestGrantsSql();
    const superCrm = await prepare();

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
    // nor the Telegram inbox (the REVOKE ALL of its own block covers tables added later, crm_tg_inbox among them)
    await denied(ingest, "SELECT id FROM crm_tg_inbox");
    await expect(ingest.query(TG_INSERT, ["1", Buffer.from("{}")])).rejects.toThrow(/permission denied/u);
    // a grant someone added by hand is taken back by the next setup run
    await superCrm.exec("GRANT SELECT ON crm_customers TO crm_wa_ingest");
    expect((await ingest.query("SELECT count(*) FROM crm_customers")).rows).toHaveLength(1);
    await superCrm.exec(sql);
    await denied(ingest, "SELECT 1 FROM crm_customers");
  }, 60_000);

  it("crm_tg_ingest inserts into crm_tg_inbox (deduped on update_id) and reads the new id - nothing else, not the WhatsApp inbox", async () => {
    const sql = tgGrantsSql();
    expect(sql).toContain("GRANT INSERT ON TABLE crm_tg_inbox TO crm_tg_ingest;");
    const superCrm = await prepare();
    const ingest = sock("crm_tg_ingest", "crm");
    const body = Buffer.from(JSON.stringify({ update_id: 900000001, business_message: { message_id: 1, date: 1760000000, chat: { id: 7000000001, type: "private" } } }));
    const first = await ingest.query<{ id: string }>(TG_INSERT, ["900000001", body]);
    expect(first.rows).toHaveLength(1);
    expect(first.rows[0]!.id).toMatch(/^[0-9]+$/u);
    // Telegram redelivers an update with the same update_id (bytes may differ): nothing new, no error, no id
    expect((await ingest.query(TG_INSERT, ["900000001", body])).rows).toEqual([]);
    expect((await ingest.query(TG_INSERT, ["900000001", Buffer.from("{\"update_id\":900000001}")])).rows).toEqual([]);
    expect((await ingest.query(TG_INSERT, ["900000002", body])).rows).toHaveLength(1);
    expect((await ingest.query("SELECT id FROM crm_tg_inbox")).rows).toHaveLength(2);
    // the webhook's own repository call works with exactly these grants
    const repo = new TelegramRepository(ingest);
    expect(await repo.insertTgInbox(900000004, body)).toEqual({ id: expect.stringMatching(/^[0-9]+$/u), inserted: true });
    expect(await repo.insertTgInbox(900000004, body)).toEqual({ id: null, inserted: false });
    // the stored bytes are the posted ones (read back by the owner role)
    const raw = await superCrm.query<{ raw: Buffer }>("SELECT raw FROM crm_tg_inbox WHERE update_id = 900000001");
    expect(raw.rows[0]!.raw.equals(body)).toBe(true);

    await denied(ingest, "SELECT raw FROM crm_tg_inbox");
    await denied(ingest, "SELECT update_id FROM crm_tg_inbox");
    await denied(ingest, "SELECT * FROM crm_tg_inbox");
    await denied(ingest, "UPDATE crm_tg_inbox SET attempts = attempts + 1");
    await denied(ingest, "DELETE FROM crm_tg_inbox");
    await denied(ingest, "SELECT 1 FROM crm_customers");
    await denied(ingest, "SELECT 1 FROM crm_messages");
    await denied(ingest, "INSERT INTO crm_messages (message_id, channel, external_id, direction, source, type, sent_at) VALUES ('m1', 'telegram', 'x', 'in', 'live', 'text', now())");
    await denied(ingest, "SELECT 1 FROM crm_tg_connections");
    await denied(ingest, "SELECT 1 FROM crm_tg_owners");
    await denied(ingest, "SELECT 1 FROM crm_tg_contacts");
    await denied(ingest, "SELECT 1 FROM crm_tg_media");
    await denied(ingest, "CREATE TABLE crm_tg_ingest_probe (a int)");
    // nor the WhatsApp inbox
    await denied(ingest, "SELECT id FROM crm_wa_inbox");
    await expect(new MessageRepository(ingest).insertInbox(Buffer.from("{\"object\":\"whatsapp_business_account\",\"entry\":[{\"id\":\"9\"}]}"))).rejects.toThrow(/permission denied/u);
    // a grant someone added by hand is taken back by the next setup run
    await superCrm.exec("GRANT SELECT ON crm_tg_inbox TO crm_tg_ingest");
    expect((await ingest.query("SELECT raw FROM crm_tg_inbox")).rows).toHaveLength(3);
    await superCrm.exec(sql);
    await denied(ingest, "SELECT raw FROM crm_tg_inbox");
    expect((await ingest.query(TG_INSERT, ["900000003", body])).rows).toHaveLength(1);
  }, 60_000);

  it.skipIf(!isRoot)("setup's ensure_database writes the three URL files (0600) and grant_ingest applies both blocks - logins use those passwords", async () => {
    const root = tmp("g9-crm-root-");
    try {
      const env = { G9_CRM_LIB: "1", CRM_ROOT: root, PSQL_ADMIN: `${join(PG_BIN, "psql")} -h ${dir} -p ${port} -U crm_test`, PG_HOST: "127.0.0.1", PG_PORT: String(port) };
      const run = (fn: string) => bash(`set -euo pipefail; source "$SETUP"; ${fn}`, { ...env, SETUP });
      const files = ["db.env", "ingest-db.env", "tg-ingest-db.env"];
      const read = () => files.map((f) => readFileSync(join(root, ".creds", f), "utf8"));
      const r1 = run("ensure_database");
      expect(r1.stderr).toBe("");
      expect(r1.code).toBe(0);
      const [dbEnv, ingestEnv, tgEnv] = read() as [string, string, string];
      expect(dbEnv).toMatch(new RegExp(`^CRM_DATABASE_URL=postgresql://crm:[0-9a-f]{48}@127\\.0\\.0\\.1:${port}/crm\\n$`, "u"));
      expect(ingestEnv).toMatch(new RegExp(`^CRM_WA_INGEST_DATABASE_URL=postgresql://crm_wa_ingest:[0-9a-f]{48}@127\\.0\\.0\\.1:${port}/crm\\n$`, "u"));
      expect(tgEnv).toMatch(new RegExp(`^CRM_TG_INGEST_DATABASE_URL=postgresql://crm_tg_ingest:[0-9a-f]{48}@127\\.0\\.0\\.1:${port}/crm\\n$`, "u"));
      expect([mode(join(root, ".creds")), ...files.map((f) => mode(join(root, ".creds", f)))]).toEqual([0o700, 0o600, 0o600, 0o600]);
      const passwords = [dbEnv, ingestEnv, tgEnv].map((e) => e.split(":")[2]!.split("@")[0]!);
      expect(new Set(passwords).size).toBe(3);
      for (const pw of passwords) expect(r1.stdout + r1.stderr).not.toContain(pw);
      // a second run keeps every password
      expect(run("ensure_database").code).toBe(0);
      expect(read()).toEqual([dbEnv, ingestEnv, tgEnv]);
      // as setup does: migrate as crm (over TCP with scram - the written password works), then the grants
      const crmUrl = dbEnv.trim().slice("CRM_DATABASE_URL=".length);
      const ingestUrl = ingestEnv.trim().slice("CRM_WA_INGEST_DATABASE_URL=".length);
      const tgUrl = tgEnv.trim().slice("CRM_TG_INGEST_DATABASE_URL=".length);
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
      await denied(ingest, "SELECT id FROM crm_tg_inbox");
      const tg = pgDb(tgUrl, { max: 1 });
      opened.push(tg);
      expect((await tg.query<{ u: string }>("SELECT current_user AS u")).rows[0]!.u).toBe("crm_tg_ingest");
      expect((await tg.query(TG_INSERT, ["910000001", Buffer.from("{\"update_id\":910000001,\"business_connection\":{}}")])).rows).toHaveLength(1);
      await denied(tg, "SELECT raw FROM crm_tg_inbox");
      await denied(tg, "SELECT id FROM crm_wa_inbox");
      for (const url of [ingestUrl, tgUrl]) {
        const wrong = pgDb(url.replace(/:[0-9a-f]{48}@/u, `:${"0".repeat(48)}@`), { max: 1 });
        opened.push(wrong);
        await expect(wrong.query("SELECT 1")).rejects.toThrow(/password authentication failed/u);
      }
      const roles = await crm.query<{ rolname: string; rolsuper: boolean; rolcreatedb: boolean; rolcreaterole: boolean; rolreplication: boolean; rolbypassrls: boolean; rolconnlimit: number }>(
        "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolconnlimit FROM pg_roles WHERE rolname IN ('crm', 'crm_wa_ingest', 'crm_tg_ingest') ORDER BY rolname",
      );
      expect(roles.rows).toEqual([
        { rolname: "crm", rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, rolconnlimit: -1 },
        { rolname: "crm_tg_ingest", rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, rolconnlimit: 16 },
        { rolname: "crm_wa_ingest", rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, rolconnlimit: 16 },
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
    for (const url of ["http://g9.run.app", `${RUN_URL}/`, `${RUN_URL}/webhooks`, "https://G9.run.app", `${RUN_URL}?x=1`, "https://user@g9.run.app", "https://g9.run.app:1", `${RUN_URL}\nWA_SEND_ENABLED=true`, `${RUN_URL}\nTG_SEND_ENABLED=true`, "https://g9 .run.app", "g9.run.app"]) {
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
      expect(env).toContain("TG_SEND_ENABLED=false");
      expect(env.filter((l) => /^(WA|TG)_SEND_ENABLED=/u.test(l))).toEqual(["WA_SEND_ENABLED=false", "TG_SEND_ENABLED=false"]);
      expect(mode(join(etc, "crm.env"))).toBe(0o644);
      expect(setupLib("read_settings; write_env", { ETC_DIR: etc }).code).toBe(0);
      const off = readFileSync(join(etc, "crm.env"), "utf8").split("\n");
      expect(off).toContain("CRM_WEBHOOK_MODE=");
      expect(off).toContain("CRM_PUBLIC_URL=");
    } finally {
      rmSync(etc, { recursive: true, force: true });
    }
  });

  it.skipIf(!isRoot)("setup keeps the operator's settings: erp.env and tg-send.env stay as they were run after run (crm.env alone is rewritten - its TG_SEND_ENABLED=false, which tg-send.env overrides)", () => {
    const root = tmp("g9-keep-");
    try {
      const etc = join(root, "etc");
      const env = { ETC_DIR: etc, CRM_ROOT: join(root, "srv"), UNIT_DIR: join(root, "units"), BIN_DIR: join(root, "bin"), G9_NO_SYSTEMD: "1", CRM_BUCKET: "g9-crm-data-test" };
      for (const d of [etc, env.CRM_ROOT, env.UNIT_DIR, env.BIN_DIR]) mkdirSync(d);
      const erp = "# G9 CRM — ERP 마감 원장 폴더(Google Drive), written by sudo g9crm erp drive (setup keeps it)\nERP_DRIVE_FOLDER=1AbCdEfGhIjKlMnOpQrStUvWxYz012345\n";
      const send = "TG_SEND_ENABLED=true\n";
      writeFileSync(join(etc, "erp.env"), erp, { mode: 0o644 });
      writeFileSync(join(etc, "tg-send.env"), send, { mode: 0o644 });
      for (let i = 0; i < 2; i++) {
        const r = setupLib("read_settings; write_env; install_units", env);
        expect([r.code, r.stderr]).toEqual([0, ""]);
      }
      expect([readFileSync(join(etc, "erp.env"), "utf8"), mode(join(etc, "erp.env"))]).toEqual([erp, 0o644]);
      expect([readFileSync(join(etc, "tg-send.env"), "utf8"), mode(join(etc, "tg-send.env"))]).toEqual([send, 0o644]);
      expect(readFileSync(join(etc, "crm.env"), "utf8")).toContain("\nTG_SEND_ENABLED=false\n");
      expect(readdirSync(etc).sort()).toEqual(["crm.env", "erp.env", "tg-send.env"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("install_units installs all eleven units and turns each service on only with its credential files (Telegram: secret + ingest role, token; the company account: its session, made root-only 0600 - last; web posts: web.env with its switch on - a web.env without it stays on after a 0.11.x install only; web drafts: mq.env; message stages: the Claude key)", () => {
    const root = tmp("g9-install-units-");
    try {
      const bin = join(root, "bin");
      const creds = join(root, "srv/.creds");
      for (const d of [bin, creds, join(root, "units"), join(root, "usr-bin")]) mkdirSync(d, { recursive: true });
      writeFileSync(join(bin, "systemctl"), `#!/bin/bash\nprintf '%s\\n' "$*" >> ${join(root, "systemctl.log")}\n`);
      chmodSync(join(bin, "systemctl"), 0o755);
      const env = { CRM_ROOT: join(root, "srv"), UNIT_DIR: join(root, "units"), BIN_DIR: join(root, "usr-bin"), PATH: `${bin}:${process.env.PATH}` };
      const install = () => {
        rmSync(join(root, "systemctl.log"), { force: true });
        const r = setupLib("install_units", env);
        expect([r.code, r.stderr]).toEqual([0, ""]);
        return readFileSync(join(root, "systemctl.log"), "utf8").trim().split("\n");
      };
      const base = ["daemon-reload", "enable g9-crm-admin g9-crm-sync", "restart g9-crm-admin g9-crm-sync"];
      const on = (u: string) => [`enable ${u}`, `restart ${u}`];
      const off = (u: string) => [`disable --now ${u}`];
      // the web line's services (web.env · mq.env) come before the company account, which may wait for a lock
      const webOff = [...off("g9-crm-web-posts"), ...off("g9-crm-studio"), ...off("g9-crm-stage")];
      // a fresh install: nothing but admin and sync
      expect(install()).toEqual([...base, ...off("g9-crm-wa-webhook"), ...off("g9-crm-wa-worker"), ...off("g9-crm-tg-webhook"), ...off("g9-crm-kakao-webhook"), ...off("g9-crm-tg-worker"), ...webOff, ...off("g9-crm-tg-user")]);
      expect(readdirSync(join(root, "units")).sort()).toEqual(UNIT_FILES.slice().sort());
      for (const f of UNIT_FILES) expect(readFileSync(join(root, "units", f), "utf8")).toBe(unit(f));
      expect(readFileSync(join(root, "usr-bin/g9crm"), "utf8")).toBe(readFileSync(G9CRM, "utf8"));
      // the Telegram secret alone (no ingest role yet: an old install): the webhook stays off; an empty token file too
      writeFileSync(join(creds, "tg-hook.env"), `TG_WEBHOOK_SECRET=${TG_SECRET}\n`);
      writeFileSync(join(creds, "tg-token.env"), "");
      expect(install().slice(-7)).toEqual([...off("g9-crm-tg-webhook"), ...off("g9-crm-kakao-webhook"), ...off("g9-crm-tg-worker"), ...webOff, ...off("g9-crm-tg-user")]);
      // with the role and the token: both on; the WhatsApp services are not touched by the Telegram files
      writeFileSync(join(creds, "tg-ingest-db.env"), TG_INGEST_URL);
      writeFileSync(join(creds, "tg-token.env"), `TG_BOT_TOKEN=${TG_TOKEN}\n`);
      expect(install()).toEqual([...base, ...off("g9-crm-wa-webhook"), ...off("g9-crm-wa-worker"), ...on("g9-crm-tg-webhook"), ...off("g9-crm-kakao-webhook"), ...on("g9-crm-tg-worker"), ...webOff, ...off("g9-crm-tg-user")]);
      // the token without the secret: the worker only
      rmSync(join(creds, "tg-hook.env"));
      expect(install().slice(-8)).toEqual([...off("g9-crm-tg-webhook"), ...off("g9-crm-kakao-webhook"), ...on("g9-crm-tg-worker"), ...webOff, ...off("g9-crm-tg-user")]);
      // the company account's session (cred set tg-user): an empty file is none; a real one turns its service on (a
      // restart: the old process stops before the new one starts) and is made root-only 0600 whatever wrote it - like
      // every credential file; the bot's services do not depend on it
      writeFileSync(join(creds, "tg-user.env"), "");
      expect(install().slice(-1)).toEqual(off("g9-crm-tg-user"));
      writeFileSync(join(creds, "tg-user.env"), TG_USER_FILE);
      chmodSync(join(creds, "tg-user.env"), 0o644);
      chmodSync(join(creds, "tg-token.env"), 0o640);
      expect(install()).toEqual([...base, ...off("g9-crm-wa-webhook"), ...off("g9-crm-wa-worker"), ...off("g9-crm-tg-webhook"), ...off("g9-crm-kakao-webhook"), ...on("g9-crm-tg-worker"), ...webOff, ...on("g9-crm-tg-user")]);
      for (const f of ["tg-user.env", "tg-token.env", "tg-ingest-db.env"]) expect([f, mode(join(creds, f)), statSync(join(creds, f)).uid]).toEqual([f, 0o600, userInfo().uid]);
      expect(readFileSync(join(creds, "tg-user.env"), "utf8")).toBe(TG_USER_FILE);
      rmSync(join(creds, "tg-user.env"));
      expect(install().slice(-1)).toEqual(off("g9-crm-tg-user"));
      // the web functions' address and secret (cred set web - the STUDIO page approval) with the switch off: the
      // hand-off stays off; web-posts on (CRM_WEB_POSTS_HANDOFF=on) turns it on, every run (kit 0.12.0 review
      // OPERATIONS-5); the MQ credentials (import-mq): the drafts
      writeFileSync(join(creds, "web.env"), "CRM_WEB_FUNCTIONS_URL=https://asia-northeast3-g9test.cloudfunctions.net\nCRM_WEB_POSTS_HANDOFF=off\n");
      expect(install().slice(-4)).toEqual([...webOff, ...off("g9-crm-tg-user")]);
      writeFileSync(join(creds, "web.env"), "CRM_WEB_FUNCTIONS_URL=https://asia-northeast3-g9test.cloudfunctions.net\nCRM_WEB_POSTS_HANDOFF=on\n");
      expect(install().slice(-5)).toEqual([...on("g9-crm-web-posts"), ...off("g9-crm-studio"), ...off("g9-crm-stage"), ...off("g9-crm-tg-user")]);
      // a web.env without the switch line is older than kit 0.12.0. After a 0.11.x install (.kit_version - PR #2,
      // c5a3a49, and 0.11.1 turned the hand-off on whenever web.env existed) it stays on and the line is added (the rest
      // of the file as it was, a last line without a newline too, 0600); from then on the line decides (web-posts off ->
      // off)
      const v011 = "CRM_WEB_FUNCTIONS_URL=https://asia-northeast3-g9test.cloudfunctions.net\nCRM_WEB_POSTS_APPROVAL=crm";
      const kitVersion = join(root, "srv/.kit_version");
      for (const [file, before] of [[v011, "0.11.0"], [`${v011}\n`, "0.11.1"]] as const) {
        writeFileSync(kitVersion, `${before}\n`);
        writeFileSync(join(creds, "web.env"), file, { mode: 0o600 });
        rmSync(join(root, "systemctl.log"), { force: true });
        const r = setupLib("install_units", env);
        expect([r.code, r.stderr]).toEqual([0, ""]);
        expect(r.stdout).toContain(`웹 게시 인계: 키트 ${before} 에서 켜져 있던 그대로 켜 둡니다 (끄기: sudo g9crm web-posts off)\n`);
        expect(readFileSync(join(root, "systemctl.log"), "utf8").trim().split("\n").slice(-5)).toEqual([...on("g9-crm-web-posts"), ...off("g9-crm-studio"), ...off("g9-crm-stage"), ...off("g9-crm-tg-user")]);
        expect([readFileSync(join(creds, "web.env"), "utf8"), mode(join(creds, "web.env"))]).toEqual([`${v011}\nCRM_WEB_POSTS_HANDOFF=on\n`, 0o600]);
        expect(install().slice(-5)).toEqual([...on("g9-crm-web-posts"), ...off("g9-crm-studio"), ...off("g9-crm-stage"), ...off("g9-crm-tg-user")]);
        expect(readFileSync(join(creds, "web.env"), "utf8")).toBe(`${v011}\nCRM_WEB_POSTS_HANDOFF=on\n`);
      }
      // kit 0.12.1 review: the owner's VM ran the web line's kit 0.7.1 (or 0.6.2 / 0.6.3) before 0.8.0, whose `cred set
      // web` wrote web.env (address, secret, CRM_WEB_POSTS_APPROVAL) and whose setup enabled g9-crm-web-posts; 0.8.0 -
      // 0.10.0 never ran the hand-off, and a stopped 0.11.0 / 0.12.0 left .kit_version at 0.10.0. Such a web.env - or one
      // with no install record, or any other version - gets the switch off: nothing comes back on without a person's
      // `g9crm web-posts on`; the unit left enabled by 0.7.1 is turned off
      const v071 = `CRM_WEB_FUNCTIONS_URL=https://asia-northeast3-g9test.cloudfunctions.net\nCRM_WEBHOOK_SECRET=${"s".repeat(40)}\nCRM_WEB_POSTS_APPROVAL=web-key\n`;
      for (const before of ["0.10.0", "0.9.1", "0.7.1", "0.12.0", "", null]) {
        if (before === null) rmSync(kitVersion, { force: true });
        else writeFileSync(kitVersion, before ? `${before}\n` : "");
        writeFileSync(join(creds, "web.env"), v071, { mode: 0o600 });
        rmSync(join(root, "systemctl.log"), { force: true });
        const r = setupLib("install_units", env);
        expect([before, r.code, r.stderr]).toEqual([before, 0, ""]);
        expect(r.stdout).toContain(`웹 게시 인계: web.env 가 키트 0.11 전(웹 갈래 0.6.2~0.7.1 의 cred set web — 지난 설치 ${before || "기록 없음"})의 것이라 꺼 둡니다 (켜기: sudo g9crm web-posts on)\n`);
        expect(r.stdout).not.toContain("켜져 있던 그대로");
        expect(readFileSync(join(root, "systemctl.log"), "utf8").trim().split("\n").slice(-4)).toEqual([...webOff, ...off("g9-crm-tg-user")]);
        expect([readFileSync(join(creds, "web.env"), "utf8"), mode(join(creds, "web.env"))]).toEqual([`${v071}CRM_WEB_POSTS_HANDOFF=off\n`, 0o600]);
        // the next run: the line decides, nothing is said
        expect(install().slice(-4)).toEqual([...webOff, ...off("g9-crm-tg-user")]);
        expect(readFileSync(join(creds, "web.env"), "utf8")).toBe(`${v071}CRM_WEB_POSTS_HANDOFF=off\n`);
      }
      writeFileSync(join(creds, "web.env"), `${v011}\nCRM_WEB_POSTS_HANDOFF=off\n`);
      expect(install().slice(-4)).toEqual([...webOff, ...off("g9-crm-tg-user")]);
      writeFileSync(join(creds, "web.env"), "CRM_WEB_FUNCTIONS_URL=https://asia-northeast3-g9test.cloudfunctions.net\nCRM_WEB_POSTS_HANDOFF=on\n");
      writeFileSync(join(creds, "mq.env"), "CRM_AMQP_CA=/etc/g9-crm/mq-ca.pem\n");
      expect(install().slice(-6)).toEqual([...on("g9-crm-web-posts"), ...on("g9-crm-studio"), ...off("g9-crm-stage"), ...off("g9-crm-tg-user")]);
      for (const f of ["web.env", "mq.env"]) expect([f, mode(join(creds, f))]).toEqual([f, 0o600]);
      // the company Claude key (cred set anthropic): the message stage service (kit 0.12.6); an empty file is none
      writeFileSync(join(creds, "anthropic.env"), "");
      expect(install().slice(-6)).toEqual([...on("g9-crm-web-posts"), ...on("g9-crm-studio"), ...off("g9-crm-stage"), ...off("g9-crm-tg-user")]);
      writeFileSync(join(creds, "anthropic.env"), "ANTHROPIC_API_KEY=sk-ant-test-0000000000000000000000\n");
      expect(install().slice(-7)).toEqual([...on("g9-crm-web-posts"), ...on("g9-crm-studio"), ...on("g9-crm-stage"), ...off("g9-crm-tg-user")]);
      expect(mode(join(creds, "anthropic.env"))).toBe(0o600);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("install_units turns g9-crm-tg-user on or off only under g9crm's lock of cred set|clear tg-user: it waits for one running, and leaves the unit to one still running after TG_USER_LOCK_WAIT seconds - said on a '!!' line", async () => {
    const root = tmp("g9-units-lock-");
    const holders: Array<() => Promise<void>> = [];
    try {
      const bin = join(root, "bin");
      const creds = join(root, "srv/.creds");
      for (const d of [bin, creds, join(root, "units"), join(root, "usr-bin")]) mkdirSync(d, { recursive: true });
      writeFileSync(join(bin, "systemctl"), `#!/bin/bash\nprintf '%s\\n' "$*" >> ${join(root, "systemctl.log")}\n`);
      chmodSync(join(bin, "systemctl"), 0o755);
      writeFileSync(join(creds, "tg-user.env"), TG_USER_FILE, { mode: 0o600 });
      const env = { CRM_ROOT: join(root, "srv"), UNIT_DIR: join(root, "units"), BIN_DIR: join(root, "usr-bin"), PATH: `${bin}:${process.env.PATH}` };
      const lock = join(creds, ".tg-user.lock");
      const calls = () => {
        const l = existsSync(join(root, "systemctl.log")) ? readFileSync(join(root, "systemctl.log"), "utf8").trim().split("\n") : [];
        rmSync(join(root, "systemctl.log"), { force: true });
        return l;
      };
      // nobody holds it: the unit on as before; the lock file the setup made is root-only
      let r = setupLib("install_units", env);
      expect([r.code, r.stdout, r.stderr]).toEqual([0, "== 서비스 등록\n", ""]);
      expect(calls().slice(-2)).toEqual(["enable g9-crm-tg-user", "restart g9-crm-tg-user"]);
      expect(mode(lock)).toBe(0o600);
      // a cred set|clear tg-user still running after the wait: the rest as usual, the account's unit left to that command
      let release = await holdFlock(lock);
      holders.push(release);
      let t = Date.now();
      r = setupLib("install_units", { ...env, TG_USER_LOCK_WAIT: "1" });
      expect(Date.now() - t).toBeGreaterThanOrEqual(900);
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(r.stdout).toBe("== 서비스 등록\n!! sudo g9crm cred set|clear tg-user 가 실행 중이라 g9-crm-tg-user 는 그대로 두었습니다 — 그 명령이 끝난 뒤 sudo g9crm restart\n");
      const held = calls();
      expect(held).toContain("restart g9-crm-admin g9-crm-sync");
      expect(held.filter((c) => c.includes("g9-crm-tg-user"))).toEqual([]);
      await release();
      // one that ends within the wait (here: a cred clear that deleted the session): the setup waits for it, then goes
      // by the file as that command left it
      release = await holdFlock(lock, 1);
      holders.push(release);
      rmSync(join(creds, "tg-user.env"));
      t = Date.now();
      r = setupLib("install_units", { ...env, TG_USER_LOCK_WAIT: "30" });
      expect(Date.now() - t).toBeGreaterThanOrEqual(400);
      expect([r.code, r.stdout, r.stderr]).toEqual([0, "== 서비스 등록\n", ""]);
      expect(calls().slice(-1)).toEqual(["disable --now g9-crm-tg-user"]);
    } finally {
      for (const release of holders) await release();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(!isRoot)("ensure_service_user makes the Telegram session commands' account (TG_RUN_AS, default g9crm-tg) once: a system account with no home, no login shell, its own group and no other", () => {
    const root = tmp("g9-users-");
    try {
      const bin = join(root, "bin");
      const users = join(root, "users");
      for (const d of [bin, users]) mkdirSync(d);
      // a little account table: users/<name> holds its group ids, its own group first
      writeFileSync(
        join(bin, "id"),
        `#!/bin/bash\nU=${users}\ncase "$1" in\n  -g) [ -e "$U/$2" ] || exit 1; cut -d' ' -f1 "$U/$2" ;;\n  -G) [ -e "$U/$2" ] || exit 1; cat "$U/$2" ;;\n  *) [ -e "$U/$1" ] || { echo "id: '$1': no such user" >&2; exit 1; } ;;\nesac\n`,
      );
      writeFileSync(join(bin, "useradd"), `#!/bin/bash\n{ printf '%s|' useradd "$@"; echo; } >> ${root}/calls\necho 990 > "${users}/\${!#}"\n`);
      writeFileSync(join(bin, "usermod"), `#!/bin/bash\n{ printf '%s|' usermod "$@"; echo; } >> ${root}/calls\ncut -d' ' -f1 "${users}/\${!#}" > ${users}/.x && mv ${users}/.x "${users}/\${!#}"\n`);
      for (const f of ["id", "useradd", "usermod"]) chmodSync(join(bin, f), 0o755);
      const env = { CRM_ROOT: join(root, "srv"), PATH: `${bin}:${process.env.PATH}` };
      const calls = () => (existsSync(join(root, "calls")) ? readFileSync(join(root, "calls"), "utf8").trim().split("\n") : []);
      const run = () => expect(setupLib("ensure_service_user", env)).toEqual({ code: 0, stdout: "", stderr: "" });
      run();
      expect(calls()).toEqual([
        `useradd|--system|--home-dir|${env.CRM_ROOT}|--no-create-home|--shell|/usr/sbin/nologin|g9crm|`,
        "useradd|--system|--home-dir|/nonexistent|--no-create-home|--shell|/usr/sbin/nologin|--user-group|g9crm-tg|",
      ]);
      expect(mode(env.CRM_ROOT)).toBe(0o755);
      // again: nothing to do
      run();
      expect(calls()).toHaveLength(2);
      // a supplementary group given to it by other means: taken away (its own group stays), once
      writeFileSync(join(users, "g9crm-tg"), "990 991\n");
      run();
      run();
      expect(calls().slice(2)).toEqual(["usermod|-G||g9crm-tg|"]);
      expect(readFileSync(join(users, "g9crm-tg"), "utf8")).toBe("990\n");
      // the account name follows TG_RUN_AS
      expect(setupLib('echo "$TG_RUN_AS"', { TG_RUN_AS: "crm-tg-test" }).stdout).toBe("crm-tg-test\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("install_app drops the prebuilt native binaries of bufferutil and utf-8-validate right after npm ci - wherever npm put them - and nothing else, then makes the code readable for every account (written by root only)", () => {
    const root = tmp("g9-prebuilds-");
    try {
      const gone = [
        "node_modules/bufferutil/prebuilds/linux-x64/bufferutil.node",
        "node_modules/bufferutil/prebuilds/darwin-arm64/bufferutil.node",
        "node_modules/utf-8-validate/prebuilds/linux-x64/node.napi.node",
        "node_modules/websocket/node_modules/bufferutil/prebuilds/linux-arm64/bufferutil.node",
        "packages/agent/node_modules/utf-8-validate/prebuilds/win32-x64/node.napi.node",
      ];
      const kept = [
        "node_modules/bufferutil/fallback.js",
        "node_modules/bufferutil/index.js",
        "node_modules/utf-8-validate/fallback.js",
        "node_modules/websocket/node_modules/bufferutil/fallback.js",
        "node_modules/other/prebuilds/linux-x64/other.node",
        "node_modules/bufferutil-extra/prebuilds/linux-x64/x.node",
        "packages/agent/dist/prebuilds/x.js",
      ];
      for (const f of [...gone, ...kept]) {
        mkdirSync(join(root, f, ".."), { recursive: true });
        writeFileSync(join(root, f), "x");
      }
      expect(setupLib(`drop_native_prebuilds "${root}"`)).toEqual({ code: 0, stdout: "", stderr: "" });
      const left = execFileSync("find", [root, "-type", "f"], { encoding: "utf8" }).trim().split("\n").map((f) => f.slice(root.length + 1)).sort();
      expect(left).toEqual(kept.slice().sort());
      for (const p of ["node_modules/bufferutil", "node_modules/utf-8-validate", "node_modules/websocket/node_modules/bufferutil"]) expect([p, existsSync(join(root, p, "prebuilds"))]).toEqual([p, false]);
      // stage_app: npm ci, then this, then root-owned and readable by every account (the Telegram session commands' too);
      // the code goes in place only in swap_app, after the migration (kit 0.12.1 review)
      const body = readFileSync(SETUP, "utf8").split("\nstage_app() {\n")[1]!.split("\n}\n")[0]!;
      const at = ['local new="$APP.new"', "npm ci --omit=dev --ignore-scripts", 'drop_native_prebuilds "$new"', 'chown -R root:root "$new"; chmod -R go-w,a+rX "$new"'].map((s) => body.indexOf(s));
      expect(at.every((x) => x > 0)).toBe(true);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(body).not.toContain('"$APP"');
      expect(readFileSync(SETUP, "utf8")).toContain('  chmod -R go-w,a+rX "$dir.new"\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("without those binaries GramJS still loads: bufferutil and utf-8-validate fall back to their JavaScript", () => {
    const dir = tmp("g9-fallback-");
    try {
      // as on the VM after drop_native_prebuilds: node-gyp-build finds no native build
      writeFileSync(join(dir, "no-prebuilds.cjs"), 'const M = require("node:module"); const load = M._load;\nM._load = function (r, ...a) { if (r === "node-gyp-build") return () => { throw new Error("no native build (test)"); }; return load.call(this, r, ...a); };\n');
      const probe =
        'require("telegram"); const { StringSession } = require("telegram/sessions"); new StringSession("");' +
        'const k = Object.keys(require.cache); const bu = require("bufferutil"), uv = require("utf-8-validate");' +
        'const out = Buffer.alloc(4); bu.mask(Buffer.from([1, 2, 3, 4]), Buffer.from([9, 9, 9, 9]), out, 0, 4);' +
        'console.log(JSON.stringify({ fallback: ["bufferutil", "utf-8-validate"].map((p) => k.some((f) => f.endsWith(`/node_modules/${p}/fallback.js`))), native: k.filter((f) => f.endsWith(".node")), mask: out.toString("hex"), utf8: [uv(Buffer.from("한국어")), uv(Buffer.from([0xff]))] }));';
      const r = spawnSync(process.execPath, ["-r", join(dir, "no-prebuilds.cjs"), "-e", probe], { cwd: join(ROOT, "packages/agent"), encoding: "utf8", timeout: 60_000 });
      expect([r.status, r.stderr]).toEqual([0, ""]);
      expect(JSON.parse(r.stdout)).toEqual({ fallback: [true, true], native: [], mask: "080b0a0d", utf8: [true, false] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /**
   * The Telegram re-registration on a VM layout in `root` (as root): the Telegram files in place, a stub `crm` that
   * records its arguments and environment names, prints a line, a "!!" line and an error line and exits with stub/rc,
   * a stub systemctl (caddy down while stub/caddy-down exists). `setup(env)` runs what main() runs around it - the
   * settings, the previous address read before write_env replaces crm.env, then retarget_tg_webhook - and returns the
   * lines before "the setup goes on"; `pending()` is the change setup keeps until it is registered (or null).
   */
  function retargetRig(root: string) {
    const etc = join(root, "etc");
    const crmRoot = join(root, "srv");
    const creds = join(crmRoot, ".creds");
    const stub = join(root, "stub");
    const bin = join(root, "bin");
    for (const d of [etc, creds, stub, bin, join(root, "opt/node/bin")]) mkdirSync(d, { recursive: true });
    writeFileSync(
      join(root, "opt/node/bin/node"),
      `#!/bin/bash\nshift\nprintf '%s\\n' "$*" >> ${stub}/args\n{ env | cut -d= -f1 | sort | tr '\\n' ' '; echo; } >> ${stub}/envs\n` +
        `echo "봇 @g9_example_bot"\necho "!! Business Mode 가 꺼져 있습니다 — stub"\necho "이 봇에는 이미 다른 웹훅(hooks.example.net)이 걸려 있습니다 — stub" >&2\n` +
        `exit "$(cat ${stub}/rc 2>/dev/null || echo 0)"\n`,
    );
    writeFileSync(join(bin, "systemctl"), `#!/bin/bash\nprintf '%s\\n' "$*" >> ${stub}/systemctl\n[ "$1" = is-active ] && [ -e ${stub}/caddy-down ] && exit 3\nexit 0\n`);
    for (const f of [join(root, "opt/node/bin/node"), join(bin, "systemctl")]) chmodSync(f, 0o755);
    writeFileSync(join(creds, "db.env"), "CRM_DATABASE_URL=postgresql://crm:made-up@127.0.0.1:5432/crm\n");
    writeFileSync(join(creds, "tg-ingest-db.env"), TG_INGEST_URL);
    writeFileSync(join(creds, "tg-token.env"), `TG_BOT_TOKEN=${TG_TOKEN}\n`);
    writeFileSync(join(creds, "tg-hook.env"), `TG_WEBHOOK_SECRET=${TG_SECRET}\n`);
    const read = (f: string) => (existsSync(join(stub, f)) ? readFileSync(join(stub, f), "utf8").trim().split("\n").filter(Boolean) : []);
    const base = { CRM_ROOT: crmRoot, ETC_DIR: etc, NODE_PREFIX: join(root, "opt"), RUN_AS: "root", PATH: `${bin}:${process.env.PATH}` };
    const mark = join(crmRoot, ".tg-webhook-prev");
    const setup = (env: Record<string, string> = {}) => {
      const r = setupLib("read_settings; remember_public_url; write_env; retarget_tg_webhook; echo setup-goes-on", { ...base, ...env });
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(r.stdout.endsWith("setup-goes-on\n")).toBe(true);
      return r.stdout.split("\n").slice(0, -2);
    };
    return { etc, creds, stub, base, mark, read, setup, pending: () => (existsSync(mark) ? readFileSync(mark, "utf8") : null) };
  }
  const RETARGET_FAILED = "!! Telegram 웹훅을 새 주소로 다시 등록하지 못했습니다 — sudo g9crm tg webhook (전 주소가 남아 있으면 --force)";
  const ROUTE_OFF = "!! 웹훅 경로가 꺼졌습니다 — Telegram 이 보낸 것은 24시간 뒤 사라집니다: sudo g9crm tg webhook off 또는 다시 켜기";

  it.skipIf(!isRoot)("the public address changed while Telegram is set up: setup registers the webhook at the new one (replacing only this CRM's previous one), says so when it cannot - and tries again on every run until it could - and when the route is off; never stopping", () => {
    const root = tmp("g9-retarget-");
    try {
      const { etc, creds, stub, mark, read, setup, pending } = retargetRig(root);

      // domain → cloudrun: tg-setwebhook with the previous address, the token, the secret and crm.env only
      writeFileSync(join(etc, "crm.env"), "CRM_WEBHOOK_MODE=domain\nCRM_PUBLIC_URL=https://wa.example.com\nTG_SEND_ENABLED=false\n");
      expect(setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL })).toEqual([
        `== Telegram 웹훅 다시 등록 (공개 주소가 바뀜: https://wa.example.com → ${RUN_URL})`,
        "   봇 @g9_example_bot",
        "!! Business Mode 가 꺼져 있습니다 — stub",
        "   이 봇에는 이미 다른 웹훅(hooks.example.net)이 걸려 있습니다 — stub",
      ]);
      expect(read("args")).toEqual(["tg-setwebhook --previous-url https://wa.example.com/webhooks/telegram"]);
      const names = read("envs")[0]!.split(" ");
      for (const k of ["TG_BOT_TOKEN", "TG_WEBHOOK_SECRET", "CRM_PUBLIC_URL", "TG_SEND_ENABLED"]) expect(names).toContain(k);
      for (const k of ["CRM_DATABASE_URL", "CRM_TG_INGEST_DATABASE_URL"]) expect(names).not.toContain(k);
      expect(read("systemctl")).toEqual(["is-active --quiet caddy"]);
      expect(readFileSync(join(etc, "crm.env"), "utf8")).toContain(`\nCRM_PUBLIC_URL=${RUN_URL}\n`);
      expect(pending()).toBeNull(); // registered: nothing left pending

      // the same address again: nothing to do
      expect(setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL })).toEqual([]);
      expect(read("args")).toHaveLength(1);

      // cloudrun → domain, Telegram refuses (another program's webhook is there): a "!!" line, the setup goes on - and
      // the change stays pending (root only): every later run tries again with the same previous address until it can
      writeFileSync(join(stub, "rc"), "2");
      expect(setup({ WEBHOOK_HOST: "crm.example.org" }).at(-1)).toBe(RETARGET_FAILED);
      expect(pending()).toBe(`${RUN_URL}\n`);
      expect([mode(mark), statSync(mark).uid]).toEqual([0o600, 0]);
      expect(setup({ WEBHOOK_HOST: "crm.example.org" }).at(-1)).toBe(RETARGET_FAILED);
      rmSync(join(stub, "rc"));
      expect(setup({ WEBHOOK_HOST: "crm.example.org" })[0]).toBe(`== Telegram 웹훅 다시 등록 (공개 주소가 바뀜: ${RUN_URL} → https://crm.example.org)`);
      expect(read("args").slice(1)).toEqual(Array(3).fill(`tg-setwebhook --previous-url ${RUN_URL}/webhooks/telegram`));
      expect(pending()).toBeNull();
      expect(setup({ WEBHOOK_HOST: "crm.example.org" })).toEqual([]);
      expect(read("args")).toHaveLength(4);

      // caddy is down: not registered, said so - still pending
      writeFileSync(join(stub, "caddy-down"), "");
      expect(setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL })).toEqual([
        `== Telegram 웹훅 다시 등록 (공개 주소가 바뀜: https://crm.example.org → ${RUN_URL})`,
        "   caddy 가 꺼져 있어 등록하지 않았습니다(Telegram 이 웹훅에 닿지 못함) — sudo g9crm log caddy",
        RETARGET_FAILED,
      ]);
      expect(read("args")).toHaveLength(4);
      expect(pending()).toBe("https://crm.example.org\n");
      rmSync(join(stub, "caddy-down"));

      // the webhook mode turned off: the route is gone - said on every run while the webhook may still be on an old
      // address (until `g9crm tg webhook off` clears the mark, or the mode is on again)
      expect(setup()).toEqual([ROUTE_OFF]);
      expect(setup()).toEqual([ROUTE_OFF]);
      expect(read("args")).toHaveLength(4);
      // and on again: the webhook is where the last registration left it - that address is the one replaced
      expect(setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL })[0]).toBe(`== Telegram 웹훅 다시 등록 (공개 주소가 바뀜: https://crm.example.org → ${RUN_URL})`);
      expect(read("args").at(-1)).toBe("tg-setwebhook --previous-url https://crm.example.org/webhooks/telegram");
      expect(pending()).toBeNull();

      // off once more, and the webhook removed meanwhile (`tg webhook off` clears the mark): quiet; on again with no
      // previous address to replace - caddy down, so pending with no address; off again before it could register: no
      // webhook of this CRM is anywhere, so nothing is said (still pending); on again: registered
      expect(setup()).toEqual([ROUTE_OFF]);
      expect(pending()).toBe(`${RUN_URL}\n`);
      rmSync(mark);
      expect(setup()).toEqual([]);
      writeFileSync(join(stub, "caddy-down"), "");
      expect(setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL })).toEqual([
        `== Telegram 웹훅 다시 등록 (공개 주소가 바뀜: 없음 → ${RUN_URL})`,
        "   caddy 가 꺼져 있어 등록하지 않았습니다(Telegram 이 웹훅에 닿지 못함) — sudo g9crm log caddy",
        RETARGET_FAILED,
      ]);
      expect(pending()).toBe("\n");
      expect(setup()).toEqual([]);
      expect(pending()).toBe("\n");
      rmSync(join(stub, "caddy-down"));
      expect(setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL })[0]).toBe(`== Telegram 웹훅 다시 등록 (공개 주소가 바뀜: 없음 → ${RUN_URL})`);
      expect(read("args").at(-1)).toBe("tg-setwebhook");
      expect(pending()).toBeNull();

      // a previous value of another shape - in crm.env or in the mark - is not passed on
      writeFileSync(join(etc, "crm.env"), "CRM_PUBLIC_URL=https://wa.example.com/x y\n");
      setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL });
      expect(read("args").at(-1)).toBe("tg-setwebhook");
      writeFileSync(mark, "https://wa.example.com/x y\n", { mode: 0o600 });
      setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL });
      expect(read("args").at(-1)).toBe("tg-setwebhook");
      expect(pending()).toBeNull();

      // Telegram not set up (no secret): nothing, whatever changed - and nothing kept pending
      rmSync(join(creds, "tg-hook.env"));
      const runs = read("args").length;
      expect(setup({ WEBHOOK_HOST: "wa.example.com" })).toEqual([]);
      expect(setup()).toEqual([]);
      expect(read("args")).toHaveLength(runs);
      expect(pending()).toBeNull();
      // the token and the secret never reach the output
      for (const s of [TG_TOKEN, TG_SECRET]) expect(JSON.stringify(read("args")) + JSON.stringify(read("envs"))).not.toContain(s);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    // main(): the settings first, then the previous address read before write_env replaces it; the webhook is
    // registered once the units and caddy are up
    const mainBody = readFileSync(SETUP, "utf8").split("\nmain() {\n")[1]!.split("\n}\n")[0]!;
    const at = ["read_settings", "remember_public_url", "write_env", "install_units", "setup_caddy", "retarget_tg_webhook", 'touch "$CRM_ROOT/.setup_ok"'].map((s) => mainBody.indexOf(s));
    expect(at.every((x) => x > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it.skipIf(!isRoot)("a run that stops after write_env keeps the change pending: the next run (crm.env already holds the new address) still registers the webhook there, replacing the address before the change; a second change while one is pending keeps that address", () => {
    const root = tmp("g9-retarget-");
    try {
      const { etc, base, mark, read, setup, pending } = retargetRig(root);
      writeFileSync(join(etc, "crm.env"), "CRM_WEBHOOK_MODE=domain\nCRM_PUBLIC_URL=https://wa.example.com\nTG_SEND_ENABLED=false\n");
      // run 1: the new address goes into crm.env, then the setup stops (the migration, the units or caddy failed)
      const stopped = (env: Record<string, string>) => {
        const r = setupLib("read_settings; remember_public_url; write_env; echo stopped; exit 1", { ...base, ...env });
        expect([r.code, r.stdout, r.stderr]).toEqual([1, "stopped\n", ""]);
      };
      stopped({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL });
      expect(readFileSync(join(etc, "crm.env"), "utf8")).toContain(`\nCRM_PUBLIC_URL=${RUN_URL}\n`);
      expect(pending()).toBe("https://wa.example.com\n");
      expect([mode(mark), statSync(mark).uid]).toEqual([0o600, 0]);
      expect(read("args")).toEqual([]);

      // run 2, the same install again: crm.env says nothing changed, the mark says the webhook is still on the old address
      expect(setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL })).toEqual([
        `== Telegram 웹훅 다시 등록 (공개 주소가 바뀜: https://wa.example.com → ${RUN_URL})`,
        "   봇 @g9_example_bot",
        "!! Business Mode 가 꺼져 있습니다 — stub",
        "   이 봇에는 이미 다른 웹훅(hooks.example.net)이 걸려 있습니다 — stub",
      ]);
      expect(read("args")).toEqual(["tg-setwebhook --previous-url https://wa.example.com/webhooks/telegram"]);
      // registered (exit 0): the mark is gone and the next run has nothing to do
      expect(pending()).toBeNull();
      expect(setup({ WEBHOOK_MODE: "cloudrun", CRM_PUBLIC_URL: RUN_URL })).toEqual([]);
      expect(read("args")).toHaveLength(1);

      // a second change while one is pending: run 1 to a domain stops, run 2 goes on to another domain - the webhook
      // has not left the relay address, so that is the one replaced
      stopped({ WEBHOOK_HOST: "crm.example.org" });
      expect(pending()).toBe(`${RUN_URL}\n`);
      expect(setup({ WEBHOOK_HOST: "crm2.example.org" })[0]).toBe(`== Telegram 웹훅 다시 등록 (공개 주소가 바뀜: ${RUN_URL} → https://crm2.example.org)`);
      expect(read("args").at(-1)).toBe(`tg-setwebhook --previous-url ${RUN_URL}/webhooks/telegram`);
      expect(pending()).toBeNull();
      expect(readFileSync(join(etc, "crm.env"), "utf8")).toContain("\nCRM_PUBLIC_URL=https://crm2.example.org\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(!isRoot)("seed_templates (kit 0.12.0): crm templates seed as the service account with crm.env and db.env only, right after the migration and its grants - its lines indented, a failure one '!!' line, and the setup goes on", () => {
    const root = tmp("g9-seed-");
    try {
      const etc = join(root, "etc");
      const creds = join(root, "srv/.creds");
      const stub = join(root, "stub");
      for (const d of [etc, creds, stub, join(root, "opt/node/bin")]) mkdirSync(d, { recursive: true });
      writeFileSync(join(etc, "crm.env"), "TZ=Asia/Seoul\nTG_SEND_ENABLED=false\n");
      writeFileSync(join(creds, "db.env"), "CRM_DATABASE_URL=postgresql://crm:made-up@127.0.0.1:5432/crm\n");
      writeFileSync(join(creds, "tg-token.env"), `TG_BOT_TOKEN=${TG_TOKEN}\n`);
      writeFileSync(
        join(root, "opt/node/bin/node"),
        `#!/bin/bash\nshift\nprintf '%s\\n' "$*" >> ${stub}/args\n{ env | cut -d= -f1 | sort | tr '\\n' ' '; echo; } >> ${stub}/envs\n` +
          `echo "정형 문구 시드: 새로 넣음 T01, T02 — 승인 대기"\necho "정형 문구: 사용 중 0종 · 승인 대기 11종"\n` +
          `[ -e ${stub}/fail ] && { echo "crm: connect ECONNREFUSED" >&2; exit 1; }\nexit 0\n`,
      );
      chmodSync(join(root, "opt/node/bin/node"), 0o755);
      const env = { CRM_ROOT: join(root, "srv"), ETC_DIR: etc, NODE_PREFIX: join(root, "opt"), RUN_AS: "root" };
      const ok = setupLib("seed_templates; echo setup-goes-on", env);
      expect([ok.code, ok.stderr]).toEqual([0, ""]);
      expect(ok.stdout).toBe("== 정형 문구 초안 (v1 · ko · en — 없는 유형만, 승인 대기)\n   정형 문구 시드: 새로 넣음 T01, T02 — 승인 대기\n   정형 문구: 사용 중 0종 · 승인 대기 11종\nsetup-goes-on\n");
      expect(readFileSync(join(stub, "args"), "utf8")).toBe("templates seed\n");
      const names = readFileSync(join(stub, "envs"), "utf8").trim().split(" ");
      expect(names).toEqual(expect.arrayContaining(["CRM_DATABASE_URL", "TZ"]));
      expect(names).not.toContain("TG_BOT_TOKEN");
      writeFileSync(join(stub, "fail"), "");
      const failed = setupLib("seed_templates; echo setup-goes-on", env);
      expect([failed.code, failed.stderr]).toEqual([0, ""]);
      expect(failed.stdout.split("\n").slice(-4)).toEqual(["   crm: connect ECONNREFUSED", "!! 정형 문구 초안을 넣지 못했습니다 — 설치가 끝난 뒤 sudo g9crm templates seed (위 메시지)", "setup-goes-on", ""]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    // main(): after the migration (from the staged code, then the swap) and the webhook roles' grants, before the
    // services start
    const mainBody = readFileSync(SETUP, "utf8").split("\nmain() {\n")[1]!.split("\n}\n")[0]!;
    const at = ["migrate_staged", "swap_app", "grant_ingest", "seed_templates", "install_units"].map((s) => mainBody.indexOf(s));
    expect(at.every((x) => x > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it.skipIf(!isRoot)("the migration runs from the staged code before it replaces the running one (kit 0.12.1 review): crm migrate from app.new as the service account with crm.env and db.env only; a migration that stops leaves the running code in place, so the services' restarts and g9crm stay on the code that matches the database", () => {
    const root = tmp("g9-staged-");
    try {
      const etc = join(root, "etc");
      const srv = join(root, "srv");
      const creds = join(srv, ".creds");
      const stub = join(root, "stub");
      for (const d of [etc, creds, stub, join(root, "opt/node/bin")]) mkdirSync(d, { recursive: true });
      writeFileSync(join(etc, "crm.env"), "TZ=Asia/Seoul\nTG_SEND_ENABLED=false\n");
      writeFileSync(join(creds, "db.env"), "CRM_DATABASE_URL=postgresql://crm:made-up@127.0.0.1:5432/crm\n");
      writeFileSync(join(creds, "tg-token.env"), `TG_BOT_TOKEN=${TG_TOKEN}\n`);
      // node: the script it runs (which tree), its arguments and the names in its environment; fails while stub/fail exists
      writeFileSync(
        join(root, "opt/node/bin/node"),
        `#!/bin/bash\nprintf '%s\\n' "$*" >> ${stub}/args\n{ env | cut -d= -f1 | sort | tr '\\n' ' '; echo; } >> ${stub}/envs\n` +
          `[ -e ${stub}/fail ] && { echo 'crm: 마이그레이션 014_templates 적용 실패: relation "crm_templates" already exists' >&2; exit 1; }\necho "applied: 014_templates"\n`,
      );
      chmodSync(join(root, "opt/node/bin/node"), 0o755);
      const tree = (dir: string, version: string) => {
        mkdirSync(join(dir, "packages/agent/dist"), { recursive: true });
        writeFileSync(join(dir, "VERSION"), version);
      };
      // systemctl: g9-crm-sync is running (kit 0.12.6 - stopped before the migration)
      const bin = join(root, "bin");
      mkdirSync(bin);
      writeFileSync(join(bin, "systemctl"), `#!/bin/bash\nprintf '%s\\n' "$*" >> ${stub}/systemctl\nexit 0\n`);
      chmodSync(join(bin, "systemctl"), 0o755);
      const systemctl = () => { const l = existsSync(join(stub, "systemctl")) ? readFileSync(join(stub, "systemctl"), "utf8").trim().split("\n") : []; rmSync(join(stub, "systemctl"), { force: true }); return l; };
      const env = { CRM_ROOT: srv, ETC_DIR: etc, NODE_PREFIX: join(root, "opt"), RUN_AS: "root", PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}` };
      // a stopped migration: the old code stays where the services run it, the staged one stays aside (the next run
      // builds it again); the setup stops there - and g9-crm-sync, stopped before it, stays stopped (said so)
      tree(join(srv, "app"), "old");
      tree(join(srv, "app.new"), "new");
      writeFileSync(join(stub, "fail"), "");
      const failed = setupLib("migrate_staged; swap_app; echo swapped", env);
      expect([failed.code, failed.stdout]).toEqual([1, ""]);
      expect(failed.stderr).toContain("마이그레이션 014_templates 적용 실패");
      expect(failed.stderr).toContain("!! g9-crm-sync(화면 요청)를 멈춰 두었습니다 — 위 오류를 해결한 뒤 설치를 다시 실행하세요(그때 다시 켬)");
      expect(systemctl()).toEqual(["is-active --quiet g9-crm-sync", "stop g9-crm-sync"]);
      expect(readFileSync(join(srv, "app/VERSION"), "utf8")).toBe("old");
      expect(readFileSync(join(srv, "app.new/VERSION"), "utf8")).toBe("new");
      expect(readFileSync(join(stub, "args"), "utf8")).toBe(`${join(srv, "app.new/packages/agent/dist/cli.js")} migrate\n`);
      // it succeeds: then the swap, the staged code in place, nothing left aside
      rmSync(join(stub, "fail"));
      rmSync(join(stub, "args"));
      const ok = setupLib("migrate_staged; swap_app; echo swapped", env);
      expect([ok.code, ok.stdout, ok.stderr]).toEqual([0, "applied: 014_templates\nswapped\n", ""]);
      expect(systemctl()).toEqual(["is-active --quiet g9-crm-sync", "stop g9-crm-sync"]);
      expect(readFileSync(join(stub, "args"), "utf8")).toBe(`${join(srv, "app.new/packages/agent/dist/cli.js")} migrate\n`);
      expect(readFileSync(join(srv, "app/VERSION"), "utf8")).toBe("new");
      expect(readdirSync(srv).sort()).toEqual([".creds", "app"]);
      // the same account and files as every other crm run of the setup (no Telegram token); afterwards crm runs from app
      const names = readFileSync(join(stub, "envs"), "utf8").trim().split("\n").at(-1)!.trim().split(" ");
      expect(names).toEqual(expect.arrayContaining(["CRM_DATABASE_URL", "TZ"]));
      expect(names).not.toContain("TG_BOT_TOKEN");
      expect(setupLib("run_crm_as_service_user version", env).code).toBe(0);
      expect(readFileSync(join(stub, "args"), "utf8").trim().split("\n").at(-1)).toBe(`${join(srv, "app/packages/agent/dist/cli.js")} version`);
      // a first install: no running code yet
      rmSync(join(srv, "app"), { recursive: true });
      tree(join(srv, "app.new"), "first");
      expect(setupLib("migrate_staged; swap_app", env).code).toBe(0);
      expect(readFileSync(join(srv, "app/VERSION"), "utf8")).toBe("first");
      expect(readdirSync(srv).sort()).toEqual([".creds", "app"]);
      expect(systemctl()).toEqual(["is-active --quiet g9-crm-sync", "stop g9-crm-sync"]);
      // without systemd (G9_NO_SYSTEMD=1) nothing is stopped
      tree(join(srv, "app.new"), "again");
      expect(setupLib("migrate_staged; swap_app", { ...env, G9_NO_SYSTEMD: "1" }).code).toBe(0);
      expect(readFileSync(join(srv, "app/VERSION"), "utf8")).toBe("again");
      expect(systemctl()).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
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
      writeFileSync(join(root, ".creds/tg-ingest-db.env"), TG_INGEST_URL);
      writeFileSync(join(root, ".creds/tg-token.env"), `TG_BOT_TOKEN=${TG_TOKEN}\n`);
      const r = g9crmLib("cred_status", { CRM_ROOT: root });
      expect(r.stdout.trim().split("\n").map((l) => l.split(/\s+/u))).toEqual([
        ["db", "있음"],
        ["ingest-db", "없음"],
        ["anthropic", "없음"],
        ["wa-hook", "있음"],
        ["wa-ids", "없음"],
        ["wa-token", "없음"],
        ["tg-ingest-db", "있음"],
        ["tg-hook", "없음"],
        ["tg-token", "있음"],
        ["tg-user", "없음"],
        ["kakao-ingest-db", "없음"],
        ["kakao-hook", "없음"],
        ["mq", "없음"],
        ["web", "없음"],
        // kit 0.12.11: the STUDIO 승인키 the dedicated address's [사진 페이지 승인] uses (cred set studio-key)
        ["studio-key", "없음"],
      ]);
      // one column wide enough for the longest name ("tg-ingest-db"), values never shown
      expect(r.stdout.split("\n")[0]).toBe(`${"db".padEnd(13)} 있음`);
      expect(r.stdout.split("\n")[6]).toBe("tg-ingest-db  있음");
      expect(r.stdout).not.toContain(TG_TOKEN);
      // the company account's session: present or absent, nothing of it shown
      writeFileSync(join(root, ".creds/tg-user.env"), TG_USER_FILE);
      const u = g9crmLib("cred_status", { CRM_ROOT: root });
      expect(u.stdout.split("\n")[9]).toBe(`${"tg-user".padEnd(13)} 있음`);
      for (const s of [TG_SESSION, TG_API_HASH, TG_API_ID]) expect(u.stdout + u.stderr).not.toContain(s);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("drive_folder_id: the address of a folder opened on drive.google.com (as people copy it) or a bare ID gives the ID; anything else nothing", () => {
    const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";
    const id = (v: string) => {
      const r = g9crmLib('drive_folder_id "$V"', { V: v });
      expect([v, r.code, r.stderr]).toEqual([v, 0, ""]);
      return r.stdout;
    };
    for (const v of [
      ID,
      "0ABcdEfGhIjKlUk9PVA", // a shared drive's root
      `https://drive.google.com/drive/folders/${ID}`,
      `https://drive.google.com/drive/folders/${ID}?usp=sharing`,
      `https://drive.google.com/drive/folders/${ID}?usp=drive_link&resourcekey=0-AbC`,
      `https://drive.google.com/drive/u/0/folders/${ID}`,
      `https://drive.google.com/drive/u/1/folders/${ID}/`,
      `drive.google.com/drive/folders/${ID}#x`,
      `https://drive.google.com/open?id=${ID}`,
      `https://drive.google.com/folderview?usp=sharing&id=${ID}`,
    ]) {
      expect([v, id(v)]).toEqual([v, v.startsWith("0AB") ? v : ID]);
    }
    for (const v of [
      "",
      "G:\\내 드라이브\\ERP 마감",
      "G:/ERP",
      "short",
      `${ID};id`,
      `${ID} x`,
      `$(id)${ID}`,
      "x".repeat(201),
      `https://drive.google.com/file/d/${ID}/view`,
      `https://drive.google.com/drive/folders/../${ID}`,
      `https://drive.google.com.example.net/drive/folders/${ID}`,
      `https://evil.example.com/drive/folders/${ID}`,
      `http://drive.google.com/drive/folders/${ID}`,
      `https://drive.google.com/drive/folders/${ID}\nERP_DRIVE_FOLDER=x`,
    ]) {
      expect([v, id(v)]).toEqual([v, ""]);
    }
  });

  it("the Telegram send switch: tg-send.env (written by tg send) over crm.env's value, as the units load them", () => {
    const etc = tmp("g9crm-send-");
    try {
      const value = () => g9crmLib('printf "%s|%s" "$(tg_send_value)" "$(tg_send_label)"', { ETC_DIR: etc }).stdout;
      expect(value()).toBe("false|꺼짐"); // no file at all
      writeFileSync(join(etc, "crm.env"), "TG_SEND_ENABLED=false\n");
      expect(value()).toBe("false|꺼짐");
      writeFileSync(join(etc, "tg-send.env"), "# comment\nTG_SEND_ENABLED=true\n");
      expect(value()).toBe("true|켜짐");
      writeFileSync(join(etc, "tg-send.env"), "TG_SEND_ENABLED=0\n");
      expect(value()).toBe("0|꺼짐");
      writeFileSync(join(etc, "tg-send.env"), "TG_SEND_ENABLED=maybe\n");
      expect(value()).toBe("maybe|값이 이상함(sudo g9crm tg send off)");
      // written next to the file and renamed, 0644 (no secret in it)
      expect(g9crmLib("tg_send_write true", { ETC_DIR: etc }).code).toBe(0);
      expect(readFileSync(join(etc, "tg-send.env"), "utf8").split("\n").filter((l) => !l.startsWith("#"))).toEqual(["TG_SEND_ENABLED=true", ""]);
      expect(mode(join(etc, "tg-send.env"))).toBe(0o644);
      expect(readdirSync(etc).sort()).toEqual(["crm.env", "tg-send.env"]);
    } finally {
      rmSync(etc, { recursive: true, force: true });
    }
  });

  it.skipIf(!JQ)("Telegram status lines: the webhook address and receiver, then [Telegram 연결] from the worker's status file (never the token)", () => {
    const root = tmp("g9crm-tg-status-");
    try {
      const etc = join(root, "etc");
      const creds = join(root, "srv/.creds");
      for (const d of [etc, creds]) mkdirSync(d, { recursive: true });
      writeFileSync(join(etc, "crm.env"), `CRM_WEBHOOK_MODE=cloudrun\nCRM_PUBLIC_URL=${RUN_URL}\nTG_SEND_ENABLED=false\n`);
      const file = join(root, "status.json");
      const env = { CRM_ROOT: join(root, "srv"), ETC_DIR: etc, TG_STATUS_FILE: file };
      const lines = (fn: string) => {
        const r = g9crmLib(fn, env);
        expect([r.code, r.stderr]).toEqual([0, ""]);
        expect(r.stdout).not.toContain(TG_TOKEN);
        return r.stdout.split("\n").slice(0, -1);
      };
      const status = (over: Record<string, unknown> = {}) =>
        writeFileSync(
          file,
          JSON.stringify({
            at: new Date().toISOString(),
            bot: { username: "g9_example_bot", business: true },
            webhook: { set: true, ours: true, pending: 0, last_error_at: null, last_error: null, error_kind: null },
            connections: { allowed: 1, pending: 0, denied: 0, disabled: 0, can_reply: 0, extra_rights: 0 },
            inbox: { pending: 0, held: 0, parked: 0 },
            media: { pending: 0, failed: 0, too_large: 0 },
            last_update_at: "2026-10-27T01:02:03.000Z",
            ...over,
          }),
        );

      // before `cred set telegram`: the address is there, the receiver and the worker are off
      expect(lines("tg_webhook_status; tg_link_status")).toEqual([
        `[Telegram 웹훅] Cloud Run 전달(W2′ — WhatsApp 과 같은 중계) · ${RUN_URL}/webhooks/telegram`,
        "  수신기 꺼짐 — sudo g9crm cred set telegram (CRM 에 쓸 봇의 토큰 — 경매 분석 알림 봇은 안 됨)",
        "[Telegram 연결] 작업 꺼짐 — sudo g9crm cred set telegram",
      ]);
      // the secret without the ingest role (an install older than 0.9.0)
      writeFileSync(join(creds, "tg-hook.env"), `TG_WEBHOOK_SECRET=${TG_SECRET}\n`);
      expect(lines("tg_webhook_status")[1]).toBe("  수신기 꺼짐 — 웹훅 DB 계정(tg-ingest-db.env)이 없음: Cloud Shell 에서 bootstrap 을 다시 실행");
      writeFileSync(join(creds, "tg-ingest-db.env"), TG_INGEST_URL);
      writeFileSync(join(creds, "tg-token.env"), `TG_BOT_TOKEN=${TG_TOKEN}\n`);
      expect(lines("tg_webhook_status")[1]).toBe("  수신기 켬(127.0.0.1:8793 — 비밀 헤더가 맞는 Business 업데이트만 보관) · 등록 확인: sudo g9crm tg status");
      // the worker has not written its file yet
      expect(lines("tg_link_status")).toEqual(["[Telegram 연결] 상태 파일 없음 — g9-crm-tg-worker 가 꺼져 있거나 시작 중 (sudo g9crm log tg-worker)"]);

      // all well: the line and (kit 0.12.11) the last update received, in KST
      const LAST = "  마지막 수신 2026-10-27 10:02";
      status();
      expect(lines("tg_link_status")).toEqual(["[Telegram 연결] 봇 @g9_example_bot · 웹훅 정상(대기 0) · 회사 계정 허용 1 · 대기 0 · 보류 0 · 첨부 대기 0", LAST]);
      // what needs a hand: "!!" lines (the error time in KST, Telegram's message without control characters)
      status({
        bot: { username: "g9_example_bot", business: false },
        webhook: { set: true, ours: true, pending: 3, last_error_at: "2026-10-15T01:02:03.000Z", last_error: "Wrong response from the webhook: 502 Bad Gateway\u001b[2J\nx", error_kind: null },
        connections: { allowed: 0, pending: 1, denied: 0, disabled: 2, can_reply: 0, extra_rights: 1 },
        inbox: { pending: 2, held: 4, parked: 1 },
        media: { pending: 1, failed: 2, too_large: 1 },
        last_update_at: null,
      });
      expect(lines("tg_link_status")).toEqual([
        // kit 0.12.11 review: connections that are off, as information - none of them an allowed (company) account's
        "[Telegram 연결] 봇 @g9_example_bot · 웹훅 등록됨(대기 3) · 회사 계정 허용 0 · 대기 1 · 꺼진 연결 2 · 보류 4 · 첨부 대기 1",
        "  마지막 수신 아직 없음",
        // kit 0.12.11 (owner 2026-10-26 ② "고객 메세지 수신 불가"): nothing is recorded without an allowed connection that is on
        "!! 허용된 Telegram 회사 계정 연결이 없습니다 — 챗봇 연결 · sudo g9crm tg allow",
        // never a bare `tg allow`: who is waiting first (anyone can connect the public bot), then the id
        "!! 허용 대기 중인 Telegram 계정 1 — sudo g9crm tg status 로 누구인지 확인 → sudo g9crm tg allow <사용자 ID> (모르는 계정은 tg deny <사용자 ID>)",
        "!! 웹훅 오류(10-15 10:02:03): Wrong response from the webhook: 502 Bad Gateway [2J x",
        "!! 봇 권한이 넓습니다 — 휴대폰 앱에서 권한을 끄세요",
        "!! Business Mode 꺼짐 — @BotFather › Bot Settings › Business Mode",
        "!! 처리하지 못한 업데이트 1 — sudo g9crm log tg-worker",
        "  첨부 받기 실패 2 · 20MB 넘음 1 — 다시 받기: sudo g9crm tg media-retry",
      ]);
      // only files over 20 MB: nothing to fetch again (they stay on Telegram)
      status({ media: { pending: 0, failed: 0, too_large: 2 } });
      expect(lines("tg_link_status").at(-1)).toBe("  첨부 받기 실패 0 · 20MB 넘음 2");
      // before the first successful Bot API call (bot / webhook null), a rejected token, another program's webhook
      status({ bot: null, webhook: null });
      expect(lines("tg_link_status")[0]).toBe("[Telegram 연결] 봇 확인 전 · 웹훅 확인 전 · 회사 계정 허용 1 · 대기 0 · 보류 0 · 첨부 대기 0");
      status({ bot: null, webhook: { error_kind: "AUTH" } });
      expect(lines("tg_link_status")).toEqual([
        "[Telegram 연결] 봇 확인 전 · 웹훅 확인 전 · 회사 계정 허용 1 · 대기 0 · 보류 0 · 첨부 대기 0",
        LAST,
        "!! 봇 토큰이 거절됩니다(AUTH) — @BotFather 에서 토큰을 확인한 뒤 sudo g9crm cred set telegram",
      ]);
      status({ webhook: { set: true, ours: false, pending: 0, last_error_at: null, last_error: null, error_kind: "NETWORK" } });
      expect(lines("tg_link_status")).toEqual([
        "[Telegram 연결] 봇 @g9_example_bot · 웹훅이 다른 주소(sudo g9crm tg status) · 회사 계정 허용 1 · 대기 0 · 보류 0 · 첨부 대기 0",
        LAST,
        "!! Bot API 확인 실패(NETWORK) — sudo g9crm log tg-worker",
      ]);
      // an allowed account whose only connection is off: nothing comes (allowed counts connections that are on) - kit 0.12.11:
      // Telegram sends nothing over a connection switched off (the owner, "다른 세션 모두 종료", a lapsed subscription); one
      // "!!" with the fix (switch it on again), not "connect · allow" as well
      status({ connections: { allowed: 0, pending: 0, denied: 0, disabled: 1, allowed_off: 1, can_reply: 0, extra_rights: 0 } });
      expect(lines("tg_link_status")).toEqual([
        "[Telegram 연결] 봇 @g9_example_bot · 웹훅 정상(대기 0) · 회사 계정 허용 0 · 대기 0 · 꺼진 연결 1 · 보류 0 · 첨부 대기 0",
        LAST,
        "!! 허용한 Telegram 회사 계정의 챗봇 연결이 꺼져 있습니다(1) — 그 계정의 Telegram 앱 › 비즈니스 › 챗봇에서 다시 켜기",
      ]);
      // kit 0.12.11 review: a stranger who connected the public bot and switched it off, or the company account's old
      // connection next to one that is on - information only (also from a worker file without allowed_off)
      status({ connections: { allowed: 1, pending: 0, denied: 0, disabled: 2, allowed_off: 0, can_reply: 0, extra_rights: 0 } });
      expect(lines("tg_link_status")).toEqual(["[Telegram 연결] 봇 @g9_example_bot · 웹훅 정상(대기 0) · 회사 계정 허용 1 · 대기 0 · 꺼진 연결 2 · 보류 0 · 첨부 대기 0", LAST]);
      status({ connections: { allowed: 1, pending: 0, denied: 0, disabled: 1, can_reply: 0, extra_rights: 0 } });
      expect(lines("tg_link_status").filter((l) => l.startsWith("!!"))).toEqual([]);
      // a time the file got wrong is never printed as it is
      status({ last_update_at: "not a time\u001b[2J" });
      expect(lines("tg_link_status")[1]).toBe("  마지막 수신 ?");
      status({ webhook: { set: false, ours: false, pending: 0 }, bot: { username: "bad name\u001b[0m", business: true } });
      expect(lines("tg_link_status")[0]).toBe("[Telegram 연결] 봇 ? · 웹훅 없음(등록 전 — sudo g9crm tg webhook) · 회사 계정 허용 1 · 대기 0 · 보류 0 · 첨부 대기 0");
      // a file the worker stopped writing (over 10 minutes), and one that is not JSON
      status({ at: "2020-01-01T00:00:00.000Z" });
      expect(lines("tg_link_status")).toEqual(["[Telegram 연결] 상태 파일이 오래됨(01-01 09:00:00) — sudo g9crm log tg-worker"]);
      status({ at: new Date(Date.now() - 11 * 60_000).toISOString() });
      expect(lines("tg_link_status")[0]).toMatch(/^\[Telegram 연결\] 상태 파일이 오래됨\([0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\) — sudo g9crm log tg-worker$/u);
      status({ at: new Date(Date.now() - 9 * 60_000).toISOString() });
      expect(lines("tg_link_status")[0]).toMatch(/^\[Telegram 연결\] 봇 @g9_example_bot · /u);
      writeFileSync(file, "{not json");
      expect(lines("tg_link_status")).toEqual(["[Telegram 연결] 상태 파일을 읽지 못했습니다 — sudo g9crm log tg-worker"]);
      // webhook mode off: the Telegram address is off too
      writeFileSync(join(etc, "crm.env"), "CRM_WEBHOOK_MODE=\nCRM_PUBLIC_URL=\n");
      expect(lines("tg_webhook_status")).toEqual(["[Telegram 웹훅] 꺼짐 (켜기: Cloud Shell 에서 WEBHOOK_MODE=cloudrun 을 붙여 bootstrap)"]);
      writeFileSync(join(etc, "crm.env"), "CRM_WEBHOOK_MODE=domain\nCRM_PUBLIC_URL=https://wa.example.com\n");
      expect(lines("tg_webhook_status")[0]).toBe("[Telegram 웹훅] 도메인(W1) · https://wa.example.com/webhooks/telegram");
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
 * arguments and the names of its environment variables - the last run's and every run's -, then acts by the `mode`
 * file; `tg-botinfo` acts by the `botinfo` file instead and records the SHA-256 of the TG_BOT_TOKEN it was given, never
 * the token), a stub `systemctl` and a stub `journalctl` (both record their arguments). The Telegram worker's status
 * file would be run/status.json.
 * Kit 0.10.0's commands answer as Parts A and B print them, each by a file (default ok): erp-drive account by
 * `erpaccount`, erp-drive check by `erpcheck`, erp-import by `erpimport` (it records the file it was given: path, modes,
 * owner, SHA-256), tg-user-login by `loginmode` (it reads the code from stdin, records the api id, the phone and the
 * SHA-256 of the api hash in `login`, and hands the `session` file's content over on descriptor 3), tg-user-whoami by
 * `whoami` and tg-user-logout by `logout` (both record the SHA-256 of the session they were given); tg-user-status
 * --brief prints the `tgbrief` file when there is one. Every run also records TG_SEND_ENABLED and ERP_DRIVE_FOLDER (no
 * secrets) in `settings`, and the commands that found descriptor 9 (g9crm's lock) open in `fd9`.
 * A fake `runuser` (first in PATH) records the account each crm command was to run as - `runuser.log`: "<account>
 * <crm args>" - and runs it through the real runuser as root (RUN_AS=root; TG_RUN_AS is left to g9crm's default, an
 * account this machine need not have).
 */
const RUNUSER = which("runuser");
function fakeVm() {
  const root = tmp("g9crm-vm-");
  const etc = join(root, "etc");
  const crmRoot = join(root, "srv");
  const creds = join(crmRoot, ".creds");
  const bin = join(root, "bin");
  const stub = join(root, "stub");
  for (const d of [etc, creds, bin, stub, join(root, "opt/node/bin")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(etc, "crm.env"), `CRM_BUCKET=g9-crm-data-test\nCRM_WEBHOOK_MODE=cloudrun\nCRM_PUBLIC_URL=${RUN_URL}\nWA_SEND_ENABLED=false\nTG_SEND_ENABLED=false\n`);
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
{ env | cut -d= -f1 | sort | tr '\\n' ' '; echo; } >> "$D/node.envs"
echo "TG_SEND_ENABLED=\${TG_SEND_ENABLED-<unset>} ERP_DRIVE_FOLDER=\${ERP_DRIVE_FOLDER-<unset>}" >> "$D/settings"
if [ -e /proc/self/fd/9 ]; then echo "$1" >> "$D/fd9"; fi
echo "$(id -un) $1 $(if [ -r ${creds}/db.env ]; then echo reads-creds; else echo no-creds; fi)" >> "$D/whoran"
act() { cat "$D/$1" 2>/dev/null || echo ok; }
h256() { printf '%s' "$1" | sha256sum | cut -c1-64; }
case "$1" in
  erp-drive)
    # the address to share the folder with (ERP_DRIVE_SA when given), as crm erp-drive account prints it
    if [ "\${2:-}" = account ]; then
      case "$(act erpaccount)" in
        ok) echo "\${ERP_DRIVE_SA:-g9-crm-drive@g9test.iam.gserviceaccount.com}"; exit 0 ;;
        fail) echo "crm: 메타데이터 서버에서 프로젝트 ID 를 읽지 못했습니다" >&2; exit 1 ;;
        *) echo "stub: unknown erpaccount mode" >&2; exit 9 ;;
      esac
    fi
    # crm erp-drive check: the folder and its newest close file on stdout, a failure on stderr
    case "$(act erpcheck)" in
      ok) echo "폴더: G9 원장 마감"; echo "최신 마감 원장: 재고관리대장_원장_마감_20261015.json (1.2 MB · 2026-10-15 18:05 KST 수정)"; exit 0 ;;
      empty) echo "폴더: G9 원장 마감"; echo "마감 원장 파일이 없습니다"; exit 0 ;;
      denied) { echo "Drive 폴더를 확인하지 못했습니다: 권한 없음(403)"; echo "서비스 계정: g9-crm-drive@g9test.iam.gserviceaccount.com"; echo "이 폴더를 위 서비스 계정에 '뷰어'로 공유하세요"; } >&2; exit 1 ;;
      iam) echo "Drive 폴더를 확인하지 못했습니다: VM 서비스 계정이 g9-crm-drive 의 토큰을 만들 권한이 없습니다 — Cloud Shell 에서 bootstrap 을 다시 실행하세요" >&2; exit 1 ;;
      odd) echo "Drive 폴더를 확인했습니다"; exit 0 ;;
      bad) echo "Drive 폴더를 확인하지 못했습니다: 폴더 ID 가 아닙니다" >&2; exit 2 ;;
      *) echo "stub: unknown erpcheck mode" >&2; exit 9 ;;
    esac ;;
  erp-import)
    f=""; prev=""; for a in "$@"; do [ "$prev" = --file ] && f="$a"; prev="$a"; done
    if [ -n "$f" ]; then { echo "$f"; stat -c '%a %u %g' "$f" "$(dirname "$f")"; sha256sum < "$f" | cut -c1-64; } > "$D/import.file"; fi
    n="\${f##*/}"; [ -n "$n" ] || n=재고관리대장_원장_마감_20261015.json
    case "$(act erpimport)" in
      ok) echo "ERP 원장 불러옴: $n · 바이어 2 · 계약 3"; exit 0 ;;
      same) echo "바뀐 것 없음 — $n 은(는) 이미 불러온 원장입니다 (다시 불러오기: --force)"; exit 0 ;;
      fail) echo "ERP 원장 불러오기 실패: JSON 이 아닙니다" >&2; exit 1 ;;
      *) echo "stub: unknown erpimport mode" >&2; exit 9 ;;
    esac ;;
  erp-buyers-status) printf 'erp1\\nerp2\\nerp3\\nerp4\\n'; exit 0 ;;
  stages)
    # kit 0.12.6: crm stages cancel prints the JSON line of the stub's stagecancel file when there is one (else the mode's)
    if [ "\${2:-}" = cancel ] && [ -e "$D/stagecancel" ]; then cat "$D/stagecancel"; echo; exit 0; fi ;;
  tg-user-login)
    echo "id=$TG_USER_API_ID phone=$TG_USER_PHONE hash=$(h256 "$TG_USER_API_HASH")" >> "$D/login"
    echo "Telegram 앱으로 온 로그인 코드:" >&2
    code=""; read -r code || true
    echo "code=$code" >> "$D/login"
    case "$(act loginmode)" in
      ok) printf '%s\\n' "$(cat "$D/session")" >&3; echo "계정: G9 Test @g9_test_co · 사용자 ID …0001"; exit 0 ;;
      refused) echo "로그인하지 못했습니다: 코드가 틀림" >&2; exit 1 ;;
      badinput) echo "TG_USER_PHONE 이 국제 형식이 아닙니다" >&2; exit 2 ;;
      garbage) printf 'not a session\\n' >&3; exit 0 ;;
      nothing) exit 0 ;;
      *) echo "stub: unknown login mode" >&2; exit 9 ;;
    esac ;;
  tg-user-whoami)
    h256 "$TG_USER_SESSION" >> "$D/whoami.session"
    case "$(act whoami)" in
      ok) echo "계정: G9 Test @g9_test_co · 사용자 ID …0001"; exit 0 ;;
      fail) echo "Telegram 에 닿지 못했습니다(NETWORK)" >&2; exit 1 ;;
      *) echo "stub: unknown whoami mode" >&2; exit 9 ;;
    esac ;;
  tg-user-logout)
    [ -n "\${TG_USER_SESSION:-}" ] || { echo "TG_USER_SESSION 이 없습니다" >&2; exit 2; }
    h256 "$TG_USER_SESSION" >> "$D/logout.session"
    case "$(act logout)" in
      ok) echo "로그아웃했습니다(이 VM 의 세션 종료)"; exit 0 ;;
      gone) echo "세션이 이미 끝나 있습니다(AUTH_KEY_UNREGISTERED) — 로그아웃할 것이 없습니다"; exit 0 ;;
      fail) echo "Telegram 에 닿지 못했습니다(NETWORK)" >&2; exit 1 ;;
      *) echo "stub: unknown logout mode" >&2; exit 9 ;;
    esac ;;
  tg-user-status)
    if [ "\${2:-}" = --brief ] && [ -e "$D/tgbrief" ]; then cat "$D/tgbrief"; exit 0; fi
    if [ "\${2:-}" = --brief ]; then echo "연결됨 · G9 Test @g9_test_co · 사용자 ID …0001 · 연락처 저장 3"; echo "발송 꺼짐(sudo g9crm tg send on) · 보낼 차례 0"; echo "오류: 없음"; echo "!! 봇 확인 1"; echo "!! 봇 확인 2"; echo "!! 봇 확인 3"; echo "(일곱째 줄)"
    else echo "[Telegram 계정(MTProto)] 연결됨 · G9 Test @g9_test_co · 사용자 ID …0001"; fi; exit 0 ;;
  tg-contacts-sync) echo "연락처 다시 읽기를 요청했습니다 — 실행 중인 g9-crm-tg-user 가 몇 초 안에 읽습니다(확인: sudo g9crm tg user)"; exit 0 ;;
  templates)
    # kit 0.12.0 (Part B's crm templates): the exact arguments, one per line; list prints the summary line first
    printf '%s\\n' "$@" > "$D/tpl.argv"
    case "$(act tpl)" in
      ok) case "\${2:-}" in
            list) cat "$D/tplsummary" 2>/dev/null || echo "정형 문구: 사용 중 0종 · 승인 대기 11종"
                  echo "T01 v1 · 인사 · 답장 · 승인 대기"; echo "  [ko]"; echo "    {{buyer_name}} 님, 안녕하세요."; exit 0 ;;
            seed) echo "정형 문구 시드: 새로 넣음 T01, T02 — 승인 대기 (문구를 읽고 sudo g9crm templates approve <T01|all>)"; echo "정형 문구: 사용 중 0종 · 승인 대기 11종"; exit 0 ;;
            approve) echo "승인함: \${3:-?} v1 — 사용 중"; exit 0 ;;
            retire) echo "사용 중지: \${3:-?} v1 — 지난 판 (이미 만든 초안의 문구는 그대로)"; exit 0 ;;
            *) echo "stub: unknown templates command" >&2; exit 9 ;;
          esac ;;
      refused) echo "crm: 승인할 정형 문구(승인 대기)가 없습니다 — T05" >&2; exit 2 ;;
      dbdown) echo "crm: connect ECONNREFUSED 127.0.0.1:5432" >&2; exit 1 ;;
      *) echo "stub: unknown tpl mode" >&2; exit 9 ;;
    esac ;;
esac
if [ "$1" = tg-botinfo ]; then
  printf '%s' "$TG_BOT_TOKEN" | sha256sum | cut -c1-64 >> "$D/botinfo.token"
  case "$(cat "$D/botinfo" 2>/dev/null || echo ok)" in
    ok) echo "봇 @g9_example_bot (표시 이름 G9 Example) · Business Mode 켜짐 · 웹훅: 없음"
        echo "웹훅이 없는 봇입니다 — getUpdates 로 이 봇을 쓰는 프로그램(예: 경매 분석 g9-collector 의 알림 봇)이 있으면 웹훅을 거는 순간 그 프로그램이 메시지를 못 받습니다"; exit 0 ;;
    elsewhere) echo "봇 @g9_other_bot (표시 이름 Other Program) · Business Mode 꺼짐 · 웹훅: 다른 주소(hooks.example.net)"
        echo "다른 주소의 웹훅이 걸려 있습니다 — 이 CRM 의 전 주소가 아니면 다른 프로그램이 이 봇을 쓰고 있습니다(그 프로그램의 봇이면 쓰지 마세요)"; exit 0 ;;
    auth) echo "토큰이 맞지 않습니다 — Telegram 이 거절했습니다(Telegram getMe 401 — Unauthorized): @BotFather › /mybots › 봇 › API Token 에서 확인하세요" >&2; exit 1 ;;
    noname) echo "봇 ? · Business Mode 켜짐 · 웹훅: 없음"; exit 0 ;;
    *) echo "stub: unknown botinfo mode" >&2; exit 9 ;;
  esac
fi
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
  apifail) echo "Telegram Bot API 에 닿지 못했습니다(NETWORK)" >&2; exit 1 ;;
  *) echo "stub: unknown mode" >&2; exit 9 ;;
esac
`,
  );
  chmodSync(join(root, "opt/node/bin/node"), 0o755);
  writeFileSync(
    join(bin, "systemctl"),
    `#!/bin/bash\nprintf '%s\\n' "$*" >> ${stub}/systemctl.log\n[ "$1" = is-active ] && [ -e ${stub}/caddy-down ] && exit 3\n[ "$1" = stop ] && [ -e ${stub}/slow-stop ] && sleep 2\nexit 0\n`,
  );
  chmodSync(join(bin, "systemctl"), 0o755);
  writeFileSync(join(bin, "journalctl"), `#!/bin/bash\nprintf '%s\\n' "$*" >> ${stub}/journalctl.log\n`);
  chmodSync(join(bin, "journalctl"), 0o755);
  // runuser -u <account> -- <node> <cli.js> <crm args…>
  writeFileSync(
    join(bin, "runuser"),
    `#!/bin/bash\n[ "$1" = -u ] && [ "$3" = -- ] || { echo "fake runuser: $*" >&2; exit 125; }\nprintf '%s %s\\n' "$2" "\${*:6}" >> ${stub}/runuser.log\nexec ${RUNUSER} -u root -- "\${@:4}"\n`,
  );
  chmodSync(join(bin, "runuser"), 0o755);
  const statusFile = join(root, "run/status.json");
  const importDir = join(root, "run-tmpfs");
  mkdirSync(importDir);
  const env = {
    CRM_ROOT: crmRoot,
    ETC_DIR: etc,
    NODE_PREFIX: join(root, "opt"),
    RUN_AS: "root",
    PATH: `${bin}:${process.env.PATH}`,
    TG_STATUS_FILE: statusFile,
    STUDIO_STATUS_FILE: join(root, "run-studio/status.json"),
    STAGE_STATUS_FILE: join(root, "run-stage/status.json"),
    IMPORT_DIR: importDir,
    TG_CONTACTS_WAIT: "0",
  };
  const read = (f: string) => (existsSync(join(stub, f)) ? readFileSync(join(stub, f), "utf8") : "");
  return {
    root,
    creds,
    crmRoot,
    env,
    setMode: (m: string) => writeFileSync(join(stub, "mode"), m),
    /** what `crm tg-botinfo` answers: ok (no webhook) · elsewhere (another program's webhook) · auth (refused) · noname */
    setBotinfo: (m: string) => writeFileSync(join(stub, "botinfo"), m),
    /** the SHA-256 of each TG_BOT_TOKEN `crm tg-botinfo` was run with */
    botinfoTokens: () => read("botinfo.token").trim().split("\n").filter(Boolean),
    caddyDown: () => writeFileSync(join(stub, "caddy-down"), ""),
    statusFile,
    args: () => read("node.args").trim().split("\n").filter(Boolean),
    envNames: () => read("node.env").trim().split("\n"),
    /** the environment variable names of every node run so far, one list per run */
    allEnvNames: () => read("node.envs").trim().split("\n").filter(Boolean).map((l) => l.trim().split(" ")),
    systemctl: () => read("systemctl.log").trim().split("\n").filter(Boolean),
    journalctl: () => read("journalctl.log").trim().split("\n").filter(Boolean),
    /** the Telegram credential files cred set telegram (and setup, for the ingest role) would write */
    tgFiles: (files: { ingest?: boolean; token?: boolean; hook?: boolean }) => {
      if (files.ingest) writeFileSync(join(creds, "tg-ingest-db.env"), TG_INGEST_URL);
      if (files.token) writeFileSync(join(creds, "tg-token.env"), `TG_BOT_TOKEN=${TG_TOKEN}\n`);
      if (files.hook) writeFileSync(join(creds, "tg-hook.env"), `TG_WEBHOOK_SECRET=${TG_SECRET}\n`);
    },
    g9crm: (args: string, input?: string) => bash(`bash "$G9CRM" ${args}`, { ...env, G9CRM }, input),
    /** g9crm running in the background (stdin stays open for writes): its output so far, and its end (code, signal) */
    start: (args: string[]) => {
      const child = spawn("bash", [G9CRM, ...args], { env: { LANG: "C.UTF-8", HOME: tmpdir(), ...env } });
      let out = "";
      child.stdout.on("data", (b: Buffer) => (out += b.toString()));
      child.stderr.on("data", (b: Buffer) => (out += b.toString()));
      const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((res) => child.on("close", (code, signal) => res({ code, signal })));
      return { child, out: () => out, done };
    },
    lib: (fn: string) => bash(`set -euo pipefail; source "$G9CRM"; ${fn}`, { ...env, G9CRM_LIB: "1", G9CRM }),
    /** kit 0.10.0: how each new crm command answers (see the stub), and what it recorded */
    act: (file: "erpaccount" | "erpcheck" | "erpimport" | "loginmode" | "whoami" | "logout" | "tpl" | "stagecancel", m: string) => writeFileSync(join(stub, file), m),
    /** kit 0.12.0: the summary line `crm templates list` prints first (default: 사용 중 0종 · 승인 대기 11종) */
    setTemplatesSummary: (line: string) => writeFileSync(join(stub, "tplsummary"), `${line}\n`),
    /** the studio service's status file (/run/g9-crm-studio/status.json on the VM) */
    studioStatusFile: join(root, "run-studio/status.json"),
    /** the message stage service's status file (/run/g9-crm-stage/status.json on the VM - kit 0.12.6) */
    stageStatusFile: join(root, "run-stage/status.json"),
    etcDir: etc,
    setSession: (s: string) => writeFileSync(join(stub, "session"), s),
    /** what `crm tg-user-status --brief` prints (default: its seven stub lines - three, three "!!" checks (kit 0.12.10 · 0.12.11), one too many) */
    setBrief: (lines: string[]) => writeFileSync(join(stub, "tgbrief"), lines.map((l) => `${l}\n`).join("")),
    stubFile: (f: string) => read(f),
    lines: (f: string) => read(f).trim().split("\n").filter(Boolean),
    /** [account, crm command] of every crm run so far (the fake runuser's record) */
    runs: () =>
      read("runuser.log")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split(" ").slice(0, 2) as [string, string]),
    /** the session files in .creds: tg-user.env and any pending one */
    tgFilesNow: () => readdirSync(creds).filter((f) => f.startsWith("tg-user")).sort(),
    lockFile: join(creds, ".tg-user.lock"),
    /** another `cred set|clear tg-user` (or the setup) holding the lock - one process; released by the returned function */
    holdLock: () => holdFlock(join(creds, ".tg-user.lock")),
    importDir,
    etc,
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

  it("cred set telegram refuses without the Telegram ingest role, a token of another shape or no typed yes - and writes nothing", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      // an install older than 0.9.0: no role crm_tg_ingest yet
      const old = vm.g9crm("cred set telegram", `${TG_TOKEN}\nyes\n`);
      expect(old).toMatchObject({ code: 1, stdout: expect.stringContaining("bootstrap 을 다시 실행하세요(키트 0.9.0 설치)") });
      vm.tgFiles({ ingest: true });
      const before = readdirSync(vm.creds).sort();
      expect(before).toEqual(["db.env", "ingest-db.env", "tg-ingest-db.env", "wa-hook.env"]);
      for (const [input, msg] of [
        ["not-a-token\nyes\n", "형식이 맞지 않습니다"],
        ["12345:short-tail\nyes\n", "형식이 맞지 않습니다"],
        [`${TG_TOKEN}x;id\nyes\n`, "형식이 맞지 않습니다"],
        [`${TG_TOKEN}\r\nyes\n`, "형식이 맞지 않습니다"],
        [`bot${TG_TOKEN}\nyes\n`, "형식이 맞지 않습니다"],
        [`${TG_TOKEN}\nno\n`, "그만뒀습니다"],
        [`${TG_TOKEN}\nYES\n`, "그만뒀습니다"],
        [`${TG_TOKEN}\ny\n`, "그만뒀습니다"],
        [`${TG_TOKEN}\n`, "그만뒀습니다"],
        ["", "형식이 맞지 않습니다"],
      ] as const) {
        const r = vm.g9crm("cred set telegram", input);
        expect([JSON.stringify(input), r.code]).toEqual([JSON.stringify(input), 2]);
        expect(r.stdout).toContain(msg);
        expect(r.stdout + r.stderr).not.toContain(TG_TOKEN.split(":")[1]!);
        expect(readdirSync(vm.creds).sort()).toEqual(before);
      }
      // the warning about the auction-analysis alert bot comes before the token is asked for
      expect(old.stdout).not.toContain("경매 분석");
      const r = vm.g9crm("cred set telegram", `${TG_TOKEN}\nno\n`);
      expect(r.stdout).toContain("경매 분석(g9-collector)의 알림 봇");
      expect(r.stdout).toContain("sudo g9 cred set telegram");
      expect(r.stdout).toContain("getUpdates");
      expect(r.stdout).not.toContain("새로 만든 봇입니까");
      // a well-formed token is shown (which bot, its webhook) before the yes question; a bad shape never reaches crm
      expect(r.stdout.indexOf("봇 @g9_example_bot (표시 이름 G9 Example) · Business Mode 켜짐 · 웹훅: 없음")).toBeGreaterThan(r.stdout.indexOf("getUpdates"));
      expect(r.stdout.indexOf("이 봇(@g9_example_bot)을 CRM Telegram 수신에 씁니까? 경매 분석 알림 봇이면 안 됩니다 (yes 입력)")).toBeGreaterThan(r.stdout.indexOf("웹훅: 없음"));
      expect(vm.args()).toEqual(Array(5).fill("tg-botinfo"));
      expect(vm.botinfoTokens()).toEqual(Array(5).fill(createHash("sha256").update(TG_TOKEN).digest("hex")));
      expect(vm.systemctl()).toEqual([]);
    } finally {
      vm.cleanup();
    }
  });

  it("cred set telegram shows the token's bot BEFORE saving (the token in that one run's environment only) and saves nothing when Telegram refuses it or no bot comes back", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      vm.tgFiles({ ingest: true });
      const before = readdirSync(vm.creds).sort();
      // a refused token: crm's reason, then nothing saved (2) - the yes question is never asked
      vm.setBotinfo("auth");
      const refused = vm.g9crm("cred set telegram", `${TG_TOKEN}\nyes\n`);
      expect(refused.code).toBe(2);
      expect(refused.stderr).toContain("토큰이 맞지 않습니다");
      expect(refused.stdout).toContain("이 토큰의 봇을 확인하지 못했습니다(위 메시지) — 저장하지 않았습니다.");
      expect(refused.stdout).not.toContain("수신에 씁니까");
      // an answer without a bot username: nothing saved either
      vm.setBotinfo("noname");
      const noname = vm.g9crm("cred set telegram", `${TG_TOKEN}\nyes\n`);
      expect(noname.code).toBe(2);
      expect(noname.stdout).toContain("저장하지 않았습니다");
      expect(noname.stdout).not.toContain("수신에 씁니까");
      // another program's webhook: shown with its host, then the operator decides (here: no)
      vm.setBotinfo("elsewhere");
      const busy = vm.g9crm("cred set telegram", `${TG_TOKEN}\nno\n`);
      expect(busy.code).toBe(2);
      expect(busy.stdout).toContain("봇 @g9_other_bot (표시 이름 Other Program) · Business Mode 꺼짐 · 웹훅: 다른 주소(hooks.example.net)\n");
      expect(busy.stdout).toContain("이 봇(@g9_other_bot)을 CRM Telegram 수신에 씁니까? 경매 분석 알림 봇이면 안 됩니다 (yes 입력)\n");
      expect(busy.stdout).toContain("그만뒀습니다 — 저장하지 않았습니다.");
      expect(readdirSync(vm.creds).sort()).toEqual(before);
      expect(vm.systemctl()).toEqual([]);

      // what crm got: the typed token through its environment (hash only recorded) with crm.env - never as an argument,
      // never a credential file, the database or the webhook secret
      expect(vm.args()).toEqual(["tg-botinfo", "tg-botinfo", "tg-botinfo"]);
      expect(vm.botinfoTokens()).toEqual(Array(3).fill(createHash("sha256").update(TG_TOKEN).digest("hex")));
      for (const names of vm.allEnvNames()) {
        for (const k of ["TG_BOT_TOKEN", "CRM_PUBLIC_URL", "TG_SEND_ENABLED"]) expect(names).toContain(k);
        for (const k of ["CRM_DATABASE_URL", "TG_WEBHOOK_SECRET", "CRM_TG_INGEST_DATABASE_URL", "CRM_WA_INGEST_DATABASE_URL", "WA_APP_SECRET"]) expect(names).not.toContain(k);
      }
      for (const r of [refused, noname, busy]) {
        expect(r.stdout + r.stderr).not.toContain(TG_TOKEN);
        expect(r.stdout + r.stderr).not.toContain(TG_TOKEN.split(":")[1]!);
      }
      expect(readFileSync(join(vm.root, "stub/node.args"), "utf8")).not.toContain(TG_TOKEN.split(":")[1]!);
    } finally {
      vm.cleanup();
    }
  });

  it("cred set telegram stores the token and a new 64-hex secret (0600, never shown), starts both services and registers the webhook with the token and the secret only", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      vm.tgFiles({ ingest: true });
      // a change of public address the setup still had to register (another bot's, or this one's) is settled once the
      // webhook is registered at the current address
      const mark = join(vm.crmRoot, ".tg-webhook-prev");
      writeFileSync(mark, "https://wa.example.com\n", { mode: 0o600 });
      const r = vm.g9crm("cred set telegram", `${TG_TOKEN}\nyes\n`);
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(existsSync(mark)).toBe(false);
      expect(readFileSync(join(vm.creds, "tg-token.env"), "utf8")).toBe(`TG_BOT_TOKEN=${TG_TOKEN}\n`);
      const hook = readFileSync(join(vm.creds, "tg-hook.env"), "utf8");
      expect(hook).toMatch(/^TG_WEBHOOK_SECRET=[0-9a-f]{64}\n$/u);
      const secret = hook.trim().slice("TG_WEBHOOK_SECRET=".length);
      for (const f of ["tg-token.env", "tg-hook.env"]) expect([f, mode(join(vm.creds, f))]).toEqual([f, 0o600]);
      for (const s of [TG_TOKEN, TG_TOKEN.split(":")[1]!, secret]) expect(r.stdout).not.toContain(s);
      expect(vm.systemctl()).toEqual(["enable g9-crm-tg-webhook", "restart g9-crm-tg-webhook", "enable g9-crm-tg-worker", "restart g9-crm-tg-worker", "is-active --quiet caddy"]);
      expect(r.stdout).toContain("Telegram 웹훅 다시 시작 (127.0.0.1:8793");
      // the bot was shown and confirmed before anything was saved
      expect(r.stdout.indexOf("이 봇(@g9_example_bot)을 CRM Telegram 수신에 씁니까?")).toBeGreaterThan(r.stdout.indexOf("봇 @g9_example_bot (표시 이름 G9 Example)"));
      expect(r.stdout.indexOf("저장했습니다(tg-token.env · tg-hook.env")).toBeGreaterThan(r.stdout.indexOf("수신에 씁니까?"));
      // setWebhook at once (a new secret only works after it): the token and the secret, no database, no WhatsApp value
      expect(vm.args()).toEqual(["tg-botinfo", "tg-setwebhook"]);
      const names = vm.envNames();
      for (const k of ["TG_BOT_TOKEN", "TG_WEBHOOK_SECRET", "CRM_PUBLIC_URL", "TG_SEND_ENABLED"]) expect(names).toContain(k);
      for (const k of ["CRM_DATABASE_URL", "CRM_TG_INGEST_DATABASE_URL", "CRM_WA_INGEST_DATABASE_URL", "WA_APP_SECRET", "WA_WEBHOOK_VERIFY_TOKEN", "ANTHROPIC_API_KEY"]) expect(names).not.toContain(k);
      expect(r.stdout).toContain("line1"); // crm's own report is passed through
      // again: a new secret every time (rotation), the same token file
      expect(vm.g9crm("cred set telegram", `${TG_TOKEN}\nyes\n`).code).toBe(0);
      const again = readFileSync(join(vm.creds, "tg-hook.env"), "utf8");
      expect(again).toMatch(/^TG_WEBHOOK_SECRET=[0-9a-f]{64}\n$/u);
      expect(again).not.toBe(hook);
      expect(vm.args()).toEqual(["tg-botinfo", "tg-setwebhook", "tg-botinfo", "tg-setwebhook"]);
    } finally {
      vm.cleanup();
    }
  });

  it("cred set telegram leaves setWebhook as the next step without a public URL or caddy, and passes a failed setWebhook's exit code on (files kept)", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      vm.tgFiles({ ingest: true });
      vm.caddyDown();
      // nothing registered in any of these runs: the setup's pending change of public address stays
      const mark = join(vm.crmRoot, ".tg-webhook-prev");
      writeFileSync(mark, "https://wa.example.com\n", { mode: 0o600 });
      const down = vm.g9crm("cred set telegram", `${TG_TOKEN}\nyes\n`);
      expect(down.code).toBe(0);
      expect(down.stdout).toContain("caddy 가 꺼져 있어");
      expect(down.stdout).toContain("다음: 그 뒤 sudo g9crm tg webhook");
      expect(vm.args()).toEqual(["tg-botinfo"]);
      expect(existsSync(join(vm.creds, "tg-token.env"))).toBe(true);
      writeFileSync(join(vm.env.ETC_DIR, "crm.env"), "CRM_WEBHOOK_MODE=\nCRM_PUBLIC_URL=\nTG_SEND_ENABLED=false\n");
      const off = vm.g9crm("cred set telegram", `${TG_TOKEN}\nyes\n`);
      expect(off.code).toBe(0);
      expect(off.stdout).toContain("WEBHOOK_MODE=cloudrun");
      expect(vm.args()).toEqual(["tg-botinfo", "tg-botinfo"]);
      // Telegram unreachable / refused: the command fails with crm's exit code, the files stay for `tg webhook`
      writeFileSync(join(vm.env.ETC_DIR, "crm.env"), `CRM_WEBHOOK_MODE=cloudrun\nCRM_PUBLIC_URL=${RUN_URL}\nTG_SEND_ENABLED=false\n`);
      rmSync(join(vm.root, "stub/caddy-down"));
      for (const [m, code] of [["apifail", 1], ["refused", 2]] as const) {
        vm.setMode(m);
        const r = vm.g9crm("cred set telegram", `${TG_TOKEN}\nyes\n`);
        expect([m, r.code]).toEqual([m, code]);
        expect(r.stdout).toContain("웹훅 등록이 끝나지 않았습니다(위 메시지) — 고친 뒤 sudo g9crm tg webhook");
        expect(readFileSync(join(vm.creds, "tg-token.env"), "utf8")).toBe(`TG_BOT_TOKEN=${TG_TOKEN}\n`);
      }
      expect(vm.args()).toEqual(["tg-botinfo", "tg-botinfo", "tg-botinfo", "tg-setwebhook", "tg-botinfo", "tg-setwebhook"]);
      expect(readFileSync(mark, "utf8")).toBe("https://wa.example.com\n");
    } finally {
      vm.cleanup();
    }
  });

  it("tg webhook [--force | off]: preconditions like wa connect, the token and the secret only (off: the token only), exit codes passed on", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      expect(vm.g9crm("tg webhook")).toMatchObject({ code: 1, stdout: expect.stringContaining("먼저 sudo g9crm cred set telegram") });
      expect(vm.g9crm("tg webhook off")).toMatchObject({ code: 1, stdout: expect.stringContaining("봇 토큰이 없습니다") });
      vm.tgFiles({ ingest: true, token: true });
      expect(vm.g9crm("tg webhook").code).toBe(1); // the secret is missing
      vm.tgFiles({ hook: true });
      expect(vm.args()).toEqual([]);

      // the setup's pending change of public address (setup_crm_vm.sh TG_PREV_MARK, root 0600): settled by a
      // registration that worked, kept after one that did not (the next setup run tries again)
      const mark = join(vm.crmRoot, ".tg-webhook-prev");
      const pendingChange = () => writeFileSync(mark, "https://wa.example.com\n", { mode: 0o600 });
      pendingChange();
      expect(vm.g9crm("tg webhook").code).toBe(0);
      expect(existsSync(mark)).toBe(false);
      pendingChange();
      expect(vm.g9crm("tg webhook --force").code).toBe(0);
      expect(existsSync(mark)).toBe(false);
      expect(vm.args()).toEqual(["tg-setwebhook", "tg-setwebhook --force"]);
      const names = vm.envNames();
      for (const k of ["TG_BOT_TOKEN", "TG_WEBHOOK_SECRET", "CRM_PUBLIC_URL"]) expect(names).toContain(k);
      for (const k of ["CRM_DATABASE_URL", "CRM_TG_INGEST_DATABASE_URL", "CRM_WA_INGEST_DATABASE_URL", "WA_APP_SECRET"]) expect(names).not.toContain(k);
      pendingChange();
      vm.setMode("refused");
      expect(vm.g9crm("tg webhook").code).toBe(2); // e.g. another URL is set: crm refuses without --force
      vm.setMode("apifail");
      expect(vm.g9crm("tg webhook --force").code).toBe(1);
      expect(existsSync(mark)).toBe(true);

      // off: deleteWebhook needs neither caddy nor the public URL, and never sees the secret; once it worked no webhook
      // is left on an old address - the pending change is settled too (not after a failure)
      vm.caddyDown();
      writeFileSync(join(vm.env.ETC_DIR, "crm.env"), "CRM_WEBHOOK_MODE=\nCRM_PUBLIC_URL=\nTG_SEND_ENABLED=false\n");
      expect(vm.g9crm("tg webhook off").code).toBe(1);
      expect(existsSync(mark)).toBe(true);
      vm.setMode("lines");
      expect(vm.g9crm("tg webhook off").code).toBe(0);
      expect(existsSync(mark)).toBe(false);
      expect(vm.args().at(-1)).toBe("tg-unsetwebhook");
      expect(vm.envNames()).toContain("TG_BOT_TOKEN");
      for (const k of ["TG_WEBHOOK_SECRET", "CRM_DATABASE_URL", "CRM_TG_INGEST_DATABASE_URL"]) expect(vm.envNames()).not.toContain(k);
      const runs = vm.args().length;
      expect(vm.g9crm("tg webhook")).toMatchObject({ code: 1, stdout: expect.stringContaining("WEBHOOK_MODE=cloudrun") });
      writeFileSync(join(vm.env.ETC_DIR, "crm.env"), `CRM_WEBHOOK_MODE=cloudrun\nCRM_PUBLIC_URL=${RUN_URL}\n`);
      expect(vm.g9crm("tg webhook")).toMatchObject({ code: 1, stdout: expect.stringContaining("caddy 가 꺼져 있어") });
      for (const bad of ["tg webhook --forse", "tg webhook on", "tg webhook off now", "tg webhook --force --force", "tg", "tg bogus", "tg status --brief", "tg status --remote"]) {
        const r = vm.g9crm(bad);
        expect([bad, r.code]).toEqual([bad, 2]);
        expect(r.stdout).toContain("sudo g9crm tg");
      }
      expect(vm.args()).toHaveLength(runs);
    } finally {
      vm.cleanup();
    }
  });

  it("tg status: the database part with db.env, the remote part only with the token; never the secret or the ingest role", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      expect(vm.g9crm("tg status")).toMatchObject({ code: 0, stdout: "line1\nline2\nline3\nline4\n" });
      expect(vm.args()).toEqual(["tg-status"]);
      expect(vm.envNames()).toContain("CRM_DATABASE_URL");
      expect(vm.envNames()).not.toContain("TG_BOT_TOKEN");
      vm.tgFiles({ ingest: true, token: true, hook: true });
      expect(vm.g9crm("tg status").code).toBe(0);
      expect(vm.args().at(-1)).toBe("tg-status --remote");
      for (const k of ["CRM_DATABASE_URL", "TG_BOT_TOKEN"]) expect(vm.envNames()).toContain(k);
      for (const k of ["TG_WEBHOOK_SECRET", "CRM_TG_INGEST_DATABASE_URL", "WA_APP_SECRET"]) expect(vm.envNames()).not.toContain(k);
      vm.setMode("apifail");
      expect(vm.g9crm("tg status").code).toBe(1);
    } finally {
      vm.cleanup();
    }
  });

  it("tg allow [<id>] / tg deny <id>: database only, ids of 5-20 digits, anything else refused before crm runs", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      vm.tgFiles({ ingest: true, token: true, hook: true });
      expect(vm.g9crm("tg allow").code).toBe(0);
      expect(vm.g9crm("tg allow 7000000001").code).toBe(0);
      expect(vm.g9crm("tg deny 7000000002").code).toBe(0);
      expect(vm.g9crm("tg allow 12345").code).toBe(0);
      expect(vm.g9crm(`tg allow ${"9".repeat(20)}`).code).toBe(0);
      expect(vm.args()).toEqual(["tg-allow", "tg-allow --user 7000000001", "tg-deny --user 7000000002", "tg-allow --user 12345", `tg-allow --user ${"9".repeat(20)}`]);
      for (const names of vm.allEnvNames()) {
        expect(names).toContain("CRM_DATABASE_URL");
        for (const k of ["TG_BOT_TOKEN", "TG_WEBHOOK_SECRET", "CRM_TG_INGEST_DATABASE_URL"]) expect(names).not.toContain(k);
      }
      for (const bad of ["tg allow 1234", `tg allow ${"9".repeat(21)}`, "tg allow abc", "tg allow 7000000001x", "tg allow -7000000001", "tg allow '7000000001;id'", "tg allow '7000000001 7000000002'", "tg allow 7000000001 7000000002", "tg allow ''", "tg deny", "tg deny abc", "tg deny 7000000001 7000000002", "tg deny ''"]) {
        const r = vm.g9crm(bad);
        expect([bad, r.code]).toEqual([bad, 2]);
        expect(r.stdout).toMatch(/sudo g9crm tg (allow|deny) <사용자 ID>/u);
      }
      expect(vm.args()).toHaveLength(5);
      // no id: crm allows nothing - it lists the accounts waiting with their allow / deny lines and exits 2, passed on
      vm.setMode("refused");
      expect(vm.g9crm("tg allow").code).toBe(2);
      expect(vm.args().at(-1)).toBe("tg-allow");
    } finally {
      vm.cleanup();
    }
  });

  it("tg media-retry: the failed attachments back in line - database only, no token, the exit code passed on", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      vm.tgFiles({ ingest: true, token: true, hook: true });
      expect(vm.g9crm("tg media-retry")).toMatchObject({ code: 0, stdout: "line1\nline2\nline3\nline4\n" });
      expect(vm.args()).toEqual(["tg-media-retry"]);
      expect(vm.envNames()).toContain("CRM_DATABASE_URL");
      for (const k of ["TG_BOT_TOKEN", "TG_WEBHOOK_SECRET", "CRM_TG_INGEST_DATABASE_URL", "WA_APP_SECRET"]) expect(vm.envNames()).not.toContain(k);
      for (const bad of ["tg media-retry now", "tg media-retry --all"]) {
        const r = vm.g9crm(bad);
        expect([bad, r.code]).toEqual([bad, 2]);
        expect(r.stdout).toContain("sudo g9crm tg media-retry");
      }
      expect(vm.args()).toHaveLength(1);
      vm.setMode("apifail");
      expect(vm.g9crm("tg media-retry").code).toBe(1);
      // the usage of `tg` names it
      expect(vm.g9crm("tg bogus").stdout).toContain("tg allow <사용자 ID> | tg deny <사용자 ID> | tg media-retry");
    } finally {
      vm.cleanup();
    }
  });

  it("log tg-webhook | tg-worker follows that unit; cred set anthropic restarts the Telegram worker too; the help names the Telegram commands", () => {
    const vm = fakeVm();
    try {
      expect(vm.g9crm("log tg-webhook").code).toBe(0);
      expect(vm.g9crm("log tg-worker").code).toBe(0);
      expect(vm.journalctl()).toEqual(["-u g9-crm-tg-webhook -f -n 50 --no-pager", "-u g9-crm-tg-worker -f -n 50 --no-pager"]);
      const bad = vm.g9crm("log tg");
      expect(bad.code).toBe(2);
      expect(bad.stdout).toContain("tg-webhook|tg-worker");

      vm.setMode("lines");
      const key = "sk-ant-test-not-real-000000000000";
      const r = vm.g9crm("cred set anthropic", `${key}\n`);
      expect(r.code).toBe(0);
      expect(r.stdout).not.toContain(key);
      expect(vm.systemctl()).toEqual([
        "is-enabled --quiet g9-crm-admin",
        "restart g9-crm-admin",
        "is-enabled --quiet g9-crm-wa-worker",
        "restart g9-crm-wa-worker",
        "is-enabled --quiet g9-crm-tg-worker",
        "restart g9-crm-tg-worker",
        // kit 0.12.6: the message stage service runs once the key is there
        "enable g9-crm-stage",
        "restart g9-crm-stage",
      ]);

      const help = vm.g9crm("--help").stdout;
      for (const s of ["log [admin|sync|wa-webhook|wa-worker|tg-webhook|tg-worker|tg-user|web-posts|studio|stage|caddy]", "cred set telegram", "tg webhook [--force]", "tg webhook off", "tg status", "tg allow <사용자 ID>", "tg deny <사용자 ID>", "tg media-retry", "경매 분석 알림 봇은 안 됨"]) expect(help).toContain(s);
      // allowing needs the id; the bot is shown before its token is saved (no "new bot" requirement)
      for (const s of ["tg allow [<", "새로 만든 봇의 토큰"]) expect(help).not.toContain(s);
      expect(help).toContain("ID 없이 tg allow 는 대기 중인 계정과 그 명령만 보여 줌(허용하지 않음)");
      const usage = vm.g9crm("cred bogus");
      expect([usage.code, usage.stdout]).toEqual([2, expect.stringContaining("cred set telegram")]);
    } finally {
      vm.cleanup();
    }
  });

  it("status: both send flags, the WhatsApp sections as before, then [Telegram 웹훅] and [Telegram 연결] (with and without the worker's file) - no run sees the bot token", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      const wa = vm.lib("webhook_status; link_status").stdout;
      const statusLines = () => {
        const r = vm.g9crm("status");
        expect([r.code, r.stderr]).toEqual([0, ""]);
        expect(r.stdout).not.toContain(TG_TOKEN.split(":")[1]!);
        expect(r.stdout).not.toContain(TG_SECRET);
        return r.stdout;
      };
      const before = statusLines();
      expect(before).toContain("\n[발송] WA_SEND_ENABLED=false · TG_SEND_ENABLED=false (false = 아무것도 보내지 않음)\n");
      // the WhatsApp lines are byte for byte what webhook_status / link_status print, and Telegram follows them
      expect(before).toContain(
        wa +
          `[Telegram 웹훅] Cloud Run 전달(W2′ — WhatsApp 과 같은 중계) · ${RUN_URL}/webhooks/telegram\n` +
          "  수신기 꺼짐 — sudo g9crm cred set telegram (CRM 에 쓸 봇의 토큰 — 경매 분석 알림 봇은 안 됨)\n" +
          "[Telegram 연결] 작업 꺼짐 — sudo g9crm cred set telegram\n" +
          "[Telegram 계정(MTProto)] 세션 없음 — sudo g9crm cred set tg-user (연락처를 ERP 바이어와 잇기 · 승인한 메시지 발송)\n" +
          "[ERP 접속 포인트]\n",
      );
      for (const u of ["g9-crm-tg-webhook", "g9-crm-tg-worker"]) expect(vm.systemctl()).toContain(`is-active ${u}`);
      expect(before).toMatch(/\n {2}tg-ingest-db {2}없음\n {2}tg-hook {7}없음\n {2}tg-token {6}없음\n/u);

      vm.tgFiles({ ingest: true, token: true, hook: true });
      expect(statusLines()).toContain("[Telegram 연결] 상태 파일 없음 — g9-crm-tg-worker 가 꺼져 있거나 시작 중 (sudo g9crm log tg-worker)\n");
      mkdirSync(join(vm.root, "run"));
      writeFileSync(
        vm.statusFile,
        JSON.stringify({
          at: new Date().toISOString(),
          bot: { username: "g9_example_bot", business: true },
          webhook: { set: true, ours: true, pending: 0, last_error_at: null, last_error: null, error_kind: null },
          connections: { allowed: 1, pending: 1, denied: 0, disabled: 0, can_reply: 0, extra_rights: 0 },
          inbox: { pending: 0, held: 2, parked: 0 },
          media: { pending: 0, failed: 0, too_large: 0 },
          last_update_at: null,
        }),
      );
      const after = statusLines();
      expect(after).toContain(
        `[Telegram 웹훅] Cloud Run 전달(W2′ — WhatsApp 과 같은 중계) · ${RUN_URL}/webhooks/telegram\n` +
          "  수신기 켬(127.0.0.1:8793 — 비밀 헤더가 맞는 Business 업데이트만 보관) · 등록 확인: sudo g9crm tg status\n" +
          "[Telegram 연결] 봇 @g9_example_bot · 웹훅 정상(대기 0) · 회사 계정 허용 1 · 대기 1 · 보류 2 · 첨부 대기 0\n" +
          // kit 0.12.11: the last update received
          "  마지막 수신 아직 없음\n" +
          "!! 허용 대기 중인 Telegram 계정 1 — sudo g9crm tg status 로 누구인지 확인 → sudo g9crm tg allow <사용자 ID> (모르는 계정은 tg deny <사용자 ID>)\n" +
          "[Telegram 계정(MTProto)] 세션 없음 — sudo g9crm cred set tg-user (연락처를 ERP 바이어와 잇기 · 승인한 메시지 발송)\n" +
          "[ERP 접속 포인트]\n",
      );
      // status never runs crm with the bot token or the webhook secret (it reads the worker's file)
      expect(vm.allEnvNames().length).toBeGreaterThan(0);
      for (const names of vm.allEnvNames()) for (const k of ["TG_BOT_TOKEN", "TG_WEBHOOK_SECRET"]) expect(names).not.toContain(k);
    } finally {
      vm.cleanup();
    }
  });

  // ---------------------------------------------------------------- kit 0.10.0: the ERP ledger from Google Drive

  it("status [마지막 동기화]: the last pass line of g9-crm-sync, not a web API or thumbnail line logged after it", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      writeFileSync(
        join(vm.root, "bin/journalctl"),
        "#!/bin/bash\ncase \"$*\" in *\"-u g9-crm-sync -n 400\"*) printf '%s\\n' 'cloud-sync requests=0 ok=0 rejected=0 deferred=0' 'cloud-sync requests=2 ok=2 rejected=0 deferred=0' 'cloud-sync search thumbs job=abc vis=2' 'web-api route=me status=404 reason=route_not_found' ;; esac\nexit 0\n",
      );
      expect(vm.g9crm("status").stdout).toContain("\n[마지막 동기화] cloud-sync requests=2 ok=2 rejected=0 deferred=0\n");
    } finally {
      vm.cleanup();
    }
  });

  it("erp drive without an argument: the folder in erp.env and the address to share it with, as crm erp-drive account names it (erp.env's ERP_DRIVE_SA honoured, no database) - nothing changed", () => {
    const vm = fakeVm();
    try {
      const none = vm.g9crm("erp drive");
      expect([none.code, none.stderr]).toEqual([0, ""]);
      expect(none.stdout.split("\n")).toEqual([
        "ERP 마감 원장 폴더: 없음 — 자동 읽기 꺼짐 (켜기: sudo g9crm erp drive <폴더 URL 또는 ID>)",
        "공유 대상(뷰어): g9-crm-drive@g9test.iam.gserviceaccount.com",
        "  Google Drive(웹)에서 그 폴더 › 공유 › 위 주소를 '뷰어'로 추가 — 폴더의 재고관리대장_원장_마감_YYYYMMDD.json 중 날짜가 가장 늦은 것을 읽음",
        // the address is outside the folder's Workspace, which may forbid that
        "  공유가 막히면(회사 Workspace 의 외부 공유 제한) Workspace 관리자에게 이 주소와의 공유를 허용해 달라고 하세요",
        "",
      ]);
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\n`);
      expect(vm.g9crm("erp drive").stdout.split("\n")[0]).toBe(`ERP 마감 원장 폴더: https://drive.google.com/drive/folders/${FOLDER} — 자동 읽기 켬 (끄기: sudo g9crm erp drive off)`);
      // a folder address put into erp.env by hand is read like crm reads it
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=https://drive.google.com/drive/folders/${FOLDER}?usp=sharing\n`);
      expect(vm.g9crm("erp drive").stdout.split("\n")[0]).toBe(`ERP 마감 원장 폴더: https://drive.google.com/drive/folders/${FOLDER} — 자동 읽기 켬 (끄기: sudo g9crm erp drive off)`);
      // ERP_DRIVE_SA in erp.env reaches crm; an answer that is no service account's address is not passed on
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\nERP_DRIVE_SA=erp-reader@other-proj.iam.gserviceaccount.com\n`);
      expect(vm.g9crm("erp drive").stdout).toContain("\n공유 대상(뷰어): erp-reader@other-proj.iam.gserviceaccount.com\n");
      expect(vm.envNames()).toContain("ERP_DRIVE_SA");
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\nERP_DRIVE_SA=someone@example.com\n`);
      expect(vm.g9crm("erp drive").stdout).toContain("\n공유 대상(뷰어): 알 수 없음 — Cloud Shell 의 bootstrap 요약에서 'ERP 원장 폴더 공유 대상(뷰어)' 줄을 보세요\n");
      // crm cannot say (no metadata server): its reason on the terminal, still exit 0
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\n`);
      vm.act("erpaccount", "fail");
      const failed = vm.g9crm("erp drive");
      expect([failed.code, failed.stderr]).toEqual([0, "crm: 메타데이터 서버에서 프로젝트 ID 를 읽지 못했습니다\n"]);
      expect(failed.stdout).toContain("\n공유 대상(뷰어): 알 수 없음");
      expect(vm.args()).toEqual(Array(6).fill("erp-drive account"));
      for (const names of vm.allEnvNames()) for (const k of ["CRM_DATABASE_URL", "TG_USER_SESSION", "WA_APP_SECRET"]) expect(names).not.toContain(k);
      expect(vm.systemctl()).toEqual([]);
    } finally {
      vm.cleanup();
    }
  });

  it("erp drive <folder URL>: crm erp-drive check on the ID first (no database, no secret), its result shown, erp.env (0644) written only after yes, the bridge restarted; off removes it", () => {
    const vm = fakeVm();
    try {
      const r = vm.g9crm(`erp drive 'https://drive.google.com/drive/folders/${FOLDER}?usp=sharing'`, "yes\n");
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(vm.args()).toEqual([`erp-drive check --folder ${FOLDER}`]);
      const names = vm.envNames();
      expect(names).toContain("CRM_BUCKET");
      for (const k of ["CRM_DATABASE_URL", "WA_APP_SECRET", "TG_BOT_TOKEN", "TG_USER_SESSION"]) expect(names).not.toContain(k);
      // the folder and its newest close file, then the question, then the file
      expect(r.stdout).toContain("폴더: G9 원장 마감\n최신 마감 원장: 재고관리대장_원장_마감_20261015.json (1.2 MB · 2026-10-15 18:05 KST 수정)\n");
      expect(r.stdout.indexOf("이 폴더(G9 원장 마감)를 ERP 마감 원장 폴더로 씁니까?")).toBeGreaterThan(r.stdout.indexOf("최신 마감 원장"));
      expect(r.stdout.indexOf(`저장했습니다(${vm.etc}/erp.env).`)).toBeGreaterThan(r.stdout.indexOf("씁니까?"));
      const erpEnv = () => readFileSync(join(vm.etc, "erp.env"), "utf8").split("\n").filter((l) => !l.startsWith("#"));
      expect(erpEnv()).toEqual([`ERP_DRIVE_FOLDER=${FOLDER}`, ""]);
      expect(mode(join(vm.etc, "erp.env"))).toBe(0o644);
      expect(vm.systemctl()).toEqual(["is-enabled --quiet g9-crm-sync", "restart g9-crm-sync"]);
      expect(r.stdout).toContain("다시 시작: g9-crm-sync\n첫 불러오기는 1분 안에 돕니다 — 바로: sudo g9crm erp import");
      // a folder without a close file yet is still that folder (the ERP writes one later); a hand-set interval and reader
      // account are carried over, nothing else of the old file; the check saw that reader account
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\nERP_DRIVE_INTERVAL_MIN=60\nERP_DRIVE_SA=erp-reader@other-proj.iam.gserviceaccount.com\nTG_SEND_ENABLED=true\n`);
      vm.act("erpcheck", "empty");
      const shared = "0ABcdEfGhIjKlUk9PVA";
      expect(vm.g9crm(`erp drive https://drive.google.com/drive/u/1/folders/${shared}`, "yes\n").code).toBe(0);
      expect(vm.args().at(-1)).toBe(`erp-drive check --folder ${shared}`);
      expect(vm.envNames()).toContain("ERP_DRIVE_SA");
      expect(erpEnv()).toEqual([`ERP_DRIVE_FOLDER=${shared}`, "ERP_DRIVE_INTERVAL_MIN=60", "ERP_DRIVE_SA=erp-reader@other-proj.iam.gserviceaccount.com", ""]);
      expect(readdirSync(vm.etc).sort()).toEqual(["crm.env", "erp.env", "wa-app.env"]);
      // off: the file goes and the bridge restarts; once more: nothing to do
      const off = vm.g9crm("erp drive off");
      expect([off.code, off.stdout]).toEqual([0, `ERP 원장 자동 읽기를 껐습니다(${vm.etc}/erp.env 지움) — 다시 켜기: sudo g9crm erp drive <폴더 URL 또는 ID>\n다시 시작: g9-crm-sync\n`]);
      expect(existsSync(join(vm.etc, "erp.env"))).toBe(false);
      expect(vm.g9crm("erp drive off").stdout).toBe("ERP 원장 자동 읽기는 이미 꺼져 있습니다 — 켜기: sudo g9crm erp drive <폴더 URL 또는 ID>\n");
      expect(vm.systemctl()).toEqual(Array(3).fill(["is-enabled --quiet g9-crm-sync", "restart g9-crm-sync"]).flat());
    } finally {
      vm.cleanup();
    }
  });

  it("erp drive refuses what is no Drive folder (a PC path among them) before crm runs, passes on a folder Drive will not show with crm's exit code, and changes nothing without yes", () => {
    const vm = fakeVm();
    try {
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\n`);
      const before = readFileSync(join(vm.etc, "erp.env"), "utf8");
      for (const bad of ["'G:\\내 드라이브\\ERP 마감'", "short", `'${FOLDER};id'`, `https://drive.google.com/file/d/${FOLDER}/view`, `${FOLDER} ${FOLDER}`, "off now"]) {
        const r = vm.g9crm(`erp drive ${bad}`, "yes\n");
        expect([bad, r.code]).toEqual([bad, 2]);
        expect(r.stdout).toMatch(/drive\.google\.com|sudo g9crm erp drive/u);
      }
      expect(vm.g9crm("erp drive 'G:\\ERP'").stdout).toContain("PC 의 G: 드라이브 경로는 안 됩니다");
      expect(vm.args()).toEqual([]);
      // Drive will not show it (not shared with the reader account): crm's lines and exit code, no question
      const other = "1ZyXwVuTsRqPoNmLkJiHgFeDcBa987654";
      vm.act("erpcheck", "denied");
      const denied = vm.g9crm(`erp drive ${other}`, "yes\n");
      expect(denied.code).toBe(1);
      expect(denied.stderr).toBe("Drive 폴더를 확인하지 못했습니다: 권한 없음(403)\n서비스 계정: g9-crm-drive@g9test.iam.gserviceaccount.com\n이 폴더를 위 서비스 계정에 '뷰어'로 공유하세요\n");
      expect(denied.stdout).toBe(`폴더를 확인합니다(Google Drive 읽기 전용): ${other}\n이 폴더를 읽지 못했습니다(위 메시지) — 바꾼 것 없음. 공유 대상 주소: sudo g9crm erp drive\n`);
      // the VM's account may not mint the reader's tokens (bootstrap not run since 0.10.0): crm says so, exit 1
      vm.act("erpcheck", "iam");
      const iam = vm.g9crm(`erp drive ${other}`, "yes\n");
      expect([iam.code, iam.stderr]).toEqual([1, expect.stringContaining("Cloud Shell 에서 bootstrap 을 다시 실행하세요")]);
      expect(iam.stdout).not.toContain("씁니까?");
      vm.act("erpcheck", "bad");
      expect(vm.g9crm(`erp drive ${other}`, "yes\n").code).toBe(2);
      // a check that exits 0 without naming the folder first is no confirmation either
      vm.act("erpcheck", "odd");
      expect(vm.g9crm(`erp drive ${other}`, "yes\n")).toMatchObject({ code: 1, stdout: expect.not.stringContaining("씁니까?") });
      vm.act("erpcheck", "ok");
      for (const input of ["no\n", "YES\n", "y\n", ""]) {
        const r = vm.g9crm(`erp drive ${other}`, input);
        expect([JSON.stringify(input), r.code]).toEqual([JSON.stringify(input), 2]);
        expect(r.stdout).toContain("그만뒀습니다 — 바꾼 것 없음");
      }
      expect(readFileSync(join(vm.etc, "erp.env"), "utf8")).toBe(before);
      expect(vm.systemctl()).toEqual([]);
    } finally {
      vm.cleanup();
    }
  });

  it("erp import: from the Drive folder (needs erp.env; --force passed on), or from a JSON file on the VM through a private copy under its own name, gone afterwards", () => {
    const vm = fakeVm();
    try {
      const none = vm.g9crm("erp import");
      expect([none.code, none.stdout]).toEqual([1, expect.stringContaining("ERP 원장 폴더가 없습니다 — sudo g9crm erp drive <폴더 URL 또는 ID>")]);
      expect(vm.args()).toEqual([]);
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\n`);
      expect(vm.g9crm("erp import")).toMatchObject({ code: 0, stdout: "ERP 원장 불러옴: 재고관리대장_원장_마감_20261015.json · 바이어 2 · 계약 3\n" });
      expect(vm.g9crm("erp import --force").code).toBe(0);
      expect(vm.args()).toEqual(["erp-import", "erp-import --force"]);
      for (const names of vm.allEnvNames()) {
        for (const k of ["ERP_DRIVE_FOLDER", "CRM_DATABASE_URL"]) expect(names).toContain(k);
        for (const k of ["TG_USER_SESSION", "WA_APP_SECRET", "TG_BOT_TOKEN"]) expect(names).not.toContain(k);
      }
      vm.act("erpimport", "fail");
      expect(vm.g9crm("erp import").code).toBe(1);

      // a file in a folder only root reads (a home folder): copied for crm under its own name, for root and the service
      // account only, in the tmpfs folder - and removed afterwards; the original stays as it was
      vm.act("erpimport", "ok");
      const home = join(vm.root, "home-user");
      mkdirSync(home, { mode: 0o700 });
      const name = "재고관리대장_원장_마감_20261015.json";
      const file = join(home, name);
      const content = JSON.stringify({ app: "g9-ledger", version: 2, exportedAt: "2026-10-15T09:00:00.000Z", state: { customers: [{ code: "KZ.TEST BUYER", phone: "+7 700 000 0001" }], vehicles: [], vouchers: [] } });
      writeFileSync(file, content, { mode: 0o600 });
      const r = vm.g9crm(`erp import --force '${file}'`);
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(r.stdout).toBe(`ERP 원장 불러옴: ${name} · 바이어 2 · 계약 3\n원본 JSON 은 원가 · 이익까지 든 ERP 자료입니다 — 이 VM 에 둘 까닭이 없으면 지우세요\n`);
      const [copy, fileMode, dirMode, digest] = vm.lines("import.file");
      expect(copy).toMatch(new RegExp(`^${vm.importDir.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}/g9crm-erp-import\\.[A-Za-z0-9]{6}/${name}$`, "u"));
      expect([fileMode, dirMode, digest]).toEqual(["640 0 0", "750 0 0", sha(content)]);
      expect(vm.args().at(-1)).toBe(`erp-import --file ${copy} --force`);
      expect(readdirSync(vm.importDir)).toEqual([]);
      expect([readFileSync(file, "utf8"), mode(file)]).toEqual([content, 0o600]);
      // a failed import: crm's exit code, the copy gone all the same, no reminder
      vm.act("erpimport", "fail");
      const failed = vm.g9crm(`erp import '${file}'`);
      expect([failed.code, failed.stdout]).toEqual([1, ""]);
      expect(readdirSync(vm.importDir)).toEqual([]);
    } finally {
      vm.cleanup();
    }
  });

  it("erp import refuses a missing or unreadable path, a name that is not .json, a file over 64 MB and extra arguments - before crm runs, nothing left behind", () => {
    const vm = fakeVm();
    try {
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\n`);
      const dir = join(vm.root, "files");
      mkdirSync(dir);
      writeFileSync(join(dir, "ledger.html"), "<!doctype html>");
      writeFileSync(join(dir, "a.json"), "{}");
      const big = join(dir, "big.json");
      writeFileSync(big, "");
      truncateSync(big, 64 * 1024 * 1024 + 1); // sparse: nothing written
      for (const [args, msg] of [
        [`'${join(dir, "missing.json")}'`, "읽을 수 있는 파일이 아닙니다"],
        [`'${dir}'`, "읽을 수 있는 파일이 아닙니다"],
        [`'${join(dir, "ledger.html")}'`, "ERP 원장 JSON 파일(이름이 .json 으로 끝남)이 아닙니다"],
        [`'${big}'`, "64MB 를 넘습니다"],
        [`'${join(dir, "a.json")}' '${join(dir, "a.json")}'`, "sudo g9crm erp drive [<폴더 URL 또는 ID> | off] | erp import [--force] [<JSON 경로>]"],
        ["--all", "erp import [--force] [<JSON 경로>]"],
      ]) {
        const r = vm.g9crm(`erp import ${args}`);
        expect([args, r.code]).toEqual([args, 2]);
        expect(r.stdout).toContain(msg);
      }
      expect(vm.args()).toEqual([]);
      expect(readdirSync(vm.importDir)).toEqual([]);
    } finally {
      vm.cleanup();
    }
  });

  // ---------------------------------------------------------------- kit 0.10.0: the company Telegram account (MTProto)

  const LOGIN_INPUT = (answer = "yes\n") => `${TG_API_ID}\n${TG_API_HASH}\n+82 10-0000-0001\n24680\n${answer}`;

  it("cred set tg-user: explains first, takes the id, the hidden hash and the phone, logs in with the session on descriptor 3, saves it (0600, never shown), shows whose it is and starts the service only after yes - sending stays off", () => {
    const vm = fakeVm();
    try {
      vm.setSession(TG_SESSION);
      const r = vm.g9crm("cred set tg-user", LOGIN_INPUT());
      expect(r.code).toBe(0);
      expect(r.stderr).toBe("Telegram 앱으로 온 로그인 코드:\n");
      for (const s of ["회사 Telegram 계정 전체(모든 대화 · 연락처 · 그룹)", "https://my.telegram.org", "API development tools", "2단계 인증 비밀번호", "설정 › 기기에서 'G9 CRM (VM)'", "sudo g9crm cred clear tg-user", "sudo g9crm tg send on 전까지 꺼짐"]) expect(r.stdout).toContain(s);
      // where the login code goes: usually the account's Telegram app, else SMS or the login e-mail (crm's prompt says
      // which) - never "not SMS"
      expect(r.stdout).toContain("\n  · 로그인 코드는 보통 회사 계정이 로그인된 Telegram 앱으로 옵니다 — 아니면 SMS · 로그인 이메일로 올 수 있으니 아래 안내를 따르세요.\n");
      expect(r.stdout).toContain("\nTelegram 에 로그인합니다 (그만두기: Ctrl+C)\n");
      for (const s of ["SMS 가 아니라", "코드는 회사 계정의 Telegram 앱으로 갑니다"]) expect(r.stdout).not.toContain(s);
      // the three values, root-only
      expect(readFileSync(join(vm.creds, "tg-user.env"), "utf8")).toBe(TG_USER_FILE);
      expect([mode(join(vm.creds, "tg-user.env")), statSync(join(vm.creds, "tg-user.env")).uid]).toEqual([0o600, 0]);
      // nothing secret on the terminal, in crm's arguments, or in a file other than tg-user.env
      for (const s of [TG_API_HASH, TG_SESSION, TG_SESSION.slice(0, 40), "+821000000001", "10-0000-0001"]) expect(r.stdout + r.stderr).not.toContain(s);
      expect(vm.args()).toEqual(["tg-user-login --result-fd 3", "tg-user-whoami"]);
      expect(readdirSync(vm.creds).sort()).toEqual([".tg-user.lock", "db.env", "ingest-db.env", "tg-user.env", "wa-hook.env"]);
      // the login: the typed values in its environment only (the phone without spaces and hyphens), the code from the
      // terminal; no database, no session
      expect(vm.lines("login")).toEqual([`id=${TG_API_ID} phone=+821000000001 hash=${sha(TG_API_HASH)}`, "code=24680"]);
      const [login, whoami] = vm.allEnvNames() as [string[], string[]];
      for (const k of ["TG_USER_API_ID", "TG_USER_API_HASH", "TG_USER_PHONE"]) expect(login).toContain(k);
      for (const k of ["TG_USER_SESSION", "CRM_DATABASE_URL", "TG_BOT_TOKEN"]) expect(login).not.toContain(k);
      // whoami: the session as saved, no database
      expect(vm.lines("whoami.session")).toEqual([sha(TG_SESSION)]);
      for (const k of ["TG_USER_API_ID", "TG_USER_API_HASH", "TG_USER_SESSION"]) expect(whoami).toContain(k);
      for (const k of ["CRM_DATABASE_URL", "TG_USER_PHONE"]) expect(whoami).not.toContain(k);
      // the account shown before the question; the service stopped, then started, after yes
      expect(r.stdout).toContain("계정: G9 Test @g9_test_co · 사용자 ID …0001\n이 계정(G9 Test @g9_test_co · 사용자 ID …0001)이 회사 Telegram 계정입니까? 직원 개인 계정이면 안 됩니다 (yes 입력)\n");
      expect(r.stdout.indexOf("회사 Telegram 계정입니까?")).toBeLessThan(r.stdout.indexOf("저장했습니다(tg-user.env"));
      expect(vm.systemctl()).toEqual(["stop g9-crm-tg-user", "enable g9-crm-tg-user", "restart g9-crm-tg-user"]);
      // both ran as the session commands' own account (g9crm's default), not as RUN_AS - and without the lock's descriptor
      expect(vm.runs()).toEqual([
        ["g9crm-tg", "tg-user-login"],
        ["g9crm-tg", "tg-user-whoami"],
      ]);
      expect(vm.stubFile("fd9")).toBe("");
      // what is left in .creds: the session and the (empty, root-only) lock of cred set|clear tg-user
      expect([readFileSync(vm.lockFile, "utf8"), mode(vm.lockFile)]).toEqual(["", 0o600]);
      // sending off until `tg send on`
      expect(existsSync(join(vm.etc, "tg-send.env"))).toBe(false);
      expect(r.stdout).toContain("sudo g9crm tg send on\n");
    } finally {
      vm.cleanup();
    }
  });

  it("cred set tg-user refuses an id, a hash or a phone number of another shape before anything runs (the explanation comes first), and saves nothing when Telegram refuses the login or hands back no session", () => {
    const vm = fakeVm();
    try {
      vm.setSession(TG_SESSION);
      for (const input of [
        "",
        "abc\n",
        "0123\n",
        "12345678901\n",
        "12\n",
        `${TG_API_ID}x\n`,
        `${TG_API_ID}\n\n`,
        `${TG_API_ID}\nshort\n`,
        `${TG_API_ID}\n${TG_API_HASH}0\n`,
        `${TG_API_ID}\n${TG_API_HASH.slice(1)}g\n`,
        `${TG_API_ID}\n${TG_API_HASH}\r\n`,
        `${TG_API_ID}\n${TG_API_HASH}\n\n`,
        `${TG_API_ID}\n${TG_API_HASH}\n01000000001\n`,
        `${TG_API_ID}\n${TG_API_HASH}\n+0 10 0000 0001\n`,
        `${TG_API_ID}\n${TG_API_HASH}\n+82 10-0000-0001;id\n`,
        `${TG_API_ID}\n${TG_API_HASH}\n+1234567890123456\n`,
        `${TG_API_ID}\n${TG_API_HASH}\n+1 234 567\n`,
      ]) {
        const r = vm.g9crm("cred set tg-user", input);
        expect([JSON.stringify(input), r.code]).toEqual([JSON.stringify(input), 2]);
        expect(r.stdout).toContain("형식이 맞지 않습니다");
        expect(r.stdout.indexOf("회사 Telegram 계정 전체(모든 대화 · 연락처 · 그룹)")).toBeGreaterThan(-1);
        expect(r.stdout + r.stderr).not.toContain(TG_API_HASH);
      }
      expect([vm.args(), vm.systemctl()]).toEqual([[], []]);
      expect(existsSync(join(vm.creds, "tg-user.env"))).toBe(false);
      // Telegram refuses (a wrong code), bad input, no result, a result that is no session: nothing saved, crm's exit code
      for (const [m, code, msg] of [
        ["refused", 1, "로그인하지 못했습니다(위 메시지) — 저장하지 않았습니다"],
        ["badinput", 2, "로그인하지 못했습니다(위 메시지) — 저장하지 않았습니다"],
        ["nothing", 1, "로그인 결과를 받지 못했습니다 — 저장하지 않았습니다"],
        ["garbage", 1, "로그인 결과(세션)의 형식이 맞지 않습니다 — 저장하지 않았습니다"],
      ] as const) {
        vm.act("loginmode", m);
        const r = vm.g9crm("cred set tg-user", LOGIN_INPUT());
        expect([m, r.code]).toEqual([m, code]);
        expect(r.stdout).toContain(msg);
        expect(r.stdout).not.toContain("회사 Telegram 계정입니까?");
        expect(existsSync(join(vm.creds, "tg-user.env"))).toBe(false);
      }
      expect(vm.args()).toEqual(Array(4).fill("tg-user-login --result-fd 3"));
      expect(vm.systemctl().filter((l) => /^(enable|restart|start)\b/u.test(l))).toEqual([]);
    } finally {
      vm.cleanup();
    }
  });

  it("cred set tg-user: without an account behind the saved session, or without a typed yes, that session is logged out with itself and deleted - the service never starts", () => {
    const vm = fakeVm();
    try {
      vm.setSession(TG_SESSION);
      vm.act("whoami", "fail");
      const r = vm.g9crm("cred set tg-user", LOGIN_INPUT());
      expect(r.code).toBe(1);
      expect(r.stdout).toContain("저장한 세션으로 계정을 확인하지 못했습니다(위 메시지) — 그 세션을 로그아웃하고 지웁니다. 다시: sudo g9crm cred set tg-user");
      expect(r.stdout).not.toContain("회사 Telegram 계정입니까?");
      vm.act("whoami", "ok");
      for (const answer of ["no\n", "YES\n", "y\n", ""]) {
        const n = vm.g9crm("cred set tg-user", LOGIN_INPUT(answer));
        expect([JSON.stringify(answer), n.code]).toEqual([JSON.stringify(answer), 2]);
        expect(n.stdout).toContain("이 계정(G9 Test @g9_test_co · 사용자 ID …0001)이 회사 Telegram 계정입니까?");
        expect(n.stdout).toContain("그만뒀습니다 — 방금 만든 세션을 로그아웃하고 지웁니다\n로그아웃했습니다(이 VM 의 세션 종료)\n");
      }
      expect(vm.lines("logout.session")).toEqual(Array(5).fill(sha(TG_SESSION)));
      expect(vm.args().filter((a) => a === "tg-user-logout")).toHaveLength(5);
      // the session was pending (whoami read it there), and nothing of it is left
      expect(vm.args().filter((a) => a === "tg-user-whoami")).toHaveLength(5);
      expect(readdirSync(vm.creds).filter((f) => f.startsWith("tg-user"))).toEqual([]);
      // a logout that fails: the file goes all the same, and the operator is told what to end by hand
      vm.act("logout", "fail");
      const f = vm.g9crm("cred set tg-user", LOGIN_INPUT("no\n"));
      expect(f.code).toBe(2);
      expect(f.stdout).toContain("!! 로그아웃하지 못했습니다(위 메시지) — 세션 파일은 지웠습니다. 휴대폰 Telegram › 설정 › 기기에서 'G9 CRM (VM)' 을 종료하세요");
      expect(existsSync(join(vm.creds, "tg-user.env"))).toBe(false);
      expect(vm.systemctl().filter((l) => /^(enable|restart|start)\b/u.test(l))).toEqual([]);
      for (const out of [r, f]) expect(out.stdout + out.stderr).not.toContain(TG_SESSION.slice(0, 40));
    } finally {
      vm.cleanup();
    }
  });

  it("cred set tg-user: a run that ends at the question - Ctrl+C (no yes) or a dropped connection (SIGHUP) - leaves no session behind: the pending one logged out and deleted, tg-user.env never written, the service never started", async () => {
    for (const signal of ["SIGINT", "SIGHUP"] as const) {
      const vm = fakeVm();
      try {
        vm.setSession(TG_SESSION);
        const run = vm.start(["cred", "set", "tg-user"]);
        run.child.stdin.write(`${TG_API_ID}\n${TG_API_HASH}\n+82 10-0000-0001\n24680\n`); // no answer yet: stdin stays open
        for (let i = 0; i < 300 && !run.out().includes("회사 Telegram 계정입니까?"); i++) await new Promise((r) => setTimeout(r, 50));
        expect(run.out()).toContain("회사 Telegram 계정입니까?");
        // until the answer the session is pending - in a file of this run's own, root-only, not the file the setup and
        // the service read
        const files = vm.tgFilesNow();
        expect(files).toEqual([expect.stringMatching(/^tg-user\.pending\.[A-Za-z0-9]{6}$/u)]);
        expect([mode(join(vm.creds, files[0]!)), readFileSync(join(vm.creds, files[0]!), "utf8")]).toEqual([0o600, TG_USER_FILE]);
        run.child.kill(signal);
        const end = await run.done;
        // Ctrl+C at the question is a "no" (exit 2, said so); SIGHUP ends the shell - its EXIT trap logs the session out
        expect([signal, end]).toEqual([signal, signal === "SIGINT" ? { code: 2, signal: null } : { code: null, signal: "SIGHUP" }]);
        if (signal === "SIGINT") expect(run.out()).toContain("그만뒀습니다 — 방금 만든 세션을 로그아웃하고 지웁니다");
        run.child.stdin.end();
        expect(vm.lines("logout.session")).toEqual([sha(TG_SESSION)]);
        expect(vm.tgFilesNow()).toEqual([]);
        // and the lock went with the run
        expect(spawnSync("flock", ["-n", vm.lockFile, "true"]).status).toBe(0);
        expect(vm.systemctl().filter((l) => /^(enable|restart|start)\b/u.test(l))).toEqual([]);
        expect(run.out()).not.toContain(TG_SESSION.slice(0, 40));
      } finally {
        vm.cleanup();
      }
    }
  });

  it("cred set tg-user: what killed runs left pending - every tg-user.pending* there: whole, empty, half-written .new - is logged out with what it holds and deleted before the new login", () => {
    const vm = fakeVm();
    try {
      const old = TG_USER_FILE.replace(TG_SESSION, TG_SESSION_OLD);
      writeFileSync(join(vm.creds, "tg-user.pending.AbC123"), old, { mode: 0o600 });
      // killed right after mktemp, and while writing (no session line yet: crm refuses it - the operator is told)
      writeFileSync(join(vm.creds, "tg-user.pending.XyZ789"), "", { mode: 0o600 });
      writeFileSync(join(vm.creds, "tg-user.pending.XyZ789.new"), `TG_USER_API_ID=${TG_API_ID}\nTG_USER_API_HASH=${TG_API_HASH}\n`, { mode: 0o600 });
      // the one fixed name an earlier build used
      writeFileSync(join(vm.creds, "tg-user.pending"), old, { mode: 0o600 });
      vm.setSession(TG_SESSION);
      const r = vm.g9crm("cred set tg-user", LOGIN_INPUT());
      expect(r.code).toBe(0);
      const head = (f: string) => `확인받지 못한 채 남은 세션(${f})을 로그아웃하고 지웁니다:\n`;
      expect(r.stdout).toContain(
        `${head("tg-user.pending")}로그아웃했습니다(이 VM 의 세션 종료)\n${head("tg-user.pending.AbC123")}로그아웃했습니다(이 VM 의 세션 종료)\n` +
          `${head("tg-user.pending.XyZ789.new")}!! 로그아웃하지 못했습니다(위 메시지) — 세션 파일은 지웠습니다. 휴대폰 Telegram › 설정 › 기기에서 'G9 CRM (VM)' 을 종료하세요\nTelegram 에 로그인합니다`,
      );
      expect(r.stdout).not.toContain(head("tg-user.pending.XyZ789"));
      expect(r.stderr).toContain("TG_USER_SESSION 이 없습니다");
      expect(vm.args()).toEqual(["tg-user-logout", "tg-user-logout", "tg-user-logout", "tg-user-login --result-fd 3", "tg-user-whoami"]);
      expect(vm.lines("logout.session")).toEqual([sha(TG_SESSION_OLD), sha(TG_SESSION_OLD)]);
      expect(vm.tgFilesNow()).toEqual(["tg-user.env"]);
      expect(readFileSync(join(vm.creds, "tg-user.env"), "utf8")).toBe(TG_USER_FILE);
    } finally {
      vm.cleanup();
    }
  });

  it("cred set tg-user with a session there: asks first (n changes nothing); the session there keeps working until the new one is confirmed - a failed new login, no yes or no account leave it, its service and sending as they were (said so) -; after yes the service stops, the old session is logged out, the new one takes its place and the service starts - the hash typed in capitals saved as Telegram shows it - and sending is back off until tg send on", () => {
    const vm = fakeVm();
    try {
      const old = TG_USER_FILE.replace(TG_SESSION, TG_SESSION_OLD);
      writeFileSync(join(vm.creds, "tg-user.env"), old, { mode: 0o600 });
      writeFileSync(join(vm.etc, "tg-send.env"), "TG_SEND_ENABLED=true\n");
      const unchanged = () => {
        expect([readFileSync(join(vm.creds, "tg-user.env"), "utf8"), vm.tgFilesNow()]).toEqual([old, ["tg-user.env"]]);
        expect(readFileSync(join(vm.etc, "tg-send.env"), "utf8")).toBe("TG_SEND_ENABLED=true\n");
        expect(vm.systemctl()).toEqual([]);
        expect(vm.lines("logout.session")).not.toContain(sha(TG_SESSION_OLD));
      };
      const no = vm.g9crm("cred set tg-user", "n\n");
      expect([no.code, no.stdout]).toEqual([0, "그만뒀습니다 — 바꾼 것 없음\n"]);
      expect(vm.args()).toEqual([]);
      unchanged();

      vm.setSession(TG_SESSION);
      const KEPT = "지금 세션 · g9-crm-tg-user 는 그대로입니다(바꾼 것 없음)\n";
      const input = (answer: string) => `y\n${TG_API_ID}\n${TG_API_HASH.toUpperCase()}\n+82 10-0000-0001\n24680\n${answer}`;
      // the new login fails (a wrong code): nothing stopped, nothing logged out
      vm.act("loginmode", "refused");
      const failed = vm.g9crm("cred set tg-user", input("yes\n"));
      expect(failed.code).toBe(1);
      expect(failed.stdout).toContain(`로그인하지 못했습니다(위 메시지) — 저장하지 않았습니다. 다시: sudo g9crm cred set tg-user\n${KEPT}`);
      unchanged();
      // the new session not confirmed, or no account behind it: that one logged out, the old one kept
      vm.act("loginmode", "ok");
      const notYes = vm.g9crm("cred set tg-user", input("no\n"));
      expect(notYes.code).toBe(2);
      expect(notYes.stdout).toContain(`그만뒀습니다 — 방금 만든 세션을 로그아웃하고 지웁니다\n로그아웃했습니다(이 VM 의 세션 종료)\n${KEPT}`);
      vm.act("whoami", "fail");
      const noAccount = vm.g9crm("cred set tg-user", input("yes\n"));
      expect([noAccount.code, noAccount.stdout]).toEqual([1, expect.stringContaining(`그 세션을 로그아웃하고 지웁니다. 다시: sudo g9crm cred set tg-user\n로그아웃했습니다(이 VM 의 세션 종료)\n${KEPT}`)]);
      vm.act("whoami", "ok");
      expect(vm.lines("logout.session")).toEqual([sha(TG_SESSION), sha(TG_SESSION)]);
      unchanged();

      // confirmed: only now the service stops, the old session is logged out and the new one takes its place
      const before = vm.args().length;
      const r = vm.g9crm("cred set tg-user", input("yes\n"));
      expect(r.code).toBe(0);
      expect(vm.args().slice(before)).toEqual(["tg-user-login --result-fd 3", "tg-user-whoami", "tg-user-logout"]);
      expect(vm.lines("logout.session").at(-1)).toBe(sha(TG_SESSION_OLD));
      expect(vm.lines("login").at(-2)).toBe(`id=${TG_API_ID} phone=+821000000001 hash=${sha(TG_API_HASH)}`);
      expect([readFileSync(join(vm.creds, "tg-user.env"), "utf8"), vm.tgFilesNow()]).toEqual([TG_USER_FILE, ["tg-user.env"]]);
      expect(vm.systemctl()).toEqual([
        "stop g9-crm-tg-user",
        "is-enabled --quiet g9-crm-sync",
        "restart g9-crm-sync",
        "is-enabled --quiet g9-crm-admin",
        "restart g9-crm-admin",
        "enable g9-crm-tg-user",
        "restart g9-crm-tg-user",
      ]);
      expect(r.stdout.indexOf("회사 Telegram 계정입니까?")).toBeGreaterThan(-1);
      expect(r.stdout.indexOf("회사 Telegram 계정입니까?")).toBeLessThan(r.stdout.indexOf("이전 세션을 로그아웃합니다:\n로그아웃했습니다(이 VM 의 세션 종료)\n"));
      expect(r.stdout).not.toContain(KEPT);
      expect(readFileSync(join(vm.etc, "tg-send.env"), "utf8").split("\n").filter((l) => !l.startsWith("#"))).toEqual(["TG_SEND_ENABLED=false", ""]);
      expect(r.stdout).toContain("Telegram 발송을 껐습니다(TG_SEND_ENABLED=false — 켜기: sudo g9crm tg send on)");
      for (const s of [TG_SESSION, TG_SESSION_OLD, TG_API_HASH, TG_API_HASH.toUpperCase()]) expect(r.stdout + r.stderr).not.toContain(s);

      // the old session cannot be logged out (Telegram out of reach): the confirmed one is installed all the same, and
      // the operator is told which device to end
      writeFileSync(join(vm.creds, "tg-user.env"), old, { mode: 0o600 });
      vm.act("logout", "fail");
      const stuck = vm.g9crm("cred set tg-user", input("yes\n"));
      expect(stuck.code).toBe(0);
      expect(stuck.stdout).toContain(
        "이전 세션을 로그아웃합니다:\n!! 로그아웃하지 못했습니다(위 메시지) — 세션 파일은 지웠습니다. 휴대폰 Telegram › 설정 › 기기에서 'G9 CRM (VM)' 을 종료하세요\n" +
          "  새 세션도 'G9 CRM (VM)' 입니다 — 둘이 보이면 마지막 활동이 이른 쪽이 이전 세션입니다\n",
      );
      expect([readFileSync(join(vm.creds, "tg-user.env"), "utf8"), vm.tgFilesNow()]).toEqual([TG_USER_FILE, ["tg-user.env"]]);
      expect(vm.systemctl().slice(-2)).toEqual(["enable g9-crm-tg-user", "restart g9-crm-tg-user"]);
    } finally {
      vm.cleanup();
    }
  });

  it("cred clear tg-user: the service stopped and disabled first, then the logout with the saved session, the file deleted and sending off - also when Telegram had ended it, or the logout fails (exit 1, the file deleted all the same)", () => {
    const vm = fakeVm();
    try {
      expect(vm.g9crm("cred clear tg-user")).toMatchObject({ code: 0, stdout: "g9-crm-tg-user 끔 — 저장한 회사 Telegram 세션은 없습니다\n" });
      expect(vm.args()).toEqual([]);
      const session = (sendOn: boolean) => {
        writeFileSync(join(vm.creds, "tg-user.env"), TG_USER_FILE, { mode: 0o600 });
        if (sendOn) writeFileSync(join(vm.etc, "tg-send.env"), "TG_SEND_ENABLED=true\n");
      };
      session(true);
      const r = vm.g9crm("cred clear tg-user");
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(r.stdout).toBe(
        [
          "로그아웃했습니다(이 VM 의 세션 종료)",
          `g9-crm-tg-user 끔 · 회사 Telegram 세션 지움(${vm.creds}/tg-user.env)`,
          "Telegram 발송을 껐습니다(TG_SEND_ENABLED=false — 켜기: sudo g9crm tg send on)",
          "다시 시작: g9-crm-sync",
          "다시 시작: g9-crm-admin",
          "",
        ].join("\n"),
      );
      expect(vm.args()).toEqual(["tg-user-logout"]);
      expect(vm.runs()).toEqual([["g9crm-tg", "tg-user-logout"]]);
      expect(vm.lines("logout.session")).toEqual([sha(TG_SESSION)]);
      for (const k of ["TG_USER_API_ID", "TG_USER_API_HASH", "TG_USER_SESSION"]) expect(vm.envNames()).toContain(k);
      expect(vm.envNames()).not.toContain("CRM_DATABASE_URL");
      expect(vm.systemctl()).toEqual(["disable --now g9-crm-tg-user", "disable --now g9-crm-tg-user", "is-enabled --quiet g9-crm-sync", "restart g9-crm-sync", "is-enabled --quiet g9-crm-admin", "restart g9-crm-admin"]);
      expect(existsSync(join(vm.creds, "tg-user.env"))).toBe(false);
      // a session Telegram had ended already: said so, exit 0; sending was off: left alone
      session(false);
      vm.act("logout", "gone");
      const gone = vm.g9crm("cred clear tg-user");
      expect([gone.code, gone.stdout]).toEqual([0, `세션이 이미 끝나 있습니다(AUTH_KEY_UNREGISTERED) — 로그아웃할 것이 없습니다\ng9-crm-tg-user 끔 · 회사 Telegram 세션 지움(${vm.creds}/tg-user.env)\n`]);
      // the logout fails (Telegram out of reach): the file goes all the same, exit 1 and what to end by hand
      session(false);
      vm.act("logout", "fail");
      const failed = vm.g9crm("cred clear tg-user");
      expect(failed.code).toBe(1);
      expect(failed.stderr).toContain("Telegram 에 닿지 못했습니다(NETWORK)");
      expect(failed.stdout).toContain("!! 로그아웃하지 못했습니다(위 메시지) — 세션 파일은 지웠습니다. 휴대폰 Telegram › 설정 › 기기에서 'G9 CRM (VM)' 을 종료하세요");
      expect(existsSync(join(vm.creds, "tg-user.env"))).toBe(false);
      // a session a killed `cred set tg-user` left pending (no trap ran): logged out with itself and deleted as well
      session(false);
      writeFileSync(join(vm.creds, "tg-user.pending.Qw3rTy"), TG_USER_FILE.replace(TG_SESSION, TG_SESSION_OLD), { mode: 0o600 });
      vm.act("logout", "ok");
      const stale = vm.g9crm("cred clear tg-user");
      expect(stale.code).toBe(0);
      expect(stale.stdout).toBe(
        "확인받지 못한 채 남은 세션(tg-user.pending.Qw3rTy)을 로그아웃하고 지웁니다:\n로그아웃했습니다(이 VM 의 세션 종료)\n" +
          `로그아웃했습니다(이 VM 의 세션 종료)\ng9-crm-tg-user 끔 · 회사 Telegram 세션 지움(${vm.creds}/tg-user.env)\n`,
      );
      expect(vm.lines("logout.session").slice(-2)).toEqual([sha(TG_SESSION_OLD), sha(TG_SESSION)]);
      expect(vm.tgFilesNow()).toEqual([]);
      // every logout ran as the session commands' account
      expect(new Set(vm.runs().map(([u]) => u))).toEqual(new Set(["g9crm-tg"]));
      for (const out of [r, gone, failed, stale]) expect(out.stdout + out.stderr).not.toContain(TG_SESSION.slice(0, 40));
    } finally {
      vm.cleanup();
    }
  });

  const BUSY = "다른 sudo g9crm cred set|clear tg-user 가 실행 중입니다 — 끝난 뒤 다시\n";
  /** `cred set tg-user` started in the background, waiting at its question (stdin still open) */
  async function atQuestion(vm: ReturnType<typeof fakeVm>) {
    const run = vm.start(["cred", "set", "tg-user"]);
    run.child.stdin.write(`${TG_API_ID}\n${TG_API_HASH}\n+82 10-0000-0001\n24680\n`);
    for (let i = 0; i < 300 && !run.out().includes("회사 Telegram 계정입니까?"); i++) await new Promise((r) => setTimeout(r, 50));
    expect(run.out()).toContain("회사 Telegram 계정입니까?");
    return run;
  }
  /** a background run still going (a test that failed half-way): ended, so nothing is left running */
  async function endRun(run: Awaited<ReturnType<typeof atQuestion>> | undefined) {
    if (!run || run.child.exitCode !== null || run.child.signalCode !== null) return;
    run.child.kill("SIGKILL");
    await run.done;
  }

  it("cred set|clear tg-user run one at a time (flock on .creds/.tg-user.lock): while another holds the lock - or the setup, turning the unit on or off - both are refused at once and change nothing", async () => {
    const vm = fakeVm();
    try {
      writeFileSync(join(vm.creds, "tg-user.env"), TG_USER_FILE, { mode: 0o600 });
      vm.setSession(TG_SESSION_OLD);
      const release = await vm.holdLock();
      try {
        for (const [args, input] of [
          ["cred set tg-user", `y\n${LOGIN_INPUT()}`],
          ["cred clear tg-user", ""],
        ] as const) {
          const r = vm.g9crm(args, input);
          expect([args, r.code, r.stdout, r.stderr]).toEqual([args, 1, BUSY, ""]);
        }
      } finally {
        await release();
      }
      expect([vm.args(), vm.systemctl()]).toEqual([[], []]);
      expect([readFileSync(join(vm.creds, "tg-user.env"), "utf8"), vm.tgFilesNow()]).toEqual([TG_USER_FILE, ["tg-user.env"]]);
      // free again: it runs
      expect(vm.g9crm("cred clear tg-user").code).toBe(0);
      expect(vm.args()).toEqual(["tg-user-logout"]);
    } finally {
      vm.cleanup();
    }
  });

  it("cred set tg-user waiting at its question holds the lock: another cred set or a cred clear is refused and its pending session left alone (nothing logs it out), status says a run is waiting - and its yes then saves its own session", async () => {
    const vm = fakeVm();
    let run: Awaited<ReturnType<typeof atQuestion>> | undefined;
    try {
      vm.setSession(TG_SESSION);
      run = await atQuestion(vm);
      const [pending] = vm.tgFilesNow();
      expect(pending).toMatch(/^tg-user\.pending\.[A-Za-z0-9]{6}$/u);
      vm.setSession(TG_SESSION_OLD);
      const other = vm.g9crm("cred set tg-user", LOGIN_INPUT());
      const clear = vm.g9crm("cred clear tg-user");
      for (const r of [other, clear]) expect([r.code, r.stdout]).toEqual([1, BUSY]);
      // not a left-over: a run is waiting for its answer
      vm.setMode("lines");
      const s = vm.g9crm("status").stdout;
      expect(s).toContain(
        "[Telegram 계정(MTProto)] 세션 없음 — sudo g9crm cred set tg-user (연락처를 ERP 바이어와 잇기 · 승인한 메시지 발송)\n" +
          "  (sudo g9crm cred set|clear tg-user 실행 중 — 확인을 기다리는 세션 파일이 있음)\n[ERP 접속 포인트]\n",
      );
      expect(s).not.toContain("!! 확인받지 못한 세션 파일");
      expect([vm.tgFilesNow(), vm.lines("logout.session"), vm.systemctl().filter((l) => !l.startsWith("is-"))]).toEqual([[pending], [], []]);
      run.child.stdin.end("yes\n");
      expect(await run.done).toEqual({ code: 0, signal: null });
      expect([readFileSync(join(vm.creds, "tg-user.env"), "utf8"), vm.tgFilesNow()]).toEqual([TG_USER_FILE, ["tg-user.env"]]);
      expect(vm.args().filter((a) => a.startsWith("tg-user-"))).toEqual(["tg-user-login --result-fd 3", "tg-user-whoami"]);
      expect(vm.lines("logout.session")).toEqual([]);
    } finally {
      await endRun(run);
      vm.cleanup();
    }
  });

  it("cred set tg-user puts its session in place only over what it asked about: a tg-user.env that appeared by other means while it waited is kept, and the new session logged out", async () => {
    const vm = fakeVm();
    let run: Awaited<ReturnType<typeof atQuestion>> | undefined;
    try {
      vm.setSession(TG_SESSION);
      run = await atQuestion(vm);
      const other = TG_USER_FILE.replace(TG_SESSION, TG_SESSION_OLD);
      writeFileSync(join(vm.creds, "tg-user.env"), other, { mode: 0o600 });
      run.child.stdin.end("yes\n");
      expect(await run.done).toEqual({ code: 1, signal: null });
      expect(run.out()).toContain(
        `!! 그 사이에 다른 회사 Telegram 세션이 저장되었습니다(${vm.creds}/tg-user.env) — 바꾸지 않았습니다. 방금 만든 세션을 로그아웃하고 지웁니다\n로그아웃했습니다(이 VM 의 세션 종료)\n`,
      );
      expect([readFileSync(join(vm.creds, "tg-user.env"), "utf8"), vm.tgFilesNow()]).toEqual([other, ["tg-user.env"]]);
      expect(vm.lines("logout.session")).toEqual([sha(TG_SESSION)]);
      expect(vm.systemctl()).toEqual([]);
    } finally {
      await endRun(run);
      vm.cleanup();
    }
  });

  it("cred set tg-user, once confirmed, does not stop halfway: Ctrl+C while the service stops is ignored - the old session is logged out, the new one put in place and the service started", async () => {
    const vm = fakeVm();
    let run: Awaited<ReturnType<typeof atQuestion>> | undefined;
    try {
      writeFileSync(join(vm.creds, "tg-user.env"), TG_USER_FILE.replace(TG_SESSION, TG_SESSION_OLD), { mode: 0o600 });
      vm.setSession(TG_SESSION);
      writeFileSync(join(vm.root, "stub/slow-stop"), ""); // systemctl stop takes 2 s
      run = vm.start(["cred", "set", "tg-user"]);
      run.child.stdin.end(`y\n${LOGIN_INPUT()}`);
      for (let i = 0; i < 300 && !vm.systemctl().includes("stop g9-crm-tg-user"); i++) await new Promise((r) => setTimeout(r, 25));
      expect(vm.systemctl()).toContain("stop g9-crm-tg-user");
      run.child.kill("SIGINT");
      expect(await run.done).toEqual({ code: 0, signal: null });
      expect(run.out()).toContain("이전 세션을 로그아웃합니다:\n로그아웃했습니다(이 VM 의 세션 종료)\n저장했습니다(tg-user.env");
      expect([readFileSync(join(vm.creds, "tg-user.env"), "utf8"), vm.tgFilesNow()]).toEqual([TG_USER_FILE, ["tg-user.env"]]);
      expect(vm.lines("logout.session")).toEqual([sha(TG_SESSION_OLD)]);
      expect(vm.systemctl().slice(-2)).toEqual(["enable g9-crm-tg-user", "restart g9-crm-tg-user"]);
    } finally {
      await endRun(run);
      vm.cleanup();
    }
  });

  it("status flags a session file a killed cred set tg-user left pending (no run holds the lock) - and, with a session there, that cred clear ends that one too; status itself changes nothing and reads no session", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      writeFileSync(join(vm.creds, "tg-user.pending.AbC123"), TG_USER_FILE, { mode: 0o600 });
      const FLAG = "!! 확인받지 못한 세션 파일이 남아 있습니다 — sudo g9crm cred clear tg-user\n";
      expect(vm.g9crm("status").stdout).toContain(`(연락처를 ERP 바이어와 잇기 · 승인한 메시지 발송)\n${FLAG}[ERP 접속 포인트]\n`);
      writeFileSync(join(vm.creds, "tg-user.env"), TG_USER_FILE.replace(TG_SESSION, TG_SESSION_OLD), { mode: 0o600 });
      expect(vm.g9crm("status").stdout).toContain(`  오류: 없음\n  !! 봇 확인 1\n  !! 봇 확인 2\n  !! 봇 확인 3\n${FLAG}  cred clear 는 지금 세션도 로그아웃합니다 — 그 뒤 sudo g9crm cred set tg-user 로 다시 로그인\n[ERP 접속 포인트]\n`);
      expect(vm.tgFilesNow()).toEqual(["tg-user.env", "tg-user.pending.AbC123"]);
      expect(vm.args()).not.toContain("tg-user-logout");
      for (const names of vm.allEnvNames()) expect(names).not.toContain("TG_USER_SESSION");
      // nothing pending: no line
      rmSync(join(vm.creds, "tg-user.pending.AbC123"));
      expect(vm.g9crm("status").stdout).not.toContain("확인받지 못한 세션 파일");
    } finally {
      vm.cleanup();
    }
  });

  it.skipIf(!UNSHARE)("cred set tg-user on a full disk: the pending session cannot be written - nothing half-written stays, the session is logged out with the values in memory, and the operator is told", () => {
    const vm = fakeVm();
    try {
      vm.setSession(TG_SESSION);
      // .creds on a 4 KiB tmpfs already full, in a mount namespace of this run's own (gone with it)
      const script = `mount -t tmpfs -o size=4k,mode=0700 tmpfs "$CREDS_DIR" && head -c 4096 /dev/zero > "$CREDS_DIR/.fill" || exit 99
rc=0; bash "$G9CRM" cred set tg-user || rc=$?
echo "rc=$rc"; ls -A "$CREDS_DIR" | tr '\\n' ' '; echo`;
      const r = spawnSync(UNSHARE!, ["-m", "bash", "-c", script], { env: { LANG: "C.UTF-8", HOME: tmpdir(), ...vm.env, G9CRM, CREDS_DIR: vm.creds }, input: LOGIN_INPUT(), encoding: "utf8", timeout: 60_000 });
      expect(r.status).toBe(0);
      expect(r.stdout.trim().split("\n").slice(-2)).toEqual(["rc=1", ".fill .tg-user.lock"]);
      expect(r.stdout).toContain("\n로그아웃했습니다(이 VM 의 세션 종료)\n세션을 저장하지 못했습니다 — 휴대폰 Telegram › 설정 › 기기에서 'G9 CRM (VM)' 이 보이면 종료하세요\nrc=1\n");
      expect(r.stdout).not.toContain("회사 Telegram 계정입니까?");
      // logged out with what the run held - the session in that one run's environment - as the session commands' account
      expect(vm.lines("logout.session")).toEqual([sha(TG_SESSION)]);
      expect(vm.args()).toEqual(["tg-user-login --result-fd 3", "tg-user-logout"]);
      expect(vm.runs()).toEqual([
        ["g9crm-tg", "tg-user-login"],
        ["g9crm-tg", "tg-user-logout"],
      ]);
      const logoutEnv = vm.allEnvNames().at(-1)!;
      for (const k of ["TG_USER_API_ID", "TG_USER_API_HASH", "TG_USER_SESSION"]) expect(logoutEnv).toContain(k);
      for (const k of ["CRM_DATABASE_URL", "TG_USER_PHONE"]) expect(logoutEnv).not.toContain(k);
      expect(vm.systemctl()).toEqual([]);
      for (const s of [TG_SESSION.slice(0, 40), TG_API_HASH]) expect(r.stdout + r.stderr).not.toContain(s);
      // the tmpfs went with its namespace: the folder underneath is as it was
      expect(readdirSync(vm.creds).sort()).toEqual(["db.env", "ingest-db.env", "wa-hook.env"]);
      expect(readFileSync("/proc/mounts", "utf8")).not.toContain(vm.creds);
    } finally {
      vm.cleanup();
    }
  });

  it.skipIf(spawnSync("id", ["nobody"]).status !== 0)("through the real runuser as an unprivileged account (nobody standing in for g9crm-tg): the session still arrives on descriptor 3, whoami and logout read it from the root-only file g9crm loads, and that account reads nothing in .creds", () => {
    const vm = fakeVm();
    try {
      rmSync(join(vm.root, "bin/runuser")); // the real one
      chmodSync(vm.root, 0o755); // the stub node reachable for that account; .creds stays root 0700
      chmodSync(join(vm.root, "stub"), 0o777);
      chmodSync(vm.creds, 0o700);
      vm.setSession(TG_SESSION);
      const env = { ...vm.env, TG_RUN_AS: "nobody", G9CRM };
      const r = bash(`bash "$G9CRM" cred set tg-user`, env, LOGIN_INPUT());
      expect([r.code, r.stderr]).toEqual([0, "Telegram 앱으로 온 로그인 코드:\n"]);
      expect([readFileSync(join(vm.creds, "tg-user.env"), "utf8"), mode(join(vm.creds, "tg-user.env"))]).toEqual([TG_USER_FILE, 0o600]);
      expect(bash(`bash "$G9CRM" cred clear tg-user`, env).code).toBe(0);
      expect(vm.lines("whoran")).toEqual(["nobody tg-user-login no-creds", "nobody tg-user-whoami no-creds", "nobody tg-user-logout no-creds"]);
      expect(vm.lines("whoami.session")).toEqual([sha(TG_SESSION)]);
      expect(vm.lines("logout.session")).toEqual([sha(TG_SESSION)]);
      expect(vm.stubFile("fd9")).toBe("");
      expect(vm.tgFilesNow()).toEqual([]);
    } finally {
      vm.cleanup();
    }
  });

  it("erp import copies at most 64 MiB and one byte of what the path names, and the copy's size decides - a link to a larger file is refused, never let through by a stat of the link - while exactly 64 MiB is imported", () => {
    const vm = fakeVm();
    try {
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\n`);
      const dir = join(vm.root, "files");
      mkdirSync(dir);
      const big = join(dir, "big.bin");
      writeFileSync(big, "");
      truncateSync(big, 64 * 1024 * 1024 + 1); // sparse
      symlinkSync(big, join(dir, "재고관리대장_원장_마감_20261015.json"));
      const r = vm.g9crm(`erp import '${join(dir, "재고관리대장_원장_마감_20261015.json")}'`);
      expect([r.code, r.stdout, r.stderr]).toEqual([2, "파일이 64MB 를 넘습니다 — 불러오지 않았습니다\n", ""]);
      expect(vm.args()).toEqual([]);
      expect(readdirSync(vm.importDir)).toEqual([]);
      // crm's cap exactly, through a link too: copied whole and imported
      const cap = join(dir, "cap.bin");
      writeFileSync(cap, "");
      truncateSync(cap, 64 * 1024 * 1024);
      symlinkSync(cap, join(dir, "ledger.json"));
      const ok = vm.g9crm(`erp import '${join(dir, "ledger.json")}'`);
      expect([ok.code, ok.stdout]).toEqual([0, expect.stringContaining("ERP 원장 불러옴: ledger.json · 바이어 2 · 계약 3\n")]);
      const [copy, fileMode, dirMode, digest] = vm.lines("import.file");
      expect(copy!.endsWith("/ledger.json")).toBe(true);
      expect([fileMode, dirMode, digest]).toEqual(["640 0 0", "750 0 0", createHash("sha256").update(Buffer.alloc(64 * 1024 * 1024)).digest("hex")]);
      expect(readdirSync(vm.importDir)).toEqual([]);
    } finally {
      vm.cleanup();
    }
  });

  it("erp drive keeps a hand-set ERP_DRIVE_INTERVAL_MIN only as crm takes it (5-1440 minutes) and ERP_DRIVE_SA only as a service account's address - else drops it, said before the question -; the check sees only the kept address, and the question names the interval that applies", () => {
    const vm = fakeVm();
    try {
      const erpEnv = () => readFileSync(join(vm.etc, "erp.env"), "utf8").split("\n").filter((l) => !l.startsWith("#"));
      const run = (lines: string[]) => {
        writeFileSync(join(vm.etc, "erp.env"), lines.map((l) => `${l}\n`).join(""));
        const r = vm.g9crm(`erp drive ${FOLDER}`, "yes\n");
        expect([r.code, r.stderr]).toEqual([0, ""]);
        return r.stdout;
      };
      const question = (n: number) => `이 폴더(G9 원장 마감)를 ERP 마감 원장 폴더로 씁니까? ${n}분마다 최신 마감 원장에서 바이어 · 계약 · 대차만 CRM 에 들입니다 (yes 입력)\n`;
      const dropped = (v: string) => `erp.env 의 ERP_DRIVE_INTERVAL_MIN=${v} 은(는) 5~1440(분)이 아니라 빼고 기본 30분으로 합니다\n`;
      // values crm would refuse when the bridge starts (a restart every 30 s): dropped and said
      let out = run([`ERP_DRIVE_FOLDER=${FOLDER}`, "ERP_DRIVE_INTERVAL_MIN=3", "ERP_DRIVE_SA=someone@example.com"]);
      expect(out).toContain(`(1.2 MB · 2026-10-15 18:05 KST 수정)\n${dropped("3")}erp.env 의 ERP_DRIVE_SA=someone@example.com 은(는) 서비스 계정 주소가 아니라 빼고 기본 계정(g9-crm-drive)으로 합니다\n${question(30)}`);
      expect(vm.envNames()).not.toContain("ERP_DRIVE_SA");
      expect(erpEnv()).toEqual([`ERP_DRIVE_FOLDER=${FOLDER}`, ""]);
      for (const bad of ["4", "1441", "0", "60m", "-30", "99999", " 60"]) {
        out = run([`ERP_DRIVE_INTERVAL_MIN=${bad}`]);
        expect([bad, out]).toEqual([bad, expect.stringContaining(`${dropped(bad)}${question(30)}`)]);
        expect([bad, erpEnv()]).toEqual([bad, [`ERP_DRIVE_FOLDER=${FOLDER}`, ""]]);
      }
      // taken (the last line of each, as systemd reads the file): carried over; the check with that address, the
      // question with that interval
      out = run(["ERP_DRIVE_INTERVAL_MIN=10", "ERP_DRIVE_INTERVAL_MIN=1440", "ERP_DRIVE_SA=g9-crm-drive@crm.example.com.iam.gserviceaccount.com"]);
      expect(out).toContain(`(1.2 MB · 2026-10-15 18:05 KST 수정)\n${question(1440)}`);
      expect(vm.envNames()).toContain("ERP_DRIVE_SA");
      expect(erpEnv()).toEqual([`ERP_DRIVE_FOLDER=${FOLDER}`, "ERP_DRIVE_INTERVAL_MIN=1440", "ERP_DRIVE_SA=g9-crm-drive@crm.example.com.iam.gserviceaccount.com", ""]);
      out = run(["ERP_DRIVE_INTERVAL_MIN=005"]);
      expect(out).toContain(question(5));
      expect(erpEnv()).toEqual([`ERP_DRIVE_FOLDER=${FOLDER}`, "ERP_DRIVE_INTERVAL_MIN=5", ""]);
      // no yes: nothing changes, notes or not
      writeFileSync(join(vm.etc, "erp.env"), "ERP_DRIVE_INTERVAL_MIN=3\n");
      const no = vm.g9crm(`erp drive ${FOLDER}`, "no\n");
      expect([no.code, no.stdout]).toEqual([2, expect.stringContaining(`${dropped("3")}${question(30)}`)]);
      expect(readFileSync(join(vm.etc, "erp.env"), "utf8")).toBe("ERP_DRIVE_INTERVAL_MIN=3\n");
    } finally {
      vm.cleanup();
    }
  });

  it("tg send on|off: on only with a session; both show the queue as the account's service last recorded it (database only, never the session) and off what becomes of approvals still waiting; tg-send.env (0644) written, the bridge, the admin screen and the account's service restarted; tg send shows the state; anything else refused before crm runs", () => {
    const vm = fakeVm();
    try {
      const sendFile = join(vm.etc, "tg-send.env");
      const windowLine = "보내기 전 취소 창: 30초 — 바꾸기: sudo g9crm tg send delay <초>\n";
      expect(vm.g9crm("tg send")).toMatchObject({ code: 0, stdout: `Telegram 발송: 꺼짐 (TG_SEND_ENABLED=false — ${sendFile})\n회사 Telegram 세션: 없음 — 보내려면 먼저 sudo g9crm cred set tg-user\n${windowLine}` });
      expect(vm.g9crm("tg send on")).toMatchObject({ code: 1, stdout: "먼저 sudo g9crm cred set tg-user — 회사 Telegram 세션이 없어 보낼 수 없습니다. 바꾼 것 없음\n" });
      expect(existsSync(sendFile)).toBe(false);
      expect(vm.args()).toEqual([]);
      writeFileSync(join(vm.creds, "tg-user.env"), TG_USER_FILE, { mode: 0o600 });
      const restarts = ["g9-crm-sync", "g9-crm-admin", "g9-crm-tg-user"].flatMap((u) => [`is-enabled --quiet ${u}`, `restart ${u}`]);
      const restarted = "다시 시작: g9-crm-sync\n다시 시작: g9-crm-admin\n다시 시작: g9-crm-tg-user\n";
      vm.setBrief(["연결됨 · G9 Test @g9_test_co · 사용자 ID …0001 · 연락처 저장 3", "발송 꺼짐(sudo g9crm tg send on) · 보낼 차례 3", "오류: 없음"]);
      const on = vm.g9crm("tg send on");
      expect([on.code, on.stderr]).toEqual([0, ""]);
      expect(on.stdout).toBe(
        "Telegram 발송을 켰습니다(TG_SEND_ENABLED=true) — 화면에서 승인했거나 승인자가 전용 주소에서 [보내기]한 Telegram 메시지만 회사 계정으로 보냅니다(자동 발송 없음 · 승인 뒤 30초 안에는 [보내기 취소])\n" +
          `  바꾸기 전 g9-crm-tg-user 의 마지막 기록: 발송 꺼짐(sudo g9crm tg send on) · 보낼 차례 3\n${restarted}`,
      );
      expect(readFileSync(sendFile, "utf8").split("\n").filter((l) => !l.startsWith("#"))).toEqual(["TG_SEND_ENABLED=true", ""]);
      expect(mode(sendFile)).toBe(0o644);
      expect(vm.systemctl()).toEqual(restarts);
      expect(vm.g9crm("tg send").stdout).toBe(`Telegram 발송: 켜짐 (TG_SEND_ENABLED=true — ${sendFile})\n회사 Telegram 세션: 있음 — 켜기 · 끄기: sudo g9crm tg send on|off\n${windowLine}`);
      vm.setBrief(["연결됨 · G9 Test @g9_test_co · 사용자 ID …0001 · 연락처 저장 3", "발송 켜짐 · 오늘 보냄 1 · 보낼 차례 3 · 실패(24시간) 0", "오류: 없음"]);
      const off = vm.g9crm("tg send off");
      expect([off.code, off.stderr]).toEqual([0, ""]);
      expect(off.stdout).toBe(
        "Telegram 발송을 껐습니다(TG_SEND_ENABLED=false) — 화면의 Telegram 보내기 · 승인도 멈춤\n" +
          "  바꾸기 전 g9-crm-tg-user 의 마지막 기록: 발송 켜짐 · 오늘 보냄 1 · 보낼 차례 3 · 실패(24시간) 0\n" +
          `승인했지만 아직 보내지 않은 Telegram 메시지는 남아 있다가 다시 켜면 나갑니다 — 72시간이 지난 승인은 보내지 않습니다\n${restarted}`,
      );
      expect(readFileSync(sendFile, "utf8").split("\n").filter((l) => !l.startsWith("#"))).toEqual(["TG_SEND_ENABLED=false", ""]);
      expect(vm.systemctl()).toEqual([...restarts, ...restarts]);
      // the queue from the database, as the service account - never the session, never the session commands' account
      expect(vm.args()).toEqual(["tg-user-status --brief", "tg-user-status --brief"]);
      expect(vm.runs().map(([u]) => u)).toEqual(["root", "root"]);
      for (const names of vm.allEnvNames()) {
        expect(names).toContain("CRM_DATABASE_URL");
        for (const k of ["TG_USER_SESSION", "TG_USER_API_HASH", "TG_USER_API_ID"]) expect(names).not.toContain(k);
      }
      // nothing recorded yet (the service never ran): said so; the switch is set all the same
      vm.setBrief(["기록 없음 — g9-crm-tg-user 가 아직 돌지 않았습니다(먼저 sudo g9crm cred set tg-user)"]);
      expect(vm.g9crm("tg send on").stdout).toContain("(자동 발송 없음 · 승인 뒤 30초 안에는 [보내기 취소])\n  보낼 차례: 기록 없음 — sudo g9crm tg user\n다시 시작: g9-crm-sync\n");
      expect(readFileSync(sendFile, "utf8").split("\n").filter((l) => !l.startsWith("#"))).toEqual(["TG_SEND_ENABLED=true", ""]);
      // crm.env keeps the setup's false: the switch lives in tg-send.env alone
      expect(readFileSync(join(vm.etc, "crm.env"), "utf8")).toContain("\nTG_SEND_ENABLED=false\n");
      for (const bad of ["tg send yes", "tg send true", "tg send on now", "tg send ''"]) {
        const r = vm.g9crm(bad);
        expect([bad, r.code]).toEqual([bad, 2]);
        expect(r.stdout).toContain("sudo g9crm tg send [on|off]");
      }
      expect(vm.args()).toHaveLength(3);
    } finally {
      vm.cleanup();
    }
  });

  it("kit 0.12.11 tg send delay [<초>]: 30 with no file; 0-600 written to send-delay.env (0644) and what approves (the bridge, the admin screen) restarted; tg send and status show it; sync loads it; anything else refused before anything changes", () => {
    const vm = fakeVm();
    try {
      const file = join(vm.etc, "send-delay.env");
      const body = () => readFileSync(file, "utf8").split("\n").filter((l) => !l.startsWith("#"));
      const restarts = ["g9-crm-sync", "g9-crm-admin"].flatMap((u) => [`is-enabled --quiet ${u}`, `restart ${u}`]);
      const usage = "sudo g9crm tg send delay [<초>]   (0 ~ 600, 0 = 곧바로 · 없으면 지금 값)\n";
      // no file: 30 s
      expect(vm.g9crm("tg send delay")).toMatchObject({
        code: 0,
        stdout: `보내기 전 취소 창: 30초 (CRM_SEND_DELAY_SECONDS — ${file}, 없으면 30초) — 승인한 Telegram 메시지는 그동안 화면 · 관리 화면의 [보내기 취소]로 멈출 수 있습니다\n`,
      });
      expect(existsSync(file)).toBe(false);
      const set = vm.g9crm("tg send delay 45");
      expect([set.code, set.stderr]).toEqual([0, ""]);
      expect(set.stdout).toBe("보내기 전 취소 창을 45초로 바꿨습니다(CRM_SEND_DELAY_SECONDS=45) — 이제부터 승인한 Telegram 메시지는 45초 뒤에 나가고 그 안에 [보내기 취소]로 멈출 수 있습니다\n다시 시작: g9-crm-sync\n다시 시작: g9-crm-admin\n");
      expect(body()).toEqual(["CRM_SEND_DELAY_SECONDS=45", ""]);
      expect([mode(file), statSync(file).uid]).toEqual([0o644, 0]);
      expect(readdirSync(vm.etc).filter((f) => f.startsWith("send-delay"))).toEqual(["send-delay.env"]);
      expect(vm.systemctl()).toEqual(restarts);
      expect(vm.g9crm("tg send").stdout).toContain("\n보내기 전 취소 창: 45초 — 바꾸기: sudo g9crm tg send delay <초>\n");
      vm.setMode("lines");
      expect(vm.g9crm("status").stdout).toContain("\n  Telegram 승인 뒤 보내기 전 취소 창 45초 (CRM_SEND_DELAY_SECONDS — sudo g9crm tg send delay <초>)\n");
      // sync (one bridge pass) loads it as the service does
      expect(vm.g9crm("sync").code).toBe(0);
      expect(vm.envNames()).toContain("CRM_SEND_DELAY_SECONDS");
      // 0: no window - said so, and tg send on says nothing of a cancel
      const zero = vm.g9crm("tg send delay 0");
      expect([zero.code, zero.stdout]).toEqual([0, "보내기 전 취소 창을 없앴습니다(CRM_SEND_DELAY_SECONDS=0) — 승인한 Telegram 메시지는 곧바로 나가고 [보내기 취소]는 할 수 없습니다\n다시 시작: g9-crm-sync\n다시 시작: g9-crm-admin\n"]);
      expect(body()).toEqual(["CRM_SEND_DELAY_SECONDS=0", ""]);
      expect(vm.g9crm("tg send delay").stdout).toContain("보내기 전 취소 창: 없음(0초 — 승인하면 곧바로)");
      writeFileSync(join(vm.creds, "tg-user.env"), TG_USER_FILE, { mode: 0o600 });
      expect(vm.g9crm("tg send on").stdout).toContain("회사 계정으로 보냅니다(자동 발송 없음)\n");
      // nothing else: usage, nothing changed
      const before = readFileSync(file, "utf8");
      const calls = vm.systemctl().length;
      for (const bad of ["tg send delay 601", "tg send delay -1", "tg send delay 1.5", "tg send delay 030", "tg send delay abc", "tg send delay 30 now", "tg send delay ''"]) {
        const r = vm.g9crm(bad);
        expect([bad, r.code, r.stdout]).toEqual([bad, 2, usage]);
      }
      expect(readFileSync(file, "utf8")).toBe(before);
      expect(vm.systemctl()).toHaveLength(calls);
      // a hand-written value the services refuse to start with: said so
      writeFileSync(file, "CRM_SEND_DELAY_SECONDS=abc\n");
      expect(vm.g9crm("tg send").stdout).toContain("보내기 전 취소 창: abc(값이 이상함 — sudo g9crm tg send delay 30)");
    } finally {
      vm.cleanup();
    }
  });

  it("kit 0.12.9 erp auto [on|off]: on with no file; off · on write erp-auto.env (0644) and restart the bridge; status says which; sync loads the file; anything else refused before anything changes", () => {
    const vm = fakeVm();
    try {
      const file = join(vm.etc, "erp-auto.env");
      const body = () => readFileSync(file, "utf8").split("\n").filter((l) => !l.startsWith("#"));
      const restarts = ["is-enabled --quiet g9-crm-sync", "restart g9-crm-sync"];
      // no file: on
      const shown = vm.g9crm("erp auto");
      expect([shown.code, shown.stderr]).toEqual([0, ""]);
      expect(shown.stdout).toBe(
        "ERP 거래 단계: 자동 — ERP 문서에 이어진 진행 거래는 ERP 사실(P/I · 입금 · 정식 계약 · 완납 · 입고 · 선적 대기 · 출고 · 말소)대로 앞으로만 넘어가고, 그 문의에서 제시한 차와 VIN 끝 6자리가 맞는 문서가 하나면 저절로 연결됩니다 (보류 · 취소 · 완료 거래는 손으로만)\n" +
          "끄기: sudo g9crm erp auto off (ERP 사실은 제안으로만)\n",
      );
      expect(existsSync(file)).toBe(false);
      // off: written, the bridge restarted
      const off = vm.g9crm("erp auto off");
      expect([off.code, off.stderr]).toEqual([0, ""]);
      expect(off.stdout).toBe("ERP 거래 단계 자동 이동을 껐습니다(CRM_ERP_AUTO_STAGE=off) — ERP 사실은 제안으로만 보이고, 이미 옮겨진 단계는 그대로입니다\n다시 시작: g9-crm-sync\n");
      expect(body()).toEqual(["CRM_ERP_AUTO_STAGE=off", ""]);
      expect([mode(file), statSync(file).uid]).toEqual([0o644, 0]);
      expect(readdirSync(vm.etc).filter((f) => f.startsWith("erp-auto"))).toEqual(["erp-auto.env"]);
      expect(vm.systemctl()).toEqual(restarts);
      expect(vm.g9crm("erp auto").stdout).toBe("ERP 거래 단계: 제안만(CRM_ERP_AUTO_STAGE=off) — ERP 사실은 거래 상세에 제안으로 보이고 담당자가 [단계 반영]\n켜기: sudo g9crm erp auto on\n");
      vm.setMode("lines");
      expect(vm.g9crm("status").stdout).toContain("  거래 단계: 제안만(CRM_ERP_AUTO_STAGE=off — 켜기: sudo g9crm erp auto on)\n");
      // sync (one bridge pass) loads it as the service does
      expect(vm.g9crm("sync").code).toBe(0);
      expect(vm.envNames()).toContain("CRM_ERP_AUTO_STAGE");
      // on again
      const on = vm.g9crm("erp auto on");
      expect([on.code, on.stderr]).toEqual([0, ""]);
      expect(on.stdout).toBe("ERP 거래 단계 자동 이동을 켰습니다(CRM_ERP_AUTO_STAGE=on) — 다음 동기화부터 ERP 문서에 이어진 진행 거래가 ERP 사실대로 넘어갑니다\n다시 시작: g9-crm-sync\n");
      expect(body()).toEqual(["CRM_ERP_AUTO_STAGE=on", ""]);
      // a hand-written OFF (any case, spaces) reads as off, as the bridge reads it
      writeFileSync(file, "CRM_ERP_AUTO_STAGE= Off \n");
      expect(vm.g9crm("erp auto").stdout).toContain("ERP 거래 단계: 제안만");
      // nothing else: usage, nothing changed
      const before = readFileSync(file, "utf8");
      for (const bad of ["erp auto yes", "erp auto on now", "erp auto true"]) {
        const r = vm.g9crm(bad);
        expect([bad, r.code, r.stdout]).toEqual([bad, 2, "sudo g9crm erp auto [on|off]\n"]);
      }
      expect(readFileSync(file, "utf8")).toBe(before);
    } finally {
      vm.cleanup();
    }
  });

  it("kit 0.12.0 studio pages [on|off]: off by default; on shows what it does and what to check (kit 0.12.4: the installs it waits for, the plate check, the page address, the deal-end removal) and takes only a typed yes; studio-pages.env (0644) written next to it, the bridge, the admin screen and the studio service restarted; off writes false; sync loads the file; anything else refused before anything changes", () => {
    const vm = fakeVm();
    try {
      const file = join(vm.etc, "studio-pages.env");
      const body = () => readFileSync(file, "utf8").split("\n").filter((l) => !l.startsWith("#"));
      const restarted = "다시 시작: g9-crm-sync\n다시 시작: g9-crm-admin\n다시 시작: g9-crm-studio\n";
      const restarts = ["g9-crm-sync", "g9-crm-admin", "g9-crm-studio"].flatMap((u) => [`is-enabled --quiet ${u}`, `restart ${u}`]);
      // no file: off, and what that means
      const shown = vm.g9crm("studio pages");
      expect([shown.code, shown.stderr]).toEqual([0, ""]);
      expect(shown.stdout).toBe(
        `고객 사진 페이지: 꺼짐 (STUDIO_CUSTOMER_PAGES=false — ${file})\n` +
          "고객 페이지 삭제: 거래 종료 + 15일 — 바꾸기: sudo g9crm studio pages keep <1~365>\n" +
          "꺼져 있으면 화면의 [사진 페이지 요청]은 사진 정보 · 썸네일까지만 되고 요청은 VM 이 거절하며, 관리 화면 '웹 시안'에서 고객에게 요청된 시안은 승인하지 않습니다 — 켜기: sudo g9crm studio pages on (STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 설치 뒤)\n",
      );
      // on: what must be installed first, what turning it on before that does, and what a customer page is from then on
      for (const input of ["\n", "y\n", "YES\n", ""]) {
        const r = vm.g9crm("studio pages on", input);
        expect([JSON.stringify(input), r.code]).toEqual([JSON.stringify(input), 2]);
        for (const s of [
          "먼저 설치되어 있어야 하는 것: STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 (2026-10-19 결정 — 이 키트 0.12.4 가 CRM 몫)",
          "1. 그 전에 켜면 고객 페이지가 공개 홍보 사이트(g9-promo)에 배포됩니다 — 승인하면 공개 홍보 사이트의 재고 부분이 그 고객의 차량으로 바뀌고, 웹 설정에서 켜 둔 채널(Facebook · Instagram)에 바로 자동 게시됩니다",
          "2. 주소: 설치 뒤에는 고객마다 고객 페이지 사이트의 전용 주소(…/p/<번호>/) 하나에 배포되고 자동 게시되지 않습니다",
          "3. 사진: 경매장 사진(K Car · 오토벨 · KOLON)과 G9 가 찍은 사진 — 화면의 썸네일에서 고른 사진",
          // kit 0.12.4 review: KOLON in a page needs STUDIO 0.3.1, not the 0.3.0 the line above asks for
          "사진이 없는 페이지는 보낼 수 없습니다 (KOLON 은 STUDIO 0.3.1 부터 — 그 전 STUDIO 는 KOLON 폴더 요청을 거절하고 VIS 요청의 KOLON 차량은 빠짐)\n",
          "4. 승인: 전용 주소 [사진 페이지 승인](VM 에 등록한 STUDIO 승인키 — sudo g9crm cred set studio-key) 또는 관리 화면 '웹 시안'에서 미리보기 페이지의 번호판 · VIN 라벨을 확인하고 체크해야 배포됩니다(가림은 선택 — 2026-10-19 결정)",
          "5. 삭제: 그 고객의 마지막 거래가 완료 · 취소되고 진행 중인 거래가 없으면 15일 뒤 CRM 이 페이지를 지웁니다(sudo g9crm studio pages keep <일수>)",
          "셋이 설치되었으면 yes 를 입력하세요 (그 전에 켜면 1 처럼 됩니다)",
          "그만뒀습니다 — 바꾼 것 없음 (고객 사진 페이지 꺼짐)",
        ]) expect(r.stdout).toContain(s);
        for (const s of ["CRM 다음 키트", "수집기 새 판", "경매장 사진(K Car · 오토벨)이 없습니다"]) expect(r.stdout).not.toContain(s);
        expect(existsSync(file)).toBe(false);
      }
      expect(vm.systemctl()).toEqual([]);
      const on = vm.g9crm("studio pages on", "yes\n");
      expect([on.code, on.stderr]).toEqual([0, ""]);
      expect(on.stdout).toContain(`고객 사진 페이지를 켰습니다(STUDIO_CUSTOMER_PAGES=true) — 화면의 [사진 페이지 요청] · 관리 화면 '웹 시안'의 고객 시안 승인(번호판 · VIN 라벨 확인 체크) · 거래 종료 + 15일 뒤 삭제\n${restarted}`);
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=true", ""]);
      expect([mode(file), statSync(file).uid]).toEqual([0o644, 0]);
      expect(readdirSync(vm.etc).filter((f) => f.startsWith("studio-pages"))).toEqual(["studio-pages.env"]);
      expect(vm.systemctl()).toEqual(restarts);
      expect(vm.g9crm("studio pages").stdout).toBe(`고객 사진 페이지: 켜짐 (STUDIO_CUSTOMER_PAGES=true — ${file})\n고객 페이지 삭제: 거래 종료 + 15일 — 바꾸기: sudo g9crm studio pages keep <1~365>\n끄기: sudo g9crm studio pages off\n`);
      // sync (one bridge pass) loads it as the service does
      vm.setMode("lines");
      expect(vm.g9crm("sync").code).toBe(0);
      expect(vm.envNames()).toContain("STUDIO_CUSTOMER_PAGES");
      // off: no question, false written, the three restarted
      const off = vm.g9crm("studio pages off");
      expect([off.code, off.stderr]).toEqual([0, ""]);
      expect(off.stdout).toBe(
        "고객 사진 페이지를 껐습니다(STUDIO_CUSTOMER_PAGES=false) — 화면의 [사진 페이지 요청]은 사진 정보 · 썸네일까지만 되고 요청은 VM 이 거절하며, 관리 화면 '웹 시안'에서 고객에게 요청된 시안은 승인하지 않습니다. 이미 배포한 페이지의 링크(T11)는 지금처럼 검사를 거쳐 보낼 수 있고, 거래가 끝난 페이지는 그대로 지웁니다\n" +
          restarted,
      );
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=false", ""]);
      expect(vm.systemctl()).toEqual([...restarts, ...restarts]);
      // nothing else: usage, nothing changed; `studio` alone is still the list, anything else after it refused
      for (const bad of ["studio pages yes", "studio pages on now", "studio pages true", "studio pages keep 15 30"]) {
        const r = vm.g9crm(bad);
        expect([bad, r.code, r.stdout]).toEqual([bad, 2, "sudo g9crm studio pages [on|off] · sudo g9crm studio pages keep [<일수 1~365>] · sudo g9crm studio pages link [on|off]   (없으면 지금 상태)\n"]);
      }
      expect(vm.g9crm("studio bogus")).toMatchObject({ code: 2, stdout: "sudo g9crm studio · sudo g9crm studio pages [on|off] · sudo g9crm studio pages keep [<일수>] · sudo g9crm studio pages link [on|off]\n" });
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=false", ""]);
      expect(vm.systemctl()).toHaveLength(restarts.length * 2);
      // crm.env is not where it lives (the setup rewrites crm.env)
      expect(readFileSync(join(vm.etc, "crm.env"), "utf8")).not.toContain("STUDIO_CUSTOMER_PAGES");
      expect(vm.g9crm("--help").stdout).toContain("studio pages [on|off]");
    } finally {
      vm.cleanup();
    }
  });

  it("kit 0.12.4 studio pages keep [<days>]: the days a customer page stays after the deal ends (1-365, default 15) - shown, written next to the switch (each keeps the other), the studio service and the admin screen restarted; anything else refused before anything changes", () => {
    const vm = fakeVm();
    try {
      const file = join(vm.etc, "studio-pages.env");
      const body = () => readFileSync(file, "utf8").split("\n").filter((l) => !l.startsWith("#"));
      const restarts = ["g9-crm-studio", "g9-crm-admin"].flatMap((u) => [`is-enabled --quiet ${u}`, `restart ${u}`]);
      const shown = vm.g9crm("studio pages keep");
      expect([shown.code, shown.stderr]).toEqual([0, ""]);
      expect(shown.stdout).toBe(
        `고객 페이지 삭제: 거래 종료 + 15일 (STUDIO_PAGE_KEEP_DAYS=없음 — 기본 15 — ${file})\n` +
          "바꾸기: sudo g9crm studio pages keep <1~365> — 그 고객의 마지막 거래가 완료 · 취소되고 진행 중인 거래가 없을 때부터 셈 (STUDIO 의 보관 기간이 먼저 지나면 STUDIO 가 지움)\n",
      );
      for (const bad of ["0", "366", "-1", "abc", "1.5", "15d", "1000", ""]) {
        const r = vm.g9crm(`studio pages keep ${bad}`.trim() + (bad === "" ? " ''" : ""));
        expect([bad, r.code]).toEqual([bad, 2]);
        expect(existsSync(file)).toBe(false);
      }
      expect(vm.g9crm("studio pages keep 0").stdout).toBe("보관 일수는 1~365 사이의 숫자입니다 — 예: sudo g9crm studio pages keep 15\n");
      expect(vm.systemctl()).toEqual([]);
      // set: the switch stays as it is (off when there is no file)
      const set = vm.g9crm("studio pages keep 030");
      expect([set.code, set.stderr]).toEqual([0, ""]);
      expect(set.stdout).toBe("고객 페이지 삭제를 거래 종료 + 30일로 했습니다(STUDIO_PAGE_KEEP_DAYS=30) — 이미 정해진 삭제 예정일도 g9-crm-studio 가 다음 확인 때(5분 안) 다시 셈\n다시 시작: g9-crm-studio\n다시 시작: g9-crm-admin\n");
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=false", "STUDIO_PAGE_KEEP_DAYS=30", ""]);
      expect([mode(file), statSync(file).uid]).toEqual([0o644, 0]);
      expect(vm.systemctl()).toEqual(restarts);
      expect(vm.g9crm("studio pages keep").stdout).toContain("고객 페이지 삭제: 거래 종료 + 30일 (STUDIO_PAGE_KEEP_DAYS=30 — ");
      expect(vm.g9crm("studio pages").stdout).toContain("고객 페이지 삭제: 거래 종료 + 30일 — 바꾸기: sudo g9crm studio pages keep <1~365>\n");
      // on and off keep the days; keep keeps the switch
      expect(vm.g9crm("studio pages on", "yes\n").stdout).toContain("· 거래 종료 + 30일 뒤 삭제\n");
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=true", "STUDIO_PAGE_KEEP_DAYS=30", ""]);
      expect(vm.g9crm("studio pages keep 7").code).toBe(0);
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=true", "STUDIO_PAGE_KEEP_DAYS=7", ""]);
      expect(vm.g9crm("studio pages off").code).toBe(0);
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=false", "STUDIO_PAGE_KEEP_DAYS=7", ""]);
      // a value written by hand that the CRM would not take: shown as such, 15 used, dropped by the next write
      writeFileSync(file, "STUDIO_CUSTOMER_PAGES=true\nSTUDIO_PAGE_KEEP_DAYS=999\n");
      expect(vm.g9crm("studio pages keep").stdout).toContain("고객 페이지 삭제: 거래 종료 + 15일 (STUDIO_PAGE_KEEP_DAYS=999 — ");
      expect(vm.g9crm("studio pages off").code).toBe(0);
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=false", "STUDIO_PAGE_KEEP_DAYS=999", ""]);
      expect(vm.g9crm("--help").stdout).toContain("studio pages keep [<일수>]");
    } finally {
      vm.cleanup();
    }
  });

  it("kit 0.12.11 studio pages link [on|off]: the automatic T11 link draft of a released customer page (CRM_AUTO_LINK, on unless off) - shown, written next to the switch and the days (each keeps the others), the bridge restarted; anything else refused before anything changes", () => {
    const vm = fakeVm();
    try {
      const file = join(vm.etc, "studio-pages.env");
      const body = () => readFileSync(file, "utf8").split("\n").filter((l) => !l.startsWith("#"));
      expect(vm.g9crm("studio pages link").stdout).toBe(
        "배포 뒤 링크 초안: 켜짐 — 고객 사진 페이지가 배포되면 그 고객의 T11 [링크 보내기] 초안을 발송 승인에 올립니다(페이지마다 한 번 · 관문 그대로 · 보내지는 않음) — 끄기: sudo g9crm studio pages link off\n",
      );
      for (const bad of ["yes", "true", "OFF"]) {
        const r = vm.g9crm(`studio pages link ${bad}`);
        expect([bad, r.code, r.stdout]).toEqual([bad, 2, "sudo g9crm studio pages link [on|off]   (없으면 지금 상태)\n"]);
      }
      expect(vm.g9crm("studio pages link off now").code).toBe(2);
      expect(existsSync(file)).toBe(false);
      expect(vm.systemctl()).toEqual([]);
      const off = vm.g9crm("studio pages link off");
      expect([off.code, off.stdout]).toEqual([0, "배포 뒤 링크 초안을 껐습니다(CRM_AUTO_LINK=off) — 그동안 배포된 페이지는 [링크 보내기]로 만듭니다\n다시 시작: g9-crm-sync\n"]);
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=false", "CRM_AUTO_LINK=off", ""]);
      expect([mode(file), statSync(file).uid]).toEqual([0o644, 0]);
      expect(vm.systemctl()).toEqual(["is-enabled --quiet g9-crm-sync", "restart g9-crm-sync"]);
      expect(vm.g9crm("studio pages link").stdout).toContain("배포 뒤 링크 초안: 꺼짐(CRM_AUTO_LINK=off)");
      // the switch and the days keep it; it keeps them
      expect(vm.g9crm("studio pages keep 20").code).toBe(0);
      expect(vm.g9crm("studio pages on", "yes\n").code).toBe(0);
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=true", "STUDIO_PAGE_KEEP_DAYS=20", "CRM_AUTO_LINK=off", ""]);
      expect(vm.g9crm("studio pages link on").code).toBe(0);
      expect(body()).toEqual(["STUDIO_CUSTOMER_PAGES=true", "STUDIO_PAGE_KEEP_DAYS=20", "CRM_AUTO_LINK=on", ""]);
      // status, customer pages on: the line says which
      const shown = vm.g9crm("status").stdout;
      expect(shown).toContain("  배포 뒤 링크 초안: 자동 — 배포되면 T11 [링크 보내기] 초안을 발송 승인에 올림 (끄기: sudo g9crm studio pages link off)\n");
      expect(vm.g9crm("studio pages link off").code).toBe(0);
      expect(vm.g9crm("status").stdout).toContain("  배포 뒤 링크 초안: 꺼짐 — [링크 보내기]로 만듦 (켜기: sudo g9crm studio pages link on)\n");
      // the bridge reads it (the setup keeps the file): sync loads studio-pages.env
      expect(values(unit("g9-crm-sync.service"), "EnvironmentFile")).toContain("-/etc/g9-crm/studio-pages.env");
      expect(vm.g9crm("--help").stdout).toContain("studio pages link [on|off]");
    } finally {
      vm.cleanup();
    }
  });

  it("kit 0.12.11 cred set studio-key: the STUDIO member's e-mail and 승인키 (hidden, twice) into studio-key.env - root 0600, the key as base64, when it was registered - g9-crm-studio restarted; status shows 등록됨 (date) with the e-mail masked, 막힘 after a refused key, 없음 - never the key; cred clear studio-key removes it", () => {
    const vm = fakeVm();
    try {
      const file = join(vm.creds, "studio-key.env");
      const KEY = "my studio key $HOME 'quoted' \"x\" `y`";
      const restart = ["is-enabled --quiet g9-crm-studio", "restart g9-crm-studio"];
      // refused before anything is written: a bad e-mail, two different keys, a short key, nothing typed
      for (const [input, said] of [
        ["not-an-email\n", "이메일 형식이 아닙니다. 저장하지 않았습니다."],
        [`owner@example.com\n${KEY}\n${KEY}x\n`, "두 번 넣은 키가 다릅니다. 저장하지 않았습니다."],
        ["owner@example.com\nshort\nshort\n", "승인키는 8자 이상입니다(STUDIO 규칙 — 8 ~ 128자). 저장하지 않았습니다."],
        ["owner@example.com\n\n\n", "승인키는 8자 이상입니다(STUDIO 규칙 — 8 ~ 128자). 저장하지 않았습니다."],
        ["", "이메일 형식이 아닙니다. 저장하지 않았습니다."],
      ] as const) {
        const r = vm.g9crm("cred set studio-key", input);
        expect([input, r.code]).toEqual([input, 2]);
        expect(r.stdout).toContain(said);
        expect(r.stdout).not.toContain("my studio key");
        expect(existsSync(file)).toBe(false);
      }
      expect(vm.systemctl()).toEqual([]);
      const before = Math.floor(Date.now() / 1000);
      const r = vm.g9crm("cred set studio-key", ` Owner@Example.COM \n${KEY}\n${KEY}\n`);
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(r.stdout).not.toContain(KEY);
      expect(r.stdout).not.toContain(Buffer.from(KEY, "utf8").toString("base64"));
      expect(r.stdout).toMatch(/저장했습니다 — STUDIO 승인키: 등록됨 \(\d{4}-\d{2}-\d{2}\) · ow\*\*\*@example\.com \(확인: sudo g9crm status 의 \[STUDIO\]\)\n다시 시작: g9-crm-studio\n$/u);
      expect([mode(file), statSync(file).uid, statSync(file).gid]).toEqual([0o600, 0, 0]);
      const env = Object.fromEntries(readFileSync(file, "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      expect(Object.keys(env)).toEqual(["STUDIO_APPROVER_EMAIL", "STUDIO_APPROVAL_KEY_B64", "STUDIO_KEY_SET_AT"]);
      expect(env.STUDIO_APPROVER_EMAIL).toBe("owner@example.com");
      expect(Buffer.from(env.STUDIO_APPROVAL_KEY_B64!, "base64").toString("utf8")).toBe(KEY);
      expect(Number(env.STUDIO_KEY_SET_AT)).toBeGreaterThanOrEqual(before);
      // what the studio service reads from it is the key as typed (studio/vm-key.ts)
      const read = studioKeyFromEnv(env);
      expect([read.error, read.key?.email, read.key?.key.reveal()]).toEqual([null, "owner@example.com", KEY]);
      expect(vm.systemctl()).toEqual(restart);
      // cred status: 있음; status [STUDIO]: 등록됨 (date) · masked e-mail
      expect(vm.g9crm("cred status").stdout).toMatch(/\nstudio-key {4}있음\n/u);
      const day = new Date((Number(env.STUDIO_KEY_SET_AT) + 9 * 3600) * 1000).toISOString().slice(0, 10);
      const keyLine = () => vm.g9crm("status").stdout.split("\n").filter((l) => l.startsWith("  STUDIO 승인키: "));
      expect(keyLine()).toEqual([`  STUDIO 승인키: 등록됨 (${day}) · ow***@example.com — 전용 주소 [사진 페이지 승인]`]);
      // the studio service found the key refused (this registration): 막힘; another registration's block: 등록됨
      mkdirSync(join(vm.root, "run-studio"));
      const svc = (state: string, setAt: number) => writeFileSync(vm.studioStatusFile, JSON.stringify({ schema_version: 1, written_at: new Date().toISOString(), studio: { approve_key: { state, set_at: setAt, web: true } } }));
      svc("blocked", Number(env.STUDIO_KEY_SET_AT));
      expect(keyLine()).toEqual(["  STUDIO 승인키: 막힘 — 키가 맞지 않음 (전용 주소의 자동 승인 멈춤 — sudo g9crm cred set studio-key 로 다시 등록) · ow***@example.com"]);
      svc("blocked", Number(env.STUDIO_KEY_SET_AT) - 60);
      expect(keyLine()).toEqual([`  STUDIO 승인키: 등록됨 (${day}) · ow***@example.com — 전용 주소 [사진 페이지 승인]`]);
      svc("missing", 0);
      expect(keyLine()).toEqual([`  STUDIO 승인키: 등록됨 (${day}) · ow***@example.com — 그러나 g9-crm-studio 가 읽지 못함 (sudo g9crm log studio · sudo g9crm cred set studio-key)`]);
      // no crm run of g9crm got the key or its file's names, and no output showed it
      for (const names of vm.allEnvNames()) for (const k of ["STUDIO_APPROVAL_KEY_B64", "STUDIO_APPROVER_EMAIL", "STUDIO_KEY_SET_AT"]) expect(names).not.toContain(k);
      expect(vm.g9crm("status").stdout).not.toContain(KEY);
      // cleared: the file goes, the service restarts; again: nothing to clear
      const n = vm.systemctl().length;
      expect(vm.g9crm("cred clear studio-key").stdout).toBe("STUDIO 승인키를 지웠습니다 — 전용 주소의 [사진 페이지 승인]은 다시 등록할 때까지 멈춥니다(관리 화면 '웹 시안'의 승인키 입력은 그대로)\n다시 시작: g9-crm-studio\n");
      expect(existsSync(file)).toBe(false);
      expect(vm.systemctl().slice(n)).toEqual(restart);
      expect(vm.g9crm("cred clear studio-key").stdout).toBe("STUDIO 승인키: 없음 — 지울 것이 없습니다\n");
      expect(keyLine()).toEqual([KEY_NONE_LINE]);
      const help = vm.g9crm("--help").stdout;
      for (const s of ["cred set studio-key", "cred clear studio-key", "studio-key.env"]) expect(help).toContain(s);
      // kit 0.12.11 review: the key exactly as typed - spaces at either end too (the admin form sends it so; read without
      // IFS= stripped them, and STUDIO then refused every approval of the VM's key)
      const SPACED = "  spaced studio key  ";
      expect(vm.g9crm("cred set studio-key", `owner@example.com\n${SPACED}\n${SPACED}\n`).code).toBe(0);
      const spaced = Object.fromEntries(readFileSync(file, "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      expect(Buffer.from(spaced.STUDIO_APPROVAL_KEY_B64!, "base64").toString("utf8")).toBe(SPACED);
      expect(studioKeyFromEnv(spaced).key?.key.reveal()).toBe(SPACED);
    } finally {
      vm.cleanup();
    }
  });

  it("tg contacts / tg user: database only, never the session; contacts needs a session, asks for a sync, then shows the status (and says when the service is off)", () => {
    const vm = fakeVm();
    try {
      expect(vm.g9crm("tg contacts")).toMatchObject({ code: 1, stdout: "먼저 sudo g9crm cred set tg-user — 회사 Telegram 세션이 없습니다\n" });
      const statusLine = "[Telegram 계정(MTProto)] 연결됨 · G9 Test @g9_test_co · 사용자 ID …0001\n";
      expect(vm.g9crm("tg user")).toMatchObject({ code: 0, stdout: `회사 Telegram 세션 없음 — sudo g9crm cred set tg-user (아래는 마지막으로 기록된 상태)\n${statusLine}` });
      writeFileSync(join(vm.creds, "tg-user.env"), TG_USER_FILE, { mode: 0o600 });
      expect(vm.g9crm("tg user")).toMatchObject({ code: 0, stdout: statusLine });
      const r = vm.g9crm("tg contacts");
      expect([r.code, r.stdout]).toEqual([0, `연락처 다시 읽기를 요청했습니다 — 실행 중인 g9-crm-tg-user 가 몇 초 안에 읽습니다(확인: sudo g9crm tg user)\n0초 뒤 상태(다시 보기: sudo g9crm tg user):\n${statusLine}`]);
      expect(vm.args()).toEqual(["tg-user-status", "tg-user-status", "tg-contacts-sync", "tg-user-status"]);
      for (const names of vm.allEnvNames()) {
        expect(names).toContain("CRM_DATABASE_URL");
        for (const k of ["TG_USER_SESSION", "TG_USER_API_HASH", "TG_USER_API_ID"]) expect(names).not.toContain(k);
      }
      expect(vm.systemctl()).toEqual(["is-active --quiet g9-crm-tg-user"]);
      vm.caddyDown(); // the stub's is-active fails for every unit then
      expect(vm.g9crm("tg contacts").stdout).toContain("!! g9-crm-tg-user 가 꺼져 있습니다 — 켜지면 읽습니다");
      for (const bad of ["tg contacts now", "tg user --brief"]) {
        const b = vm.g9crm(bad);
        expect([bad, b.code]).toEqual([bad, 2]);
      }
    } finally {
      vm.cleanup();
    }
  });

  it("status: [Telegram 계정(MTProto)] and [ERP 원장] with and without the session and the folder, TG_SEND_ENABLED as tg-send.env sets it - no run sees the session or the api hash", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      writeFileSync(join(vm.creds, "tg-user.env"), TG_USER_FILE, { mode: 0o600 });
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\n`);
      writeFileSync(join(vm.etc, "tg-send.env"), "TG_SEND_ENABLED=true\n");
      const r = vm.g9crm("status");
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(r.stdout).toContain("\n[발송] WA_SEND_ENABLED=false · TG_SEND_ENABLED=true (false = 아무것도 보내지 않음)\n");
      expect(r.stdout).toContain(
        "[Telegram 계정(MTProto)] 세션 있음 · 발송 켜짐 (sudo g9crm tg send · tg user)\n" +
          // kit 0.12.10: the three, then the Business-bot checks - up to three since 0.12.11 (customer chats the bot never
          // delivered); a seventh line is cut
          "  연결됨 · G9 Test @g9_test_co · 사용자 ID …0001 · 연락처 저장 3\n  발송 꺼짐(sudo g9crm tg send on) · 보낼 차례 0\n  오류: 없음\n  !! 봇 확인 1\n  !! 봇 확인 2\n  !! 봇 확인 3\n" +
          "[ERP 접속 포인트]\n  line1\n  line2\n  line3\n" +
          // kit 0.12.0: up to four ledger lines (the seller's account - last four digits - among them), then the templates
          `[ERP 원장] Google Drive 폴더 ${FOLDER} · 자동 읽기 (공유 대상 · 끄기: sudo g9crm erp drive)\n  거래 단계: ERP 문서에 이어진 진행 거래는 자동 이동 (끄기: sudo g9crm erp auto off)\n  erp1\n  erp2\n  erp3\n  erp4\n` +
          "[정형 문구] 사용 중 0종 · 승인 대기 11종\n  승인 대기 문구 읽기: sudo g9crm templates → 승인: sudo g9crm templates approve <Txx|all> (화면에는 사용 중인 것만)\n\n[자격 증명]\n",
      );
      expect(r.stdout).toMatch(/\n {2}tg-user {7}있음\n/u);
      for (const s of [TG_SESSION.slice(0, 40), TG_API_HASH]) expect(r.stdout).not.toContain(s);
      for (const c of ["is-active g9-crm-tg-user", "is-enabled g9-crm-tg-user"]) expect(vm.systemctl()).toContain(c);
      // the account's status from the database, the ledger's with the folder; never the session
      const args = vm.args();
      const settings = vm.lines("settings");
      expect(settings[args.indexOf("tg-user-status --brief")]).toBe("TG_SEND_ENABLED=false ERP_DRIVE_FOLDER=<unset>");
      expect(settings[args.indexOf("erp-buyers-status --brief")]).toBe(`TG_SEND_ENABLED=false ERP_DRIVE_FOLDER=${FOLDER}`);
      for (const names of vm.allEnvNames()) for (const k of ["TG_USER_SESSION", "TG_USER_API_HASH", "TG_USER_API_ID", "TG_BOT_TOKEN"]) expect(names).not.toContain(k);
      // without the session, the folder and the switch: one line for the account, the ledger's imports still shown
      for (const f of [join(vm.creds, "tg-user.env"), join(vm.etc, "erp.env"), join(vm.etc, "tg-send.env")]) rmSync(f);
      const off = vm.g9crm("status").stdout;
      expect(off).toContain("\n[발송] WA_SEND_ENABLED=false · TG_SEND_ENABLED=false (false = 아무것도 보내지 않음)\n");
      expect(off).toContain("[Telegram 계정(MTProto)] 세션 없음 — sudo g9crm cred set tg-user (연락처를 ERP 바이어와 잇기 · 승인한 메시지 발송)\n[ERP 접속 포인트]\n");
      expect(off).toContain("[ERP 원장] 자동 읽기 꺼짐 — sudo g9crm erp drive <폴더 URL 또는 ID>\n  거래 단계: ERP 문서에 이어진 진행 거래는 자동 이동 (끄기: sudo g9crm erp auto off)\n  erp1\n  erp2\n  erp3\n  erp4\n[정형 문구]");
      expect(off).toMatch(/\n {2}tg-user {7}없음\n/u);
    } finally {
      vm.cleanup();
    }
  });

  it("sync runs the bridge once with what its service loads (erp.env, tg-send.env after crm.env); log tg-user follows the account's service; restart takes it along; the help and the usages name the 0.10.0 commands", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      writeFileSync(join(vm.etc, "erp.env"), `ERP_DRIVE_FOLDER=${FOLDER}\n`);
      writeFileSync(join(vm.etc, "tg-send.env"), "TG_SEND_ENABLED=true\n");
      writeFileSync(join(vm.creds, "tg-user.env"), TG_USER_FILE, { mode: 0o600 });
      expect(vm.g9crm("sync").code).toBe(0);
      expect(vm.args()).toEqual(["cloud-sync --once"]);
      expect(vm.lines("settings")).toEqual([`TG_SEND_ENABLED=true ERP_DRIVE_FOLDER=${FOLDER}`]);
      expect(vm.envNames()).toContain("CRM_DATABASE_URL");
      expect(vm.envNames()).not.toContain("TG_USER_SESSION");

      expect(vm.g9crm("log tg-user").code).toBe(0);
      expect(vm.journalctl()).toEqual(["-u g9-crm-tg-user -f -n 50 --no-pager"]);
      expect(vm.g9crm("restart").stdout).toContain("다시 시작: g9-crm-tg-user\n");

      const help = vm.g9crm("--help").stdout;
      for (const s of ["cred set tg-user", "cred clear tg-user", "tg user", "tg contacts", "tg send [on|off]", "erp drive <폴더 URL 또는 ID>", "erp drive [off]", "erp import [--force] [<JSON 경로>]", "tg-user.env"]) expect(help).toContain(s);
      expect(help).not.toContain(TG_SESSION.slice(0, 40));
      expect(vm.g9crm("cred bogus").stdout).toContain("cred set telegram | cred set tg-user | cred clear tg-user | cred set web | cred set studio-key | cred clear studio-key | cred import-mq");
      expect(vm.g9crm("tg bogus").stdout).toContain("tg media-retry | tg user | tg contacts | tg send [on|off]");
      expect(vm.g9crm("erp drive a b").stdout).toBe("sudo g9crm erp drive [<폴더 URL 또는 ID> | off] | erp import [--force] [<JSON 경로>] | erp auto [on|off] | erp feed|ack|link|unlink|status …\n");
    } finally {
      vm.cleanup();
    }
  });

  // ---------------------------------------------------------------- kit 0.12.0: boilerplate texts, STUDIO, the web line

  const TEMPLATES_USAGE = "sudo g9crm templates [list [--all]] | templates seed | templates approve <Txx|all> | templates retire <Txx>\n";

  it("templates: list [--all] and seed go straight to crm (crm.env and db.env only); approve | retire check the type first (t03 is T03, all only for approve), ask who decides and pass the name on as --by; a bad type, no name or extra words stop before crm runs; crm's exit codes pass through", () => {
    const vm = fakeVm();
    try {
      const argv = () => vm.stubFile("tpl.argv").trimEnd().split("\n");
      const list = vm.g9crm("templates");
      expect([list.code, list.stderr]).toEqual([0, ""]);
      expect(list.stdout).toBe("정형 문구: 사용 중 0종 · 승인 대기 11종\nT01 v1 · 인사 · 답장 · 승인 대기\n  [ko]\n    {{buyer_name}} 님, 안녕하세요.\n");
      expect(argv()).toEqual(["templates", "list"]);
      expect(vm.g9crm("templates list").code).toBe(0);
      expect(argv()).toEqual(["templates", "list"]);
      expect(vm.g9crm("templates list --all").code).toBe(0);
      expect(argv()).toEqual(["templates", "list", "--all"]);
      expect(vm.g9crm("templates seed").stdout).toContain("정형 문구 시드: 새로 넣음 T01, T02 — 승인 대기");
      expect(argv()).toEqual(["templates", "seed"]);

      // approve: the type first, then who decides (typed in plain view; spaces at both ends dropped, inner ones kept)
      const a = vm.g9crm("templates approve t03", "  Kim Test 김  \n");
      expect([a.code, a.stderr]).toEqual([0, ""]);
      expect(a.stdout).toBe(
        "정형 문구 승인: T03 — 승인하면 화면의 [정형 문구]에서 고를 수 있습니다(보내기는 지금처럼 발송 승인을 거침).\n" +
          "  문구(ko · en)와 변수는 먼저 sudo g9crm templates 로 읽으세요. 그만두기: 빈 줄 Enter 또는 Ctrl+C\n" +
          "승인함: T03 v1 — 사용 중\n",
      );
      // one argument --by=<name> (kit 0.12.0 review OPERATIONS-3: a name starting with '-' reaches crm as typed)
      expect(argv()).toEqual(["templates", "approve", "T03", "--by=Kim Test 김"]);
      expect(vm.g9crm("templates approve ALL", "Kim Test\n").stdout).toContain("정형 문구 승인: 승인 대기인 모든 유형 — ");
      expect(argv()).toEqual(["templates", "approve", "all", "--by=Kim Test"]);
      expect(vm.g9crm("templates approve T04", "-Kim\n").code).toBe(0);
      expect(argv()).toEqual(["templates", "approve", "T04", "--by=-Kim"]);
      // retire: a name too, and the prompt says until when (OPERATIONS-2)
      const r = vm.g9crm("templates retire t08", "Kim Test\n");
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(r.stdout).toContain("정형 문구 사용 중지: T08 — 다시 쓸 때까지(sudo g9crm templates approve T08) 화면의 [정형 문구]에서 빠집니다");
      expect(argv()).toEqual(["templates", "retire", "T08", "--by=Kim Test"]);
      // database only: crm.env and db.env, never a secret of another channel nor the web or MQ settings
      for (const names of vm.allEnvNames()) {
        expect(names).toContain("CRM_DATABASE_URL");
        for (const k of ["WA_APP_SECRET", "TG_BOT_TOKEN", "TG_USER_SESSION", "CRM_WEBHOOK_SECRET", "CRM_AMQP_URL"]) expect(names).not.toContain(k);
      }

      // refused before crm runs
      const runs = vm.args().length;
      for (const [args, input, out] of [
        ["templates approve", "Kim\n", TEMPLATES_USAGE],
        ["templates approve T3", "Kim\n", "유형은 T01 처럼 T 와 숫자 두 자리(또는 all)입니다 — sudo g9crm templates 에 나옴\n"],
        ["templates approve T100", "Kim\n", "유형은 T01 처럼 T 와 숫자 두 자리(또는 all)입니다 — sudo g9crm templates 에 나옴\n"],
        ["templates approve 'T03;id'", "Kim\n", "유형은 T01 처럼 T 와 숫자 두 자리(또는 all)입니다 — sudo g9crm templates 에 나옴\n"],
        ["templates retire all", "Kim\n", "유형은 T01 처럼 T 와 숫자 두 자리입니다 — sudo g9crm templates 에 나옴\n"],
        ["templates approve T03 T04", "Kim\n", TEMPLATES_USAGE],
        ["templates list --bogus", "", TEMPLATES_USAGE],
        ["templates seed now", "", TEMPLATES_USAGE],
        ["templates bogus", "", TEMPLATES_USAGE],
      ] as const) {
        const x = vm.g9crm(args, input);
        expect([args, x.code, x.stdout]).toEqual([args, 2, out]);
      }
      for (const input of ["\n", "", "   \n", "Kim\u0001Test\n", "\u001b[31mKim\n"]) {
        const x = vm.g9crm("templates approve T03", input);
        expect([JSON.stringify(input), x.code]).toEqual([JSON.stringify(input), 2]);
        expect(x.stdout.endsWith("이름이 없어 그만뒀습니다 — 바꾼 것 없음\n")).toBe(true);
      }
      expect(vm.args().length).toBe(runs);

      // crm's refusal (exit 2, its message) and a failure pass through
      vm.act("tpl", "refused");
      const no = vm.g9crm("templates approve T05", "Kim Test\n");
      expect([no.code, no.stderr]).toEqual([2, "crm: 승인할 정형 문구(승인 대기)가 없습니다 — T05\n"]);
      vm.act("tpl", "dbdown");
      expect(vm.g9crm("templates").code).toBe(1);
      // the help names them
      const help = vm.g9crm("--help").stdout;
      for (const s of ["templates [list [--all]]", "templates seed", "templates approve <Txx|all>", "templates retire <Txx>"]) expect(help).toContain(s);
    } finally {
      vm.cleanup();
    }
  });

  it("status [정형 문구]: the counts from crm templates list's summary line (database only; nothing else of the list shown), a hint while some wait, a word when there are none, and a failed check said so", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      const block = () => {
        const r = vm.g9crm("status");
        expect([r.code, r.stderr]).toEqual([0, ""]);
        expect(r.stdout).not.toContain("{{buyer_name}}");
        return r.stdout.slice(r.stdout.indexOf("[정형 문구]"), r.stdout.indexOf("\n\n[자격 증명]") + 1);
      };
      expect(block()).toBe("[정형 문구] 사용 중 0종 · 승인 대기 11종\n  승인 대기 문구 읽기: sudo g9crm templates → 승인: sudo g9crm templates approve <Txx|all> (화면에는 사용 중인 것만)\n");
      expect(vm.stubFile("tpl.argv").trimEnd().split("\n")).toEqual(["templates", "list"]);
      vm.setTemplatesSummary("정형 문구: 사용 중 11종 · 승인 대기 0종");
      expect(block()).toBe("[정형 문구] 사용 중 11종 · 승인 대기 0종\n");
      // the line the real CLI prints (messages/templates.ts templatesSummary, `crm templates list` first line) is read the same way
      vm.setTemplatesSummary(templatesSummary({ active: 3, proposed: 8 }));
      expect(block().split("\n")[0]).toBe("[정형 문구] 사용 중 3종 · 승인 대기 8종");
      vm.setTemplatesSummary("정형 문구: 사용 중 0종 · 승인 대기 0종");
      expect(block()).toBe("[정형 문구] 사용 중 0종 · 승인 대기 0종\n  정형 문구가 없습니다 — sudo g9crm templates seed\n");
      // kit 0.12.0 review (OPERATIONS-2): types taken out of use are not "none seeded" - counted, and how one comes back
      vm.setTemplatesSummary(templatesSummary({ active: 0, proposed: 0, stopped: 11 }));
      expect(block()).toBe("[정형 문구] 사용 중 0종 · 승인 대기 0종 · 사용 중지 11종\n  사용 중지한 유형 다시 쓰기: sudo g9crm templates approve <Txx> (하나씩 — 유형은 sudo g9crm templates 에 나옴)\n");
      vm.setTemplatesSummary(templatesSummary({ active: 9, proposed: 1, stopped: 1 }));
      expect(block()).toBe(
        "[정형 문구] 사용 중 9종 · 승인 대기 1종 · 사용 중지 1종\n" +
          "  승인 대기 문구 읽기: sudo g9crm templates → 승인: sudo g9crm templates approve <Txx|all> (화면에는 사용 중인 것만)\n" +
          "  사용 중지한 유형 다시 쓰기: sudo g9crm templates approve <Txx> (하나씩 — 유형은 sudo g9crm templates 에 나옴)\n",
      );
      // only the numbers are taken from crm's line
      vm.setTemplatesSummary("정형 문구: 사용 중 10종 · 승인 대기 1종 \u001b[2J");
      expect(block().split("\n")[0]).toBe("[정형 문구] 사용 중 10종 · 승인 대기 1종");
      vm.setTemplatesSummary("something else");
      expect(block()).toBe("[정형 문구] 확인 실패 — sudo g9crm templates\n");
      vm.act("tpl", "dbdown");
      expect(block()).toBe("[정형 문구] 확인 실패 — sudo g9crm templates\n");
    } finally {
      vm.cleanup();
    }
  });

  it("status [메시지 단계] (kit 0.12.6): off without the Claude key, the stage service's file (missing · old · fresh, control characters dropped, the readings a batch brought apart); stages on|off|max write stage.env (each keeps the other) and restart the service; backfill counts first and sends on a typed yes only, cancel too; export writes root 0600 under exports/", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      const block = () => {
        const out = vm.g9crm("status").stdout;
        return out.slice(out.indexOf("[메시지 단계]"), out.indexOf("[발송]"));
      };
      expect(block()).toBe("[메시지 단계] 꺼짐 — 회사 Claude 키 없음 (sudo g9crm cred set anthropic)\n");
      writeFileSync(join(vm.creds, "anthropic.env"), "ANTHROPIC_API_KEY=sk-ant-test-0000000000000000000000\n", { mode: 0o600 });
      expect(block()).toBe("[메시지 단계] 상태 파일 없음 — g9-crm-stage 가 꺼져 있거나 시작 중 (sudo g9crm restart · sudo g9crm log stage)\n");
      mkdirSync(join(vm.root, "run-stage"));
      const status = (at: Date, stages: Record<string, unknown>) => writeFileSync(vm.stageStatusFile, JSON.stringify({ schema_version: 1, written_at: at.toISOString(), stages }));
      const counts = { on: true, model: "claude-opus-5-5", daily_max: 1500, today: 12, claude: 340, manual: 9, corrected: 4, pending: 3, failed: 1, batches_open: 1, last_error: null };
      status(new Date(Date.now() - 11 * 60_000), counts);
      expect(block()).toMatch(/^\[메시지 단계\] 상태 파일이 오래됨\(\d\d-\d\d \d\d:\d\d:\d\d\) — g9-crm-stage 가 멈춤\? \(sudo g9crm log stage\)\n$/u);
      status(new Date(), { ...counts, last_error: "APIError:529\u001b[2J" });
      expect(block()).toBe(
        "[메시지 단계] 켜짐 · Claude claude-opus-5-5 낮은 노력 · 오늘 12 / 상한 1500 · 제안만(거래는 움직이지 않음)\n" +
          "  Claude 읽음 340 · 담당자가 고침 9(Claude 와 다름 4) · 기다림 3 · 실패 1 · 일괄 진행 1\n" +
          "  최근 오류: APIError:529 [2J (sudo g9crm log stage)\n",
      );
      status(new Date(), { ...counts, on: false, daily_max: 0 });
      expect(block().split("\n")[0]).toBe("[메시지 단계] 읽기 꺼짐(sudo g9crm stages on) · Claude claude-opus-5-5 낮은 노력 · 오늘 12 (상한 없음) · 제안만(거래는 움직이지 않음)");
      // readings imported from a batch today: shown apart - the cap counts live calls only
      // the billed calls (what the cap counts: readings and answers without one) when the file has them
      status(new Date(), { ...counts, calls_today: 14, today_batch: 4800 });
      expect(block().split("\n")[0]).toBe("[메시지 단계] 켜짐 · Claude claude-opus-5-5 낮은 노력 · 오늘 14 / 상한 1500 · 일괄 받음 4800 · 제안만(거래는 움직이지 않음)");

      // the switches: stage.env (0644), each keeps the other's value; the service restarts
      const env = () => readFileSync(join(vm.etcDir, "stage.env"), "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
      expect(vm.g9crm("stages off").code).toBe(0);
      expect(env()).toEqual(["CRM_STAGE_CLASSIFY=off"]);
      expect(mode(join(vm.etcDir, "stage.env"))).toBe(0o644);
      expect(vm.g9crm("stages max 200").code).toBe(0);
      expect(env()).toEqual(["CRM_STAGE_CLASSIFY=off", "CRM_STAGE_DAILY_MAX=200"]);
      expect(vm.g9crm("stages on").code).toBe(0);
      expect(env()).toEqual(["CRM_STAGE_CLASSIFY=on", "CRM_STAGE_DAILY_MAX=200"]);
      expect(vm.g9crm("stages max").stdout).toContain("하루 실시간 읽기 상한: 200");
      for (const bad of ["stages max abc", "stages max 2000000", "stages max 1 2", "stages on now", "stages nope"]) expect([bad, vm.g9crm(bad).code]).toEqual([bad, 2]);
      expect(env()).toEqual(["CRM_STAGE_CLASSIFY=on", "CRM_STAGE_DAILY_MAX=200"]);
      expect(vm.systemctl().filter((l) => l === "restart g9-crm-stage")).toHaveLength(3); // off · max 200 · on (not the refused ones)

      // backfill: a dry run first; nothing more without a typed yes
      // the crm runs as the fake runuser recorded them: "<account> <crm args>"
      const crmRuns = () => vm.lines("runuser.log").map((l) => l.slice(l.indexOf(" ") + 1));
      const before = crmRuns().length;
      const no = vm.g9crm("stages backfill 30", "no\n");
      expect(no.code).toBe(2);
      expect(no.stdout).toContain("그만뒀습니다 — 보낸 것 없음");
      expect(crmRuns().slice(before)).toEqual(["stages backfill --days 30 --dry-run"]);
      const yes = vm.g9crm("stages backfill 30", "yes\n");
      expect(yes.code).toBe(0);
      expect(crmRuns().slice(before + 1)).toEqual(["stages backfill --days 30 --dry-run", "stages backfill --days 30 --by g9crm:root"]);
      expect(vm.g9crm("stages backfill 0").code).toBe(2);

      // cancel: a batch id, then a typed yes - nothing runs before it
      const runs = crmRuns().length;
      for (const bad of ["stages cancel", "stages cancel a/b", "stages cancel a b"]) expect([bad, vm.g9crm(bad, "yes\n").code]).toEqual([bad, 2]);
      const keep = vm.g9crm("stages cancel msgbatch_01abc", "no\n");
      expect([keep.code, keep.stdout]).toEqual([2, expect.stringContaining("그만뒀습니다 — 바꾼 것 없음")]);
      expect(crmRuns()).toHaveLength(runs);
      const cancel = vm.g9crm("stages cancel msgbatch_01abc", "yes\n");
      expect(cancel.code).toBe(0);
      expect(crmRuns().slice(runs)).toEqual(["stages cancel msgbatch_01abc"]);
      expect(cancel.stdout).toContain("닫았습니다 — 남은 메시지는 다음 sudo g9crm stages backfill 이 다시 보냅니다");
      expect(vm.g9crm("--help").stdout).toContain("stages cancel <일괄>");
      // the crm cancel fails (the key refused, Anthropic out of reach - it closed nothing): g9crm stops with its code
      vm.setMode("apifail");
      const failed = vm.g9crm("stages cancel msgbatch_01abc", "yes\n");
      expect(failed.code).toBe(1);
      expect(failed.stdout).not.toContain("닫았습니다");
      vm.setMode("lines");
      // what the crm says: Anthropic refused the cancel (gone or ended there) - closed here, with a warning; closed already
      const said = (r: Record<string, unknown>) => vm.act("stagecancel", JSON.stringify({ batch_id: "msgbatch_01abc", ...r }));
      said({ state: "canceled", closed: true, released: 5, anthropic: "refused" });
      const refused = vm.g9crm("stages cancel msgbatch_01abc", "yes\n");
      expect(refused.code).toBe(0);
      expect(refused.stdout).toContain("!! Anthropic 이 취소를 받지 않았습니다(그쪽에 없거나 이미 끝난 일괄) — 여기서만 닫았습니다");
      expect(refused.stdout).not.toContain("닫았습니다 —");
      said({ state: "imported", closed: false, released: 0, anthropic: "not_asked" });
      const again = vm.g9crm("stages cancel msgbatch_01abc", "yes\n");
      expect([again.code, again.stdout]).toEqual([0, expect.stringContaining("이미 닫힌 일괄입니다 — 바꾼 것 없음")]);
      expect(again.stdout).not.toContain("닫았습니다 —");

      // export: root 0600 under exports/ (the service account writes nothing)
      const ex = vm.g9crm("stages export 30 --manual-only");
      expect(ex.code).toBe(0);
      expect(crmRuns().at(-1)).toBe("stages export --out - --days 30 --manual-only");
      const dir = join(vm.crmRoot, "exports");
      const files = readdirSync(dir);
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/^message-stages-\d{8}-\d{4}\.jsonl$/u);
      expect([mode(dir), mode(join(dir, files[0]!))]).toEqual([0o700, 0o600]);
      expect(ex.stdout).toContain(`${join(dir, files[0]!)} (4줄, root 0600)`);
      // no crm run of these gets a secret it does not need: the Claude key only where Claude is called
      for (const names of vm.allEnvNames()) expect(names).not.toContain("TG_BOT_TOKEN");
    } finally {
      vm.cleanup();
    }
  });

  it("status [STUDIO]: off without mq.env, the studio service's file (missing · unreadable · older than 10 minutes · fresh: MQ state and the drafts by status, control characters dropped), the approval off without web.env - and [웹 게시 인계] from web.env without its secret; no crm run gets the web secret or the MQ address", () => {
    const vm = fakeVm();
    try {
      vm.setMode("lines");
      const lines = () => {
        const r = vm.g9crm("status");
        expect([r.code, r.stderr]).toEqual([0, ""]);
        const out = r.stdout;
        return out.slice(out.indexOf("[웹 게시 인계]"), out.indexOf("[메시지 단계]"));
      };
      // kit 0.12.0: the first [STUDIO] line ends with the customer pages switch, off by default with a line saying why
      expect(lines()).toBe(
        "[웹 게시 인계] 꺼짐 — 켜기: sudo g9crm cred set web → sudo g9crm web-posts on\n" +
          "[STUDIO] 꺼짐 — MQ 접속 정보 없음 (Cloud Shell 에서 bootstrap.sh 다시 실행 — MQ /studio 와 접속 정보를 옮김) · 고객 사진 페이지 꺼짐\n" +
          `${PAGES_OFF_LINE}\n${KEY_NONE_LINE}\n`,
      );
      const pw = "crmTESTpassword0123456789abcdefghijklmnopq";
      writeFileSync(join(vm.creds, "mq.env"), `CRM_AMQP_URL=amqps://crm:${pw}@g9-mq.internal:5671/%2Fvector\nCRM_STUDIO_AMQP_URL=amqps://crm:${pw}@g9-mq.internal:5671/%2Fstudio\n`, { mode: 0o600 });
      expect(lines()).toContain("[STUDIO] 상태 파일 없음 — g9-crm-studio 가 꺼져 있거나 시작 중 (sudo g9crm restart · sudo g9crm log studio) · 고객 사진 페이지 꺼짐\n");
      mkdirSync(join(vm.root, "run-studio"));
      writeFileSync(vm.studioStatusFile, "not json");
      expect(lines()).toContain("[STUDIO] 상태 파일을 읽지 못했습니다 — sudo g9crm log studio · 고객 사진 페이지 꺼짐\n");
      const status = (at: Date, lastError: string | null) =>
        writeFileSync(
          vm.studioStatusFile,
          JSON.stringify({
            schema_version: 1,
            written_at: at.toISOString(),
            studio: {
              mq: { state: "connected", target: "amqps://g9-mq.internal:5671/studio (crm)", since: null, consuming: true, last_error: lastError, last_event_at: null, published: 2, returned: 0, received: 3, invalid: 1, handler_errors: 0, reconnects: 0 },
              drafts: { requested: 1, started: 0, data_received: 1, ready: 1, failed: 0, released: 2, approve_failed: 0, superseded: 1 },
              resent: { requests: 0, released: 0, errors: 0 },
            },
          }),
        );
      status(new Date(Date.now() - 11 * 60_000), null);
      expect(lines()).toMatch(/\[STUDIO\] 상태 파일이 오래됨\(\d\d-\d\d \d\d:\d\d:\d\d\) — g9-crm-studio 가 멈춤\? \(sudo g9crm log studio\) · 고객 사진 페이지 꺼짐\n/u);
      status(new Date(), "connect\u001b[2J ECONNREFUSED");
      expect(lines()).toBe(
        "[웹 게시 인계] 꺼짐 — 켜기: sudo g9crm cred set web → sudo g9crm web-posts on\n" +
          "[STUDIO] 웹 시안 MQ connected · amqps://g9-mq.internal:5671/studio (crm) · 받음 3 · 형식 오류 1 · 처리 오류 0 · 보냄 2 · 고객 사진 페이지 꺼짐\n" +
          "  요청 중 2 · 승인 대기 1 · 실패 0 · 배포됨 2 · 승인 안 됨 0 · 대체됨 1\n" +
          "  (요청: 화면 발송 승인 카드의 [사진 페이지 요청] · 관리 화면 웹 시안 — 승인: 전용 주소 [사진 페이지 승인](VM 승인키) · 관리 화면 웹 시안(승인키 입력))\n" +
          "  최근 오류: connect [2J ECONNREFUSED\n" +
          "  승인 꺼짐 — 웹 함수 주소 · CRM_WEBHOOK_SECRET 없음 (sudo g9crm cred set web)\n" +
          `${PAGES_OFF_LINE}\n${KEY_NONE_LINE}\n`,
      );
      // studio pages on (studio-pages.env): the line says so and the reason line goes; a value it does not know is off
      writeFileSync(join(vm.etc, "studio-pages.env"), "STUDIO_CUSTOMER_PAGES=true\n");
      const pagesOn = lines();
      expect(pagesOn).toContain("· 보냄 2 · 고객 사진 페이지 켜짐\n");
      expect(pagesOn).not.toContain(PAGES_OFF_LINE);
      expect(pagesOn).toContain(`${PAGES_ON_LINE(15)}\n`);
      writeFileSync(join(vm.etc, "studio-pages.env"), "STUDIO_CUSTOMER_PAGES=true\nSTUDIO_PAGE_KEEP_DAYS=30\n");
      expect(lines()).toContain(`${PAGES_ON_LINE(30)}\n`);
      writeFileSync(join(vm.etc, "studio-pages.env"), "STUDIO_CUSTOMER_PAGES=maybe\n");
      expect(lines()).toContain("· 보냄 2 · 고객 사진 페이지 꺼짐(값이 이상함 — sudo g9crm studio pages off)\n");
      rmSync(join(vm.etc, "studio-pages.env"));
      // with web.env: the approval is on; the hand-off only with its switch on (OPERATIONS-5), then its line names the
      // address and the mode; the secret never shows
      const secret = "0123456789abcdef".repeat(4);
      writeFileSync(join(vm.creds, "web.env"), `CRM_WEB_FUNCTIONS_URL=https://asia-northeast3-g9test.cloudfunctions.net\nCRM_WEBHOOK_SECRET=${secret}\nCRM_WEB_POSTS_APPROVAL=web-key\nCRM_WEB_POSTS_HANDOFF=off\n`, { mode: 0o600 });
      status(new Date(), null);
      const half = lines();
      expect(half.startsWith("[웹 게시 인계] 꺼짐 — 켜기: sudo g9crm web-posts on (웹 함수 연결은 있음 — STUDIO 사진 페이지 승인은 그대로)\n[STUDIO] 웹 시안 MQ connected")).toBe(true);
      expect(half).not.toContain("승인 꺼짐");
      writeFileSync(join(vm.creds, "web.env"), `CRM_WEB_FUNCTIONS_URL=https://asia-northeast3-g9test.cloudfunctions.net\nCRM_WEBHOOK_SECRET=${secret}\nCRM_WEB_POSTS_APPROVAL=web-key\nCRM_WEB_POSTS_HANDOFF=on\n`, { mode: 0o600 });
      const on = lines();
      expect(on.startsWith("[웹 게시 인계] 켜짐 — asia-northeast3-g9test.cloudfunctions.net · site g9-promo · 승인 방식 web-key (sudo g9crm web-approval) · 결과는 건수만\n[STUDIO] 웹 시안 MQ connected")).toBe(true);
      expect(on).not.toContain("승인 꺼짐");
      expect(on).not.toContain("최근 오류");
      // kit 0.12.5: the marks' counts when the file has them (a file of an older studio service has none - no line)
      expect(on).not.toContain("AAA 추적");
      const withMarks = JSON.parse(readFileSync(vm.studioStatusFile, "utf8")) as { studio: Record<string, unknown> };
      withMarks.studio.marks = { requested: 2, active: 5 };
      withMarks.studio.track_events = 17;
      writeFileSync(vm.studioStatusFile, JSON.stringify(withMarks));
      expect(lines()).toContain(
        "  (요청: 화면 발송 승인 카드의 [사진 페이지 요청] · 관리 화면 웹 시안 — 승인: 전용 주소 [사진 페이지 승인](VM 승인키) · 관리 화면 웹 시안(승인키 입력))\n" +
          "  AAA 추적 — 수집기 답 기다림 2대 · 추적 중 5대 · 받은 소식 17건 (화면 대화 › 고객 정보의 AAA 추적 — 수집기 v7.12.21 부터)\n",
      );
      withMarks.studio.marks = { requested: "x", active: -1 };
      delete withMarks.studio.track_events;
      writeFileSync(vm.studioStatusFile, JSON.stringify(withMarks));
      expect(lines()).toContain("  AAA 추적 — 수집기 답 기다림 0대 · 추적 중 0대 · 받은 소식 0건 (화면 대화 › 고객 정보의 AAA 추적 — 수집기 v7.12.21 부터)\n");
      expect(lines()).not.toContain("AAA 추적 보내기 쉼");
      // the service holds its mark sending after the MQ VM refused one (an MQ VM before 0.12.5): why, control characters dropped
      withMarks.studio.marks_hold = { until: new Date(Date.now() + 600_000).toISOString(), reason: "MQ VM 설정이 옛 판입니다\u001b[2J (mark.set 쓰기 권한 없음)" };
      writeFileSync(vm.studioStatusFile, JSON.stringify(withMarks));
      expect(lines()).toContain("  AAA 추적 보내기 쉼(10분마다 다시) — MQ VM 설정이 옛 판입니다 [2J (mark.set 쓰기 권한 없음)\n");
      withMarks.studio.marks_hold = null;
      writeFileSync(vm.studioStatusFile, JSON.stringify(withMarks));
      expect(lines()).not.toContain("AAA 추적 보내기 쉼");
      const all = vm.g9crm("status").stdout;
      for (const s of [secret, pw]) expect(all).not.toContain(s);
      for (const names of vm.allEnvNames()) for (const k of ["CRM_WEBHOOK_SECRET", "CRM_AMQP_URL", "CRM_STUDIO_AMQP_URL"]) expect(names).not.toContain(k);
      expect(all).toMatch(/\n {2}mq {12}있음\n {2}web {11}있음\n/u);
    } finally {
      vm.cleanup();
    }
  });

  it("the web line's commands next to 0.10.0's: cred set web (address shown nowhere but the summary, the secret never; web.env root-only 0600 with a cap kept; the hand-off left off, admin restarted; a bad value writes nothing), web-posts on | off (kept by cred set web and web-approval), web-approval, web-sync, studio, studio-sync and log web-posts | studio - each with only the files it needs", () => {
    const vm = fakeVm();
    try {
      const secret = "fedcba9876543210".repeat(4);
      const url = "https://asia-northeast3-g9test.cloudfunctions.net";
      const webEnv = join(vm.creds, "web.env");
      // refused before anything is written: no web.env yet for web-approval / web-sync / web-posts, a bad address or a short secret
      for (const args of ["web-approval", "web-sync"]) {
        const x = vm.g9crm(args);
        expect([args, x.code, x.stdout]).toEqual([args, 2, "웹 게시 인계가 꺼져 있습니다 — 먼저 sudo g9crm cred set web\n"]);
      }
      for (const args of ["web-posts", "web-posts on"]) {
        const x = vm.g9crm(args);
        expect([args, x.code, x.stdout]).toEqual([args, 2, "웹 함수 연결이 없습니다 — 먼저 sudo g9crm cred set web\n"]);
      }
      for (const input of [`http://example.com\n${secret}\n`, `${url}\nshort\n`, `${url}\n`]) {
        const x = vm.g9crm("cred set web", input);
        expect(x.code).toBe(2);
        expect(x.stdout).toContain("형식이 맞지 않습니다");
        expect(existsSync(webEnv)).toBe(false);
      }
      expect(vm.systemctl().filter((c) => c.includes("web-posts"))).toEqual([]);
      // a cap an operator added by hand is kept
      const set = vm.g9crm("cred set web", `${url}/\n${secret}\n`);
      expect([set.code, set.stderr]).toEqual([0, ""]);
      expect(set.stdout).not.toContain(secret);
      // cred set web is the STUDIO page approval: the hand-off stays off until web-posts on (kit 0.12.0 review OPERATIONS-5)
      expect(set.stdout).toContain(`저장했습니다 — ${url.slice(8)} · 관리 화면 '웹 시안'의 STUDIO 사진 페이지 승인(승인키)을 이 값으로 합니다 — 확인: sudo g9crm status 의 [STUDIO]\n`);
      expect(set.stdout).toContain("웹 게시 인계(웹이 공개한 WhatsApp 게시 → CRM 발송 승인 대기열)는 꺼진 채입니다 — 쓸 때만 sudo g9crm web-posts on (설치를 다시 해도 그대로)\n");
      expect(readFileSync(webEnv, "utf8")).toBe(`CRM_WEB_FUNCTIONS_URL=${url}\nCRM_WEBHOOK_SECRET=${secret}\nCRM_WEB_POSTS_APPROVAL=crm\nCRM_WEB_POSTS_HANDOFF=off\n`);
      expect([mode(webEnv), statSync(webEnv).uid]).toEqual([0o600, 0]);
      // kit 0.12.4: and the studio service (crmRemovePage with the same address and secret)
      expect(vm.systemctl()).toEqual(["disable --now g9-crm-web-posts", "is-enabled --quiet g9-crm-admin", "restart g9-crm-admin", "is-enabled --quiet g9-crm-studio", "restart g9-crm-studio"]);
      writeFileSync(webEnv, `${readFileSync(webEnv, "utf8")}CRM_WEB_POSTS_MAX_RECIPIENTS=200\n`);
      // web-sync refuses while the hand-off is off; web-posts shows the switch, turns it on and off, refuses anything else
      const offSync = vm.g9crm("web-sync");
      expect([offSync.code, offSync.stdout]).toEqual([2, "웹 게시 인계가 꺼져 있습니다 — 켜기: sudo g9crm web-posts on\n"]);
      expect(vm.g9crm("web-posts").stdout).toBe("웹 게시 인계: 꺼짐 (켜기: sudo g9crm web-posts on — 웹이 공개한 WhatsApp 게시를 CRM 발송 승인 대기열로 받음, 발송은 꺼진 채)\n");
      for (const args of ["web-posts bogus", "web-posts on off"]) expect([args, vm.g9crm(args).stdout]).toEqual([args, "sudo g9crm web-posts [on|off]\n"]);
      const n = vm.systemctl().length;
      const onRun = vm.g9crm("web-posts on");
      expect([onRun.code, onRun.stderr]).toEqual([0, ""]);
      expect(onRun.stdout).toBe("웹 게시 인계를 켰습니다 — g9-crm-web-posts · 승인 방식 crm · 확인: sudo g9crm web-sync (WhatsApp 발송은 꺼진 채 — 아무것도 보내지 않음)\n");
      expect(onRun.stdout).not.toContain(secret);
      expect(vm.systemctl().slice(n)).toEqual(["enable g9-crm-web-posts", "restart g9-crm-web-posts", "is-enabled --quiet g9-crm-admin", "restart g9-crm-admin", "is-enabled --quiet g9-crm-studio", "restart g9-crm-studio"]);
      expect(readFileSync(webEnv, "utf8")).toBe(`CRM_WEB_FUNCTIONS_URL=${url}\nCRM_WEBHOOK_SECRET=${secret}\nCRM_WEB_POSTS_APPROVAL=crm\nCRM_WEB_POSTS_HANDOFF=on\nCRM_WEB_POSTS_MAX_RECIPIENTS=200\n`);
      expect([mode(webEnv), statSync(webEnv).uid]).toEqual([0o600, 0]);
      expect(vm.g9crm("web-posts").stdout).toBe("웹 게시 인계: 켜짐 — 승인 방식 crm (끄기: sudo g9crm web-posts off)\n");
      // web-approval: shows, switches (address, secret, the switch and the cap kept), refuses anything else
      expect(vm.g9crm("web-approval").stdout).toBe("승인 방식: crm (crm = 사람이 CRM 화면에서 승인 · web-key = 웹 승인키 승인을 발송 승인으로 봄)\n");
      expect(vm.g9crm("web-approval web-key").code).toBe(0);
      expect(readFileSync(webEnv, "utf8")).toBe(`CRM_WEB_FUNCTIONS_URL=${url}\nCRM_WEBHOOK_SECRET=${secret}\nCRM_WEB_POSTS_APPROVAL=web-key\nCRM_WEB_POSTS_HANDOFF=on\nCRM_WEB_POSTS_MAX_RECIPIENTS=200\n`);
      expect(vm.g9crm("web-approval bogus").code).toBe(2);
      // cred set web again (a new secret): the switch is kept as it is
      const again = vm.g9crm("cred set web", `${url}\n${"0123456789abcdef".repeat(4)}\n`);
      expect(again.stdout).toContain("웹 게시 인계: 켜짐(그대로) — 승인 방식 web-key · 확인: sudo g9crm web-sync\n");
      expect(readFileSync(webEnv, "utf8")).toContain("\nCRM_WEB_POSTS_HANDOFF=on\n");
      // web-sync: the hand-off once with the web settings and the database - no MQ, no Telegram
      writeFileSync(join(vm.creds, "mq.env"), "CRM_AMQP_URL=amqps://crm:crmTESTpassword0123456789abcdefghijklmnopq@g9-mq.internal:5671/%2Fvector\n", { mode: 0o600 });
      vm.setMode("lines");
      expect(vm.g9crm("web-sync").code).toBe(0);
      expect(vm.args().at(-1)).toBe("web-posts --once");
      expect(vm.envNames()).toEqual(expect.arrayContaining(["CRM_DATABASE_URL", "CRM_WEB_FUNCTIONS_URL", "CRM_WEBHOOK_SECRET"]));
      expect(vm.envNames()).not.toContain("CRM_AMQP_URL");
      // studio: the database only; studio-sync: MQ and the database, and (kit 0.12.4) the web functions and the keep days
      // for the deal-end removal of customer pages (crmRemovePage) - approving stays the admin screen's
      expect(vm.g9crm("studio").code).toBe(0);
      expect(vm.args().at(-1)).toBe("studio status");
      for (const k of ["CRM_WEBHOOK_SECRET", "CRM_AMQP_URL"]) expect(vm.envNames()).not.toContain(k);
      writeFileSync(join(vm.etc, "studio-pages.env"), "STUDIO_CUSTOMER_PAGES=true\nSTUDIO_PAGE_KEEP_DAYS=20\n");
      expect(vm.g9crm("studio-sync").code).toBe(0);
      expect(vm.args().at(-1)).toBe("studio events --once");
      expect(vm.envNames()).toEqual(expect.arrayContaining(["CRM_AMQP_URL", "CRM_WEB_FUNCTIONS_URL", "CRM_WEBHOOK_SECRET", "STUDIO_PAGE_KEEP_DAYS"]));
      rmSync(join(vm.etc, "studio-pages.env"));
      rmSync(join(vm.creds, "mq.env"));
      expect(vm.g9crm("studio-sync").code).toBe(1);
      // the logs of the two services
      for (const u of ["web-posts", "studio"]) expect(vm.g9crm(`log ${u}`).code).toBe(0);
      expect(vm.journalctl()).toEqual(["-u g9-crm-web-posts -f -n 50 --no-pager", "-u g9-crm-studio -f -n 50 --no-pager"]);
      // web-posts off: the service stops, the switch is written (the setup keeps it off), the approval stays
      const offRun = vm.g9crm("web-posts off");
      expect([offRun.code, offRun.stdout]).toEqual([0, "웹 게시 인계를 껐습니다 — g9-crm-web-posts 멈춤(설치를 다시 해도 꺼진 채). 관리 화면 '웹 시안'의 STUDIO 사진 페이지 승인은 그대로입니다\n"]);
      expect(vm.systemctl().slice(-5)).toEqual(["disable --now g9-crm-web-posts", "is-enabled --quiet g9-crm-admin", "restart g9-crm-admin", "is-enabled --quiet g9-crm-studio", "restart g9-crm-studio"]);
      expect(readFileSync(webEnv, "utf8")).toContain("\nCRM_WEB_POSTS_HANDOFF=off\n");
      expect(vm.g9crm("web-sync").code).toBe(2);
      expect(vm.g9crm("--help").stdout).toContain("web-posts [on|off]");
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
// `sudo g9crm cred status` on a VM after setup, before any WhatsApp / Telegram credential (as g9crm prints it)
const CRED_STATUS: Record<string, "있음" | "없음"> = { db: "있음", "ingest-db": "있음", anthropic: "없음", "wa-hook": "없음", "wa-ids": "없음", "wa-token": "없음", "tg-ingest-db": "있음", "tg-hook": "없음", "tg-token": "없음", "tg-user": "없음", mq: "있음", web: "없음", "studio-key": "없음" };
const credStatusText = (over: Record<string, "있음" | "없음"> = {}) =>
  Object.entries({ ...CRED_STATUS, ...over })
    .map(([k, v]) => `${k.padEnd(13)} ${v}\n`)
    .join("");

function fakeCloud(state: { vm?: boolean; relay?: boolean; relayImage?: string; relayReady?: string; relayCreated?: string; meta?: Record<string, string>; nat?: string; deployFail?: string; noAllUsers?: boolean; exclusion?: boolean; cred?: Record<string, "있음" | "없음">; strictSa?: boolean; account?: string; webRelay?: { image: string; ready: string; created: string }; webDeployFail?: string } = {}) {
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
  writeFileSync(join(s, "cred_status"), credStatusText(state.cred));
  // strictSa: service accounts exist only once created (else every describe finds one)
  if (state.strictSa) writeFileSync(join(s, "strict_sa"), "");
  // kit 0.12.7: the Cloud Shell account web_firebase.sh asks for (gcloud config get-value account)
  if (state.account) writeFileSync(join(s, "account"), state.account);
  // the dedicated screen's relay g9-crm-api as it runs (web_firebase.sh ④), and a redeploy that fails
  if (state.webRelay) writeFileSync(join(s, "web_relay.json"), JSON.stringify({ metadata: { name: "g9-crm-api" }, spec: { template: { spec: { containers: [{ image: state.webRelay.image }] } } }, status: { latestReadyRevisionName: state.webRelay.ready, latestCreatedRevisionName: state.webRelay.created } }));
  if (state.webDeployFail) writeFileSync(join(s, "web_deploy_fail"), state.webDeployFail);
  writeFileSync(
    join(bin, "gcloud"),
    `#!/bin/bash
S=${s}
{ printf '%s\\x1f' "$@"; printf '\\n'; } >> "$S/calls"
a="$*"
case "$a" in
  "config get-value account"*) [ -s "$S/account" ] && cat "$S/account"; exit 0 ;;
  "run services describe g9-crm-api"*"--format=json"*) [ -s "$S/web_relay.json" ] || { echo "ERROR: Cannot find service" >&2; exit 1; }; cat "$S/web_relay.json"; exit 0 ;;
  "run deploy g9-crm-api"*) prev=""; for x in "$@"; do [ "$prev" = --env-vars-file ] && cp "$x" "$S/relay-env.yaml"; prev="$x"; done
     if [ -s "$S/web_deploy_fail" ]; then cat "$S/web_deploy_fail" >&2; exit 1; fi; exit 0 ;;
  "iam service-accounts describe "*) if [ -e "$S/strict_sa" ] && [ ! -e "$S/sa_\${4%%@*}" ]; then echo "ERROR: NOT_FOUND" >&2; exit 1; fi; exit 0 ;;
  "iam service-accounts create "*) touch "$S/sa_$4"; exit 0 ;;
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
  "compute instances describe g9-crm "*"subnetwork"*) printf '10.178.0.5\tdefault\n'; exit 0 ;;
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
  "storage buckets update "*) for x in "$@"; do case "$x" in --lifecycle-file=*) cp "\${x#--lifecycle-file=}" "$S/lifecycle.json" ;; esac; done; exit 0 ;;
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
  return { run, calls, find, index, bin, stateDir: s, kit, cleanup: () => rmSync(root, { recursive: true, force: true }) };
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
      expect(r.stdout).not.toMatch(/아직 없는 것:.*(wa|tg)-/u);
      expect(r.stdout).toContain("crm-ok mq-ok");
      // Telegram: its own block after WhatsApp's, the same address and relay (nothing redeployed for it)
      const lines = r.stdout.split("\n");
      const at = lines.indexOf(`Telegram 웹훅: ${RUN_URL}/webhooks/telegram (같은 중계 — 재배포 없음)`);
      expect(at).toBeGreaterThan(lines.findIndex((l) => l.startsWith("WhatsApp 웹훅: ")));
      expect(lines.slice(at + 1, at + 9)).toEqual([
        "  Telegram 순서(WhatsApp 과 따로 — 받기만, 회사 Telegram 계정의 1:1 대화):",
        "    ① 봇 준비: 경매 분석 알림 봇이 아닌 봇(없으면 @BotFather /newbot) → @BotFather › Bot Settings › Business Mode 켜기",
        "    ② sudo g9crm cred set telegram          봇 토큰(화면에 안 보임) → 그 봇 확인 · yes → 웹훅 비밀 값 · 웹훅 등록까지",
        "    ③ 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇 → @봇 연결",
        // kit 0.12.11: every 1:1 chat with an exclusion list - 'only selected chats' silently leaves buyer chats out
        "       대화 범위: '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가. '선택한 대화만'은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로).",
        // allowing names the account's id (from tg status); a bare `tg allow` allows nothing
        "    ④ sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>   연결한 회사 계정 허용(그때부터 기록)",
        "    ⑤ 다른 계정에서 시험 메시지 → CRM 화면 확인",
        "  공개 주소가 바뀌면 설치가 웹훅을 다시 등록합니다 — 확인: sudo g9crm status 의 [Telegram 연결]",
      ]);
      expect(lines.filter((l) => l.startsWith("Telegram 웹훅:"))).toHaveLength(1);
      expect(lines[at + 9]).toMatch(/^다음: /u);
      expect(c.find("run", "deploy")).toHaveLength(1);
    } finally {
      c.cleanup();
    }
  });

  it("kit 0.12.11 ②: the bucket's lifecycle deletes the screen copies of customers' images (previews/) at 14 days beside requests/ at 30 - the originals (media/telegram/) and state/ have no rule", () => {
    const c = fakeCloud({ vm: true, relay: true, meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true });
    try {
      const r = c.run();
      expect(r.code, r.stdout).toBe(0);
      const update = c.find("storage", "buckets", "update")[0]!;
      expect(update).toEqual(expect.arrayContaining([expect.stringMatching(/^--lifecycle-file=/u), "--soft-delete-duration=0"]));
      expect(JSON.parse(readFileSync(join(c.stateDir, "lifecycle.json"), "utf8"))).toEqual({
        rule: [
          { action: { type: "Delete" }, condition: { age: 30, matchesPrefix: ["requests/"] } },
          { action: { type: "Delete" }, condition: { age: 14, matchesPrefix: ["previews/"] } },
        ],
      });
    } finally {
      c.cleanup();
    }
  });

  it("the summary: Telegram's token and secret there (not 'registered' - the files prove no webhook), a missing Telegram ingest role reported as a broken install (WhatsApp / Telegram credentials never are)", () => {
    const done = fakeCloud({ vm: true, relay: true, meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true, cred: { anthropic: "있음", "tg-hook": "있음", "tg-token": "있음" } });
    try {
      const r = done.run();
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).toContain("    ② sudo g9crm cred set telegram          봇 토큰(화면에 안 보임) → 그 봇 확인 · yes → 웹훅 비밀 값 · 웹훅 등록까지 — 토큰 · 비밀 값 있음\n");
      expect(r.stdout).not.toContain("— 등록됨\n    ③");
      expect(r.stdout).toContain("\n  공개 주소가 바뀌면 설치가 웹훅을 다시 등록합니다 — 확인: sudo g9crm status 의 [Telegram 연결]\n");
      // kit 0.12.0: web.env is optional (the STUDIO page approval, the web posts hand-off) - its own line, never "missing"
      expect(r.stdout).toContain("자격 증명: (WhatsApp · Telegram · 웹 함수 외) 모두 등록됨 — sudo g9crm status 로 확인");
      expect(r.stdout).not.toContain("아직 없는 것");
      expect(r.stdout).toContain("\n웹 함수 연결(선택 — STUDIO 사진 페이지 승인 · 웹 게시 인계): CRM VM 에서 sudo g9crm cred set web (함수 주소 · CRM_WEBHOOK_SECRET — 화면에 안 보임 · 웹 게시 인계는 쓸 때만 그 뒤 sudo g9crm web-posts on)\n");
      expect(r.stdout).toContain("\nSTUDIO 사진 페이지(웹 시안 — MQ /studio): 화면 발송 승인 카드의 [사진 페이지 요청] · 관리 화면 '웹 시안'에서 요청, 승인은 전용 주소 [사진 페이지 승인](CRM VM 에 STUDIO 승인키 한 번 등록 — sudo g9crm cred set studio-key) 또는 관리 화면 '웹 시안'에서 승인키로 — 확인: CRM VM 에서 sudo g9crm status 의 [STUDIO] 줄 · sudo g9crm studio-sync\n");
      // kit 0.12.11: the STUDIO 승인키 on the VM is optional (the dedicated address's [사진 페이지 승인]) - never "missing"
      expect(r.stdout).not.toMatch(/아직 없는 것:.*studio-key/u);
      expect(r.stdout).toContain("\n정형 문구(키트 0.12.0): v1 초안(ko · en)이 승인 대기로 들어갑니다 — CRM VM 에서 sudo g9crm templates 로 읽고 sudo g9crm templates approve all (승인하는 사람 이름을 물음 — 승인한 것만 화면의 [정형 문구]에 나옴)\n");
    } finally {
      done.cleanup();
    }
    const web = fakeCloud({ vm: true, relay: true, meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true, cred: { anthropic: "있음", web: "있음" } });
    try {
      const r = web.run();
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).not.toContain("sudo g9crm cred set web");
      expect(r.stdout).toContain("자격 증명: (WhatsApp · Telegram · 웹 함수 외) 모두 등록됨");
    } finally {
      web.cleanup();
    }
    // an install older than 0.9.0 (no tg-ingest-db.env): reported with the hint; the token alone is not "registered"
    const old = fakeCloud({ vm: true, relay: true, meta: { "g9-crm-webhook-mode": "cloudrun" }, exclusion: true, cred: { "tg-ingest-db": "없음", "tg-token": "있음" } });
    try {
      const r = old.run();
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).toContain("아직 없는 것: anthropic tg-ingest-db \n");
      expect(r.stdout).toContain("  (tg-ingest-db 가 없으면 설치가 잘못된 것 — 이 명령을 다시 실행하세요)");
      expect(r.stdout).toContain("웹훅 비밀 값 · 웹훅 등록까지\n");
    } finally {
      old.cleanup();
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
      // the same domain - but whether the bot's webhook is there is for the setup (it registers again on a change) and
      // `sudo g9crm status` to say, not this summary
      expect(r.stdout).toContain("\nTelegram 웹훅: https://wa.example.com/webhooks/telegram (같은 도메인)\n");
      expect(r.stdout).not.toContain("바꿀 것 없음");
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
      expect(r.stdout).toContain("\nTelegram 웹훅: 꺼짐 — WhatsApp 과 같은 공개 주소를 씀(WEBHOOK_MODE=cloudrun)\n");
      expect(r.stdout).not.toContain("/webhooks/telegram");
    } finally {
      off.cleanup();
    }
  });

  it("WEBHOOK_MODE=off removes the relay service and points at a left-over external IP", () => {
    const c = fakeCloud({ vm: true, relay: true, nat: "34.64.0.10", meta: { "g9-crm-webhook-mode": "cloudrun" }, cred: { "tg-token": "있음", "tg-hook": "있음" } });
    try {
      const r = c.run({ WEBHOOK_MODE: "off" });
      expect(r.code, r.stdout).toBe(0);
      // a bot that had its webhook here: say how to take it off at Telegram (deleteWebhook needs only the token)
      expect(r.stdout).toContain("\nTelegram 웹훅: 꺼짐 — 봇에 웹훅을 등록했었다면 CRM 가상 머신에서 sudo g9crm tg webhook off\n");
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

  it("ERP ledger (kit 0.10.0): the Drive and IAM Credentials APIs, the role-less g9-crm-drive account (made once), the CRM VM's account its token creator on that account only - nothing project-wide, nothing on the VM's own account - and the address to share the folder with", () => {
    const c = fakeCloud({ strictSa: true });
    try {
      const r = c.run({ WEBHOOK_MODE: "cloudrun" });
      expect(r.code, r.stdout).toBe(0);
      const apis = c.find("services", "enable")[0]!;
      for (const a of ["iam.googleapis.com", "iamcredentials.googleapis.com", "drive.googleapis.com"]) expect(apis).toContain(a);
      const created = () => c.find("iam", "service-accounts", "create");
      expect(created().map((x) => x[3])).toEqual(["g9-crm-vm", "g9-mq-vm", "g9-crm-relay", "g9-crm-drive"]);
      const drive = created()[3]!;
      expect(drive[drive.indexOf("--display-name") + 1]).toBe("G9 CRM ERP Drive reader");
      const BIND = ["iam", "service-accounts", "add-iam-policy-binding", "g9-crm-drive@g9test.iam.gserviceaccount.com", "--member", "serviceAccount:g9-crm-vm@g9test.iam.gserviceaccount.com", "--role", "roles/iam.serviceAccountTokenCreator", "--condition=None", "--project", "g9test"];
      expect(c.find("iam", "service-accounts", "add-iam-policy-binding")).toEqual([BIND]);
      expect(c.index((x) => x[0] === "iam" && x[2] === "add-iam-policy-binding")).toBeGreaterThan(c.index((x) => x[2] === "create" && x[3] === "g9-crm-drive"));
      // no project role for the reader account, no token creator anywhere else
      expect(c.find("projects", "add-iam-policy-binding").filter((x) => x.some((a) => /g9-crm-drive|serviceAccountTokenCreator/u.test(a)))).toEqual([]);
      expect(c.calls().filter((x) => x.includes("roles/iam.serviceAccountTokenCreator"))).toEqual([BIND]);
      // the summary: the address on a line of its own (the PC installer shows that line), then how to share
      const lines = r.stdout.split("\n");
      const at = lines.indexOf("ERP 원장 폴더 공유 대상(뷰어): g9-crm-drive@g9test.iam.gserviceaccount.com");
      expect(at).toBeGreaterThan(lines.findIndex((l) => l.startsWith("버킷 이름: ")));
      expect(lines.slice(at + 1, at + 3)).toEqual([
        "  ERP 마감 원장(재고관리대장_원장_마감_YYYYMMDD.json)이 있는 Google Drive 폴더를 위 주소에 '뷰어'로 공유 → CRM 가상 머신에서 sudo g9crm erp drive <폴더 URL>",
        "Telegram 회사 계정(선택 — 연락처를 바이어와 잇기 · 승인한 메시지 발송): CRM 가상 머신에서 sudo g9crm cred set tg-user → sudo g9crm tg send on",
      ]);
      expect(r.stdout).toContain("   ERP 원장 읽기 계정 g9-crm-drive@g9test.iam.gserviceaccount.com (권한 없음) — 토큰은 g9-crm-vm@g9test.iam.gserviceaccount.com 만 만듦");
      // the company account's session is optional: never reported missing
      expect(r.stdout).toContain("아직 없는 것: anthropic \n");
      // a second run: the account is there (not made again), the binding asked for again (a no-op when it exists)
      expect(c.run().code).toBe(0);
      expect(created()).toHaveLength(4);
      expect(c.find("iam", "service-accounts", "add-iam-policy-binding")).toEqual([BIND, BIND]);
    } finally {
      c.cleanup();
    }
  });
});

// ------------------------------------------------------------------ make_kit.sh: secret-looking values stop the build

describe("make_kit.sh secret patterns", () => {
  const MAKE_KIT = join(CLOUD, "make_kit.sh");
  /** The lines of INPUT that make_kit's SECRET_RE grep would stop the kit build on. */
  const caught = (input: string): string[] => {
    const r = bash(`eval "$(sed -n '/^SECRET_RE=(/,/)$/p' "$MK")"; printf '%s' "$INPUT" | grep -E "\${SECRET_RE[@]}" || true`, { MK: MAKE_KIT, INPUT: input });
    expect([r.code, r.stderr]).toEqual([0, ""]);
    return r.stdout.split("\n").filter(Boolean);
  };

  it("catch the Telegram values (bot token, webhook secret, the ingest role's URL) and still the WhatsApp ones", () => {
    const lines = [
      `TG_BOT_TOKEN=${TG_TOKEN}`,
      `TG_WEBHOOK_SECRET=${TG_SECRET}`,
      `CRM_TG_INGEST_DATABASE_URL=postgresql://crm_tg_ingest:${"a1".repeat(24)}@127.0.0.1:5432/crm`,
      // a token as @BotFather issues it (bot id, ":AA", 33 more), wherever it stands
      `curl https://api.telegram.org/bot1234567890:AA${"x".repeat(33)}/getMe`,
      `CRM_WA_INGEST_DATABASE_URL=postgresql://crm_wa_ingest:${"a1".repeat(24)}@127.0.0.1:5432/crm`,
      `WA_ACCESS_TOKEN=${TOKEN}`,
    ];
    expect(caught(lines.join("\n") + "\n")).toEqual(lines);
  });

  it("leave alone what the scripts and the code legitimately say", () => {
    const fine = [
      'write_secret_env "$CREDS/tg-token.env" "TG_BOT_TOKEN=$BOT_TOKEN"',
      'write_secret_env "$CREDS/tg-hook.env" "TG_WEBHOOK_SECRET=$SECRET"',
      'write_db_env tg-ingest-db.env "CRM_TG_INGEST_DATABASE_URL=postgresql://crm_tg_ingest:$tpw@$PG_HOST:$PG_PORT/crm"',
      "TG_BOT_TOKEN_FILE=/run/credentials/tg-token",
      "| `tg-hook.env` | `TG_WEBHOOK_SECRET=<64 hex>` |",
      "ask BOT_TOKEN '^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$'",
    ];
    expect(caught(fine.join("\n") + "\n")).toEqual([]);
  });

  it("catch the company Telegram account's secrets: the session and api hash assigned, an api hash wherever it is assigned, and a bare GramJS session string of any DC", () => {
    const lines = [
      `TG_USER_SESSION=${TG_SESSION}`,
      `TG_USER_API_HASH=${TG_API_HASH}`,
      `  apiHash: "${TG_API_HASH}",`,
      `api_hash = '${TG_API_HASH.toUpperCase()}'`,
      `{"api_hash":"${TG_API_HASH}"}`,
      // StringSession.save() for each DC, an IPv4 and an IPv6 address - alone, quoted, after a key
      ...[[1, "149.154.175.53"], [3, "149.154.175.100"], [4, "149.154.167.91"], [5, "91.108.56.130"], [2, "2001:67c:4e8:f002::a"]].map(([dc, ip], i) => {
        const s = gramjsSession(dc as number, ip as string, 0x20 + i);
        return [s, `"${s}"`, `session: ${s}`, `x=${s}`, s][i]!;
      }),
    ];
    expect(caught(lines.join("\n") + "\n")).toEqual(lines);
  });

  it("leave alone how the scripts and the code speak of them - and long base64 that is no session", () => {
    const blob = Buffer.alloc(600, 0x42).toString("base64");
    const fine = [
      'write_secret_env "$CREDS/tg-user.env" "TG_USER_API_ID=$TG_API_ID" "TG_USER_API_HASH=$TG_API_HASH" "TG_USER_SESSION=$session"',
      "ask TG_API_HASH \"api_hash(32자 — 화면에 표시되지 않음)\" '^[0-9A-Fa-f]{32}$' \"0-9 · a-f 32자\"",
      "#   tg-user.env       TG_USER_API_ID · TG_USER_API_HASH · TG_USER_SESSION g9-crm-tg-user · tg-user-whoami",
      "const session = env.TG_USER_SESSION; // TG_USER_SESSION=<GramJS StringSession>",
      "TG_USER_SESSION_FILE=/run/credentials/tg-user",
      `api_hash: sha256 ${"ab".repeat(32)}`,
      `apiHash=${"0".repeat(33)}`,
      `"integrity": "sha512-${Buffer.alloc(64, 7).toString("base64")}"`,
      `data:image/png;base64,${blob}`,
      // a session-like run inside a longer base64 run is no session string of its own
      `${blob}${gramjsSession(2, "149.154.167.51", 1)}`,
    ];
    expect(caught(fine.join("\n") + "\n")).toEqual([]);
  });

  it("catch the web platform's secrets, an MQ address or export with its password and a saved STUDIO approval key (kit 0.12.0)", () => {
    const pw = "Ab-cd_EF0123456789ghijklmnopqrstuvwxyzABCDE";
    const lines = [
      `CRM_WEBHOOK_SECRET=${"0123456789abcdef".repeat(4)}`,
      `INVENTORY_WEBHOOK_SECRET=${"fedcba9876543210".repeat(4)}`,
      `CRM_AMQP_URL=amqps://crm:${pw}@g9-mq.asia-northeast3-a.c.g9test.internal:5671/%2Fvector`,
      `CRM_STUDIO_AMQP_URL=amqps://crm:${pw}@g9-mq.asia-northeast3-a.c.g9test.internal:5671/%2Fstudio`,
      `  url: "amqp://studio:${pw}@127.0.0.1:5672/%2Fstudio",`,
      `{"user":"crm","password":"${pw}","vhost":"/vector","vhosts":["/vector","/crm","/studio"]}`,
      `{"siteId":"g9-promo","approverEmail":"approver@example.com","approvalKey":"made-up key 1234"}`,
      `STUDIO_APPROVAL_KEY=made-up-key`,
    ];
    expect(caught(lines.join("\n") + "\n")).toEqual(lines);
  });

  it("leave alone how the scripts and the code speak of the MQ addresses, the export and the approval key", () => {
    const fine = [
      'write_secret_env "$CREDS/mq.env" "CRM_AMQP_URL=amqps://$U:$P@$H:$N/%2Fvector" "CRM_AMQP_URL_CRM=amqps://$U:$P@$H:$N/%2Fcrm" \\',
      '"CRM_STUDIO_AMQP_URL=amqps://$U:$P@$H:$N/%2Fstudio" "CRM_AMQP_CA=$ETC_DIR/mq-ca.pem"',
      " *   MQ   CRM_STUDIO_AMQP_URL  amqps://crm:<pw>@<MQ host>:5671/%2Fstudio (written by `g9crm cred import-mq` into",
      'throw new MqConfigError("CRM_AMQP_URL 이 주소 형식이 아닙니다 (amqps://계정:비밀번호@호스트:5671/%2Fvector)");',
      "amqps://g9-mq.asia-northeast3-a.c.g9test.internal:5671/studio (crm)",
      `'{user: $user, password: ($pw | rtrimstr("\\n")), vhost: $vhost, vhosts: $vhosts, host: $host, port: $port, ca_pem: $ca}'`,
      "      approvalKey: r.approvalKey,",
      '  if (!p.approvalKey) return "승인키를 넣으세요";',
      "CRM_WEBHOOK_SECRET_FILE=/run/credentials/web-secret",
      'ask S "CRM_WEBHOOK_SECRET (웹 쪽 Secret Manager 와 같은 값)" \'^[A-Za-z0-9._~+/=-]{32,256}$\' "32자 이상"',
    ];
    expect(caught(fine.join("\n") + "\n")).toEqual([]);
  });

  it("find nothing in what the kit ships today: cloud/ (as make_kit copies it) and the TypeScript the dist is built from", () => {
    const r = bash(
      `eval "$(sed -n '/^SECRET_RE=(/,/)$/p' "$MK")"
       cd "$ROOT" && grep -rIlE "\${SECRET_RE[@]}" --exclude=make_kit.sh --exclude='*.tgz' --exclude='*.env' --exclude-dir=.creds --exclude='*.key' --exclude='*.pass' --exclude='*.pem' cloud packages/*/src package.json package-lock.json packages/*/package.json || true`,
      { MK: MAKE_KIT, ROOT },
    );
    expect([r.stdout, r.stderr]).toEqual(["", ""]);
  });
});

// ------------------------------------------------------------------ the dedicated screen (kit 0.12.7, PRD R17 G안)

/**
 * Firebase · Identity Toolkit · the site · accounts.google.com as curl sees them (web_firebase.sh), recorded in curl_calls.
 * State files: no_firebase (the project has no Firebase), redirect_missing (the handler address is not registered).
 */
const fakeCurl = (s: string) => `#!/bin/bash
S=${s}
out="" fmt="" url="" method=GET
args=("$@"); i=0
while [ $i -lt \${#args[@]} ]; do
  a="\${args[$i]}"
  case "$a" in
    -o) i=$((i+1)); out="\${args[$i]}" ;;
    -w) i=$((i+1)); fmt="\${args[$i]}" ;;
    -X) i=$((i+1)); method="\${args[$i]}" ;;
    -K|-H|--data|--data-binary|--data-urlencode|--max-time) i=$((i+1)) ;;
    -*) ;;
    *) url="$a" ;;
  esac
  i=$((i+1))
done
echo "$method $url" >> "$S/curl_calls"
code=404 body='{}'
case "$url" in
  https://firebase.googleapis.com/v1beta1/projects/*) [ -e "$S/no_firebase" ] || code=200 ;;
  */defaultSupportedIdpConfigs/google.com) code=200; body='{"enabled": true, "clientId": "123456-abc.apps.googleusercontent.com"}' ;;
  https://identitytoolkit.googleapis.com/admin/v2/projects/*/config*) code=200; body='{"authorizedDomains": ["localhost", "g9test.firebaseapp.com"]}' ;;
  https://g9-crm.web.app/) code=200 ;;
  https://g9-crm.web.app/__/firebase/init.json) code=200; body='{"projectId": "g9test", "apiKey": "public-key"}' ;;
  https://g9-crm.web.app/api/v1/me) code=401 ;;
  https://accounts.google.com/*)
    if [ -e "$S/redirect_missing" ]; then printf 'https://accounts.google.com/signin/oauth/error?authError=%s' "$(printf 'Error 400: redirect_uri_mismatch' | base64 | tr '+/' '-_' | tr -d '=')"
    else printf 'https://accounts.google.com/v3/signin/identifier?flowName=x'; fi
    exit 0 ;;
esac
[ -n "$out" ] && [ "$out" != /dev/null ] && printf '%s' "$body" > "$out"
[ -n "$fmt" ] && printf '%s' "$code"
exit 0
`;
/** node as web_firebase.sh runs it: the version checks, then deploy_hosting.mjs (recorded; ensure-site answers the site) */
const fakeNode = (s: string) => `#!/bin/bash
S=${s}
case "$1" in -e) exit 0 ;; -v) echo v22.11.0; exit 0 ;; esac
printf '%s\\n' "$*" >> "$S/node_calls"
# ensure-site answers the site file's name (another name when the asked one is taken), else g9-crm
site=g9-crm; [ -s "$S/site" ] && site="$(cat "$S/site")"
case "$2" in ensure-site) echo "   사이트 $site 있음 — https://$site.web.app"; echo "$site" ;; deploy) echo "== Hosting 배포" ;; esac
exit 0
`;

function webCloud(state: Parameters<typeof fakeCloud>[0] = {}, opts: { firebase?: boolean; redirect?: boolean } = {}) {
  const c = fakeCloud({ account: "owner@example.com", ...state });
  // a kit carries the built screen (make_kit.sh)
  mkdirSync(join(c.kit, "cloud/web/dist"), { recursive: true });
  writeFileSync(join(c.kit, "cloud/web/dist/index.html"), "<!doctype html><title>G9 CRM</title>");
  writeFileSync(join(c.bin, "curl"), fakeCurl(c.stateDir));
  writeFileSync(join(c.bin, "node"), fakeNode(c.stateDir));
  for (const f of ["curl", "node"]) chmodSync(join(c.bin, f), 0o755);
  if (opts.firebase === false) writeFileSync(join(c.stateDir, "no_firebase"), "");
  if (opts.redirect === false) writeFileSync(join(c.stateDir, "redirect_missing"), "");
  const read = (f: string) => (existsSync(join(c.stateDir, f)) ? readFileSync(join(c.stateDir, f), "utf8") : "");
  return { ...c, curlCalls: () => read("curl_calls").split("\n").filter(Boolean), nodeCalls: () => read("node_calls").split("\n").filter(Boolean), relayEnv: () => read("relay-env.yaml") };
}
const flag = (c: string[], k: string) => c[c.indexOf(k) + 1];

describe.skipIf(!JQ)("bootstrap.sh WEB_MODE (the dedicated screen) with a fake gcloud", () => {
  it("WEB_MODE=firebase: Firebase checked before anything is made, the VM told (metadata), then account · firewall 8794 · relay · site · screen · check, and the operator's steps", () => {
    const c = webCloud();
    try {
      const r = c.run({ WEB_MODE: "firebase", WEBHOOK_MODE: "off" });
      expect(r.code, r.stdout).toBe(0);
      const apis = c.find("services", "enable")[0]!;
      for (const a of ["run.googleapis.com", "firebase.googleapis.com", "firebasehosting.googleapis.com", "identitytoolkit.googleapis.com"]) expect(apis).toContain(a);
      // the preflight's Firebase look-up comes before the first VM is created
      expect(c.curlCalls()[0]).toBe("GET https://firebase.googleapis.com/v1beta1/projects/g9test");
      const crmMeta = metadataOf(c.find("compute", "instances", "create", "g9-crm")[0]!);
      // the site too: the VM's setup (CRM_WEB_SITE) runs before web_firebase.sh records the one it settles on
      expect(crmMeta).toContain("|g9-crm-web=firebase|g9-crm-web-project=g9test|g9-crm-web-site=g9-crm");
      // ② a relay identity with no role, ③ the one port from the relay's tag only, ④ the relay
      expect(c.find("iam", "service-accounts", "describe", "g9-crm-web@g9test.iam.gserviceaccount.com").length).toBeGreaterThan(0);
      expect(c.find("projects", "add-iam-policy-binding").filter((x) => x.some((a) => a.includes("g9-crm-web@")))).toEqual([]);
      const fw = c.find("compute", "firewall-rules", "create", "g9-crm-allow-web-run")[0]!;
      for (const [k, v] of [["--rules", "tcp:8794"], ["--source-tags", "g9-crm-web-run"], ["--target-tags", "g9-crm"], ["--priority", "800"], ["--action", "ALLOW"], ["--direction", "INGRESS"]]) expect([k, flag(fw, k!)]).toEqual([k, v]);
      expect(fw).not.toContain("--source-ranges");
      const dep = c.find("run", "deploy", "g9-crm-api")[0]!;
      for (const [k, v] of [["--network-tags", "g9-crm-web-run"], ["--vpc-egress", "private-ranges-only"], ["--service-account", "g9-crm-web@g9test.iam.gserviceaccount.com"], ["--region", "asia-northeast3"], ["--max-instances", "3"], ["--min-instances", "0"], ["--timeout", "60"], ["--subnet", "default"], ["--image", "docker.io/library/caddy:2.11.2-alpine"]]) expect([k, flag(dep, k!)]).toEqual([k, v]);
      expect(dep).toContain("--allow-unauthenticated");
      const caddy = JSON.parse(/^G9_CADDY_JSON: '(.*)'$/su.exec(c.relayEnv().trim())![1]!.replace(/''/g, "'")) as any;
      expect(caddy.apps.http.servers.relay.routes[0].handle[1].upstreams).toEqual([{ dial: "10.178.0.5:8794" }]);
      // ⑤ the site remembered on the VM, its domains authorised; ⑥ the kit's screen deployed with the relay behind /api/**
      expect(c.find("compute", "instances", "add-metadata", "g9-crm").map(metadataOf)).toContain("g9-crm-web-site=g9-crm");
      expect(c.curlCalls()).toContain("PATCH https://identitytoolkit.googleapis.com/admin/v2/projects/g9test/config?updateMask=authorizedDomains");
      const node = c.nodeCalls();
      expect(node[0]).toMatch(/cloud\/web\/deploy_hosting\.mjs ensure-site --project g9test --site g9-crm$/u);
      expect(node[1]).toMatch(/cloud\/web\/deploy_hosting\.mjs deploy --project g9test --site g9-crm --dist .*\/cloud\/web\/dist --run-service g9-crm-api --region asia-northeast3$/u);
      // ⑦ and the order: the VM installed (its web API) before the relay points at it
      expect(c.index((x) => x[0] === "run" && x[2] === "g9-crm-api")).toBeGreaterThan(c.index((x) => x[1] === "scp" && x.some((a) => a.endsWith("crm.tgz"))));
      expect(c.curlCalls()).toContain("POST https://g9-crm.web.app/api/v1/me");
      expect(r.stdout).toContain("   전용 주소(Google 로그인): 켬 — https://g9-crm.web.app (Firebase Hosting · Google 로그인 · Cloud Run g9-crm-api → g9-crm 웹 API :8794)");
      expect(r.stdout).toContain("WEB_RESULT=ok");
      expect(r.stdout).toContain("\n전용 주소: https://g9-crm.web.app — 확인 정상(화면 · Google 로그인 설정 · /api/v1/me 401 · 돌아오는 주소 등록)\n");
      expect(r.stdout).toContain("② 휴대폰 · PC 브라우저에서 https://g9-crm.web.app → 「Google 계정으로 로그인」(승인자: owner@example.com) → 홈 화면에 추가");
      expect(r.stdout).toContain("③ 직원이 생기면 CRM VM 에서 sudo g9crm web user add <Google 이메일> staff");
    } finally {
      c.cleanup();
    }
  });

  it("an unregistered Google sign-in return address: the console link, the exact address, and the summary says so (the install still finishes)", () => {
    const c = webCloud({}, { redirect: false });
    try {
      const r = c.run({ WEB_MODE: "firebase", WEBHOOK_MODE: "off" });
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).toContain("Google 로그인 돌아오는 주소가 등록되지 않았습니다");
      expect(r.stdout).toContain("https://console.cloud.google.com/apis/credentials/oauthclient/123456-abc.apps.googleusercontent.com?project=g9test");
      expect(r.stdout).toContain("        https://g9-crm.web.app/__/auth/handler\n");
      expect(r.stdout).toContain("WEB_RESULT=redirect-uri-needed");
      expect(r.stdout).toContain("!! 전용 주소: https://g9-crm.web.app — Google 로그인 돌아오는 주소가 아직 등록되지 않았습니다");
      expect(r.stdout).toContain("https://g9-crm.web.app/__/auth/handler 추가 → 저장");
      expect(r.stdout).toContain("crm-ok mq-ok");
    } finally {
      c.cleanup();
    }
  });

  it("no Firebase on the project: the console steps, and nothing is made", () => {
    const c = webCloud({}, { firebase: false });
    try {
      const r = c.run({ WEB_MODE: "firebase" });
      expect(r.code).toBe(1);
      expect(r.stdout).toContain("이 프로젝트에 Firebase 가 아직 없습니다");
      expect(r.stdout).toContain("기존 Google Cloud 프로젝트에 Firebase 추가");
      expect(c.find("compute", "instances", "create")).toEqual([]);
      expect(c.find("storage", "buckets", "create")).toEqual([]);
    } finally {
      c.cleanup();
    }
  });

  it("nothing given keeps what the VM recorded (firebase, and its site); WEB_MODE=off closes the VM side and says how to remove the rest; a bad WEB_MODE stops", () => {
    const kept = webCloud({ vm: true, meta: { "g9-crm-web": "firebase", "g9-crm-web-site": "g9-crm" } });
    try {
      const r = kept.run();
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).toContain("· 지금 설정 유지");
      expect(kept.find("compute", "instances", "add-metadata", "g9-crm").map(metadataOf).find((m) => m.startsWith("^|^g9-crm-bucket="))).toContain("|g9-crm-web=firebase|");
      expect(kept.find("run", "deploy", "g9-crm-api")).toHaveLength(1);
    } finally {
      kept.cleanup();
    }
    const off = webCloud({ vm: true, meta: { "g9-crm-web": "firebase", "g9-crm-web-site": "g9-crm" } });
    try {
      const r = off.run({ WEB_MODE: "off" });
      expect(r.code, r.stdout).toBe(0);
      expect(off.find("compute", "instances", "add-metadata", "g9-crm").map(metadataOf).find((m) => m.startsWith("^|^g9-crm-bucket="))).toContain("|g9-crm-web=|g9-crm-web-project=g9test|g9-crm-web-site=g9-crm");
      expect(off.find("run", "deploy", "g9-crm-api")).toEqual([]);
      expect(off.curlCalls()).toEqual([]);
      expect(r.stdout).toContain("== 전용 주소 끔 (g9-crm 웹 API 닫음 — 자원은 남김)");
      expect(r.stdout).toContain("gcloud run services delete g9-crm-api --region asia-northeast3   ·   gcloud compute firewall-rules delete g9-crm-allow-web-run");
      expect(r.stdout).toContain("전용 주소(Google 로그인): 끔 — 켜려면 WEB_MODE=firebase 를 붙여 다시 실행");
    } finally {
      off.cleanup();
    }
    // off with no site recorded (or a failed read of the metadata): the site key is left out, never written empty
    const offNone = webCloud({ vm: true });
    try {
      expect(offNone.run({ WEB_MODE: "off" }).code).toBe(0);
      const m = offNone.find("compute", "instances", "add-metadata", "g9-crm").map(metadataOf).find((x) => x.startsWith("^|^g9-crm-bucket="))!;
      expect(m).toContain("|g9-crm-web=|g9-crm-web-project=g9test");
      expect(m).not.toContain("g9-crm-web-site=");
    } finally {
      offNone.cleanup();
    }
    const bad = webCloud();
    try {
      const r = bad.run({ WEB_MODE: "apps-script" });
      expect(r.code).toBe(1);
      expect(r.stdout).toContain("WEB_MODE 는 firebase 또는 off 입니다");
      expect(bad.calls().filter((x) => x[0] !== "config")).toEqual([]);
    } finally {
      bad.cleanup();
    }
  });

  it("the asked site name taken by another project: the VM's CRM_WEB_SITE gets the name web_firebase.sh settled on", () => {
    const c = webCloud();
    try {
      writeFileSync(join(c.stateDir, "site"), "g9test-crm");
      const r = c.run({ WEB_MODE: "firebase", WEBHOOK_MODE: "off" });
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).toContain("사이트 이름 g9-crm 은 다른 프로젝트가 써서 g9test-crm 로 — g9-crm 설정(CRM_WEB_SITE)도 바꿈");
      const ssh = c.find("compute", "ssh", "g9-crm").map((x) => x[x.indexOf("--command") + 1]);
      expect(ssh).toContain("sudo sed -i 's/^CRM_WEB_SITE=.*/CRM_WEB_SITE=g9test-crm/' /etc/g9-crm/crm.env");
      expect(r.stdout).toContain("WEB_URL=https://g9test-crm.web.app");
    } finally {
      c.cleanup();
    }
  });

  it("a running relay is redeployed with its own image; a failed redeploy leaves it serving and goes on to the screen; with none running it stops and the summary says to run again", () => {
    const meta = { "g9-crm-web": "firebase", "g9-crm-web-site": "g9-crm" };
    const kept = webCloud({ vm: true, meta, webRelay: { image: "docker.io/library/caddy:2.10.2-alpine", ready: "g9-crm-api-00002-abc", created: "g9-crm-api-00002-abc" } });
    try {
      const r = kept.run();
      expect(r.code, r.stdout).toBe(0);
      expect(flag(kept.find("run", "deploy", "g9-crm-api")[0]!, "--image")).toBe("docker.io/library/caddy:2.10.2-alpine");
    } finally {
      kept.cleanup();
    }
    // the newest revision failed: its template holds the image that failed - the kit's default instead
    const failedLast = webCloud({ vm: true, meta, webRelay: { image: "docker.io/library/caddy:typo", ready: "g9-crm-api-00001-abc", created: "g9-crm-api-00002-xyz" } });
    try {
      expect(failedLast.run().code).toBe(0);
      expect(flag(failedLast.find("run", "deploy", "g9-crm-api")[0]!, "--image")).toBe("docker.io/library/caddy:2.11.2-alpine");
    } finally {
      failedLast.cleanup();
    }
    const limit = "ERROR: (gcloud.run.deploy) toomanyrequests: You have reached your pull rate limit.";
    const serving = webCloud({ vm: true, meta, webRelay: { image: "docker.io/library/caddy:2.11.2-alpine", ready: "g9-crm-api-00001-abc", created: "g9-crm-api-00001-abc" }, webDeployFail: limit });
    try {
      const r = serving.run();
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).toContain("!! 중계를 다시 배포하지 못했습니다 — 지금 돌고 있는 판(g9-crm-api-00001-abc)을 그대로 두고 계속합니다(화면 · 확인).");
      // ⑤ ⑥ ⑦ still ran: the kit's screen is deployed and checked
      expect(serving.nodeCalls().some((x) => /deploy_hosting\.mjs deploy /u.test(x))).toBe(true);
      expect(r.stdout).toContain("WEB_RESULT=ok");
    } finally {
      serving.cleanup();
    }
    const none = webCloud({ vm: true, meta, webDeployFail: limit });
    try {
      const r = none.run();
      expect(r.code, r.stdout).toBe(0);
      expect(r.stdout).toContain("!! Cloud Run 배포 실패");
      expect(none.nodeCalls().some((x) => /deploy_hosting\.mjs deploy /u.test(x))).toBe(false);
      expect(r.stdout).toContain("!! 전용 주소: https://g9-crm.web.app — 다 만들지 못했습니다(위) · 원인을 고친 뒤 이 명령을 다시 실행하거나 bash g9-crm-kit/cloud/web_firebase.sh 만 실행");
      expect(r.stdout).not.toContain("web_firebase.sh --check");
    } finally {
      none.cleanup();
    }
  });
});

describe("web_firebase.sh and the relay configuration", () => {
  it("--dry-run prints every step with the CRM names and touches nothing", () => {
    const root = tmp("g9-webfb-");
    try {
      const bin = join(root, "bin");
      mkdirSync(bin);
      writeFileSync(join(bin, "gcloud"), `#!/bin/bash\necho "$*" >> ${join(root, "gcloud.log")}\nexit 0\n`);
      chmodSync(join(bin, "gcloud"), 0o755);
      const r = bash(`bash "${join(CLOUD, "web_firebase.sh")}" --project g9test --dry-run 2>&1`, { PATH: `${bin}:${process.env.PATH}`, HOME: root });
      expect(r.code, r.stdout).toBe(0);
      const out = r.stdout;
      expect(out).toContain("+ gcloud services enable run.googleapis.com firebase.googleapis.com firebasehosting.googleapis.com identitytoolkit.googleapis.com --project g9test");
      expect(out).toContain("+ gcloud iam service-accounts create g9-crm-web --display-name 'G9 CRM 전용 주소 중계 (Cloud Run, 권한 없음)' --project g9test --format=none");
      expect(out).toMatch(/\+ gcloud compute firewall-rules create g9-crm-allow-web-run --project g9test --network default --direction INGRESS --priority 800 --action ALLOW --rules tcp:8794 --source-tags g9-crm-web-run --target-tags g9-crm /u);
      expect(out).toMatch(/\+ gcloud run deploy g9-crm-api --project g9test --region asia-northeast3 .* --network default --subnet default --network-tags g9-crm-web-run --vpc-egress private-ranges-only --service-account g9-crm-web@g9test\.iam\.gserviceaccount\.com .* --min-instances 0 --max-instances 3 --timeout 60 --quiet/u);
      expect(out).toMatch(/\+ node \S+\/cloud\/web\/deploy_hosting\.mjs ensure-site --project g9test --site g9-crm/u);
      expect(out).toContain("+ gcloud compute instances add-metadata g9-crm --project g9test --zone asia-northeast3-a --metadata g9-crm-web-site=g9-crm --format=none");
      expect(out).toMatch(/\+ node \S+\/cloud\/web\/deploy_hosting\.mjs deploy --project g9test --site g9-crm --dist \S+\/cloud\/web\/dist --run-service g9-crm-api --region asia-northeast3/u);
      expect(out).toContain("+ curl https://g9-crm.web.app/ · /__/firebase/init.json · POST /api/v1/me");
      expect(out).toContain("WEB_URL=https://g9-crm.web.app\nWEB_RESULT=dry-run");
      // a dry run calls gcloud for nothing but the account (no ACCOUNT: no look-ups at all)
      const log = existsSync(join(root, "gcloud.log")) ? readFileSync(join(root, "gcloud.log"), "utf8") : "";
      expect(log.split("\n").filter(Boolean).every((l) => l.startsWith("config get-value"))).toBe(true);
      expect(bash(`bash "${join(CLOUD, "web_firebase.sh")}" --site BAD --dry-run 2>&1`, { PATH: `${bin}:${process.env.PATH}`, HOME: root }).code).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("relay_caddy.py: /api/v1/* only to the VM's port (64 KiB, no Cookie, idle 30 s < the VM's 65 s), 404 elsewhere; a public address is refused", () => {
    const r = spawnSync("python3", ["-I", join(CLOUD, "web/relay_caddy.py"), "10.178.0.5", "8794"], { encoding: "utf8" });
    expect(r.status).toBe(0);
    const cfg = JSON.parse(/^G9_CADDY_JSON: '(.*)'$/su.exec(r.stdout.trim())![1]!.replace(/''/g, "'")) as any;
    const server = cfg.apps.http.servers.relay;
    expect(cfg.admin).toEqual({ disabled: true });
    expect(server.listen).toEqual([":8080"]);
    expect(server.routes).toHaveLength(2);
    expect(server.routes[0].match).toEqual([{ path: ["/api/v1/*"] }]);
    expect(server.routes[0].handle).toEqual([
      { handler: "request_body", max_size: 65536 },
      { handler: "reverse_proxy", upstreams: [{ dial: "10.178.0.5:8794" }], headers: { request: { delete: ["Cookie"] } }, transport: { protocol: "http", keep_alive: { idle_timeout: "30s", max_idle_conns_per_host: 32, probe_interval: "30s" } } },
    ]);
    expect(server.routes[1]).toMatchObject({ handle: [{ handler: "static_response", status_code: 404 }] });
    for (const args of [["8.8.8.8", "8794"], ["10.0.0.2", "80"], ["not-an-ip", "8794"]]) expect(spawnSync("python3", ["-I", join(CLOUD, "web/relay_caddy.py"), ...args]).status).toBe(2);
  });
});

describe("setup_crm_vm.sh: the dedicated screen's settings (G9_CRM_LIB=1)", () => {
  const SHOW_WEB = 'read_settings; printf "%s|%s|%s|%s\\n" "$WEB_MODE" "$WEB_PORT" "$WEB_PROJECT" "$WEB_SITE"';
  it("read_settings: firebase opens port 8794 for the project's tokens; off or empty closes it; bad values stop", () => {
    expect(setupLib(SHOW_WEB, { CRM_WEB_MODE: "firebase", CRM_WEB_PROJECT: "g9auto", CRM_WEB_SITE: "g9-crm" }).stdout).toBe("firebase|8794|g9auto|g9-crm\n");
    expect(setupLib(SHOW_WEB, { CRM_WEB_MODE: "off", CRM_WEB_PROJECT: "g9auto", CRM_WEB_SITE: "g9-crm" }).stdout).toBe("|||\n");
    expect(setupLib(SHOW_WEB).stdout).toBe("|||\n");
    const bad = (env: Record<string, string>, msg: string) => {
      const r = setupLib(SHOW_WEB, env);
      expect([r.code, r.stderr.includes(msg)]).toEqual([1, true]);
    };
    bad({ CRM_WEB_MODE: "firebase" }, "Firebase 프로젝트(g9-crm-web-project)가 없거나 이상합니다");
    bad({ CRM_WEB_MODE: "firebase", CRM_WEB_PROJECT: "G9AUTO" }, "Firebase 프로젝트");
    bad({ CRM_WEB_MODE: "apps-script" }, "전용 주소 방식이 이상합니다");
    bad({ CRM_WEB_MODE: "firebase", CRM_WEB_PROJECT: "g9auto", CRM_WEB_SITE: "x\nTG_SEND_ENABLED=true" }, "전용 주소 사이트 이름이 이상합니다");
  });

  it("write_env puts CRM_WEB_PORT · CRM_WEB_PROJECT · CRM_WEB_SITE into crm.env (empty when off)", () => {
    const etc = tmp("g9-env-");
    try {
      const run = (env: Record<string, string>) => {
        const r = setupLib("read_settings; write_env", { ETC_DIR: etc, CRM_BUCKET: "g9-crm-data-test", CRM_CLOUD_APPROVERS: OWNER_MAIL, ...env });
        expect(r.code, r.stderr).toBe(0);
        return readFileSync(join(etc, "crm.env"), "utf8");
      };
      expect(run({ CRM_WEB_MODE: "firebase", CRM_WEB_PROJECT: "g9auto", CRM_WEB_SITE: "g9-crm" })).toContain("\nCRM_WEB_PORT=8794\nCRM_WEB_PROJECT=g9auto\nCRM_WEB_SITE=g9-crm\n");
      expect(run({})).toContain("\nCRM_WEB_PORT=\nCRM_WEB_PROJECT=\nCRM_WEB_SITE=\n");
    } finally {
      rmSync(etc, { recursive: true, force: true });
    }
  });
});
const OWNER_MAIL = "owner@example.com";

describe.skipIf(!isRoot)("g9crm web (stub node)", () => {
  it("web user list | add | off run crm web-users with crm.env and db.env only; anything else is refused before crm runs; status has the line", () => {
    const vm = fakeVm();
    try {
      expect(vm.g9crm("web user add staff@example.com staff").code).toBe(0);
      expect(vm.args().at(-1)).toBe("web-users add staff@example.com staff");
      expect(vm.envNames()).toContain("CRM_DATABASE_URL");
      for (const k of ["WA_APP_SECRET", "CRM_WA_INGEST_DATABASE_URL"]) expect(vm.envNames()).not.toContain(k);
      expect(vm.g9crm("web user off staff@example.com").code).toBe(0);
      expect(vm.args().at(-1)).toBe("web-users off staff@example.com");
      expect(vm.g9crm("web user list").code).toBe(0);
      expect(vm.args().at(-1)).toBe("web-users list");
      const n = vm.args().length;
      expect(vm.g9crm("web user remove staff@example.com").code).toBe(2);
      expect(vm.g9crm("web users").code).toBe(2);
      expect(vm.args().length).toBe(n);
      expect(vm.lib("web_status").stdout).toBe("[전용 주소] 꺼짐 — 켜기: Cloud Shell 에서 WEB_MODE=firebase 를 붙여 bootstrap (https://g9-crm.web.app · Google 로그인)\n");
      writeFileSync(join(vm.env.ETC_DIR, "crm.env"), "CRM_WEB_PORT=8794\nCRM_WEB_PROJECT=g9auto\nCRM_WEB_SITE=g9-crm\n");
      // g9-crm-sync's status file (/run/g9-crm-sync/status.json on the VM)
      const sync = join(vm.env.ETC_DIR, "sync-status.json");
      writeFileSync(sync, JSON.stringify({ web: { port: 8794, project: "g9auto", listening: true } }));
      expect(vm.lib(`STATUS_FILE=${sync}; web_status`).stdout).toBe("[전용 주소] 켬 — https://g9-crm.web.app · 웹 API :8794 열림 · Firebase g9auto · 계정: sudo g9crm web user list\n");
      expect(vm.g9crm("--help").stdout).toContain("web user add <Google 이메일> <approver|staff|viewer>");
    } finally {
      vm.cleanup();
    }
  });
});

describe("deploy_hosting.mjs against a fake Firebase Hosting API", () => {
  const SCRIPT = join(CLOUD, "web/deploy_hosting.mjs");
  function runNode(args: string[], env: Record<string, string>): Promise<{ code: number | null; out: string }> {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [SCRIPT, ...args], { env: { ...process.env, ...env } });
      let out = "";
      child.stdout.on("data", (b: Buffer) => (out += b.toString()));
      child.stderr.on("data", (b: Buffer) => (out += b.toString()));
      child.on("close", (code) => resolve({ code, out }));
    });
  }
  async function fakeHosting(taken: string[] = []) {
    const calls: Array<{ method: string; url: string; body: string; auth: string; project: string }> = [];
    const known = new Set<string>();
    const sites = new Set<string>();
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString("latin1")));
      req.on("end", () => {
        const url = req.url ?? "";
        calls.push({ method: req.method ?? "", url, body: url.startsWith("/upload/") ? `<${body.length} bytes>` : body, auth: String(req.headers.authorization ?? ""), project: String(req.headers["x-goog-user-project"] ?? "") });
        const send = (code: number, v: unknown) => {
          res.writeHead(code, { "Content-Type": "application/json" });
          res.end(JSON.stringify(v));
        };
        let m: RegExpExecArray | null;
        if ((m = /^\/v1beta1\/projects\/g9test\/sites\/([a-z0-9-]+)$/u.exec(url)) && req.method === "GET") return sites.has(m[1]!) ? send(200, { name: m[1] }) : send(404, { error: { message: "not found" } });
        if ((m = /^\/v1beta1\/projects\/g9test\/sites\?siteId=([a-z0-9-]+)$/u.exec(url))) {
          if (taken.includes(m[1]!)) return send(400, { error: { message: "Site ID already taken" } });
          sites.add(m[1]!);
          return send(200, { name: `projects/g9test/sites/${m[1]}` });
        }
        if (/^\/v1beta1\/sites\/[a-z0-9-]+\/versions$/u.test(url)) return send(200, { name: "sites/g9-crm/versions/v1" });
        if (url === "/v1beta1/sites/g9-crm/versions/v1:populateFiles") {
          const files = (JSON.parse(body) as { files: Record<string, string> }).files;
          return send(200, { uploadRequiredHashes: Object.values(files).filter((h) => !known.has(h)), uploadUrl: `http://${req.headers.host}/upload/sites/g9-crm/versions/v1/files` });
        }
        if ((m = /^\/upload\/sites\/g9-crm\/versions\/v1\/files\/([0-9a-f]{64})$/u.exec(url))) {
          known.add(m[1]!);
          return send(200, {});
        }
        if (url === "/v1beta1/sites/g9-crm/versions/v1?update_mask=status") return send(200, { status: "FINALIZED" });
        if (url.startsWith("/v1beta1/sites/g9-crm/releases?versionName=")) return send(200, { name: "sites/g9-crm/releases/r1" });
        send(404, { error: { message: `no route ${url}` } });
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { calls, base, close: () => new Promise<void>((r) => server.close(() => r())) };
  }

  it("ensure-site: the site, or <project>-crm when the name is taken; deploy: version (/api/** → Cloud Run, headers), only new files, finalize, release — the token never printed", async () => {
    const h = await fakeHosting(["g9-crm"]);
    const dist = tmp("g9-dist-");
    try {
      const env = { G9_HOSTING_API: h.base, G9_ACCESS_TOKEN: "test-access-token-not-real" };
      const site = await runNode(["ensure-site", "--project", "g9test", "--site", "g9-crm"], env);
      expect(site.code, site.out).toBe(0);
      expect(site.out.trim().split("\n").at(-1)).toBe("g9test-crm");
      expect(site.out).toContain("사이트 이름 g9-crm 를 쓸 수 없습니다(400");
      mkdirSync(join(dist, "assets"));
      writeFileSync(join(dist, "index.html"), "<!doctype html>");
      writeFileSync(join(dist, "assets/app-1.js"), "console.log(1)");
      const first = await runNode(["deploy", "--project", "g9test", "--site", "g9-crm", "--dist", dist, "--run-service", "g9-crm-api", "--region", "asia-northeast3"], env);
      expect(first.code, first.out).toBe(0);
      expect(first.out).toContain("올림 2개");
      const version = JSON.parse(h.calls.find((c) => c.url === "/v1beta1/sites/g9-crm/versions")!.body) as any;
      // the webhook, connect and privacy routes go to the relay (the same public address serves them), ahead of the catch-all
      const relay = { serviceId: "g9-crm-wa-relay", region: "asia-northeast3" };
      expect(version.config.rewrites).toEqual([
        { glob: "/api/**", run: { serviceId: "g9-crm-api", region: "asia-northeast3" } },
        { glob: "/webhooks/**", run: relay },
        { glob: "/connect/**", run: relay },
        { glob: "/privacy", run: relay },
        { glob: "**", path: "/index.html" },
      ]);
      expect(version.config.headers[0].headers).toMatchObject({ "Cache-Control": "no-cache", "X-Frame-Options": "SAMEORIGIN", "Cross-Origin-Opener-Policy": "same-origin-allow-popups", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });
      expect(version.labels).toEqual({ "deployment-tool": "g9-crm-kit" });
      expect(h.calls.every((c) => c.auth === "Bearer test-access-token-not-real" && c.project === "g9test")).toBe(true);
      // the same files again: nothing uploaded
      const again = await runNode(["deploy", "--project", "g9test", "--site", "g9-crm", "--dist", dist, "--run-service", "g9-crm-api", "--region", "asia-northeast3"], env);
      expect(again.out).toContain("올림 0개");
      expect(first.out + again.out + site.out).not.toContain("test-access-token-not-real");
      // a screen with the tests' fake sign-in is never deployed
      writeFileSync(join(dist, "assets/auth-1.js"), "/* g9-fake-google */");
      const fake = await runNode(["deploy", "--project", "g9test", "--site", "g9-crm", "--dist", dist, "--run-service", "g9-crm-api", "--region", "asia-northeast3"], env);
      expect(fake.code).toBe(1);
      expect(fake.out).toContain("시험 전용 가짜 Google 로그인이 든 화면입니다(/assets/auth-1.js)");
    } finally {
      await h.close();
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it("runs from a kit unpacked under a path with spaces and Korean (not a silent no-op)", () => {
    const dir = join(tmp("g9-kit-"), "내 키트 a b", "cloud", "web");
    mkdirSync(dir, { recursive: true });
    cpSync(SCRIPT, join(dir, "deploy_hosting.mjs"));
    try {
      const r = spawnSync(process.execPath, [join(dir, "deploy_hosting.mjs")], { encoding: "utf8" });
      expect([r.status, r.stderr]).toEqual([2, expect.stringContaining("사용: deploy_hosting.mjs ensure-site")]);
    } finally {
      rmSync(join(dir, "../../.."), { recursive: true, force: true });
    }
  });
});
