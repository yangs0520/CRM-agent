/**
 * `crm wa-connect` (whatsapp/connect.ts, connect-page.ts): the one-time Embedded Signup v4 page and the code exchange
 * against the loopback Graph mock, a PGlite database and a temp file as the result fd; the page in headless Chromium,
 * first with the Facebook SDK blocked (smoke), then with a stub SDK and a stub Meta popup frame (the browser flow end to
 * end, through a routed https origin so the Origin check is the real one). Made-up ids, codes and tokens only.
 */
import { execFileSync } from "node:child_process";
import { closeSync, constants as fsConstants, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { request, type IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/storage/index.js";
import { WaOnboardingRepository } from "../src/storage/wa-onboarding.js";
import { ConfigError } from "../src/whatsapp/config.js";
import {
  checkResultFd,
  connectConfigFromEnv,
  CONNECT_MAX_BODY_BYTES,
  parseFinishBody,
  publicOrigin,
  runConnectCommand,
  type ConnectRunOptions,
} from "../src/whatsapp/connect.js";
import { connectCsp, CONNECT_PAGE_TITLE, FB_SDK_URL, renderConnectPage, scriptJson } from "../src/whatsapp/connect-page.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { startGraphMock, type GraphMock } from "./helpers/graph-mock.js";

const APP_ID = "1000000000000099";
const CONFIG_ID = "2000000000000088";
const APP_SECRET = "test-app-secret-0001-not-real";
const WABA = "100000000000001";
const OTHER_WABA = "100000000000077";
const PHONE_ID = "200000000000002";
const OTHER_PHONE_ID = "200000000000055";
const ACCESS_TOKEN = "EAAtest0access0token0000000000000000000000not0real";
const CODE = "AQtest-es-code-0000000000000000000000000000-not-real";
const CODE2 = "AQtest-es-code-1111111111111111111111111111-not-real";
const PUBLIC = "https://crm-relay-test.a.run.app";

let db: Db;
let mock: GraphMock;
let dir: string;
let seq = 0;

const baseEnv = (): Record<string, string | undefined> => ({
  WA_APP_ID: APP_ID,
  WA_ES_CONFIG_ID: CONFIG_ID,
  WA_APP_SECRET: APP_SECRET,
  CRM_PUBLIC_URL: PUBLIC,
  WA_GRAPH_BASE: mock.base,
});

function defaultRoutes(): void {
  mock.on("GET /oauth/access_token", { json: { access_token: ACCESS_TOKEN, token_type: "bearer" } });
  mock.on("GET /debug_token", {
    json: {
      data: {
        app_id: APP_ID,
        is_valid: true,
        scopes: ["whatsapp_business_management", "whatsapp_business_messaging"],
        granular_scopes: [
          { scope: "whatsapp_business_management", target_ids: [WABA] },
          { scope: "whatsapp_business_messaging", target_ids: [WABA] },
        ],
      },
    },
  });
  mock.on(`GET /${WABA}/phone_numbers`, {
    json: { data: [{ id: PHONE_ID, display_phone_number: "+1 555-010-1234", verified_name: "Test Motors Export", platform_type: "CLOUD_API", quality_rating: "GREEN" }] },
  });
  mock.on(`POST /${WABA}/subscribed_apps`, { json: { success: true } });
}

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function call(port: number, method: string, path: string, o: { headers?: Record<string, string>; body?: string | Buffer; chunked?: boolean } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const body = o.body === undefined ? undefined : Buffer.isBuffer(o.body) ? o.body : Buffer.from(o.body, "utf8");
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (body && !o.chunked) headers["Content-Length"] = String(body.length);
    const req = request({ host: "127.0.0.1", port, method, path, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("error", reject);
    if (body && o.chunked) {
      // several writes without a length: the server must stop at its running cap
      for (let i = 0; i < body.length; i += 1024) req.write(body.subarray(i, i + 1024));
    } else if (body) req.write(body);
    req.end();
  });
}

interface Running {
  run: Promise<number>;
  port: number;
  link: string;
  logs: string[];
  file: string;
  abort: AbortController;
  finish(body: unknown, headers?: Record<string, string>): Promise<Reply>;
  page(): Promise<Reply>;
  result(): string;
}

const started: Array<{ run: Promise<number>; abort: AbortController; fd: number }> = [];

async function start(o: { env?: Record<string, string | undefined>; timeoutMs?: number; lingerMs?: number; fd?: number } = {}): Promise<Running> {
  const logs: string[] = [];
  const file = join(dir, `result-${++seq}.env`);
  const fd = o.fd ?? openSync(file, "w+");
  const abort = new AbortController();
  let onPort!: (port: number) => void;
  const listening = new Promise<number>((ok) => (onPort = ok));
  const opts: ConnectRunOptions = {
    port: 0,
    timeoutMinutes: 30,
    resultFd: fd,
    log: (line) => logs.push(line),
    onListening: ({ port }) => onPort(port),
    handleSignals: false,
    lingerMs: o.lingerMs ?? 300,
    timeoutMs: o.timeoutMs,
    signal: abort.signal,
  };
  const run = runConnectCommand({ ...baseEnv(), ...o.env }, db, opts);
  started.push({ run: run.catch(() => -1), abort, fd });
  const port = await Promise.race([listening, run.then((code) => Promise.reject(new Error(`ended before listening: ${code}`)))]);
  const line = logs.find((l) => l.includes(`${PUBLIC}/connect/`));
  expect(line).toBeDefined();
  const link = line!.trim().slice(`${PUBLIC}/connect/`.length);
  expect(link).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return {
    run,
    port,
    link,
    logs,
    file,
    abort,
    finish: (body, headers = {}) =>
      call(port, "POST", `/connect/${link}/finish`, {
        headers: { Origin: PUBLIC, "Content-Type": "application/json", ...headers },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    page: () => call(port, "GET", `/connect/${link}`),
    result: () => (existsSync(file) ? readFileSync(file, "utf8") : ""),
  };
}

/** No secret in any log line; the link only in the one line that prints it. */
function expectCleanLogs(r: Running): void {
  const text = r.logs.join("\n");
  for (const secret of [APP_SECRET, ACCESS_TOKEN, CODE, CODE2]) expect(text).not.toContain(secret);
  expect(r.logs.filter((l) => l.includes(r.link))).toHaveLength(1);
  for (const l of r.logs.filter((x) => x.startsWith("wa-connect "))) expect(l).toMatch(/^wa-connect [A-Z]+ (\/connect\/\[(link|wrong)\](\/finish)?|\[other\]) \d{3}/);
}

const connectedEvents = async () => (await new WaOnboardingRepository(db).recent(50)).reverse();

beforeAll(async () => {
  db = await openTestDb();
  mock = await startGraphMock();
  dir = mkdtempSync(join(tmpdir(), "crm-wa-connect-"));
});
afterAll(async () => {
  await mock?.close();
  await db?.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await resetTestDb(db);
  mock.requests.length = 0;
  defaultRoutes();
});
afterEach(async () => {
  for (const s of started.splice(0)) {
    s.abort.abort();
    await s.run;
    try {
      closeSync(s.fd);
    } catch {
      /* already closed by the test */
    }
  }
});

describe("connect page markup", () => {
  const input = { appId: APP_ID, configId: CONFIG_ID, graphVersion: "v24.0", finishPath: "/connect/abc/finish", nonce: "bm9uY2Utbm9uY2Utbm9uY2Ut" };

  it("puts the settings in a JSON block that no value can break out of, read back with textContent", () => {
    const evil = "/connect/x</script><script>alert(1)</script><!-- \u2028 & '\"/finish";
    const html = renderConnectPage({ ...input, finishPath: evil, appId: "1</SCRIPT>2" });
    const m = /<script type="application\/json" id="cfg">([\s\S]*?)<\/script>/u.exec(html);
    expect(m).not.toBeNull();
    expect(m![1]).not.toMatch(/[<>&\u2028]/u);
    expect(JSON.parse(m![1]!)).toEqual({ appId: "1</SCRIPT>2", configId: CONFIG_ID, graphVersion: "v24.0", finishPath: evil });
    expect(html.match(/<\/script>/giu)).toHaveLength(3); // cfg, the inline script, the SDK tag
    expect(scriptJson({ a: "</script>" })).toBe('{"a":"\\u003c/script\\u003e"}');
    expect(html).toContain('document.getElementById("cfg").textContent');
    expect(html).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/u);
  });

  it("loads only the Facebook SDK (async, crossorigin, nonce) and starts ES v4 coexistence with a code", () => {
    const html = renderConnectPage({ ...input, deadline: "2026-10-13 16:05 KST" });
    expect(html).toContain(`<title>${CONNECT_PAGE_TITLE}</title>`);
    expect(CONNECT_PAGE_TITLE).toBe("G9 CRM — WhatsApp Business 앱 연결");
    expect(html).toContain(`<script id="fb-sdk" async defer crossorigin="anonymous" src="${FB_SDK_URL}" nonce="${input.nonce}"></script>`);
    expect(FB_SDK_URL).toBe("https://connect.facebook.net/en_US/sdk.js");
    expect([...html.matchAll(/(?:src|href)="([^"]+)"/gu)].map((x) => x[1])).toEqual([FB_SDK_URL]);
    for (const s of ['response_type: "code"', "override_default_response_type: true", 'featureType: "whatsapp_business_app_onboarding"', 'sessionInfoVersion: "3"', "config_id: cfg.configId", "autoLogAppEvents: true", "xfbml: false", "version: cfg.graphVersion"]) {
      expect(html).toContain(s);
    }
    for (const e of ['"WA_EMBEDDED_SIGNUP"', '"FINISH"', '"FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"', '"FINISH_ONLY_WABA"', '"CANCEL"', '"ERROR"']) expect(html).toContain(e);
    expect(html).toContain("2026-10-13 16:05 KST 까지");
    expect(html).toContain('<button id="start" type="button" disabled>연결 시작</button>');
    // no code back: the hint names both domain fields Meta checks (allowed domains and valid OAuth redirect URIs) and the app role rule
    expect(html).toContain('JavaScript SDK 허용 도메인에 " + location.origin');
    expect(html).toContain('유효한 OAuth 리디렉션 URI 에 " + location.origin + "/ · ');
    expect(html).toContain("앱 역할(관리자 · 개발자)이 있는 Facebook 계정");
  });

  it("CSP: the nonce on the inline script and style, the SDK host, nothing else; a bad nonce is refused", () => {
    expect(connectCsp("bm9uY2Utbm9uY2Utbm9uY2Ut")).toBe(
      "default-src 'none'; script-src 'nonce-bm9uY2Utbm9uY2Utbm9uY2Ut' https://connect.facebook.net; style-src 'nonce-bm9uY2Utbm9uY2Utbm9uY2Ut'; " +
        "img-src 'self' data: https://*.facebook.com https://*.fbcdn.net; connect-src 'self' https://*.facebook.com https://connect.facebook.net; " +
        "frame-src https://*.facebook.com; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
    );
    for (const bad of ['x" onload="alert(1)', "short", "a b c d e f g h i j k l"]) {
      expect(() => connectCsp(bad)).toThrow();
      expect(() => renderConnectPage({ ...input, nonce: bad })).toThrow();
    }
  });
});

describe("settings and the result fd", () => {
  it("names a missing or bad setting (never a secret value) before anything listens", async () => {
    let listened = false;
    const opts = (fd: number): ConnectRunOptions => ({ port: 0, timeoutMinutes: 30, resultFd: fd, log: () => {}, onListening: () => (listened = true), handleSignals: false });
    const fd = openSync(join(dir, "cfg.env"), "w");
    try {
      for (const name of ["WA_APP_ID", "WA_ES_CONFIG_ID", "WA_APP_SECRET", "CRM_PUBLIC_URL"]) {
        const env = { ...baseEnv(), [name]: undefined };
        await expect(runConnectCommand(env, db, opts(fd))).rejects.toThrow(new RegExp(name));
        await expect(runConnectCommand(env, db, opts(fd))).rejects.toBeInstanceOf(ConfigError);
      }
      for (const [name, value] of [["WA_APP_ID", "12a45678"], ["WA_ES_CONFIG_ID", "1234"], ["WA_APP_SECRET", "tiny-secret"], ["WA_GRAPH_BASE", "http://graph.example.test"], ["WA_GRAPH_VERSION", "24"]] as const) {
        const err = await runConnectCommand({ ...baseEnv(), [name]: value }, db, opts(fd)).then(() => null, (e: unknown) => e as Error);
        expect(err).toBeInstanceOf(ConfigError);
        if (name === "WA_APP_SECRET") expect(err!.message).not.toContain(value);
      }
      await expect(runConnectCommand(baseEnv(), db, { ...opts(fd), timeoutMinutes: 0 })).rejects.toThrow(/timeout-minutes/);
      await expect(runConnectCommand(baseEnv(), db, { ...opts(fd), timeoutMinutes: 61 })).rejects.toThrow(/timeout-minutes/);
      await expect(runConnectCommand(baseEnv(), db, { ...opts(fd), timeoutMinutes: 1.5 })).rejects.toThrow(/timeout-minutes/);
      await expect(runConnectCommand(baseEnv(), db, { ...opts(fd), host: "0.0.0.0" })).rejects.toBeInstanceOf(ConfigError);
      await expect(runConnectCommand(baseEnv(), db, { ...opts(fd), port: 70000 })).rejects.toBeInstanceOf(ConfigError);
    } finally {
      closeSync(fd);
    }
    expect(listened).toBe(false);
  });

  it("CRM_PUBLIC_URL must be an https origin exactly", () => {
    expect(publicOrigin("https://g9-crm-wa-relay-abc123-du.a.run.app")).toBe("https://g9-crm-wa-relay-abc123-du.a.run.app");
    expect(publicOrigin("https://crm.example.test:8443")).toBe("https://crm.example.test:8443");
    for (const bad of [undefined, "", "http://crm.example.test", "https://crm.example.test/", "https://crm.example.test/x", "https://crm.example.test?a=1", "https://u:p@crm.example.test", "https://CRM.example.test", "https://crm.example.test:443", "crm.example.test"]) {
      expect(() => publicOrigin(bad)).toThrow(ConfigError);
    }
    expect(connectConfigFromEnv(baseEnv())).toMatchObject({ appId: APP_ID, configId: CONFIG_ID, publicUrl: PUBLIC });
    expect(JSON.stringify(connectConfigFromEnv(baseEnv()))).not.toContain(APP_SECRET);
  });

  it("the result fd must be ≥ 3, open, writable and not a terminal", () => {
    for (const fd of [-1, 0, 1, 2, 3.5]) expect(() => checkResultFd(fd)).toThrow(ConfigError);
    const closed = openSync(join(dir, "closed.env"), "w");
    closeSync(closed);
    expect(() => checkResultFd(closed)).toThrow(/열려 있지 않/);
    const ro = openSync(join(dir, "closed.env"), "r");
    try {
      expect(() => checkResultFd(ro)).toThrow(/쓸 수 없/);
    } finally {
      closeSync(ro);
    }
    const ok = openSync(join(dir, "ok.env"), "w");
    try {
      expect(() => checkResultFd(ok)).not.toThrow();
      expect(readFileSync(join(dir, "ok.env"), "utf8")).toBe("");
    } finally {
      closeSync(ok);
    }
    let pty: number | null = null;
    try {
      pty = openSync("/dev/ptmx", "r+");
    } catch {
      /* no pseudo terminals here */
    }
    if (pty !== null) {
      try {
        expect(() => checkResultFd(pty!)).toThrow(/터미널/);
      } finally {
        closeSync(pty);
      }
    }
  });

  it("parses the finish body strictly", () => {
    const b = (v: unknown) => parseFinishBody(Buffer.from(typeof v === "string" ? v : JSON.stringify(v)));
    expect(b({ code: CODE })).toEqual({ code: CODE, waba_id: null, phone_number_id: null, event: null });
    expect(b({ code: CODE, waba_id: WABA, phone_number_id: PHONE_ID, event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" })).toEqual({
      code: CODE,
      waba_id: WABA,
      phone_number_id: PHONE_ID,
      event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
    });
    for (const bad of ["{", "[]", "null", { code: "short" }, { code: 12345678901 }, { code: CODE, waba_id: "12ab" }, { code: CODE, waba_id: 100000000000001 }, { code: CODE, event: "finish<script>" }, { code: CODE, extra: 1 }, {}]) {
      expect(typeof b(bad)).toBe("string");
    }
  });
});

describe("the link server", () => {
  it("serves the page on the link only: 404 elsewhere, 405 on a wrong method, the security headers, a fresh nonce each time", async () => {
    const r = await start();
    const page = await r.page();
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
    expect(page.headers["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
    const csp = String(page.headers["content-security-policy"]);
    const nonce = /'nonce-([^']+)'/u.exec(csp)![1]!;
    expect(csp).toBe(connectCsp(nonce));
    const nonces = [...page.body.matchAll(/nonce="([^"]+)"/gu)].map((x) => x[1]);
    expect(nonces).toEqual([nonce, nonce, nonce]); // style, inline script, SDK
    expect(page.body).toContain(`"finishPath":"/connect/${r.link}/finish"`);
    expect(page.body).toContain(`"appId":"${APP_ID}"`);
    expect(page.body).toContain(`"configId":"${CONFIG_ID}"`);
    expect(page.body).toContain('"graphVersion":"v24.0"');
    expect(page.body).not.toContain(APP_SECRET);

    const again = await r.page();
    expect(/'nonce-([^']+)'/u.exec(String(again.headers["content-security-policy"]))![1]).not.toBe(nonce);
    expect((await call(r.port, "GET", `/connect/${r.link}?utm=x`)).status).toBe(200);

    const wrong = r.link.slice(0, -1) + (r.link.endsWith("A") ? "B" : "A");
    for (const path of [`/connect/${wrong}`, `/connect/${r.link}x`, `/connect/${r.link}/`, `/connect/${r.link}/finish/x`, "/connect/", "/connect", "/", "/webhooks/whatsapp", "/privacy", `/x/connect/${r.link}`]) {
      const res = await call(r.port, "GET", path);
      expect(res.status, path).toBe(404);
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    }
    expect((await call(r.port, "POST", `/connect/${wrong}/finish`, { headers: { Origin: PUBLIC, "Content-Type": "application/json" }, body: JSON.stringify({ code: CODE }) })).status).toBe(404);
    const postPage = await call(r.port, "POST", `/connect/${r.link}`, { headers: { Origin: PUBLIC, "Content-Type": "application/json" }, body: "{}" });
    expect(postPage.status).toBe(405);
    expect(postPage.headers.allow).toBe("GET");
    const getFinish = await call(r.port, "GET", `/connect/${r.link}/finish`);
    expect(getFinish.status).toBe(405);
    expect(getFinish.headers.allow).toBe("POST");
    expect((await call(r.port, "PUT", `/connect/${r.link}/finish`)).status).toBe(405);
    expect(mock.requests).toHaveLength(0);

    expect(r.logs.some((l) => /^wa-connect GET \/connect\/\[link\] 200/u.test(l))).toBe(true);
    expect(r.logs.some((l) => /^wa-connect GET \/connect\/\[wrong\] 404/u.test(l))).toBe(true);
    expect(r.logs.some((l) => l.includes("PC 브라우저"))).toBe(true);
    expect(r.logs.some((l) => l.includes("기존 WhatsApp Business 앱 연결"))).toBe(true);
    expect(r.logs.some((l) => l.includes("채팅 기록 공유"))).toBe(true);
    expect(r.logs.some((l) => / KST 까지/u.test(l))).toBe(true);
    expectCleanLogs(r);
    r.abort.abort();
    expect(await r.run).toBe(3);
  });

  it("connects: exchange → debug_token → numbers → events → subscription → three lines on the result fd → exit 0", async () => {
    const r = await start();
    const res = await r.finish({ code: CODE, waba_id: WABA, phone_number_id: PHONE_ID, event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(JSON.parse(res.body)).toEqual({ ok: true, phone_last4: "1234", verified_name: "Test Motors Export", subscribed: true });
    expect(res.body).not.toContain(ACCESS_TOKEN);
    expect(await r.run).toBe(0);
    expect(r.result()).toBe(`WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE_ID}\nWA_ACCESS_TOKEN=${ACCESS_TOKEN}\n`);

    const [exchange, debug, numbers, subscribe] = mock.requests;
    expect(mock.requests.map((q) => `${q.method} ${q.path}`)).toEqual(["GET /oauth/access_token", "GET /debug_token", `GET /${WABA}/phone_numbers`, `POST /${WABA}/subscribed_apps`]);
    expect(mock.requests.every((q) => q.version === "v24.0")).toBe(true);
    expect(Object.fromEntries(exchange!.query)).toEqual({ client_id: APP_ID, client_secret: APP_SECRET, code: CODE });
    expect(exchange!.headers.authorization).toBeUndefined();
    expect(debug!.query.get("input_token")).toBe(ACCESS_TOKEN);
    expect(debug!.headers.authorization).toBe(`Bearer ${APP_ID}|${APP_SECRET}`);
    expect(numbers!.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(subscribe!.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);

    const events = await connectedEvents();
    expect(events.map((e) => [e.kind, e.waba_id, e.phone_number_id, e.actor])).toEqual([
      ["connected", WABA, PHONE_ID, "g9crm"],
      ["subscribed", WABA, PHONE_ID, "g9crm"],
    ]);
    expect(events[0]!.data).toEqual({ event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", platform_type: "CLOUD_API" });
    const { rows } = await db.query<{ t: string }>("SELECT row_to_json(e)::text AS t FROM crm_wa_onboarding_events e");
    for (const row of rows) for (const s of [ACCESS_TOKEN, CODE, APP_SECRET]) expect(row.t).not.toContain(s);

    expect(r.logs.some((l) => /^wa-connect POST \/connect\/\[link\]\/finish 200 step=done platform=CLOUD_API subscribed=yes/u.test(l))).toBe(true);
    expect(r.logs.some((l) => l.startsWith("연결됨 — 번호 끝 1234"))).toBe(true);
    expectCleanLogs(r);
  });

  it("uses the only granted account and number when the page had no session message", async () => {
    const r = await start();
    const res = await r.finish({ code: CODE });
    expect(res.status).toBe(200);
    expect(await r.run).toBe(0);
    expect(r.result()).toContain(`WA_WABA_ID=${WABA}\n`);
    expect((await connectedEvents())[0]!.data).toEqual({ event: null, platform_type: "CLOUD_API" });
  });

  it("checks Origin, content type and size before anything is exchanged (403 / 415 / 413) without using up a try", async () => {
    const r = await start();
    for (const origin of [undefined, "null", "http://127.0.0.1", "https://evil.example.test", `${PUBLIC}/`, PUBLIC.replace("https", "http")]) {
      const res = await call(r.port, "POST", `/connect/${r.link}/finish`, {
        headers: { "Content-Type": "application/json", ...(origin === undefined ? {} : { Origin: origin }) },
        body: JSON.stringify({ code: CODE }),
      });
      expect(res.status, String(origin)).toBe(403);
      expect(JSON.parse(res.body).ok).toBe(false);
    }
    expect((await r.finish({ code: CODE }, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await r.finish({ code: CODE }, { "Content-Type": "application/x-www-form-urlencoded" })).status).toBe(415);
    const big = JSON.stringify({ code: CODE, pad: "x".repeat(CONNECT_MAX_BODY_BYTES) });
    expect((await r.finish(big)).status).toBe(413);
    const chunked = await call(r.port, "POST", `/connect/${r.link}/finish`, {
      headers: { Origin: PUBLIC, "Content-Type": "application/json" },
      body: big,
      chunked: true,
    });
    expect(chunked.status).toBe(413);
    expect(mock.requests).toHaveLength(0);

    const res = await r.finish({ code: CODE }, { "Content-Type": "application/json; charset=utf-8" });
    expect(res.status).toBe(200);
    expect(await r.run).toBe(0);
    expectCleanLogs(r);
  });

  it("an exchange error is 502 with a Korean message and no secret, and the link still works", async () => {
    mock.on("GET /oauth/access_token", (q) =>
      q.query.get("code") === CODE
        ? { status: 400, json: { error: { message: `This authorization code has expired. code ${CODE} secret ${APP_SECRET}`, type: "OAuthException", code: 100, error_subcode: 36007 } } }
        : { json: { access_token: ACCESS_TOKEN } },
    );
    const r = await start();
    const bad = await r.finish({ code: CODE, waba_id: WABA, phone_number_id: PHONE_ID });
    expect(bad.status).toBe(502);
    const body = JSON.parse(bad.body) as { ok: boolean; message: string; retry: boolean };
    expect(body.ok).toBe(false);
    expect(body.retry).toBe(true);
    expect(body.message).toMatch(/연결 코드를 토큰으로 바꾸지 못했습니다/u);
    expect(body.message).toContain("100/36007");
    expect(body.message).not.toContain(CODE);
    expect(body.message).not.toContain(APP_SECRET);
    expect(mock.requests).toHaveLength(1);
    expect(await connectedEvents()).toEqual([]);
    expect(r.logs.some((l) => /^wa-connect POST \/connect\/\[link\]\/finish 502 step=exchange graph=HTTP\/400 code=100\/36007 failures=1\/3/u.test(l))).toBe(true);

    const page = await r.page();
    expect(page.status).toBe(200);
    const ok = await r.finish({ code: CODE2, waba_id: WABA, phone_number_id: PHONE_ID });
    expect(ok.status).toBe(200);
    expect(await r.run).toBe(0);
    expect(r.result()).toContain(`WA_ACCESS_TOKEN=${ACCESS_TOKEN}\n`);
    expectCleanLogs(r);
  });

  it("debug_token refused with the app token: the token is asked about itself, and that list is enforced", async () => {
    const lists = { data: { is_valid: true, granular_scopes: [{ scope: "whatsapp_business_management", target_ids: [WABA] }] } };
    mock.on("GET /debug_token", (q) =>
      q.headers.authorization === `Bearer ${ACCESS_TOKEN}` ? { json: lists } : { status: 400, json: { error: { message: "Invalid OAuth access token - Cannot parse access token", code: 190 } } },
    );
    const r = await start();
    const other = await r.finish({ code: CODE, waba_id: OTHER_WABA, phone_number_id: PHONE_ID });
    expect(other.status).toBe(400);
    expect(JSON.parse(other.body).message).toMatch(/허가 목록에 없습니다/u);
    expect(await connectedEvents()).toEqual([]);
    const ok = await r.finish({ code: CODE, waba_id: WABA, phone_number_id: PHONE_ID });
    expect(ok.status).toBe(200);
    expect(await r.run).toBe(0);
    expect(mock.requests.filter((q) => q.path === "/debug_token").map((q) => q.headers.authorization)).toEqual([
      `Bearer ${APP_ID}|${APP_SECRET}`,
      `Bearer ${ACCESS_TOKEN}`,
      `Bearer ${APP_ID}|${APP_SECRET}`,
      `Bearer ${ACCESS_TOKEN}`,
    ]);
    expect(r.logs.some((l) => /granted=unverified/u.test(l))).toBe(false);
    expectCleanLogs(r);
  });

  it("debug_token refused both ways: the screen's account is taken unchecked and the log says so; without a chosen account it stops (502)", async () => {
    mock.on("GET /debug_token", { status: 400, json: { error: { message: "Invalid OAuth access token", code: 190 } } });
    const r = await start();
    const noChoice = await r.finish({ code: CODE });
    expect(noChoice.status).toBe(502);
    expect(JSON.parse(noChoice.body).message).toMatch(/허가된 WhatsApp 계정을 확인하지 못했습니다/u);
    expect(await connectedEvents()).toEqual([]);
    const ok = await r.finish({ code: CODE, waba_id: WABA, phone_number_id: PHONE_ID });
    expect(ok.status).toBe(200);
    expect(await r.run).toBe(0);
    expect(r.result()).toContain(`WA_WABA_ID=${WABA}\n`);
    expect(r.logs.some((l) => /finish 200 step=done .* granted=unverified/u.test(l))).toBe(true);
    expectCleanLogs(r);
  });

  it("a list that was read is enforced even when empty; an invalid token or no reply never skips the check", async () => {
    const r = await start({ timeoutMs: 60_000 });
    mock.on("GET /debug_token", { json: { data: { is_valid: true, granular_scopes: [] } } });
    const empty = await r.finish({ code: CODE, waba_id: WABA, phone_number_id: PHONE_ID });
    expect(empty.status).toBe(400);
    expect(JSON.parse(empty.body).message).toMatch(/허가 목록에 없습니다/u);
    mock.on("GET /debug_token", { json: { data: { is_valid: false } } });
    const invalid = await r.finish({ code: CODE, waba_id: WABA, phone_number_id: PHONE_ID });
    expect(invalid.status).toBe(502);
    expect(JSON.parse(invalid.body).message).toMatch(/허가된 WhatsApp 계정을 확인하지 못했습니다/u);
    expect(await connectedEvents()).toEqual([]);
    expect(mock.requests.some((q) => q.path.endsWith("/phone_numbers"))).toBe(false);
    r.abort.abort();
    expect(await r.run).toBe(3);
  });

  it("the chosen account must be granted and the number listed (400); with several, the session's choice decides", async () => {
    mock.on("GET /debug_token", { json: { data: { is_valid: true, granular_scopes: [{ scope: "whatsapp_business_management", target_ids: [WABA, OTHER_WABA] }] } } });
    mock.on(`GET /${WABA}/phone_numbers`, {
      json: {
        data: [
          { id: PHONE_ID, display_phone_number: "+1 555-010-1234", verified_name: "Test Motors Export", platform_type: "CLOUD_API" },
          { id: OTHER_PHONE_ID, display_phone_number: "+1 555-010-5678", verified_name: "Test Motors Export", platform_type: "CLOUD_API" },
        ],
      },
    });
    const r = await start();
    const notGranted = await r.finish({ code: CODE, waba_id: "100000000000999", phone_number_id: PHONE_ID });
    expect(notGranted.status).toBe(400);
    expect(JSON.parse(notGranted.body).message).toMatch(/허가 목록에 없습니다/u);
    const noChoice = await r.finish({ code: CODE });
    expect(noChoice.status).toBe(400);
    expect(JSON.parse(noChoice.body).message).toMatch(/2개라/u);
    expect(await connectedEvents()).toEqual([]);
    expect(r.logs.some((l) => /finish 400 step=waba granted=2 chosen=not-granted failures=1\/3/u.test(l))).toBe(true);
    r.abort.abort();
    expect(await r.run).toBe(3);

    const r2 = await start();
    const notListed = await r2.finish({ code: CODE, waba_id: WABA, phone_number_id: "200000000000999" });
    expect(notListed.status).toBe(400);
    expect(JSON.parse(notListed.body).message).toMatch(/번호 목록에 없습니다/u);
    const twoNumbers = await r2.finish({ code: CODE, waba_id: WABA });
    expect(twoNumbers.status).toBe(400);
    expect(JSON.parse(twoNumbers.body).message).toMatch(/번호가 2개라/u);
    const chosen = await r2.finish({ code: CODE, waba_id: WABA, phone_number_id: OTHER_PHONE_ID, event: "FINISH" });
    expect(chosen.status).toBe(200);
    expect(JSON.parse(chosen.body).phone_last4).toBe("5678");
    expect(await r2.run).toBe(0);
    expect(r2.result()).toBe(`WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${OTHER_PHONE_ID}\nWA_ACCESS_TOKEN=${ACCESS_TOKEN}\n`);
    expectCleanLogs(r2);
  });

  it("the third failure burns the link: retry false, then 410 for the page and the finish, exit 1, nothing handed over", async () => {
    mock.on("GET /oauth/access_token", { status: 400, json: { error: { message: "Invalid verification code format.", code: 100 } } });
    const r = await start({ lingerMs: 2000 });
    expect((await r.finish("{not json")).status).toBe(400);
    const second = await r.finish({ code: CODE });
    expect(second.status).toBe(502);
    expect(JSON.parse(second.body).retry).toBe(true);
    const third = await r.finish({ code: CODE2 });
    expect(third.status).toBe(502);
    expect(JSON.parse(third.body).retry).toBe(false);
    const gonePage = await r.page();
    expect(gonePage.status).toBe(410);
    const goneFinish = await r.finish({ code: CODE });
    expect(goneFinish.status).toBe(410);
    expect(JSON.parse(goneFinish.body)).toMatchObject({ ok: false, retry: false });
    expect(await r.run).toBe(1);
    expect(r.result()).toBe("");
    expect(mock.requests).toHaveLength(2);
    expect(r.logs.some((l) => l.includes("세 번 실패"))).toBe(true);
    expectCleanLogs(r);
  });

  it("one finish at a time (409); after success the link is used up (410)", async () => {
    mock.on("GET /oauth/access_token", { json: { access_token: ACCESS_TOKEN }, delayMs: 300 });
    const r = await start({ lingerMs: 2000 });
    const first = r.finish({ code: CODE });
    await new Promise((ok) => setTimeout(ok, 100));
    const busy = await r.finish({ code: CODE2 });
    expect(busy.status).toBe(409);
    expect((await first).status).toBe(200);
    const again = await r.finish({ code: CODE2 });
    expect(again.status).toBe(410);
    expect((await r.page()).status).toBe(410);
    expect(await r.run).toBe(0);
    expect(mock.requests.filter((q) => q.path === "/oauth/access_token")).toHaveLength(1);
    expect(r.result().split("\n")).toHaveLength(4);
    expectCleanLogs(r);
  });

  it("a result fd that cannot take the lines fails the try (500, the link stays usable); the token goes nowhere else", async () => {
    const fifo = join(dir, `result-${++seq}.fifo`);
    try {
      execFileSync("mkfifo", [fifo]);
    } catch {
      return; // no mkfifo here
    }
    const reader = openSync(fifo, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK);
    const writer = openSync(fifo, "w");
    const r = await start({ fd: writer });
    closeSync(reader); // the reader goes away: the write fails with EPIPE
    const res = await r.finish({ code: CODE, waba_id: WABA, phone_number_id: PHONE_ID });
    expect(res.status).toBe(500);
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, retry: true });
    expect(JSON.parse(res.body).message).toMatch(/넘기지 못했습니다/u);
    expect(res.body).not.toContain(ACCESS_TOKEN);
    expect(r.logs.some((l) => /finish 500 step=result error=EPIPE failures=1\/3/u.test(l))).toBe(true);
    expect((await r.page()).status).toBe(200);
    expectCleanLogs(r);
    r.abort.abort();
    expect(await r.run).toBe(3);
  });

  it("a failed subscription does not fail the connection", async () => {
    mock.on(`POST /${WABA}/subscribed_apps`, { status: 500, json: { error: { message: "An unknown error occurred", code: 1 } } });
    const r = await start();
    const res = await r.finish({ code: CODE, waba_id: WABA, phone_number_id: PHONE_ID });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, subscribed: false });
    expect(await r.run).toBe(0);
    expect(r.result()).toContain(`WA_PHONE_NUMBER_ID=${PHONE_ID}\n`);
    expect((await connectedEvents()).map((e) => e.kind)).toEqual(["connected"]);
    expect(r.logs.some((l) => /subscribed=no graph=HTTP\/500 code=1/u.test(l))).toBe(true);
    expect(r.logs.some((l) => l.includes("sudo g9crm wa subscribe"))).toBe(true);
  });

  it("stops with exit 3 at the time limit or on a signal; a finish already running is waited for", async () => {
    const t = await start({ timeoutMs: 200 });
    expect(await t.run).toBe(3);
    expect(t.logs.some((l) => l.includes("시간이 다 됐습니다"))).toBe(true);
    await expect(call(t.port, "GET", `/connect/${t.link}`)).rejects.toThrow();

    const s = await start();
    s.abort.abort();
    expect(await s.run).toBe(3);
    expect(s.result()).toBe("");

    mock.on("GET /oauth/access_token", { json: { access_token: ACCESS_TOKEN }, delayMs: 300 });
    const w = await start();
    const pending = w.finish({ code: CODE });
    await new Promise((ok) => setTimeout(ok, 100));
    w.abort.abort();
    expect((await pending).status).toBe(200);
    expect(await w.run).toBe(0);
    expect(w.result()).toContain(`WA_ACCESS_TOKEN=${ACCESS_TOKEN}\n`);
    expect(w.logs.some((l) => l.includes("기다립니다"))).toBe(true);
    expectCleanLogs(w);
  });
});

type PwModule = { chromium: { launch(o: Record<string, unknown>): Promise<any> } };
async function loadPlaywright(): Promise<{ pw: PwModule; executablePath?: string } | null> {
  const candidates = [process.env.CRM_TEST_PLAYWRIGHT, "playwright-core", "/opt/node-tools/node_modules/playwright-core/index.mjs"].filter((x): x is string => !!x);
  let pw: PwModule | null = null;
  for (const c of candidates) {
    try {
      pw = (await import(c.startsWith("/") ? pathToFileURL(c).href : c)) as PwModule;
      break;
    } catch {
      /* try the next one */
    }
  }
  if (!pw) return null;
  const explicit = process.env.G9_CHROMIUM_PATH ?? process.env.CRM_TEST_CHROMIUM;
  if (explicit && existsSync(explicit)) return { pw, executablePath: explicit };
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? "/opt/pw-browsers";
  const found = existsSync(root)
    ? readdirSync(root)
        .filter((d) => /^chromium-\d+$/.test(d))
        .map((d) => `${root}/${d}/chrome-linux/chrome`)
        .find((p) => existsSync(p))
    : undefined;
  if (found) return { pw, executablePath: found };
  try {
    const b = await pw.chromium.launch({ headless: true });
    await b.close();
    return { pw };
  } catch {
    return null;
  }
}
const PW = await loadPlaywright();

describe.skipIf(!PW)("the connect page in Chromium", () => {
  let browser: any;
  beforeAll(async () => {
    browser = await PW!.pw.chromium.launch({ headless: true, ...(PW!.executablePath ? { executablePath: PW!.executablePath } : {}) });
  });
  afterAll(async () => {
    await browser?.close();
  });

  async function open(r: Running, routes: (page: any) => Promise<void>) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("console", (m: any) => {
      if (m.type() === "error") problems.push(`${m.text()} @ ${m.location()?.url ?? ""}`);
    });
    page.on("pageerror", (e: Error) => problems.push(e.message));
    // the public origin is routed to the loopback server (request headers, Origin included, pass through unchanged)
    await page.route(`${PUBLIC}/**`, async (route: any) => {
      const u = new URL(route.request().url());
      const response = await route.fetch({ url: `http://127.0.0.1:${r.port}${u.pathname}${u.search}` });
      await route.fulfill({ response });
    });
    await routes(page);
    return { context, page, problems };
  }

  it("renders with the SDK blocked: the start button stays off, the page says so, no other console error", async () => {
    const r = await start();
    const { context, page, problems } = await open(r, async (p) => {
      await p.route("https://connect.facebook.net/**", (route: any) => route.abort());
    });
    try {
      await page.goto(`${PUBLIC}/connect/${r.link}`);
      expect(await page.title()).toBe(CONNECT_PAGE_TITLE);
      await page.waitForFunction(() => /불러오지 못했습니다/.test(document.getElementById("status")!.textContent ?? ""));
      expect(await page.locator("#start").count()).toBe(1);
      expect(await page.locator("#start").isDisabled()).toBe(true);
      expect(await page.locator("#start").textContent()).toBe("연결 시작");
      expect(problems.filter((p) => !p.includes("connect.facebook.net"))).toEqual([]);
    } finally {
      await context.close();
    }
    r.abort.abort();
    expect(await r.run).toBe(3);
  });

  it("runs the whole flow with a stub SDK: Meta's session message picks the account, the code is posted, 연결됨 is shown", async () => {
    mock.on("GET /debug_token", { json: { data: { is_valid: true, granular_scopes: [{ scope: "whatsapp_business_management", target_ids: [OTHER_WABA, WABA] }] } } });
    const r = await start();
    // the stub login: Meta's frame posts the session, then a same-origin forgery (it would win if it were accepted:
    // OTHER_WABA is granted too, but has no numbers), then the code
    const sdk = `
      window.FB = {
        init: function (o) { window.__fbInit = o; },
        login: function (cb, opts) {
          window.__fbLogin = opts;
          var f = document.createElement("iframe");
          f.src = "https://www.facebook.com/es-session-stub";
          f.addEventListener("load", function () {
            setTimeout(function () {
              window.postMessage(JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "FINISH", data: { waba_id: "${OTHER_WABA}", phone_number_id: "${OTHER_PHONE_ID}" } }), "*");
              setTimeout(function () { cb({ status: "connected", authResponse: { code: "${CODE}" } }); }, 50);
            }, 30);
          });
          document.body.appendChild(f);
        }
      };
      window.fbAsyncInit();`;
    const frame = `<!doctype html><script>parent.postMessage(JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", data: { waba_id: "${WABA}", phone_number_id: "${PHONE_ID}" } }), "*");</script>`;
    const { context, page, problems } = await open(r, async (p) => {
      await p.route(FB_SDK_URL, (route: any) => route.fulfill({ status: 200, contentType: "application/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: sdk }));
      await p.route("https://www.facebook.com/**", (route: any) => route.fulfill({ status: 200, contentType: "text/html", body: frame }));
    });
    try {
      await page.goto(`${PUBLIC}/connect/${r.link}`);
      await page.waitForFunction(() => !(document.getElementById("start") as HTMLButtonElement).disabled);
      expect(await page.evaluate(() => (window as any).__fbInit)).toEqual({ appId: APP_ID, autoLogAppEvents: true, xfbml: false, version: "v24.0" });
      await page.click("#start");
      await page.waitForFunction(() => /연결됨/.test(document.getElementById("status")!.textContent ?? ""), null, { timeout: 10_000 });
      expect(await page.locator("#status").textContent()).toBe("연결됨 — 번호 끝 1234 · Test Motors Export");
      expect(await page.evaluate(() => (window as any).__fbLogin)).toEqual({
        config_id: CONFIG_ID,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
      });
      expect(await page.locator("#start").isHidden()).toBe(true);
      expect(problems).toEqual([]);
    } finally {
      await context.close();
    }
    expect(await r.run).toBe(0);
    expect(r.result()).toBe(`WA_WABA_ID=${WABA}\nWA_PHONE_NUMBER_ID=${PHONE_ID}\nWA_ACCESS_TOKEN=${ACCESS_TOKEN}\n`);
    expect((await connectedEvents())[0]!.data).toEqual({ event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", platform_type: "CLOUD_API" });
    expectCleanLogs(r);
  });

  it("shows Meta's CANCEL step and ERROR text as plain text, and a login without a code posts nothing", async () => {
    const r = await start();
    const evil = '<img src=x id=pwned onerror="document.title=1">';
    const sdk = `
      var n = 0;
      window.FB = {
        init: function () {},
        login: function (cb) {
          n += 1;
          var f = document.createElement("iframe");
          f.src = "https://www.facebook.com/es-" + (n === 1 ? "cancel" : "error");
          f.addEventListener("load", function () { setTimeout(function () { cb({ status: "unknown", authResponse: null }); }, 50); });
          document.body.appendChild(f);
        }
      };
      window.fbAsyncInit();`;
    const frames: Record<string, string> = {
      cancel: JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "CANCEL", data: { current_step: "PHONE_NUMBER_SETUP" } }),
      error: JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "ERROR", data: { error_message: evil, error_id: "1" } }),
    };
    const { context, page, problems } = await open(r, async (p) => {
      await p.route(FB_SDK_URL, (route: any) => route.fulfill({ status: 200, contentType: "application/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: sdk }));
      await p.route("https://www.facebook.com/**", (route: any) => {
        const kind = new URL(route.request().url()).pathname.replace("/es-", "");
        return route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><script>parent.postMessage(${JSON.stringify(frames[kind])}, "*");</script>` });
      });
    });
    try {
      await page.goto(`${PUBLIC}/connect/${r.link}`);
      await page.waitForFunction(() => !(document.getElementById("start") as HTMLButtonElement).disabled);
      await page.click("#start");
      await page.waitForFunction(() => /취소/.test(document.getElementById("status")!.textContent ?? ""));
      expect(await page.locator("#status").textContent()).toBe("연결을 취소했습니다 (단계: PHONE_NUMBER_SETUP).");
      await page.waitForFunction(() => !(document.getElementById("start") as HTMLButtonElement).disabled);
      await page.click("#start");
      await page.waitForFunction(() => /오류/.test(document.getElementById("status")!.textContent ?? ""));
      await page.waitForFunction(() => !(document.getElementById("start") as HTMLButtonElement).disabled);
      expect(await page.locator("#detail").textContent()).toBe(evil);
      expect(await page.locator("#pwned").count()).toBe(0);
      expect(await page.title()).toBe(CONNECT_PAGE_TITLE);
      expect(problems).toEqual([]);
    } finally {
      await context.close();
    }
    expect(mock.requests).toHaveLength(0);
    expect(r.logs.some((l) => l.includes("/finish"))).toBe(false);
    r.abort.abort();
    expect(await r.run).toBe(3);
  });

  it("shows a failure and lets the user try again", async () => {
    mock.on("GET /oauth/access_token", (q) => (q.query.get("code") === CODE ? { status: 400, json: { error: { message: "This authorization code has been used.", code: 100, error_subcode: 36009 } } } : { json: { access_token: ACCESS_TOKEN } }));
    const r = await start();
    const sdk = `
      var n = 0;
      window.FB = {
        init: function () {},
        login: function (cb) { n += 1; var code = n === 1 ? "${CODE}" : "${CODE2}"; setTimeout(function () { cb({ authResponse: { code: code } }); }, 20); }
      };
      window.fbAsyncInit();`;
    const { context, page, problems } = await open(r, async (p) => {
      await p.route(FB_SDK_URL, (route: any) => route.fulfill({ status: 200, contentType: "application/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: sdk }));
    });
    try {
      await page.goto(`${PUBLIC}/connect/${r.link}`);
      await page.waitForFunction(() => !(document.getElementById("start") as HTMLButtonElement).disabled);
      await page.click("#start");
      await page.waitForFunction(() => /바꾸지 못했습니다/.test(document.getElementById("status")!.textContent ?? ""), null, { timeout: 10_000 });
      expect(await page.locator("#detail").textContent()).toContain("다시 누르면");
      await page.waitForFunction(() => !(document.getElementById("start") as HTMLButtonElement).disabled);
      await page.click("#start");
      await page.waitForFunction(() => /연결됨/.test(document.getElementById("status")!.textContent ?? ""), null, { timeout: 10_000 });
      // the 502 of the first try is the only console error (the browser logs failed fetches)
      expect(problems.filter((p) => !/502/.test(p))).toEqual([]);
    } finally {
      await context.close();
    }
    expect(await r.run).toBe(0);
  });
});
