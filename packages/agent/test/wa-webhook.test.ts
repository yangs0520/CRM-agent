import type { Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WaMessagesValue, WaWebhook } from "@crm/contracts";
import { MessageRepository, type Db } from "../src/storage/index.js";
import { ConfigError, describeWebhookMode, Secret, secretFromEnv, webhookConfigFromEnv, workerConfigFromEnv } from "../src/whatsapp/config.js";
import { checkSignature, signPayload } from "../src/whatsapp/signature.js";
import { makeWebhookServer, startWebhookServer, type InboxWriter } from "../src/whatsapp/webhook-server.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import {
  accountUpdateEnvelope,
  APP_SECRET,
  call,
  dashboardSample,
  envelope,
  metaJson,
  PHONE_NUMBER_ID,
  post,
  PREVIOUS_SECRET,
  signed,
  textEnvelope,
  VERIFY_TOKEN,
  WABA_ID,
  webhookConfig,
} from "./helpers/wa.js";

const AT = "2026-10-10T06:00:00Z";
const secrets = (...s: string[]) => s.map((x) => new Secret(x));

describe("X-Hub-Signature-256", () => {
  const body = textEnvelope({ id: "wamid.SIG1", from: "15550100001", name: "Test Buyer", body: "Do you have Sorento 2019?", at: AT });
  const { raw, signature } = signed(body);

  it("accepts the signature of the raw bytes, with the current or (during rotation) the previous secret", () => {
    expect(checkSignature(raw, signature, secrets(APP_SECRET))).toBe("ok");
    const old = signPayload(raw, PREVIOUS_SECRET);
    expect(checkSignature(raw, old, secrets(APP_SECRET, PREVIOUS_SECRET))).toBe("ok");
    expect(checkSignature(raw, old, secrets(APP_SECRET))).toBe("mismatch");
  });

  it("refuses a wrong secret, a missing or malformed header and a changed byte", () => {
    expect(checkSignature(raw, signPayload(raw, "another-secret-0000000000"), secrets(APP_SECRET))).toBe("mismatch");
    expect(checkSignature(raw, undefined, secrets(APP_SECRET))).toBe("missing");
    expect(checkSignature(raw, signature.replace("sha256=", "sha1="), secrets(APP_SECRET))).toBe("malformed");
    expect(checkSignature(raw, signature.toUpperCase(), secrets(APP_SECRET))).toBe("malformed");
    expect(checkSignature(raw, "sha256=" + signature.slice(7).toUpperCase(), secrets(APP_SECRET))).toBe("malformed");
    expect(checkSignature(raw, signature.slice(0, -2), secrets(APP_SECRET))).toBe("malformed");
    expect(checkSignature(raw, [signature, signature], secrets(APP_SECRET))).toBe("malformed");
    const changed = Buffer.from(raw);
    changed[changed.length - 3] = changed[changed.length - 3]! ^ 1;
    expect(checkSignature(changed, signature, secrets(APP_SECRET))).toBe("mismatch");
  });

  it("verifies non-ASCII bodies on the raw escaped bytes; a decoded and re-serialised copy fails", () => {
    const nonAscii = textEnvelope({ id: "wamid.SIG2", from: "15550100002", name: "Тест Покупатель", body: "Сколько стоит Соренто? 쏘렌토 가격 문의 / ä", at: AT });
    const { raw: escaped, signature: sig } = signed(nonAscii);
    expect(escaped.toString("utf8")).toContain("\\u0421");
    expect(escaped.toString("utf8")).toContain("\\/");
    expect(/[^\x00-\x7f]/u.test(escaped.toString("latin1"))).toBe(false);
    expect(checkSignature(escaped, sig, secrets(APP_SECRET))).toBe("ok");
    const reserialised = Buffer.from(JSON.stringify(JSON.parse(escaped.toString("utf8"))), "utf8");
    expect(reserialised.equals(escaped)).toBe(false);
    expect(checkSignature(reserialised, sig, secrets(APP_SECRET))).toBe("mismatch");
  });
});

describe("configuration", () => {
  const env = { WA_APP_SECRET: APP_SECRET, WA_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN, WA_WABA_ID: WABA_ID, WA_PHONE_NUMBER_ID: "200000000000002" };

  it("reads secrets from the environment and names a missing variable, never a value", () => {
    const cfg = webhookConfigFromEnv(env);
    expect(cfg.maxBytes).toBe(3_670_016);
    expect(cfg.port).toBe(8790);
    expect(JSON.stringify(cfg)).not.toContain(APP_SECRET);
    expect(String(cfg.appSecrets[0])).toBe("[secret]");
    expect(`${cfg.verifyToken}`).toBe("[secret]");
    for (const drop of Object.keys(env)) {
      const partial: Record<string, string> = { ...env };
      delete partial[drop];
      expect(() => webhookConfigFromEnv(partial)).toThrow(new RegExp(drop));
    }
    let thrown: unknown = null;
    try {
      webhookConfigFromEnv({ ...env, WA_APP_SECRET: "q7-tiny" });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect((thrown as Error).message).toMatch(/WA_APP_SECRET/);
    expect((thrown as Error).message).not.toContain("q7-tiny");
    expect(() => webhookConfigFromEnv({ ...env, WA_WEBHOOK_MAX_BYTES: "lots" })).toThrow(/WA_WEBHOOK_MAX_BYTES/);
    expect(() => secretFromEnv({ X: "a", X_FILE: "/nonexistent" }, "X", { required: true })).toThrow(/not both/);
    expect(webhookConfigFromEnv({ ...env, WA_APP_SECRET_PREVIOUS: PREVIOUS_SECRET }).appSecrets).toHaveLength(2);
  });

  it("takes the account ids together or not at all: none is pending mode, one alone names the missing one", () => {
    expect(webhookConfigFromEnv(env).account).toEqual({ wabaId: WABA_ID, phoneNumberId: PHONE_NUMBER_ID });
    const hook = { WA_APP_SECRET: APP_SECRET, WA_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN };
    expect(webhookConfigFromEnv(hook).account).toBeNull();
    expect(webhookConfigFromEnv({ ...hook, WA_WABA_ID: "  ", WA_PHONE_NUMBER_ID: "" }).account).toBeNull();
    const refused = (e: Record<string, string>): Error => {
      try {
        webhookConfigFromEnv(e);
      } catch (err) {
        expect(err).toBeInstanceOf(ConfigError);
        return err as Error;
      }
      throw new Error("accepted");
    };
    expect(refused({ ...hook, WA_WABA_ID: WABA_ID }).message).toMatch(/^WA_PHONE_NUMBER_ID is not set/);
    expect(refused({ ...hook, WA_PHONE_NUMBER_ID: PHONE_NUMBER_ID }).message).toMatch(/^WA_WABA_ID is not set/);
    const bad = refused({ ...hook, WA_WABA_ID: "1555-0100-77x", WA_PHONE_NUMBER_ID: PHONE_NUMBER_ID });
    expect(bad.message).toMatch(/^WA_WABA_ID must be the numeric id/);
    expect(bad.message).not.toContain("1555-0100-77x");
    expect(refused({ ...hook, WA_WABA_ID: WABA_ID, WA_PHONE_NUMBER_ID: "123" }).message).toMatch(/^WA_PHONE_NUMBER_ID must be the numeric id/);

    // the worker reads the same pair (null allowed) and still refuses a sender
    expect(workerConfigFromEnv({}).account).toBeNull();
    expect(workerConfigFromEnv({ WA_WABA_ID: WABA_ID, WA_PHONE_NUMBER_ID: PHONE_NUMBER_ID })).toEqual({ retentionDays: 30, account: { wabaId: WABA_ID, phoneNumberId: PHONE_NUMBER_ID } });
    expect(() => workerConfigFromEnv({ WA_PHONE_NUMBER_ID: PHONE_NUMBER_ID })).toThrow(/^WA_WABA_ID is not set/);
    expect(() => workerConfigFromEnv({ WA_SEND_ENABLED: "true" })).toThrow(/WA_SEND_ENABLED/);

    // the start line names the mode; ids only by their last 4 digits, never a secret
    const pending = describeWebhookMode(webhookConfigFromEnv(hook));
    expect(pending).toMatch(/^pending/);
    const account = describeWebhookMode(webhookConfigFromEnv(env));
    expect(account).toContain("…0001");
    expect(account).toContain("…0002");
    for (const line of [pending, account]) for (const s of [WABA_ID, PHONE_NUMBER_ID, APP_SECRET, VERIFY_TOKEN]) expect(line).not.toContain(s);
  });
});

describe("the webhook contracts", () => {
  it("parse leniently: unknown fields dropped, unknown types kept, BSUID-only senders allowed", () => {
    const value = {
      contacts: [{ user_id: "US.1000000000000000001", profile: { name: "Test Buyer" }, extra: 1 }],
      messages: [
        { id: "wamid.C1", from_user_id: "US.1000000000000000001", timestamp: "1760076000", type: "text", text: { body: "hi" }, future_field: { x: 1 } },
        { id: "wamid.C2", from: "15550100003", timestamp: "1760076000", type: "brand_new_type" },
      ],
      statuses: [{ id: "wamid.S1", status: "delivered", timestamp: "1760076000", pricing: { billable: false, pricing_model: "PMP", category: "service", type: "free_customer_service" } }],
    };
    const parsed = WaMessagesValue.parse(value);
    expect(parsed.messages?.[0]).not.toHaveProperty("future_field");
    expect(parsed.messages?.[1]?.type).toBe("brand_new_type");
    expect(parsed.contacts?.[0]?.wa_id).toBeUndefined();
    expect(parsed.statuses?.[0]?.conversation).toBeUndefined();
    expect(WaWebhook.safeParse(envelope("messages", value)).success).toBe(true);
  });
});

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => db?.close());

describe("crm wa-webhook", () => {
  let server: Server;
  let lines: string[];
  const start = async (writer: InboxWriter = new MessageRepository(db), over = {}) => {
    lines = [];
    server = await startWebhookServer(webhookConfig(over), writer, { port: 0, log: (l) => lines.push(l) });
  };
  beforeEach(async () => resetTestDb(db));
  afterEach(async () => {
    if (server?.listening) await new Promise((r) => server.close(r));
  });
  const inboxRows = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_wa_inbox")).rows[0]!.n;

  it("binds to loopback only and serves no admin route", async () => {
    for (const host of ["0.0.0.0", "10.0.0.5", "::"]) expect(() => makeWebhookServer(webhookConfig(), new MessageRepository(db), { host })).toThrow(/loopback/);
    await start();
    for (const [method, path] of [["GET", "/"], ["GET", "/api/settings"], ["POST", "/settings/offer-markup"], ["GET", "/approvals"], ["GET", "/webhooks/whatsapp/x"]] as const) {
      expect((await call(server, method, path)).status).toBe(404);
    }
    expect((await call(server, "PUT", "/webhooks/whatsapp")).status).toBe(405);
  });

  it("answers the subscription handshake only with the right token, mode and a plain challenge; logs no query string", async () => {
    await start();
    const q = (o: Record<string, string>) => "/webhooks/whatsapp?" + new URLSearchParams(o).toString();
    let res = await call(server, "GET", q({ "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "7300000001" }));
    expect(res.status).toBe(200);
    expect(res.text).toBe("7300000001");
    expect(res.headers["content-type"]).toMatch(/^text\/plain/);
    const refused: Array<Record<string, string>> = [
      { "hub.mode": "subscribe", "hub.verify_token": "wrong-token-0000000000000", "hub.challenge": "7300000001" },
      { "hub.mode": "unsubscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "7300000001" },
      { "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "<script>alert(1)</script>" },
      { "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "7300000001", extra: "1" },
      { "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN },
    ];
    for (const bad of refused) {
      res = await call(server, "GET", q(bad));
      expect(res.status).toBe(403);
    }
    res = await call(server, "GET", `/webhooks/whatsapp?hub.mode=subscribe&hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1`);
    expect(res.status).toBe(403);
    const logged = lines.join("\n");
    expect(logged).not.toContain(VERIFY_TOKEN);
    expect(logged).not.toContain("hub.");
    expect(logged).not.toContain("7300000001");
  });

  it("stores a signed payload once and answers 200; the same body again is a duplicate, also 200", async () => {
    await start();
    const body = textEnvelope({ id: "wamid.D1", from: "15550100004", name: "Test Buyer", body: "Do you have Sorento 2019?", at: AT });
    expect((await post(server, body)).text).toBe("ok");
    expect((await post(server, body)).status).toBe(200);
    expect(await inboxRows()).toBe(1);
    expect(lines.some((l) => /inbox=\d+/.test(l)) && lines.some((l) => l.includes("duplicate"))).toBe(true);
    const { rows } = await db.query<{ raw: Uint8Array }>("SELECT raw FROM crm_wa_inbox");
    expect(Buffer.from(rows[0]!.raw).equals(metaJson(body))).toBe(true);
  });

  it("refuses bad signatures (401), wrong content types (415), bad JSON (400) and ignores foreign accounts (200, nothing stored)", async () => {
    await start();
    const body = textEnvelope({ id: "wamid.E1", from: "15550100005", body: "hello", at: AT });
    expect((await post(server, body, { secret: "not-the-app-secret-000000" })).status).toBe(401);
    const { raw } = signed(body);
    expect((await call(server, "POST", "/webhooks/whatsapp", { body: raw, headers: { "Content-Type": "application/json" } })).status).toBe(401);
    expect((await call(server, "POST", "/webhooks/whatsapp", { body: raw, headers: { "Content-Type": "text/plain", "X-Hub-Signature-256": signPayload(raw, APP_SECRET) } })).status).toBe(415);
    const junk = Buffer.from("{not json", "utf8");
    expect((await call(server, "POST", "/webhooks/whatsapp", { body: junk, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signPayload(junk, APP_SECRET) } })).status).toBe(400);
    for (const foreign of [envelope("messages", {}, { waba: "100000000000999" }), envelope("messages", {}, { phoneNumberId: "200000000000999" }), { object: "page", entry: [] }]) {
      const res = await post(server, foreign);
      expect(res.status).toBe(200);
      expect(res.text).toBe("ignored");
    }
    expect(await inboxRows()).toBe(0);
  });

  it("with an account, keeps a partner notice whose entry id is the portfolio's but whose waba_info names our WABA", async () => {
    await start();
    const PORTFOLIO = "300000000000003";
    const ours = accountUpdateEnvelope({ event: "PARTNER_REMOVED", waba_info: { waba_id: WABA_ID } }, PORTFOLIO);
    let res = await post(server, ours);
    expect(res.status).toBe(200);
    expect(res.text).toBe("ok");
    // another WABA's notice, a notice without waba_info, and an entry mixing a notice with messages stay foreign
    const mixed = { object: "whatsapp_business_account", entry: [{ id: PORTFOLIO, time: 1760076000, changes: [
      { field: "account_update", value: { event: "PARTNER_ADDED", waba_info: { waba_id: WABA_ID } } },
      { field: "messages", value: {} },
    ] }] };
    for (const foreign of [
      accountUpdateEnvelope({ event: "PARTNER_REMOVED", waba_info: { waba_id: "100000000000999" } }, PORTFOLIO),
      accountUpdateEnvelope({ event: "PARTNER_REMOVED" }, PORTFOLIO),
      mixed,
    ]) {
      res = await post(server, foreign);
      expect(res.status).toBe(200);
      expect(res.text).toBe("ignored");
    }
    expect(await inboxRows()).toBe(1);
  });

  it("caps the size by the declared length and by the running total (chunked), and accepts exactly the cap", async () => {
    await start(new MessageRepository(db), { maxBytes: 2048 });
    const pad = (n: number) => {
      const base = envelope("messages", { note: "" });
      const raw = metaJson(base).length;
      return envelope("messages", { note: "x".repeat(n - raw) });
    };
    const exact = pad(2048);
    expect(metaJson(exact).length).toBe(2048);
    expect((await post(server, exact)).status).toBe(200);
    const over = signed(pad(2049));
    expect(over.raw.length).toBe(2049);
    const headers = { "Content-Type": "application/json", "X-Hub-Signature-256": over.signature };
    expect((await call(server, "POST", "/webhooks/whatsapp", { body: over.raw, headers })).status).toBe(413);
    const chunked = await call(server, "POST", "/webhooks/whatsapp", { chunks: [over.raw.subarray(0, 1000), over.raw.subarray(1000)], headers });
    expect(chunked.status).toBe(413);
    // a lying content-length header does not get a bigger body in
    expect((await call(server, "POST", "/webhooks/whatsapp", { body: over.raw, headers: { ...headers, "Content-Length": "abc" } })).status).toBe(400);
    expect(await inboxRows()).toBe(1);
  });

  it("in pending mode (no account ids): answers the handshake with only the secret and token, stores any signed body", async () => {
    lines = [];
    const cfg = webhookConfigFromEnv({ WA_APP_SECRET: APP_SECRET, WA_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN, WA_WEBHOOK_PORT: "0" });
    expect(cfg.account).toBeNull();
    server = await startWebhookServer(cfg, new MessageRepository(db), { port: 0, log: (l) => lines.push(l) });
    const q = (token: string) => "/webhooks/whatsapp?" + new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": token, "hub.challenge": "7300000002" }).toString();
    const shake = await call(server, "GET", q(VERIFY_TOKEN));
    expect([shake.status, shake.text]).toEqual([200, "7300000002"]);
    expect((await call(server, "GET", q("wrong-token-0000000000000"))).status).toBe(403);

    // Meta's dashboard sample (entry id "0") and another account's body: stored, the worker decides later
    const sample = dashboardSample();
    const foreign = envelope("messages", { contacts: [{ wa_id: "15550100301" }] }, { waba: "100000000000999", phoneNumberId: "200000000000999" });
    for (const body of [sample, foreign, textEnvelope({ id: "wamid.PM1", from: "15550100302", body: "hello", at: AT })]) {
      const res = await post(server, body);
      expect([res.status, res.text]).toEqual([200, "ok"]);
    }
    expect(await post(server, sample)).toMatchObject({ status: 200, text: "ok" });
    expect(await inboxRows()).toBe(3);
    expect(lines.filter((l) => l.startsWith("wa-webhook POST 200") && l.includes("account=pending") && /inbox=\d+/.test(l))).toHaveLength(3);
    expect(lines.some((l) => l.includes("account=pending") && l.includes("duplicate"))).toBe(true);

    // every other check is unchanged: signature, content type, JSON, shape
    const { raw } = signed(sample);
    expect((await call(server, "POST", "/webhooks/whatsapp", { body: raw, headers: { "Content-Type": "application/json" } })).status).toBe(401);
    expect((await post(server, sample, { secret: "not-the-app-secret-000000" })).status).toBe(401);
    expect((await call(server, "POST", "/webhooks/whatsapp", { body: raw, headers: { "Content-Type": "text/plain", "X-Hub-Signature-256": signPayload(raw, APP_SECRET) } })).status).toBe(415);
    const junk = Buffer.from('{"object":"whatsapp_business_account","entry":[', "utf8");
    expect((await call(server, "POST", "/webhooks/whatsapp", { body: junk, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signPayload(junk, APP_SECRET) } })).status).toBe(400);
    const many = { object: "whatsapp_business_account", entry: Array.from({ length: 101 }, (_, i) => ({ id: String(100000000000100 + i), changes: [] })) };
    const hundred = { ...many, entry: many.entry.slice(0, 100) };
    for (const shape of [many, { object: "page", entry: [] }, { object: "whatsapp_business_account", entry: [{ changes: [] }] }, { object: "whatsapp_business_account", entry: [{ id: 7 }] }]) {
      expect(await post(server, shape)).toMatchObject({ status: 200, text: "ignored" });
    }
    expect(await post(server, hundred)).toMatchObject({ status: 200, text: "ok" });
    expect(await inboxRows()).toBe(4);
    const logged = lines.join("\n");
    for (const s of [VERIFY_TOKEN, APP_SECRET, "hub.", "15550100302", "test user name", "ABGGFlA5Fpa"]) expect(logged).not.toContain(s);
  });

  it("with the account ids keeps ignoring Meta's dashboard sample and other accounts", async () => {
    await start();
    for (const body of [dashboardSample(), envelope("messages", {}, { waba: "100000000000999" })]) expect(await post(server, body)).toMatchObject({ status: 200, text: "ignored" });
    expect(await inboxRows()).toBe(0);
    expect(lines.join("\n")).not.toContain("account=pending");
  });

  it("answers 503 when the inbox cannot be written (Meta retries), and logs no body, number or name", async () => {
    await start({ insertInbox: async () => Promise.reject(Object.assign(new Error("connect ECONNREFUSED 15550100006"), { name: "DbDown" })) });
    const res = await post(server, textEnvelope({ id: "wamid.F1", from: "15550100006", name: "Unique Fixture Name", body: "Kia Morning 2018 please", at: AT }));
    expect(res.status).toBe(503);
    const logged = lines.join("\n");
    expect(logged).toContain("503");
    expect(logged).toContain("db_error=DbDown");
    for (const s of ["15550100006", "Unique Fixture Name", "Morning", "wamid.F1", "sha256="]) expect(logged).not.toContain(s);
  });
});
