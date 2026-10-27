import { createHash } from "node:crypto";
import { getEventListeners } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TgBusinessConnection } from "@crm/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { GcsClient, GcsError } from "../src/cloud/gcs.js";
import { CrmRepository, MessageRepository, type Db } from "../src/storage/index.js";
import { TelegramRepository, tgExternalId } from "../src/storage/telegram.js";
import { TG_FILE_MAX_BYTES, TgApiError, TgBotApi, type TgBotApiLike } from "../src/telegram/bot-api.js";
import { tgCommand } from "../src/telegram/cli.js";
import { tgContentOf } from "../src/telegram/content.js";
import {
  runTgWorkerLoop,
  TelegramInbound,
  tgConnectionIdOf,
  tgConnectionInput,
  tgMediaContentType,
  tgMediaObjectName,
  tgTransientMediaError,
  type TgInboundOptions,
} from "../src/telegram/inbound.js";
import { buildTgStatus, TgRemoteStatus, writeTgStatusFile } from "../src/telegram/status.js";
import { tgSentMessageId } from "../src/telegram/user/sender.js";
import { startTgWebhookServer } from "../src/telegram/webhook-server.js";
import { Secret } from "../src/whatsapp/config.js";
import { WhatsAppInbound } from "../src/whatsapp/inbound.js";
import type { InquiryParserLike } from "../src/messages/drafts.js";
import { InquiryParser, RuleBasedInquiryParser, type MessagesParseClient } from "../src/parser/index.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { startGcsMock } from "./helpers/gcs-mock.js";
import { fail, ok, startTgApiMock, type TgApiReply } from "./helpers/tg-api-mock.js";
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

    // sudo g9crm tg allow <사용자 ID>
    const out: string[] = [];
    expect(await tgCommand("tg-allow", { user: String(OWNER.id) }, {}, { openDb: async () => shared(), out: (l) => out.push(l), err: (l) => out.push(l) })).toBe(0);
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

  it("empties a denied account's updates, a group chat and an unsubscribed kind (foreign, ignored); an allowed account's are applied whatever the stored connection state", async () => {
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

    // our account turned the bot off, and that update was stored before a message sent while it was on (Telegram queues
    // connection updates per account and messages per chat, delivered in parallel): applied all the same - Telegram
    // sends business updates only while a connection is on; an edit and a delete of that chat too
    await ingest(businessConnection(nextId(), { enabled: false }), msg({ message_id: 4, at: AT, text: "sent while on" }));
    expect(await run()).toMatchObject({ connections: 1, held: 0, messages: 1 });
    expect(lines).toContain("tg-worker connection disabled owner=allowed rights=none");
    expect((await logged(4)).text).toBe("sent while on");
    await ingest(editedBusinessMessage(nextId(), { message_id: 4, at: AT, edited_at: t(20), text: "sent while on (edited)" }), deletedBusinessMessages(nextId(), [4]));
    expect(await run()).toMatchObject({ edits: 1, deletes: 1, held: 0 });
    expect(await logged(4)).toMatchObject({ text: "sent while on (edited)", data: { deleted_at: "2026-10-10T06:00:30.000Z" } });
    // a row held for an allowed account's connection that was off (as before this fix): the next pass's sweep releases it
    await ingest(msg({ message_id: 5, at: AT, text: "held by an earlier build" }));
    const [old] = await tg.claimTgInbox();
    await tg.holdTgInbox(old!.id, CONNECTION_ID);
    expect(await run()).toMatchObject({ released: 1, messages: 1, held: 0 });
    expect(lines).toContain("tg-worker held rows of decided accounts released=1 deleted=0");
    expect((await logged(5)).text).toBe("held by an earlier build");
    // on again: nothing was waiting
    await ingest(businessConnection(nextId(), { enabled: true }));
    expect(await run()).toMatchObject({ inbox_rows: 1, connections: 1, released: 0 });
    expect(await tg.tgInboxCounts()).toMatchObject({ held: 0, parked: 0 });
  });

  it("holds only while nobody has decided: a pending account's updates wait even when its connection is on or off; tg deny deletes them", async () => {
    await ingest(businessConnection(nextId(), { enabled: false }), msg({ message_id: 1, at: AT, text: "pending account, connection off" }));
    expect(await run()).toMatchObject({ connections: 1, held: 1, messages: 0 });
    await ingest(businessConnection(nextId(), { enabled: true }), msg({ message_id: 2, at: AT, text: "pending account, connection on" }));
    expect(await run()).toMatchObject({ connections: 1, held: 1, released: 0, messages: 0 });
    expect(await tg.tgInboxCounts()).toMatchObject({ held: 2 });
    // denied: the bodies go with the decision (the CLI's statement picks the account's connections itself)
    await tg.setOwner(OWNER.id, "denied", "test");
    expect(await tg.deleteHeldForOwner(OWNER.id)).toBe(2);
    expect(await tg.tgInboxCounts()).toMatchObject({ held: 0, pending: 0 });
    expect(await count("crm_customers")).toBe(0);
  });

  it("never leaves a row held for an allowed account when tg allow lands between gate() and the hold (the sweep after the hold)", async () => {
    await connected({}, null);
    await ingest(msg({ message_id: 1, at: AT, text: "Need Kia Ray 2020" }));
    const w = worker();
    const [row] = await tg.claimTgInbox();
    // the worker read the decision: pending → hold
    const r = await w.processUpdate(row!.raw, row!.received_at);
    expect(r.hold).toBe(CONNECTION_ID);
    // `tg allow` commits now: its release finds nothing held yet
    await tg.setOwner(OWNER.id, "allowed", "test");
    expect(await tg.releaseHeldForOwner(OWNER.id)).toBe(0);
    // the worker's hold - and the sweep right after it sees the decision
    expect(await w.settle(row!.id, r)).toEqual({ released: 1, deleted: 0 });
    expect(await tg.tgInboxCounts()).toMatchObject({ held: 0, pending: 1 });
    expect(await run()).toMatchObject({ inbox_rows: 1, messages: 1, held: 0 });
    expect((await logged(1)).text).toBe("Need Kia Ray 2020");
  });

  it("applies in the same pass a row whose account tg allow allowed while the worker was between its decision read and the hold", async () => {
    await connected({}, null);
    await ingest(msg({ message_id: 1, at: AT, text: "Need Kia Ray 2020" }));
    let allowed = false;
    class AllowMidway extends TelegramInbound {
      override async processUpdate(raw: Buffer, receivedAt?: string) {
        const r = await super.processUpdate(raw, receivedAt);
        if (!allowed) {
          allowed = true;
          // tg allow commits after gate() read "pending" and before the hold: its release finds nothing held yet
          await tg.setOwner(OWNER.id, "allowed", "test");
          expect(await tg.releaseHeld([CONNECTION_ID])).toBe(0);
        }
        return r;
      }
    }
    const w = new AllowMidway(db, { now: () => clock, log: (l) => lines.push(l) });
    expect(await w.runOnce()).toMatchObject({ inbox_rows: 2, held: 1, released: 1, messages: 1 });
    expect(await tg.tgInboxCounts()).toMatchObject({ held: 0, pending: 0, processed: 1 });
  });

  it("releases on the next pass a row held while tg allow's transaction was still open (its release ran before the hold, its commit after the sweep)", async () => {
    await connected({}, null);
    await ingest(msg({ message_id: 1, at: AT, text: "Need Kia Ray 2020" }));
    const w = worker();
    const [row] = await tg.claimTgInbox();
    const r = await w.processUpdate(row!.raw, row!.received_at);
    // the CLI's release statement ran inside its transaction before the hold: nothing to release
    expect(await tg.releaseHeldForOwner(OWNER.id)).toBe(0);
    // the hold, and a sweep that cannot see the uncommitted decision yet
    expect(await w.settle(row!.id, r)).toEqual({ released: 0, deleted: 0 });
    expect(await tg.tgInboxCounts()).toMatchObject({ held: 1 });
    // the decision commits: the next pass's sweep releases the row and applies it
    await tg.setOwner(OWNER.id, "allowed", "test");
    expect(await run()).toMatchObject({ released: 1, messages: 1, held: 0 });
    expect(await tg.tgInboxCounts()).toMatchObject({ held: 0, pending: 0, processed: 1 });
  });

  it("deletes, never keeps, a row held as tg deny lands - and a denied account's rows held earlier go with the next sweep", async () => {
    await connected({}, null);
    await ingest(msg({ message_id: 1, at: AT, text: "someone else's chat" }), msg({ message_id: 2, at: AT, text: "and another" }));
    const w = worker();
    const [a, b] = await tg.claimTgInbox();
    const ra = await w.processUpdate(a!.raw, a!.received_at);
    await tg.setOwner(OWNER.id, "denied", "test");
    expect(await tg.deleteHeldForOwner(OWNER.id)).toBe(0);
    expect(await w.settle(a!.id, ra)).toEqual({ released: 0, deleted: 1 });
    // a row held before the decision (and missed by the CLI) is deleted by the next pass's sweep
    await tg.holdTgInbox(b!.id, CONNECTION_ID);
    expect(await run()).toMatchObject({ held_deleted: 1, inbox_rows: 0 });
    expect(lines).toContain("tg-worker held rows of decided accounts released=0 deleted=1");
    expect(await count("crm_tg_inbox")).toBe(0);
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

  it("defers a row while getBusinessConnection fails for a temporary reason: no attempt counted, retry_after honoured, at most an hour apart, never parked within 7 days", async () => {
    await tg.setOwner(OWNER.id, "allowed", "test");
    let reply: TgApiReply = fail(429, "Too Many Requests: retry after 600", 600);
    const mock = await startTgApiMock({ token: TG_TOKEN, routes: { getBusinessConnection: () => reply } });
    const inbox = async () =>
      (await db.query<{ attempts: number; parked: boolean; last_error: string | null; result: unknown; wait: number; raw_len: number }>(
        `SELECT attempts, parked_at IS NOT NULL AS parked, last_error, result, round(extract(epoch FROM next_attempt_at - now()))::int AS wait,
                length(raw)::int AS raw_len FROM crm_tg_inbox WHERE processed_at IS NULL ORDER BY id`,
      )).rows;
    try {
      const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
      await ingest(msg({ message_id: 1, at: AT, text: "hello" }));
      // rate-limited: due again after retry_after, not after the 30 s step; the claim's attempt is given back
      expect(await run({ api })).toMatchObject({ inbox_rows: 1, failed_rows: 1, deferred_rows: 1, parked_rows: 0, messages: 0 });
      let [row] = await inbox();
      expect(row).toMatchObject({ attempts: 0, parked: false, last_error: "TgApiError:RATE", result: { deferred: 1 } });
      expect(row!.wait).toBeGreaterThanOrEqual(598);
      // unreachable, overloaded, refusing the token: 12 more deferrals (5 would have parked it before), at most an hour apart
      for (const [i, r] of [{ status: 502, text: "Bad Gateway" }, fail(401, "Unauthorized"), fail(500, "Internal Server Error")].flatMap((x) => [x, x, x, x]).entries()) {
        reply = r;
        await due();
        expect(await run({ api }), `deferral ${i + 2}`).toMatchObject({ deferred_rows: 1, parked_rows: 0 });
      }
      [row] = await inbox();
      expect(row).toMatchObject({ attempts: 0, parked: false, last_error: "TgApiError:SERVER", result: { deferred: 13 } });
      expect(row!.raw_len).toBeGreaterThan(0);
      expect(row!.wait).toBeGreaterThan(3500);
      expect(row!.wait).toBeLessThanOrEqual(3600);
      expect(lines.join("\n")).toMatch(/tg-worker inbox=\d+ deferred error=TgApiError:SERVER retry_in=3600s/u);
      // the API answers again: applied, and the next deferral run starts from 30 s
      reply = ok(businessConnectionObject());
      await due();
      expect(await run({ api })).toMatchObject({ inbox_rows: 1, messages: 1, failed_rows: 0, deferred_rows: 0 });

      // a row 8 days old (someone else's connection, never seen) still failing: parked at last, its body emptied
      reply = { status: 503, text: "Service Unavailable" };
      await ingest(msg({ message_id: 1, at: AT, customer: BUYER2, text: "a chat of another account", connection: OTHER_CONNECTION_ID }));
      await db.exec("UPDATE crm_tg_inbox SET received_at = now() - interval '8 days' WHERE processed_at IS NULL");
      expect(await run({ api })).toMatchObject({ deferred_rows: 1, parked_rows: 1 });
      expect(await tg.tgInboxCounts()).toMatchObject({ parked: 1, pending: 0 });
      expect((await db.query<{ n: number }>("SELECT length(raw)::int AS n FROM crm_tg_inbox WHERE parked_at IS NOT NULL")).rows).toEqual([{ n: 0 }]);
      expect(lines.join("\n")).toMatch(/deferred error=TgApiError:SERVER retry_in=\d+s parked \(7 days\)/u);
      for (const s of [TG_TOKEN, CONNECTION_ID, OTHER_CONNECTION_ID, mock.base, "Too Many Requests"]) expect(lines.join("\n")).not.toContain(s);
    } finally {
      await mock.close();
    }
  });

  it("holds a row whose connection the Bot API does not know (released when it is seen and its account allowed, else expired); a parked body is kept only for an allowed account", async () => {
    await tg.setOwner(OWNER.id, "allowed", "test");
    const UNKNOWN = "test-connection-0009-not-real";
    const mock = await startTgApiMock({ token: TG_TOKEN, routes: { getBusinessConnection: fail(400, "Bad Request: business connection not found") } });
    try {
      const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
      await ingest(msg({ message_id: 1, at: AT, text: "sent before the connection was known", connection: UNKNOWN }));
      expect(await run({ api })).toMatchObject({ inbox_rows: 1, held: 1, failed_rows: 0, messages: 0 });
      expect((await db.query("SELECT held_connection, attempts, length(raw) > 0 AS body FROM crm_tg_inbox")).rows).toEqual([{ held_connection: UNKNOWN, attempts: 0, body: true }]);
      expect(lines).toContain("tg-worker connection unknown to the Bot API (TgApiError:INPUT): held until it is seen (TG_HELD_DAYS)");
      // its business_connection arrives, the account is allowed: released and applied in the same pass
      await ingest(businessConnection(nextId(), { id: UNKNOWN }));
      expect(await run({ api })).toMatchObject({ connections: 1, released: 1, messages: 1 });
      expect((await logged(1)).text).toBe("sent before the connection was known");
      // one never seen again is deleted after TG_HELD_DAYS by the housekeeping
      await ingest(msg({ message_id: 2, at: AT, customer: BUYER2, text: "never seen", connection: "test-connection-0010-not-real" }));
      expect(await run({ api })).toMatchObject({ held: 1 });
      await db.exec("UPDATE crm_tg_inbox SET held_at = now() - interval '8 days' WHERE held_connection IS NOT NULL");
      expect(await tg.expireHeld(7)).toBe(1);
      expect(await tg.tgInboxCounts()).toMatchObject({ held: 0, pending: 0, parked: 0 });
    } finally {
      await mock.close();
    }

    // counted failures: a row of a connection nobody knows (no Bot API to ask) is parked with its body emptied; one of
    // an allowed account keeps it for a person to look at
    await ingest(msg({ message_id: 3, at: AT, customer: BUYER2, text: "unknown connection", connection: "test-connection-0011-not-real" }));
    for (let i = 1; i <= 5; i += 1) {
      expect(await run()).toMatchObject({ failed_rows: 1, deferred_rows: 0, parked_rows: i === 5 ? 1 : 0 });
      await due();
    }
    class Failing extends TelegramInbound {
      override async processUpdate(): Promise<never> {
        throw Object.assign(new Error("connection reset"), { name: "BrokenDriver" });
      }
    }
    await ingest(msg({ message_id: 4, at: AT, text: "ours, failing", connection: UNKNOWN }));
    const failing = new Failing(db, { now: () => clock, log: (l) => lines.push(l) });
    for (let i = 1; i <= 5; i += 1) {
      await failing.runOnce();
      await due();
    }
    const { rows } = await db.query<{ last_error: string; body: boolean }>("SELECT last_error, length(raw) > 0 AS body FROM crm_tg_inbox WHERE parked_at IS NOT NULL ORDER BY id");
    expect(rows).toEqual([{ last_error: "UnknownConnection", body: false }, { last_error: "BrokenDriver", body: true }]);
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
  it("logs customer messages and staff replies (Web or app, an automatic message, the bot) by account · chat · message id; a redelivery adds nothing", async () => {
    await connected();
    await ingest(
      msg({ message_id: 10, at: t(0), text: "Do you have Kia Sorento 2019?" }),
      msg({ message_id: 11, at: t(5), from: OWNER, text: "Yes, lot 3", extra: { reply_to_message: { message_id: 10, date: unix(t(0)), chat: privateChat(BUYER), text: "quoted" } } }),
      // the account's away, greeting or scheduled message
      msg({ message_id: 12, at: t(6), from: OWNER, text: "We are away until Monday", extra: { is_from_offline: true } }),
      msg({ message_id: 13, at: t(7), from: BOT, text: "Bot reply", extra: { sender_business_bot: tgUser(BOT) } }),
    );
    expect(await run()).toMatchObject({ messages: 1, echoes: 3, customers_created: 1, failed_rows: 0 });
    const m10 = await logged(10);
    expect(m10.external_id).toBe(`b:${OWNER.id}:${BUYER.id}:10`);
    expect(m10).toMatchObject({ channel: "telegram", direction: "in", source: "live", state: "open", draft: true, lang: "en", data: { business: true } });
    expect(m10.labels.map((h) => h.label)).toEqual(["inquiry.stock"]);
    expect(await logged(11)).toMatchObject({ direction: "echo", state: "done", draft: false, labels: [], label_source: null, context_id: m10.external_id, customer_id: m10.customer_id });
    expect((await logged(11)).data).not.toHaveProperty("automatic");
    expect(await logged(12)).toMatchObject({ direction: "echo", data: { automatic: true } });
    // the 0.9.0 drafts' key is gone (unreleased: nothing to migrate)
    expect((await logged(12)).data).not.toHaveProperty("away");
    expect(await logged(13)).toMatchObject({ direction: "echo", data: { by_bot: true } });
    expect((await logged(13)).data).not.toHaveProperty("automatic");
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

  it("the account's own message the tg-user service sent for a dispatch is the CRM's: data.dispatch_id and data.origin crm (kit 0.10.0)", async () => {
    await connected();
    await ingest(msg({ message_id: 20, at: t(0), text: "Do you have Kia Sorento 2019?" }));
    await run();
    const customerId = (await customerOf(BUYER))!;
    // what the sender records: sent, with Telegram's message id
    const sent = async (id: string, recipient: string, messageId: string) => {
      await crm.recordDispatch({ dispatch_id: id, inquiry_id: null, channel: "telegram", created_at: t(1), kind: "draft", body: "Yes, lot 3", recipient_ids: [recipient] });
      await db.query(
        `UPDATE crm_dispatches SET status = 'approved', decided_by = 'approver@example.test', decided_at = $2, send_state = 'sent', sent_at = $2, sent_message_id = $3
          WHERE dispatch_id = $1`,
        [id, t(2), messageId],
      );
    };
    await sent("draft-echo0001", customerId, "21");
    // the same message id for another customer, and ids of messages that are not the account's own
    await sent("draft-echo0002", "CTG-other0002", "22");
    await sent("draft-echo0003", customerId, "23");
    await sent("draft-echo0004", customerId, "24");
    await ingest(
      msg({ message_id: 21, at: t(3), from: OWNER, text: "Yes, lot 3" }),
      msg({ message_id: 22, at: t(4), from: OWNER, text: "Typed on Telegram Web" }),
      msg({ message_id: 23, at: t(5), from: BOT, text: "Bot reply", extra: { sender_business_bot: tgUser(BOT) } }),
      msg({ message_id: 24, at: t(6), from: OWNER, text: "We are away", extra: { is_from_offline: true } }),
    );
    expect(await run()).toMatchObject({ echoes: 4, failed_rows: 0 });
    expect(await logged(21)).toMatchObject({ direction: "echo", state: "done", dispatch_id: "draft-echo0001", data: { business: true, dispatch_id: "draft-echo0001", origin: "crm" } });
    for (const id of [22, 23, 24]) {
      const m = await logged(id);
      expect(m.dispatch_id, String(id)).toBeNull();
      expect(m.data, String(id)).not.toHaveProperty("origin");
      expect(m.data, String(id)).not.toHaveProperty("dispatch_id");
    }
    // an edit of the CRM's message that comes before the message is logged as the message: the CRM's too
    await sent("draft-echo0005", customerId, "25");
    await ingest(editedBusinessMessage(nextId(), { message_id: 25, at: t(7), from: OWNER, text: "Yes, lot 3 (edited)" }));
    expect(await run()).toMatchObject({ echoes: 1, edits: 1 });
    expect(await logged(25)).toMatchObject({ dispatch_id: "draft-echo0005", data: { origin: "crm", edited_at: expect.any(String) } });
  });

  it("the CRM's message is the sending account's: another connected account's own message with the same id stays staff's (message ids count per account)", async () => {
    await connected();
    await connected({ id: OTHER_CONNECTION_ID, owner: STRANGER });
    await ingest(msg({ message_id: 30, at: t(0), text: "Do you have Kia Sorento 2019?" }));
    await run();
    const customerId = (await customerOf(BUYER))!;
    // the tg-user service sent it from the company account (OWNER) as that account's message 31
    expect(tgSentMessageId(String(OWNER.id), "31")).toBe("7000000001:31");
    await crm.recordDispatch({ dispatch_id: "draft-acct0001", inquiry_id: null, channel: "telegram", created_at: t(1), kind: "draft", body: "Yes, lot 3", recipient_ids: [customerId] });
    await db.query(
      `UPDATE crm_dispatches SET status = 'approved', decided_by = 'approver@example.test', decided_at = $2, send_state = 'sent', sent_at = $2, sent_message_id = $3
        WHERE dispatch_id = $1`,
      ["draft-acct0001", t(2), tgSentMessageId(String(OWNER.id), "31")],
    );
    // the other business account's own message 31 to the same customer: staff's, not the CRM's
    await ingest(msg({ message_id: 31, at: t(3), from: STRANGER, text: "Typed by the other shop", connection: OTHER_CONNECTION_ID }));
    expect(await run()).toMatchObject({ echoes: 1, failed_rows: 0 });
    const other = (await messages.getMessageByExternalId("telegram", ext(31, BUYER, STRANGER)))!;
    expect(other).toMatchObject({ direction: "echo", customer_id: customerId, dispatch_id: null });
    expect(other.data).not.toHaveProperty("origin");
    // the company account's message 31: the CRM's
    await ingest(msg({ message_id: 31, at: t(4), from: OWNER, text: "Yes, lot 3" }));
    expect(await run()).toMatchObject({ echoes: 1, failed_rows: 0 });
    expect(await logged(31)).toMatchObject({ direction: "echo", dispatch_id: "draft-acct0001", data: { origin: "crm", dispatch_id: "draft-acct0001" } });
  });

  it("kit 0.12.10: the bot's echo of a message the tg-user sender logged itself is a duplicate that only sets data.bot_echo_at, once - an edit of it too; no other row gets it", async () => {
    await connected();
    await ingest(msg({ message_id: 40, at: t(0), text: "Do you have Kia Sorento 2019?" }));
    await run();
    const customerId = (await customerOf(BUYER))!;
    // what the sender writes at the send (telegram/user/sender.ts #logSent)
    const sentRow = (n: number, dispatchId: string) =>
      messages.insertMessage({
        channel: "telegram", external_id: ext(n), direction: "echo", source: "live", customer_id: customerId, type: "text", sent_at: t(1), text: "Yes, lot 3", state: "done",
        dispatch_id: dispatchId, data: { dispatch_id: dispatchId, origin: "crm", logged_by: "tg-user" },
      });
    await sentRow(41, "draft-log00041");
    await sentRow(42, "draft-log00042");
    // the echo of 41, and staff's own message typed in the app (the bot's row)
    await ingest(msg({ message_id: 41, at: t(2), from: OWNER, text: "Yes, lot 3" }), msg({ message_id: 43, at: t(3), from: OWNER, text: "Typed in the app" }));
    expect(await run()).toMatchObject({ echoes: 1, duplicates: 1, failed_rows: 0 });
    const first = clock.toISOString();
    expect(await logged(41)).toMatchObject({ direction: "echo", dispatch_id: "draft-log00041", text: "Yes, lot 3" });
    expect((await logged(41)).data).toEqual({ dispatch_id: "draft-log00041", origin: "crm", logged_by: "tg-user", bot_echo_at: first });
    expect((await logged(42)).data).not.toHaveProperty("bot_echo_at");
    expect((await logged(43)).data).not.toHaveProperty("bot_echo_at");
    expect(await count("crm_messages")).toBe(4);
    // delivered again later: the first time stays; the bot's own row is never marked
    clock = new Date(clock.getTime() + 60_000);
    await ingest(msg({ message_id: 41, at: t(2), from: OWNER, text: "Yes, lot 3" }), msg({ message_id: 43, at: t(3), from: OWNER, text: "Typed in the app" }));
    expect(await run()).toMatchObject({ echoes: 0, duplicates: 2 });
    expect((await logged(41)).data.bot_echo_at).toBe(first);
    expect((await logged(43)).data).not.toHaveProperty("bot_echo_at");
    // staff edited the other one in the app: the edit applies, and the bot sees that chat too
    await ingest(editedBusinessMessage(nextId(), { message_id: 42, at: t(4), from: OWNER, text: "Yes, lot 3 (edited)" }));
    expect(await run()).toMatchObject({ edits: 1, failed_rows: 0 });
    expect(await logged(42)).toMatchObject({ text: "Yes, lot 3 (edited)", dispatch_id: "draft-log00042", data: { origin: "crm", logged_by: "tg-user", bot_echo_at: clock.toISOString(), edited_at: expect.any(String) } });
    expect(await count("crm_messages")).toBe(4);
  });

  it("logs a customer's automatic message (their own away or greeting reply, is_from_offline) as theirs, classified and done - never a draft, an inquiry or their language", async () => {
    await connected();
    // a dealer whose app names no language; our staff wrote first
    const dealer: TgPerson = { id: 7000000131, first_name: "Test", last_name: "Dealer" };
    const greeting = "Здравствуйте! Спасибо за обращение в Test Auto LLC. Мы продаём Hyundai, Kia и Toyota 2019-2021. Ответим скоро.";
    await ingest(
      msg({ message_id: 1, at: t(0), customer: dealer, from: OWNER, text: "Hello, do you still need cars from Korea?" }),
      msg({ message_id: 2, at: t(1), customer: dealer, text: greeting, extra: { is_from_offline: true } }),
    );
    expect(await run()).toMatchObject({ messages: 1, echoes: 1, customers_created: 1, failed_rows: 0 });
    const auto = await logged(2, dealer);
    // nothing for staff to do: done, not open
    expect(auto).toMatchObject({ direction: "in", state: "done", draft: false, data: { business: true, automatic: true } });
    expect(auto.labels.length).toBeGreaterThan(0);
    const id = (await customerOf(dealer))!;
    // not Russian from their automatic text
    expect((await crm.getCustomer(id))!.language).toBe("en");
    // past the quiet period: no inquiry built from it
    clock = new Date("2026-10-10T06:20:00Z");
    expect(await run()).toMatchObject({ inquiries: 0 });
    expect(await count("crm_inquiries")).toBe(0);
    // their own first message names the language and drafts as usual
    await ingest(msg({ message_id: 3, at: "2026-10-10T06:20:00Z", customer: dealer, text: "Нужен Kia Sorento 2019 дизель" }));
    await run();
    expect((await crm.getCustomer(id))!.language).toBe("ru");
    expect(await logged(3, dealer)).toMatchObject({ draft: true, state: "open" });
    expect((await logged(3, dealer)).data).not.toHaveProperty("automatic");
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

  it("gives the inquiry parser the customer's names, so the copy Claude gets has them masked - Telegram names and username, the WhatsApp profile name", async () => {
    await connected();
    const seen: Array<{ channel: string; text: string; names: readonly string[] | undefined }> = [];
    const capture = (channel: string): InquiryParserLike => ({
      parse: async (text, customerId, opts) => (seen.push({ channel, text, names: opts?.names }), new RuleBasedInquiryParser().parse(text, customerId, opts)),
    });
    const text = "Hi, Test Buyer here (test_buyer_77), need Kia Sorento 2018 2019 2020, budget 15 000 USD";
    await ingest(msg({ message_id: 1, at: at("00:00"), text }));
    clock = new Date(at("05:00"));
    expect(await run({ parser: capture("telegram") })).toMatchObject({ inquiries: 1 });
    // WhatsApp: the same flusher, the stored and profile names
    const wa = new WhatsAppInbound(db, { now: () => clock, log: (l) => lines.push(l), parser: capture("whatsapp") });
    await messages.insertInbox(metaJson(textEnvelope({ id: "wamid.NAMES1", from: "15550100311", name: "Test Profile", body: "Need Hyundai Porter 2 2019 please", at: at("00:00") })));
    expect(await wa.runOnce()).toMatchObject({ messages: 1, inquiries: 1 });
    expect(seen).toEqual([
      { channel: "telegram", text, names: ["Test Buyer", "Test", "Buyer", "test_buyer_77"] },
      { channel: "whatsapp", text: "Need Hyundai Porter 2 2019 please", names: ["Test Profile"] },
    ]);

    // through the Claude parser (use_llm): the names are gone from what leaves the CRM, the years and the amount stay
    const calls: Array<Record<string, unknown>> = [];
    const extraction = {
      makes: ["kia"], models: ["sorento"], year_min: 2018, year_max: 2020, budget_min: null, budget_max: 15000, currency: "USD", mileage_max_km: null,
      fuels: [], transmissions: [], body_types: [], quantity: null, destination_country: null, colors: null, colors_excluded: null, options: null,
      seats: null, accident: null, generations: null, generation_pref: null, intent: null, tiers: null, displacement_cc: null, first_registration: null,
    };
    const client: MessagesParseClient = { beta: { messages: { parse: async (params) => (calls.push(params), { stop_reason: "end_turn", parsed_output: extraction }) } } };
    const claude = new InquiryParser({ useLlm: true, client, logger: { info: () => {}, warn: () => {} } });
    await ingest(msg({ message_id: 2, at: at("10:00"), text: "Test again: Buyer wants a Kia Ray too, write to test_buyer_77" }));
    clock = new Date(at("15:00"));
    expect(await run({ parser: claude })).toMatchObject({ inquiries: 1 });
    const sent = JSON.stringify(calls.map((c) => c.messages));
    for (const s of ["Test", "Buyer", "test_buyer_77"]) expect(sent, s).not.toContain(s);
    expect(sent).toContain("[NAME] again: [NAME] wants a Kia Ray too");
    const customer = (await customerOf(BUYER))!;
    expect((await crm.listInquiries(customer)).map((q) => [q.source, q.text]).sort()).toEqual([
      ["telegram", text],
      ["telegram", "Test again: Buyer wants a Kia Ray too, write to test_buyer_77"],
    ]);
  });

  it("keeps the words of a customer's name that name a car in the copy Claude gets - a Telegram 'Ray Kim' asking for a Kia Ray, a WhatsApp profile 'Kia Motors Tashkent'", async () => {
    await connected();
    const calls: Array<Record<string, unknown>> = [];
    const extraction = {
      makes: ["kia"], models: ["ray"], year_min: 2019, year_max: null, budget_min: null, budget_max: 9000, currency: "USD", mileage_max_km: null,
      fuels: [], transmissions: [], body_types: [], quantity: null, destination_country: null, colors: null, colors_excluded: null, options: null,
      seats: null, accident: null, generations: null, generation_pref: null, intent: null, tiers: null, displacement_cc: null, first_registration: null,
    };
    const client: MessagesParseClient = { beta: { messages: { parse: async (params) => (calls.push(params), { stop_reason: "end_turn", parsed_output: extraction }) } } };
    const claude = new InquiryParser({ useLlm: true, client, logger: { info: () => {}, warn: () => {} } });
    const ray: TgPerson = { id: 7000000141, first_name: "Ray", last_name: "Kim", username: "ray_kim_77", language_code: "en" };
    await ingest(msg({ message_id: 1, at: at("00:00"), customer: ray, text: "Need Kia Ray 2019, budget 9000 USD. Kim, write to ray_kim_77" }));
    clock = new Date(at("05:00"));
    expect(await run({ parser: claude })).toMatchObject({ inquiries: 1 });
    const wa = new WhatsAppInbound(db, { now: () => clock, log: (l) => lines.push(l), parser: claude });
    await messages.insertInbox(metaJson(textEnvelope({ id: "wamid.CARNAME1", from: "15550100321", name: "Kia Motors Tashkent", body: "Kia Motors Tashkent here: need 5 Kia Sorento", at: at("00:00") })));
    expect(await wa.runOnce()).toMatchObject({ messages: 1, inquiries: 1 });
    // the make and the model stay; the other words of the names (and the username) are masked
    expect(calls.map((c) => (c.messages as Array<{ content: string }>)[0]!.content)).toEqual([
      "Need Kia Ray 2019, budget 9000 USD. [NAME], write to [NAME]",
      "Kia [NAME] [NAME] here: need 5 Kia Sorento",
    ]);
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

  it("logs a message whose delete came first already marked deleted - never a draft or an inquiry: a customer's message, a staff echo, an edit logged as the message", async () => {
    await connected();
    // the messages' rows were deferred (each row has its own backoff clock), the delete's row came due first
    await ingest(
      msg({ message_id: 81, at: t(0), text: "Need Kia Sorento 2019 diesel, budget 30000 USD" }),
      msg({ message_id: 82, at: t(1), from: OWNER, text: "Lot 3 is 9000 USD" }),
      editedBusinessMessage(nextId(), { message_id: 83, at: t(2), edited_at: t(4), text: "Need Hyundai Porter 2 2019 (edited)" }),
    );
    await db.exec("UPDATE crm_tg_inbox SET next_attempt_at = now() + interval '1 hour'");
    await ingest(deletedBusinessMessages(nextId(), [81, 82, 83]));
    expect(await run()).toMatchObject({ inbox_rows: 1, deletes: 0, ignored: 3, messages: 0, failed_rows: 0 });
    // the messages after all: each logged already marked
    await due();
    expect(await run()).toMatchObject({ inbox_rows: 3, messages: 2, echoes: 1, edits: 1, deletes: 3, failed_rows: 0 });
    const deleted = { deleted_at: "2026-10-10T06:00:30.000Z" };
    expect(await logged(81)).toMatchObject({ direction: "in", text: "Need Kia Sorento 2019 diesel, budget 30000 USD", draft: false, inquiry_id: null, data: deleted });
    expect(await logged(82)).toMatchObject({ direction: "echo", text: "Lot 3 is 9000 USD", data: deleted });
    expect(await logged(83)).toMatchObject({ direction: "in", text: "Need Hyundai Porter 2 2019 (edited)", draft: false, data: { ...deleted, edited_at: "2026-10-10T06:00:04.000Z" } });
    // past the quiet period: no inquiry from deleted texts
    clock = new Date("2026-10-10T07:00:00Z");
    expect((await run()).inquiries).toBe(0);
    expect(await count("crm_inquiries")).toBe(0);
    // a redelivery changes nothing; a message the delete did not name drafts as usual
    await ingest(msg({ message_id: 81, at: t(0), text: "Need Kia Sorento 2019 diesel, budget 30000 USD" }), msg({ message_id: 84, at: "2026-10-10T07:00:00Z", text: "Need Kia Ray 2020" }));
    expect(await run()).toMatchObject({ duplicates: 1, messages: 1, deletes: 0 });
    expect(await logged(84)).toMatchObject({ draft: true });
    expect((await logged(84)).data).not.toHaveProperty("deleted_at");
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
  // a JPEG whose header gives its size (SOF0, 1280 × 960): a screen copy is made only of a picture whose header sizes it
  // (kit 0.12.11 review)
  const JPEG = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0xc0, 0x05, 0x00, 0x03]),
    Buffer.alloc(120, 7),
  ]);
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
    // the three concrete Office types only: a sender-chosen "+xml" (or any other) subtype is stored as bytes, never as XML
    const OOXML = ["wordprocessingml.document", "spreadsheetml.sheet", "presentationml.presentation"].map((t) => `application/vnd.openxmlformats-officedocument.${t}`);
    for (const t of OOXML) expect(tgMediaContentType(t, NOT_PDF), t).toBe(t);
    const XHTML = Buffer.from(`<x:html xmlns:x="http://www.w3.org/1999/xhtml"><x:script>fetch("/beacon")</x:script></x:html>`);
    for (const t of [
      "application/vnd.openxmlformats-officedocument.x+xml",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
      "application/vnd.openxmlformats-officedocument.drawing",
      "application/xhtml+xml",
      "application/xml",
    ]) {
      expect(tgMediaContentType(t, XHTML), t).toBe("application/octet-stream");
    }
    expect(tgMediaObjectName("u1", "ab".repeat(32), tgMediaContentType("application/vnd.openxmlformats-officedocument.x+xml", XHTML), "2026-10-15T01:02:03Z")).toBe("media/telegram/2026/10/u1.bin");
    // the log keeps no "+" type either (the declared type is the sender's)
    const evil = tgContentOf({ message_id: 1, date: unix(AT), chat: { id: 1, type: "private" }, document: { file_id: "test-file-id-x-not-real", file_unique_id: "test-uniq-x", mime_type: "application/vnd.openxmlformats-officedocument.x+xml" } });
    expect([evil.media![0]!.mime_type, evil.files[0]!.mime_type]).toEqual([null, null]);
    const docx = tgContentOf({ message_id: 1, date: unix(AT), chat: { id: 1, type: "private" }, document: { file_id: "test-file-id-y-not-real", file_unique_id: "test-uniq-y", mime_type: OOXML[0] } });
    expect(docx.media![0]!.mime_type).toBe(OOXML[0]);
    // the connection a body names, for a parked row's fate (no other value read)
    expect(tgConnectionIdOf(tgJson(msg({ message_id: 1, at: AT, text: "x" })))).toBe(CONNECTION_ID);
    expect(tgConnectionIdOf(tgJson(deletedBusinessMessages(1, [1], { connection: OTHER_CONNECTION_ID })))).toBe(OTHER_CONNECTION_ID);
    expect(tgConnectionIdOf(tgJson(businessConnection(1)))).toBe(CONNECTION_ID);
    for (const raw of [Buffer.from("not json"), tgJson({ update_id: 1, message: { text: "x" } }), Buffer.alloc(0)]) expect(tgConnectionIdOf(raw)).toBeNull();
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
        // the same photo sent back by the company account (an echo): recorded metadata-only since kit 0.12.0, never fetched
        msg({ message_id: 4, at: t(4), from: OWNER, extra: { photo: tgPhoto("p1", JPEG.length) } }),
      );
      expect(await run({ api, store })).toMatchObject({ messages: 3, echoes: 1, media_stored: 3, media_failed: 0, media_too_large: 0, media_previews: 1 });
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
        ["skipped", null, null, null],
      ]);
      expect([...gcs.objects.entries()].filter(([name]) => name.startsWith("media/")).map(([name, o]) => [name, o.contentType, o.body.equals(files[Object.keys(files).find((k) => name.includes(files[k]!.unique))!]!.bytes)]).sort()).toEqual([
        [`media/telegram/${month}/test-uniq-doc.bin`, "application/octet-stream", true],
        [`media/telegram/${month}/test-uniq-p1.jpg`, "image/jpeg", true],
        [`media/telegram/${month}/test-uniq-voice.ogg`, "audio/ogg", true],
      ]);
      expect((await logged(1)).media).toEqual([{ kind: "image", mime_type: "image/jpeg", size: JPEG.length, file_unique_id: "test-uniq-p1", stored: true, sha256: sha(JPEG) }]);
      // kit 0.12.11: the customer's photo has its screen copy (its largest size is at most 1280 px: the stored file itself) -
      // the PDF, the voice note and the company's echo none
      const photoId = (await logged(1)).message_id;
      expect([...gcs.objects.keys()].filter((k) => k.startsWith("previews/"))).toEqual([`previews/${photoId}/0.json`]);
      expect(gcs.json(`previews/${photoId}/0.json`)).toEqual({ v: 1, message_id: photoId, idx: 0, mime: "image/jpeg", w: 1280, h: 960, data: JPEG.toString("base64") });
      expect(gcs.objects.get(`previews/${photoId}/0.json`)!.contentType).toMatch(/^application\/json/u);
      expect((await db.query("SELECT message_id, idx, object_name, mime, w, h, bytes, source FROM crm_message_previews")).rows).toEqual([
        { message_id: photoId, idx: 0, object_name: `previews/${photoId}/0.json`, mime: "image/jpeg", w: 1280, h: 960, bytes: JPEG.length, source: "original" },
      ]);
      // getFile with the file id, the download by its path; the token only in the path, recorded apart
      expect(mock.requests.filter((r) => r.route === "getFile").map((r) => (r.json as { file_id: string }).file_id)).toEqual([
        "test-file-id-p1-not-real", "test-file-id-doc-not-real", "test-file-id-voice-not-real",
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

  it("is too large by the declared size, by getFile, by Telegram's refusal and by the download; fails after 5 attempts for an error about the file; skips without a bucket", async () => {
    const BIG = TG_FILE_MAX_BYTES + 1;
    const mock = await startTgApiMock({
      token: TG_TOKEN,
      routes: {
        getFile: (req) => {
          const id = (req.json as { file_id: string }).file_id;
          if (id.includes("bigfile")) return ok({ file_id: id, file_unique_id: "test-uniq-bigfile", file_size: BIG });
          if (id.includes("refused")) return fail(400, "Bad Request: file is too big");
          return fail(400, "Bad Request: invalid file_id");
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
        { file_unique_id: "test-uniq-broken", status: "failed", attempts: 5, last_error: "TgApiError:INPUT" },
      ]);
      expect(gcs.objects.size).toBe(0);
      expect(lines.join("\n")).toContain("error=TgApiError:INPUT gave up");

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
      for (const s of [TG_TOKEN, "invalid file_id", "file_9.zip"]) expect(lines.join("\n")).not.toContain(s);
    } finally {
      await mock.close();
      await gcs.close();
    }
  });

  it("tells temporary errors (Bot API, bucket, a short download) from errors about the file", () => {
    for (const kind of ["NETWORK", "SERVER", "RATE", "AUTH"] as const) expect(tgTransientMediaError(new TgApiError(kind, "x")), kind).toBe(true);
    for (const kind of ["INPUT", "PROTOCOL", "CONFLICT", "TOO_LARGE"] as const) expect(tgTransientMediaError(new TgApiError(kind, "x")), kind).toBe(false);
    // the Bot API server's 400 for every file it could not get from Telegram for now (their 5xx and 429 too): temporary
    const unavailable = "Telegram getFile 400 — Bad Request: wrong file_id or the file is temporarily unavailable";
    expect(tgTransientMediaError(new TgApiError("INPUT", unavailable, 400, 400))).toBe(true);
    expect(tgTransientMediaError(new TgApiError("INPUT", unavailable.replace("temporarily", "Temporarily"), 400, null))).toBe(true);
    // any other 400 is about the file; so is a download's 404 (the path expired: getFile again), whatever its text
    expect(tgTransientMediaError(new TgApiError("INPUT", "Telegram getFile 400 — Bad Request: invalid file_id", 400, 400))).toBe(false);
    expect(tgTransientMediaError(new TgApiError("INPUT", "file is temporarily unavailable", 404, null))).toBe(false);
    for (const status of [0, 408, 429, 500, 502, 503, 401, 403]) expect(tgTransientMediaError(new GcsError("put x", status)), String(status)).toBe(true);
    for (const status of [400, 404, 412]) expect(tgTransientMediaError(new GcsError("put x", status)), String(status)).toBe(false);
    expect(tgTransientMediaError(new RangeError("x"))).toBe(false);
  });

  it("retries Telegram's 400 'file is temporarily unavailable' like any temporary error, and fails a file only after 5 errors about it - however many temporary tries came first", async () => {
    let reply: TgApiReply = fail(400, "Bad Request: wrong file_id or the file is temporarily unavailable");
    const mock = await startTgApiMock({ token: TG_TOKEN, routes: { getFile: () => reply, "file:photos/file_u1.jpg": { bytes: JPEG } } });
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
    const media = async () => (await db.query<{ status: string; attempts: number; hard_attempts: number; last_error: string | null }>("SELECT status, attempts, hard_attempts, last_error FROM crm_tg_media ORDER BY id")).rows;
    const mediaDue = () => db.exec("UPDATE crm_tg_media SET next_attempt_at = now() - interval '1 second' WHERE status = 'pending'");
    try {
      await connected();
      await ingest(msg({ message_id: 1, at: t(1), extra: { photo: tgPhoto("u1", JPEG.length) } }));
      // Telegram cannot give the file for now: 7 tries and still pending (it was failed at the 5th before), none counted
      expect(await run({ api, store })).toMatchObject({ messages: 1, media_failed: 0, media_stored: 0 });
      for (let i = 2; i <= 7; i += 1) {
        await mediaDue();
        expect(await run({ api, store }), `try ${i}`).toMatchObject({ media_failed: 0, media_stored: 0 });
      }
      expect(await media()).toEqual([{ status: "pending", attempts: 7, hard_attempts: 0, last_error: "TgApiError:INPUT" }]);
      expect(lines.join("\n")).toMatch(/tg-worker media=\d+ failed attempt=7 error=TgApiError:INPUT temporary$/mu);
      // then Telegram refuses the file id itself: the first of 5 such errors, not the 8th attempt
      reply = fail(400, "Bad Request: invalid file_id");
      await mediaDue();
      expect(await run({ api, store })).toMatchObject({ media_failed: 0 });
      expect(await media()).toMatchObject([{ status: "pending", attempts: 8, hard_attempts: 1 }]);
      for (let i = 2; i <= 5; i += 1) {
        await mediaDue();
        expect((await run({ api, store })).media_failed, `refusal ${i}`).toBe(i === 5 ? 1 : 0);
      }
      expect(await media()).toEqual([{ status: "failed", attempts: 12, hard_attempts: 5, last_error: "TgApiError:INPUT" }]);
      expect(lines.join("\n")).toMatch(/failed attempt=12 error=TgApiError:INPUT gave up/u);
      // tg-media-retry clears both counts; the file is stored once Telegram gives it
      expect(await tg.requeueFailedMedia()).toBe(1);
      expect(await media()).toMatchObject([{ status: "pending", attempts: 0, hard_attempts: 0, last_error: null }]);
      reply = ok({ file_id: "test-file-id-u1-not-real", file_unique_id: "test-uniq-u1", file_size: JPEG.length, file_path: "photos/file_u1.jpg" });
      expect(await run({ api, store })).toMatchObject({ media_stored: 1, media_failed: 0 });
      for (const s of [TG_TOKEN, "temporarily unavailable", "invalid file_id", "file_u1", "test-file-id"]) expect(lines.join("\n")).not.toContain(s);
    } finally {
      await mock.close();
      await gcs.close();
    }
  });

  it("retries an attachment through temporary errors - retry_after honoured, at most an hour apart, never failed within 7 days - and tg-media-retry puts failed rows back", async () => {
    let mode: "rate" | "network" | "auth" | "server" | "short" | "ok" = "rate";
    const api: TgBotApiLike = {
      getMe: () => Promise.reject(new Error("unused")),
      getWebhookInfo: () => Promise.reject(new Error("unused")),
      getBusinessConnection: () => Promise.reject(new Error("unused")),
      getFile: async (id) => {
        if (mode === "rate") throw new TgApiError("RATE", "Telegram getFile 429 — Too Many Requests", 429, 429, 3600);
        if (mode === "network") throw new TgApiError("NETWORK", "Telegram Bot API 에 닿지 못했습니다(getFile · TypeError)");
        if (mode === "auth") throw new TgApiError("AUTH", "Telegram getFile 401 — Unauthorized", 401, 401);
        if (mode === "server") throw new TgApiError("SERVER", "Telegram getFile 502", 502, 502);
        return { file_id: id, file_unique_id: "test-uniq-t1", file_size: JPEG.length + (mode === "short" ? 1 : 0), file_path: "photos/file_t1.jpg" };
      },
      downloadFile: async () => new Uint8Array(JPEG),
    };
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    const media = async () =>
      (await db.query<{ status: string; attempts: number; last_error: string | null; wait: number }>(
        "SELECT status, attempts, last_error, round(extract(epoch FROM next_attempt_at - now()))::int AS wait FROM crm_tg_media ORDER BY id",
      )).rows[0]!;
    const mediaDue = () => db.exec("UPDATE crm_tg_media SET next_attempt_at = now() - interval '1 second' WHERE status = 'pending'");
    try {
      await connected();
      await ingest(msg({ message_id: 1, at: t(1), extra: { photo: tgPhoto("t1", JPEG.length) } }));
      // rate-limited for an hour: the next try waits that long
      expect(await run({ api, store })).toMatchObject({ messages: 1, media_stored: 0, media_failed: 0 });
      expect(await media()).toMatchObject({ status: "pending", attempts: 1, last_error: "TgApiError:RATE" });
      expect((await media()).wait).toBeGreaterThanOrEqual(3599);
      // unreachable, a refused token, a server error, a download short of its size, the bucket failing: 14 more tries,
      // still pending (5 would have failed it before), the wait capped at an hour
      for (const m of ["network", "auth", "server", "short"] as const) {
        mode = m;
        for (let i = 0; i < 3; i += 1) {
          await mediaDue();
          expect(await run({ api, store }), `${m} ${i}`).toMatchObject({ media_failed: 0, media_stored: 0 });
        }
      }
      mode = "ok";
      gcs.failNext.push(503, 503, 503, 503, 503, 503);
      for (let i = 0; i < 2; i += 1) {
        await mediaDue();
        expect(await run({ api, store })).toMatchObject({ media_failed: 0, media_stored: 0 });
      }
      expect(await media()).toMatchObject({ status: "pending", attempts: 15, last_error: "GcsError" });
      expect((await media()).wait).toBeGreaterThan(3590);
      expect((await media()).wait).toBeLessThanOrEqual(3600);
      expect(lines.join("\n")).toMatch(/tg-worker media=\d+ failed attempt=\d+ error=SizeMismatch temporary/u);
      // the outage is over: stored
      await mediaDue();
      expect(await run({ api, store })).toMatchObject({ media_stored: 1, media_failed: 0 });
      expect([...gcs.objects.keys()].filter((k) => k.startsWith("media/"))).toEqual([expect.stringMatching(/^media\/telegram\/\d{4}\/\d{2}\/test-uniq-t1\.jpg$/u)]);

      // however long a row has retried, the interval never overflows; 7 days old, a temporary error fails it at last
      mode = "network";
      await ingest(msg({ message_id: 2, at: t(2), extra: { photo: tgPhoto("t2", JPEG.length) } }));
      expect(await run({ api, store })).toMatchObject({ messages: 1, media_failed: 0 });
      await db.exec("UPDATE crm_tg_media SET attempts = 60 WHERE status = 'pending'");
      await mediaDue();
      expect(await run({ api, store })).toMatchObject({ media_failed: 0 });
      const long = (await db.query<{ attempts: number; wait: number }>("SELECT attempts, round(extract(epoch FROM next_attempt_at - now()))::int AS wait FROM crm_tg_media WHERE status = 'pending'")).rows;
      expect(long).toHaveLength(1);
      expect(long[0]!.attempts).toBe(61);
      expect(long[0]!.wait).toBeGreaterThan(3590);
      expect(long[0]!.wait).toBeLessThanOrEqual(3600);
      await db.exec("UPDATE crm_tg_media SET created_at = now() - interval '8 days' WHERE status = 'pending'");
      await mediaDue();
      expect(await run({ api, store })).toMatchObject({ media_failed: 1 });
      expect(lines.join("\n")).toMatch(/error=TgApiError:NETWORK temporary gave up/u);
      expect(await tg.mediaCounts()).toMatchObject({ failed: 1, stored: 1, pending: 0 });
      // crm tg-media-retry: back in line, attempts and error cleared - and fetched once the API works
      expect(await tg.requeueFailedMedia()).toBe(1);
      expect(await db.query("SELECT status, attempts, last_error FROM crm_tg_media WHERE file_unique_id = 'test-uniq-t2'")).toMatchObject({ rows: [{ status: "pending", attempts: 0, last_error: null }] });
      expect(await tg.requeueFailedMedia()).toBe(0);
      mode = "ok";
      expect(await run({ api, store })).toMatchObject({ media_stored: 1, media_failed: 0 });
      expect(await tg.mediaCounts()).toMatchObject({ failed: 0, stored: 2, pending: 0 });
      for (const s of ["photos/file_t1.jpg", "test-file-id", "Too Many Requests", "Unauthorized"]) expect(lines.join("\n")).not.toContain(s);
    } finally {
      await gcs.close();
    }
  });

  it("an edit that replaces the attachment keeps the earlier item in data.edits and fetches the new file; the earlier copy stays in the bucket", async () => {
    // a PNG whose IHDR gives its size (640 × 480 - kit 0.12.11 review: only a sized picture is copied)
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x02, 0x80, 0x00, 0x00, 0x01, 0xe0]), Buffer.alloc(64, 3)]);
    const bytes: Record<string, Buffer> = { "test-uniq-first": JPEG, "test-uniq-second": PNG, "test-uniq-third": NOT_PDF };
    const api: TgBotApiLike = {
      getMe: () => Promise.reject(new Error("unused")),
      getWebhookInfo: () => Promise.reject(new Error("unused")),
      getBusinessConnection: () => Promise.reject(new Error("unused")),
      getFile: async (id) => {
        const unique = id.replace(/^test-file-id-/u, "test-uniq-").replace(/-not-real$/u, "");
        return { file_id: id, file_unique_id: unique, file_size: bytes[unique]!.length, file_path: `documents/${unique}.bin` };
      },
      downloadFile: async (path) => new Uint8Array(bytes[path.replace(/^documents\//u, "").replace(/\.bin$/u, "")]!),
    };
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    try {
      await connected();
      await ingest(msg({ message_id: 1, at: t(0), caption: "this one", extra: { photo: tgPhoto("first", JPEG.length) } }));
      expect(await run({ api, store })).toMatchObject({ messages: 1, media_stored: 1 });
      const firstItem = (await logged(1)).media![0]!;
      expect(firstItem).toMatchObject({ kind: "image", file_unique_id: "test-uniq-first", stored: true });
      // Edit → replace photo, the same caption
      await ingest(editedBusinessMessage(nextId(), { message_id: 1, at: t(0), edited_at: t(10), caption: "this one", extra: { photo: tgPhoto("second", PNG.length) } }));
      expect(await run({ api, store })).toMatchObject({ edits: 1, duplicates: 0, media_stored: 1 });
      const edited = await logged(1);
      expect(edited).toMatchObject({ type: "image", text: "this one", data: { edited_at: "2026-10-10T06:00:10.000Z", edits: [{ at: "2026-10-10T06:00:00.000Z", text: "this one", media: firstItem }] } });
      expect(edited.media).toEqual([{ kind: "image", mime_type: "image/jpeg", size: PNG.length, file_unique_id: "test-uniq-second", stored: true, sha256: createHash("sha256").update(PNG).digest("hex") }]);
      const rows = async () => (await db.query<{ idx: number; file_unique_id: string; status: string; attempts: number; object_name: string | null }>("SELECT idx, file_unique_id, status, attempts, object_name FROM crm_tg_media ORDER BY id")).rows;
      // one queue row per item: it took the new file (and was stored again); the earlier object is still in the bucket
      expect(await rows()).toEqual([{ idx: 0, file_unique_id: "test-uniq-second", status: "stored", attempts: 1, object_name: expect.stringMatching(/test-uniq-second\.bin$/u) }]);
      expect([...gcs.objects.keys()].filter((k) => k.startsWith("media/")).map((k) => k.replace(/^media\/telegram\/\d{4}\/\d{2}\//u, "")).sort()).toEqual(["test-uniq-first.jpg", "test-uniq-second.bin"]);
      // kit 0.12.11: the screen copy is the new photo's (a PNG by its bytes) - the earlier copy was deleted, then this one written
      const copy = `previews/${edited.message_id}/0.json`;
      expect(gcs.json(copy)).toMatchObject({ v: 1, message_id: edited.message_id, idx: 0, mime: "image/png", data: PNG.toString("base64") });
      expect(gcs.writes(copy)).toBe(2);
      expect((await db.query("SELECT mime, source FROM crm_message_previews")).rows).toEqual([{ mime: "image/png", source: "original" }]);
      // a caption edit with the same photo: the text history only, nothing fetched again
      await ingest(editedBusinessMessage(nextId(), { message_id: 1, at: t(0), edited_at: t(20), caption: "this one, 2019", extra: { photo: tgPhoto("second", PNG.length) } }));
      expect(await run({ api, store })).toMatchObject({ edits: 1, media_stored: 0 });
      const captioned = await logged(1);
      expect(captioned.text).toBe("this one, 2019");
      expect((captioned.data.edits as Array<Record<string, unknown>>).at(-1)).toEqual({ at: "2026-10-10T06:00:10.000Z", text: "this one" });
      expect(captioned.media![0]).toMatchObject({ file_unique_id: "test-uniq-second", stored: true });
      expect((await rows())[0]).toMatchObject({ file_unique_id: "test-uniq-second", status: "stored" });
      // the photo replaced by a document: another kind and type
      await ingest(editedBusinessMessage(nextId(), { message_id: 1, at: t(0), edited_at: t(25), caption: "this one, 2019", extra: { document: tgFile("third", { mime_type: "application/pdf", file_name: "spec.pdf", file_size: NOT_PDF.length }) } }));
      expect(await run({ api, store })).toMatchObject({ edits: 1, media_stored: 1 });
      const third = await logged(1);
      expect(third).toMatchObject({ type: "document", media: [{ kind: "document", file_unique_id: "test-uniq-third", filename: "spec.pdf", stored: true }] });
      expect((third.data.edits as Array<Record<string, unknown>>).at(-1)).toMatchObject({ text: "this one, 2019", media: { kind: "image", file_unique_id: "test-uniq-second", stored: true } });
      expect([...gcs.objects.keys()].filter((k) => k.startsWith("media/"))).toHaveLength(3);
      // the photo replaced by a PDF: no screen copy left - neither its row nor the object
      expect([...gcs.objects.keys()].filter((k) => k.startsWith("previews/"))).toEqual([]);
      expect(await count("crm_message_previews")).toBe(0);
      // an older edit delivered late changes nothing and queues nothing
      await ingest(editedBusinessMessage(nextId(), { message_id: 1, at: t(0), edited_at: t(5), caption: "late", extra: { photo: tgPhoto("late", 10) } }));
      expect(await run({ api, store })).toMatchObject({ edits: 0, duplicates: 1, media_stored: 0 });
      expect((await rows()).map((r) => r.file_unique_id)).toEqual(["test-uniq-third"]);
      expect(JSON.stringify((await db.query("SELECT media, data FROM crm_messages")).rows)).not.toMatch(/file_id|not-real|documents\//u);
    } finally {
      await gcs.close();
    }
  });

  it("kit 0.12.0: the company account's own attachments are metadata only - an echo's document, its replacement by an edit and an echo row an earlier kit queued are never fetched; a customer's file is", async () => {
    const fetched: string[] = [];
    const api: TgBotApiLike = {
      getMe: () => Promise.reject(new Error("unused")),
      getWebhookInfo: () => Promise.reject(new Error("unused")),
      getBusinessConnection: () => Promise.reject(new Error("unused")),
      getFile: async (id) => {
        fetched.push(id);
        const unique = id.replace(/^test-file-id-/u, "test-uniq-").replace(/-not-real$/u, "");
        return { file_id: id, file_unique_id: unique, file_size: JPEG.length, file_path: `documents/${unique}.bin` };
      },
      downloadFile: async () => new Uint8Array(JPEG),
    };
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    try {
      await connected();
      await ingest(
        // staff sent a contract PDF from the app: an echo
        msg({ message_id: 1, at: t(1), from: OWNER, caption: "contract", extra: { document: tgFile("pdf", { mime_type: "application/pdf", file_name: "contract.pdf", file_size: 2048 }) } }),
        // the customer's photo
        msg({ message_id: 2, at: t(2), extra: { photo: tgPhoto("cust", JPEG.length) } }),
      );
      expect(await run({ api, store })).toMatchObject({ messages: 1, echoes: 1, media_stored: 1, media_skipped: 0 });
      const rows = async () => (await db.query<{ message_id: string; file_unique_id: string; status: string; attempts: number; object_name: string | null }>(
        "SELECT message_id, file_unique_id, status, attempts, object_name FROM crm_tg_media ORDER BY id",
      )).rows;
      const echoId = (await logged(1)).message_id;
      expect((await rows()).map((r) => [r.message_id === echoId ? "echo" : "customer", r.file_unique_id, r.status, r.attempts, r.object_name === null])).toEqual([
        ["echo", "test-uniq-pdf", "skipped", 0, true],
        ["customer", "test-uniq-cust", "stored", 1, false],
      ]);
      expect(fetched).toEqual(["test-file-id-cust-not-real"]);
      // the echo's file replaced by an edit: still metadata only
      await ingest(editedBusinessMessage(nextId(), { message_id: 1, at: t(1), edited_at: t(30), from: OWNER, caption: "contract rev 2", extra: { document: tgFile("pdf2", { mime_type: "application/pdf", file_name: "contract2.pdf", file_size: 2048 }) } }));
      expect(await run({ api, store })).toMatchObject({ edits: 1, media_stored: 0 });
      expect((await rows())[0]).toMatchObject({ file_unique_id: "test-uniq-pdf2", status: "skipped", attempts: 0 });
      // a pending echo row queued by an earlier kit: skipped at the next pass, never fetched
      await db.query("UPDATE crm_tg_media SET status = 'pending' WHERE message_id = $1", [echoId]);
      expect(await run({ api, store })).toMatchObject({ media_skipped: 1, media_stored: 0 });
      expect((await rows())[0]).toMatchObject({ status: "skipped" });
      expect(fetched).toEqual(["test-file-id-cust-not-real"]);
      expect([...gcs.objects.keys()].filter((k) => k.startsWith("media/")).map((k) => k.replace(/^media\/telegram\/\d{4}\/\d{2}\//u, ""))).toEqual(["test-uniq-cust.jpg"]);
      // kit 0.12.11: a screen copy of the customer's photo only
      expect([...gcs.objects.keys()].filter((k) => k.startsWith("previews/"))).toEqual([`previews/${(await logged(2)).message_id}/0.json`]);
      expect(lines.join("\n")).toContain("media skipped=1 (echo: metadata only)");
    } finally {
      await gcs.close();
    }
  });
});

describe("tg-worker: screen copies of customers' images (kit 0.12.11 ② — 눌러서 보기 · 14일)", () => {
  /** A JPEG header with its SOF0 size, then filler up to `total` bytes. */
  const jpegOf = (w: number, h: number, total = 200): Buffer => {
    const head = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03]);
    return Buffer.concat([head, Buffer.alloc(Math.max(0, total - head.length), 7)]);
  };
  const pngOf = (w: number, h: number, total = 120): Buffer => {
    const head = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).copy(head);
    head.write("IHDR", 12, "ascii");
    head.writeUInt32BE(w, 16);
    head.writeUInt32BE(h, 20);
    return Buffer.concat([head, Buffer.alloc(Math.max(0, total - head.length), 3)]);
  };
  const webpOf = (w: number, h: number): Buffer => {
    const b = Buffer.alloc(40, 0);
    b.write("RIFF", 0, "ascii");
    b.writeUInt32LE(32, 4);
    b.write("WEBPVP8X", 8, "ascii");
    b.writeUInt32LE(10, 16);
    b.writeUIntLE(w - 1, 24, 3);
    b.writeUIntLE(h - 1, 27, 3);
    return b;
  };
  const size = (name: string, w: number, h: number, bytes: number) => ({ file_id: `test-file-id-${name}-not-real`, file_unique_id: `test-uniq-${name}`, width: w, height: h, file_size: bytes });

  it("content: a photo's copy comes from its largest size at most 1280 px and about 450 KB (often the photo itself); an image document's from its thumbnail; a PDF, a sticker or a video none; the header gives an image's size", async () => {
    const { PREVIEW_PHOTO_EDGE, PREVIEW_PHOTO_BYTES, previewPhoto } = await import("../src/telegram/content.js");
    const { imageSize, previewMime, previewDoc, previewObjectName } = await import("../src/messages/previews.js");
    expect([PREVIEW_PHOTO_EDGE, PREVIEW_PHOTO_BYTES]).toEqual([1280, 450_000]);
    const big = [size("s", 90, 68, 1_500), size("m", 320, 240, 18_000), size("l", 800, 600, 60_000), size("xl", 1280, 960, 300_000), size("orig", 2560, 1920, 1_200_000)];
    const base = { message_id: 1, date: unix(AT), chat: { id: 1, type: "private" } };
    const photo = tgContentOf({ ...base, photo: big });
    expect(photo.files[0]).toMatchObject({ file_unique_id: "test-uniq-orig", preview: { file_id: "test-file-id-xl-not-real", file_unique_id: "test-uniq-xl", size: 300_000, w: 1280, h: 960 } });
    // the 1280 size over 450 KB: the 800 one; a size without a declared size counts; a portrait photo by its long side
    expect(previewPhoto([size("m", 320, 240, 18_000), size("l", 800, 600, 60_000), size("xl", 1280, 960, 500_000)])?.file_unique_id).toBe("test-uniq-l");
    expect(previewPhoto([size("m", 320, 240, 18_000), { ...size("xl", 1280, 960, 0), file_size: undefined }])?.file_unique_id).toBe("test-uniq-xl");
    expect(previewPhoto([size("p", 960, 1280, 200_000), size("q", 1440, 1920, 400_000)])?.file_unique_id).toBe("test-uniq-p");
    expect(previewPhoto([size("q", 1440, 1920, 400_000)])).toBeNull();
    // a photo whose largest size is the copy's: the same file (the worker copies the stored bytes)
    expect(tgContentOf({ ...base, photo: tgPhoto("p1") }).files[0]!.preview).toMatchObject({ file_unique_id: "test-uniq-p1", w: 1280, h: 960 });
    const thumb = size("th", 320, 240, 9_000);
    const scan = tgContentOf({ ...base, document: { ...tgFile("scan", { mime_type: "image/png", file_name: "scan.png", file_size: 800_000 }), thumbnail: thumb } as never });
    expect(scan.files[0]!.preview).toEqual({ file_id: "test-file-id-th-not-real", file_unique_id: "test-uniq-th", size: 9_000, w: 320, h: 240 });
    expect(scan.media).toEqual([{ kind: "document", mime_type: "image/png", size: 800_000, file_unique_id: "test-uniq-scan", filename: "scan.png" }]);
    for (const extra of [
      { document: { ...tgFile("pdf", { mime_type: "application/pdf" }), thumbnail: thumb } },
      { sticker: { ...tgFile("st", { mime_type: "image/webp" }), thumbnail: thumb } },
      { video: { ...tgFile("vid", { mime_type: "video/mp4" }), thumbnail: thumb } },
      { document: tgFile("shot", { mime_type: "image/jpeg" }) },
    ]) expect(tgContentOf({ ...base, ...extra } as never).files[0]!.preview, Object.keys(extra)[0]).toBeNull();
    // the header's size: JPEG SOF, PNG IHDR, WebP VP8X; anything else none
    expect([imageSize(jpegOf(1280, 960)), imageSize(pngOf(640, 480)), imageSize(webpOf(300, 200)), imageSize(Buffer.from("GIF89a....")), imageSize(Buffer.from([0xff, 0xd8, 0xff]))]).toEqual([
      { w: 1280, h: 960 }, { w: 640, h: 480 }, { w: 300, h: 200 }, null, null,
    ]);
    expect([previewMime(jpegOf(1, 1)), previewMime(pngOf(1, 1)), previewMime(webpOf(1, 1)), previewMime(Buffer.from("%PDF-1.7"))]).toEqual(["image/jpeg", "image/png", "image/webp", null]);
    const id = "M-0123456789abcdef";
    expect(previewDoc(id, 0, pngOf(64, 32))).toEqual({ v: 1, message_id: id, idx: 0, mime: "image/png", w: 64, h: 32, data: pngOf(64, 32).toString("base64") });
    expect(previewDoc(id, 0, jpegOf(10, 10, 600_001))).toBeNull();
    expect(previewDoc(id, 0, Buffer.from("not an image"))).toBeNull();
    expect(previewObjectName(id, 9)).toBe(`previews/${id}/9.json`);
    for (const [m, i] of [["M-0123", 0], ["../x", 0], [id, 10], [id, -1], [id, 1.5]] as const) expect(() => previewObjectName(m, i), `${m} ${i}`).toThrow(RangeError);
  });

  it("the worker writes each customer image's copy once with its row: a large photo's from its 1280 size (a second download), a large image document's from its thumbnail, a small one's from itself - none for a PDF, a sticker or the company's echo; a size too large or refused leaves the file stored", async () => {
    const ORIG = jpegOf(2560, 1920, 700_000);
    const XL = jpegOf(1280, 960, 300_000);
    const SCAN = pngOf(2400, 3200, 800_000);
    const THUMB = jpegOf(240, 320, 9_000);
    const SHOT = pngOf(390, 844, 50_000);
    const PDF = Buffer.from("%PDF-1.7\n fake");
    const STICKER = webpOf(512, 512);
    const files: Record<string, Buffer> = {
      orig: ORIG, xl: XL, scan: SCAN, th: THUMB, shot: SHOT, pdf: PDF, st: STICKER, echo: ORIG, echoxl: XL,
      huge: jpegOf(2560, 1920, 700_000), hugexl: jpegOf(1280, 960, 300_000), bad: jpegOf(2560, 1920, 700_000),
    };
    // the 1280 size of "huge" says it is over 600 KB at getFile; "badxl" is refused
    const declared: Record<string, number> = { hugexl: 700_000 };
    const mock = await startTgApiMock({
      token: TG_TOKEN,
      routes: {
        getFile: (req) => {
          const id = (req.json as { file_id: string }).file_id;
          const name = id.replace(/^test-file-id-/u, "").replace(/-not-real$/u, "");
          const b = files[name];
          return b ? ok({ file_id: id, file_unique_id: `test-uniq-${name}`, file_size: declared[name] ?? b.length, file_path: `photos/file_${name}.bin` }) : fail(400, "Bad Request: wrong file_id or the file is temporarily unavailable");
        },
      },
    });
    for (const [name, b] of Object.entries(files)) mock.on(`file:photos/file_${name}.bin`, { bytes: b });
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
    const sizes = (name: string, xlBytes = 300_000) => [size(`${name}s`, 90, 68, 1_500), size(`${name}xl`, 1280, 960, xlBytes), size(name, 2560, 1920, 700_000)];
    try {
      await connected();
      await ingest(
        msg({ message_id: 1, at: t(1), caption: "engine bay", extra: { photo: [size("s", 90, 68, 1_500), size("xl", 1280, 960, 300_000), size("orig", 2560, 1920, 700_000)] } }),
        msg({ message_id: 2, at: t(2), extra: { document: { ...tgFile("scan", { mime_type: "image/png", file_name: "Rustam passport.png", file_size: SCAN.length }), thumbnail: size("th", 240, 320, THUMB.length) } } }),
        msg({ message_id: 3, at: t(3), extra: { document: tgFile("shot", { mime_type: "image/png", file_name: "shot.png", file_size: SHOT.length }) } }),
        msg({ message_id: 4, at: t(4), extra: { document: { ...tgFile("pdf", { mime_type: "application/pdf", file_name: "invoice.pdf", file_size: PDF.length }), thumbnail: size("th", 240, 320, THUMB.length) } } }),
        msg({ message_id: 5, at: t(5), extra: { sticker: tgFile("st", { mime_type: "image/webp", file_size: STICKER.length }) } }),
        msg({ message_id: 6, at: t(6), from: OWNER, extra: { photo: sizes("echo") } }),
        msg({ message_id: 7, at: t(7), extra: { photo: [size("hugexl", 1280, 960, 300_000), size("huge", 2560, 1920, 700_000)] } }),
        msg({ message_id: 8, at: t(8), extra: { photo: [size("badxl", 1280, 960, 300_000), size("bad", 2560, 1920, 700_000)] } }),
      );
      const r = await run({ api, store });
      expect(r).toMatchObject({ messages: 7, echoes: 1, media_stored: 7, media_failed: 0, media_previews: 3, media_previews_failed: 1 });
      const id = async (n: number) => (await logged(n)).message_id;
      const [m1, m2, m3, m7, m8] = [await id(1), await id(2), await id(3), await id(7), await id(8)];
      expect([...gcs.objects.keys()].filter((k) => k.startsWith("previews/")).sort()).toEqual([m1, m2, m3].map((m) => `previews/${m}/0.json`).sort());
      expect(gcs.json(`previews/${m1}/0.json`)).toEqual({ v: 1, message_id: m1, idx: 0, mime: "image/jpeg", w: 1280, h: 960, data: XL.toString("base64") });
      expect(gcs.json(`previews/${m2}/0.json`)).toMatchObject({ mime: "image/jpeg", w: 240, h: 320, data: THUMB.toString("base64") });
      expect(gcs.json(`previews/${m3}/0.json`)).toMatchObject({ mime: "image/png", w: 390, h: 844, data: SHOT.toString("base64") });
      expect((await db.query("SELECT message_id, mime, w, h, bytes, source FROM crm_message_previews ORDER BY created_at, message_id")).rows.map((x) => x as Record<string, unknown>).sort((a, b) => String(a.message_id).localeCompare(String(b.message_id)))).toEqual(
        [
          { message_id: m1, mime: "image/jpeg", w: 1280, h: 960, bytes: XL.length, source: "photo" },
          { message_id: m2, mime: "image/jpeg", w: 240, h: 320, bytes: THUMB.length, source: "thumbnail" },
          { message_id: m3, mime: "image/png", w: 390, h: 844, bytes: SHOT.length, source: "original" },
        ].sort((a, b) => a.message_id.localeCompare(b.message_id)),
      );
      // every file itself is stored, whatever came of its copy; m7's 1280 size too large (getFile) - no copy, no failure
      expect(await tg.mediaCounts()).toMatchObject({ stored: 7, skipped: 1, failed: 0, pending: 0 });
      expect([m7, m8].every((m) => !gcs.objects.has(`previews/${m}/0.json`))).toBe(true);
      // getFile for each file, then the photo size or the thumbnail - never the PDF's thumbnail or the echo's sizes
      const asked = mock.requests.filter((q) => q.route === "getFile").map((q) => (q.json as { file_id: string }).file_id.replace(/^test-file-id-|-not-real$/gu, ""));
      expect(asked.sort()).toEqual(["bad", "badxl", "huge", "hugexl", "orig", "pdf", "scan", "shot", "st", "th", "xl"].sort());
      expect(mock.requests.some((q) => q.route === "file:photos/file_hugexl.bin")).toBe(false);
      // the log: ids, counts and an error class - never a name, a file id, a path or the token
      expect(lines.join("\n")).toMatch(/tg-worker media=\d+ preview failed error=TgApiError:INPUT/u);
      for (const s of ["passport", "Rustam", "not-real", "photos/", TG_TOKEN, "test-uniq"]) expect(lines.join("\n"), s).not.toContain(s);
      // the status file counts the copies held
      expect((await buildTgStatus(tg, null, new Date())).media).toEqual({ pending: 0, failed: 0, too_large: 0, previews: 3 });
      // a redelivered copy write (a crash after the object, before its row): the same name is written again, once
      await db.query("DELETE FROM crm_message_previews WHERE message_id = $1", [m3]);
      await db.query("UPDATE crm_tg_media SET status = 'pending', next_attempt_at = now() WHERE message_id = $1", [m3]);
      expect(await run({ api, store })).toMatchObject({ media_stored: 1, media_previews: 1, media_previews_failed: 0 });
      expect(gcs.writes(`previews/${m3}/0.json`)).toBe(2);
      expect(await count("crm_message_previews")).toBe(3);
    } finally {
      await mock.close();
      await gcs.close();
    }
  });

  it("kit 0.12.11 review: a copy is made only of a picture whose header sizes it within 8000 px a side and 25 Mpx (a few-KB WebP can declare 16384²); a copy that failed for a temporary reason is made again later; none for a message older than 14 days", async () => {
    const { previewDoc, previewFits } = await import("../src/messages/previews.js");
    expect([previewFits(jpegOf(1280, 960)), previewFits(jpegOf(5000, 5000)), previewFits(jpegOf(5000, 5001)), previewFits(jpegOf(8001, 100)), previewFits(webpOf(16384, 16384)), previewFits(pngOf(60000, 60000))]).toEqual([true, true, false, false, false, false]);
    expect(previewFits(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 7)]))).toBe(false);
    expect(previewDoc("M-0123456789abcdef", 0, webpOf(16384, 16384))).toBeNull();
    const BOMB = webpOf(16384, 16384);
    const THUMB = jpegOf(240, 320, 9_000);
    const XL = jpegOf(1280, 960, 300_000);
    const files: Record<string, Buffer> = { bomb: BOMB, th: THUMB, orig2: jpegOf(2560, 1920, 700_000), xl2: XL };
    let xlFails = 1;
    const mock = await startTgApiMock({
      token: TG_TOKEN,
      routes: {
        getFile: (req) => {
          const id = (req.json as { file_id: string }).file_id;
          const name = id.replace(/^test-file-id-/u, "").replace(/-not-real$/u, "");
          if (name === "xl2" && xlFails > 0) {
            xlFails -= 1;
            return fail(502, "Bad Gateway");
          }
          const b = files[name]!;
          return ok({ file_id: id, file_unique_id: `test-uniq-${name}`, file_size: b.length, file_path: `photos/file_${name}.bin` });
        },
      },
    });
    for (const [name, b] of Object.entries(files)) mock.on(`file:photos/file_${name}.bin`, { bytes: b });
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    const api = new TgBotApi({ base: mock.base, token: new Secret(TG_TOKEN) });
    try {
      await connected();
      await ingest(
        // an image file whose header declares 16384 × 16384: the thumbnail is copied, never the file
        msg({ message_id: 1, at: t(1), extra: { document: { ...tgFile("bomb", { mime_type: "image/webp", file_name: "x.webp", file_size: BOMB.length }), thumbnail: size("th", 240, 320, THUMB.length) } } }),
        // a photo whose 1280 size fails once (Telegram 502): tried again later
        msg({ message_id: 2, at: t(2), extra: { photo: [size("xl2", 1280, 960, XL.length), size("orig2", 2560, 1920, 700_000)] } }),
      );
      expect(await run({ api, store })).toMatchObject({ media_stored: 2, media_previews: 1, media_previews_failed: 1 });
      const [m1, m2] = [(await logged(1)).message_id, (await logged(2)).message_id];
      expect(gcs.json(`previews/${m1}/0.json`)).toMatchObject({ mime: "image/jpeg", w: 240, h: 320, data: THUMB.toString("base64") });
      const retry = async () => (await db.query<{ preview_tries: number; due: boolean | null }>("SELECT preview_tries, preview_retry_at IS NOT NULL AS due FROM crm_tg_media WHERE message_id = $1", [m2])).rows[0];
      expect(await retry()).toEqual({ preview_tries: 1, due: true });
      expect(gcs.objects.has(`previews/${m2}/0.json`)).toBe(false);
      // not due yet: nothing; due: made, and no more tries
      expect(await run({ api, store })).toMatchObject({ media_previews: 0 });
      await db.query("UPDATE crm_tg_media SET preview_retry_at = now() - interval '1 second' WHERE message_id = $1", [m2]);
      expect(await run({ api, store })).toMatchObject({ media_previews: 1, media_previews_failed: 0 });
      expect(gcs.json(`previews/${m2}/0.json`)).toMatchObject({ mime: "image/jpeg", w: 1280, h: 960, data: XL.toString("base64") });
      expect(await retry()).toEqual({ preview_tries: 1, due: false });
      // a message older than 14 days fetched again (tg media-retry, a late edit): its file is stored, no copy is made
      await db.query("DELETE FROM crm_message_previews WHERE message_id = $1", [m1]);
      gcs.objects.delete(`previews/${m1}/0.json`);
      await db.query("UPDATE crm_tg_media SET status = 'pending', next_attempt_at = now() WHERE message_id = $1", [m1]);
      clock = new Date(clock.getTime() + 15 * 86_400_000);
      expect(await run({ api, store })).toMatchObject({ media_stored: 1, media_previews: 0, media_previews_failed: 0 });
      expect(gcs.objects.has(`previews/${m1}/0.json`)).toBe(false);
    } finally {
      await mock.close();
      await gcs.close();
    }
  });

  it("copies older than 14 days go every hour - the object, then its row; a bucket that fails ends that hour's prune (kit 0.12.11 review - the rest wait for the next hour, receiving never waits); without the bucket the rows only", async () => {
    const { MessagePreviewRepository } = await import("../src/storage/previews.js");
    const { tgHousekeeping } = await import("../src/telegram/inbound.js");
    const previews = new MessagePreviewRepository(db);
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    try {
      const ids: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const id = (await messages.insertMessage({ channel: "telegram", external_id: `b:1:2:${900 + i}`, direction: "in", source: "live", customer_id: null, type: "image", sent_at: AT, media: [{ kind: "image" }] }))!;
        ids.push(id);
        await previews.record({ message_id: id, idx: 0, object_name: `previews/${id}/0.json`, mime: "image/jpeg", w: 10, h: 10, bytes: 100, source: "original" });
        gcs.put(`previews/${id}/0.json`, { v: 1 });
      }
      // three past 14 days; the newest stays
      for (let i = 0; i < 3; i += 1) await db.query("UPDATE crm_message_previews SET created_at = now() - make_interval(days => $2) WHERE message_id = $1", [ids[i], 17 - i]);
      // the bucket fails on the oldest (three tries): this hour's prune ends there and all wait for the next hour; the third's
      // object is gone already
      gcs.objects.delete(`previews/${ids[2]}/0.json`);
      gcs.failNext.push(503, 503, 503);
      const h = await tgHousekeeping(tg, { retentionDays: 30, heldDays: 7, store });
      expect(h.expired_previews).toBe(0);
      expect(await previews.count()).toBe(4);
      // the next hour: the three go (an object already gone is fine); without a bucket (TG_MEDIA off) the rows go anyway (the
      // bucket's lifecycle rule takes the objects)
      expect((await tgHousekeeping(tg, { retentionDays: 30, heldDays: 7, store })).expired_previews).toBe(3);
      expect([...gcs.objects.keys()].sort()).toEqual([`previews/${ids[3]}/0.json`]);
      await db.query("UPDATE crm_message_previews SET created_at = now() - interval '15 days'");
      expect((await tgHousekeeping(tg, { retentionDays: 30, heldDays: 7, store: null })).expired_previews).toBe(1);
      expect(await previews.count()).toBe(0);
      expect(gcs.objects.has(`previews/${ids[3]}/0.json`)).toBe(true);
    } finally {
      await gcs.close();
    }
  });

  it("after the loop's passes, a slice at a time, customers' images of the last 14 days without a copy get one from the bucket's stored file (at most 600 KB) - no Telegram call; older, larger, the company's and copied ones none", async () => {
    const gcs = await startGcsMock();
    const store = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: { token: async () => gcs.token, invalidate: () => {} }, retryDelaysMs: [1, 1] });
    const calls: string[] = [];
    const api: TgBotApiLike = {
      getMe: async () => (calls.push("getMe"), Promise.reject(new Error("unused"))),
      getWebhookInfo: async () => (calls.push("getWebhookInfo"), Promise.reject(new Error("unused"))),
      getBusinessConnection: async () => (calls.push("getBusinessConnection"), Promise.reject(new Error("unused"))),
      getFile: async () => (calls.push("getFile"), Promise.reject(new Error("unused"))),
      downloadFile: async () => (calls.push("download"), Promise.reject(new Error("unused"))),
    };
    try {
      const now = Date.now();
      const add = async (n: number, o: { direction?: "in" | "echo"; daysAgo?: number; kind?: string; mime?: string; bytes: Buffer; preview?: boolean }) => {
        const id = (await messages.insertMessage({
          channel: "telegram", external_id: `b:1:2:${800 + n}`, direction: o.direction ?? "in", source: "live", customer_id: null, type: o.kind === "document" ? "document" : "image",
          sent_at: new Date(now - (o.daysAgo ?? 1) * 86_400_000).toISOString(), media: [{ kind: o.kind ?? "image", mime_type: o.mime ?? "image/jpeg" }],
        }))!;
        await tg.addMedia([{ message_id: id, idx: 0, file_id: `test-file-id-b${n}-not-real`, file_unique_id: `test-uniq-b${n}`, kind: o.kind ?? "image", mime_type: o.mime ?? "image/jpeg", size: o.bytes.length, preview: { file_id: `test-file-id-b${n}-not-real`, file_unique_id: `test-uniq-b${n}`, size: o.bytes.length, w: 1280, h: 960 } }]);
        const row = (await db.query<{ id: string }>("SELECT id::text AS id FROM crm_tg_media WHERE message_id = $1", [id])).rows[0]!;
        await tg.finishMedia(row.id, { status: "stored", object_name: `media/telegram/2026/10/test-uniq-b${n}.bin`, sha256: "ab".repeat(32), stored_size: o.bytes.length });
        gcs.putBytes(`media/telegram/2026/10/test-uniq-b${n}.bin`, o.bytes, "image/jpeg");
        if (o.preview) await new (await import("../src/storage/previews.js")).MessagePreviewRepository(db).record({ message_id: id, idx: 0, object_name: `previews/${id}/0.json`, mime: "image/jpeg", w: 1, h: 1, bytes: 1, source: "original" });
        return id;
      };
      const fresh = await add(1, { bytes: jpegOf(1280, 960, 400) });
      const doc = await add(2, { kind: "document", mime: "image/png", bytes: pngOf(300, 200) });
      await add(3, { bytes: jpegOf(2560, 1920, 700_000) });
      await add(4, { daysAgo: 20, bytes: jpegOf(1280, 960) });
      await add(5, { direction: "echo", bytes: jpegOf(1280, 960) });
      await add(6, { preview: true, bytes: jpegOf(1280, 960) });
      await add(7, { kind: "document", mime: "application/pdf", bytes: Buffer.from("%PDF-1.7") });
      const inbound = worker({ api, store });
      expect(await inbound.backfillPreviews()).toBe(2);
      expect([...gcs.objects.keys()].filter((k) => k.startsWith("previews/")).sort()).toEqual([`previews/${fresh}/0.json`, `previews/${doc}/0.json`].sort());
      expect(gcs.json(`previews/${fresh}/0.json`)).toMatchObject({ mime: "image/jpeg", w: 1280, h: 960 });
      expect(gcs.json(`previews/${doc}/0.json`)).toMatchObject({ mime: "image/png", w: 300, h: 200 });
      expect(calls).toEqual([]);
      expect(lines).toContain("tg-worker previews=2 (earlier images, from the bucket)");
      // once: nothing left to copy
      expect(await inbound.backfillPreviews()).toBe(0);
      // kit 0.12.11 review: in slices, going on where the last one stopped (a restarted worker goes through them again -
      // now the one whose copy row was there before too)
      await db.query("DELETE FROM crm_message_previews");
      const sliced = worker({ api, store });
      expect([await sliced.backfillPreviews(1), await sliced.backfillPreviews(1), await sliced.backfillPreviews(1), await sliced.backfillPreviews(1)]).toEqual([1, 1, 1, 0]);
      expect(await count("crm_message_previews")).toBe(3);
      // a bucket that fails: the slice stops at that row, which is taken again next time
      await db.query("DELETE FROM crm_message_previews");
      const failing = worker({ api, store });
      gcs.failNext.push(503, 503, 503);
      expect(await failing.backfillPreviews()).toBe(0);
      expect(await count("crm_message_previews")).toBe(0);
      expect(await failing.backfillPreviews()).toBe(3);
      // the loop does it after its first pass, never before it
      await db.query("DELETE FROM crm_message_previews");
      const stop = new AbortController();
      const looped = runTgWorkerLoop(worker({ api, store }), { intervalSeconds: 1, retentionDays: 30, heldDays: 7, signal: stop.signal, log: () => {} });
      for (let i = 0; i < 200 && (await count("crm_message_previews")) < 3; i += 1) await new Promise((r) => setTimeout(r, 10));
      stop.abort();
      await looped;
      expect(await count("crm_message_previews")).toBe(3);
      expect(calls).toEqual([]);
    } finally {
      await gcs.close();
    }
  });
});

describe("tg-worker: status file", () => {
  const URL_OURS = "https://crm.example.test/webhooks/telegram";

  it("writes bot, webhook and counts - Telegram's last error without token or URL, no customer data; a failed call keeps the values and names its kind", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-tg-status-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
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
      expect(writeTgStatusFile(file, await buildTgStatus(tg, remote, now, { heldDays: 7 }))).toBe(true);
      const text = readFileSync(file, "utf8");
      const json = JSON.parse(text);
      expect(json).toEqual({
        at: "2026-10-10T06:00:00.000Z",
        bot: { username: BOT_USERNAME, business: true },
        webhook: { set: true, ours: true, pending: 2, last_error_at: "2026-10-10T05:00:00.000Z", last_error: expect.stringContaining("503 Service Unavailable"), error_kind: null },
        connections: { allowed: 1, pending: 1, denied: 0, disabled: 0, allowed_off: 0, can_reply: 1, extra_rights: 1 },
        inbox: { pending: 0, held: 0, parked: 0 },
        media: { pending: 0, failed: 0, too_large: 0, previews: 0 },
        last_update_at: null,
        // kit 0.12.11 review: the worker's TG_HELD_DAYS (the screen's '보류' row says when held updates go)
        held_days: 7,
      });
      expect(json.webhook.last_error.length).toBeLessThanOrEqual(120);
      expect(statSync(file).mode & 0o777).toBe(0o644);
      expect(readdirSync(dir)).toEqual(["status.json"]);
      for (const s of [TG_TOKEN, "api.telegram.org", "https://", String(OWNER.id), String(STRANGER.id), "g9_motors_test", "Other Shop", CONNECTION_ID]) expect(text).not.toContain(s);
      // kit 0.12.11 review: off connections - the waiting stranger's only counts in disabled; the company account's
      // (allowed) connection switched off is allowed_off, the only one that needs a hand
      await connected({ id: OTHER_CONNECTION_ID, owner: STRANGER, enabled: false }, null);
      expect((await buildTgStatus(tg, remote, now)).connections).toMatchObject({ allowed: 1, pending: 0, disabled: 1, allowed_off: 0 });
      await connected({ rights: { can_reply: true }, enabled: false });
      expect((await buildTgStatus(tg, remote, now)).connections).toMatchObject({ allowed: 0, pending: 0, disabled: 2, allowed_off: 1 });
      await connected({ rights: { can_reply: true } });
      await connected({ id: OTHER_CONNECTION_ID, owner: STRANGER, rights: { can_delete_all_messages: true } }, null);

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

  it("the loop leaves no abort listener behind per pass", async () => {
    const stop = new AbortController();
    const inbound = worker();
    const runOnce = inbound.runOnce.bind(inbound);
    let passes = 0;
    let most = 0;
    inbound.runOnce = async () => {
      passes += 1;
      most = Math.max(most, getEventListeners(stop.signal, "abort").length);
      if (passes === 100) stop.abort();
      return runOnce();
    };
    await runTgWorkerLoop(inbound, { intervalSeconds: 0, retentionDays: 30, heldDays: 7, signal: stop.signal, log: () => {} });
    expect(passes).toBe(100);
    // each wait's listener is gone when its timer fired
    expect(most).toBe(0);
  });

  it("runs passes until stopped: the status file every pass, the hourly housekeeping (old bodies, parked, held, update ids, delete marks)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-tg-loop-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "status.json");
    await connected();
    await ingest(msg({ message_id: 1, at: AT, text: "old" }), msg({ message_id: 2, at: AT, text: "parked" }), msg({ message_id: 3, at: AT, text: "held", connection: OTHER_CONNECTION_ID }), msg({ message_id: 4, at: AT, text: "recent" }));
    await db.exec(`UPDATE crm_tg_inbox SET processed_at = now(), received_at = now() - interval '31 days' WHERE update_id = ${uid - 3};
      UPDATE crm_tg_inbox SET parked_at = now(), attempts = 5, received_at = now() - interval '31 days' WHERE update_id = ${uid - 2};
      UPDATE crm_tg_inbox SET held_connection = '${OTHER_CONNECTION_ID}', held_at = now() - interval '8 days' WHERE update_id = ${uid - 1};
      UPDATE crm_tg_inbox SET processed_at = now() - interval '49 hours' WHERE update_id = ${uid}`);
    // a delete whose message never came (9 days), one recent
    await db.exec(`INSERT INTO crm_tg_deleted (external_id, deleted_at, created_at) VALUES
      ('${ext(91)}', now() - interval '9 days', now() - interval '9 days'), ('${ext(92)}', now(), now())`);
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
      expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ bot: { username: BOT_USERNAME, business: false }, webhook: { set: true, ours: true, error_kind: null }, held_days: 7 });
      expect(routes(mock)).toEqual(["getMe", "getWebhookInfo"]);
      expect(out).toEqual(
        expect.arrayContaining([
          "tg-worker purged inbox rows=1",
          "tg-worker expired parked inbox rows=1 (never processed)",
          "tg-worker expired held inbox rows=1 — 허용되지 않은 회사 계정의 보류 업데이트 1건 삭제(TG_HELD_DAYS)",
          "tg-worker expired delete marks=1 (their messages never came)",
        ]),
      );
      expect(out.join("\n")).not.toContain("never allowed");
      const { rows } = await db.query<{ update_id: string | null }>("SELECT update_id::text AS update_id FROM crm_tg_inbox");
      expect(rows).toEqual([{ update_id: null }]);
      expect((await db.query("SELECT external_id FROM crm_tg_deleted")).rows).toEqual([{ external_id: ext(92) }]);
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
