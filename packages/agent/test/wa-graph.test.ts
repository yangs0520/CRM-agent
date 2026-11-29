/**
 * whatsapp/graph.ts against the loopback Graph mock: what each call sends (path, version, query, bearer header, body),
 * how replies and errors map, and that no token, app secret or code ever reaches an error message.
 * Made-up ids, secrets and tokens only.
 */
import { inspect } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Secret } from "../src/whatsapp/config.js";
import { DEFAULT_GRAPH_VERSION, GRAPH_BASE, GRAPH_MAX_RESPONSE_BYTES, GraphError, graphFromEnv, scrub, WaGraph } from "../src/whatsapp/graph.js";
import { startGraphMock, type GraphMock } from "./helpers/graph-mock.js";

const APP_ID = "100000000000010";
const APP_SECRET = "test-app-secret-0123456789abcdef";
const TOKEN = "EAAtestTOKEN0000000000000000000000000000notreal";
const CODE = "AQtestcode-0001";
const WABA = "100000000000001";
const PHONE = "200000000000002";
const SECRETS = [APP_SECRET, TOKEN, CODE];

let mock: GraphMock;
beforeAll(async () => {
  mock = await startGraphMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(() => {
  mock.requests.length = 0;
});

const client = (opts: { token?: string | null; timeoutMs?: number } = {}) =>
  new WaGraph({ base: mock.base, token: opts.token === null ? null : new Secret(opts.token ?? TOKEN), ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) });

/** The rejection, checked to be a GraphError that carries none of the secrets in any printed form. */
async function failure(p: Promise<unknown>): Promise<GraphError> {
  const err = await p.then(
    () => {
      throw new Error("expected a GraphError");
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(GraphError);
  const shown = [String(err), (err as Error).message, JSON.stringify(err), inspect(err), (err as Error).stack ?? ""].join("\n");
  for (const s of SECRETS) expect(shown).not.toContain(s);
  return err as GraphError;
}

describe("Graph base URL and version", () => {
  it("defaults to graph.facebook.com v24.0 and reads WA_GRAPH_BASE / WA_GRAPH_VERSION", () => {
    const g = graphFromEnv({});
    expect(g.base).toBe(GRAPH_BASE);
    expect(g.version).toBe(DEFAULT_GRAPH_VERSION);
    const h = graphFromEnv({ WA_GRAPH_BASE: "http://127.0.0.1:9/", WA_GRAPH_VERSION: "v25.0" });
    expect(h.base).toBe("http://127.0.0.1:9");
    expect(h.version).toBe("v25.0");
    expect(new WaGraph({ base: "https://graph.example.test/prefix/" }).base).toBe("https://graph.example.test/prefix");
    expect(new WaGraph({ base: "http://localhost:8080" }).base).toBe("http://localhost:8080");
  });

  it("refuses non-https (except loopback), credentials, query, fragment, non-URLs and odd versions", () => {
    for (const base of ["http://graph.facebook.com", "ftp://127.0.0.1", "https://u:p@graph.facebook.com", "https://graph.facebook.com/?a=1", "https://graph.facebook.com/#x", "not a url", "http://10.0.0.1"]) {
      expect(() => new WaGraph({ base }), base).toThrow(GraphError);
    }
    for (const version of ["24.0", "v24", "v24.1", "v124.0", "latest"]) expect(() => new WaGraph({ version }), version).toThrow(GraphError);
    try {
      new WaGraph({ base: "http://graph.facebook.com" });
    } catch (err) {
      expect((err as GraphError).kind).toBe("INPUT");
    }
  });
});

describe("Graph calls", () => {
  it("exchangeCode: GET /oauth/access_token with client_id, client_secret and code, no Authorization header", async () => {
    mock.on("GET /oauth/access_token", { json: { access_token: TOKEN, token_type: "bearer" } });
    const token = await client({ token: null }).exchangeCode(APP_ID, new Secret(APP_SECRET), CODE);
    expect(token).toBeInstanceOf(Secret);
    expect(token.reveal()).toBe(TOKEN);
    expect(String(token)).toBe("[secret]");
    expect(JSON.stringify({ token })).not.toContain(TOKEN);
    const [r] = mock.requests;
    expect(r!.method).toBe("GET");
    expect(r!.version).toBe("v24.0");
    expect(Object.fromEntries(r!.query)).toEqual({ client_id: APP_ID, client_secret: APP_SECRET, code: CODE });
    expect(r!.headers.authorization).toBeUndefined();
  });

  it("exchangeCode: refuses a malformed code or app id before calling, and a reply without a proper token", async () => {
    expect((await failure(client().exchangeCode(APP_ID, new Secret(APP_SECRET), "short"))).kind).toBe("INPUT");
    expect((await failure(client().exchangeCode(APP_ID, new Secret(APP_SECRET), "bad code with spaces"))).kind).toBe("INPUT");
    expect((await failure(client().exchangeCode("12ab", new Secret(APP_SECRET), CODE))).kind).toBe("INPUT");
    expect(mock.requests).toHaveLength(0);
    mock.on("GET /oauth/access_token", { json: { token_type: "bearer" } });
    expect((await failure(client().exchangeCode(APP_ID, new Secret(APP_SECRET), CODE))).kind).toBe("SCHEMA");
    mock.on("GET /oauth/access_token", { json: { access_token: "short" } });
    expect((await failure(client().exchangeCode(APP_ID, new Secret(APP_SECRET), CODE))).kind).toBe("SCHEMA");
  });

  it("grantedWabas: debug_token with the app token as bearer and the business token as input_token", async () => {
    mock.on("GET /debug_token", {
      json: {
        data: {
          is_valid: true,
          granular_scopes: [
            null,
            { scope: "whatsapp_business_management", target_ids: [WABA, "300000000000003", WABA, "x1", 7] },
            { scope: "whatsapp_business_messaging", target_ids: ["400000000000004"] },
            { scope: "whatsapp_business_management" },
          ],
        },
      },
    });
    expect(await client({ token: null }).grantedWabas(new Secret(TOKEN), APP_ID, new Secret(APP_SECRET))).toEqual([WABA, "300000000000003"]);
    const [r] = mock.requests;
    expect(r!.headers.authorization).toBe(`Bearer ${APP_ID}|${APP_SECRET}`);
    expect(r!.query.get("input_token")).toBe(TOKEN);
    mock.on("GET /debug_token", { json: { data: { is_valid: false } } });
    expect((await failure(client().grantedWabas(new Secret(TOKEN), APP_ID, new Secret(APP_SECRET)))).kind).toBe("HTTP");
    mock.on("GET /debug_token", { json: { nothing: true } });
    expect((await failure(client().grantedWabas(new Secret(TOKEN), APP_ID, new Secret(APP_SECRET)))).kind).toBe("SCHEMA");
  });

  it("grantedWabas: an HTTP refusal of the app token is retried once with the token itself; no reply or a malformed reply is not", async () => {
    const lists = { data: { is_valid: true, granular_scopes: [{ scope: "whatsapp_business_management", target_ids: [WABA] }] } };
    const refusal = { status: 400, json: { error: { message: "Invalid OAuth access token", code: 190 } } };
    mock.on("GET /debug_token", (q) => (q.headers.authorization === `Bearer ${TOKEN}` ? { json: lists } : refusal));
    expect(await client({ token: null }).grantedWabas(new Secret(TOKEN), APP_ID, new Secret(APP_SECRET))).toEqual([WABA]);
    expect(mock.requests.map((q) => q.headers.authorization)).toEqual([`Bearer ${APP_ID}|${APP_SECRET}`, `Bearer ${TOKEN}`]);
    expect(mock.requests.every((q) => q.query.get("input_token") === TOKEN)).toBe(true);
    // refused both ways: the second refusal is the error, with its status
    mock.requests.length = 0;
    mock.on("GET /debug_token", refusal);
    const both = await failure(client().grantedWabas(new Secret(TOKEN), APP_ID, new Secret(APP_SECRET)));
    expect([both.kind, both.status, both.code]).toEqual(["HTTP", 400, 190]);
    expect(mock.requests).toHaveLength(2);
    // a reply that is not what debug_token answers: one call only
    mock.requests.length = 0;
    mock.on("GET /debug_token", { json: { nothing: true } });
    expect((await failure(client().grantedWabas(new Secret(TOKEN), APP_ID, new Secret(APP_SECRET)))).kind).toBe("SCHEMA");
    expect(mock.requests).toHaveLength(1);
  });

  it("phoneNumbers / phoneInfo: bearer token, the fields asked, malformed items skipped", async () => {
    mock.on(`GET /${WABA}/phone_numbers`, {
      json: {
        data: [
          { id: PHONE, display_phone_number: "+1 555-010-0042", verified_name: "Test Motors", platform_type: "CLOUD_API", quality_rating: "GREEN" },
          { id: "bad" },
          null,
          { id: "300000000000003" },
        ],
      },
    });
    const list = await client().phoneNumbers(WABA);
    expect(list).toEqual([
      { id: PHONE, display_phone_number: "+1 555-010-0042", verified_name: "Test Motors", platform_type: "CLOUD_API", quality_rating: "GREEN" },
      { id: "300000000000003", display_phone_number: null, verified_name: null, platform_type: null, quality_rating: null },
    ]);
    expect(mock.requests[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(mock.requests[0]!.query.get("fields")).toBe("id,display_phone_number,verified_name,platform_type,quality_rating");
    mock.on(`GET /${PHONE}`, { json: { id: PHONE, display_phone_number: "+1 555-010-0042", platform_type: "CLOUD_API", quality_rating: 3 } });
    expect(await client().phoneInfo(PHONE)).toEqual({ id: PHONE, display_phone_number: "+1 555-010-0042", verified_name: null, platform_type: "CLOUD_API", quality_rating: null });
    expect(mock.requests[1]!.query.get("fields")).toContain("platform_type");
    mock.on(`GET /${WABA}/phone_numbers`, { json: { data: {} } });
    expect((await failure(client().phoneNumbers(WABA))).kind).toBe("SCHEMA");
  });

  it("subscribeApp / subscribedApps: POST and GET /<WABA>/subscribed_apps", async () => {
    mock.on(`POST /${WABA}/subscribed_apps`, { json: { success: true } });
    expect(await client().subscribeApp(WABA)).toBe(true);
    mock.on(`POST /${WABA}/subscribed_apps`, { json: { success: false } });
    expect(await client().subscribeApp(WABA)).toBe(false);
    expect(mock.requests.map((r) => [r.method, r.path, r.headers.authorization])).toEqual([
      ["POST", `/${WABA}/subscribed_apps`, `Bearer ${TOKEN}`],
      ["POST", `/${WABA}/subscribed_apps`, `Bearer ${TOKEN}`],
    ]);
    mock.on(`GET /${WABA}/subscribed_apps`, {
      json: { data: [{ whatsapp_business_api_data: { id: APP_ID, name: "G9 Test App", link: "https://example.test" } }, { id: "500000000000005" }, null, "x"] },
    });
    expect(await client().subscribedApps(WABA)).toEqual([
      { id: APP_ID, name: "G9 Test App" },
      { id: "500000000000005", name: null },
    ]);
    mock.on(`GET /${WABA}/subscribed_apps`, { json: { data: null } });
    expect((await failure(client().subscribedApps(WABA))).kind).toBe("SCHEMA");
  });

  it("requestSync: POST /<PHONE>/smb_app_data with the JSON body; the request id when it is a short string", async () => {
    mock.on(`POST /${PHONE}/smb_app_data`, (r) => ({ json: { messaging_product: "whatsapp", request_id: `req-${JSON.parse(r.body).sync_type}` } }));
    expect(await client().requestSync(PHONE, "smb_app_state_sync")).toEqual({ request_id: "req-smb_app_state_sync" });
    expect(await client().requestSync(PHONE, "history")).toEqual({ request_id: "req-history" });
    const [a, b] = mock.requests;
    expect(JSON.parse(a!.body)).toEqual({ messaging_product: "whatsapp", sync_type: "smb_app_state_sync" });
    expect(JSON.parse(b!.body)).toEqual({ messaging_product: "whatsapp", sync_type: "history" });
    expect(a!.headers["content-type"]).toBe("application/json");
    expect(a!.headers.authorization).toBe(`Bearer ${TOKEN}`);
    mock.on(`POST /${PHONE}/smb_app_data`, { json: { request_id: "x".repeat(201) } });
    expect(await client().requestSync(PHONE, "history")).toEqual({ request_id: null });
  });

  it("refuses a call without a token and malformed ids before sending anything", async () => {
    expect((await failure(client({ token: null }).subscribeApp(WABA))).kind).toBe("INPUT");
    expect((await failure(client().subscribeApp("12"))).kind).toBe("INPUT");
    expect((await failure(client().requestSync("../x", "history"))).kind).toBe("INPUT");
    expect((await failure(client().phoneInfo(`${PHONE}?fields=x`))).kind).toBe("INPUT");
    expect(mock.requests).toHaveLength(0);
  });
});

describe("Graph errors", () => {
  it("maps Meta's error to status, code and subcode with a shortened message", async () => {
    mock.on(`POST /${WABA}/subscribed_apps`, { status: 400, json: { error: { message: "Invalid parameter", type: "OAuthException", code: 100, error_subcode: 2018001, fbtrace_id: "Atrace" } } });
    const e = await failure(client().subscribeApp(WABA));
    expect(e).toMatchObject({ kind: "HTTP", status: 400, code: 100, subcode: 2018001 });
    expect(e.message).toContain("400");
    expect(e.message).toContain("100/2018001");
    expect(e.message).toContain("Invalid parameter");
    mock.on(`POST /${WABA}/subscribed_apps`, { status: 500, json: { error: { message: "x".repeat(500) } } });
    const long = await failure(client().subscribeApp(WABA));
    expect(long.code).toBeNull();
    expect(long.message.length).toBeLessThan(260);
  });

  it("never puts the bearer token, the app secret or the code into an error, even when Meta echoes them", async () => {
    const echo = (r: { query: URLSearchParams; headers: Record<string, unknown> }) => ({
      status: 400,
      json: { error: { message: `bad: ${String(r.headers.authorization)} ${r.query.toString()} ${decodeURIComponent(r.query.toString())}`, code: 190 } },
    });
    mock.on("GET /oauth/access_token", echo);
    mock.on("GET /debug_token", echo);
    mock.on(`POST /${WABA}/subscribed_apps`, echo);
    const a = await failure(client({ token: null }).exchangeCode(APP_ID, new Secret(APP_SECRET), CODE));
    expect(a.code).toBe(190);
    await failure(client().grantedWabas(new Secret(TOKEN), APP_ID, new Secret(APP_SECRET)));
    const c = await failure(client().subscribeApp(WABA));
    expect(c.message).toContain("[…]");
    // scrub() alone: long token-like runs go, whitespace collapses
    expect(scrub(`token ${"A".repeat(40)}\n\nend`)).toBe("token […] end");
  });

  it("times out, reports non-JSON replies and unreachable hosts", async () => {
    mock.on(`GET /${PHONE}`, { delayMs: 400, json: { id: PHONE } });
    const t = await failure(client({ timeoutMs: 60 }).phoneInfo(PHONE));
    expect(t.kind).toBe("TIMEOUT");
    mock.on(`GET /${PHONE}`, { text: "<html>not json</html>" });
    expect((await failure(client().phoneInfo(PHONE))).kind).toBe("SCHEMA");
    mock.on(`GET /${PHONE}`, { status: 502, text: "Bad Gateway" });
    expect(await failure(client().phoneInfo(PHONE))).toMatchObject({ kind: "HTTP", status: 502, code: null });
    mock.on(`GET /${PHONE}`, { json: [1, 2] });
    await expect(client().phoneInfo(PHONE)).resolves.toMatchObject({ id: PHONE });
    mock.on(`GET /${PHONE}`, { text: "" });
    expect((await failure(client().phoneInfo(PHONE))).kind).toBe("SCHEMA");
    const closed = await startGraphMock();
    const base = closed.base;
    await closed.close();
    expect((await failure(new WaGraph({ base, token: new Secret(TOKEN) }).phoneInfo(PHONE))).kind).toBe("NETWORK");
  });

  it("caps the reply size, with or without a Content-Length", async () => {
    mock.on(`GET /${PHONE}`, { json: { id: PHONE, pad: "x".repeat(GRAPH_MAX_RESPONSE_BYTES) } });
    expect(await failure(client().phoneInfo(PHONE))).toMatchObject({ kind: "TOO_LARGE", status: 200 });
    // a chunked reply with no length: reading stops right after the cap and the stream is cancelled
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
    const g = new WaGraph({ base: "https://graph.example.test", token: new Secret(TOKEN), fetchImpl });
    expect((await failure(g.phoneInfo(PHONE))).kind).toBe("TOO_LARGE");
    expect(cancelled).toBe(true);
    expect(pulled * chunk.length).toBeLessThan(GRAPH_MAX_RESPONSE_BYTES + 4 * chunk.length);
  });

  it("asks fetch not to follow redirects (a redirect fails instead of carrying the token elsewhere)", async () => {
    let init: RequestInit | undefined;
    const fetchImpl = (async (_url: string, i: RequestInit) => {
      init = i;
      throw new TypeError("fetch failed: redirect mode is set to error");
    }) as unknown as typeof fetch;
    const g = new WaGraph({ base: "https://graph.example.test", token: new Secret(TOKEN), fetchImpl });
    expect((await failure(g.subscribeApp(WABA))).kind).toBe("NETWORK");
    expect(init?.redirect).toBe("error");
  });
});
