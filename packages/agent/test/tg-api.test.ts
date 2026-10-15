/**
 * telegram/bot-api.ts against the loopback Bot API mock (helpers/tg-api-mock.ts): what each call sends (POST JSON to
 * /bot<token>/<method>, the download GET /file/bot<token>/<path>), how replies and errors map, and that the token - which
 * sits in the URL path - never reaches an error's message, String, JSON, inspect output or stack. Also
 * GcsClient.putBytes, where the worker stores attachments. Made-up tokens, ids and paths only.
 */
import { inspect } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GcsClient, metadataTokenProvider } from "../src/cloud/gcs.js";
import {
  networkCauseCodes,
  redactTg,
  TG_ALLOWED_UPDATES,
  TG_FILE_MAX_BYTES,
  TG_MAX_CONNECTIONS,
  TG_MAX_RESPONSE_BYTES,
  TG_RETRY_DELAYS_MS,
  TG_RETRY_SAFE,
  TgApiError,
  TgBotApi,
} from "../src/telegram/bot-api.js";
import { DEFAULT_TG_API_BASE, tgApiBaseFromEnv } from "../src/telegram/config.js";
import { Secret } from "../src/whatsapp/config.js";
import { startGcsMock, type GcsMock } from "./helpers/gcs-mock.js";
import { BOT_ID, BOT_USERNAME, businessConnectionObject, CONNECTION_ID, OWNER, TG_SECRET, TG_TOKEN } from "./helpers/tg.js";
import { fail, ok, startTgApiMock, type TgApiMock } from "./helpers/tg-api-mock.js";

const TOKEN_TAIL = TG_TOKEN.slice(TG_TOKEN.indexOf(":") + 1);
const FILE_ID = "test-file-id-doc-0001-not-real";
const FILE_PATH = "documents/file_7.pdf";
const WEBHOOK_URL = "https://crm.example.test/webhooks/telegram";

let mock: TgApiMock;
beforeAll(async () => {
  mock = await startTgApiMock({ token: TG_TOKEN });
});
afterAll(async () => {
  await mock.close();
});
beforeEach(() => {
  mock.requests.length = 0;
});

const api = (o: { token?: string; timeoutMs?: number; downloadTimeoutMs?: number; fetchImpl?: typeof fetch; base?: string } = {}) =>
  new TgBotApi({ base: o.base ?? mock.base, token: new Secret(o.token ?? TG_TOKEN), timeoutMs: o.timeoutMs, downloadTimeoutMs: o.downloadTimeoutMs, fetchImpl: o.fetchImpl });

/** The rejection, checked to be a TgApiError that shows no token, no token tail, no base URL and none of `extra`. */
async function failure(p: Promise<unknown>, extra: readonly string[] = []): Promise<TgApiError> {
  const err = await p.then(
    () => {
      throw new Error("expected a TgApiError");
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(TgApiError);
  const shown = [String(err), (err as Error).message, JSON.stringify(err), inspect(err), (err as Error).stack ?? ""].join("\n");
  for (const s of [TG_TOKEN, TOKEN_TAIL, mock.base, "api.telegram.org", `/bot${BOT_ID}`, ...extra]) expect(shown).not.toContain(s);
  expect((err as Error).message.length).toBeLessThanOrEqual(200);
  return err as TgApiError;
}

/** Nothing recorded by the mock - headers, bodies, routes - carries the token: only the separately kept path part. */
function tokenOnlyInPath(): void {
  expect(mock.requests.length).toBeGreaterThan(0);
  for (const r of mock.requests) {
    expect(r.token).toBe(TG_TOKEN);
    expect(JSON.stringify({ route: r.route, headers: r.headers, body: r.body })).not.toContain(TOKEN_TAIL);
  }
}

describe("Bot API base and token", () => {
  it("defaults to api.telegram.org; TG_API_BASE takes https, or http on loopback only", () => {
    expect(new TgBotApi({ token: new Secret(TG_TOKEN) }).base).toBe(DEFAULT_TG_API_BASE);
    expect(tgApiBaseFromEnv({})).toBe("https://api.telegram.org");
    expect(tgApiBaseFromEnv({ TG_API_BASE: "http://127.0.0.1:9/" })).toBe("http://127.0.0.1:9");
    expect(api({ base: "https://tg-proxy.example.test/prefix/" }).base).toBe("https://tg-proxy.example.test/prefix");
    for (const base of ["http://api.telegram.org", "ftp://127.0.0.1", "https://u:p@api.telegram.org", "https://api.telegram.org/?a=1", "https://api.telegram.org/#x", "not a url", "http://10.0.0.1"]) {
      expect(() => api({ base }), base).toThrow(TgApiError);
      expect(() => tgApiBaseFromEnv({ TG_API_BASE: base }), base).toThrow(/TG_API_BASE/);
    }
  });

  it("refuses a token that is not @BotFather's shape before any request, and never prints the token it holds", () => {
    for (const bad of ["123456", "123456:short", "abc:TEST-not-real-0000000000000000000000000", "123456:TEST/not-real-0000000000000000000000000", `${TG_TOKEN}?x=1`]) {
      let err: unknown = null;
      try {
        api({ token: bad });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(TgApiError);
      expect((err as TgApiError).kind).toBe("INPUT");
      expect((err as Error).message).not.toContain(bad);
    }
    const client = api();
    for (const shown of [String(client), JSON.stringify(client), inspect(client, { depth: 5 })]) expect(shown).not.toContain(TOKEN_TAIL);
    expect(mock.requests).toHaveLength(0);
  });
});

describe("Bot API calls", () => {
  it("getMe and getWebhookInfo: POST JSON to /bot<token>/<method>; unknown fields are dropped; the token is only in the path", async () => {
    mock.on("getMe", ok({ id: BOT_ID, is_bot: true, first_name: "G9 CRM Test", username: BOT_USERNAME, can_connect_to_business: true, has_main_web_app: false }));
    mock.on("getWebhookInfo", ok({ url: WEBHOOK_URL, has_custom_certificate: false, pending_update_count: 3, last_error_date: 1760500000, last_error_message: "Wrong response from the webhook: 503 Service Unavailable", max_connections: 4, allowed_updates: [...TG_ALLOWED_UPDATES], ip_address: "203.0.113.7" }));
    const me = await api().getMe();
    expect(me).toEqual({ id: BOT_ID, is_bot: true, first_name: "G9 CRM Test", username: BOT_USERNAME, can_connect_to_business: true });
    const info = await api().getWebhookInfo();
    expect(info).toMatchObject({ url: WEBHOOK_URL, pending_update_count: 3, last_error_message: expect.stringContaining("503"), max_connections: 4 });
    expect(mock.requests.map((r) => [r.http, r.route, r.json])).toEqual([
      ["POST", "getMe", {}],
      ["POST", "getWebhookInfo", {}],
    ]);
    expect(mock.requests[0]!.headers["content-type"]).toBe("application/json");
    tokenOnlyInPath();
  });

  it("setWebhook sends the url, the secret, the four business updates and 4 connections, never dropping pending updates", async () => {
    mock.on("setWebhook", ok(true));
    expect(await api().setWebhook({ url: WEBHOOK_URL, secret_token: new Secret(TG_SECRET) })).toBe(true);
    expect(mock.requests[0]!.json).toEqual({
      url: WEBHOOK_URL,
      secret_token: TG_SECRET,
      allowed_updates: ["business_connection", "business_message", "edited_business_message", "deleted_business_messages"],
      max_connections: TG_MAX_CONNECTIONS,
      drop_pending_updates: false,
    });
    expect(TG_MAX_CONNECTIONS).toBe(4);
    // bad inputs never reach Telegram, and the secret is not in the error
    for (const bad of [{ url: "http://crm.example.test/webhooks/telegram" }, { url: "not a url" }, { url: WEBHOOK_URL, secret: "short" }, { url: WEBHOOK_URL, max: 0 }]) {
      const e = await failure(api().setWebhook({ url: bad.url, secret_token: new Secret(bad.secret ?? TG_SECRET), ...(bad.max !== undefined ? { max_connections: bad.max } : {}) }), [TG_SECRET]);
      expect(e.kind).toBe("INPUT");
    }
    expect(mock.requests).toHaveLength(1);
    // Telegram refusing it: the secret it might echo is removed too
    mock.on("setWebhook", (r) => fail(400, `Bad Request: bad webhook: secret ${String((r.json as { secret_token?: string }).secret_token)} refused`));
    const e = await failure(api().setWebhook({ url: WEBHOOK_URL, secret_token: new Secret(TG_SECRET) }), [TG_SECRET]);
    expect(e).toMatchObject({ kind: "INPUT", status: 400, code: 400 });
    expect(e.message).toContain("bad webhook");
  });

  it("deleteWebhook keeps pending updates; getBusinessConnection and getFile send their id and parse the reply", async () => {
    mock.on("deleteWebhook", ok(true));
    expect(await api().deleteWebhook()).toBe(true);
    expect(mock.requests[0]!.json).toEqual({ drop_pending_updates: false });

    mock.on("getBusinessConnection", ok({ ...businessConnectionObject({ rights: { can_reply: true, can_manage_stories: true, can_brand_new_right: true } }), extra_field: 1 }));
    const conn = await api().getBusinessConnection(CONNECTION_ID);
    expect(conn).toMatchObject({ id: CONNECTION_ID, user: { id: OWNER.id, first_name: OWNER.first_name }, user_chat_id: OWNER.id, is_enabled: true });
    expect(conn.rights).toEqual({ can_reply: true, can_manage_stories: true, can_brand_new_right: true });
    expect(conn).not.toHaveProperty("extra_field");
    expect(mock.requests[1]!.json).toEqual({ business_connection_id: CONNECTION_ID });

    mock.on("getFile", ok({ file_id: FILE_ID, file_unique_id: "test-uniq-doc-0001", file_size: 5, file_path: FILE_PATH }));
    expect(await api().getFile(FILE_ID)).toEqual({ file_id: FILE_ID, file_unique_id: "test-uniq-doc-0001", file_size: 5, file_path: FILE_PATH });
    expect(mock.requests[2]!.json).toEqual({ file_id: FILE_ID });
    tokenOnlyInPath();
    // ids that cannot be Telegram's are refused before any request
    const before = mock.requests.length;
    expect((await failure(api().getFile(""))).kind).toBe("INPUT");
    expect((await failure(api().getBusinessConnection("has space"))).kind).toBe("INPUT");
    expect(mock.requests).toHaveLength(before);
  });

  it("maps Telegram's errors to kinds: 401/404 AUTH, 429 RATE with retry_after, 400 INPUT, 409 CONFLICT, 5xx SERVER", async () => {
    const wrongToken = await failure(api({ token: "654321:TEST-not-real-1111111111111111111111111" }).getMe(), ["TEST-not-real-1111111111111111111111111"]);
    expect(wrongToken).toMatchObject({ kind: "AUTH", status: 401, code: 401, retryAfter: null });
    mock.on("getWebhookInfo", fail(404, "Not Found"));
    expect(await failure(api().getWebhookInfo())).toMatchObject({ kind: "AUTH", status: 404 });
    mock.on("getWebhookInfo", fail(429, "Too Many Requests: retry after 17", 17));
    expect(await failure(api().getWebhookInfo())).toMatchObject({ kind: "RATE", status: 429, code: 429, retryAfter: 17 });
    mock.on("getWebhookInfo", fail(400, "Bad Request: something odd"));
    expect(await failure(api().getWebhookInfo())).toMatchObject({ kind: "INPUT", code: 400 });
    mock.on("getWebhookInfo", fail(409, "Conflict: can't use getUpdates method while webhook is active"));
    expect(await failure(api().getWebhookInfo())).toMatchObject({ kind: "CONFLICT", code: 409 });
    mock.on("getWebhookInfo", fail(502, "Bad Gateway"));
    expect(await failure(api().getWebhookInfo())).toMatchObject({ kind: "SERVER", status: 502 });
    mock.on("getWebhookInfo", { status: 503, text: "<html>Service Unavailable</html>" });
    expect(await failure(api().getWebhookInfo())).toMatchObject({ kind: "SERVER", status: 503, code: null });
    // replies that are not the Bot API's shape
    mock.on("getWebhookInfo", { text: "<html>not json</html>" });
    expect((await failure(api().getWebhookInfo())).kind).toBe("PROTOCOL");
    mock.on("getWebhookInfo", { json: { ok: true } });
    expect((await failure(api().getWebhookInfo())).kind).toBe("PROTOCOL");
    mock.on("getWebhookInfo", ok({ url: 7 }));
    expect((await failure(api().getWebhookInfo())).kind).toBe("PROTOCOL");
    mock.on("getMe", ok({ id: BOT_ID, is_bot: true }));
    expect((await failure(api().getMe())).kind).toBe("PROTOCOL");
  });

  it("never puts the token, a URL or the call's values into an error, even when Telegram echoes them", async () => {
    const echo = (r: { token: string; json: unknown }) =>
      fail(400, `Bad Request: token ${r.token} tail ${r.token.split(":")[1]} at https://api.telegram.org/bot${r.token}/getFile and api.telegram.org/file/bot${r.token}/${FILE_PATH} for ${JSON.stringify(r.json)}`);
    mock.on("getFile", echo);
    mock.on("getBusinessConnection", echo);
    const a = await failure(api().getFile(FILE_ID), [FILE_ID]);
    expect(a.message).toContain("[…]");
    await failure(api().getBusinessConnection(CONNECTION_ID), [CONNECTION_ID]);
    // the redactor alone: any token, any URL, long runs; one line, 200 characters at most
    expect(redactTg(`a 999999:${"x".repeat(35)} b https://example.test/p?q=1 c\n\nd ${"z".repeat(40)}`)).toBe("a […] b [url] c d […]");
    expect(redactTg("y".repeat(500))).toBe("[…]");
    expect(Array.from(redactTg("가 ".repeat(300))).length).toBeLessThanOrEqual(200);
  });

  it("times out, reports unreachable hosts by class name and error code only, and asks fetch not to follow redirects", async () => {
    mock.on("getMe", { delayMs: 400, ...ok({ id: BOT_ID, is_bot: true, username: BOT_USERNAME }) });
    const t = await failure(api({ timeoutMs: 60 }).getMe());
    expect(t.kind).toBe("NETWORK");
    expect(t.message).toMatch(/응답 없음/);
    const closed = await startTgApiMock();
    const base = closed.base;
    await closed.close();
    const n = await failure(api({ base }).getMe(), [base, "127.0.0.1", "fetch failed"]);
    expect(n).toMatchObject({ kind: "NETWORK", status: 0 });
    expect(n.message).toBe("Telegram Bot API 에 닿지 못했습니다(getMe · TypeError · ECONNREFUSED)");

    const inits: RequestInit[] = [];
    const urls: string[] = [];
    const fetchImpl = (async (url: string, i: RequestInit) => {
      urls.push(url);
      inits.push(i);
      throw new TypeError(`fetch failed: redirect mode is set to error (${url})`);
    }) as unknown as typeof fetch;
    const viaRedirect = new TgBotApi({ base: "https://tg.example.test", token: new Secret(TG_TOKEN), fetchImpl });
    expect((await failure(viaRedirect.getMe(), ["tg.example.test"])).kind).toBe("NETWORK");
    expect((await failure(viaRedirect.downloadFile(FILE_PATH), ["tg.example.test", FILE_PATH])).kind).toBe("NETWORK");
    expect(inits.map((i) => i.redirect)).toEqual(["error", "error"]);
    expect(urls).toEqual([`https://tg.example.test/bot${TG_TOKEN}/getMe`, `https://tg.example.test/file/bot${TG_TOKEN}/${FILE_PATH}`]);
  });

  it("caps a JSON reply at 1 MiB, by its Content-Length and by the running total", async () => {
    mock.on("getWebhookInfo", ok({ url: "", pending_update_count: 0, pad: "x".repeat(TG_MAX_RESPONSE_BYTES) }));
    expect(await failure(api().getWebhookInfo())).toMatchObject({ kind: "TOO_LARGE", status: 200 });
    mock.on("getWebhookInfo", { ...ok({ url: "", pending_update_count: 0, pad: "x".repeat(TG_MAX_RESPONSE_BYTES) }), noLength: true });
    expect((await failure(api().getWebhookInfo())).kind).toBe("TOO_LARGE");
    // a stream with no end: reading stops right after the cap and the stream is cancelled
    let pulled = 0;
    let cancelled = false;
    const chunk = new Uint8Array(64 * 1024).fill(0x20);
    const fetchImpl = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(ctl) {
            pulled++;
            ctl.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;
    expect((await failure(new TgBotApi({ base: "https://tg.example.test", token: new Secret(TG_TOKEN), fetchImpl }).getMe())).kind).toBe("TOO_LARGE");
    expect(cancelled).toBe(true);
    expect(pulled * chunk.length).toBeLessThan(TG_MAX_RESPONSE_BYTES + 4 * chunk.length);
  });
});

describe("Bot API file downloads", () => {
  it("GETs /file/bot<token>/<file_path> and returns the bytes; the token stays in the path", async () => {
    const bytes = Buffer.from("%PDF-1.7 test document bytes", "latin1");
    mock.on(`file:${FILE_PATH}`, { bytes });
    const got = await api().downloadFile(FILE_PATH);
    expect(got).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(got).equals(bytes)).toBe(true);
    expect(mock.requests.map((r) => [r.http, r.route, r.body])).toEqual([["GET", `file:${FILE_PATH}`, ""]]);
    tokenOnlyInPath();
    expect(TG_FILE_MAX_BYTES).toBe(20 * 1024 * 1024);
  });

  it("refuses more than the cap - declared or counted while reading - as TOO_LARGE, and an odd file_path before any request", async () => {
    const big = Buffer.alloc(300_000, 0x41);
    mock.on(`file:${FILE_PATH}`, { bytes: big });
    expect(Buffer.from(await api().downloadFile(FILE_PATH, big.length)).length).toBe(big.length);
    expect(await failure(api().downloadFile(FILE_PATH, big.length - 1), [FILE_PATH])).toMatchObject({ kind: "TOO_LARGE", status: 200 });
    mock.on(`file:${FILE_PATH}`, { bytes: big, noLength: true });
    expect((await failure(api().downloadFile(FILE_PATH, 100_000), [FILE_PATH])).kind).toBe("TOO_LARGE");
    // gone (the path lives an hour: getFile again) and a server error
    mock.on(`file:${FILE_PATH}`, fail(404, "Not Found"));
    expect(await failure(api().downloadFile(FILE_PATH), [FILE_PATH])).toMatchObject({ kind: "INPUT", status: 404 });
    mock.on(`file:${FILE_PATH}`, { status: 500, text: "oops" });
    expect((await failure(api().downloadFile(FILE_PATH), [FILE_PATH])).kind).toBe("SERVER");
    const before = mock.requests.length;
    for (const bad of ["../bot/getMe", "documents/../x", "/etc/passwd", "documents/file 1.pdf", "documents/file_1.pdf?x=1", "a/b/c/d/e/f/g", ""]) {
      expect((await failure(api().downloadFile(bad))).kind, bad).toBe("PROTOCOL");
    }
    expect(mock.requests).toHaveLength(before);
  });

  it("times out a slow download", async () => {
    mock.on(`file:${FILE_PATH}`, { delayMs: 400, bytes: Buffer.from("late") });
    const e = await failure(api({ downloadTimeoutMs: 60 }).downloadFile(FILE_PATH), [FILE_PATH]);
    expect(e.kind).toBe("NETWORK");
  });
});

describe("a call with no answer (kit 0.9.1): the error codes under it, and the repeats of the token commands", () => {
  const BOT = { id: BOT_ID, is_bot: true, username: BOT_USERNAME };
  /** What Node's fetch throws when every address of the host failed: one error per address under an AggregateError. */
  const everyAddressFailed = () =>
    new TypeError("fetch failed", {
      cause: Object.assign(
        new AggregateError(
          [
            Object.assign(new Error("connect ETIMEDOUT 149.154.167.220:443"), { code: "ETIMEDOUT" }),
            Object.assign(new Error("connect ENETUNREACH 2001:67c:4e8:f004::9:443"), { code: "ENETUNREACH" }),
          ],
          `connect to https://api.telegram.org/bot${TG_TOKEN}/getMe failed`,
        ),
        { code: "ETIMEDOUT" },
      ),
    });
  /** fetch that plays `steps` in order: throw (no answer), answer {ok, result}, an HTTP status, or wait for the abort. */
  const scripted = (steps: Array<"none" | "ok" | "hang" | number>) => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push(url.slice(url.lastIndexOf("/") + 1));
      const step = steps[Math.min(calls.length - 1, steps.length - 1)];
      if (step === "none") throw everyAddressFailed();
      if (step === "ok") return new Response(JSON.stringify({ ok: true, result: calls.at(-1) === "getMe" ? BOT : true }), { status: 200 });
      if (step === "hang") {
        return new Promise<Response>((_, reject) =>
          init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))),
        );
      }
      return new Response(JSON.stringify({ ok: false, error_code: step, description: "Unauthorized" }), { status: step });
    }) as unknown as typeof fetch;
    return { fetchImpl, calls };
  };
  const client = (fetchImpl: typeof fetch, retryDelaysMs?: readonly number[], timeoutMs?: number) =>
    new TgBotApi({ base: DEFAULT_TG_API_BASE, token: new Secret(TG_TOKEN), fetchImpl, ...(retryDelaysMs ? { retryDelaysMs } : {}), ...(timeoutMs ? { timeoutMs } : {}) });
  const HIDDEN = ["149.154.167.220", "2001:67c", "fetch failed", "connect "];

  it("names the codes under the failure - one per address tried - and never fetch's text, an address or the token", async () => {
    const { fetchImpl } = scripted(["none"]);
    const e = await failure(client(fetchImpl).getMe(), HIDDEN);
    expect(e).toMatchObject({ kind: "NETWORK", status: 0 });
    expect(e.message).toBe("Telegram Bot API 에 닿지 못했습니다(getMe · TypeError · ETIMEDOUT/ENETUNREACH)");
    const d = await failure(client(fetchImpl).downloadFile(FILE_PATH), [...HIDDEN, FILE_PATH]);
    expect(d.message).toBe("Telegram 파일 서버에 닿지 못했습니다(TypeError · ETIMEDOUT/ENETUNREACH)");
    // the helper alone: the cause's code, an AggregateError's, one level deeper when the cause has none; codes only
    const typeErr = (cause: unknown) => new TypeError("fetch failed", { cause });
    const coded = (code: unknown, more: object = {}) => Object.assign(new Error("x 10.1.2.3:443"), { code, ...more });
    expect(networkCauseCodes(typeErr(coded("ENOTFOUND")))).toBe("ENOTFOUND");
    expect(networkCauseCodes(typeErr(coded(undefined, { cause: coded("ECONNRESET") })))).toBe("ECONNRESET");
    expect(networkCauseCodes(typeErr(Object.assign(new AggregateError([coded("ETIMEDOUT"), coded("ETIMEDOUT"), coded("EHOSTUNREACH")]), { code: "ETIMEDOUT" })))).toBe("ETIMEDOUT/EHOSTUNREACH");
    expect(networkCauseCodes(typeErr(new AggregateError(["A", "B", "C", "D"].map((c) => coded(`E${c}X`)))))).toBe("EAX/EBX/ECX");
    for (const junk of ["econnreset", "E", `E${"X".repeat(45)}`, "ETIMEDOUT 1.2.3.4", 110, null]) expect(networkCauseCodes(typeErr(coded(junk))), String(junk)).toBe("");
    expect(networkCauseCodes(new TypeError("fetch failed"))).toBe("");
    expect(networkCauseCodes("not an error")).toBe("");
  });

  it("repeats a call that got no answer after each wait, and says how many tries it took when none answered", async () => {
    const twice = scripted(["none", "none", "ok"]);
    expect(await client(twice.fetchImpl, [5, 5]).getMe()).toMatchObject({ id: BOT_ID });
    expect(twice.calls).toEqual(["getMe", "getMe", "getMe"]);
    const never = scripted(["none"]);
    const t0 = Date.now();
    const e = await failure(client(never.fetchImpl, [20, 40]).getMe(), HIDDEN);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(55);
    expect(never.calls).toHaveLength(3);
    expect(e.message).toBe("Telegram Bot API 에 닿지 못했습니다(getMe · TypeError · ETIMEDOUT/ENETUNREACH · 3번 시도)");
    // every call of this client may be repeated: each reads, or sets the same value again
    expect([...TG_RETRY_SAFE].sort()).toEqual(["deleteWebhook", "getBusinessConnection", "getFile", "getMe", "getWebhookInfo", "setWebhook"]);
    expect(TG_RETRY_SAFE.has("sendMessage")).toBe(false);
    expect(TG_RETRY_DELAYS_MS).toEqual([1_500, 3_000]);
    for (const [name, call] of [
      ["getWebhookInfo", (a: TgBotApi) => a.getWebhookInfo()],
      ["setWebhook", (a: TgBotApi) => a.setWebhook({ url: WEBHOOK_URL, secret_token: new Secret(TG_SECRET) })],
      ["deleteWebhook", (a: TgBotApi) => a.deleteWebhook()],
    ] as const) {
      const once = scripted(["none", "ok"]);
      await call(client(once.fetchImpl, [1])).catch(() => undefined);
      expect(once.calls, name).toEqual([name, name]);
    }
    // without retryDelaysMs (the worker, which has its own backoff) a call is made once
    const single = scripted(["none", "ok"]);
    await failure(client(single.fetchImpl).getMe(), HIDDEN);
    expect(single.calls).toHaveLength(1);
  });

  it("does not repeat a timeout, an HTTP error, Telegram's refusal or a download", async () => {
    const hang = scripted(["hang", "ok"]);
    expect((await failure(client(hang.fetchImpl, [1, 1], 30).getMe())).message).toBe("Telegram Bot API 응답 없음(getMe · 0초)");
    expect(hang.calls).toHaveLength(1);
    const bad = scripted([502, "ok"]);
    expect((await failure(client(bad.fetchImpl, [1, 1]).getMe())).kind).toBe("SERVER");
    expect(bad.calls).toHaveLength(1);
    const refused = scripted([401, "ok"]);
    expect((await failure(client(refused.fetchImpl, [1, 1]).getMe())).kind).toBe("AUTH");
    expect(refused.calls).toHaveLength(1);
    const file = scripted(["none", "ok"]);
    await failure(client(file.fetchImpl, [1, 1]).downloadFile(FILE_PATH), [...HIDDEN, FILE_PATH]);
    expect(file.calls).toHaveLength(1);
  });

  it("through a real socket: a connection closed with no answer is made again, and the token stays in the path", async () => {
    let n = 0;
    mock.on("getMe", () => (++n === 1 ? { drop: true } : ok(BOT)));
    const real = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN), retryDelaysMs: [5] });
    expect(await real.getMe()).toMatchObject({ id: BOT_ID });
    expect(mock.requests.map((r) => r.route)).toEqual(["getMe", "getMe"]);
    tokenOnlyInPath();
    // once only: the code of the dropped connection, nothing else
    mock.on("getMe", { drop: true });
    const e = await failure(api().getMe(), ["127.0.0.1", "other side closed"]);
    expect(e.message).toMatch(/^Telegram Bot API 에 닿지 못했습니다\(getMe · TypeError · [A-Z][A-Z0-9_]+\)$/u);
  });
});

describe("GcsClient.putBytes (attachments into the CRM bucket)", () => {
  let gcs: GcsMock;
  beforeAll(async () => {
    gcs = await startGcsMock();
  });
  afterAll(async () => gcs.close());

  it("writes raw bytes with their content type, creates only when absent with ifGenerationMatch 0, and refuses an odd type", async () => {
    const c = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: metadataTokenProvider({ url: gcs.tokenUrl }), retryDelaysMs: [1, 1] });
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const name = "media/telegram/2026/10/test-uniq-photo-1.jpg";
    expect(await c.putBytes(name, bytes, "image/jpeg", { ifGenerationMatch: 0 })).toMatchObject({ generation: expect.any(String) });
    expect(gcs.objects.get(name)).toMatchObject({ contentType: "image/jpeg" });
    expect(Buffer.from(gcs.objects.get(name)!.body).equals(Buffer.from(bytes))).toBe(true);
    // already stored: nothing written, null
    expect(await c.putBytes(name, new Uint8Array([1, 2, 3]), "image/jpeg", { ifGenerationMatch: 0 })).toBeNull();
    expect(gcs.writes(name)).toBe(1);
    expect(await c.getBytes(name)).toEqual(bytes);
    // a retry after a 503 sends the same bytes again
    gcs.failNext = [503];
    expect(await c.putBytes("media/telegram/2026/10/test-uniq-doc-1.pdf", Buffer.from("%PDF-1.7"), "application/pdf")).not.toBeNull();
    expect(gcs.objects.get("media/telegram/2026/10/test-uniq-doc-1.pdf")!.body.toString("latin1")).toBe("%PDF-1.7");
    await expect(c.putBytes("media/x", bytes, "image/jpeg\r\nX-Evil: 1")).rejects.toThrow(RangeError);
    await expect(c.putBytes("media/x", bytes, "jpeg")).rejects.toThrow(RangeError);
    expect(gcs.calls.join("\n")).not.toContain("tok-");
  });
});
