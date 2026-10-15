import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TgBusinessConnection } from "@crm/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GcsClient } from "../src/cloud/gcs.js";
import { CrmRepository, MessageRepository, type Db } from "../src/storage/index.js";
import { TelegramRepository, tgExternalId } from "../src/storage/telegram.js";
import { TG_FILE_MAX_BYTES, TgApiError, TgBotApi, type TgBotApiLike } from "../src/telegram/bot-api.js";
import { tgCommand } from "../src/telegram/cli.js";
import { tgContentOf } from "../src/telegram/content.js";
import { runTgWorkerLoop, TelegramInbound, tgConnectionInput, tgMediaContentType, tgMediaObjectName, type TgInboundOptions } from "../src/telegram/inbound.js";
import { buildTgStatus, TgRemoteStatus, writeTgStatusFile } from "../src/telegram/status.js";
import { startTgWebhookServer } from "../src/telegram/webhook-server.js";
import { Secret } from "../src/whatsapp/config.js";
import { WhatsAppInbound } from "../src/whatsapp/inbound.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { startGcsMock } from "./helpers/gcs-mock.js";
import { fail, ok, startTgApiMock } from "./helpers/tg-api-mock.js";
import {
  BOT,
  BOT_ID,
  BOT_USERNAME,
  BUYER,
  BUYER2,
  businessConnection,
  businessConnectionObject,
  businessMessage,
  CONNECTION_ID,
  deletedBusinessMessages,
  editedBusinessMessage,
  OTHER_CONNECTION_ID,
  OWNER,
  postTg,
  privateChat,
  STRANGER,
  TG_SECRET,
  TG_TOKEN,
  tgFile,
  tgJson,
  tgMessage,
  tgPhoto,
  tgUser,
  tgWebhookConfig,
  unix,
  type TgConnectionOpts,
  type TgMessageOpts,
  type TgPerson,
} from "./helpers/tg.js";
import { metaJson, textEnvelope } from "./helpers/wa.js";

let db: Db;
let tg: TelegramRepository;
let messages: MessageRepository;
let crm: CrmRepository;
let clock: Date;
let lines: string[];
let uid = 1000;

beforeAll(async () => {
  db = await openTestDb();
  tg = new TelegramRepository(db);
  messages = tg.messages;
  crm = new CrmRepository(db);
});
beforeEach(async () => {
  await resetTestDb(db);
  clock = new Date("2026-10-10T06:00:30Z");
  lines = [];
});
afterAll(async () => db?.close());

const AT = "2026-10-10T06:00:00Z";
const t = (s: number) => `2026-10-10T06:00:${String(s).padStart(2, "0")}Z`;
const nextId = () => (uid += 1);
const worker = (over: TgInboundOptions = {}) => new TelegramInbound(db, { now: () => clock, log: (l) => lines.push(l), ...over });
const run = (over: TgInboundOptions = {}) => worker(over).runOnce();
const ingest = async (...updates: Array<Record<string, unknown>>) => {
  for (const u of updates) await tg.insertTgInbox(u.update_id as number, tgJson(u));
};
const msg = (o: TgMessageOpts) => businessMessage(nextId(), o);
const count = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;
const customerOf = (p: TgPerson) => messages.findIdentity("tg_user_id", String(p.id));
const ext = (messageId: number, customer: TgPerson = BUYER, owner: TgPerson = OWNER) => tgExternalId(owner.id, customer.id, messageId);
const logged = async (messageId: number, customer: TgPerson = BUYER) => (await messages.getMessageByExternalId("telegram", ext(messageId, customer)))!;
const due = () => db.exec("UPDATE crm_tg_inbox SET next_attempt_at = now() - interval '1 second' WHERE processed_at IS NULL");
/** The business account's connection (no update needed) and its decision. */
async function connected(o: TgConnectionOpts = {}, decision: "allowed" | "denied" | null = "allowed"): Promise<void> {
  await tg.upsertConnection(tgConnectionInput(TgBusinessConnection.parse(businessConnectionObject(o))));
  if (decision) await tg.setOwner((o.owner ?? OWNER).id, decision, "test");
}
/** The test database for tgCommand, which closes what it opened. */
const shared = (): Db => ({ query: (s, p) => db.query(s, p), exec: (s) => db.exec(s), transaction: (fn) => db.transaction(fn), close: async () => {} });
const routes = (mock: { requests: Array<{ route: string }> }) => mock.requests.map((r) => r.route);
const command = (o: TgMessageOpts & { name: string; length: number }) => ({ ...o, text: o.text ?? o.name, extra: { ...(o.extra ?? {}), entities: [{ type: "bot_command", offset: 0, length: o.length }] } });

describe("tg-worker: inbox", () => {
  it("claims under a lease, backs off, parks after 5 attempts and keeps only the error class", async () => {
    await connected();
    await ingest(msg({ message_id: 1, at: AT, text: "Kia Morning 2018" }));
    class Failing extends TelegramInbound {
      override async processUpdate(): Promise<never> {
        throw Object.assign(new Error(`duplicate key (value)=(${BUYER.id}) Test Buyer`), { name: "BrokenDriver" });
      }
    }
    const failing = new Failing(db, { now: () => clock, log: (l) => lines.push(l) });
    for (let i = 1; i <= 5; i += 1) {
      expect(await failing.runOnce()).toMatchObject({ inbox_rows: 1, failed_rows: 1, parked_rows: i === 5 ? 1 : 0 });
      // the lease / backoff keeps the row away until it is due again
      expect((await failing.runOnce()).inbox_rows).toBe(0);
      await due();
    }
    expect(await tg.tgInboxCounts()).toEqual({ pending: 0, held: 0, parked: 1, processed: 0 });
    expect((await db.query("SELECT last_error, attempts FROM crm_tg_inbox")).rows).toEqual([{ last_error: "BrokenDriver", attempts: 5 }]);
    expect(lines.join("\n")).not.toMatch(new RegExp(`${BUYER.id}|Test Buyer|duplicate key`));
    // a working worker never sees the parked row
    expect((await run()).inbox_rows).toBe(0);
    await ingest(msg({ message_id: 2, at: AT, text: "hello" }));
    expect(await run()).toMatchObject({ inbox_rows: 1, messages: 1, failed_rows: 0 });
  });
});

describe("tg-worker: business accounts (the allowlist)", () => {
  it("holds an undecided account's updates until tg-allow; the next pass logs them; rights beyond reading are flagged", async () => {
    await ingest(businessConnection(nextId()), msg({ message_id: 1, at: AT, text: "Do you have Kia Sorento 2019?" }), deletedBusinessMessages(nextId(), [5]));
    expect(await run()).toMatchObject({ inbox_rows: 3, connections: 1, held: 2, messages: 0, failed_rows: 0 });
    expect(lines).toContain("tg-worker connection enabled owner=pending rights=none");
    expect(await tg.tgInboxCounts()).toEqual({ pending: 0, held: 2, parked: 0, processed: 1 });
    expect(await count("crm_customers")).toBe(0);
    expect(await count("crm_tg_contacts")).toBe(0);
    // a held row is no attempt: the claim's count is given back
    expect((await db.query<{ attempts: number }>("SELECT attempts FROM crm_tg_inbox WHERE held_connection IS NOT NULL")).rows.map((r) => r.attempts)).toEqual([0, 0]);

    // sudo g9crm tg allow (the only account waiting)
    const out: string[] = [];
    expect(await tgCommand("tg-allow", {}, {}, { openDb: async () => shared(), out: (l) => out.push(l), err: (l) => out.push(l) })).toBe(0);
    expect(out.join("\n")).toContain(`허용했습니다: @g9_motors_test (G9 Motors Test) · 사용자 ID ${OWNER.id}`);
    expect(out.join("\n")).toContain("보류했던 업데이트 2건");
    const r = await run();
    expect(r).toMatchObject({ inbox_rows: 2, messages: 1, customers_created: 1, held: 0, ignored: 1 });
    expect(await logged(1)).toMatchObject({ direction: "in", text: "Do you have Kia Sorento 2019?", draft: true });
    expect(await tg.tgInboxCounts()).toEqual({ pending: 0, held: 0, parked: 0, processed: 3 });

    // the account grants more than reading and replying: logged with a hint, counted in the status
    await ingest(businessConnection(nextId(), { rights: { can_reply: true, can_delete_all_messages: true, can_transfer_stars: true, can_read_messages: false } }));
    expect(await run()).toMatchObject({ connections: 1, released: 0 });
    const joined = lines.join("\n");
    expect(joined).toContain("tg-worker connection enabled owner=allowed rights=can_delete_all_messages,can_reply,can_transfer_stars");
    expect(joined).toContain("rights beyond reading: can_delete_all_messages,can_transfer_stars — 권한을 줄이세요");
    for (const s of [String(OWNER.id), CONNECTION_ID, "g9_motors_test", "G9 Motors", "Sorento"]) expect(joined).not.toContain(s);
  });

  it("empties a denied account's updates, a group chat and an unsubscribed kind (foreign, ignored); a connection that is off holds until it is on", async () => {
    // a stranger connected the public bot to their own business account, then was denied
    await ingest(businessConnection(nextId(), { id: OTHER_CONNECTION_ID, owner: STRANGER }));
    await run();
    await tg.setOwner(STRANGER.id, "denied", "test");
    await connected();
    const foreign = [
      msg({ message_id: 1, at: AT, customer: BUYER2, text: "a private chat of someone else", connection: OTHER_CONNECTION_ID }),
      businessConnection(nextId(), { id: OTHER_CONNECTION_ID, owner: STRANGER, rights: { can_reply: true } }),
      { update_id: nextId(), business_message: { ...tgMessage({ message_id: 2, at: AT, text: "group text" }), chat: { id: -1001234567890, type: "supergroup", title: "Test Group" } } },
      { update_id: nextId(), message: tgMessage({ message_id: 3, at: AT, text: "/start", connection: null }) },
    ];
    await ingest(...foreign);
    expect(await run()).toMatchObject({ inbox_rows: 4, foreign: 2, ignored: 1, connections: 1, messages: 0, failed_rows: 0 });
    const ids = foreign.map((u) => u.update_id as number);
    const { rows } = await db.query<{ update_id: string; n: number }>("SELECT update_id::text AS update_id, length(raw)::int AS n FROM crm_tg_inbox WHERE update_id = ANY($1::bigint[]) ORDER BY id", [ids]);
    expect(rows.map((r) => r.n)).toEqual([0, 0, 0, 0]);
    expect(await count("crm_customers")).toBe(0);
    expect(lines).toContain("tg-worker connection enabled owner=denied rights=can_reply");

    // our account turned the bot off: its messages wait; on again: released and applied in the same pass
    await ingest(businessConnection(nextId(), { enabled: false }), msg({ message_id: 4, at: AT, text: "hello while off" }));
    expect(await run()).toMatchObject({ connections: 1, held: 1, messages: 0 });
    expect(lines).toContain("tg-worker connection disabled owner=allowed rights=none");
    await ingest(businessConnection(nextId(), { enabled: true }));
    expect(await run()).toMatchObject({ inbox_rows: 2, connections: 1, released: 1, messages: 1 });
    expect((await logged(4)).text).toBe("hello while off");
  });

  it("asks getBusinessConnection for a connection it has not seen; without the Bot API, or when it fails, the row is retried", async () => {
    await tg.setOwner(OWNER.id, "allowed", "test");
    await ingest(msg({ message_id: 1, at: AT, text: "hello" }));
    expect(await run()).toMatchObject({ inbox_rows: 1, failed_rows: 1, messages: 0 });
    const lastError = async () => (await db.query<{ last_error: string }>("SELECT last_error FROM crm_tg_inbox")).rows[0]!.last_error;
    expect(await lastError()).toBe("UnknownConnection");
    const mock = await startTgApiMock({ token: TG_TOKEN, routes: { getBusinessConnection: fail(401, `Unauthorized ${TG_TOKEN}`) } });
    try {
      const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
      await due();
      expect(await run({ api })).toMatchObject({ failed_rows: 1, messages: 0 });
      expect(await lastError()).toBe("TgApiError:AUTH");
      mock.on("getBusinessConnection", ok(businessConnectionObject({ rights: { can_reply: true } })));
      await due();
      expect(await run({ api })).toMatchObject({ inbox_rows: 1, messages: 1, customers_created: 1, failed_rows: 0 });
      expect(mock.requests.at(-1)).toMatchObject({ http: "POST", route: "getBusinessConnection", token: TG_TOKEN, json: { business_connection_id: CONNECTION_ID } });
      expect(await tg.getConnection(CONNECTION_ID)).toMatchObject({ owner_user_id: String(OWNER.id), owner_username: "g9_motors_test", is_enabled: true, rights: { can_reply: true } });
      const joined = lines.join("\n");
      expect(joined).toContain("tg-worker connection enabled owner=allowed rights=can_reply (getBusinessConnection)");
      for (const s of [TG_TOKEN, "Unauthorized", CONNECTION_ID, mock.base]) expect(joined).not.toContain(s);
    } finally {
      await mock.close();
    }
  });
});

describe("tg-worker: customers", () => {
  it("registers a customer once - names, no phone or country, language from the app - even under two workers at once", async () => {
    await connected();
    await ingest(msg({ message_id: 1, at: t(0), text: "Hello" }), msg({ message_id: 2, at: t(1), text: "Kia Morning 2018?" }));
    await Promise.all([run({ batchSize: 1 }), run({ batchSize: 1 })]);
    expect(await count("crm_customers")).toBe(1);
    expect(await count("crm_messages")).toBe(2);
    const id = (await customerOf(BUYER))!;
    expect(id).toMatch(/^CTG-[0-9a-f]{10}$/);
    expect(await crm.getCustomer(id)).toMatchObject({ name: "Test Buyer", channel: "telegram", phone: null, country: null, language: "ru" });
    expect(await tg.tgContact(id)).toMatchObject({
      tg_user_id: String(BUYER.id), username: "test_buyer_77", first_name: "Test", last_name: "Buyer", language_code: "ru",
      owner_user_id: String(OWNER.id), last_inbound_at: "2026-10-10T06:00:01.000Z",
    });
    expect(await messages.listIdentities(id)).toEqual([{ kind: "tg_user_id", value: String(BUYER.id) }, { kind: "tg_username", value: "test_buyer_77" }]);
    // whichever message came first created the customer
    const created = [await logged(1), await logged(2)].filter((m) => m.data.new_customer === true);
    expect(created).toHaveLength(1);
    expect(created[0]!.data).toMatchObject({ business: true });
  });

  it("takes the language from the first own text when the app says little - never from a bot command; a staff-first customer from their first message", async () => {
    await connected();
    const englishApp: TgPerson = { id: 7000000111, first_name: "Test", last_name: "Russian", language_code: "en" };
    const noLanguage: TgPerson = { id: 7000000112, first_name: "Test", last_name: "Command" };
    const staffFirst: TgPerson = { id: 7000000113, first_name: "Test", last_name: "Later", language_code: "ko" };
    const nameless: TgPerson = { id: 7000000114, first_name: "" };
    await ingest(
      msg({ message_id: 1, at: t(0), customer: englishApp, text: "Здравствуйте, нужен Портер 2" }),
      msg(command({ message_id: 1, at: t(0), customer: noLanguage, name: "/start Привет друзья", length: 6 })),
      msg({ message_id: 1, at: t(0), customer: staffFirst, from: OWNER, text: "Hello from G9, how can we help?" }),
      msg({ message_id: 2, at: t(1), customer: staffFirst, text: "안녕하세요" }),
      msg({ message_id: 3, at: t(2), customer: { ...staffFirst, language_code: "ru" }, text: "Привет" }),
      msg({ message_id: 1, at: t(0), customer: nameless, text: "hi" }),
    );
    expect(await run()).toMatchObject({ messages: 5, echoes: 1, customers_created: 4, failed_rows: 0 });
    const customer = async (p: TgPerson) => (await crm.getCustomer((await customerOf(p))!))!;
    expect((await customer(englishApp)).language).toBe("ru");
    // "/start Привет друзья" reads as Russian, but a command names no language
    expect((await customer(noLanguage)).language).toBe("en");
    expect(await logged(1, noLanguage)).toMatchObject({ draft: false, lang: null, data: { command: "/start" } });
    expect((await customer(staffFirst)).language).toBe("ko");
    expect((await customer(nameless)).name).toBe("Telegram …0114");
  });

  it("re-points a username to whoever holds it now and never merges on it", async () => {
    await connected();
    await ingest(msg({ message_id: 1, at: t(0), text: "hi" }));
    await run();
    const a = (await customerOf(BUYER))!;
    expect(await messages.findIdentity("tg_username", "test_buyer_77")).toBe(a);
    // the username was given up and taken by someone else (case does not matter)
    const taker: TgPerson = { id: 7000000121, first_name: "Test", last_name: "Taker", username: "Test_Buyer_77" };
    await ingest(msg({ message_id: 1, at: t(1), customer: taker, text: "hello" }));
    await run();
    const b = (await customerOf(taker))!;
    expect(b).not.toBe(a);
    expect(await messages.findIdentity("tg_username", "test_buyer_77")).toBe(b);
    expect((await messages.listIdentities(a)).map((i) => i.kind)).toEqual(["tg_user_id"]);
    // the first customer takes a new one
    await ingest(msg({ message_id: 2, at: t(2), customer: { ...BUYER, username: "test_buyer_new" }, text: "new name" }));
    await run();
    expect(await messages.findIdentity("tg_username", "test_buyer_new")).toBe(a);
    expect(await tg.tgContact(a)).toMatchObject({ username: "test_buyer_new" });
    expect(await messages.listMergeCandidates()).toEqual([]);
    expect(await count("crm_customers")).toBe(2);
  });

  it("turns the customer's own contact card into a phone identity and a merge candidate - never a link or their phone; another person's card is only data", async () => {
    await connected();
    await crm.upsertCustomer({ customer_id: "CWA-00000000a1", name: "Test Whatsapp", phone: "+998000004567", channel: "whatsapp" });
    await ingest(
      msg({ message_id: 1, at: t(0), text: "my number" }),
      msg({ message_id: 2, at: t(1), extra: { contact: { phone_number: "998000004567", first_name: "Test", last_name: "Buyer", user_id: BUYER.id, vcard: "BEGIN:VCARD\nTEL:998000004567\nEND:VCARD" } } }),
      msg({ message_id: 3, at: t(2), extra: { contact: { phone_number: "+1 555 010 0199", first_name: "Other", last_name: "Person", user_id: 7000000999 } } }),
    );
    expect(await run()).toMatchObject({ messages: 3, identity_conflicts: 1, customers_created: 1 });
    const id = (await customerOf(BUYER))!;
    const own = await logged(2);
    expect(own).toMatchObject({ type: "contacts", data: { shared_contacts: [{ name: "Test Buyer", phones: ["998000004567"] }] } });
    expect(JSON.stringify(own)).not.toContain("VCARD");
    expect(await messages.findIdentity("phone_e164", "+998000004567")).toBe(id);
    expect(await messages.listMergeCandidates()).toEqual([expect.objectContaining({ customer_a: [id, "CWA-00000000a1"].sort()[0], customer_b: [id, "CWA-00000000a1"].sort()[1], reason: "tg_contact_phone", evidence: own.message_id })]);
    // never linked, never the customer's phone
    expect((await crm.getCustomer(id))!.phone).toBeNull();
    expect(await customerOf(BUYER)).toBe(id);
    expect((await crm.getCustomer("CWA-00000000a1"))!.phone).toBe("+998000004567");
    // a third person's card: data only
    expect((await logged(3)).data).toMatchObject({ shared_contacts: [{ name: "Other Person", phones: ["+1 555 010 0199"] }] });
    expect(await messages.findIdentity("phone_e164", "+15550100199")).toBeNull();
  });
});

describe("tg-worker: the message log", () => {
  it("logs customer messages and staff replies (Web or app, the away message, the bot) by account · chat · message id; a redelivery adds nothing", async () => {
    await connected();
    await ingest(
      msg({ message_id: 10, at: t(0), text: "Do you have Kia Sorento 2019?" }),
      msg({ message_id: 11, at: t(5), from: OWNER, text: "Yes, lot 3", extra: { reply_to_message: { message_id: 10, date: unix(t(0)), chat: privateChat(BUYER), text: "quoted" } } }),
      msg({ message_id: 12, at: t(6), from: OWNER, text: "We are away until Monday", extra: { is_from_offline: true } }),
      msg({ message_id: 13, at: t(7), from: BOT, text: "Bot reply", extra: { sender_business_bot: tgUser(BOT) } }),
    );
    expect(await run()).toMatchObject({ messages: 1, echoes: 3, customers_created: 1, failed_rows: 0 });
    const m10 = await logged(10);
    expect(m10.external_id).toBe(`b:${OWNER.id}:${BUYER.id}:10`);
    expect(m10).toMatchObject({ channel: "telegram", direction: "in", source: "live", state: "open", draft: true, lang: "en", data: { business: true } });
    expect(m10.labels.map((h) => h.label)).toEqual(["inquiry.stock"]);
    expect(await logged(11)).toMatchObject({ direction: "echo", state: "done", draft: false, labels: [], label_source: null, context_id: m10.external_id, customer_id: m10.customer_id });
    expect((await logged(11)).data).not.toHaveProperty("away");
    expect(await logged(12)).toMatchObject({ direction: "echo", data: { away: true } });
    expect(await logged(13)).toMatchObject({ direction: "echo", data: { by_bot: true } });
    // staff replies never move the 24-hour time
    expect((await tg.tgContact(m10.customer_id!))!.last_inbound_at).toBe("2026-10-10T06:00:00.000Z");
    // the same message delivered again under another update id
    await ingest(msg({ message_id: 10, at: t(0), text: "Do you have Kia Sorento 2019?" }), msg({ message_id: 11, at: t(5), from: OWNER, text: "Yes, lot 3" }));
    expect(await run()).toMatchObject({ inbox_rows: 2, duplicates: 2, messages: 0, echoes: 0 });
    expect(await count("crm_messages")).toBe(4);
    // another business account's chat with the same customer and message id is another message
    await connected({ id: OTHER_CONNECTION_ID, owner: STRANGER });
    await ingest(msg({ message_id: 10, at: t(8), text: "Same id, other account", connection: OTHER_CONNECTION_ID }));
    expect(await run()).toMatchObject({ messages: 1, duplicates: 0 });
    expect((await logged(10, BUYER)).text).toBe("Do you have Kia Sorento 2019?");
    expect((await messages.getMessageByExternalId("telegram", tgExternalId(STRANGER.id, BUYER.id, 10)))!.text).toBe("Same id, other account");
  });

  it("maps every content type: photo (largest), album, video note, animation, voice, document, sticker and poll (done), location, venue, forward", async () => {
    await connected();
    await ingest(
      msg({ message_id: 21, at: t(1), caption: "Kia Morning 2018 photos", extra: { photo: tgPhoto("p1"), media_group_id: "album-1" } }),
      msg({ message_id: 22, at: t(2), extra: { photo: tgPhoto("p2"), media_group_id: "album-1" } }),
      msg({ message_id: 23, at: t(3), extra: { video_note: tgFile("vn", { duration: 5, length: 240 }) } }),
      msg({ message_id: 24, at: t(4), extra: { animation: tgFile("gif", { mime_type: "video/mp4", file_name: "fun.mp4" }), document: tgFile("gif", { mime_type: "video/mp4" }) } }),
      msg({ message_id: 25, at: t(5), extra: { voice: tgFile("voice", { mime_type: "audio/OGG; codecs=opus", duration: 3 }) } }),
      msg({ message_id: 26, at: t(6), caption: "invoice attached", extra: { document: tgFile("doc", { mime_type: "application/pdf", file_name: "Invoice\u0007 2026.pdf" }) } }),
      msg({ message_id: 27, at: t(7), extra: { sticker: tgFile("st", { width: 512, height: 512, is_animated: false, is_video: false, type: "regular" }) } }),
      msg({ message_id: 28, at: t(8), extra: { location: { latitude: 41.31, longitude: 69.28, live_period: 900 } } }),
      msg({ message_id: 29, at: t(9), extra: { venue: { location: { latitude: 41.3, longitude: 69.2 }, title: "Test Yard", address: "Test street 1" }, location: { latitude: 41.3, longitude: 69.2 } } }),
      msg({ message_id: 30, at: t(10), extra: { poll: { id: "1", question: "Which car?", options: [] } } }),
      msg({ message_id: 31, at: t(11), text: "forwarded offer", extra: { forward_origin: { type: "user", date: unix(AT), sender_user: tgUser(BUYER2) } } }),
    );
    expect(await run()).toMatchObject({ messages: 11, malformed: 0, media_skipped: 7 });
    expect(await logged(21)).toMatchObject({
      type: "image", text: "Kia Morning 2018 photos", draft: true, state: "open",
      media: [{ kind: "image", mime_type: "image/jpeg", size: 120_000, file_unique_id: "test-uniq-p1" }],
      data: { business: true, media_group_id: "album-1" },
    });
    expect(await logged(22)).toMatchObject({ type: "image", text: null, draft: false, data: { media_group_id: "album-1" } });
    expect(await logged(23)).toMatchObject({ type: "video", media: [{ kind: "video", file_unique_id: "test-uniq-vn" }] });
    expect(await logged(24)).toMatchObject({ type: "video", media: [{ kind: "gif", mime_type: "video/mp4", filename: "fun.mp4" }] });
    expect(await logged(25)).toMatchObject({ type: "audio", media: [{ kind: "audio", mime_type: "audio/ogg", voice: true }] });
    expect(await logged(26)).toMatchObject({ type: "document", text: "invoice attached", media: [{ kind: "document", mime_type: "application/pdf", filename: "Invoice  2026.pdf" }] });
    expect(await logged(27)).toMatchObject({ type: "sticker", state: "done", draft: false, labels: [], label_source: null });
    expect(await logged(28)).toMatchObject({ type: "location", state: "open", data: { location: { latitude: 41.31, longitude: 69.28 } } });
    expect((await logged(29)).data).toMatchObject({ location: { latitude: 41.3, longitude: 69.2, title: "Test Yard" } });
    expect(JSON.stringify(await logged(29))).not.toContain("Test street");
    expect(await logged(30)).toMatchObject({ type: "unsupported", state: "done", text: null, labels: [] });
    expect(await logged(31)).toMatchObject({ type: "text", data: { forwarded: true } });
    // file ids stay in the download queue, never in the message log
    const { rows } = await db.query<{ kind: string; file_id: string; status: string }>("SELECT kind, file_id, status FROM crm_tg_media ORDER BY id");
    expect(rows.map((r) => [r.kind, r.file_id, r.status])).toEqual([
      ["image", "test-file-id-p1-not-real", "skipped"],
      ["image", "test-file-id-p2-not-real", "skipped"],
      ["video", "test-file-id-vn-not-real", "skipped"],
      ["gif", "test-file-id-gif-not-real", "skipped"],
      ["audio", "test-file-id-voice-not-real", "skipped"],
      ["document", "test-file-id-doc-not-real", "skipped"],
      ["sticker", "test-file-id-st-not-real", "skipped"],
    ]);
    expect(JSON.stringify((await db.query("SELECT media, data FROM crm_messages")).rows)).not.toMatch(/file_id|not-real/);
    expect(lines).toContain("tg-worker media skipped=7 (no bucket)");
  });

  it("classifies a bot command but never drafts it; /stop and стоп withdraw consent on channel telegram only", async () => {
    await connected();
    await ingest(
      msg(command({ message_id: 41, at: t(0), name: "/start", length: 6 })),
      msg(command({ message_id: 42, at: t(1), name: "/stop", length: 5 })),
      msg({ message_id: 1, at: t(2), customer: BUYER2, text: "стоп" }),
    );
    expect(await run()).toMatchObject({ messages: 3, consents: 2 });
    expect(await logged(41)).toMatchObject({ draft: false, lang: null, state: "open", data: { command: "/start" } });
    expect((await logged(41)).labels.map((h) => h.label)).toEqual(["other.unknown"]);
    const stop = await logged(42);
    expect(stop).toMatchObject({ draft: false, data: { command: "/stop" } });
    expect(stop.labels.map((h) => h.label)).toEqual(["other.opt_out"]);
    const id = (await customerOf(BUYER))!;
    expect(await messages.listConsents(id)).toEqual([
      expect.objectContaining({ channel: "telegram", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: stop.message_id, recorded_by: "tg-worker" }),
    ]);
    expect(await messages.revokedAllAt(id, "telegram")).toBe("2026-10-10T06:00:01.000Z");
    expect(await messages.revokedAllAt(id, "whatsapp")).toBeNull();
    expect(await messages.listConsents((await customerOf(BUYER2))!)).toEqual([expect.objectContaining({ channel: "telegram", purpose: "all", status: "revoked" })]);
    // a command written with the bot's name, and one Telegram did not mark: commands too
    expect(tgContentOf({ message_id: 1, date: unix(AT), chat: { id: 1, type: "private" }, text: "/Start@g9_test_crm_bot hi", entities: [{ type: "bot_command", offset: 0, length: 22 }] }).command).toBe("/start");
    expect(tgContentOf({ message_id: 1, date: unix(AT), chat: { id: 1, type: "private" }, text: "/stop" }).command).toBe("/stop");
    expect(tgContentOf({ message_id: 1, date: unix(AT), chat: { id: 1, type: "private" }, text: "price / km?" }).command).toBeNull();
  });
});

describe("tg-worker: drafts and inquiries", () => {
  const at = (s: string) => `2026-10-10T10:${s}Z`;

  it("joins a customer's texts into one inquiry - source telegram, outbox routing key inquiry.telegram", async () => {
    await connected();
    await ingest(
      msg({ message_id: 1, at: at("00:00"), text: "Hello" }),
      msg({ message_id: 2, at: at("00:30"), text: "Do you have Kia Sorento 2019 diesel?" }),
      msg({ message_id: 3, at: at("01:10"), text: "budget 15000 USD" }),
    );
    clock = new Date(at("01:20"));
    expect((await run()).inquiries).toBe(0);
    clock = new Date(at("02:41"));
    expect(await run()).toMatchObject({ inquiries: 1, drafts_closed: 1 });
    const customer = (await customerOf(BUYER))!;
    const [inquiry] = await crm.listInquiries(customer);
    expect(inquiry).toMatchObject({ source: "telegram", status: "new", makes: ["kia"], models: ["sorento"], year_min: 2019, budget_max: 15000, currency: "USD" });
    expect(inquiry!.text).toBe("Hello\nDo you have Kia Sorento 2019 diesel?\nbudget 15000 USD");
    expect((await db.query("SELECT message_id, exchange, routing_key, payload FROM crm_outbox")).rows).toEqual([
      { message_id: inquiry!.inquiry_id, exchange: "crm.inquiry", routing_key: "inquiry.telegram", payload: { inquiry_id: inquiry!.inquiry_id } },
    ]);
    expect((await messages.listMessages({ customer_id: customer })).every((m) => m.inquiry_id === inquiry!.inquiry_id && !m.draft)).toBe(true);
    expect(lines).toContain(`tg-worker inquiry=${inquiry!.inquiry_id} customer=${customer} messages=3`);
  });

  it("keeps one customer's WhatsApp and Telegram drafts apart: an inquiry per channel; a Telegram /stop closes only Telegram drafts", async () => {
    // one customer known on both channels (a person linked them earlier)
    const id = "CWA-00000000b1";
    await crm.upsertCustomer({ customer_id: id, name: "Test Both", phone: "+15550100301", channel: "whatsapp" });
    await messages.linkIdentity("wa_id", "15550100301", id, AT);
    await messages.linkIdentity("tg_user_id", String(BUYER.id), id, AT);
    await connected();
    const wa = new WhatsAppInbound(db, { now: () => clock, log: (l) => lines.push(l) });
    await messages.insertInbox(metaJson(textEnvelope({ id: "wamid.BOTH1", from: "15550100301", name: "Test Both", body: "Do you have Kia Sorento 2019 diesel?", at: at("00:00") })));
    await ingest(msg({ message_id: 51, at: at("00:10"), text: "Need Hyundai Porter 2 2019, budget 15000 USD" }));
    clock = new Date(at("00:20"));
    expect(await wa.runOnce()).toMatchObject({ messages: 1, inquiries: 0 });
    expect(await run()).toMatchObject({ messages: 1, inquiries: 0, customers_created: 0 });
    // the Telegram worker flushes Telegram drafts only
    clock = new Date(at("05:00"));
    expect((await run()).inquiries).toBe(1);
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.BOTH1"))!.draft).toBe(true);
    expect((await wa.runOnce()).inquiries).toBe(1);
    const inquiries = await crm.listInquiries(id);
    expect(inquiries.map((q) => [q.source, q.text]).sort()).toEqual([
      ["telegram", "Need Hyundai Porter 2 2019, budget 15000 USD"],
      ["whatsapp", "Do you have Kia Sorento 2019 diesel?"],
    ]);
    expect((await db.query<{ routing_key: string }>("SELECT routing_key FROM crm_outbox ORDER BY routing_key")).rows.map((r) => r.routing_key)).toEqual(["inquiry.telegram", "inquiry.whatsapp"]);

    // a /stop on Telegram: the Telegram draft before it is closed without an inquiry, the WhatsApp one is not
    await messages.insertInbox(metaJson(textEnvelope({ id: "wamid.BOTH2", from: "15550100301", body: "Need Kia Morning 2018 please", at: at("06:40") })));
    await ingest(msg({ message_id: 52, at: at("05:00"), text: "Need Kia Ray 2020 please" }), msg(command({ message_id: 53, at: at("06:00"), name: "/stop", length: 5 })));
    clock = new Date(at("07:00"));
    expect(await wa.runOnce()).toMatchObject({ messages: 1, inquiries: 0, drafts_closed: 0 });
    expect(await run()).toMatchObject({ messages: 2, consents: 1, drafts_closed: 1, inquiries: 0 });
    expect(await logged(52)).toMatchObject({ draft: false, inquiry_id: null });
    clock = new Date(at("20:00"));
    expect((await run()).inquiries).toBe(0);
    expect((await wa.runOnce()).inquiries).toBe(1);
    expect((await crm.listInquiries(id)).map((q) => q.source).sort()).toEqual(["telegram", "whatsapp", "whatsapp"]);
  });
});

describe("tg-worker: edits and deletes", () => {
  it("applies only newer edits: an older one is a duplicate, the same text moves edited_at, a new text keeps the old version; a draft is classified again", async () => {
    await connected();
    await ingest(msg({ message_id: 61, at: t(0), text: "Hello" }));
    await run();
    expect((await logged(61)).labels.map((h) => h.label)).toEqual(["other.greeting"]);
    await ingest(editedBusinessMessage(nextId(), { message_id: 61, at: t(0), edited_at: t(10), text: "Send engine video please" }));
    expect(await run()).toMatchObject({ edits: 1, messages: 0 });
    const edited = await logged(61);
    expect(edited).toMatchObject({ text: "Send engine video please", draft: true, data: { edited_at: "2026-10-10T06:00:10.000Z", edits: [{ at: "2026-10-10T06:00:00.000Z", text: "Hello" }] } });
    expect(edited.labels.map((h) => h.label)).toEqual(["file.video"]);
    expect((await messages.labelLog(edited.message_id)).at(-1)).toMatchObject({ actor: "classifier", old_labels: ["other.greeting"], new_labels: ["file.video"] });
    // an older edit delivered late changes nothing
    await ingest(editedBusinessMessage(nextId(), { message_id: 61, at: t(0), edited_at: t(5), text: "Hello again" }));
    expect(await run()).toMatchObject({ edits: 0, duplicates: 1 });
    expect((await logged(61)).text).toBe("Send engine video please");
    // the same text, newer: only edited_at moves
    await ingest(editedBusinessMessage(nextId(), { message_id: 61, at: t(0), edited_at: t(20), text: "Send engine video please" }));
    expect(await run()).toMatchObject({ edits: 1 });
    expect((await logged(61)).data).toMatchObject({ edited_at: "2026-10-10T06:00:20.000Z", edits: [{ text: "Hello" }] });
    // an edit to STOP withdraws consent and leaves the draft
    await ingest(editedBusinessMessage(nextId(), { message_id: 61, at: t(0), edited_at: t(25), text: "STOP" }));
    expect(await run()).toMatchObject({ edits: 1, consents: 1 });
    const stopped = await logged(61);
    expect(stopped).toMatchObject({ text: "STOP", draft: false, data: { edits: [{ text: "Hello" }, { text: "Send engine video please" }] } });
    expect(await messages.listConsents(stopped.customer_id!)).toEqual([expect.objectContaining({ channel: "telegram", status: "revoked", evidence: stopped.message_id, at: "2026-10-10T06:00:25.000Z" })]);
    // a caption removed from a draft photo: out of the draft
    await ingest(msg({ message_id: 62, at: t(26), caption: "Kia Morning 2018 please", extra: { photo: tgPhoto("p62") } }));
    await run();
    expect((await logged(62)).draft).toBe(true);
    await ingest(editedBusinessMessage(nextId(), { message_id: 62, at: t(26), edited_at: t(28), extra: { photo: tgPhoto("p62") } }));
    expect(await run()).toMatchObject({ edits: 1 });
    expect(await logged(62)).toMatchObject({ text: null, draft: false });
    // a staff reply edited: text only, never classified
    await ingest(msg({ message_id: 63, at: t(29), from: OWNER, text: "Lot 3 is 9000 USD" }), editedBusinessMessage(nextId(), { message_id: 63, at: t(29), from: OWNER, edited_at: t(30), text: "Lot 3 is 8500 USD" }));
    expect(await run()).toMatchObject({ echoes: 1, edits: 1 });
    expect(await logged(63)).toMatchObject({ direction: "echo", text: "Lot 3 is 8500 USD", labels: [], data: { edits: [{ text: "Lot 3 is 9000 USD" }] } });
  });

  it("replaces a live location without growing the history, and logs an edit that came before its message as the message", async () => {
    await connected();
    await ingest(msg({ message_id: 71, at: t(0), extra: { location: { latitude: 41.3, longitude: 69.2, live_period: 900 } } }));
    await run();
    for (const [i, lat] of [41.31, 41.32].entries()) {
      await ingest(editedBusinessMessage(nextId(), { message_id: 71, at: t(0), edited_at: t(10 + i), extra: { location: { latitude: lat, longitude: 69.21, live_period: 900 } } }));
      expect(await run()).toMatchObject({ edits: 1 });
    }
    const live = await logged(71);
    expect(live.data).toMatchObject({ location: { latitude: 41.32, longitude: 69.21 }, edited_at: "2026-10-10T06:00:11.000Z" });
    expect(live.data).not.toHaveProperty("edits");
    // the edit first (two deliveries at once), its message after: the edited text stays
    await ingest(editedBusinessMessage(nextId(), { message_id: 72, at: t(1), edited_at: t(20), text: "Need Kia Ray 2020 (edited)" }));
    expect(await run()).toMatchObject({ messages: 1, edits: 1 });
    await ingest(msg({ message_id: 72, at: t(1), text: "Need Kia Ray 2020" }));
    expect(await run()).toMatchObject({ messages: 0, duplicates: 1 });
    expect(await logged(72)).toMatchObject({ text: "Need Kia Ray 2020 (edited)", sent_at: "2026-10-10T06:00:01.000Z", data: { edited_at: "2026-10-10T06:00:20.000Z" } });
  });

  it("marks deleted messages once and keeps their text; a deleted draft text leaves its draft; unknown ids are counted", async () => {
    await connected();
    await ingest(msg({ message_id: 81, at: t(0), text: "Need Kia Sorento 2019 diesel, budget 30000 USD" }), msg({ message_id: 82, at: t(5), from: OWNER, text: "Lot 3" }));
    await run();
    expect((await logged(81)).draft).toBe(true);
    await ingest(deletedBusinessMessages(nextId(), [81, 82, 999]));
    expect(await run()).toMatchObject({ deletes: 2, ignored: 1, duplicates: 0 });
    expect(await logged(81)).toMatchObject({ text: "Need Kia Sorento 2019 diesel, budget 30000 USD", draft: false, inquiry_id: null, data: { deleted_at: "2026-10-10T06:00:30.000Z" } });
    expect((await logged(82)).data).toMatchObject({ deleted_at: "2026-10-10T06:00:30.000Z" });
    // the same delete again (another update id): nothing new
    await ingest(deletedBusinessMessages(nextId(), [81]));
    expect(await run()).toMatchObject({ deletes: 0, duplicates: 1 });
    // the deleted text never becomes an inquiry
    clock = new Date("2026-10-10T07:00:00Z");
    expect((await run()).inquiries).toBe(0);
    expect(await count("crm_inquiries")).toBe(0);
  });
});

describe("tg-worker: stale and future", () => {
  it("judges ages by when the webhook stored the update: older than 25 h is stale (no draft, no 24-hour time) but /stop counts; 5 min ahead is flagged", async () => {
    await connected();
    await ingest(
      msg({ message_id: 91, at: "2026-10-09T04:00:00Z", text: "Need Kia Sorento 2019" }),
      msg(command({ message_id: 92, at: "2026-10-09T04:00:01Z", name: "/stop", length: 5 })),
      msg({ message_id: 1, at: "2026-10-10T06:10:00Z", customer: BUYER2, text: "hello from a fast clock" }),
    );
    await db.exec("UPDATE crm_tg_inbox SET received_at = '2026-10-10T06:00:20Z'");
    expect(await run()).toMatchObject({ messages: 3, stale: 2, future: 1, consents: 1 });
    expect(await logged(91)).toMatchObject({ state: "done", draft: false, data: { stale: true } });
    const id = (await customerOf(BUYER))!;
    expect((await tg.tgContact(id))!.last_inbound_at).toBeNull();
    expect(await messages.listConsents(id)).toEqual([expect.objectContaining({ status: "revoked", purpose: "all", at: "2026-10-09T04:00:01.000Z" })]);
    const fast = await logged(1, BUYER2);
    expect(fast.data).toMatchObject({ future: true });
    // the 24-hour time never runs ahead of the worker's clock
    expect((await tg.tgContact(fast.customer_id!))!.last_inbound_at).toBe("2026-10-10T06:00:30.000Z");

    // the worker was down a day: an update is judged by when it was stored, not when it is processed
    await ingest(msg({ message_id: 93, at: "2026-10-10T06:00:00Z", text: "Need Kia Ray 2020" }));
    await db.exec("UPDATE crm_tg_inbox SET received_at = '2026-10-10T06:00:05Z' WHERE processed_at IS NULL");
    clock = new Date("2026-10-11T12:00:00Z");
    expect(await run()).toMatchObject({ messages: 1, stale: 0 });
    // an edit is judged by its edit date: an old message edited just now (and never seen before) is not stale
    await ingest(editedBusinessMessage(nextId(), { message_id: 94, at: "2026-10-01T00:00:00Z", edited_at: "2026-10-11T11:59:00Z", text: "Need Kia Ray 2021" }));
    expect(await run()).toMatchObject({ messages: 1, edits: 1, stale: 0 });
    const old = await logged(94);
    expect(old).toMatchObject({ sent_at: "2026-10-01T00:00:00.000Z", data: { edited_at: "2026-10-11T11:59:00.000Z" } });
    expect(old.data).not.toHaveProperty("stale");
  });
});

describe("tg-worker: attachments", () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 7)]);
  const NOT_PDF = Buffer.from("this is not a pdf at all, only text");
  const OGG = Buffer.from("OggS fake voice bytes");
  const files: Record<string, { unique: string; path: string; bytes: Buffer }> = {
    "test-file-id-p1-not-real": { unique: "test-uniq-p1", path: "photos/file_1.jpg", bytes: JPEG },
    "test-file-id-doc-not-real": { unique: "test-uniq-doc", path: "documents/file_2.pdf", bytes: NOT_PDF },
    "test-file-id-voice-not-real": { unique: "test-uniq-voice", path: "voice/file_3.oga", bytes: OGG },
  };

  it("picks the stored content type from the allowlist and the magic bytes, and names objects media/telegram/<YYYY>/<MM>/<file_unique_id>", () => {
    expect(tgMediaContentType("image/jpeg", JPEG)).toBe("image/jpeg");
    expect(tgMediaContentType("IMAGE/JPEG", NOT_PDF)).toBe("application/octet-stream");
    expect(tgMediaContentType("application/pdf", Buffer.from("%PDF-1.7\n"))).toBe("application/pdf");
    expect(tgMediaContentType("application/pdf", NOT_PDF)).toBe("application/octet-stream");
    expect(tgMediaContentType("audio/ogg; codecs=opus", OGG)).toBe("audio/ogg");
    expect(tgMediaContentType("application/vnd.openxmlformats-officedocument.wordprocessingml.document", NOT_PDF)).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(tgMediaContentType("image/svg+xml", Buffer.from("<svg/>"))).toBe("application/octet-stream");
    expect(tgMediaContentType("text/html", Buffer.from("<script>"))).toBe("application/octet-stream");
    expect(tgMediaContentType(null, JPEG)).toBe("application/octet-stream");
    expect(tgMediaObjectName("AgADBAADq7cxG", "ab".repeat(32), "image/jpeg", "2026-10-15T01:02:03Z")).toBe("media/telegram/2026/10/AgADBAADq7cxG.jpg");
    expect(tgMediaObjectName("../../x", "ab".repeat(32), "application/octet-stream", "2026-01-31T23:59:59Z")).toBe(`media/telegram/2026/01/${"ab".repeat(32)}.bin`);
  });

  it("stores attachments once in the bucket with an allowlisted type; the message's media item gains stored and sha256 - never a token or file path", async () => {
    const mock = await startTgApiMock({
      token: TG_TOKEN,
      routes: {
        getFile: (req) => {
          const id = (req.json as { file_id: string }).file_id;
          const f = files[id];
          return f ? ok({ file_id: id, file_unique_id: f.unique, file_size: f.bytes.length, file_path: f.path }) : fail(400, "Bad Request: invalid file_id");
        },
      },
    });
    for (const f of Object.values(files)) mock.on(`file:${f.path}`, { bytes: f.bytes });
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
    try {
      await connected();
      await ingest(
        msg({ message_id: 1, at: t(1), caption: "Kia Morning 2018", extra: { photo: tgPhoto("p1", JPEG.length) } }),
        msg({ message_id: 2, at: t(2), extra: { document: tgFile("doc", { mime_type: "application/pdf", file_name: "invoice.pdf", file_size: NOT_PDF.length }) } }),
        msg({ message_id: 3, at: t(3), extra: { voice: tgFile("voice", { mime_type: "audio/ogg", file_size: OGG.length }) } }),
        // the same photo sent again: one object
        msg({ message_id: 4, at: t(4), from: OWNER, extra: { photo: tgPhoto("p1", JPEG.length) } }),
      );
      expect(await run({ api, store })).toMatchObject({ messages: 3, echoes: 1, media_stored: 4, media_failed: 0, media_too_large: 0 });
      const { rows } = await db.query<{ status: string; object_name: string; sha256: string; stored_size: string; created_at: Date | string }>(
        "SELECT status, object_name, sha256, stored_size::text AS stored_size, created_at FROM crm_tg_media ORDER BY id",
      );
      const d = new Date(rows[0]!.created_at);
      const month = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
      expect(rows.map((r) => [r.status, r.object_name, r.sha256, r.stored_size])).toEqual([
        ["stored", `media/telegram/${month}/test-uniq-p1.jpg`, sha(JPEG), String(JPEG.length)],
        ["stored", `media/telegram/${month}/test-uniq-doc.bin`, sha(NOT_PDF), String(NOT_PDF.length)],
        ["stored", `media/telegram/${month}/test-uniq-voice.ogg`, sha(OGG), String(OGG.length)],
        ["stored", `media/telegram/${month}/test-uniq-p1.jpg`, sha(JPEG), String(JPEG.length)],
      ]);
      expect([...gcs.objects.entries()].map(([name, o]) => [name, o.contentType, o.body.equals(files[Object.keys(files).find((k) => name.includes(files[k]!.unique))!]!.bytes)]).sort()).toEqual([
        [`media/telegram/${month}/test-uniq-doc.bin`, "application/octet-stream", true],
        [`media/telegram/${month}/test-uniq-p1.jpg`, "image/jpeg", true],
        [`media/telegram/${month}/test-uniq-voice.ogg`, "audio/ogg", true],
      ]);
      expect((await logged(1)).media).toEqual([{ kind: "image", mime_type: "image/jpeg", size: JPEG.length, file_unique_id: "test-uniq-p1", stored: true, sha256: sha(JPEG) }]);
      // getFile with the file id, the download by its path; the token only in the path, recorded apart
      expect(mock.requests.filter((r) => r.route === "getFile").map((r) => (r.json as { file_id: string }).file_id)).toEqual([
        "test-file-id-p1-not-real", "test-file-id-doc-not-real", "test-file-id-voice-not-real", "test-file-id-p1-not-real",
      ]);
      expect(mock.requests.filter((r) => r.route.startsWith("file:")).map((r) => [r.http, r.route])).toContainEqual(["GET", "file:photos/file_1.jpg"]);
      for (const r of mock.requests) expect(JSON.stringify([r.route, r.body, r.headers])).not.toContain(TG_TOKEN);
      const stored = JSON.stringify((await db.query("SELECT * FROM crm_tg_media")).rows) + JSON.stringify((await db.query("SELECT media FROM crm_messages")).rows);
      for (const s of [TG_TOKEN, "photos/file_1.jpg", "documents/", "api.telegram.org"]) expect(stored).not.toContain(s);
      for (const s of [TG_TOKEN, "file_1.jpg", "not-real", mock.base]) expect(lines.join("\n")).not.toContain(s);
    } finally {
      await mock.close();
      await gcs.close();
    }
  });

  it("is too large by the declared size, by getFile, by Telegram's refusal and by the download; fails after 5 attempts; skips without a bucket", async () => {
    const BIG = TG_FILE_MAX_BYTES + 1;
    const mock = await startTgApiMock({
      token: TG_TOKEN,
      routes: {
        getFile: (req) => {
          const id = (req.json as { file_id: string }).file_id;
          if (id.includes("bigfile")) return ok({ file_id: id, file_unique_id: "test-uniq-bigfile", file_size: BIG });
          if (id.includes("refused")) return fail(400, "Bad Request: file is too big");
          return fail(500, "Internal Server Error");
        },
      },
    });
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
    const mediaDue = () => db.exec("UPDATE crm_tg_media SET next_attempt_at = now() - interval '1 second' WHERE status = 'pending'");
    try {
      await connected();
      await ingest(
        msg({ message_id: 1, at: t(1), extra: { document: tgFile("declared", { file_size: BIG }) } }),
        msg({ message_id: 2, at: t(2), extra: { document: tgFile("bigfile", { file_size: 1000 }) } }),
        msg({ message_id: 3, at: t(3), extra: { document: tgFile("refused") } }),
        msg({ message_id: 4, at: t(4), extra: { document: tgFile("broken") } }),
      );
      const first = await run({ api, store });
      expect(first).toMatchObject({ messages: 4, media_too_large: 3, media_failed: 0, media_stored: 0 });
      // the declared size is enough: no Bot API call for it
      expect(mock.requests.some((r) => JSON.stringify(r.json).includes("declared"))).toBe(false);
      for (let i = 2; i <= 5; i += 1) {
        await mediaDue();
        expect((await run({ api, store })).media_failed).toBe(i === 5 ? 1 : 0);
      }
      const { rows } = await db.query<{ file_unique_id: string; status: string; attempts: number; last_error: string | null }>("SELECT file_unique_id, status, attempts, last_error FROM crm_tg_media ORDER BY id");
      expect(rows).toEqual([
        { file_unique_id: "test-uniq-declared", status: "too_large", attempts: 1, last_error: "declared" },
        { file_unique_id: "test-uniq-bigfile", status: "too_large", attempts: 1, last_error: "getFile" },
        { file_unique_id: "test-uniq-refused", status: "too_large", attempts: 1, last_error: "download" },
        { file_unique_id: "test-uniq-broken", status: "failed", attempts: 5, last_error: "TgApiError:SERVER" },
      ]);
      expect(gcs.objects.size).toBe(0);
      expect(lines.join("\n")).toContain("error=TgApiError:SERVER gave up");

      // a download that runs past 20 MB while it is read
      const counting: TgBotApiLike = {
        getMe: () => Promise.reject(new Error("unused")),
        getWebhookInfo: () => Promise.reject(new Error("unused")),
        getBusinessConnection: () => Promise.reject(new Error("unused")),
        getFile: async (id) => ({ file_id: id, file_unique_id: "test-uniq-running", file_path: "documents/file_9.zip" }),
        downloadFile: async () => {
          throw new TgApiError("TOO_LARGE", "Telegram 파일 — 상한을 넘습니다");
        },
      };
      await ingest(msg({ message_id: 5, at: t(5), extra: { document: tgFile("running") } }));
      expect(await run({ api: counting, store })).toMatchObject({ media_too_large: 1 });

      // no bucket: queued attachments are skipped without a call
      const calls = mock.requests.length;
      await ingest(msg({ message_id: 6, at: t(6), extra: { document: tgFile("nobucket") } }));
      expect(await run({ api })).toMatchObject({ messages: 1, media_skipped: 1 });
      expect(mock.requests.length).toBe(calls);
      expect(await tg.mediaCounts()).toEqual({ pending: 0, stored: 0, too_large: 4, failed: 1, skipped: 1 });
      for (const s of [TG_TOKEN, "Internal Server Error", "file_9.zip"]) expect(lines.join("\n")).not.toContain(s);
    } finally {
      await mock.close();
      await gcs.close();
    }
  });
});

describe("tg-worker: status file", () => {
  const URL_OURS = "https://crm.example.test/webhooks/telegram";

  it("writes bot, webhook and counts - Telegram's last error without token or URL, no customer data; a failed call keeps the values and names its kind", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-tg-status-"));
    const file = join(dir, "status.json");
    const mock = await startTgApiMock({
      token: TG_TOKEN,
      routes: {
        getMe: ok({ id: BOT_ID, is_bot: true, first_name: "G9 CRM Test", username: BOT_USERNAME, can_connect_to_business: true }),
        getWebhookInfo: ok({
          url: URL_OURS, pending_update_count: 2, max_connections: 4, last_error_date: unix("2026-10-10T05:00:00Z"),
          last_error_message: `Wrong response from the webhook: 503 Service Unavailable https://api.telegram.org/bot${TG_TOKEN}/getMe ${TG_TOKEN}`,
        }),
      },
    });
    try {
      let now = new Date("2026-10-10T06:00:00Z");
      const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
      const remote = new TgRemoteStatus(api, { expectedUrl: URL_OURS, now: () => now });
      await connected({ rights: { can_reply: true } });
      await connected({ id: OTHER_CONNECTION_ID, owner: STRANGER, rights: { can_delete_all_messages: true } }, null);
      await remote.refresh();
      expect(writeTgStatusFile(file, await buildTgStatus(tg, remote, now))).toBe(true);
      const text = readFileSync(file, "utf8");
      const json = JSON.parse(text);
      expect(json).toEqual({
        at: "2026-10-10T06:00:00.000Z",
        bot: { username: BOT_USERNAME, business: true },
        webhook: { set: true, ours: true, pending: 2, last_error_at: "2026-10-10T05:00:00.000Z", last_error: expect.stringContaining("503 Service Unavailable"), error_kind: null },
        connections: { allowed: 1, pending: 1, denied: 0, disabled: 0, can_reply: 1, extra_rights: 1 },
        inbox: { pending: 0, held: 0, parked: 0 },
        media: { pending: 0, failed: 0, too_large: 0 },
        last_update_at: null,
      });
      expect(json.webhook.last_error.length).toBeLessThanOrEqual(120);
      expect(statSync(file).mode & 0o777).toBe(0o644);
      expect(readdirSync(dir)).toEqual(["status.json"]);
      for (const s of [TG_TOKEN, "api.telegram.org", "https://", String(OWNER.id), String(STRANGER.id), "g9_motors_test", "Other Shop", CONNECTION_ID]) expect(text).not.toContain(s);

      // an update arrived after Telegram's last error: deliveries work again, the error is not shown
      await ingest(msg({ message_id: 1, at: AT, text: "hello", connection: OTHER_CONNECTION_ID, customer: BUYER2 }));
      await run();
      const later = await buildTgStatus(tg, remote, now);
      expect(later).toMatchObject({ inbox: { pending: 0, held: 1, parked: 0 }, webhook: { last_error: null, last_error_at: null } });
      expect(later.last_update_at).not.toBeNull();

      // the token is refused now: getWebhookInfo is due again in 5 minutes (getMe in an hour); the last values stay
      mock.on("getWebhookInfo", fail(401, "Unauthorized"));
      mock.on("getMe", fail(401, "Unauthorized"));
      now = new Date("2026-10-10T06:06:00Z");
      const before = mock.requests.length;
      await remote.refresh();
      expect(mock.requests.slice(before).map((r) => r.route)).toEqual(["getWebhookInfo"]);
      expect(remote.webhook).toMatchObject({ set: true, ours: true, pending: 2, error_kind: "AUTH" });
      expect(remote.bot).toEqual({ username: BOT_USERNAME, business: true });
      // never successful: only the error's kind (g9crm status: "봇 토큰이 거절됩니다")
      const fresh = new TgRemoteStatus(api, { expectedUrl: URL_OURS, now: () => now });
      await fresh.refresh();
      expect(fresh.bot).toBeNull();
      expect(fresh.webhook).toEqual({ set: null, ours: null, pending: null, last_error_at: null, last_error: null, error_kind: "AUTH" });
      // without the expected URL a webhook counts as ours by its path
      mock.on("getWebhookInfo", ok({ url: "https://other.example.test/hook", pending_update_count: 0 }));
      const other = new TgRemoteStatus(api, { expectedUrl: null, now: () => now });
      await other.refresh();
      expect(other.webhook).toMatchObject({ set: true, ours: false, error_kind: "AUTH" });
    } finally {
      await mock.close();
    }
  });

  it("runs passes until stopped: the status file every pass, the hourly housekeeping (old bodies, parked, held, update ids)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-tg-loop-"));
    const file = join(dir, "status.json");
    await connected();
    await ingest(msg({ message_id: 1, at: AT, text: "old" }), msg({ message_id: 2, at: AT, text: "parked" }), msg({ message_id: 3, at: AT, text: "held", connection: OTHER_CONNECTION_ID }), msg({ message_id: 4, at: AT, text: "recent" }));
    await db.exec(`UPDATE crm_tg_inbox SET processed_at = now(), received_at = now() - interval '31 days' WHERE update_id = ${uid - 3};
      UPDATE crm_tg_inbox SET parked_at = now(), attempts = 5, received_at = now() - interval '31 days' WHERE update_id = ${uid - 2};
      UPDATE crm_tg_inbox SET held_connection = '${OTHER_CONNECTION_ID}', held_at = now() - interval '8 days' WHERE update_id = ${uid - 1};
      UPDATE crm_tg_inbox SET processed_at = now() - interval '49 hours' WHERE update_id = ${uid}`);
    const mock = await startTgApiMock({ token: TG_TOKEN, routes: { getMe: ok({ id: BOT_ID, is_bot: true, username: BOT_USERNAME }), getWebhookInfo: ok({ url: URL_OURS, pending_update_count: 0 }) } });
    const stop = new AbortController();
    const out: string[] = [];
    try {
      // the status file's Bot API facts come from the worker's own client
      const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
      const loop = runTgWorkerLoop(worker({ api }), { intervalSeconds: 1, retentionDays: 30, heldDays: 7, signal: stop.signal, statusFile: file, expectedUrl: URL_OURS, log: (l) => out.push(l) });
      for (let i = 0; i < 100 && !existsSync(file); i += 1) await new Promise((r) => setTimeout(r, 50));
      stop.abort();
      await loop;
      expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ bot: { username: BOT_USERNAME, business: false }, webhook: { set: true, ours: true, error_kind: null } });
      expect(routes(mock)).toEqual(["getMe", "getWebhookInfo"]);
      expect(out).toEqual(expect.arrayContaining(["tg-worker purged inbox rows=1", "tg-worker expired parked inbox rows=1 (never processed)", "tg-worker expired held inbox rows=1 (business account never allowed)"]));
      const { rows } = await db.query<{ update_id: string | null }>("SELECT update_id::text AS update_id FROM crm_tg_inbox");
      expect(rows).toEqual([{ update_id: null }]);
    } finally {
      stop.abort();
      await mock.close();
    }
  });
});

describe("logs", () => {
  it("carry ids and counts only: no text, name, username, user, chat or connection id, token, secret or file path - webhook, worker, attachments", async () => {
    const out: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void out.push(a.map(String).join(" "))));
    const server: Server = await startTgWebhookServer(tgWebhookConfig(), tg, { port: 0, log: (l) => out.push(l) });
    const mock = await startTgApiMock({
      token: TG_TOKEN,
      routes: {
        getBusinessConnection: ok(businessConnectionObject()),
        getFile: (req) => ok({ file_id: (req.json as { file_id: string }).file_id, file_unique_id: "test-uniq-logphoto", file_size: 4, file_path: "photos/file_77.jpg" }),
        "file:photos/file_77.jpg": { bytes: Buffer.from([0xff, 0xd8, 0xff, 0x00]) },
      },
    });
    const gcs = await startGcsMock();
    try {
      await tg.setOwner(OWNER.id, "allowed", "test");
      const fixtures = [
        msg({ message_id: 1, at: t(0), text: "Zelda wants Kia Sorento 2019 diesel, call +1 555 010 0121" }),
        msg({ message_id: 2, at: t(1), customer: BUYER2, text: "Сколько стоит доставка в Ташкент?" }),
        msg({ message_id: 3, at: t(2), from: OWNER, text: "Unique staff sentence for the log test" }),
        editedBusinessMessage(nextId(), { message_id: 1, at: t(0), edited_at: t(3), text: "Edited secret wish for a Porter" }),
        msg({ message_id: 4, at: t(4), caption: "photo caption words", extra: { photo: tgPhoto("logphoto", 4) } }),
        msg({ message_id: 5, at: t(5), extra: { contact: { phone_number: "998000007777", first_name: "Test", last_name: "Buyer", user_id: BUYER.id } } }),
        deletedBusinessMessages(nextId(), [2], { customer: BUYER2 }),
        msg(command({ message_id: 6, at: t(6), name: "/stop", length: 5 })),
      ];
      for (const f of fixtures) expect((await postTg(server, f)).status).toBe(200);
      clock = new Date("2026-10-10T06:10:00Z");
      const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} } });
      const w = new TelegramInbound(db, { now: () => clock, api: new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) }), store });
      const r = await w.runOnce();
      expect(r).toMatchObject({ messages: 5, echoes: 1, edits: 1, deletes: 1, media_stored: 1, failed_rows: 0 });
      const logged = out.join("\n");
      expect(logged).toMatch(/tg-worker inbox=\d+/);
      expect(logged).toMatch(/tg-webhook POST 200 bytes=\d+ kind=business_message inbox=\d+/);
      const secrets = [
        TG_TOKEN, TG_SECRET, CONNECTION_ID, "api.telegram.org", mock.base, "photos/file_77.jpg", "test-file-id", "998000007777", "5550100121",
        String(OWNER.id), String(BUYER.id), String(BUYER2.id), BUYER.username!, OWNER.username!, "Test Buyer", "Покупатель", "G9 Motors",
        "Zelda", "Sorento", "Ташкент", "Unique staff sentence", "Edited secret", "Porter", "photo caption", "/stop",
      ];
      for (const s of secrets) expect(logged).not.toContain(s);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await mock.close();
      await gcs.close();
      for (const s of spies) s.mockRestore();
    }
  });
});
