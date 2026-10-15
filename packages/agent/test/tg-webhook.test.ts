/**
 * The Telegram receive path up to the inbox (kit 0.9.0): settings (telegram/config.ts), the lenient contracts, the
 * webhook server (telegram/webhook-server.ts: secret header first, then type, size, JSON and shape; text/plain
 * replies; nothing personal in its log) and TelegramRepository (storage/telegram.ts: inbox lease, backoff, park, hold,
 * dedupe keys; connections and the allowlist; contacts; edits and deletes; the media queue). Synthetic data only.
 */
import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { TG_DATE_MAX, TgBusinessBotRights, TgBusinessConnection, TgMessage, TgUpdate, tgTime } from "@crm/contracts";
import { main } from "../src/cli.js";
import { CrmRepository, MessageRepository, migrate, pgDb, type Db } from "../src/storage/index.js";
import { normalizeTgUsername, TelegramRepository, TG_EDITS_KEPT, TG_MEDIA_MAX_ATTEMPTS, tgExternalId, tgIdText } from "../src/storage/telegram.js";
import {
  DEFAULT_TG_HELD_DAYS,
  DEFAULT_TG_INBOX_RETENTION_DAYS,
  DEFAULT_TG_WEBHOOK_MAX_BYTES,
  DEFAULT_TG_WEBHOOK_PORT,
  TG_WEBHOOK_PATH,
  tgCliConfigFromEnv,
  tgSendEnabledFromEnv,
  tgWebhookConfigFromEnv,
  tgWebhookUrlFromEnv,
  tgWorkerConfigFromEnv,
} from "../src/telegram/config.js";
import { checkTgSecret, makeTgWebhookServer, startTgWebhookServer, type TgInboxWriter } from "../src/telegram/webhook-server.js";
import { ConfigError, Secret } from "../src/whatsapp/config.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import {
  botMessage,
  BUYER,
  BUYER2,
  businessConnection,
  businessMessage,
  CONNECTION_ID,
  deletedBusinessMessages,
  editedBusinessMessage,
  OTHER_CONNECTION_ID,
  OWNER,
  postTg,
  STRANGER,
  TG_SECRET,
  TG_TOKEN,
  tgFile,
  tgJson,
  tgMessage,
  tgPhoto,
  tgWebhookConfig,
} from "./helpers/tg.js";
import { call } from "./helpers/wa.js";

const AT = "2026-10-15T01:00:00Z";
const refused = (f: () => unknown): Error => {
  try {
    f();
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return err as Error;
  }
  throw new Error("accepted");
};

describe("Telegram configuration", () => {
  const hook = { TG_WEBHOOK_SECRET: TG_SECRET };

  it("reads the webhook secret (or its _FILE) and names a missing or bad variable, never its value", () => {
    const cfg = tgWebhookConfigFromEnv(hook);
    expect([cfg.port, cfg.maxBytes]).toEqual([DEFAULT_TG_WEBHOOK_PORT, DEFAULT_TG_WEBHOOK_MAX_BYTES]);
    expect([DEFAULT_TG_WEBHOOK_PORT, DEFAULT_TG_WEBHOOK_MAX_BYTES, TG_WEBHOOK_PATH]).toEqual([8793, 1_048_576, "/webhooks/telegram"]);
    expect(String(cfg.secret)).toBe("[secret]");
    expect(cfg.secret.reveal()).toBe(TG_SECRET);
    for (const shown of [JSON.stringify(cfg), inspect(cfg)]) expect(shown).not.toContain(TG_SECRET);
    expect(refused(() => tgWebhookConfigFromEnv({})).message).toMatch(/^TG_WEBHOOK_SECRET is not set/);
    for (const bad of ["too-short-secret-0001", `${TG_SECRET} `, "tg-webhook-secret+0001-000000000000-not-real", "x".repeat(257)]) {
      const e = refused(() => tgWebhookConfigFromEnv({ TG_WEBHOOK_SECRET: bad }));
      expect(e.message).toMatch(/^TG_WEBHOOK_SECRET must be/);
      expect(e.message).not.toContain(bad.trim());
    }
    const dir = mkdtempSync(join(tmpdir(), "tg-cfg-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, "secret"), `${TG_SECRET}\n`);
    expect(tgWebhookConfigFromEnv({ TG_WEBHOOK_SECRET_FILE: join(dir, "secret") }).secret.reveal()).toBe(TG_SECRET);
    expect(refused(() => tgWebhookConfigFromEnv({ ...hook, TG_WEBHOOK_SECRET_FILE: join(dir, "secret") })).message).toMatch(/not both/);
    expect(refused(() => tgWebhookConfigFromEnv({ TG_WEBHOOK_SECRET_FILE: join(dir, "missing") })).message).toMatch(/^TG_WEBHOOK_SECRET_FILE cannot be read/);
    expect(tgWebhookConfigFromEnv({ ...hook, TG_WEBHOOK_PORT: "0", TG_WEBHOOK_MAX_BYTES: "2048" })).toMatchObject({ port: 0, maxBytes: 2048 });
    for (const v of ["lots", "1023", String(16 * 1024 * 1024 + 1)]) expect(() => tgWebhookConfigFromEnv({ ...hook, TG_WEBHOOK_MAX_BYTES: v })).toThrow(/TG_WEBHOOK_MAX_BYTES/);
    expect(() => tgWebhookConfigFromEnv({ ...hook, TG_WEBHOOK_PORT: "70000" })).toThrow(/TG_WEBHOOK_PORT/);
  });

  it("never reads the bot token for the webhook", () => {
    const cfg = tgWebhookConfigFromEnv({ ...hook, TG_BOT_TOKEN: TG_TOKEN, TG_BOT_TOKEN_FILE: "/nonexistent/tg-token", TG_SEND_ENABLED: "true" });
    expect(Object.keys(cfg).sort()).toEqual(["maxBytes", "port", "secret"]);
    for (const shown of [JSON.stringify(cfg), inspect(cfg, { depth: 5 })]) expect(shown).not.toContain(TG_TOKEN.split(":")[1]);
  });

  it("TG_SEND_ENABLED (kit 0.10.0): true|1 on, false|0|empty off, anything else refused - the worker and the CLI take either value", () => {
    for (const on of ["true", "1", "TRUE", " True "]) {
      expect(tgSendEnabledFromEnv({ TG_SEND_ENABLED: on })).toBe(true);
      expect(tgWorkerConfigFromEnv({ TG_SEND_ENABLED: on, TG_BOT_TOKEN: TG_TOKEN })).toMatchObject({ media: true });
      expect(tgCliConfigFromEnv({ TG_SEND_ENABLED: on, TG_BOT_TOKEN: TG_TOKEN })).toMatchObject({ apiBase: "https://api.telegram.org" });
    }
    for (const off of [undefined, "", "false", "0", " FALSE "]) expect(tgSendEnabledFromEnv({ TG_SEND_ENABLED: off })).toBe(false);
    // a typo never decides whether messages go out: refused before anything else is read
    for (const bad of ["yes", "on", "2", "ture"]) {
      for (const f of [() => tgWorkerConfigFromEnv({ TG_SEND_ENABLED: bad }), () => tgCliConfigFromEnv({ TG_SEND_ENABLED: bad }), () => tgSendEnabledFromEnv({ TG_SEND_ENABLED: bad })]) {
        expect(refused(f).message).toBe("TG_SEND_ENABLED must be true or false (1 or 0)");
      }
    }
    const w = tgWorkerConfigFromEnv({ TG_BOT_TOKEN: TG_TOKEN });
    expect({ ...w, token: String(w.token) }).toEqual({
      token: "[secret]", apiBase: "https://api.telegram.org", retentionDays: DEFAULT_TG_INBOX_RETENTION_DAYS, heldDays: DEFAULT_TG_HELD_DAYS,
      media: true, statusFile: null, bucket: null,
    });
    expect([DEFAULT_TG_INBOX_RETENTION_DAYS, DEFAULT_TG_HELD_DAYS]).toEqual([30, 7]);
    expect(w.token.reveal()).toBe(TG_TOKEN);
    expect(tgWorkerConfigFromEnv({ TG_BOT_TOKEN: TG_TOKEN, TG_MEDIA: "OFF", CRM_BUCKET: "g9-crm-data-test", CRM_TG_STATUS_FILE: "/run/g9-crm-tg-worker/status.json", TG_INBOX_RETENTION_DAYS: "14", TG_HELD_DAYS: "3", TG_API_BASE: "http://127.0.0.1:9" }))
      .toMatchObject({ media: false, bucket: "g9-crm-data-test", statusFile: "/run/g9-crm-tg-worker/status.json", retentionDays: 14, heldDays: 3, apiBase: "http://127.0.0.1:9" });
    expect(refused(() => tgWorkerConfigFromEnv({})).message).toMatch(/^TG_BOT_TOKEN is not set/);
    for (const bad of ["123456", "123:TEST-not-real-0000000000000000000000000", "123456:TEST not-real-0000000000000000000000000"]) {
      const e = refused(() => tgWorkerConfigFromEnv({ TG_BOT_TOKEN: bad }));
      expect(e.message).toMatch(/^TG_BOT_TOKEN is not a bot token/);
      expect(e.message).not.toContain(bad);
    }
    expect(refused(() => tgWorkerConfigFromEnv({ TG_BOT_TOKEN: TG_TOKEN, TG_MEDIA: "maybe" })).message).toMatch(/^TG_MEDIA/);
    expect(refused(() => tgWorkerConfigFromEnv({ TG_BOT_TOKEN: TG_TOKEN, CRM_BUCKET: "Bad_Bucket!" })).message).toMatch(/^CRM_BUCKET/);
    expect(refused(() => tgWorkerConfigFromEnv({ TG_BOT_TOKEN: TG_TOKEN, TG_HELD_DAYS: "0" })).message).toMatch(/^TG_HELD_DAYS/);
    expect(refused(() => tgCliConfigFromEnv({ TG_BOT_TOKEN: TG_TOKEN, TG_API_BASE: "http://10.0.0.1" })).message).toMatch(/^TG_API_BASE/);
    expect(tgCliConfigFromEnv({ TG_BOT_TOKEN: TG_TOKEN })).toMatchObject({ apiBase: "https://api.telegram.org" });
  });

  it("crm tg-webhook refuses to start without a valid secret, port or database (exit 2), naming the variable, never the value", async () => {
    const out: string[] = [];
    const spies = [vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void out.push(a.join(" "))), vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")))];
    try {
      expect(await main(["tg-webhook"], {})).toBe(2);
      expect(out.join("\n")).toMatch(/TG_WEBHOOK_SECRET is not set/);
      out.length = 0;
      expect(await main(["tg-webhook"], { TG_WEBHOOK_SECRET: "short-secret-q7-not-real", TG_BOT_TOKEN: TG_TOKEN })).toBe(2);
      expect(out.join("\n")).toMatch(/TG_WEBHOOK_SECRET must be/);
      expect(await main(["tg-webhook", "--port", "70000"], hook)).toBe(2);
      expect(await main(["tg-webhook"], hook)).toBe(2);
      expect(out.join("\n")).toMatch(/CRM_TG_INGEST_DATABASE_URL \(or CRM_DATABASE_URL\) is not set/);
      for (const s of ["short-secret-q7-not-real", TG_SECRET, TG_TOKEN.split(":")[1]!]) expect(out.join("\n")).not.toContain(s);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("builds the webhook URL from CRM_PUBLIC_URL and refuses a port Telegram does not deliver to", () => {
    expect(tgWebhookUrlFromEnv({ CRM_PUBLIC_URL: "https://g9-crm-wa-relay-test.a.run.app" })).toBe("https://g9-crm-wa-relay-test.a.run.app/webhooks/telegram");
    for (const port of ["8443", "88", "80"]) expect(tgWebhookUrlFromEnv({ CRM_PUBLIC_URL: `https://crm.example.test:${port}` })).toBe(`https://crm.example.test:${port}/webhooks/telegram`);
    expect(refused(() => tgWebhookUrlFromEnv({ CRM_PUBLIC_URL: "https://crm.example.test:8791" })).message).toMatch(/8791/);
    for (const bad of [undefined, "", "http://crm.example.test", "https://crm.example.test/", "https://crm.example.test/x"]) {
      expect(refused(() => tgWebhookUrlFromEnv({ CRM_PUBLIC_URL: bad })).message).toMatch(/CRM_PUBLIC_URL/);
    }
  });
});

describe("the Telegram contracts", () => {
  it("parse leniently: unknown keys and the vCard dropped, open kinds kept, unknown rights kept, dates range-checked", () => {
    const m = TgMessage.parse(tgMessage({
      message_id: 11, at: AT, text: "Sorento 2019?",
      extra: { poll: { id: "1" }, contact: { phone_number: "+15550100001", first_name: "Test", user_id: BUYER.id, vcard: "BEGIN:VCARD" }, brand_new_field: 1 },
    }));
    expect(m).not.toHaveProperty("poll");
    expect(m).not.toHaveProperty("brand_new_field");
    expect(m.contact).toEqual({ phone_number: "+15550100001", first_name: "Test", user_id: BUYER.id });
    expect(m.business_connection_id).toBe(CONNECTION_ID);
    expect(TgMessage.parse(tgMessage({ message_id: 12, at: AT, customer: { ...BUYER }, extra: { chat: { id: -100123, type: "supergroup_new_kind" } } })).chat.type).toBe("supergroup_new_kind");
    expect(TgMessage.safeParse({ message_id: 1, date: 1, chat: { id: 1.5, type: "private" } }).success).toBe(false);
    const conn = TgBusinessConnection.parse(businessConnection(1, { rights: { can_reply: true, can_future_right: true } }).business_connection);
    expect(conn.rights).toEqual({ can_reply: true, can_future_right: true });
    expect(TgBusinessBotRights.parse({})).toEqual({});
    expect(TgUpdate.safeParse({ update_id: 5, business_message: {} }).success).toBe(true);
    expect(TgUpdate.safeParse({ update_id: -1 }).success).toBe(false);
    expect(TgUpdate.safeParse({ update_id: 2 ** 60 }).success).toBe(false);
    expect(TgUpdate.safeParse({ update_id: 5, business_message: [1] }).success).toBe(false);
    expect(tgTime(1_760_490_000)).toBe("2025-10-15T01:00:00.000Z");
    for (const bad of [-1, 1.5, TG_DATE_MAX + 1]) expect(() => tgTime(bad)).toThrow(RangeError);
  });
});

let db: Db;
let tg: TelegramRepository;
beforeAll(async () => {
  db = await openTestDb();
  tg = new TelegramRepository(db);
});
afterAll(async () => db?.close());

const inboxRows = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_tg_inbox")).rows[0]!.n;

describe("crm tg-webhook", () => {
  let server: Server;
  let lines: string[];
  const start = async (writer: TgInboxWriter = tg, over = {}) => {
    lines = [];
    server = await startTgWebhookServer(tgWebhookConfig(over), writer, { port: 0, log: (l) => lines.push(l) });
  };
  beforeEach(async () => resetTestDb(db));
  afterEach(async () => {
    if (server?.listening) await new Promise((r) => server.close(r));
  });
  const hello = (updateId = 900001, text = "Do you have Sorento 2019?") => businessMessage(updateId, { message_id: 41, at: AT, text });

  it("binds to loopback only and answers only POST /webhooks/telegram", async () => {
    for (const host of ["0.0.0.0", "10.0.0.5", "::"]) expect(() => makeTgWebhookServer(tgWebhookConfig(), tg, { host })).toThrow(/loopback/);
    await start();
    for (const [method, path] of [["GET", "/"], ["POST", "/webhooks/whatsapp"], ["POST", "/webhooks/telegram/x"], ["POST", "/webhooks/telegramx"], ["GET", "/api/settings"]] as const) {
      expect((await call(server, method, path)).status, path).toBe(404);
    }
    for (const method of ["GET", "PUT", "DELETE"]) {
      const res = await call(server, method, TG_WEBHOOK_PATH);
      expect(res.status).toBe(405);
      expect(res.headers.allow).toBe("POST");
    }
    expect(await inboxRows()).toBe(0);
  });

  it("checks the secret header first: missing, wrong, odd or repeated gets 401 - a bare POST too, before its type", async () => {
    await start();
    const bare = await call(server, "POST", TG_WEBHOOK_PATH);
    expect(bare.status).toBe(401);
    const sameLength = TG_SECRET.slice(0, -1) + (TG_SECRET.endsWith("x") ? "y" : "x");
    for (const secret of [null, sameLength, `${TG_SECRET}0`, "short-0001", `${TG_SECRET.slice(0, 20)}!${TG_SECRET.slice(21)}`, ""]) {
      const res = await postTg(server, hello(), { secret });
      expect(res.status, String(secret)).toBe(401);
      expect(res.text).toBe("unauthorized");
    }
    // a repeated header (Node would join it with ", " in req.headers) and a wrong type with a wrong secret: still 401
    const twice = await call(server, "POST", TG_WEBHOOK_PATH, { body: tgJson(hello()), headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": [TG_SECRET, TG_SECRET] as unknown as string } });
    expect(twice.status).toBe(401);
    expect((await postTg(server, hello(), { secret: sameLength, headers: { "Content-Type": "text/plain" } })).status).toBe(401);
    expect(await inboxRows()).toBe(0);
    expect(lines.filter((l) => l.includes("secret=missing"))).toHaveLength(2);
    expect(lines.some((l) => l.includes("secret=mismatch")) && lines.some((l) => l.includes("secret=malformed"))).toBe(true);
    const logged = lines.join("\n");
    for (const s of [TG_SECRET, sameLength, "short-0001"]) expect(logged).not.toContain(s);
    // the comparison itself
    const s = new Secret(TG_SECRET);
    expect([checkTgSecret([TG_SECRET], s), checkTgSecret(undefined, s), checkTgSecret([], s), checkTgSecret([TG_SECRET, TG_SECRET], s), checkTgSecret([sameLength], s), checkTgSecret([`${TG_SECRET}, ${TG_SECRET}`], s)])
      .toEqual(["ok", "missing", "missing", "malformed", "mismatch", "malformed"]);
  });

  it("with the secret: wrong content type 415, bad JSON or length 400, too large 413 (declared and counted), exactly the cap accepted", async () => {
    await start(tg, { maxBytes: 2048 });
    expect((await postTg(server, hello(), { headers: { "Content-Type": "text/plain" } })).status).toBe(415);
    expect((await postTg(server, null, { body: Buffer.from("{not json", "utf8") })).status).toBe(400);
    const pad = (n: number) => {
      const base = businessMessage(900002, { message_id: 42, at: AT, text: "" });
      return businessMessage(900002, { message_id: 42, at: AT, text: "x".repeat(n - tgJson(base).length) });
    };
    const exact = pad(2048);
    expect(tgJson(exact).length).toBe(2048);
    expect(await postTg(server, exact)).toMatchObject({ status: 200, text: "ok" });
    const over = tgJson(pad(2049));
    const headers = { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": TG_SECRET };
    expect((await call(server, "POST", TG_WEBHOOK_PATH, { body: over, headers })).status).toBe(413);
    expect((await call(server, "POST", TG_WEBHOOK_PATH, { chunks: [over.subarray(0, 1000), over.subarray(1000)], headers })).status).toBe(413);
    expect((await call(server, "POST", TG_WEBHOOK_PATH, { body: over, headers: { ...headers, "Content-Length": "abc" } })).status).toBe(400);
    expect(await inboxRows()).toBe(1);
  });

  it("stores each subscribed business update once, byte for byte; the same update_id again is a duplicate even with other bytes", async () => {
    await start();
    const updates = [
      businessConnection(900010),
      hello(900011),
      editedBusinessMessage(900012, { message_id: 41, at: "2026-10-15T01:05:00Z", text: "Do you have Sorento 2020?" }),
      deletedBusinessMessages(900013, [41, 42]),
    ];
    for (const u of updates) expect(await postTg(server, u)).toMatchObject({ status: 200, text: "ok" });
    const { rows } = await db.query<{ update_id: string; raw: Uint8Array }>("SELECT update_id::text AS update_id, raw FROM crm_tg_inbox ORDER BY id");
    expect(rows.map((r) => r.update_id)).toEqual(["900010", "900011", "900012", "900013"]);
    rows.forEach((r, i) => expect(Buffer.from(r.raw).equals(tgJson(updates[i])), String(i)).toBe(true));
    // a redelivery - even re-serialised differently - is a 200 no-op
    const again = await postTg(server, null, { body: Buffer.from(JSON.stringify(hello(900011), null, 2), "utf8") });
    expect([again.status, again.text]).toEqual([200, "ok"]);
    expect(await inboxRows()).toBe(4);
    expect(lines.filter((l) => /^tg-webhook POST 200 bytes=\d+ kind=\w+ inbox=\d+ ms=\d+$/u.test(l))).toHaveLength(4);
    expect(lines.filter((l) => /^tg-webhook POST 200 bytes=\d+ kind=business_message duplicate ms=\d+$/u.test(l))).toHaveLength(1);
  });

  it("ignores (200, nothing stored) anything but one subscribed business update with an id", async () => {
    await start();
    const msg = hello().business_message;
    const cases: Array<[unknown, string]> = [
      [{ business_message: msg }, "shape"],
      [{ update_id: -1, business_message: msg }, "shape"],
      [{ update_id: 1.5, business_message: msg }, "shape"],
      [{ update_id: "900020", business_message: msg }, "shape"],
      [{ update_id: 2 ** 60, business_message: msg }, "shape"],
      [[{ update_id: 900021, business_message: msg }], "shape"],
      [null, "shape"],
      ["text", "shape"],
      [{ update_id: 900022 }, "shape"],
      [{ update_id: 900023, business_message: msg, edited_business_message: msg }, "shape"],
      [{ update_id: 900024, business_message: [msg] }, "shape"],
      [{ update_id: 900025, business_message: "hi" }, "shape"],
      [botMessage(900026, { message_id: 3, at: AT, text: "/start" }), "message"],
      [{ update_id: 900027, my_chat_member: { chat: {} } }, "my_chat_member"],
      [{ update_id: 900028, callback_query: { id: "1" } }, "callback_query"],
      [{ update_id: 900029, brand_new_update: { x: 1 } }, "other"],
    ];
    for (const [body, reason] of cases) {
      const res = await postTg(server, body);
      expect([res.status, res.text], JSON.stringify(body)?.slice(0, 60)).toEqual([200, "ignored"]);
      expect(lines.at(-1)).toMatch(new RegExp(`^tg-webhook POST 200 bytes=\\d+ ignored=${reason} ms=\\d+$`, "u"));
    }
    expect(await inboxRows()).toBe(0);
  });

  it("answers 503 when the inbox cannot be written (Telegram retries), and every reply is plain text, never JSON", async () => {
    const failing: TgInboxWriter = { insertTgInbox: async () => Promise.reject(Object.assign(new Error(`connect ECONNREFUSED ${BUYER.id} Test Buyer`), { name: "DbDown" })) };
    await start(failing);
    const res = await postTg(server, hello(900030, "Kia Morning 2018 please"));
    expect(res.status).toBe(503);
    expect(lines.at(-1)).toMatch(/^tg-webhook POST 503 bytes=\d+ kind=business_message db_error=DbDown ms=\d+$/u);
    await new Promise((r) => server.close(r));
    await start();
    const replies = [
      await postTg(server, hello(900031)), await postTg(server, botMessage(900032, { message_id: 1, at: AT, text: "hi" })), await postTg(server, hello(), { secret: null }),
      await postTg(server, null, { body: Buffer.from("[", "utf8") }), await call(server, "GET", TG_WEBHOOK_PATH), await call(server, "POST", "/"),
    ];
    for (const r of replies) {
      expect(r.headers["content-type"]).toBe("text/plain; charset=utf-8");
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(() => JSON.parse(r.text)).toThrow();
    }
  });

  it("logs no text, name, username, user or chat id, connection id or secret", async () => {
    await start();
    const unique = businessMessage(900040, { message_id: 77, at: AT, customer: BUYER2, text: "Unique fixture text Hyundai Porter 2017" });
    await postTg(server, unique);
    await postTg(server, businessConnection(900041, { owner: STRANGER, id: OTHER_CONNECTION_ID }));
    await postTg(server, editedBusinessMessage(900042, { message_id: 77, at: AT, customer: BUYER2, from: OWNER, text: "staff reply Unique" }));
    await postTg(server, unique, { secret: `${TG_SECRET.slice(0, -4)}zzzz` });
    const logged = lines.join("\n");
    expect(lines).toHaveLength(4);
    for (const s of ["Unique", "Porter", BUYER2.first_name, BUYER2.last_name!, String(BUYER2.id), STRANGER.username!, String(STRANGER.id), String(OWNER.id), OTHER_CONNECTION_ID, CONNECTION_ID, "900040", TG_SECRET, TG_SECRET.slice(0, -4)]) {
      expect(logged, s).not.toContain(s);
    }
  });

  it("works with only the ingest role's grants (INSERT, SELECT (id), the sequence) - which can read nothing and touch no other inbox", async () => {
    await db.exec(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_tg_ingest_test') THEN CREATE ROLE crm_tg_ingest_test NOLOGIN; END IF; END $$;
      GRANT INSERT ON crm_tg_inbox TO crm_tg_ingest_test;
      GRANT SELECT (id) ON crm_tg_inbox TO crm_tg_ingest_test;
      GRANT USAGE ON SEQUENCE crm_tg_inbox_id_seq TO crm_tg_ingest_test;`);
    const asIngest = async <T>(f: () => Promise<T>): Promise<T> => {
      await db.exec("SET ROLE crm_tg_ingest_test");
      try {
        return await f();
      } finally {
        await db.exec("RESET ROLE");
      }
    };
    const raw = tgJson(hello(900050));
    expect(await asIngest(() => tg.insertTgInbox(900050, raw))).toMatchObject({ inserted: true });
    expect(await asIngest(() => tg.insertTgInbox(900050, tgJson(hello(900050, "changed"))))).toEqual({ id: null, inserted: false });
    for (const sql of ["SELECT raw FROM crm_tg_inbox", "SELECT update_id FROM crm_tg_inbox", "SELECT * FROM crm_tg_inbox", "UPDATE crm_tg_inbox SET attempts = 0", "DELETE FROM crm_tg_inbox", "SELECT 1 FROM crm_tg_connections", "SELECT 1 FROM crm_messages"]) {
      await expect(asIngest(() => db.query(sql)), sql).rejects.toThrow(/permission denied/);
    }
    await expect(asIngest(() => new MessageRepository(db).insertInbox(Buffer.from("{}")))).rejects.toThrow(/permission denied/);
    // the webhook itself, writing as that role
    await start();
    await db.exec("SET ROLE crm_tg_ingest_test");
    try {
      expect(await postTg(server, hello(900051))).toMatchObject({ status: 200, text: "ok" });
      expect(await postTg(server, hello(900051))).toMatchObject({ status: 200, text: "ok" });
    } finally {
      await db.exec("RESET ROLE");
    }
    expect(await tg.tgInboxCounts()).toEqual({ pending: 2, held: 0, parked: 0, processed: 0 });
    expect(lines.filter((l) => l.includes("duplicate"))).toHaveLength(1);
  });
});

describe("tg inbox: lease, backoff, park, hold, dedupe keys, retention", () => {
  beforeEach(async () => resetTestDb(db));
  const ingest = async (...updates: Array<{ update_id: number }>) => {
    for (const u of updates) await tg.insertTgInbox(u.update_id, tgJson(u));
  };
  const due = () => db.exec("UPDATE crm_tg_inbox SET next_attempt_at = now() - interval '1 second'");
  const row = async (id: string) => (await db.query<{ attempts: number; last_error: string | null; held_connection: string | null; update_id: string | null; raw_len: number }>(
    "SELECT attempts, last_error, held_connection, update_id::text AS update_id, length(raw) AS raw_len FROM crm_tg_inbox WHERE id = $1::bigint", [id])).rows[0]!;

  it("claims oldest first under a lease, backs off on failure and parks after 5 attempts with only the error class kept", async () => {
    await ingest(businessMessage(910001, { message_id: 1, at: AT, text: "a" }), businessMessage(910002, { message_id: 2, at: AT, text: "b" }));
    const claimed = await tg.claimTgInbox(20, 300);
    expect(claimed.map((r) => [r.id, r.attempts])).toEqual([["1", 1], ["2", 1]]);
    expect(JSON.parse(claimed[0]!.raw.toString("utf8"))).toMatchObject({ update_id: 910001 });
    expect(claimed[0]!.received_at).toMatch(/^\d{4}-\d\d-\d\dT/u);
    expect(await tg.claimTgInbox()).toEqual([]);
    await tg.finishTgInbox("2", { messages: 1 });
    for (let i = 1; i <= 5; i += 1) {
      expect(await tg.failTgInbox("1", "BrokenDriver")).toEqual({ parked: i === 5 });
      expect(await tg.claimTgInbox()).toEqual([]);
      await due();
      if (i < 5) expect((await tg.claimTgInbox()).map((r) => r.attempts)).toEqual([i + 1]);
    }
    expect(await row("1")).toMatchObject({ attempts: 5, last_error: "BrokenDriver" });
    expect(await tg.tgInboxCounts()).toEqual({ pending: 0, held: 0, parked: 1, processed: 1 });
    expect(await tg.lastUpdateAt()).toMatch(/^\d{4}-/u);
    // retention: processed and parked bodies go after `days`
    expect([await tg.purgeTgInbox(30), await tg.expireParkedTgInbox(30)]).toEqual([0, 0]);
    await db.exec("UPDATE crm_tg_inbox SET received_at = now() - interval '31 days'");
    expect([await tg.purgeTgInbox(30), await tg.expireParkedTgInbox(30)]).toEqual([1, 1]);
    expect(await tg.lastUpdateAt()).toBeNull();
  });

  it("holds rows for a connection (no attempt counted), releases them due at once, deletes or expires them", async () => {
    await ingest(...[1, 2, 3, 4].map((n) => businessMessage(920000 + n, { message_id: n, at: AT, text: "x", connection: n <= 2 ? CONNECTION_ID : OTHER_CONNECTION_ID })));
    const rows = await tg.claimTgInbox();
    for (const r of rows) await tg.holdTgInbox(r.id, Number(r.id) <= 2 ? CONNECTION_ID : OTHER_CONNECTION_ID);
    expect(await row("1")).toMatchObject({ attempts: 0, held_connection: CONNECTION_ID });
    expect(await tg.tgInboxCounts()).toEqual({ pending: 0, held: 4, parked: 0, processed: 0 });
    expect(await tg.claimTgInbox()).toEqual([]);
    expect(await tg.releaseHeld([])).toBe(0);
    expect(await tg.releaseHeld([CONNECTION_ID])).toBe(2);
    expect((await tg.claimTgInbox()).map((r) => [r.id, r.attempts])).toEqual([["1", 1], ["2", 1]]);
    // held again (released while still undecided): held_at keeps the first hold
    await tg.holdTgInbox("1", CONNECTION_ID);
    await tg.finishTgInbox("2", { messages: 1 });
    expect(await tg.deleteHeld([OTHER_CONNECTION_ID])).toBe(2);
    expect(await tg.expireHeld(7)).toBe(0);
    await db.exec("UPDATE crm_tg_inbox SET held_at = now() - interval '8 days' WHERE held_connection IS NOT NULL");
    expect(await tg.expireHeld(7)).toBe(1);
    expect(await tg.tgInboxCounts()).toEqual({ pending: 0, held: 0, parked: 0, processed: 1 });
  });

  it("defers without counting an attempt (retry_after, 30 s doubling capped at 1 h), parks only past 7 days, and keeps a parked body only for an allowed account", async () => {
    await ingest(businessMessage(950001, { message_id: 1, at: AT, text: "x1" }));
    const wait = async (id: string) => (await db.query<{ s: number }>("SELECT round(extract(epoch FROM next_attempt_at - now()))::int AS s FROM crm_tg_inbox WHERE id = $1::bigint", [id])).rows[0]!.s;
    const result = async (id: string) => (await db.query<{ result: unknown }>("SELECT result FROM crm_tg_inbox WHERE id = $1::bigint", [id])).rows[0]!.result;
    await tg.claimTgInbox();
    // the first: 30 s, unless retry_after asks more
    expect(await tg.deferTgInbox("1", "TgApiError:RATE", { retryAfter: 90 })).toEqual({ parked: false, seconds: 90 });
    expect(await row("1")).toMatchObject({ attempts: 0, last_error: "TgApiError:RATE" });
    // then 30 s × 2^n, n = the deferrals before (at most 2^7), never past an hour; a huge retry_after is cut to a day
    const expected = [60, 120, 240, 480, 960, 1920, 3600, 3600, 3600, 3600];
    for (const [i, s] of expected.entries()) {
      await due();
      expect((await tg.claimTgInbox()).map((r) => r.attempts)).toEqual([1]);
      expect(await tg.deferTgInbox("1", "TgApiError:NETWORK"), `deferral ${i + 2}`).toEqual({ parked: false, seconds: s });
    }
    expect(await result("1")).toEqual({ deferred: 11 });
    expect(await row("1")).toMatchObject({ attempts: 0 });
    await due();
    await tg.claimTgInbox();
    expect(await tg.deferTgInbox("1", "TgApiError:RATE", { retryAfter: 10 ** 12 })).toEqual({ parked: false, seconds: 86_400 });
    expect(await wait("1")).toBe(86_400);
    // a counted failure or a hold ends the run of deferrals
    await due();
    await tg.claimTgInbox();
    expect(await tg.failTgInbox("1", "BrokenDriver")).toEqual({ parked: false });
    expect(await result("1")).toBeNull();
    await due();
    await tg.claimTgInbox();
    expect(await tg.deferTgInbox("1", "TgApiError:NETWORK")).toEqual({ parked: false, seconds: 30 });

    // 7 days old: parked at last - the body kept for an allowed account's connection, emptied otherwise (unknown, pending, denied)
    await ingest(businessMessage(950002, { message_id: 2, at: AT, text: "x2" }), businessMessage(950003, { message_id: 3, at: AT, text: "x3" }));
    expect((await tg.claimTgInbox()).map((r) => r.id)).toEqual(["2", "3"]);
    await tg.upsertConnection({ connection_id: CONNECTION_ID, owner_user_id: OWNER.id, is_enabled: true });
    await tg.upsertConnection({ connection_id: OTHER_CONNECTION_ID, owner_user_id: STRANGER.id, is_enabled: true });
    await tg.setOwner(OWNER.id, "allowed", "test");
    await db.exec("UPDATE crm_tg_inbox SET received_at = now() - interval '8 days'");
    expect(await tg.deferTgInbox("2", "TgApiError:SERVER", { connectionId: CONNECTION_ID })).toMatchObject({ parked: true });
    expect(await tg.deferTgInbox("3", "TgApiError:SERVER", { connectionId: OTHER_CONNECTION_ID })).toMatchObject({ parked: true });
    expect([(await row("2")).raw_len > 0, (await row("3")).raw_len]).toEqual([true, 0]);
    expect(await tg.tgInboxCounts()).toMatchObject({ parked: 2, pending: 1 });

    // the 5th counted failure parks the same way: unknown connection (none given) → emptied
    await ingest(businessMessage(950010, { message_id: 10, at: AT, text: "y" }), businessMessage(950011, { message_id: 11, at: AT, text: "z" }));
    for (let i = 1; i <= 5; i += 1) {
      await due();
      for (const r of await tg.claimTgInbox()) {
        if (r.id === "1") continue;
        expect(await tg.failTgInbox(r.id, "BrokenDriver", { connectionId: r.id === "4" ? CONNECTION_ID : null })).toEqual({ parked: i === 5 });
      }
    }
    expect([(await row("4")).raw_len > 0, (await row("5")).raw_len]).toEqual([true, 0]);
  });

  it("sweeps held rows of decided accounts: released for allowed, deleted for denied, kept for undecided or unknown; per-owner release and delete pick the connections themselves", async () => {
    const C3 = "test-connection-0003-not-real";
    const C9 = "test-connection-0009-not-real";
    const held = [CONNECTION_ID, C3, OTHER_CONNECTION_ID, C9];
    await ingest(...held.map((c, i) => businessMessage(960001 + i, { message_id: i + 1, at: AT, text: "x", connection: c })));
    for (const r of await tg.claimTgInbox()) await tg.holdTgInbox(r.id, held[Number(r.id) - 1]!);
    expect(await tg.sweepHeld()).toEqual({ released: 0, deleted: 0 });
    // OWNER has two connections (C3 recorded only after the first); STRANGER one; C9 is known to nobody
    await tg.upsertConnection({ connection_id: CONNECTION_ID, owner_user_id: OWNER.id, is_enabled: false });
    await tg.upsertConnection({ connection_id: OTHER_CONNECTION_ID, owner_user_id: STRANGER.id, is_enabled: true });
    expect(await tg.sweepHeld()).toEqual({ released: 0, deleted: 0 });
    await tg.upsertConnection({ connection_id: C3, owner_user_id: OWNER.id, is_enabled: true });
    expect(await tg.releaseHeldForOwner(OWNER.id)).toBe(2);
    expect(await tg.deleteHeldForOwner(String(STRANGER.id))).toBe(1);
    expect((await db.query<{ held_connection: string | null }>("SELECT held_connection FROM crm_tg_inbox ORDER BY id")).rows.map((r) => r.held_connection)).toEqual([null, null, C9]);
    expect(await tg.releaseHeldForOwner(7000000999)).toBe(0);
    // the sweep: an allowed account's (connection on or off), a denied account's, nobody's
    for (const r of await tg.claimTgInbox()) await tg.holdTgInbox(r.id, held[Number(r.id) - 1]!);
    await ingest(businessMessage(960010, { message_id: 10, at: AT, text: "x", connection: OTHER_CONNECTION_ID }));
    for (const r of await tg.claimTgInbox()) await tg.holdTgInbox(r.id, OTHER_CONNECTION_ID);
    await tg.setOwner(OWNER.id, "allowed", "test");
    await tg.setOwner(STRANGER.id, "denied", "test");
    expect(await tg.sweepHeld()).toEqual({ released: 2, deleted: 1 });
    expect(await tg.tgInboxCounts()).toEqual({ pending: 2, held: 1, parked: 0, processed: 0 });
    expect(await tg.sweepHeld()).toEqual({ released: 0, deleted: 0 });
  });

  it("empties a foreign body when finishing it, and frees update_id 48 h after a row is finished or parked", async () => {
    await ingest(businessMessage(930001, { message_id: 1, at: AT, text: "foreign" }), businessMessage(930002, { message_id: 2, at: AT, text: "ours" }), businessMessage(930003, { message_id: 3, at: AT, text: "parked" }));
    await tg.claimTgInbox();
    await tg.finishTgInbox("1", { foreign: 1 }, { blank: true });
    await tg.finishTgInbox("2", { messages: 1 });
    await db.exec("UPDATE crm_tg_inbox SET parked_at = now() WHERE id = 3");
    expect([(await row("1")).raw_len, (await row("2")).raw_len]).toEqual([0, tgJson(businessMessage(930002, { message_id: 2, at: AT, text: "ours" })).length]);
    const { rows } = await db.query<{ result: unknown }>("SELECT result FROM crm_tg_inbox WHERE id = 1");
    expect(rows[0]!.result).toEqual({ foreign: 1 });
    // within 48 h the keys hold: a redelivery is a duplicate
    expect(await tg.releaseDedupeKeys(48)).toBe(0);
    expect(await tg.insertTgInbox(930002, Buffer.from("{}"))).toEqual({ id: null, inserted: false });
    await db.exec("UPDATE crm_tg_inbox SET processed_at = processed_at - interval '49 hours', parked_at = parked_at - interval '49 hours'");
    expect(await tg.releaseDedupeKeys(48)).toBe(3);
    expect((await row("2")).update_id).toBeNull();
    // Telegram reused the id (a week without updates): the new update gets in
    expect(await tg.insertTgInbox(930002, tgJson(businessMessage(930002, { message_id: 9, at: AT, text: "new" })))).toMatchObject({ inserted: true });
    expect(await tg.releaseDedupeKeys(48)).toBe(0);
    await expect(tg.insertTgInbox(-5, Buffer.from("{}"))).rejects.toThrow(RangeError);
    expect(tgIdText("7000000101")).toBe("7000000101");
    for (const bad of [1.5, "12a", "007", 2 ** 60]) expect(() => tgIdText(bad as number | string)).toThrow(RangeError);
  });
});

describe("tg connections, allowlist and contacts", () => {
  beforeEach(async () => resetTestDb(db));

  it("records connections (rights as booleans only, names cleaned), decides owners and lists the undecided", async () => {
    const c = await tg.upsertConnection({
      connection_id: CONNECTION_ID, owner_user_id: OWNER.id, owner_chat_id: OWNER.id, owner_username: `@${OWNER.username}`, owner_name: "G9\u0000 Motors Test ",
      is_enabled: true, rights: { can_reply: true, can_read_messages: false, other: true, can_x: "yes" }, connected_at: "2026-10-15T00:00:00Z",
    });
    expect(c).toMatchObject({ connection_id: CONNECTION_ID, owner_user_id: String(OWNER.id), owner_chat_id: String(OWNER.id), owner_username: OWNER.username, owner_name: "G9  Motors Test", is_enabled: true, rights: { can_reply: true, can_read_messages: false }, connected_at: "2026-10-15T00:00:00.000Z" });
    await tg.upsertConnection({ connection_id: OTHER_CONNECTION_ID, owner_user_id: String(STRANGER.id), owner_username: STRANGER.username, owner_name: "Other Shop Test", is_enabled: false });
    expect(await tg.ownerStatus(OWNER.id)).toBe("pending");
    expect((await tg.pendingOwners()).map((o) => [o.owner_user_id, o.owner_username, o.connections, o.enabled])).toEqual([
      [String(STRANGER.id), STRANGER.username, 1, 0],
      [String(OWNER.id), OWNER.username, 1, 1],
    ]);
    await tg.setOwner(OWNER.id, "allowed", "g9crm");
    await tg.setOwner(String(STRANGER.id), "denied", "g9crm");
    expect([await tg.ownerStatus(OWNER.id), await tg.ownerStatus(STRANGER.id), await tg.ownerStatus(7000000999)]).toEqual(["allowed", "denied", "pending"]);
    expect(await tg.pendingOwners()).toEqual([]);
    expect((await tg.listConnections()).map((x) => [x.connection_id, x.owner_status, x.is_enabled])).toEqual([
      [OTHER_CONNECTION_ID, "denied", false],
      [CONNECTION_ID, "allowed", true],
    ]);
    // the connection changes: disabled, rights dropped, username removed
    await tg.upsertConnection({ connection_id: CONNECTION_ID, owner_user_id: OWNER.id, is_enabled: false, rights: {}, owner_username: null });
    expect(await tg.getConnection(CONNECTION_ID)).toMatchObject({ is_enabled: false, rights: {}, owner_username: null, owner_name: "G9  Motors Test", owner_chat_id: String(OWNER.id) });
    expect((await tg.connectionsOf(OWNER.id)).map((x) => x.connection_id)).toEqual([CONNECTION_ID]);
    expect(await tg.getConnection("unknown-connection")).toBeNull();
    await tg.setOwner(OWNER.id, "denied", "g9crm-test");
    const { rows } = await db.query<{ status: string; decided_by: string }>("SELECT status, decided_by FROM crm_tg_owners WHERE owner_user_id = $1", [OWNER.id]);
    expect(rows).toEqual([{ status: "denied", decided_by: "g9crm-test" }]);
  });

  it("keeps a customer's Telegram profile: names replaced, language and account kept when absent, last inbound only forward", async () => {
    await new CrmRepository(db).upsertCustomer({ customer_id: "CTG-00000000a1", name: "Test Buyer", channel: "telegram" });
    await tg.upsertTgContact({ customer_id: "CTG-00000000a1", tg_user_id: BUYER.id, username: BUYER.username, first_name: "Test", last_name: "Buyer", language_code: "ru", owner_user_id: OWNER.id });
    await tg.upsertTgContact({ customer_id: "CTG-00000000a1", tg_user_id: BUYER.id, username: null, first_name: "Test", last_name: null, language_code: null, owner_user_id: null });
    expect(await tg.tgContact("CTG-00000000a1")).toMatchObject({ tg_user_id: String(BUYER.id), username: null, first_name: "Test", last_name: null, language_code: "ru", owner_user_id: String(OWNER.id), last_inbound_at: null });
    await tg.touchTgInbound("CTG-00000000a1", "2026-10-15T01:00:00Z");
    await tg.touchTgInbound("CTG-00000000a1", "2026-10-14T01:00:00Z");
    expect((await tg.tgContact("CTG-00000000a1"))!.last_inbound_at).toBe("2026-10-15T01:00:00.000Z");
    await tg.upsertTgContact({ customer_id: "CTG-00000000a1", tg_user_id: BUYER.id, username: "not a username!", language_code: "русский" });
    expect(await tg.tgContact("CTG-00000000a1")).toMatchObject({ username: null, language_code: "ru" });
    expect(await tg.tgContact("CTG-none")).toBeNull();
    // the identity kinds of migration 010
    const m = new MessageRepository(db);
    expect(await m.linkIdentity("tg_user_id", String(BUYER.id), "CTG-00000000a1", AT)).toBe("CTG-00000000a1");
    expect(await m.linkIdentity("tg_username", "test_buyer_77", "CTG-00000000a1", AT)).toBe("CTG-00000000a1");
    expect(await m.findIdentity("tg_user_id", String(BUYER.id))).toBe("CTG-00000000a1");
    await expect(db.query("INSERT INTO crm_customer_identities (kind, value, customer_id) VALUES ('tg_bogus', '1', 'CTG-00000000a1')")).rejects.toThrow(/crm_customer_identities_kind_check/);
  });

  it("re-points a username to whoever holds it now (never a merge), and builds the message key per account, chat and message", async () => {
    const crm = new CrmRepository(db);
    const m = new MessageRepository(db);
    for (const id of ["CTG-00000000a1", "CTG-00000000a2"]) await crm.upsertCustomer({ customer_id: id, name: "Test Buyer", channel: "telegram" });
    const usernames = async () => (await db.query<{ value: string; customer_id: string }>("SELECT value, customer_id FROM crm_customer_identities WHERE kind = 'tg_username' ORDER BY value")).rows;
    expect(await db.transaction((q) => tg.repointTgUsername("CTG-00000000a1", "@Test_Buyer_77", AT, q))).toBe("test_buyer_77");
    expect(await usernames()).toEqual([{ value: "test_buyer_77", customer_id: "CTG-00000000a1" }]);
    // a1 renamed itself, then a2 took the old name: each name belongs to one customer, each customer keeps one name
    await db.transaction((q) => tg.repointTgUsername("CTG-00000000a1", "test_buyer_new", AT, q));
    await db.transaction((q) => tg.repointTgUsername("CTG-00000000a2", "TEST_BUYER_77", AT, q));
    expect(await usernames()).toEqual([
      { value: "test_buyer_77", customer_id: "CTG-00000000a2" },
      { value: "test_buyer_new", customer_id: "CTG-00000000a1" },
    ]);
    await db.transaction((q) => tg.repointTgUsername("CTG-00000000a2", "test_buyer_new", AT, q));
    expect(await usernames()).toEqual([{ value: "test_buyer_new", customer_id: "CTG-00000000a2" }]);
    // no (or no valid) username: only this customer's goes
    expect(await db.transaction((q) => tg.repointTgUsername("CTG-00000000a2", "ab", AT, q))).toBeNull();
    expect(await usernames()).toEqual([]);
    expect(await m.listMergeCandidates()).toEqual([]);
    expect([normalizeTgUsername(" @Some_User "), normalizeTgUsername("abcd"), normalizeTgUsername("x".repeat(33)), normalizeTgUsername("bad-name"), normalizeTgUsername(null)]).toEqual(["some_user", null, null, null, null]);
    expect(tgExternalId(OWNER.id, BUYER.id, 41)).toBe(`b:${OWNER.id}:${BUYER.id}:41`);
    expect(tgExternalId("7000000001", "7000000101", "41")).toBe("b:7000000001:7000000101:41");
    expect(() => tgExternalId(OWNER.id, BUYER.id, 1.5)).toThrow(RangeError);
  });
});

describe("tg edits, deletes and the media queue", () => {
  const messages = () => new MessageRepository(db);
  beforeEach(async () => resetTestDb(db));
  const log = async (externalId: string, o: { text?: string | null; draft?: boolean; media?: unknown[] } = {}) =>
    (await messages().insertMessage({
      channel: "telegram", external_id: externalId, direction: "in", source: "live", customer_id: null, type: o.media ? "image" : "text", sent_at: AT,
      text: o.text === undefined ? "Sorento 2019?" : o.text, draft: o.draft ?? false, media: (o.media as never) ?? null,
    }))!;

  it("locks a message by external id and applies only newer edits: older is a no-op, the same text moves edited_at, a new text keeps the old version", async () => {
    const id = await log(`b:${OWNER.id}:${BUYER.id}:41`);
    const tx = await db.transaction(async (q) => {
      const m = await tg.getForUpdate("telegram", `b:${OWNER.id}:${BUYER.id}:41`, q);
      expect(await tg.getForUpdate("telegram", "b:1:2:3", q)).toBeNull();
      return m;
    });
    expect(tx).toMatchObject({ message_id: id, text: "Sorento 2019?" });
    const edit = (edited_at: string, e: { text?: string | null; location?: Record<string, unknown>; lang?: string }) => db.transaction((q) => tg.applyEdit(id, { edited_at, ...e }, q));
    expect((await edit(AT, { text: "older" })).outcome).toBe("older");
    expect((await edit("2026-10-15T00:59:00Z", { text: "older" })).outcome).toBe("older");
    const first = await edit("2026-10-15T01:01:00Z", { text: "Sorento 2020?", lang: "en" });
    expect(first.outcome).toBe("edited");
    expect(first.message).toMatchObject({ text: "Sorento 2020?", lang: "en", data: { edited_at: "2026-10-15T01:01:00.000Z", edits: [{ at: "2026-10-15T01:00:00.000Z", text: "Sorento 2019?" }] } });
    expect((await edit("2026-10-15T01:01:00Z", { text: "same moment" })).outcome).toBe("older");
    const same = await edit("2026-10-15T01:02:00Z", { text: "Sorento 2020?" });
    expect(same.outcome).toBe("same");
    expect(same.message.data.edits).toHaveLength(1);
    for (let i = 0; i < 12; i += 1) await edit(`2026-10-15T01:${String(10 + i).padStart(2, "0")}:00Z`, { text: `version ${i}` });
    const stored = (await messages().getMessage(id))!;
    expect(stored.text).toBe("version 11");
    expect((stored.data.edits as unknown[]).length).toBe(TG_EDITS_KEPT);
    expect((stored.data.edits as Array<{ text: string }>).at(-1)!.text).toBe("version 10");
    expect(stored.data.edited_at).toBe("2026-10-15T01:21:00.000Z");
    // a live location: only data.location changes
    const live = await edit("2026-10-15T02:00:00Z", { location: { latitude: 37.5, longitude: 127.0 } });
    expect(live.outcome).toBe("location");
    expect(live.message.text).toBe("version 11");
    expect((await messages().getMessage(id))!.data).toMatchObject({ location: { latitude: 37.5, longitude: 127.0 }, edited_at: "2026-10-15T02:00:00.000Z" });
    await expect(db.transaction((q) => tg.applyEdit("M-missing", { edited_at: AT }, q))).rejects.toThrow(RangeError);
  });

  it("marks deletes once, keeps the text, takes a deleted message out of its draft and skips unknown ids", async () => {
    const a = await log("b:1:2:10", { draft: true });
    const b = await log("b:1:2:11");
    const first = await db.transaction((q) => tg.markDeleted("telegram", ["b:1:2:10", "b:1:2:11", "b:1:2:99"], "2026-10-15T03:00:00Z", q));
    expect(first).toEqual([
      { message_id: a, external_id: "b:1:2:10", was_draft: true, newly: true },
      { message_id: b, external_id: "b:1:2:11", was_draft: false, newly: true },
    ]);
    const again = await db.transaction((q) => tg.markDeleted("telegram", ["b:1:2:10"], "2026-10-15T04:00:00Z", q));
    expect(again).toEqual([{ message_id: a, external_id: "b:1:2:10", was_draft: false, newly: false }]);
    expect(await messages().getMessage(a)).toMatchObject({ text: "Sorento 2019?", draft: false, inquiry_id: null, data: { deleted_at: "2026-10-15T03:00:00.000Z" } });
    // an id the log has not seen leaves a mark (the first delete wins) for its message to find when it comes; 8 days
    const marks = async () =>
      (await db.query<{ external_id: string; deleted_at: Date | string }>("SELECT external_id, deleted_at FROM crm_tg_deleted ORDER BY external_id")).rows.map((r) => [
        r.external_id, new Date(r.deleted_at).toISOString(),
      ]);
    expect(await marks()).toEqual([["b:1:2:99", "2026-10-15T03:00:00.000Z"]]);
    expect(await db.transaction((q) => tg.markDeleted("telegram", ["b:1:2:98", "b:1:2:99", "b:1:2:98"], "2026-10-15T05:00:00Z", q))).toEqual([]);
    expect(await marks()).toEqual([["b:1:2:98", "2026-10-15T05:00:00.000Z"], ["b:1:2:99", "2026-10-15T03:00:00.000Z"]]);
    expect([await tg.deleteMark("b:1:2:99"), await tg.deleteMark("b:1:2:10")]).toEqual(["2026-10-15T03:00:00.000Z", null]);
    expect(await tg.expireDeleteMarks()).toBe(0);
    await db.exec("UPDATE crm_tg_deleted SET created_at = now() - interval '9 days' WHERE external_id = 'b:1:2:99'");
    expect(await tg.expireDeleteMarks()).toBe(1);
    expect(await marks()).toEqual([["b:1:2:98", "2026-10-15T05:00:00.000Z"]]);
    expect(await db.transaction((q) => tg.markDeleted("whatsapp", ["b:1:2:11"], AT, q))).toEqual([]);
    expect(await tg.deleteMark("b:1:2:11")).toBeNull(); // marks are Telegram's only
    expect(await db.transaction((q) => tg.markDeleted("telegram", [], AT, q))).toEqual([]);
  });

  it("queues attachments once, leases them, stores (marking the message's media item), fails after 5 attempts, skips the rest", async () => {
    const id = await log("b:1:2:20", { media: [{ kind: "image", mime_type: "image/jpeg", size: 120_000, file_unique_id: "test-uniq-p1" }, { kind: "document", mime_type: "application/pdf", size: 5, file_unique_id: "test-uniq-d1", filename: "spec.pdf" }] });
    const photo = tgPhoto("p1").at(-1)!;
    const doc = tgFile("d1");
    const rows = [
      { message_id: id, idx: 0, file_id: String(photo.file_id), file_unique_id: "test-uniq-p1", kind: "image", mime_type: "image/jpeg", size: 120_000 },
      { message_id: id, idx: 1, file_id: String(doc.file_id), file_unique_id: "test-uniq-d1", kind: "document", mime_type: "application/pdf", size: 5 },
    ];
    expect(await tg.addMedia(rows)).toBe(2);
    expect(await tg.addMedia(rows)).toBe(0);
    const claimed = await tg.claimMedia(5, 300);
    expect(claimed.map((r) => [r.idx, r.kind, r.size, r.attempts])).toEqual([[0, "image", 120_000, 1], [1, "document", 5, 1]]);
    expect(await tg.claimMedia()).toEqual([]);
    await tg.finishMedia(claimed[0]!.id, { status: "stored", object_name: "media/telegram/2026/10/test-uniq-p1.jpg", sha256: "a".repeat(64), stored_size: 120_000 });
    const media = (await messages().getMessage(id))!.media!;
    expect(media[0]).toEqual({ kind: "image", mime_type: "image/jpeg", size: 120_000, file_unique_id: "test-uniq-p1", stored: true, sha256: "a".repeat(64) });
    expect(media[1]).not.toHaveProperty("stored");
    expect(JSON.stringify(media)).not.toContain("media/telegram");
    for (let i = 1; i <= TG_MEDIA_MAX_ATTEMPTS; i += 1) {
      expect(await tg.failMedia(claimed[1]!.id, "TgApiError")).toEqual({ failed: i === TG_MEDIA_MAX_ATTEMPTS });
      await db.exec("UPDATE crm_tg_media SET next_attempt_at = now() - interval '1 second'");
      if (i < TG_MEDIA_MAX_ATTEMPTS) expect((await tg.claimMedia()).map((r) => r.attempts)).toEqual([i + 1]);
    }
    expect(await tg.claimMedia()).toEqual([]);
    const other = await log("b:1:2:21", { media: [{ kind: "audio" }] });
    await tg.addMedia([{ message_id: other, idx: 0, file_id: "test-file-id-v1-not-real", file_unique_id: "test-uniq-v1", kind: "audio" }]);
    expect(await tg.skipPendingMedia()).toBe(1);
    expect(await tg.mediaCounts()).toEqual({ pending: 0, stored: 1, too_large: 0, failed: 1, skipped: 1 });
    const { rows: errs } = await db.query<{ last_error: string | null; status: string }>("SELECT last_error, status FROM crm_tg_media ORDER BY id");
    expect(errs).toEqual([{ last_error: null, status: "stored" }, { last_error: "TgApiError", status: "failed" }, { last_error: null, status: "skipped" }]);
    // a stored outcome whose media item does not exist leaves the message alone
    const bare = await log("b:1:2:22", { text: "no media" });
    await tg.addMedia([{ message_id: bare, idx: 3, file_id: "test-file-id-x-not-real", file_unique_id: "test-uniq-x", kind: "document" }]);
    const [x] = await tg.claimMedia();
    await tg.finishMedia(x!.id, { status: "stored", sha256: "b".repeat(64) });
    expect((await messages().getMessage(bare))!.media).toBeNull();
  });

  it("retries temporary failures past 5 attempts (retry_after, the exponent capped), fails them only at 7 days; requeues failed rows", async () => {
    const id = await log("b:1:2:30", { media: [{ kind: "image", file_unique_id: "test-uniq-r1" }] });
    await tg.addMedia([{ message_id: id, idx: 0, file_id: "test-file-id-r1-not-real", file_unique_id: "test-uniq-r1", kind: "image" }]);
    const state = async () => (await db.query<{ status: string; attempts: number; hard_attempts: number; last_error: string | null; wait: number }>(
      "SELECT status, attempts, hard_attempts, last_error, round(extract(epoch FROM next_attempt_at - now()))::int AS wait FROM crm_tg_media")).rows[0]!;
    const claim = async () => {
      await db.exec("UPDATE crm_tg_media SET next_attempt_at = now() - interval '1 second' WHERE status = 'pending'");
      return (await tg.claimMedia())[0]!;
    };
    // 30 s, 60 s, … at most an hour; never failed by the count
    const waits: number[] = [];
    for (let i = 1; i <= 12; i += 1) {
      const r = await claim();
      expect(await tg.failMedia(r.id, "TgApiError:NETWORK", { transient: true })).toEqual({ failed: false });
      waits.push((await state()).wait);
    }
    expect(waits).toEqual([30, 60, 120, 240, 480, 960, 1920, 3600, 3600, 3600, 3600, 3600]);
    // retry_after when it asks more (a day at most)
    let r = await claim();
    expect(await tg.failMedia(r.id, "TgApiError:RATE", { transient: true, retryAfter: 7200 })).toEqual({ failed: false });
    expect((await state()).wait).toBe(7200);
    r = await claim();
    await tg.failMedia(r.id, "TgApiError:RATE", { transient: true, retryAfter: 10 ** 12 });
    expect((await state()).wait).toBe(86_400);
    // 1000 attempts: no interval overflow
    await db.exec("UPDATE crm_tg_media SET attempts = 999");
    r = await claim();
    expect(await tg.failMedia(r.id, "TgApiError:SERVER", { transient: true })).toEqual({ failed: false });
    expect(await state()).toMatchObject({ status: "pending", attempts: 1000, hard_attempts: 0, wait: 3600 });
    // errors about the file after that: only they count toward the 5 - the 1000 temporary tries before do not, nor
    // one in between; the backoff still runs on every try
    for (let i = 1; i <= TG_MEDIA_MAX_ATTEMPTS; i += 1) {
      r = await claim();
      expect(await tg.failMedia(r.id, "TgApiError:INPUT"), `about the file ${i}`).toEqual({ failed: i === TG_MEDIA_MAX_ATTEMPTS });
      if (i === 2) {
        r = await claim();
        expect(await tg.failMedia(r.id, "TgApiError:NETWORK", { transient: true })).toEqual({ failed: false });
      }
    }
    expect(await state()).toMatchObject({ status: "failed", attempts: 1006, hard_attempts: TG_MEDIA_MAX_ATTEMPTS, last_error: "TgApiError:INPUT", wait: 3600 });
    expect(await tg.requeueFailedMedia()).toBe(1);
    expect(await state()).toMatchObject({ status: "pending", attempts: 0, hard_attempts: 0, last_error: null });
    expect((await state()).wait).toBeLessThanOrEqual(0);
    // 7 days old: a temporary error fails it at last
    await db.exec("UPDATE crm_tg_media SET created_at = now() - interval '8 days'");
    r = await claim();
    expect(await tg.failMedia(r.id, "GcsError", { transient: true })).toEqual({ failed: true });
    // the guard: an outcome for a file the row no longer holds (an edit replaced it meanwhile) records nothing
    expect(await tg.requeueFailedMedia()).toBe(1);
    r = await claim();
    await db.exec("UPDATE crm_tg_media SET hard_attempts = 3");
    expect(await tg.replaceMedia({ message_id: id, idx: 0, file_id: "test-file-id-r2-not-real", file_unique_id: "test-uniq-r2", kind: "image", mime_type: "image/png", size: 7 })).toBe(true);
    expect(await tg.failMedia(r.id, "TgApiError:INPUT", { fileUniqueId: "test-uniq-r1" })).toEqual({ failed: false });
    await tg.finishMedia(r.id, { status: "stored", object_name: "media/telegram/2026/10/test-uniq-r1.jpg", sha256: "d".repeat(64), stored_size: 9 }, { fileUniqueId: "test-uniq-r1" });
    // the new file starts afresh: both counts 0
    expect((await db.query("SELECT file_id, file_unique_id, kind, mime_type, size::int AS size, status, attempts, hard_attempts, object_name, sha256, last_error FROM crm_tg_media")).rows).toEqual([
      { file_id: "test-file-id-r2-not-real", file_unique_id: "test-uniq-r2", kind: "image", mime_type: "image/png", size: 7, status: "pending", attempts: 0, hard_attempts: 0, object_name: null, sha256: null, last_error: null },
    ]);
    expect((await messages().getMessage(id))!.media![0]).not.toHaveProperty("stored");
    // the same file again: nothing to re-queue; a row not queued yet is added
    expect(await tg.replaceMedia({ message_id: id, idx: 0, file_id: "test-file-id-r2b-not-real", file_unique_id: "test-uniq-r2", kind: "image" })).toBe(false);
    expect(await tg.replaceMedia({ message_id: id, idx: 1, file_id: "test-file-id-r3-not-real", file_unique_id: "test-uniq-r3", kind: "document" })).toBe(true);
    expect(await tg.mediaCounts()).toMatchObject({ pending: 2, failed: 0 });
  });

  it("an edit with another attachment replaces media[0] and type, keeping the earlier item with the text in data.edits; the same attachment is only a text edit", async () => {
    const first = { kind: "image", mime_type: "image/jpeg", size: 100, file_unique_id: "test-uniq-e1", stored: true, sha256: "e".repeat(64) };
    const id = await log("b:1:2:40", { text: "this one", media: [first] });
    const edit = (edited_at: string, e: Omit<Parameters<TelegramRepository["applyEdit"]>[1], "edited_at">) => db.transaction((q) => tg.applyEdit(id, { edited_at, ...e }, q));
    // the same file with a new caption: a text edit, media untouched
    const caption = await edit("2026-10-15T01:01:00Z", { text: "this one!", media: { kind: "image", mime_type: "image/jpeg", size: 100, file_unique_id: "test-uniq-e1" }, type: "image" });
    expect(caption).toMatchObject({ outcome: "edited", replaced: false, message: { text: "this one!", media: [first], data: { edits: [{ at: "2026-10-15T01:00:00.000Z", text: "this one" }] } } });
    expect((caption.message.data.edits as unknown[])[0]).not.toHaveProperty("media");
    // the same caption and file: "same"
    expect(await edit("2026-10-15T01:02:00Z", { text: "this one!", media: { kind: "image", file_unique_id: "test-uniq-e1" } })).toMatchObject({ outcome: "same", replaced: false });
    // another photo, the same caption: replaced, the earlier item (stored, sha256) kept with the text
    const second = { kind: "image", mime_type: "image/jpeg", size: 120, file_unique_id: "test-uniq-e2" };
    const photo = await edit("2026-10-15T01:03:00Z", { text: "this one!", media: second, type: "image" });
    expect(photo).toMatchObject({ outcome: "edited", replaced: true, message: { text: "this one!", type: "image", media: [second] } });
    expect((photo.message.data.edits as unknown[]).at(-1)).toEqual({ at: "2026-10-15T01:02:00.000Z", text: "this one!", media: first });
    // a document in its place: another kind and type
    const doc = { kind: "document", mime_type: "application/pdf", size: 5, file_unique_id: "test-uniq-e3", filename: "spec.pdf" };
    expect(await edit("2026-10-15T01:04:00Z", { text: "the spec", media: doc, type: "document" })).toMatchObject({ outcome: "edited", replaced: true });
    const stored = (await messages().getMessage(id))!;
    expect(stored).toMatchObject({ type: "document", text: "the spec", media: [doc] });
    expect((stored.data.edits as unknown[]).at(-1)).toEqual({ at: "2026-10-15T01:03:00.000Z", text: "this one!", media: second });
    // an older one changes nothing
    expect(await edit("2026-10-15T01:00:30Z", { text: "late", media: { kind: "image", file_unique_id: "test-uniq-late" }, type: "image" })).toMatchObject({ outcome: "older", replaced: false });
    expect((await messages().getMessage(id))!.media).toEqual([doc]);
  });
});

// ------------------------------------------------------------------ the same storage on a real PostgreSQL 16 (node-postgres)

const BIN = process.env.CRM_TEST_PG_BIN ?? "/usr/lib/postgresql/16/bin";
const isRoot = userInfo().uid === 0;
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
const pgOwner = isRoot ? postgresUid() : null;
const noLivePg = !existsSync(join(BIN, "initdb")) ? `no PostgreSQL server binaries in ${BIN}` : !vectorInstalled() ? "pgvector is not installed" : isRoot && !pgOwner ? "running as root without a postgres user" : null;
const pgRun = (cmd: string, args: string[]): string => {
  const [file, argv] = isRoot ? ["runuser", ["-u", "postgres", "--", join(BIN, cmd), ...args]] : [join(BIN, cmd), args];
  return execFileSync(file, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
};
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });

describe.skipIf(noLivePg !== null)(`tg storage on live PostgreSQL (${noLivePg ?? BIN})`, () => {
  let dir = "";
  let data = "";
  let pg: Db | null = null;
  let started = false;

  beforeAll(async () => {
    dir = mkdtempSync(join(process.env.CRM_TEST_PG_DIR ?? tmpdir(), "crm-tg-pg-"));
    if (pgOwner) {
      chownSync(dir, pgOwner.uid, pgOwner.gid);
      try {
        execFileSync("runuser", ["-u", "postgres", "--", "test", "-w", dir], { stdio: "ignore" });
      } catch {
        rmSync(dir, { recursive: true, force: true });
        dir = mkdtempSync("/tmp/crm-tg-pg-");
        chownSync(dir, pgOwner.uid, pgOwner.gid);
      }
    }
    data = join(dir, "data");
    pgRun("initdb", ["-D", data, "-U", "crm_test", "--auth=trust", "-E", "UTF8", "--no-locale", "--no-sync"]);
    const port = await freePort();
    pgRun("pg_ctl", ["-D", data, "-l", join(dir, "server.log"), "-w", "-t", "60", "-o", `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, "start"]);
    started = true;
    const admin = pgDb(`postgresql://crm_test@127.0.0.1:${port}/postgres`, { max: 1 });
    await admin.query("CREATE DATABASE crm");
    await admin.close();
    pg = pgDb(`postgresql://crm_test@127.0.0.1:${port}/crm`, { max: 4 });
    await migrate(pg);
  }, 120_000);

  afterAll(async () => {
    await pg?.close();
    if (started) pgRun("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it("through node-postgres: two workers claim disjoint rows, and ids, bytes, jsonb, edits, deletes and media read back as on PGlite", async () => {
    const live = new TelegramRepository(pg!);
    const sent = Array.from({ length: 10 }, (_, i) => businessMessage(940001 + i, { message_id: 1 + i, at: AT, text: `text ${i}` }));
    for (const u of sent) expect((await live.insertTgInbox(u.update_id, tgJson(u))).inserted).toBe(true);
    expect(await live.insertTgInbox(940001, Buffer.from("{}"))).toEqual({ id: null, inserted: false });
    const [a, b] = await Promise.all([live.claimTgInbox(6), live.claimTgInbox(6)]);
    const ids = [...a, ...b].map((r) => r.id);
    expect(new Set(ids).size).toBe(10);
    expect(ids.every((id) => typeof id === "string")).toBe(true);
    const first = [...a, ...b].find((r) => r.id === "1")!;
    expect(first.raw.equals(tgJson(sent[0]))).toBe(true);
    await live.finishTgInbox("1", { foreign: 1 }, { blank: true });
    await live.holdTgInbox("2", CONNECTION_ID);
    expect(await live.tgInboxCounts()).toEqual({ pending: 8, held: 1, parked: 0, processed: 1 });
    expect(await live.releaseHeld([CONNECTION_ID])).toBe(1);

    await live.upsertConnection({ connection_id: CONNECTION_ID, owner_user_id: OWNER.id, owner_chat_id: OWNER.id, owner_username: OWNER.username, owner_name: "G9 Motors Test", is_enabled: true, rights: { can_reply: true } });
    expect(await live.getConnection(CONNECTION_ID)).toMatchObject({ owner_user_id: String(OWNER.id), owner_chat_id: String(OWNER.id), rights: { can_reply: true } });
    expect((await live.pendingOwners()).map((o) => o.owner_user_id)).toEqual([String(OWNER.id)]);
    await live.setOwner(String(OWNER.id), "allowed", "g9crm");
    expect((await live.listConnections()).map((c) => c.owner_status)).toEqual(["allowed"]);

    await new CrmRepository(pg!).upsertCustomer({ customer_id: "CTG-00000000b1", name: "Test Buyer", channel: "telegram" });
    await pg!.transaction(async (q) => {
      await live.upsertTgContact({ customer_id: "CTG-00000000b1", tg_user_id: BUYER.id, username: BUYER.username, first_name: "Test", language_code: "ru", owner_user_id: OWNER.id }, q);
      await live.touchTgInbound("CTG-00000000b1", AT, q);
      expect(await live.repointTgUsername("CTG-00000000b1", BUYER.username, AT, q)).toBe(BUYER.username);
    });
    expect(await live.tgContact("CTG-00000000b1")).toMatchObject({ tg_user_id: String(BUYER.id), owner_user_id: String(OWNER.id), last_inbound_at: "2026-10-15T01:00:00.000Z" });

    const msgs = new MessageRepository(pg!);
    const ext = tgExternalId(OWNER.id, BUYER.id, 41);
    const id = (await msgs.insertMessage({ channel: "telegram", external_id: ext, direction: "in", source: "live", customer_id: "CTG-00000000b1", type: "image", sent_at: AT, text: "photo of the car", draft: true, media: [{ kind: "image", mime_type: "image/jpeg" }] }))!;
    const edited = await pg!.transaction(async (q) => {
      const m = await live.getForUpdate("telegram", ext, q);
      return live.applyEdit(m!.message_id, { edited_at: "2026-10-15T01:05:00Z", text: "photo of the car, 2019" }, q);
    });
    expect(edited).toMatchObject({ outcome: "edited", message: { text: "photo of the car, 2019", data: { edits: [{ at: "2026-10-15T01:00:00.000Z", text: "photo of the car" }] } } });
    expect(await pg!.transaction((q) => live.markDeleted("telegram", [ext], "2026-10-15T02:00:00Z", q))).toEqual([{ message_id: id, external_id: ext, was_draft: true, newly: true }]);
    // an id the log has not seen yet: a delete mark, read back as the same instant
    const early = tgExternalId(OWNER.id, BUYER.id, 42);
    expect(await pg!.transaction((q) => live.markDeleted("telegram", [ext, early, early], "2026-10-15T02:30:00Z", q))).toEqual([{ message_id: id, external_id: ext, was_draft: false, newly: false }]);
    expect([await live.deleteMark(early), await live.deleteMark(ext)]).toEqual(["2026-10-15T02:30:00.000Z", null]);
    expect(await live.expireDeleteMarks()).toBe(0);
    await live.addMedia([{ message_id: id, idx: 0, file_id: "test-file-id-live-not-real", file_unique_id: "test-uniq-live", kind: "image", mime_type: "image/jpeg", size: 2048 }]);
    const [media] = await live.claimMedia();
    expect(media).toMatchObject({ idx: 0, size: 2048, attempts: 1 });
    await live.finishMedia(media!.id, { status: "stored", object_name: "media/telegram/2026/10/test-uniq-live.jpg", sha256: "c".repeat(64), stored_size: 2048 });
    expect((await msgs.getMessage(id))!.media).toEqual([{ kind: "image", mime_type: "image/jpeg", stored: true, sha256: "c".repeat(64) }]);
    expect(await live.mediaCounts()).toMatchObject({ stored: 1, pending: 0 });

    // the review fixes' statements on PostgreSQL 16: a replaced attachment re-queued, temporary failures past the
    // count with retry_after, the requeue; deferrals, parking with the body rule, the sweep and the per-owner release
    const replaced = await pg!.transaction(async (q) =>
      live.applyEdit(id, { edited_at: "2026-10-15T03:00:00Z", text: "photo of the car, 2019", media: { kind: "image", mime_type: "image/jpeg", file_unique_id: "test-uniq-live2" }, type: "image" }, q),
    );
    expect(replaced).toMatchObject({ outcome: "edited", replaced: true, message: { media: [{ file_unique_id: "test-uniq-live2" }] } });
    expect(await live.replaceMedia({ message_id: id, idx: 0, file_id: "test-file-id-live2-not-real", file_unique_id: "test-uniq-live2", kind: "image" })).toBe(true);
    for (let i = 0; i < 6; i += 1) {
      await pg!.query("UPDATE crm_tg_media SET next_attempt_at = now() - interval '1 second' WHERE status = 'pending'");
      const [m] = await live.claimMedia();
      expect(await live.failMedia(m!.id, "TgApiError:RATE", { transient: true, retryAfter: 120, fileUniqueId: "test-uniq-live2" })).toEqual({ failed: false });
    }
    // then an error about the file: the first of its 5 (the six temporary tries are not counted there)
    await pg!.query("UPDATE crm_tg_media SET next_attempt_at = now() - interval '1 second' WHERE status = 'pending'");
    const [hard] = await live.claimMedia();
    expect(await live.failMedia(hard!.id, "TgApiError:INPUT", { fileUniqueId: "test-uniq-live2" })).toEqual({ failed: false });
    expect((await pg!.query("SELECT attempts, hard_attempts FROM crm_tg_media")).rows).toEqual([{ attempts: 7, hard_attempts: 1 }]);
    await pg!.query("UPDATE crm_tg_media SET status = 'failed'");
    expect(await live.requeueFailedMedia()).toBe(1);
    expect((await pg!.query("SELECT attempts, hard_attempts FROM crm_tg_media")).rows).toEqual([{ attempts: 0, hard_attempts: 0 }]);
    expect(await live.mediaCounts()).toMatchObject({ pending: 1, failed: 0 });
    await pg!.query("UPDATE crm_tg_inbox SET next_attempt_at = now() - interval '1 second' WHERE processed_at IS NULL");
    const ids3 = (await live.claimTgInbox(20)).map((r) => r.id);
    expect(ids3.length).toBeGreaterThanOrEqual(3);
    expect(await live.deferTgInbox(ids3[0]!, "TgApiError:NETWORK", { retryAfter: 45, connectionId: CONNECTION_ID })).toEqual({ parked: false, seconds: 45 });
    await pg!.query("UPDATE crm_tg_inbox SET received_at = now() - interval '8 days' WHERE id = $1::bigint", [ids3[1]]);
    expect(await live.deferTgInbox(ids3[1]!, "TgApiError:NETWORK", { connectionId: "test-connection-unknown-not-real" })).toMatchObject({ parked: true });
    expect((await pg!.query<{ n: number }>("SELECT length(raw)::int AS n FROM crm_tg_inbox WHERE id = $1::bigint", [ids3[1]])).rows).toEqual([{ n: 0 }]);
    await live.holdTgInbox(ids3[2]!, CONNECTION_ID);
    expect(await live.sweepHeld()).toEqual({ released: 1, deleted: 0 });
    await live.holdTgInbox(ids3[2]!, CONNECTION_ID);
    expect(await live.releaseHeldForOwner(OWNER.id)).toBe(1);
    await live.holdTgInbox(ids3[2]!, CONNECTION_ID);
    expect(await live.deleteHeldForOwner(String(OWNER.id))).toBe(1);

    // the webhook writing through node-postgres
    const server = await startTgWebhookServer(tgWebhookConfig(), live, { port: 0, log: () => {} });
    try {
      expect(await postTg(server, businessMessage(940100, { message_id: 99, at: AT, text: "live" }))).toMatchObject({ status: 200, text: "ok" });
      expect(await postTg(server, businessMessage(940100, { message_id: 99, at: AT, text: "live" }))).toMatchObject({ status: 200, text: "ok" });
    } finally {
      await new Promise((r) => server.close(r));
    }
    expect((await pg!.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_tg_inbox WHERE update_id = 940100")).rows[0]!.n).toBe(1);
  }, 60_000);
});
