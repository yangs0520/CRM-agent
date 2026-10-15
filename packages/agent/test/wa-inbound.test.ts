import { getEventListeners } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WaTimestamp, waTime } from "@crm/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { importLabels, trainFromLog } from "../src/messages/dataset.js";
import { main } from "../src/cli.js";
import { CrmRepository, MessageRepository, migrate, openPglite, type Db } from "../src/storage/index.js";
import { WaOnboardingRepository } from "../src/storage/wa-onboarding.js";
import { countryFromBsuid, countryFromNumber } from "../src/whatsapp/calling-codes.js";
import { runWorkerLoop, WhatsAppInbound, type InboundOptions } from "../src/whatsapp/inbound.js";
import { startWebhookServer } from "../src/whatsapp/webhook-server.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import {
  ACCOUNT,
  accountUpdateEnvelope,
  BUSINESS_NUMBER,
  contact,
  dashboardSample,
  envelope,
  metaJson,
  PHONE_NUMBER_ID,
  post,
  stateSyncEnvelope,
  stateSyncItem,
  textEnvelope,
  textMessage,
  ts,
  WABA_ID,
  webhookConfig,
} from "./helpers/wa.js";

let db: Db;
let messages: MessageRepository;
let crm: CrmRepository;
let clock: Date;
let lines: string[];

beforeAll(async () => {
  db = await openTestDb();
  messages = new MessageRepository(db);
  crm = new CrmRepository(db);
});
beforeEach(async () => {
  await resetTestDb(db);
  clock = new Date("2026-10-10T06:00:30Z");
  lines = [];
});
afterAll(async () => db?.close());

const worker = (over: InboundOptions = {}) => new WhatsAppInbound(db, { now: () => clock, log: (l) => lines.push(l), ...over });
const ingest = async (...bodies: unknown[]) => {
  for (const b of bodies) await messages.insertInbox(metaJson(b));
};
const run = (over: InboundOptions = {}) => worker(over).runOnce();
const count = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;
const customerOf = async (kind: string, value: string) => messages.findIdentity(kind as "wa_id", value);
const echoEnvelope = (o: { id: string; to: string; body: string; at: string }) =>
  envelope("smb_message_echoes", { message_echoes: [{ from: BUSINESS_NUMBER, to: o.to, id: o.id, timestamp: ts(o.at), type: "text", text: { body: o.body } }] });
const statusEnvelope = (...s: Array<{ id: string; status: string; at: string; errors?: unknown[] }>) =>
  envelope("messages", { statuses: s.map((x) => ({ id: x.id, status: x.status, timestamp: ts(x.at), recipient_id: "15550100051", ...(x.errors ? { errors: x.errors } : {}) })) });

describe("calling codes", () => {
  it("give the country by the longest prefix; +1 gives none; a BSUID names its country", () => {
    expect(countryFromNumber("998000000101")).toBe("UZ");
    expect(countryFromNumber("+7 700 000 0000")).toBe("KZ");
    expect(countryFromNumber("79000000000")).toBe("RU");
    expect(countryFromNumber("212600000000")).toBe("MA");
    expect(countryFromNumber("15550100001")).toBeNull();
    expect(countryFromNumber("12")).toBeNull();
    expect(countryFromBsuid("US.1000000000000000001")).toBe("US");
    expect(countryFromBsuid("1000")).toBeNull();
  });
});

describe("wa-worker: inbox", () => {
  it("claims under a lease, backs off, parks after 5 attempts and keeps only the error class", async () => {
    await ingest(textEnvelope({ id: "wamid.X1", from: "15550100001", name: "Test Fail", body: "Kia Morning 2018", at: "2026-10-10T06:00:00Z" }));
    class Failing extends WhatsAppInbound {
      override async processRaw(): Promise<never> {
        throw Object.assign(new Error("duplicate key (value)=(15550100001) Test Fail"), { name: "BrokenDriver" });
      }
    }
    const due = () => db.exec("UPDATE crm_wa_inbox SET next_attempt_at = now() - interval '1 second'");
    const failing = new Failing(db, { now: () => clock, log: (l) => lines.push(l) });
    for (let i = 1; i <= 5; i += 1) {
      const r = await failing.runOnce();
      expect(r).toMatchObject({ inbox_rows: 1, failed_rows: 1, parked_rows: i === 5 ? 1 : 0 });
      // the lease / backoff keeps the row away until it is due again
      expect((await failing.runOnce()).inbox_rows).toBe(0);
      await due();
    }
    expect(await messages.inboxCounts()).toEqual({ pending: 0, processed: 0, parked: 1 });
    const { rows } = await db.query<{ last_error: string; attempts: number }>("SELECT last_error, attempts FROM crm_wa_inbox");
    expect(rows).toEqual([{ last_error: "BrokenDriver", attempts: 5 }]);
    expect(lines.join("\n")).not.toMatch(/15550100001|Test Fail|duplicate key/);

    // a working worker never sees a parked row; processed rows are purged after the retention period
    expect((await run()).inbox_rows).toBe(0);
    await ingest(textEnvelope({ id: "wamid.X2", from: "15550100002", body: "hello", at: "2026-10-10T06:00:00Z" }));
    expect((await run()).inbox_rows).toBe(1);
    expect(await messages.purgeInbox(30)).toBe(0);
    await db.exec("UPDATE crm_wa_inbox SET received_at = now() - interval '31 days'");
    expect(await messages.purgeInbox(30)).toBe(1);
    expect(await messages.inboxCounts()).toEqual({ pending: 0, processed: 0, parked: 1 });
  });
});

describe("wa-worker: inbox - grants and timestamps", () => {
  it("lets the webhook role with only the documented grants (INSERT, SELECT (id), the sequence) store and deduplicate bodies", async () => {
    await db.exec(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_wa_ingest_test') THEN CREATE ROLE crm_wa_ingest_test NOLOGIN; END IF; END $$;
      GRANT INSERT ON crm_wa_inbox TO crm_wa_ingest_test;
      GRANT SELECT (id) ON crm_wa_inbox TO crm_wa_ingest_test;
      GRANT USAGE ON SEQUENCE crm_wa_inbox_id_seq TO crm_wa_ingest_test;`);
    const asIngest = async <T>(f: () => Promise<T>): Promise<T> => {
      await db.exec("SET ROLE crm_wa_ingest_test");
      try {
        return await f();
      } finally {
        await db.exec("RESET ROLE");
      }
    };
    const body = metaJson(textEnvelope({ id: "wamid.G1", from: "15550100031", body: "hello", at: "2026-10-10T06:00:00Z" }));
    expect(await asIngest(() => messages.insertInbox(body))).toMatchObject({ inserted: true });
    expect(await asIngest(() => messages.insertInbox(body))).toEqual({ id: null, inserted: false });
    // the role still cannot read the bodies
    await expect(asIngest(() => db.query("SELECT raw FROM crm_wa_inbox"))).rejects.toThrow(/permission denied/);
    expect(await messages.inboxCounts()).toEqual({ pending: 1, processed: 0, parked: 0 });
  });

  it("skips a message whose timestamp is no time, keeps the valid one beside it, and expires parked rows after the retention", async () => {
    const good = textMessage({ id: "wamid.Z2", from: "15550100032", body: "Kia Morning 2018", at: "2026-10-10T06:00:00Z" });
    const huge = { ...textMessage({ id: "wamid.Z1", from: "15550100032", body: "hi", at: "2026-10-10T06:00:00Z" }), timestamp: 9_000_000_000_000 };
    const long = { ...textMessage({ id: "wamid.Z3", from: "15550100032", body: "hi", at: "2026-10-10T06:00:00Z" }), timestamp: "999999999999" };
    await ingest(envelope("messages", { contacts: [contact({ wa_id: "15550100032" })], messages: [huge, long, good] }));
    expect(await run()).toMatchObject({ inbox_rows: 1, messages: 1, malformed: 2, failed_rows: 0 });
    expect(await messages.getMessageByExternalId("whatsapp", "wamid.Z2")).not.toBeNull();
    expect(await messages.getMessageByExternalId("whatsapp", "wamid.Z1")).toBeNull();
    expect(() => waTime(9_000_000_000_000 as number)).toThrow(RangeError);
    expect(WaTimestamp.safeParse("999999999999").success).toBe(false);
    expect(WaTimestamp.safeParse("1760083200").success).toBe(true);

    // a parked row holds personal data: it goes after the retention period like a processed one, counted
    await ingest(textEnvelope({ id: "wamid.Z4", from: "15550100033", body: "hello", at: "2026-10-10T06:00:00Z" }));
    await db.exec("UPDATE crm_wa_inbox SET parked_at = now(), attempts = 5 WHERE processed_at IS NULL");
    expect(await messages.expireParkedInbox(30)).toBe(0);
    await db.exec("UPDATE crm_wa_inbox SET received_at = now() - interval '31 days' WHERE parked_at IS NOT NULL");
    expect(await messages.expireParkedInbox(30)).toBe(1);
    expect(await messages.inboxCounts()).toEqual({ pending: 0, processed: 1, parked: 0 });
  });
});

describe("wa-worker: customers", () => {
  it("registers a new sender once - profile name, +number, country, language - even under concurrent deliveries", async () => {
    await ingest(textEnvelope({ id: "wamid.R1", from: "998000000101", name: "Test Buyer Uz", body: "Здравствуйте, нужен Портер 2", at: "2026-10-10T06:00:00Z" }));
    const r = await run();
    expect(r).toMatchObject({ inbox_rows: 1, messages: 1, customers_created: 1, failed_rows: 0 });
    const id = (await customerOf("wa_id", "998000000101"))!;
    expect(id).toMatch(/^CWA-[0-9a-f]{10}$/);
    expect(await crm.getCustomer(id)).toMatchObject({ name: "Test Buyer Uz", phone: "+998000000101", country: "UZ", language: "ru", channel: "whatsapp" });
    const m = (await messages.listMessages({ customer_id: id }))[0]!;
    expect(m).toMatchObject({ direction: "in", source: "live", type: "text", lang: "ru", state: "open", data: { new_customer: true } });

    // two deliveries of different messages from one new number, two workers at once
    await ingest(
      textEnvelope({ id: "wamid.R2", from: "15550100011", name: "Test Buyer Two", body: "Hello", at: "2026-10-10T06:00:01Z" }),
      textEnvelope({ id: "wamid.R3", from: "15550100011", name: "Test Buyer Two", body: "Kia Morning 2018?", at: "2026-10-10T06:00:02Z" }),
    );
    await Promise.all([run({ batchSize: 1 }), run({ batchSize: 1 })]);
    const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_customers WHERE data->>'phone' = '+15550100011'");
    expect(rows[0]!.n).toBe(1);
    expect(await count("crm_messages")).toBe(3);
  });

  it("links wa_id and BSUID to one customer; a conflict becomes a merge candidate, never a merge; a stored phone is matched", async () => {
    await ingest(textEnvelope({ id: "wamid.L1", from: "15550100021", user_id: "US.1000000000000000021", name: "Test Linked", body: "hi", at: "2026-10-10T06:00:00Z" }));
    await run();
    const a = (await customerOf("wa_id", "15550100021"))!;
    expect(await customerOf("wa_bsuid", "US.1000000000000000021")).toBe(a);

    // a username user: no wa_id, BSUID only
    await ingest(envelope("messages", { contacts: [contact({ user_id: "US.1000000000000000021" })], messages: [textMessage({ id: "wamid.L2", user_id: "US.1000000000000000021", body: "still me", at: "2026-10-10T06:00:05Z" })] }));
    await ingest(textEnvelope({ id: "wamid.L3", from: "15550100022", body: "number only", at: "2026-10-10T06:00:06Z" }));
    await ingest(envelope("messages", { contacts: [contact({ user_id: "US.1000000000000000023" })], messages: [textMessage({ id: "wamid.L4", user_id: "US.1000000000000000023", body: "bsuid only", at: "2026-10-10T06:00:07Z" })] }));
    await run();
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.L2"))!.customer_id).toBe(a);
    const b = (await customerOf("wa_id", "15550100022"))!;
    const c = (await customerOf("wa_bsuid", "US.1000000000000000023"))!;
    expect(new Set([a, b, c]).size).toBe(3);
    const before = await count("crm_customers");

    // wa_id of B with the BSUID of C: flagged for a person; the message goes to the BSUID's customer
    await ingest(textEnvelope({ id: "wamid.L5", from: "15550100022", user_id: "US.1000000000000000023", body: "who am I", at: "2026-10-10T06:00:08Z" }));
    const r = await run();
    expect(r.identity_conflicts).toBe(1);
    expect(await count("crm_customers")).toBe(before);
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.L5"))!.customer_id).toBe(c);
    expect(await messages.listMergeCandidates()).toEqual([expect.objectContaining({ customer_a: [b, c].sort()[0], customer_b: [b, c].sort()[1], reason: "wa_id_vs_bsuid" })]);
    expect(await customerOf("wa_id", "15550100022")).toBe(b);

    // an existing customer with the same number (stored with + and dashes) is linked, not duplicated
    await crm.upsertCustomer({ customer_id: "C-SAMPLE", name: "Sample Customer", phone: "+1 555-010-0024", channel: "whatsapp" });
    await ingest(textEnvelope({ id: "wamid.L6", from: "15550100024", name: "Sample Profile", body: "hello again", at: "2026-10-10T06:00:09Z" }));
    expect((await run()).customers_created).toBe(0);
    expect(await customerOf("wa_id", "15550100024")).toBe("C-SAMPLE");
    expect((await crm.getCustomer("C-SAMPLE"))!.name).toBe("Sample Customer");
  });

  it("links a new BSUID announced by a system message to the same customer", async () => {
    await ingest(textEnvelope({ id: "wamid.B1", from: "15550100061", user_id: "US.1000000000000000061", name: "Test Rotation", body: "hi", at: "2026-10-10T06:00:00Z" }));
    await ingest(
      envelope("messages", {
        messages: [{ id: "wamid.B2", from: "15550100061", from_user_id: "US.1000000000000000061", timestamp: ts("2026-10-10T06:00:10Z"), type: "system", system: { type: "user_changed_user_id", new_user_id: "US.1000000000000000062", body: "User changed" } }],
      }),
    );
    await ingest(envelope("messages", { contacts: [contact({ user_id: "US.1000000000000000062" })], messages: [textMessage({ id: "wamid.B3", user_id: "US.1000000000000000062", body: "new id", at: "2026-10-10T06:00:20Z" })] }));
    const r = await run();
    expect(r.customers_created).toBe(1);
    const id = await customerOf("wa_id", "15550100061");
    expect(await customerOf("wa_bsuid", "US.1000000000000000062")).toBe(id);
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.B2"))!.state).toBe("done");
  });
});

describe("wa-worker: log, window, statuses", () => {
  it("is idempotent: the same wamid in another envelope adds nothing", async () => {
    const one = textEnvelope({ id: "wamid.I1", from: "15550100031", name: "Test Idem", body: "Do you have Sorento 2019?", at: "2026-10-10T06:00:00Z" });
    const two = envelope("messages", { contacts: [contact({ wa_id: "15550100031", name: "Test Idem" })], messages: [textMessage({ id: "wamid.I1", from: "15550100031", body: "Do you have Sorento 2019?", at: "2026-10-10T06:00:00Z" })], extra: true });
    await ingest(one, two, one);
    const r = await run();
    expect(await count("crm_wa_inbox")).toBe(2);
    expect(r).toMatchObject({ messages: 1, duplicates: 1 });
    expect(await count("crm_messages")).toBe(1);
    const log = await messages.labelLog((await messages.getMessageByExternalId("whatsapp", "wamid.I1"))!.message_id);
    expect(log).toEqual([expect.objectContaining({ actor: "classifier", source: "rules", new_labels: ["inquiry.stock"] })]);
  });

  it("moves the window with every live user message (F2), never with echoes, history or older messages; future times are clamped", async () => {
    await ingest(textEnvelope({ id: "wamid.W1", from: "15550100041", name: "Test Window", body: "thanks", at: "2026-10-10T06:00:00Z" }));
    await run();
    const id = (await customerOf("wa_id", "15550100041"))!;
    expect(await messages.windowOf(id)).toBe("2026-10-10T06:00:00.000Z");
    expect(await count("crm_inquiries")).toBe(0);
    expect((await crm.lastInbound()).get(id)).toBe("2026-10-10T06:00:00Z");

    clock = new Date("2026-10-10T09:00:00Z");
    await ingest(
      echoEnvelope({ id: "wamid.W2", to: "15550100041", body: "Here is lot 3", at: "2026-10-10T07:00:00Z" }),
      textEnvelope({ id: "wamid.W3", from: "15550100041", body: "older one", at: "2026-10-10T05:00:00Z" }),
      envelope("history", { history: [{ threads: [{ id: "15550100041", messages: [{ from: "15550100041", id: "wamid.W4", timestamp: ts("2026-10-10T08:00:00Z"), type: "text", text: { body: "from history" } }] }] }] }),
    );
    const r = await run();
    expect(r).toMatchObject({ echoes: 1, messages: 1, history: 1 });
    expect(await messages.windowOf(id)).toBe("2026-10-10T06:00:00.000Z");
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.W2"))).toMatchObject({ direction: "echo", state: "done", labels: [] });

    await ingest(textEnvelope({ id: "wamid.W5", from: "15550100041", body: "from the future", at: "2026-10-10T11:00:00Z" }));
    expect((await run()).future).toBe(1);
    expect(await messages.windowOf(id)).toBe("2026-10-10T09:00:00.000Z");
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.W5"))!.data).toMatchObject({ future: true });
  });

  it("moves outbound rows forward by status rank: out of order is harmless, failed never beats delivered, unknown wamids are kept", async () => {
    clock = new Date("2026-10-10T10:00:00Z");
    await ingest(echoEnvelope({ id: "wamid.OUT1", to: "15550100051", body: "Lot 3 is a good one", at: "2026-10-10T09:00:00Z" }), echoEnvelope({ id: "wamid.OUT2", to: "15550100051", body: "And lot 5", at: "2026-10-10T09:01:00Z" }));
    await ingest(
      statusEnvelope(
        { id: "wamid.OUT1", status: "read", at: "2026-10-10T09:03:00Z" },
        { id: "wamid.OUT1", status: "sent", at: "2026-10-10T09:01:00Z" },
        { id: "wamid.OUT1", status: "delivered", at: "2026-10-10T09:02:00Z" },
      ),
      statusEnvelope({ id: "wamid.OUT1", status: "failed", at: "2026-10-10T09:04:00Z" }),
      statusEnvelope(
        { id: "wamid.OUT2", status: "sent", at: "2026-10-10T09:01:30Z" },
        { id: "wamid.OUT2", status: "failed", at: "2026-10-10T09:02:00Z", errors: [{ code: 131026, title: "Message undeliverable", error_data: { details: "recipient 15550100051 unreachable" } }] },
        { id: "wamid.UNKNOWN", status: "delivered", at: "2026-10-10T09:02:00Z" },
      ),
      statusEnvelope({ id: "wamid.OUT1", status: "read", at: "2026-10-10T09:03:00Z" }, { id: "wamid.OUT2", status: "read", at: "2026-10-01T09:03:00Z" }),
    );
    const r = await run();
    expect(r).toMatchObject({ echoes: 2, statuses: 8, duplicates: 1, stale: 1 });
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.OUT1"))!.status).toBe("read");
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.OUT2"))!.status).toBe("failed");
    const { rows } = await db.query<{ wamid: string; status: string; stale: boolean; data: unknown }>("SELECT wamid, status, stale, data FROM crm_wa_status_events ORDER BY wamid, status");
    expect(rows.find((x) => x.wamid === "wamid.UNKNOWN")).toBeTruthy();
    expect(rows.find((x) => x.wamid === "wamid.OUT2" && x.status === "read")!.stale).toBe(true);
    const stored = JSON.stringify(rows);
    expect(stored).toContain("131026");
    expect(stored).not.toContain("15550100051");
  });

  it("keeps media metadata, shared contacts and error codes; skips malformed elements and unknown fields", async () => {
    await ingest(
      envelope("messages", {
        contacts: [contact({ wa_id: "15550100071", name: "Test Media" })],
        messages: [
          { id: "wamid.M1", from: "15550100071", timestamp: ts("2026-10-10T06:00:00Z"), type: "image", image: { id: "media-1", mime_type: "image/jpeg", sha256: "abc=", caption: "I sent the money today, TT copy attached" } },
          { id: "wamid.M2", from: "15550100071", timestamp: ts("2026-10-10T06:00:01Z"), type: "contacts", contacts: [{ name: { formatted_name: "Other Person" }, phones: [{ phone: "+1 555 010 0099", wa_id: "15550100099" }] }] },
          { id: "wamid.M3", from: "15550100071", timestamp: ts("2026-10-10T06:00:02Z"), type: "unsupported", errors: [{ code: 131051, title: "Message type unknown" }] },
          { from: "15550100071", timestamp: ts("2026-10-10T06:00:03Z"), type: "text", text: { body: "no id" } },
          { id: "wamid.M5", from: "15550100071", timestamp: ts("2026-10-10T06:00:04Z"), type: "location", location: { latitude: 41.3, longitude: 69.2, name: "Test Yard" } },
          { id: "wamid.M6", from: "15550100071", timestamp: ts("2026-10-10T06:00:05Z"), type: "reaction", reaction: { message_id: "wamid.M1", emoji: "👍" } },
        ],
      }),
      { object: "whatsapp_business_account", entry: [{ id: "100000000000001", changes: [{ field: "account_update", value: { event: "VERIFIED_ACCOUNT" } }] }] },
      { object: "whatsapp_business_account", entry: [{ id: "100000000000001", changes: [{ field: "message_template_status_update", value: { event: "APPROVED" } }] }] },
    );
    const r = await run();
    expect(r).toMatchObject({ messages: 5, malformed: 1, ignored_fields: 1, account_updates: 1, customers_created: 1 });
    expect(await customerOf("wa_id", "15550100099")).toBeNull();
    const image = (await messages.getMessageByExternalId("whatsapp", "wamid.M1"))!;
    expect(image).toMatchObject({ type: "image", text: "I sent the money today, TT copy attached", media: [{ kind: "image", id: "media-1", mime_type: "image/jpeg", sha256: "abc=" }] });
    expect(image.labels.map((h) => h.label)).toEqual(["fund.transfer"]);
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.M3"))!.data).toMatchObject({ errors: [{ code: 131051 }] });
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.M6"))!.state).toBe("done");
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.M2"))!.data).toMatchObject({ shared_contacts: [{ name: "Other Person" }] });
  });
});

describe("wa-worker: inquiries, consent, history", () => {
  const at = (s: string) => `2026-10-10T10:${s}Z`;

  it("joins texts within 90 s into one inquiry with its claim-check outbox row; no inquiry from numbers, greetings or file requests", async () => {
    await ingest(
      textEnvelope({ id: "wamid.Q1", from: "15550100081", name: "Test Debounce", body: "Hello", at: at("00:00") }),
      textEnvelope({ id: "wamid.Q2", from: "15550100081", body: "Do you have Kia Sorento 2019 diesel?", at: at("00:30") }),
      textEnvelope({ id: "wamid.Q3", from: "15550100081", body: "budget 15000 USD", at: at("01:10") }),
    );
    clock = new Date(at("01:20"));
    expect((await run()).inquiries).toBe(0);
    expect(await count("crm_inquiries")).toBe(0);

    clock = new Date(at("02:41"));
    const r = await run();
    expect(r.inquiries).toBe(1);
    const customer = (await customerOf("wa_id", "15550100081"))!;
    const [inquiry] = await crm.listInquiries(customer);
    expect(inquiry).toMatchObject({ source: "whatsapp", status: "new", makes: ["kia"], models: ["sorento"], year_min: 2019, budget_max: 15000, currency: "USD", created_at: "2026-10-10T10:01:10.000Z" });
    expect(inquiry!.text).toBe("Hello\nDo you have Kia Sorento 2019 diesel?\nbudget 15000 USD");
    const { rows } = await db.query<{ message_id: string; exchange: string; routing_key: string; payload: unknown }>("SELECT message_id, exchange, routing_key, payload FROM crm_outbox");
    expect(rows).toEqual([{ message_id: inquiry!.inquiry_id, exchange: "crm.inquiry", routing_key: "inquiry.whatsapp", payload: { inquiry_id: inquiry!.inquiry_id } }]);
    const logged = await messages.listMessages({ customer_id: customer });
    expect(logged.every((m) => m.inquiry_id === inquiry!.inquiry_id && !m.draft)).toBe(true);

    // a numeric selection and a file request: conversation items for sales, no inquiry
    await ingest(textEnvelope({ id: "wamid.Q4", from: "15550100081", body: "1, 3", at: at("05:00") }), textEnvelope({ id: "wamid.Q5", from: "15550100081", body: "Send engine video please", at: at("05:20") }));
    clock = new Date(at("07:00"));
    expect(await run()).toMatchObject({ inquiries: 0, drafts_closed: 1 });
    expect(await count("crm_inquiries")).toBe(1);
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.Q4"))!.data).toMatchObject({ refs: [{ kind: "index", value: "1" }, { kind: "index", value: "3" }] });
  });

  it("closes a draft at 10 minutes even while texts keep coming", async () => {
    const t0 = Date.parse("2026-10-10T11:00:00Z");
    const msg = (i: number) => textEnvelope({ id: `wamid.T${i}`, from: "15550100082", name: "Test Long", body: i % 2 ? "Kia Morning 2018 please" : "Hyundai Porter 2 2019", at: new Date(t0 + i * 80_000).toISOString() });
    await ingest(...[0, 1, 2, 3, 4, 5, 6, 7].map(msg));
    clock = new Date(t0 + 605_000);
    expect((await run()).inquiries).toBe(1);
    await ingest(...[8, 9, 10, 11].map(msg));
    clock = new Date(t0 + 11 * 80_000 + 95_000);
    expect((await run()).inquiries).toBe(1);
    const inquiries = await crm.listInquiries((await customerOf("wa_id", "15550100082"))!);
    expect(inquiries.map((q) => q.text!.split("\n").length).sort()).toEqual([4, 8]);
  });

  it("records opt-out keywords and our consent buttons once; stale events are recorded, not applied - a withdrawal still counts", async () => {
    await ingest(
      textEnvelope({ id: "wamid.O1", from: "15550100091", name: "Test Stop", body: "STOP", at: "2026-10-10T06:00:00Z" }),
      textEnvelope({ id: "wamid.O2", from: "15550100092", name: "Test Ads", body: "광고 수신거부", at: "2026-10-10T06:00:01Z" }),
      envelope("messages", {
        contacts: [contact({ wa_id: "15550100093", name: "Test Optin" })],
        messages: [{ id: "wamid.O3", from: "15550100093", timestamp: ts("2026-10-10T06:00:02Z"), type: "interactive", interactive: { type: "button_reply", button_reply: { id: "optin_marketing_yes", title: "Yes" } }, context: { from: BUSINESS_NUMBER, id: "wamid.OUTX" } }],
      }),
      textEnvelope({ id: "wamid.O4", from: "15550100094", name: "Test Stale", body: "STOP", at: "2026-10-02T05:00:00Z" }),
    );
    await ingest(textEnvelope({ id: "wamid.O1", from: "15550100091", name: "Test Stop", body: "STOP", at: "2026-10-10T06:00:00Z" }));
    const r = await run();
    expect(r).toMatchObject({ messages: 4, consents: 4, stale: 1 });
    const consent = async (wa: string) => messages.listConsents((await customerOf("wa_id", wa))!);
    expect(await consent("15550100091")).toEqual([expect.objectContaining({ purpose: "all", status: "revoked", method: "opt_out_keyword", channel: "whatsapp" })]);
    expect(await consent("15550100092")).toEqual([expect.objectContaining({ purpose: "marketing", status: "revoked" })]);
    const optin = await consent("15550100093");
    expect(optin).toEqual([expect.objectContaining({ purpose: "marketing", status: "granted", method: "wa_button" })]);
    expect(optin[0]!.evidence).toBe((await messages.getMessageByExternalId("whatsapp", "wamid.O3"))!.message_id);
    // Meta retried it for 8 days: too old for the window or a draft, but the customer still said STOP
    expect(await consent("15550100094")).toEqual([expect.objectContaining({ purpose: "all", status: "revoked", method: "opt_out_keyword" })]);
    const stale = (await messages.getMessageByExternalId("whatsapp", "wamid.O4"))!;
    expect(stale).toMatchObject({ state: "done", draft: false, data: { stale: true } });
    expect(await messages.windowOf(stale.customer_id!)).toBeNull();
    expect(await count("crm_inquiries")).toBe(0);
  });

  it("judges a body by when the webhook stored it: processed 8 days late, a STOP is applied, not stale", async () => {
    await ingest(textEnvelope({ id: "wamid.S1", from: "15550100095", name: "Test Late", body: "STOP", at: "2026-10-10T06:00:00Z" }));
    await db.exec("UPDATE crm_wa_inbox SET received_at = '2026-10-10T06:00:05Z'");
    // the worker was down for 8 days (or a parked row is retried that late)
    clock = new Date("2026-10-18T07:00:00Z");
    const r = await run();
    expect(r).toMatchObject({ messages: 1, stale: 0, consents: 1 });
    const m = (await messages.getMessageByExternalId("whatsapp", "wamid.S1"))!;
    expect(m.labels.map((h) => h.label)).toEqual(["other.opt_out"]);
    expect(m.data).not.toHaveProperty("stale");
    expect(await messages.listConsents(m.customer_id!)).toEqual([expect.objectContaining({ purpose: "all", status: "revoked", at: "2026-10-10T06:00:00.000Z" })]);
    // a stale opt-out button counts too; a stale opt-in does not
    const button = (id: string, from: string, payload: string) =>
      envelope("messages", { contacts: [contact({ wa_id: from })], messages: [{ id, from, timestamp: ts("2026-10-01T06:00:00Z"), type: "button", button: { payload, text: payload } }] });
    await ingest(button("wamid.S2", "15550100096", "optout_marketing"), button("wamid.S3", "15550100097", "optin_marketing_yes"));
    await db.exec("UPDATE crm_wa_inbox SET received_at = '2026-10-18T06:59:00Z' WHERE processed_at IS NULL");
    expect(await run()).toMatchObject({ messages: 2, stale: 2, consents: 1 });
    expect(await messages.listConsents((await customerOf("wa_id", "15550100096"))!)).toEqual([expect.objectContaining({ purpose: "marketing", status: "revoked", method: "wa_button" })]);
    expect(await messages.listConsents((await customerOf("wa_id", "15550100097"))!)).toEqual([]);
  });

  it("closes the drafts sent before a STOP without an inquiry, in either delivery order; a text after it still counts", async () => {
    await ingest(
      textEnvelope({ id: "wamid.P1", from: "15550100098", name: "Test Optout", body: "Need Kia Sorento 2020 diesel, budget 30000 USD", at: at("00:00") }),
      textEnvelope({ id: "wamid.P2", from: "15550100098", body: "STOP", at: at("00:05") }),
    );
    // closed at once, inside the quiet period
    clock = new Date(at("00:10"));
    expect(await run()).toMatchObject({ consents: 1, inquiries: 0, drafts_closed: 1 });
    clock = new Date(at("05:00"));
    expect(await run()).toMatchObject({ inquiries: 0, drafts_closed: 0 });
    expect(await count("crm_inquiries")).toBe(0);
    expect(await count("crm_outbox")).toBe(0);
    expect((await messages.getMessageByExternalId("whatsapp", "wamid.P1"))!).toMatchObject({ draft: false, inquiry_id: null });
    // the STOP is delivered first, the earlier text after it: still no inquiry
    await ingest(textEnvelope({ id: "wamid.P4", from: "15550100099", name: "Test Order", body: "STOP", at: at("10:05") }));
    clock = new Date(at("10:06"));
    await run();
    await ingest(textEnvelope({ id: "wamid.P3", from: "15550100099", body: "Do you have Hyundai Porter 2 2019?", at: at("10:00") }));
    clock = new Date(at("15:00"));
    expect((await run()).inquiries).toBe(0);
    // a request written after the opt-out is a new conversation the customer started
    await ingest(textEnvelope({ id: "wamid.P5", from: "15550100099", body: "Sorry, I still need a Porter 2 2019", at: at("20:00") }));
    clock = new Date(at("22:00"));
    expect((await run()).inquiries).toBe(1);
    const [inquiry] = await crm.listInquiries((await customerOf("wa_id", "15550100099"))!);
    expect(inquiry!.text).toBe("Sorry, I still need a Porter 2 2019");
  });

  it("logs coexistence history with original times as handled; never an inquiry, a window or a draft", async () => {
    clock = new Date("2026-10-10T12:00:00Z");
    await ingest(
      envelope("history", {
        history: [
          {
            metadata: { phase: 0, chunk_order: 1, progress: 100 },
            threads: [
              {
                id: "15550100101",
                messages: [
                  { from: "15550100101", id: "wamid.H1", timestamp: ts("2026-06-01T09:00:00Z"), type: "text", text: { body: "Do you have Kia Sorento 2019 diesel?" }, history_context: { status: "READ" } },
                  { from: BUSINESS_NUMBER, to: "15550100101", id: "wamid.H2", timestamp: ts("2026-06-01T09:05:00Z"), type: "text", text: { body: "Yes, lot 3" } },
                  { from: "15550100101", id: "wamid.H3", timestamp: ts("2026-10-10T11:59:00Z"), type: "text", text: { body: "price of Sorento 2019?" } },
                  { id: "wamid.H4", timestamp: "not a time", type: "text" },
                ],
              },
            ],
          },
          { errors: [{ code: 2593109, title: "History sharing declined" }] },
        ],
      }),
    );
    clock = new Date("2026-10-10T13:00:00Z");
    const r = await run();
    expect(r).toMatchObject({ history: 3, malformed: 1, errors: 1, inquiries: 0, customers_created: 1 });
    const id = (await customerOf("wa_id", "15550100101"))!;
    const log = await messages.listMessages({ customer_id: id });
    expect(log.map((m) => [m.external_id, m.direction, m.source, m.state, m.draft])).toEqual([
      ["wamid.H3", "in", "history", "done", false],
      ["wamid.H2", "echo", "history", "done", false],
      ["wamid.H1", "in", "history", "done", false],
    ]);
    expect(log.find((m) => m.external_id === "wamid.H1")!.sent_at).toBe("2026-06-01T09:00:00.000Z");
    expect(log.find((m) => m.external_id === "wamid.H1")!.labels.map((h) => h.label)).toEqual(["inquiry.stock"]);
    expect(await count("crm_inquiries")).toBe(0);
    expect(await count("crm_outbox")).toBe(0);
    expect(await messages.windowOf(id)).toBeNull();
  });
});

describe("wa-worker: the connected account", () => {
  const AT = "2026-10-10T06:00:00Z";
  const foreignEntry = (id: string, wamid: string, from: string) => ({
    id,
    changes: [{ field: "messages", value: { metadata: { phone_number_id: "200000000000999" }, contacts: [contact({ wa_id: from, name: "Test Foreign" })], messages: [textMessage({ id: wamid, from, body: "hello", at: AT })] } }],
  });

  it("skips entries of another WABA or phone number and Meta's dashboard samples once the ids are known", async () => {
    const ours = textEnvelope({ id: "wamid.AF1", from: "15550100201", name: "Test Ours", body: "hello", at: AT });
    const otherWaba = envelope("messages", { contacts: [contact({ wa_id: "15550100202", name: "Test Foreign" })], messages: [textMessage({ id: "wamid.AF2", from: "15550100202", body: "hi", at: AT })] }, { waba: "100000000000999" });
    const otherPhone = envelope("messages", { contacts: [contact({ wa_id: "15550100203", name: "Test Foreign" })], messages: [textMessage({ id: "wamid.AF3", from: "15550100203", body: "hi", at: AT })] }, { phoneNumberId: "200000000000999" });
    // one body, three entries: ours, another WABA, and an empty one of another WABA
    const mixed = {
      object: "whatsapp_business_account",
      entry: [(textEnvelope({ id: "wamid.AF4", from: "15550100201", body: "again", at: AT }).entry as unknown[])[0], foreignEntry("100000000000998", "wamid.AF5", "15550100205"), { id: "100000000000997" }],
    };
    await ingest(dashboardSample(), otherWaba, otherPhone, ours, mixed);
    const r = await run({ account: ACCOUNT });
    expect(r).toMatchObject({ inbox_rows: 5, messages: 2, foreign_entries: 5, customers_created: 1, failed_rows: 0 });
    expect(await count("crm_messages")).toBe(2);
    expect(await count("crm_customers")).toBe(1);
    for (const wa of ["15550100199", "15550100202", "15550100203", "15550100205"]) expect(await customerOf("wa_id", wa)).toBeNull();
    expect(await messages.getMessageByExternalId("whatsapp", "ABGGFlA5Fpa")).toBeNull();
    expect(lines.some((l) => /wa-worker inbox=\d+ foreign_entries=1$/.test(l))).toBe(true);

    // without the ids (a local run) nothing is filtered: the VM starts the worker only once wa-ids.env exists
    expect(await worker().processRaw(metaJson(otherWaba))).toMatchObject({ messages: 1, foreign_entries: 0 });
  });

  it("applies only the account's rows the webhook stored in pending mode, never the dashboard sample", async () => {
    const server: Server = await startWebhookServer(webhookConfig({ account: null }), messages, { port: 0, log: () => undefined });
    try {
      for (const body of [dashboardSample(), textEnvelope({ id: "wamid.PE1", from: "15550100206", name: "Test Pending", body: "Do you have Kia Morning 2018?", at: AT })]) {
        expect(await post(server, body)).toMatchObject({ status: 200, text: "ok" });
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    expect(await run({ account: ACCOUNT })).toMatchObject({ inbox_rows: 2, messages: 1, foreign_entries: 1, customers_created: 1, failed_rows: 0 });
    expect((await crm.getCustomer((await customerOf("wa_id", "15550100206"))!))!.name).toBe("Test Pending");
    expect(await customerOf("wa_id", "15550100199")).toBeNull();
    expect(await messages.inboxCounts()).toEqual({ pending: 0, processed: 2, parked: 0 });
  });

  it("records account_update notices: the event name only, once per body; a partner notice by waba_info", async () => {
    await ingest(
      accountUpdateEnvelope({ phone_number: "15550109999", event: "PARTNER_REMOVED", ban_info: { waba_ban_state: ["SCHEDULE_FOR_DISABLE"], waba_ban_date: "DATE" } }),
      accountUpdateEnvelope({ event: "partner removed; DROP TABLE crm_customers" }),
      // partner events: the entry id can be the business portfolio, the WABA is in waba_info
      accountUpdateEnvelope({ event: "PARTNER_ADDED", waba_info: { waba_id: WABA_ID, owner_business_id: "300000000000003" } }, "300000000000003"),
      accountUpdateEnvelope({ event: "PARTNER_ADDED", waba_info: { waba_id: "100000000000999", owner_business_id: "300000000000003" } }, "300000000000003"),
      accountUpdateEnvelope({ event: "VERIFIED_ACCOUNT", phone_number: "15550109999" }, "0"),
    );
    const r = await run({ account: ACCOUNT });
    expect(r).toMatchObject({ inbox_rows: 5, account_updates: 3, foreign_entries: 2, ignored_fields: 0, failed_rows: 0 });
    const events = await new WaOnboardingRepository(db).recent();
    expect(events.map((e) => [e.kind, e.waba_id, e.phone_number_id, e.sync_type, e.data, e.actor])).toEqual([
      ["account_update", WABA_ID, null, null, { event: "PARTNER_ADDED" }, "meta:webhook"],
      ["account_update", WABA_ID, null, null, {}, "meta:webhook"],
      ["account_update", WABA_ID, null, null, { event: "PARTNER_REMOVED" }, "meta:webhook"],
    ]);
    const stored = JSON.stringify(events);
    for (const s of ["15550109999", "SCHEDULE_FOR_DISABLE", "DROP", "300000000000003", "VERIFIED_ACCOUNT"]) expect(stored).not.toContain(s);
    const logged = lines.join("\n");
    expect(logged).toContain("wa-worker account_update event=PARTNER_REMOVED");
    expect(logged).toContain("wa-worker account_update event=unknown");
    for (const s of ["15550109999", "DROP", "SCHEDULE_FOR_DISABLE"]) expect(logged).not.toContain(s);

    // the same body processed again (a worker that stopped before finishing the row) adds nothing
    const w = worker({ account: ACCOUNT });
    const raw = metaJson(accountUpdateEnvelope({ event: "ACCOUNT_DELETED" }));
    expect(await w.processRaw(raw, "2026-10-10T05:00:00Z")).toMatchObject({ account_updates: 1, duplicates: 0 });
    expect(await w.processRaw(raw, "2026-10-10T05:00:00Z")).toMatchObject({ account_updates: 0, duplicates: 1 });
    const last = (await new WaOnboardingRepository(db).recent(1))[0]!;
    expect(last).toMatchObject({ data: { event: "ACCOUNT_DELETED" }, at: "2026-10-10T05:00:00.000Z" });
  });
});

describe("crm wa-worker with the account ids", () => {
  it("passes WA_WABA_ID and WA_PHONE_NUMBER_ID to the worker; one without the other is refused", { timeout: 90_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-wa-account-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const local = await openPglite(join(dir, "db"));
    try {
      await migrate(local);
      const repo = new MessageRepository(local);
      await repo.insertInbox(metaJson(dashboardSample()));
      await repo.insertInbox(metaJson(textEnvelope({ id: "wamid.CA1", from: "15550100241", name: "Test Cli Account", body: "hello", at: new Date(Date.now() - 60_000).toISOString() })));
    } finally {
      await local.close();
    }
    const out: string[] = [];
    const spies = (["log", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void out.push(a.map(String).join(" "))));
    try {
      const cli = (env: Record<string, string>) => main(["--pglite", join(dir, "db"), "wa-worker", "--once"], env);
      expect(await cli({ WA_WABA_ID: WABA_ID })).toBe(2);
      expect(out.at(-1)).toMatch(/^crm: WA_PHONE_NUMBER_ID is not set/);
      expect(await cli({ WA_WABA_ID: WABA_ID, WA_PHONE_NUMBER_ID: PHONE_NUMBER_ID })).toBe(0);
      expect(JSON.parse(out.at(-1)!)).toMatchObject({ inbox_rows: 2, messages: 1, foreign_entries: 1, customers_created: 1, failed_rows: 0, purged_removed_contacts: 0 });
      expect(out.join("\n")).not.toMatch(/15550100241|Test Cli Account|test user name|15550100199/);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

describe("wa-worker: the Business app's contacts (smb_app_state_sync)", () => {
  const t = (s: string) => `2026-10-10T06:00:${s}Z`;
  const book = async (digits: string) =>
    (await db.query<{ full_name: string | null; first_name: string | null; synced_at: Date | string }>("SELECT full_name, first_name, synced_at FROM crm_wa_address_book WHERE phone_digits = $1", [digits])).rows[0] ?? null;

  it("keeps names by number: unknown types ignored, malformed items counted, names cleaned and never logged", async () => {
    await ingest(
      stateSyncEnvelope([
        stateSyncItem({ phone: "+1 555-010-0211", full_name: "  Zara Fixture-Contact ", first_name: "Zara", at: t("10") }),
        stateSyncItem({ phone: "15550100212", first_name: "Yusuf Onlyfirst", at: t("10") }),
        stateSyncItem({ phone: "15550100213", type: "label", full_name: "Not A Contact", at: t("10") }),
        stateSyncItem({ phone: "15550100214", action: "rename", full_name: "Odd Action", at: t("10") }),
        stateSyncItem({ phone: "12", full_name: "Too Short", at: t("10") }),
        { type: "contact", contact: { phone_number: "15550100215", full_name: "No Time" }, action: "add" },
        { type: "contact", contact: { phone_number: "15550100216", full_name: "Bad Time" }, action: "add", metadata: { timestamp: "soon" } },
        stateSyncItem({ phone: "15550100217", full_name: `\u0000 ${"가".repeat(250)}\u0007 `, first_name: "   ", at: t("10") }),
      ]),
    );
    expect(await run({ account: ACCOUNT })).toMatchObject({ inbox_rows: 1, contacts_synced: 3, ignored_fields: 2, malformed: 3, failed_rows: 0 });
    expect(await book("15550100211")).toMatchObject({ full_name: "Zara Fixture-Contact", first_name: "Zara" });
    expect(await messages.addressBookName("15550100211")).toBe("Zara Fixture-Contact");
    expect(await messages.addressBookName("15550100212")).toBe("Yusuf Onlyfirst");
    const long = (await book("15550100217"))!;
    expect(long.first_name).toBeNull();
    expect(Array.from(long.full_name!)).toHaveLength(200);
    expect(long.full_name).toBe("가".repeat(200));
    for (const d of ["15550100213", "15550100214", "15550100215", "15550100216"]) expect(await book(d)).toBeNull();
    expect(await count("crm_customers")).toBe(0);
    const logged = lines.join("\n");
    for (const s of ["Zara", "Yusuf", "가가", "15550100211", "5550100212"]) expect(logged).not.toContain(s);
  });

  it("lets the newest change win whatever the delivery order; a removal clears the name and keeps a marker until the purge", async () => {
    const sync = async (...items: Array<Record<string, unknown>>) => {
      await ingest(stateSyncEnvelope(items));
      return run({ account: ACCOUNT });
    };
    expect(await sync(stateSyncItem({ phone: "15550100221", full_name: "First Name Set", at: t("10") }))).toMatchObject({ contacts_synced: 1 });
    // an older add delivered late is not applied
    expect(await sync(stateSyncItem({ phone: "15550100221", full_name: "Older Name", at: t("05") }))).toMatchObject({ contacts_synced: 0, failed_rows: 0 });
    expect(await messages.addressBookName("15550100221")).toBe("First Name Set");
    // the removal clears the names; an add older than it cannot bring them back; a newer add does
    expect(await sync(stateSyncItem({ phone: "15550100221", action: "remove", at: t("20") }))).toMatchObject({ contacts_synced: 1 });
    expect(await messages.addressBookName("15550100221")).toBeNull();
    expect(await book("15550100221")).toMatchObject({ full_name: null, first_name: null });
    expect(await sync(stateSyncItem({ phone: "15550100221", full_name: "Late Older Add", at: t("15") }))).toMatchObject({ contacts_synced: 0 });
    expect(await messages.addressBookName("15550100221")).toBeNull();
    expect(await sync(stateSyncItem({ phone: "15550100221", full_name: "Added Again", at: t("25") }))).toMatchObject({ contacts_synced: 1 });
    expect(await messages.addressBookName("15550100221")).toBe("Added Again");
    // the same second: the later delivery wins
    expect(await sync(stateSyncItem({ phone: "15550100221", full_name: "Same Second", at: t("25") }))).toMatchObject({ contacts_synced: 1 });
    expect(await messages.addressBookName("15550100221")).toBe("Same Second");
    // a removal of a number never seen leaves a marker too (an older add may still be on its way)
    expect(await sync(stateSyncItem({ phone: "15550100222", action: "remove", at: t("20") }), stateSyncItem({ phone: "15550100222", full_name: "Earlier Add", at: t("10") }))).toMatchObject({ contacts_synced: 1 });
    expect(await messages.addressBookName("15550100222")).toBeNull();
    // a time far ahead is taken as the receipt time, so it cannot block the changes that follow
    expect(await sync(stateSyncItem({ phone: "15550100223", full_name: "Clock Ahead", at: "2026-10-11T06:00:00Z" }))).toMatchObject({ contacts_synced: 1 });
    expect(new Date((await book("15550100223"))!.synced_at).toISOString()).toBe(clock.toISOString());
    clock = new Date("2026-10-10T06:01:00Z");
    expect(await sync(stateSyncItem({ phone: "15550100223", full_name: "Clock Fixed", at: "2026-10-10T06:00:40Z" }))).toMatchObject({ contacts_synced: 1 });
    expect(await messages.addressBookName("15550100223")).toBe("Clock Fixed");

    // markers go after the retention period; named entries stay
    expect(await messages.purgeAddressBookMarkers(30)).toBe(0);
    await db.exec("UPDATE crm_wa_address_book SET updated_at = now() - interval '31 days'");
    expect(await messages.purgeAddressBookMarkers(30)).toBe(1);
    expect(await book("15550100222")).toBeNull();
    expect(await count("crm_wa_address_book")).toBe(2);
  });

  it("names a new customer from the address book when the profile name is missing or blank; the profile name comes first", async () => {
    await ingest(
      stateSyncEnvelope([
        stateSyncItem({ phone: "15550100231", full_name: "Book Full Name", first_name: "Book", at: t("01") }),
        stateSyncItem({ phone: "15550100232", first_name: "Bookfirst", at: t("01") }),
        stateSyncItem({ phone: "15550100233", full_name: "Book Loses", at: t("01") }),
        stateSyncItem({ phone: "15550100235", full_name: "Book History", at: t("01") }),
        stateSyncItem({ phone: "15550100236", full_name: "Book Echo", at: t("01") }),
      ]),
    );
    await run({ account: ACCOUNT });
    await ingest(
      textEnvelope({ id: "wamid.NF1", from: "15550100231", body: "hi", at: t("02") }),
      envelope("messages", { contacts: [{ wa_id: "15550100232", profile: { name: "   " } }], messages: [textMessage({ id: "wamid.NF2", from: "15550100232", body: "hi", at: t("02") })] }),
      textEnvelope({ id: "wamid.NF3", from: "15550100233", name: "Profile Wins", body: "hi", at: t("02") }),
      textEnvelope({ id: "wamid.NF4", from: "15550100234", body: "hi", at: t("02") }),
      envelope("history", { history: [{ threads: [{ id: "15550100235", messages: [{ from: "15550100235", id: "wamid.NF5", timestamp: ts("2026-09-01T06:00:00Z"), type: "text", text: { body: "old chat" } }] }] }] }),
      envelope("smb_message_echoes", { message_echoes: [{ from: BUSINESS_NUMBER, to: "15550100236", id: "wamid.NF6", timestamp: ts(t("03")), type: "text", text: { body: "staff wrote first" } }] }),
    );
    expect(await run({ account: ACCOUNT })).toMatchObject({ customers_created: 6, failed_rows: 0 });
    const nameOf = async (wa: string) => (await crm.getCustomer((await customerOf("wa_id", wa))!))!.name;
    expect(await nameOf("15550100231")).toBe("Book Full Name");
    expect(await nameOf("15550100232")).toBe("Bookfirst");
    expect(await nameOf("15550100233")).toBe("Profile Wins");
    expect(await nameOf("15550100234")).toBe("WhatsApp user");
    expect(await nameOf("15550100235")).toBe("Book History");
    expect(await nameOf("15550100236")).toBe("Book Echo");

    // contacts that arrive after the history: an unnamed customer takes the name, a named one keeps its own
    await ingest(envelope("history", { history: [{ threads: [{ id: "15550100237", messages: [{ from: "15550100237", id: "wamid.NF7", timestamp: ts("2026-09-01T06:00:00Z"), type: "text", text: { body: "older chat" } }] }] }] }));
    await run({ account: ACCOUNT });
    expect(await nameOf("15550100237")).toBe("WhatsApp user");
    await ingest(
      stateSyncEnvelope([
        stateSyncItem({ phone: "15550100237", full_name: "Synced Later", at: t("20") }),
        stateSyncItem({ phone: "15550100233", full_name: "Not Over The Profile", at: t("20") }),
        stateSyncItem({ phone: "15550100234", action: "remove", at: t("20") }),
      ]),
    );
    expect(await run({ account: ACCOUNT })).toMatchObject({ contacts_synced: 3, failed_rows: 0 });
    expect(await nameOf("15550100237")).toBe("Synced Later");
    expect(await nameOf("15550100233")).toBe("Profile Wins");
    expect(await nameOf("15550100234")).toBe("WhatsApp user");
    const logged = lines.join("\n");
    for (const s of ["Book", "Synced Later", "Profile Wins", "1555010023"]) expect(logged).not.toContain(s);
  });
});

describe("wa-worker: learned model", () => {
  // synthetic Swahili - a language the keyword rules do not cover
  const LABELLED: Array<[string, string, string]> = [
    ["15550100111", "Tafadhali tuma picha za gari", "file.photo"],
    ["15550100112", "Naomba picha za ndani", "file.photo"],
    ["15550100113", "Tuma picha zaidi tafadhali", "file.photo"],
    ["15550100114", "picha za injini tafadhali", "file.photo"],
    ["15550100111", "Bei gani kwa gari hii?", "inquiry.price"],
    ["15550100112", "Bei ya mwisho ni gani", "inquiry.price"],
    ["15550100113", "Naomba bei tafadhali", "inquiry.price"],
    ["15550100115", "bei gani rafiki", "inquiry.price"],
    ["15550100114", "Habari za asubuhi", "other.greeting"],
    ["15550100115", "Habari yako rafiki", "other.greeting"],
  ];

  it("applies the newest trained model to new messages, labels marked learned", async () => {
    await ingest(...LABELLED.map(([from, body], i) => textEnvelope({ id: `wamid.SW${i}`, from, name: `Test Sw ${i}`, body, at: `2026-10-10T06:00:0${i}Z` })));
    await run();
    const lines = await Promise.all(LABELLED.map(async ([, , label], i) => JSON.stringify({ id: (await messages.getMessageByExternalId("whatsapp", `wamid.SW${i}`))!.message_id, labels: [label] })));
    expect(await importLabels(messages, lines.join("\n"), "claude-session", "test session")).toMatchObject({ applied: 10, invalid: 0 });
    const trained = await trainFromLog(messages);
    expect(trained.version).toBe(1);
    // two greetings are below the three positives a label needs
    expect(trained.labels).toEqual({ "file.photo": 4, "inquiry.price": 4 });

    await ingest(textEnvelope({ id: "wamid.SWNEW", from: "15550100116", name: "Test Sw New", body: "Tafadhali tuma picha", at: "2026-10-10T06:00:20Z" }));
    const r = await run();
    expect(r.model_version).toBe(1);
    const m = (await messages.getMessageByExternalId("whatsapp", "wamid.SWNEW"))!;
    expect(m.labels.map((h) => [h.label, h.source])).toEqual([["file.photo", "learned"]]);
    expect(m).toMatchObject({ label_source: "learned", model_version: 1 });
    expect((await messages.labelLog(m.message_id))[0]!.actor).toBe("classifier:model-1");
  });
});

describe("logs", () => {
  it("carry ids and counts only: no fixture number, name or text from the webhook or the worker", async () => {
    const out: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void out.push(a.map(String).join(" "))));
    const server: Server = await startWebhookServer(webhookConfig(), messages, { port: 0, log: (l) => out.push(l) });
    try {
      const fixtures = [
        { from: "15550100121", user_id: "US.1000000000000000121", name: "Zelda Fixturename", body: "Do you have Kia Sorento 2019 diesel? call me +1 555 010 0121" },
        { from: "15550100122", name: "Quentin Testperson", body: "STOP" },
        { from: "15550100123", name: "Ольга Тестова", body: "Сколько стоит доставка в Ташкент?" },
      ];
      for (const [i, f] of fixtures.entries()) expect((await post(server, textEnvelope({ id: `wamid.LOG${i}`, at: "2026-10-10T06:00:00Z", ...f }))).status).toBe(200);
      await post(server, echoEnvelope({ id: "wamid.LOGE", to: "15550100121", body: "Unique echo sentence for the log test", at: "2026-10-10T06:00:05Z" }));
      clock = new Date("2026-10-10T06:10:00Z");
      const w = new WhatsAppInbound(db, { now: () => clock });
      const r = await w.runOnce();
      expect(r).toMatchObject({ messages: 3, echoes: 1, inquiries: 1 });
      const logged = out.join("\n");
      expect(logged).toMatch(/wa-worker inbox=\d+/);
      for (const f of fixtures) for (const s of [f.from, f.name, f.body, f.from.slice(-7), f.user_id ?? "US.none"]) expect(logged).not.toContain(s);
      for (const s of ["Unique echo sentence", "Sorento", "Ташкент", "wamid.LOG", "15550100121"]) expect(logged).not.toContain(s);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      for (const s of spies) s.mockRestore();
    }
  });
});

describe("wa-worker: the loop", () => {
  it("leaves no abort listener behind per pass", async () => {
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
    await runWorkerLoop(inbound, { intervalSeconds: 0, retentionDays: 30, signal: stop.signal, log: () => {} });
    expect(passes).toBe(100);
    // each wait's listener is gone when its timer fired
    expect(most).toBe(0);
  });
});
