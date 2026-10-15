/**
 * The company Telegram account's session (kit 0.10.0, PRD Q92 - MTProto), with a fake TgUserApi (no GramJS, no
 * network): the contacts storage rules (only buyers' phone / username matches, CRM customers, a person's decisions and
 * name candidates are written - unmatched personal contacts never reach the database), the relink call, the sender
 * (states, backoff, the gap, the KST daily limit, FLOOD, PEER_FLOOD's 24-hour stop kept across a restart, AUTH, the
 * exact approved body, the echo marked as the CRM's), the status row and the commands, and that no body, phone
 * number, name, username, Telegram id, access hash or session reaches a log line or the terminal. Synthetic data only.
 */
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { relinkBuyers, type RelinkReport } from "../src/buyers/link.js";
import { CrmRepository, MessageRepository, type Db, type Queryable } from "../src/storage/index.js";
import { stableLong, TgUserError, type TgCodeVia, type TgUserApi, type TgUserContact, type TgUserLoginApi, type TgUserMe } from "../src/telegram/user/api.js";
import { tgUserCommand, type TgUserCliDeps, type TgUserCliValues, type TgUserCommand } from "../src/telegram/user/cli.js";
import {
  DEFAULT_TG_CONTACTS_INTERVAL_HOURS,
  DEFAULT_TG_SEND_DAILY_MAX,
  DEFAULT_TG_SEND_MIN_GAP_SECONDS,
  tgUserCredentialsFromEnv,
  tgUserPhoneFromEnv,
  tgUserServiceConfigFromEnv,
  tgUserSessionFromEnv,
} from "../src/telegram/user/config.js";
import { storedContactCounts, syncTgContacts } from "../src/telegram/user/contacts.js";
import { accountLine, CODE_PROMPT, PASSWORD_PROMPT, runTgUserLogin, TerminalPrompter, type Prompter } from "../src/telegram/user/login.js";
import { kstDayStartOf, TG_SEND_BACKOFF_SECONDS, TG_SEND_MAX_ATTEMPTS, TgSender } from "../src/telegram/user/sender.js";
import { TgUserService } from "../src/telegram/user/service.js";
import { formatTgAccountStatus, readTgAccountStatus } from "../src/telegram/user/status.js";
import { ConfigError } from "../src/whatsapp/config.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

// ------------------------------------------------------------------ synthetic data

const API_ID = "123456";
const API_HASH = "0123456789abcdef0123456789abcdef";
const SESSION = `1${"A".repeat(340)}-not-real`;
const ENV = { TG_USER_API_ID: API_ID, TG_USER_API_HASH: API_HASH, TG_USER_SESSION: SESSION };
/** The company account. */
const ACCOUNT: TgUserMe = { user_id: "7000000001", first_name: "G9 Test", last_name: null, username: "g9_motors_test", phone_last4: "0001" };
const HASH = "-1234567890123";
const KZ = "KZ.TEST BUYER";
const AE = "AE.EXAMPLE TRADING";
const BODY = "Hello from G9 — lot 3 Kia Sorento 2019 is ready (synthetic body 0001)";

const contact = (n: number, over: Partial<TgUserContact> = {}): TgUserContact => ({
  user_id: `70000002${String(n).padStart(2, "0")}`,
  access_hash: `-12345678901${String(n).padStart(2, "0")}`,
  phone_e164: null,
  first_name: `Contact${n}`,
  last_name: "Test",
  username: null,
  mutual: false,
  ...over,
});
/** (a) a buyer's phone */
const C_PHONE = contact(1, { phone_e164: "77000000001", first_name: "Aidar", last_name: "Phonematch" });
/** (b) the username in a buyer's messenger field */
const C_USERNAME = contact(2, { phone_e164: "971500000009", first_name: "Omar", last_name: "Usernamematch", username: "AE_Example_Trading" });
/** (c) a CRM customer */
const C_CUSTOMER = contact(3, { phone_e164: "821000000003", first_name: "Kim", last_name: "Customer" });
/** (e) a name candidate: "Test Buyer" in Kazakhstan (+7) like KZ.TEST BUYER */
const C_NAME = contact(4, { phone_e164: "77000000004", first_name: "Test", last_name: "Buyer" });
/** an unmatched personal contact: never written */
const C_PRIVATE = contact(5, { phone_e164: "821099990005", first_name: "Mom", last_name: "Privatecontact", username: "private_person_5" });
/** the same name as the buyer but a Korean number: no candidate (the buyer is in Kazakhstan) */
const C_ELSEWHERE = contact(6, { phone_e164: "821000000006", first_name: "Test", last_name: "Buyer" });
/** (d) dismissed by a person before */
const C_DISMISSED = contact(7, { phone_e164: "821000000007", first_name: "Dismissed", last_name: "Person" });
/** (d) linked by a person before; no longer in the list */
const C_MANUAL = contact(8, { phone_e164: "821000000008", first_name: "Manual", last_name: "Link" });
/** (c) the sender tests' recipient (customer CTG-test0101) as the account's contact list has them */
const RECIPIENT: TgUserContact = { user_id: "7000000101", access_hash: HASH, phone_e164: null, first_name: "Recipient", last_name: null, username: null, mutual: true };
const NO_RELINK = async (): Promise<RelinkReport> => ({ linked: { phone: 0, tg_contact: 0 }, contacts: { phone: 0, username: 0, name: 0 }, ambiguous: 0 });

let db: Db;
let crm: CrmRepository;
let messages: MessageRepository;
let clock: Date;
let logs: string[];
let importId: string;

beforeAll(async () => {
  db = await openTestDb();
  crm = new CrmRepository(db);
  messages = new MessageRepository(db);
});
beforeEach(async () => {
  await resetTestDb(db);
  clock = new Date("2026-10-15T03:00:00Z");
  logs = [];
  importId = (await db.query<{ id: string }>("INSERT INTO crm_erp_imports (source, file_name, status) VALUES ('file', '재고관리대장_원장_마감_20261015.json', 'ok') RETURNING import_id::text AS id")).rows[0]!.id;
  await buyer(KZ, "KZ", "TEST BUYER", ["77000000001"], "+7 700 000 0001");
  await buyer(AE, "AE", "EXAMPLE TRADING", ["971500000001"], "WhatsApp +971 50 000 0001 · Telegram @ae_example_trading");
});
afterAll(async () => db?.close());

async function buyer(code: string, iso: string, name: string, phones: string[], messenger: string | null): Promise<void> {
  await db.query(
    "INSERT INTO crm_erp_buyers (code, iso, name, phone, messenger, phones, aliases, import_id) VALUES ($1, $2, $3, $4, $5, $6::text[], '[]'::jsonb, $7::bigint)",
    [code, iso, name, phones[0] ? `+${phones[0]}` : null, messenger, phones, importId],
  );
}

async function customer(id: string, tgUserId: string): Promise<void> {
  await crm.upsertCustomer({ customer_id: id, name: `Customer ${id}`, channel: "telegram", phone: null, country: null, created_at: "2026-10-01T00:00:00Z" });
  await messages.linkIdentity("tg_user_id", tgUserId, id, "2026-10-01T00:00:00Z");
}

interface DispatchSeed {
  id: string;
  customer?: string;
  recipients?: string[];
  body?: string;
  channel?: string;
  status?: "approved" | "pending_approval";
  state?: "queued" | "sending" | "sent" | "failed";
  next?: string;
  created?: string;
  attempts?: number;
}

async function dispatch(d: DispatchSeed): Promise<void> {
  const created = d.created ?? "2026-10-15T02:00:00Z";
  await crm.recordDispatch({
    dispatch_id: d.id,
    inquiry_id: null,
    channel: d.channel ?? "telegram",
    created_at: created,
    kind: "draft",
    subject: "직접 작성",
    body: d.body ?? BODY,
    recipient_ids: d.recipients ?? [d.customer ?? "CTG-test0101"],
    lot_keys: [],
    items: [],
    currency: null,
    drafted_by: "staff@example.test",
  });
  const approved = (d.status ?? "approved") === "approved";
  await db.query(
    `UPDATE crm_dispatches SET status = $2, decided_by = CASE WHEN $3 THEN 'approver@example.test' END, decided_at = CASE WHEN $3 THEN $4::timestamptz END,
            send_state = $5, next_send_at = $6::timestamptz, send_attempts = $7 WHERE dispatch_id = $1`,
    [d.id, d.status ?? "approved", approved, created, d.state ?? "queued", d.next ?? "2026-10-15T02:30:00Z", d.attempts ?? 0],
  );
}

interface DispatchRowOut {
  send_state: string | null;
  send_attempts: number;
  next_send_at: string | null;
  sent_at: string | null;
  sent_message_id: string | null;
  send_error: string | null;
}

async function row(id: string): Promise<DispatchRowOut> {
  const r = (await db.query<{ send_state: string | null; send_attempts: number; next_send_at: Date | null; sent_at: Date | null; sent_message_id: string | null; send_error: string | null }>(
    "SELECT send_state, send_attempts, next_send_at, sent_at, sent_message_id, send_error FROM crm_dispatches WHERE dispatch_id = $1",
    [id],
  )).rows[0]!;
  return { ...r, next_send_at: r.next_send_at ? new Date(r.next_send_at).toISOString() : null, sent_at: r.sent_at ? new Date(r.sent_at).toISOString() : null };
}

const contactRows = async () =>
  (await db.query<{ user_id: string; match: string | null; in_contacts: boolean; phone_e164: string | null; username: string | null; access_hash: string | null }>(
    "SELECT user_id, match, in_contacts, phone_e164, username, access_hash FROM crm_tg_account_contacts ORDER BY user_id",
  )).rows;

/** Every query and its parameters (to prove a value never reached the database). */
function recording(target: Db, seen: string[]): Db {
  const wrap = (q: Queryable): Queryable => ({
    query: (sql, params) => (seen.push(`${sql} ${JSON.stringify(params ?? [])}`), q.query(sql, params)),
    exec: (sql) => (seen.push(sql), q.exec(sql)),
  });
  return { ...wrap(target), transaction: (fn) => target.transaction((tx) => fn(wrap(tx))), close: () => target.close() };
}

/** What Part C's relinkBuyers does to the contacts, for these tests: phone and username matches, name candidates. */
function fakeRelink(calls: Array<{ now: Date; rows: number }>) {
  return async (q: Queryable, now: Date): Promise<RelinkReport> => {
    const rows = (await q.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_tg_account_contacts")).rows[0]!.n;
    calls.push({ now, rows });
    await q.query(`UPDATE crm_tg_account_contacts c SET match = 'phone', buyer_code = b.code, score = 1 FROM crm_erp_buyers b
                    WHERE c.match IS NULL AND c.phone_e164 = ANY(b.phones)`);
    await q.query("UPDATE crm_tg_account_contacts SET match = 'username', buyer_code = $1, score = 1 WHERE match IS NULL AND lower(username) = 'ae_example_trading'", [AE]);
    await q.query("UPDATE crm_tg_account_contacts SET match = 'name', buyer_code = $1, score = 1 WHERE match IS NULL AND first_name = 'Test' AND last_name = 'Buyer' AND phone_e164 LIKE '7%'", [KZ]);
    return { linked: { phone: 0, tg_contact: 0 }, contacts: { phone: 1, username: 1, name: 1 }, ambiguous: 0 };
  };
}

// ------------------------------------------------------------------ the fake account

class FakeApi implements TgUserApi {
  calls: string[] = [];
  sent: Array<{ userId: string; hash: string; text: string; randomId: string | undefined }> = [];
  me_: TgUserMe = ACCOUNT;
  meError: TgUserError | null = null;
  list: TgUserContact[] = [];
  contactsError: TgUserError | null = null;
  dialogs = new Map<string, string>();
  results: Array<string | null | TgUserError> = [];
  nextId = 100;
  closed = 0;
  logoutError: TgUserError | null = null;

  async me(): Promise<TgUserMe> {
    this.calls.push("me");
    if (this.meError) throw this.meError;
    return this.me_;
  }
  async contacts(): Promise<TgUserContact[]> {
    this.calls.push("contacts");
    if (this.contactsError) throw this.contactsError;
    return this.list;
  }
  async resolveUser(userId: string): Promise<string | null> {
    this.calls.push("resolveUser");
    return this.dialogs.get(userId) ?? null;
  }
  async sendText(userId: string, hash: string, text: string, opts: { randomId?: string } = {}): Promise<string | null> {
    this.calls.push("sendText");
    this.sent.push({ userId, hash, text, randomId: opts.randomId });
    const r = this.results.shift();
    if (r instanceof TgUserError) throw r;
    return r === undefined ? String(this.nextId++) : r;
  }
  async logout(): Promise<void> {
    this.calls.push("logout");
    if (this.logoutError) throw this.logoutError;
  }
  async close(): Promise<void> {
    this.closed += 1;
  }
}

const now = () => clock;
const log = (line: string) => void logs.push(line);
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));
const sender = (api: FakeApi, over: Partial<{ minGapSeconds: number; dailyMax: number }> = {}) =>
  new TgSender(db, api, { minGapSeconds: 3, dailyMax: 100, now, log, sleep: async (ms) => void advance(ms), ...over });
const service = (api: FakeApi, over: Partial<{ sendEnabled: boolean; dailyMax: number; relink: (q: Queryable, n: Date) => Promise<RelinkReport> }> = {}) =>
  new TgUserService(db, api, {
    sendEnabled: over.sendEnabled ?? true,
    contactsIntervalHours: 6,
    minGapSeconds: 3,
    dailyMax: over.dailyMax ?? 100,
    now,
    log,
    sleep: async (ms) => void advance(ms),
    relink: over.relink ?? fakeRelink([]),
  });
/** The test database for the commands, which close what they opened. */
const shared = (): Db => ({ query: (s, p) => db.query(s, p), exec: (s) => db.exec(s), transaction: (fn) => db.transaction(fn), close: async () => {} });

/** The recipient: customer CTG-test0101, Telegram user 7000000101, stored with the account's contacts. */
async function recipient(withContact = true): Promise<void> {
  await customer("CTG-test0101", "7000000101");
  if (withContact) {
    await db.query("INSERT INTO crm_tg_account_contacts (user_id, access_hash, first_name, seen_at) VALUES ('7000000101', $1, 'Recipient', $2)", [HASH, clock.toISOString()]);
  }
}

// ------------------------------------------------------------------ settings

describe("tg-user settings", () => {
  it("reads the credentials, the phone, the session and the service's limits - naming a variable, never its value", () => {
    expect(tgUserCredentialsFromEnv(ENV)).toMatchObject({ apiId: 123456 });
    expect(String(tgUserCredentialsFromEnv(ENV).apiHash)).toBe("[secret]");
    for (const [env, re] of [
      [{}, /^TG_USER_API_ID is not set/],
      [{ ...ENV, TG_USER_API_ID: "12a456" }, /^TG_USER_API_ID must be/],
      [{ ...ENV, TG_USER_API_ID: "99999999999" }, /^TG_USER_API_ID must be/],
      [{ TG_USER_API_ID: API_ID }, /^TG_USER_API_HASH is not set/],
      [{ ...ENV, TG_USER_API_HASH: "0123456789abcdef-not-real" }, /^TG_USER_API_HASH must be/],
    ] as const) {
      let e: unknown;
      try {
        tgUserCredentialsFromEnv(env);
      } catch (err) {
        e = err;
      }
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as Error).message).toMatch(re);
      expect((e as Error).message).not.toContain("0123456789abcdef");
    }
    expect(tgUserPhoneFromEnv({ TG_USER_PHONE: "+82 10-0000-0001" })).toBe("+821000000001");
    for (const p of ["", "821000000001", "+0 10 0000 0001", "+82 10", "+82abc"]) expect(() => tgUserPhoneFromEnv({ TG_USER_PHONE: p })).toThrow(ConfigError);
    expect(tgUserSessionFromEnv({ TG_USER_SESSION: ` ${SESSION}\n` }).reveal()).toBe(SESSION);
    for (const s of ["", "2AAAA", `1${"A".repeat(50)}`, `1${"A".repeat(300)} B`]) {
      const e = (() => {
        try {
          tgUserSessionFromEnv({ TG_USER_SESSION: s });
        } catch (err) {
          return err as Error;
        }
        return null;
      })();
      expect(e, s.slice(0, 10)).toBeInstanceOf(ConfigError);
      if (s.length > 4) expect(e!.message).not.toContain(s.slice(1, 20));
    }
    expect(tgUserServiceConfigFromEnv({})).toEqual({
      sendEnabled: false, contactsIntervalHours: DEFAULT_TG_CONTACTS_INTERVAL_HOURS, minGapSeconds: DEFAULT_TG_SEND_MIN_GAP_SECONDS, dailyMax: DEFAULT_TG_SEND_DAILY_MAX,
    });
    expect([DEFAULT_TG_CONTACTS_INTERVAL_HOURS, DEFAULT_TG_SEND_MIN_GAP_SECONDS, DEFAULT_TG_SEND_DAILY_MAX]).toEqual([6, 3, 100]);
    expect(tgUserServiceConfigFromEnv({ TG_SEND_ENABLED: " TRUE ", TG_CONTACTS_INTERVAL_HOURS: "72", TG_SEND_MIN_GAP_SECONDS: "10", TG_SEND_DAILY_MAX: "1000" }))
      .toEqual({ sendEnabled: true, contactsIntervalHours: 72, minGapSeconds: 10, dailyMax: 1000 });
    expect(tgUserServiceConfigFromEnv({ TG_SEND_ENABLED: "1" }).sendEnabled).toBe(true);
    for (const [k, v] of [["TG_SEND_ENABLED", "yes"], ["TG_CONTACTS_INTERVAL_HOURS", "0"], ["TG_CONTACTS_INTERVAL_HOURS", "73"], ["TG_SEND_DAILY_MAX", "1001"], ["TG_SEND_MIN_GAP_SECONDS", "0"]]) {
      expect(() => tgUserServiceConfigFromEnv({ [k!]: v }), `${k}=${v}`).toThrow(new RegExp(`^${k}`));
    }
  });
});

// ------------------------------------------------------------------ contacts

describe("contacts sync: the storage rules", () => {
  it("writes only buyers' phone / username matches, CRM customers, decisions and name candidates; unmatched personal contacts never reach the database", async () => {
    await customer("CTG-test0003", C_CUSTOMER.user_id);
    await db.query(
      "INSERT INTO crm_tg_account_contacts (user_id, first_name, match, seen_at) VALUES ($1, 'Dismissed', 'dismissed', $3), ($2, 'Manual', 'manual', $3)",
      [C_DISMISSED.user_id, C_MANUAL.user_id, "2026-10-01T00:00:00Z"],
    );
    await db.query("UPDATE crm_tg_account_contacts SET buyer_code = $2 WHERE user_id = $1", [C_MANUAL.user_id, AE]);
    // a phone match of an earlier sync that is no longer in the list
    await db.query("INSERT INTO crm_tg_account_contacts (user_id, phone_e164, match, buyer_code, seen_at) VALUES ('7000000299', '77000000001', 'phone', $1, $2)", [KZ, "2026-10-01T00:00:00Z"]);

    const seen: string[] = [];
    const calls: Array<{ now: Date; rows: number }> = [];
    const list = [C_PHONE, C_USERNAME, C_CUSTOMER, C_NAME, C_PRIVATE, C_ELSEWHERE, C_DISMISSED];
    const r = await syncTgContacts(recording(db, seen), list, clock, fakeRelink(calls));
    expect(r).toMatchObject({ fetched: 7, stored: 5, deleted: 1, dropped: 0, phone: 1, username: 1, customer: 1, decided: 1, name: 1 });
    expect(await contactRows()).toEqual([
      { user_id: C_PHONE.user_id, match: "phone", in_contacts: true, phone_e164: "77000000001", username: null, access_hash: C_PHONE.access_hash },
      { user_id: C_USERNAME.user_id, match: "username", in_contacts: true, phone_e164: "971500000009", username: "AE_Example_Trading", access_hash: C_USERNAME.access_hash },
      { user_id: C_CUSTOMER.user_id, match: null, in_contacts: true, phone_e164: "821000000003", username: null, access_hash: C_CUSTOMER.access_hash },
      { user_id: C_NAME.user_id, match: "name", in_contacts: true, phone_e164: "77000000004", username: null, access_hash: C_NAME.access_hash },
      { user_id: C_DISMISSED.user_id, match: "dismissed", in_contacts: true, phone_e164: "821000000007", username: null, access_hash: C_DISMISSED.access_hash },
      // a person's link stays when the contact leaves the list
      { user_id: C_MANUAL.user_id, match: "manual", in_contacts: false, phone_e164: null, username: null, access_hash: null },
    ]);
    // relinkBuyers ran once, inside the transaction, after the kept contacts were written
    expect(calls).toEqual([{ now: clock, rows: 6 }]);
    // the unmatched contacts' values were never part of any statement
    for (const v of [C_PRIVATE.user_id, "821099990005", "Privatecontact", "private_person_5", C_ELSEWHERE.user_id, "821000000006", C_PRIVATE.access_hash!, C_ELSEWHERE.access_hash!]) {
      expect(seen.join("\n"), v).not.toContain(v);
    }
    expect(await storedContactCounts(db)).toEqual({ stored: 6, phone: 1, username: 1, customer: 1, name_candidates: 1, manual: 1, dismissed: 1 });

    // the buyer's number changed in the ERP: the phone match no longer qualifies and goes; decisions and customers stay
    await db.query("UPDATE crm_erp_buyers SET phones = '{}' WHERE code = $1", [KZ]);
    const r2 = await syncTgContacts(db, list, clock, fakeRelink(calls));
    expect(r2).toMatchObject({ stored: 4, deleted: 1, phone: 0 });
    expect((await contactRows()).map((c) => c.user_id)).toEqual([C_USERNAME, C_CUSTOMER, C_NAME, C_DISMISSED, C_MANUAL].map((c) => c.user_id));
  });

  it("drops again a name-only contact the linking rule did not keep as a candidate; with buyers/link.ts it is one", async () => {
    const r = await syncTgContacts(db, [C_NAME, C_PHONE], clock, NO_RELINK);
    expect(r).toMatchObject({ stored: 2, name: 1, dropped: 1 });
    expect((await contactRows()).map((c) => c.user_id)).toEqual([C_PHONE.user_id]);
    // the real relink (Part C): the phone match and the name candidate
    expect(await syncTgContacts(db, [C_NAME, C_PHONE], clock)).toMatchObject({ stored: 2, name: 1, dropped: 0 });
    expect((await contactRows()).map((c) => [c.user_id, c.match])).toEqual([[C_PHONE.user_id, "phone"], [C_NAME.user_id, "name"]]);
    // nothing stored at all: no contact, no candidate
    await expect(syncTgContacts(db, [C_PRIVATE, C_ELSEWHERE], clock, relinkBuyers)).resolves.toMatchObject({ fetched: 2, stored: 0, deleted: 2 });
    expect(await contactRows()).toEqual([]);
  });

  it("cleans what it stores: ids, hashes, numbers, usernames and long names", async () => {
    await customer("CTG-test0003", C_CUSTOMER.user_id);
    await syncTgContacts(db, [
      { ...C_CUSTOMER, access_hash: "not-a-hash", phone_e164: "+82 10", username: "bad name!", first_name: "가".repeat(300), last_name: "\u0007" },
      { ...C_PHONE, user_id: "-100" },
    ], clock, relinkBuyers);
    const rows = (await db.query<{ user_id: string; access_hash: string | null; phone_e164: string | null; username: string | null; first_name: string; last_name: string | null }>(
      "SELECT user_id, access_hash, phone_e164, username, first_name, last_name FROM crm_tg_account_contacts",
    )).rows;
    expect(rows).toEqual([{ user_id: C_CUSTOMER.user_id, access_hash: null, phone_e164: null, username: null, first_name: "가".repeat(128), last_name: null }]);
  });
});

// ------------------------------------------------------------------ the sender

describe("sender", () => {
  it("sends the exact approved body to the user peer, once, and records sent · sent_at · sent_message_id", async () => {
    await recipient();
    await dispatch({ id: "draft-req0001" });
    // never: not approved yet, another channel, not due yet
    await dispatch({ id: "draft-req0002", status: "pending_approval" });
    await dispatch({ id: "draft-req0003", channel: "whatsapp" });
    await dispatch({ id: "draft-req0004", next: "2026-10-15T04:00:00Z" });
    const api = new FakeApi();
    const r = await sender(api).run(ACCOUNT.user_id);
    expect(r).toMatchObject({ sent: 1, failed: 0, requeued: 0, stopped: null });
    expect(api.sent).toEqual([{ userId: "7000000101", hash: HASH, text: BODY, randomId: stableLong("draft-req0001") }]);
    expect(await row("draft-req0001")).toEqual({
      send_state: "sent", send_attempts: 1, next_send_at: clock.toISOString(), sent_at: clock.toISOString(), sent_message_id: "100", send_error: null,
    });
    for (const id of ["draft-req0002", "draft-req0003", "draft-req0004"]) expect((await row(id)).send_state).toBe("queued");
    // nothing due: nothing sent again
    expect(await sender(api).run(ACCOUNT.user_id)).toMatchObject({ sent: 0 });
    expect(api.sent).toHaveLength(1);
    expect(stableLong("draft-req0001")).toBe(stableLong("draft-req0001"));
    expect(stableLong("draft-req0001")).not.toBe(stableLong("draft-req0002"));
    expect(logs).toEqual(["tg-user dispatch=draft-req0001 sent attempt=1"]);
  });

  it("finds the access hash among the dialogs when the contact is not stored; fails when the user is nowhere or has no Telegram id", async () => {
    await recipient(false);
    await customer("CTG-test0102", "7000000102");
    await crm.upsertCustomer({ customer_id: "CWA-test0103", name: "WhatsApp Only", channel: "whatsapp", phone: "+971500000003", country: null, created_at: "2026-10-01T00:00:00Z" });
    await dispatch({ id: "d-1", customer: "CTG-test0101" });
    await dispatch({ id: "d-2", customer: "CTG-test0102", next: "2026-10-15T02:31:00Z" });
    await dispatch({ id: "d-3", customer: "CWA-test0103", next: "2026-10-15T02:32:00Z" });
    await dispatch({ id: "d-4", recipients: ["CTG-test0101", "CTG-test0102"], next: "2026-10-15T02:33:00Z" });
    await dispatch({ id: "d-5", body: "   ", next: "2026-10-15T02:34:00Z" });
    await dispatch({ id: "d-6", body: "x".repeat(4097), next: "2026-10-15T02:35:00Z" });
    const api = new FakeApi();
    api.dialogs.set("7000000101", HASH);
    const r = await sender(api).run(ACCOUNT.user_id);
    expect(r).toMatchObject({ sent: 1, failed: 5 });
    expect(api.sent.map((s) => [s.userId, s.hash])).toEqual([["7000000101", HASH]]);
    expect((await row("d-2")).send_error).toBe("회사 계정의 연락처 · 최근 대화 200개에서 받는 사람을 찾지 못했습니다 — Telegram 에서 먼저 대화를 여세요");
    expect((await row("d-3")).send_error).toBe("이 고객에게는 Telegram 사용자 ID 가 없습니다");
    expect((await row("d-4")).send_error).toMatch(/^받는 사람이 한 명이 아닙니다/);
    expect((await row("d-5")).send_error).toBe("보낼 본문이 비어 있습니다");
    expect((await row("d-6")).send_error).toMatch(/4096자/);
    for (const id of ["d-2", "d-3", "d-4", "d-5", "d-6"]) expect((await row(id)).send_state).toBe("failed");
  });

  it("backs off on NETWORK (30 s, 2 min, 10 min, 1 h) and fails after 8 attempts", async () => {
    await recipient();
    await dispatch({ id: "d-net" });
    const api = new FakeApi();
    const s = sender(api);
    for (let attempt = 1; attempt <= TG_SEND_MAX_ATTEMPTS; attempt += 1) {
      api.results.push(new TgUserError("NETWORK", "Telegram 에 닿지 못했습니다(보내기 · Error · ECONNRESET)"));
      expect(await s.run(ACCOUNT.user_id), `attempt ${attempt}`).toMatchObject(attempt < TG_SEND_MAX_ATTEMPTS ? { requeued: 1 } : { failed: 1 });
      const r = await row("d-net");
      expect(r.send_attempts).toBe(attempt);
      if (attempt === TG_SEND_MAX_ATTEMPTS) {
        expect(r).toMatchObject({ send_state: "failed", send_error: "Telegram 에 8번 닿지 못해 그만뒀습니다" });
        break;
      }
      const wait = TG_SEND_BACKOFF_SECONDS[Math.min(attempt, 4) - 1]!;
      expect(r.send_state).toBe("queued");
      expect(Date.parse(r.next_send_at!) - clock.getTime()).toBe(wait * 1000);
      // not due before its time
      expect(await s.run(ACCOUNT.user_id)).toMatchObject({ sent: 0, requeued: 0 });
      advance(wait * 1000);
    }
    expect(TG_SEND_BACKOFF_SECONDS).toEqual([30, 120, 600, 3600]);
    expect(api.sent).toHaveLength(8);
  });

  it("FLOOD waits Telegram's seconds - that dispatch and the whole sender; PRIVACY and INPUT fail at once; RANDOM_ID_DUPLICATE means it went out", async () => {
    await recipient();
    await dispatch({ id: "d-flood" });
    await dispatch({ id: "d-next", next: "2026-10-15T02:31:00Z" });
    const api = new FakeApi();
    const s = sender(api);
    api.results.push(new TgUserError("FLOOD", "wait", { seconds: 42, rpc: "FLOOD_WAIT" }));
    expect(await s.run(ACCOUNT.user_id)).toMatchObject({ requeued: 1, stopped: "flood" });
    expect(await row("d-flood")).toMatchObject({ send_state: "queued", send_attempts: 1, send_error: "Telegram 이 보내기를 42초 막았습니다(FLOOD_WAIT)" });
    expect(Date.parse((await row("d-flood")).next_send_at!) - clock.getTime()).toBe(42_000);
    expect((await row("d-next")).send_state).toBe("queued");
    advance(42_000);
    api.results.push(new TgUserError("PRIVACY", "x", { rpc: "USER_PRIVACY_RESTRICTED" }), new TgUserError("INPUT", "x", { rpc: "RANDOM_ID_DUPLICATE" }));
    expect(await s.run(ACCOUNT.user_id)).toMatchObject({ sent: 1, failed: 1 });
    // ordered by next_send_at: d-next was due first
    expect(await row("d-next")).toMatchObject({ send_state: "failed", send_error: "받는 사람의 개인정보 설정 · 차단으로 보낼 수 없습니다(USER_PRIVACY_RESTRICTED)" });
    expect(await row("d-flood")).toMatchObject({ send_state: "sent", sent_message_id: null, send_error: null, send_attempts: 2 });
    await dispatch({ id: "d-input", next: clock.toISOString() });
    api.results.push(new TgUserError("INPUT", "x", { rpc: "PEER_ID_INVALID" }));
    expect(await s.run(ACCOUNT.user_id)).toMatchObject({ failed: 1 });
    expect(await row("d-input")).toMatchObject({ send_state: "failed", send_error: "Telegram 이 거절했습니다(PEER_ID_INVALID)" });
    // the same random id every time: Telegram can tell a repeat
    expect(new Set(api.sent.filter((x) => x.text === BODY).map((x) => x.randomId)).size).toBe(3);
    expect(api.sent.filter((x) => x.randomId === stableLong("d-flood"))).toHaveLength(2);
  });

  it("keeps at least the gap between sends and at most TG_SEND_DAILY_MAX a KST day", async () => {
    await recipient();
    // 23:58 KST
    clock = new Date("2026-10-15T14:58:00Z");
    for (const [i, id] of ["d-a", "d-b", "d-c"].entries()) await dispatch({ id, next: `2026-10-15T14:5${i}:00Z` });
    const api = new FakeApi();
    const waits: number[] = [];
    const s = new TgSender(db, api, { minGapSeconds: 3, dailyMax: 2, now, log, sleep: async (ms) => (waits.push(ms), void advance(ms)) });
    expect(await s.run(ACCOUNT.user_id)).toMatchObject({ sent: 2, stopped: "daily_max" });
    expect(waits).toEqual([3000]);
    expect(await s.sentToday()).toBe(2);
    expect((await row("d-c")).send_state).toBe("queued");
    advance(30_000);
    expect(await s.run(ACCOUNT.user_id)).toMatchObject({ sent: 0, stopped: "daily_max" });
    // 00:00 KST: a new day
    clock = new Date("2026-10-15T15:00:00Z");
    expect(kstDayStartOf(clock)).toBe("2026-10-15T15:00:00.000Z");
    expect(await s.run(ACCOUNT.user_id)).toMatchObject({ sent: 1, stopped: null });
    expect(api.sent.map((x) => x.text)).toEqual([BODY, BODY, BODY]);
  });

  it("a stop (SIGTERM) ends the pass's sends between two messages", async () => {
    await recipient();
    for (const [i, id] of ["s-1", "s-2", "s-3"].entries()) await dispatch({ id, next: `2026-10-15T02:3${i}:00Z` });
    const api = new FakeApi();
    let stopping = false;
    const s = new TgSender(db, api, { minGapSeconds: 3, dailyMax: 100, now, log, sleep: async (ms) => ((stopping = true), void advance(ms)), stopping: () => stopping });
    expect(await s.run(ACCOUNT.user_id)).toMatchObject({ sent: 1 });
    expect([(await row("s-2")).send_state, (await row("s-3")).send_state]).toEqual(["queued", "queued"]);
  });

  it("PEER_FLOOD stops every send for 24 hours (kept across a restart); AUTH stops until the service starts again; neither counts the attempt", async () => {
    await recipient();
    await dispatch({ id: "d-pf" });
    const api = new FakeApi();
    api.list = [RECIPIENT];
    let svc = service(api);
    await svc.runOnce();
    expect(api.sent).toHaveLength(1);
    await dispatch({ id: "d-pf2", next: clock.toISOString() });
    api.results.push(new TgUserError("PEER_FLOOD", "x", { rpc: "PEER_FLOOD" }));
    advance(31_000);
    await svc.runOnce();
    expect(await row("d-pf2")).toMatchObject({ send_state: "queued", send_attempts: 0 });
    const status = (await readTgAccountStatus(db))!;
    expect(status.stopped_until).toBe(new Date(clock.getTime() + 24 * 3_600_000).toISOString());
    expect(status.error).toMatch(/PEER_FLOOD/);
    // a restart reads the stop back
    svc = service(api);
    advance(3_600_000);
    await svc.runOnce();
    expect(api.sent).toHaveLength(2);
    advance(23 * 3_600_000);
    await svc.runOnce();
    expect(api.sent).toHaveLength(3);
    expect((await row("d-pf2")).send_state).toBe("sent");

    // AUTH: queued, attempt not counted, the sender and every Telegram call stop until a restart
    await dispatch({ id: "d-auth", next: clock.toISOString() });
    api.results.push(new TgUserError("AUTH", "x", { rpc: "SESSION_REVOKED" }));
    advance(60_000);
    await svc.runOnce();
    expect(await row("d-auth")).toMatchObject({ send_state: "queued", send_attempts: 0 });
    expect(svc.stopped).toBe(true);
    const calls = api.calls.length;
    advance(15 * 60_000);
    await svc.runOnce();
    expect(api.calls).toHaveLength(calls);
    const s = (await readTgAccountStatus(db))!;
    expect(s).toMatchObject({ connected: false, error: "세션이 끝났습니다(SESSION_REVOKED) — 다시 로그인: sudo g9crm cred set tg-user" });
    // started again with a new session: it goes out
    await service(api).runOnce();
    expect((await row("d-auth")).send_state).toBe("sent");
  });

  it("puts a claim left in `sending` back in line; refuses a recipient who withdrew consent after the dispatch was made", async () => {
    await recipient();
    await dispatch({ id: "d-stale", state: "sending", next: "2026-10-15T02:50:00Z", attempts: 1 });
    await dispatch({ id: "d-fresh", state: "sending", next: "2026-10-15T02:58:00Z", attempts: 1 });
    await dispatch({ id: "d-stop", next: "2026-10-15T02:40:00Z" });
    await messages.addConsent({ customer_id: "CTG-test0101", channel: "telegram", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: "m-1", recorded_by: "tg-worker", at: "2026-10-15T02:45:00Z" });
    const api = new FakeApi();
    api.results.push(new TgUserError("INPUT", "x", { rpc: "RANDOM_ID_DUPLICATE" }));
    const r = await sender(api).run(ACCOUNT.user_id);
    expect(r).toMatchObject({ recovered: 1, failed: 2 });
    // d-stale: put back, then refused like d-stop (the opt-out came after both were made)
    expect(await row("d-stop")).toMatchObject({ send_state: "failed", send_error: "받는 사람이 수신을 거부했습니다(승인 뒤) — 보내지 않았습니다" });
    expect((await row("d-stale")).send_state).toBe("failed");
    // younger than 5 minutes: still in flight
    expect((await row("d-fresh")).send_state).toBe("sending");
    expect(api.sent).toEqual([]);
  });

  it("marks an echo the Business bot already logged as the CRM's message", async () => {
    await recipient();
    await dispatch({ id: "d-echo" });
    await messages.insertMessage({
      channel: "telegram", external_id: `b:${ACCOUNT.user_id}:7000000101:100`, direction: "echo", source: "live", customer_id: "CTG-test0101", type: "text",
      sent_at: clock.toISOString(), text: BODY, state: "done", data: { business: true },
    });
    await sender(new FakeApi()).run(ACCOUNT.user_id);
    const m = await messages.getMessageByExternalId("telegram", `b:${ACCOUNT.user_id}:7000000101:100`);
    expect(m).toMatchObject({ dispatch_id: "d-echo", data: { business: true, dispatch_id: "d-echo", origin: "crm" } });
  });
});

// ------------------------------------------------------------------ the service and its status

describe("tg-user service", () => {
  it("checks the account, reads the contacts at start, sends, and writes the status row (at most once in 30 s while unchanged)", async () => {
    await customer("CTG-test0003", C_CUSTOMER.user_id);
    await recipient();
    await dispatch({ id: "d-svc" });
    const api = new FakeApi();
    api.list = [C_PHONE, C_CUSTOMER, C_PRIVATE, RECIPIENT];
    const calls: Array<{ now: Date; rows: number }> = [];
    const svc = service(api, { relink: fakeRelink(calls) });
    const r = await svc.runOnce();
    expect(r).toMatchObject({ connected: true, contacts: { fetched: 4, stored: 3 }, send: { sent: 1 }, status_written: true, error: null });
    expect(calls).toHaveLength(1);
    const s = (await readTgAccountStatus(db))!;
    expect(s).toEqual({
      connected: true,
      account: { first_name: "G9 Test", username: "g9_motors_test", user_id_last4: "0001" },
      contacts_synced_at: clock.toISOString(),
      contacts: { stored: 3, phone: 1, username: 0, customer: 2, name_candidates: 0, manual: 0, dismissed: 0 },
      send_enabled: true,
      sent_today: 1,
      queued: 0,
      failed_24h: 0,
      stopped_until: null,
      error: null,
      at: clock.toISOString(),
    });
    // unchanged within 30 s: not written; the contacts are not read again before their interval
    advance(5_000);
    expect(await svc.runOnce()).toMatchObject({ contacts: null, status_written: false });
    advance(30_000);
    expect(await svc.runOnce()).toMatchObject({ status_written: true });
    expect(api.calls.filter((c) => c === "contacts")).toHaveLength(1);
    expect(api.calls.filter((c) => c === "me")).toHaveLength(1);
    // the account again after 10 minutes, the contacts after 6 hours
    advance(10 * 60_000);
    await svc.runOnce();
    expect(api.calls.filter((c) => c === "me")).toHaveLength(2);
    advance(6 * 3_600_000);
    await svc.runOnce();
    expect(api.calls.filter((c) => c === "contacts")).toHaveLength(2);
  });

  it("reads the contacts at once when tg-contacts-sync asked, and clears the request; sending off sends nothing", async () => {
    await recipient();
    await dispatch({ id: "d-off" });
    const api = new FakeApi();
    const svc = service(api, { sendEnabled: false });
    await svc.runOnce();
    expect(api.calls.filter((c) => c === "contacts")).toHaveLength(1);
    expect(api.sent).toEqual([]);
    const out: string[] = [];
    expect(await tgUserCommand("tg-contacts-sync", {}, {}, { openDb: async () => shared(), out: (l) => out.push(l), now })).toBe(0);
    expect(out).toEqual(["연락처 다시 읽기를 요청했습니다 — 실행 중인 g9-crm-tg-user 가 몇 초 안에 읽습니다(확인: sudo g9crm tg user)"]);
    expect((await readTgAccountStatus(db))!.sync_requested).toBe(clock.toISOString());
    // a status write in between keeps the request
    advance(31_000);
    await db.query("UPDATE crm_tg_account_status SET data = data || '{\"sync_requested\": \"later\"}'::jsonb");
    advance(1_000);
    await svc.runOnce();
    expect(api.calls.filter((c) => c === "contacts")).toHaveLength(2);
    expect((await readTgAccountStatus(db))!).not.toHaveProperty("sync_requested");
    expect(api.sent).toEqual([]);
    expect((await readTgAccountStatus(db))!).toMatchObject({ send_enabled: false, queued: 1 });
  });

  it("reads the contacts again after a newer ERP import; after a failure nothing is tried before its time, a request waits", async () => {
    const api = new FakeApi();
    const svc = service(api, { sendEnabled: false });
    const reads = () => api.calls.filter((c) => c === "contacts").length;
    await svc.runOnce();
    advance(10_000);
    await svc.runOnce();
    expect(reads()).toBe(1);
    // a failed import changes no buyers; a successful one does
    await db.query("INSERT INTO crm_erp_imports (source, file_name, status, error) VALUES ('drive', '재고관리대장_원장_마감_20261016.json', 'failed', '형식이 다릅니다')");
    advance(5_000);
    await svc.runOnce();
    expect(reads()).toBe(1);
    await db.query("INSERT INTO crm_erp_imports (source, file_name, status) VALUES ('drive', '재고관리대장_원장_마감_20261016.json', 'ok')");
    advance(5_000);
    await svc.runOnce();
    expect(reads()).toBe(2);
    expect(logs.filter((l) => l.endsWith("(new ERP import)"))).toHaveLength(1);
    advance(5_000);
    await svc.runOnce();
    expect(reads()).toBe(2);

    const ask = () => tgUserCommand("tg-contacts-sync", {}, {}, { openDb: async () => shared(), out: () => {}, now });
    api.contactsError = new TgUserError("FLOOD", "x", { seconds: 120, rpc: "FLOOD_WAIT" });
    await ask();
    advance(5_000);
    await svc.runOnce();
    expect(reads()).toBe(3);
    expect(logs.at(-1)).toBe("tg-user contacts failed error=FLOOD:FLOOD_WAIT retry_in=120s");
    expect((await readTgAccountStatus(db))!.error).toBe("연락처를 읽지 못했습니다(FLOOD:FLOOD_WAIT)");
    await ask();
    advance(60_000);
    await svc.runOnce();
    expect(reads()).toBe(3);
    expect((await readTgAccountStatus(db))!.sync_requested).toBeDefined();
    api.contactsError = null;
    advance(61_000);
    await svc.runOnce();
    expect(reads()).toBe(4);
    expect((await readTgAccountStatus(db))!).not.toHaveProperty("sync_requested");
    expect((await readTgAccountStatus(db))!.error).toBeNull();
  });

  it("an ended session stops everything and says 다시 로그인; no connection is tried again with a backoff", async () => {
    const api = new FakeApi();
    api.meError = new TgUserError("AUTH", "x", { rpc: "AUTH_KEY_UNREGISTERED" });
    const svc = service(api);
    expect(await svc.runOnce()).toMatchObject({ connected: false, contacts: null, send: null, error: "세션이 끝났습니다(AUTH_KEY_UNREGISTERED) — 다시 로그인: sudo g9crm cred set tg-user" });
    expect(api.calls).toEqual(["me"]);

    const down = new FakeApi();
    down.meError = new TgUserError("NETWORK", "Telegram 에 닿지 못했습니다(계정 확인 · Error · ECONNREFUSED)");
    const svc2 = service(down);
    expect(await svc2.runOnce()).toMatchObject({ connected: false, error: "Telegram 에 연결하지 못했습니다(NETWORK) — 30초 뒤 다시" });
    advance(10_000);
    await svc2.runOnce();
    expect(down.calls).toEqual(["me"]);
    advance(25_000);
    down.meError = null;
    expect(await svc2.runOnce()).toMatchObject({ connected: true, error: null });
  });
});

// ------------------------------------------------------------------ the commands

describe("tg-user commands", () => {
  const run = async (command: TgUserCommand, values: TgUserCliValues = {}, env: Record<string, string> = ENV, over: Partial<TgUserCliDeps> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    let opened = 0;
    const code = await tgUserCommand(command, values, env, {
      openDb: async () => (opened++, shared()),
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      now,
      log,
      ...over,
    });
    return { code, out, err, opened };
  };

  it("tg-user-status: no row yet, the full lines and --brief (at most three)", async () => {
    expect((await run("tg-user-status")).out).toEqual(["기록 없음 — g9-crm-tg-user 가 아직 돌지 않았습니다(먼저 sudo g9crm cred set tg-user)"]);
    await recipient();
    await dispatch({ id: "d-st" });
    const api = new FakeApi();
    api.list = [C_PHONE, RECIPIENT];
    await service(api).runOnce();
    const full = await run("tg-user-status");
    expect(full.code).toBe(0);
    expect(full.out).toEqual([
      "[Telegram 계정(MTProto)] 연결됨 · G9 Test @g9_motors_test · 사용자 ID …0001",
      "연락처 저장 2 (전화 1 · 사용자 이름 0 · 고객 1 · 이름 후보 0 · 직접 연결 0 · 아님 0) · 동기화 2026-10-15 12:00 KST",
      "발송 켜짐 · 오늘 보냄 1 · 보낼 차례 0 · 실패(24시간) 0",
      "상태 기록 2026-10-15 12:00 KST",
    ]);
    const brief = await run("tg-user-status", { brief: true });
    expect(brief.out).toEqual([
      "연결됨 · G9 Test @g9_motors_test · 사용자 ID …0001 · 연락처 저장 2 (전화 1 · 사용자 이름 0 · 고객 1 · 이름 후보 0 · 직접 연결 0 · 아님 0) · 동기화 2026-10-15 12:00 KST",
      "발송 켜짐 · 오늘 보냄 1 · 보낼 차례 0 · 실패(24시간) 0",
    ]);
    // the service stopped writing: said
    advance(10 * 60_000);
    expect((await run("tg-user-status", { brief: true })).out.at(-1)).toBe("!! 상태가 2026-10-15 12:00 KST 뒤로 갱신되지 않았습니다 — 서비스가 멈췄을 수 있습니다: sudo g9crm log tg-user");
    expect(formatTgAccountStatus({ at: clock.toISOString(), connected: false, send_enabled: false, queued: 2, error: "세션이 끝났습니다" }, clock)).toEqual([
      "[Telegram 계정(MTProto)] 연결 안 됨 · 계정 모름",
      "연락처 아직 안 읽음 · 동기화 없음",
      "발송 꺼짐(sudo g9crm tg send on) · 보낼 차례 2",
      "오류: 세션이 끝났습니다",
      "상태 기록 2026-10-15 12:10 KST",
    ]);
  });

  it("tg-user --once: one JSON line; variables are checked before the database; the client is closed", async () => {
    const api = new FakeApi();
    const r = await run("tg-user", { once: true }, { ...ENV, TG_SEND_ENABLED: "true" }, { openApi: () => api });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out[0]!)).toMatchObject({ connected: true, status_written: true, send: { sent: 0 } });
    expect(api.closed).toBe(1);
    for (const env of [{ ...ENV, TG_SEND_ENABLED: "maybe" }, { TG_USER_API_ID: API_ID, TG_USER_API_HASH: API_HASH }, { ...ENV, TG_USER_SESSION: "nope" }]) {
      let opened = 0;
      await expect(tgUserCommand("tg-user", { once: true }, env, { openDb: async () => (opened++, shared()), openApi: () => api, out: () => {} })).rejects.toBeInstanceOf(ConfigError);
      expect(opened).toBe(0);
    }
    const ended = new FakeApi();
    ended.meError = new TgUserError("AUTH", "x", { rpc: "SESSION_REVOKED" });
    expect((await run("tg-user", { once: true }, ENV, { openApi: () => ended })).code).toBe(1);
    // the loop stops on the signal and closes the client
    const stop = new AbortController();
    const looping = new FakeApi();
    const loop = run("tg-user", { interval: "1" }, ENV, { openApi: () => looping, signal: stop.signal });
    await new Promise((r) => setTimeout(r, 50));
    stop.abort();
    expect((await loop).code).toBe(0);
    expect(looping.closed).toBe(1);
    expect(logs).toContain("tg-user: every 1 s; contacts every 6 h; sending off (TG_SEND_ENABLED=false) (Ctrl+C to stop)");
  });

  it("tg-user-whoami and tg-user-logout: the account line; an ended session; Telegram unreachable", async () => {
    const api = new FakeApi();
    const who = await run("tg-user-whoami", {}, ENV, { openApi: () => api });
    expect(who).toMatchObject({ code: 0, out: ["계정: G9 Test @g9_motors_test · 사용자 ID …0001"], opened: 0 });
    expect(api.closed).toBe(1);
    api.meError = new TgUserError("AUTH", "x", { rpc: "AUTH_KEY_UNREGISTERED" });
    expect(await run("tg-user-whoami", {}, ENV, { openApi: () => api })).toMatchObject({
      code: 1, err: ["계정을 확인하지 못했습니다: 세션이 끝났습니다(AUTH_KEY_UNREGISTERED) — 다시 로그인: sudo g9crm cred set tg-user"],
    });
    expect(await run("tg-user-logout", {}, ENV, { openApi: () => new FakeApi() })).toMatchObject({ code: 0, out: ["로그아웃했습니다(이 VM 의 세션 종료)"], opened: 0 });
    const gone = new FakeApi();
    gone.logoutError = new TgUserError("AUTH", "x", { rpc: "AUTH_KEY_UNREGISTERED" });
    expect(await run("tg-user-logout", {}, ENV, { openApi: () => gone })).toMatchObject({ code: 0, out: ["세션이 이미 끝나 있습니다(AUTH_KEY_UNREGISTERED) — 로그아웃할 것이 없습니다"] });
    const down = new FakeApi();
    down.logoutError = new TgUserError("NETWORK", "Telegram 응답 없음(로그아웃 · 60초)");
    const r = await run("tg-user-logout", {}, ENV, { openApi: () => down });
    expect(r.code).toBe(1);
    expect(r.err[0]).toBe(
      "로그아웃하지 못했습니다: Telegram 응답 없음(로그아웃 · 60초) — VM 에서 Telegram 으로 나가는 연결을 확인하세요 — 세션이 남아 있으면 휴대폰 앱 › 설정 › 기기 에서 'G9 CRM (VM)' 을 끊으세요",
    );
    expect(down.closed).toBe(1);
    await expect(run("tg-user-whoami", {}, { TG_USER_API_ID: API_ID, TG_USER_API_HASH: API_HASH })).rejects.toThrow(/^TG_USER_SESSION is not set/);
  });

  it("main(): bad input is exit 2 before anything is opened", async () => {
    const lines: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
    try {
      expect(await main(["tg-user-whoami"], {})).toBe(2);
      expect(await main(["tg-user-login"], ENV)).toBe(2);
      expect(await main(["tg-user-login", "--result-fd", "2"], ENV)).toBe(2);
      expect(await main(["tg-user", "--once"], { ...ENV, TG_SEND_ENABLED: "yes" })).toBe(2);
    } finally {
      console.error = orig;
    }
    expect(lines).toEqual([
      "crm: TG_USER_API_ID is not set (my.telegram.org › API development tools of the company account)",
      "crm: --result-fd 는 3 이상의 정수입니다(세션을 받을 파일 디스크립터 — sudo g9crm cred set tg-user 가 붙임)",
      "crm: --result-fd 는 3 이상의 정수입니다(세션을 받을 파일 디스크립터 — sudo g9crm cred set tg-user 가 붙임)",
      "crm: TG_SEND_ENABLED must be true or false (1 or 0)",
    ]);
  });
});

// ------------------------------------------------------------------ login

class FakeLogin implements TgUserLoginApi {
  steps: string[] = [];
  via: TgCodeVia = "app";
  sendError: TgUserError | null = null;
  codes: Array<TgUserMe | "password" | TgUserError> = [];
  passwords: Array<TgUserMe | TgUserError> = [];
  closed = 0;
  async sendCode(): Promise<TgCodeVia> {
    this.steps.push("sendCode");
    if (this.sendError) throw this.sendError;
    return this.via;
  }
  async signIn(code: string): Promise<TgUserMe | "password"> {
    this.steps.push(`signIn ${code}`);
    const r = this.codes.shift() ?? ACCOUNT;
    if (r instanceof TgUserError) throw r;
    return r;
  }
  async checkPassword(password: string): Promise<TgUserMe> {
    this.steps.push(`checkPassword ${password.length}`);
    const r = this.passwords.shift() ?? ACCOUNT;
    if (r instanceof TgUserError) throw r;
    return r;
  }
  session(): string {
    return SESSION;
  }
  async logout(): Promise<void> {
    this.steps.push("logout");
  }
  async close(): Promise<void> {
    this.closed += 1;
  }
}

class FakePrompter implements Prompter {
  asked: string[] = [];
  constructor(private readonly answers: Array<string | null>) {}
  async ask(prompt: string): Promise<string | null> {
    this.asked.push(prompt);
    return this.answers.length ? this.answers.shift()! : null;
  }
  async askHidden(prompt: string): Promise<string | null> {
    this.asked.push(`hidden ${prompt}`);
    return this.answers.length ? this.answers.shift()! : null;
  }
}

describe("tg-user-login", () => {
  const login = async (api: FakeLogin, answers: Array<string | null>, handOver?: (s: string) => void) => {
    const out: string[] = [];
    const err: string[] = [];
    const given: string[] = [];
    const prompter = new FakePrompter(answers);
    const code = await runTgUserLogin(api, prompter, { out: (l) => out.push(l), err: (l) => err.push(l) }, handOver ?? ((s) => void given.push(s)));
    return { code, out, err, given, asked: prompter.asked };
  };

  it("code → session to the result descriptor only, the account line to stdout", async () => {
    const api = new FakeLogin();
    const r = await login(api, ["12 345"]);
    expect(r).toMatchObject({ code: 0, out: ["계정: G9 Test @g9_motors_test · 사용자 ID …0001"], given: [SESSION], asked: [CODE_PROMPT] });
    expect(r.err).toEqual(["로그인 코드를 보냈습니다 — 회사 계정으로 로그인된 Telegram 앱(휴대폰 · PC)의 'Telegram' 대화에서 확인하세요"]);
    expect(api.steps).toEqual(["sendCode", "signIn 12345"]);
    expect(api.closed).toBe(1);
    expect(CODE_PROMPT).toBe("Telegram 앱으로 온 로그인 코드:");
    expect(PASSWORD_PROMPT).toBe("2단계 인증 비밀번호(화면에 안 보임):");
  });

  it("2-step verification: the hidden prompt; a wrong code or password may be typed again (three tries)", async () => {
    const api = new FakeLogin();
    api.codes = [new TgUserError("INPUT", "x", { rpc: "PHONE_CODE_INVALID" }), "password"];
    api.passwords = [new TgUserError("INPUT", "x", { rpc: "PASSWORD_HASH_INVALID" })];
    const r = await login(api, ["abc", "11111", "22222", "wrong-password-not-real", "right-password-not-real"]);
    expect(r.code).toBe(0);
    expect(r.asked).toEqual([CODE_PROMPT, CODE_PROMPT, CODE_PROMPT, `hidden ${PASSWORD_PROMPT}`, `hidden ${PASSWORD_PROMPT}`]);
    expect(r.err.slice(1)).toEqual(["코드는 숫자입니다 — 다시 입력하세요(남은 2번)", "코드가 틀림 — 다시 입력하세요(남은 1번)", "비밀번호 틀림 — 다시 입력하세요(남은 2번)"]);
    expect(api.steps).toEqual(["sendCode", "signIn 11111", "signIn 22222", "checkPassword 23", "checkPassword 23"]);
    for (const s of [...r.out, ...r.err]) for (const secret of ["password-not-real", SESSION, "11111", "22222"]) expect(s).not.toContain(secret);
  });

  it("Telegram's refusals in Korean (exit 1); no code typed (exit 2); a session that cannot be handed over is logged out", async () => {
    const cases: Array<[Partial<FakeLogin>, Array<string | null>, number, string]> = [
      [{ codes: [1, 2, 3].map(() => new TgUserError("INPUT", "x", { rpc: "PHONE_CODE_INVALID" })) }, ["11111", "22222", "33333"], 1, "로그인하지 못했습니다: 코드가 틀림"],
      [{ codes: [new TgUserError("INPUT", "x", { rpc: "PHONE_CODE_EXPIRED" })] }, ["11111"], 1, "로그인하지 못했습니다: 코드가 만료됨 — 다시 실행해 새 코드를 받으세요"],
      [{ codes: ["password"], passwords: [1, 2, 3].map(() => new TgUserError("INPUT", "x", { rpc: "PASSWORD_HASH_INVALID" })) }, ["11111", "a", "b", "c"], 1, "로그인하지 못했습니다: 비밀번호 틀림"],
      [{ sendError: new TgUserError("FLOOD", "x", { seconds: 42, rpc: "FLOOD_WAIT" }) }, [], 1, "로그인 코드를 보내지 못했습니다: 너무 잦음 42초"],
      [{ sendError: new TgUserError("INPUT", "x", { rpc: "PHONE_NUMBER_INVALID" }) }, [], 1, "로그인 코드를 보내지 못했습니다: 전화번호가 틀림(TG_USER_PHONE)"],
      [{ sendError: new TgUserError("INPUT", "x", { rpc: "API_ID_INVALID" }) }, [], 1, "로그인 코드를 보내지 못했습니다: api_id · api_hash 가 맞지 않음(my.telegram.org 의 회사 계정 값)"],
      [{ codes: [new TgUserError("INPUT", "x", { rpc: "SIGN_UP_REQUIRED" })] }, ["11111"], 1, "로그인하지 못했습니다: 이 번호의 Telegram 계정이 없음"],
      [{}, [null], 2, "입력이 끝났습니다 — 그만둡니다(저장한 것 없음)"],
      [{}, ["x", "y", "z"], 2, "로그인하지 못했습니다: 코드 형식이 아님"],
    ];
    for (const [over, answers, code, last] of cases) {
      const api = Object.assign(new FakeLogin(), over);
      const r = await login(api, answers);
      expect(r.code, last).toBe(code);
      expect(r.err.at(-1)).toBe(last);
      expect(r.out).toEqual([]);
      expect(r.given).toEqual([]);
      expect(api.closed).toBe(1);
    }
    const api = new FakeLogin();
    const r = await login(api, ["11111"], () => {
      throw new Error("EPIPE");
    });
    expect(r).toMatchObject({ code: 1, out: [] });
    expect(r.err.at(-1)).toBe("세션을 넘기지 못했습니다(결과 디스크립터) — 방금 만든 세션은 로그아웃합니다");
    expect(api.steps.at(-1)).toBe("logout");
  });

  it("through the command: --result-fd checked first, the session written once, nothing on the terminal", async () => {
    const written: Array<[number, string]> = [];
    const out: string[] = [];
    const err: string[] = [];
    const api = new FakeLogin();
    const code = await tgUserCommand("tg-user-login", { "result-fd": "3" }, { TG_USER_API_ID: API_ID, TG_USER_API_HASH: API_HASH, TG_USER_PHONE: "+82 10-0000-0001" }, {
      openDb: async () => {
        throw new Error("no database for the login");
      },
      openLogin: (c) => (expect(c).toMatchObject({ apiId: 123456, phone: "+821000000001" }), api),
      prompter: new FakePrompter(["12345"]),
      checkFd: (fd) => expect(fd).toBe(3),
      writeResult: (fd, s) => void written.push([fd, s]),
      out: (l) => out.push(l),
      err: (l) => err.push(l),
    });
    expect(code).toBe(0);
    expect(written).toEqual([[3, SESSION]]);
    expect(out).toEqual(["계정: G9 Test @g9_motors_test · 사용자 ID …0001"]);
    for (const s of [...out, ...err]) expect(s).not.toContain(SESSION.slice(0, 40));
    await expect(tgUserCommand("tg-user-login", { "result-fd": "3" }, { TG_USER_API_ID: API_ID, TG_USER_API_HASH: API_HASH }, { openDb: async () => shared() })).rejects.toThrow(/^TG_USER_PHONE is not set/);
  });

  it("reads answers from a pipe (no terminal): lines, the last one without a newline, then the end", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const p = new TerminalPrompter(input, output);
    input.write("12345\r\nsecret-not");
    const a = await p.ask(CODE_PROMPT);
    input.end("-real\n");
    expect(a).toBe("12345");
    expect(await p.askHidden(PASSWORD_PROMPT)).toBe("secret-not-real");
    expect(await p.ask(CODE_PROMPT)).toBeNull();
    expect(output.read().toString()).toBe(`${CODE_PROMPT} ${PASSWORD_PROMPT} ${CODE_PROMPT} `);
    expect(accountLine({ user_id: "7000000123", first_name: "Name\u0007 With\nBreak", last_name: "Test", username: "not a username", phone_last4: null })).toBe("계정: Name With Break Test · 사용자 ID …0123");
  });
});

// ------------------------------------------------------------------ nothing personal in the logs

describe("logs", () => {
  it("carry counts, dispatch ids and error tags - never a body, a phone number, a name, a username, a Telegram id, an access hash or the session", async () => {
    await customer("CTG-test0003", C_CUSTOMER.user_id);
    await recipient();
    await dispatch({ id: "d-log1" });
    await dispatch({ id: "d-log2", next: "2026-10-15T02:31:00Z" });
    const api = new FakeApi();
    api.list = [C_PHONE, C_USERNAME, C_CUSTOMER, C_NAME, C_PRIVATE, RECIPIENT];
    api.results.push(new TgUserError("PRIVACY", "x", { rpc: "USER_IS_BLOCKED" }));
    const svc = service(api);
    await svc.runOnce();
    api.contactsError = new TgUserError("NETWORK", "Telegram 응답 없음(연락처 · 60초)");
    advance(7 * 3_600_000);
    await svc.runOnce();
    const out: string[] = [];
    await tgUserCommand("tg-user-status", {}, {}, { openDb: async () => shared(), out: (l) => out.push(l), now });
    const text = [...logs, ...out].join("\n");
    expect(logs.some((l) => l.startsWith("tg-user contacts fetched=6 stored=5"))).toBe(true);
    expect(logs).toContain("tg-user contacts failed error=NETWORK retry_in=300s");
    for (const v of [BODY, "synthetic body", "7000000101", "70000002", HASH, "77000000001", "971500000009", "821099990005", "Aidar", "Phonematch", "Privatecontact", "ae_example_trading", "AE_Example_Trading", SESSION, API_HASH]) {
      expect(text, v).not.toContain(v);
    }
  });
});
