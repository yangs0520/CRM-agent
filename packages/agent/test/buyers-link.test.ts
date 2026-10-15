/**
 * Buyer links (kit 0.10.0, buyers/link.ts): WhatsApp customers linked by phone, the company Telegram account's contacts
 * matched by phone, username and name (candidates only), tg_contact links, manual links and unlinks that relinking never
 * touches, ambiguous phones, the calling-code countries and the name similarity - against PGlite with the ERP mirror,
 * contacts and identities written directly (no import or contacts-sync code). Synthetic data only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  BuyerIndex,
  BuyerLinkError,
  callingCountries,
  confirmTgContact,
  dismissTgContact,
  isBuyerCode,
  LINK_ACTOR,
  linkCustomer,
  messengerUsernames,
  nameSimilarity,
  normalizeName,
  relinkBuyers,
  relinkChanged,
  relinkLine,
  telegramCustomerForBuyer,
  tgUserIdText,
  unlinkCustomer,
  type RelinkReport,
} from "../src/buyers/link.js";
import { customerAliases } from "../src/messages/aliases.js";
import { CrmRepository, MessageRepository, type Db, type Queryable } from "../src/storage/index.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

const NOW = new Date("2026-10-15T03:00:00.000Z");
const KZ = "KZ.TEST BUYER";
const AE = "AE.EXAMPLE TRADING";
const UZ = "UZ.AZIZ MOTORS";

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => resetTestDb(db));
afterAll(async () => db?.close());

const zero = (): RelinkReport => ({ linked: { phone: 0, tg_contact: 0 }, contacts: { phone: 0, username: 0, name: 0 }, ambiguous: 0 });

async function importRow(): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO crm_erp_imports (source, file_name, close_date, status, buyers, contracts, imported_at) VALUES ('file', '재고관리대장_원장_마감_20261015.json', '2026-10-15', 'ok', 3, 0, $1) RETURNING import_id::text AS id",
    [NOW.toISOString()],
  );
  return rows[0]!.id;
}

async function buyer(importId: string, b: { code: string; iso?: string | null; name: string; phones?: string[]; messenger?: string | null; aliases?: string[] }): Promise<void> {
  await db.query("INSERT INTO crm_erp_buyers (code, iso, name, phone, messenger, phones, aliases, import_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)", [
    b.code, b.iso === undefined ? b.code.slice(0, 2) : b.iso, b.name, b.phones?.[0] ? `+${b.phones[0]}` : null, b.messenger ?? null, b.phones ?? [], JSON.stringify(b.aliases ?? []), importId,
  ]);
}

/** The three synthetic buyers: Kazakhstan (phone, @username), the Emirates (t.me username, an alias), Uzbekistan (name only). */
async function seedBuyers(): Promise<string> {
  const id = await importRow();
  await buyer(id, { code: KZ, name: "TEST BUYER", phones: ["77000000001"], messenger: "WhatsApp +7 700 000 0001, Telegram @kz_test_buyer" });
  await buyer(id, { code: AE, name: "EXAMPLE TRADING", phones: ["971500000001"], messenger: "https://t.me/Example_Trading", aliases: ["AE.EXAMPLE TRADE CO"] });
  await buyer(id, { code: UZ, name: "AZIZ MOTORS", phones: [] });
  return id;
}

async function contact(c: { user_id: string; phone?: string | null; first?: string | null; last?: string | null; username?: string | null; buyer_code?: string | null; match?: string | null; score?: number | null }): Promise<void> {
  await db.query(
    `INSERT INTO crm_tg_account_contacts (user_id, access_hash, phone_e164, first_name, last_name, username, buyer_code, match, score, seen_at)
     VALUES ($1, '-1234567890123', $2, $3, $4, $5, $6, $7, $8, $9)`,
    [c.user_id, c.phone ?? null, c.first ?? null, c.last ?? null, c.username ?? null, c.buyer_code ?? null, c.match ?? null, c.score ?? null, NOW.toISOString()],
  );
}

async function customer(id: string, channel: "whatsapp" | "telegram", identities: Array<["wa_id" | "phone_e164" | "tg_user_id", string]>, name = "Test Customer"): Promise<void> {
  await new CrmRepository(db).upsertCustomer({ customer_id: id, name, channel, created_at: "2026-10-01T00:00:00Z" });
  for (const [kind, value] of identities) await new MessageRepository(db).linkIdentity(kind, value, id, "2026-10-01T00:00:00Z");
}

const links = async () =>
  (await db.query<{ customer_id: string; buyer_code: string | null; how: string; by: string }>("SELECT customer_id, buyer_code, how, by FROM crm_buyer_links ORDER BY customer_id")).rows;
const contacts = async () =>
  (await db.query<{ user_id: string; buyer_code: string | null; match: string | null; score: number | null }>("SELECT user_id, buyer_code, match, score FROM crm_tg_account_contacts ORDER BY user_id")).rows.map((r) => ({
    ...r,
    score: r.score === null ? null : Math.round(Number(r.score) * 1000) / 1000,
  }));

describe("phone links (WhatsApp numbers and shared contact cards)", () => {
  it("links a customer whose wa_id (digits) or phone_e164 (+digits) is one buyer's phone; a second run changes nothing", async () => {
    await seedBuyers();
    await customer("CWA-test0001", "whatsapp", [["wa_id", "77000000001"]]);
    await customer("CTG-test0001", "telegram", [["phone_e164", "+971500000001"], ["tg_user_id", "7000000101"]]);
    await customer("CWA-test0002", "whatsapp", [["wa_id", "821000000001"]]); // no buyer has it
    expect(await relinkBuyers(db, NOW)).toEqual({ ...zero(), linked: { phone: 2, tg_contact: 0 } });
    expect(await links()).toEqual([
      { customer_id: "CTG-test0001", buyer_code: AE, how: "phone", by: LINK_ACTOR },
      { customer_id: "CWA-test0001", buyer_code: KZ, how: "phone", by: LINK_ACTOR },
    ]);
    const report = await relinkBuyers(db, new Date(NOW.getTime() + 300_000));
    expect(report).toEqual(zero());
    expect(relinkChanged(report)).toBe(false);
    expect(relinkLine(report)).toBe("linked_phone=0 linked_tg=0 contacts_phone=0 contacts_username=0 candidates=0 ambiguous=0");
  });

  it("a phone in two buyers links neither (ambiguous); numbers naming two buyers link nothing", async () => {
    const id = await seedBuyers();
    await buyer(id, { code: "KZ.TEST BUYER TWO", name: "TEST BUYER TWO", phones: ["77000000002"] });
    await buyer(id, { code: "KZ.TEST BUYER THREE", name: "TEST BUYER THREE", phones: ["77000000002"] });
    await customer("CWA-test0003", "whatsapp", [["wa_id", "77000000002"]]);
    // one number of the Kazakh buyer, one of the Emirati buyer
    await customer("CWA-test0004", "whatsapp", [["wa_id", "77000000001"], ["phone_e164", "+971500000001"]]);
    const r = await relinkBuyers(db, NOW);
    expect(r).toEqual({ ...zero(), ambiguous: 1 });
    expect(await links()).toEqual([]);
  });

  it("follows the mirror: a changed or removed buyer phone takes the automatic link away", async () => {
    await seedBuyers();
    await customer("CWA-test0001", "whatsapp", [["wa_id", "77000000001"]]);
    await relinkBuyers(db, NOW);
    expect((await links()).map((l) => [l.customer_id, l.buyer_code, l.how])).toEqual([["CWA-test0001", KZ, "phone"]]);
    await db.query("UPDATE crm_erp_buyers SET phones = '{77000000009}' WHERE code = $1", [KZ]);
    expect(await relinkBuyers(db, NOW)).toEqual(zero());
    expect(await links()).toEqual([]);
    // the number moves to another buyer: the link follows it
    await db.query("UPDATE crm_erp_buyers SET phones = '{77000000001}' WHERE code = $1", [UZ]);
    expect((await relinkBuyers(db, NOW)).linked.phone).toBe(1);
    expect((await links()).map((l) => [l.customer_id, l.buyer_code, l.how])).toEqual([["CWA-test0001", UZ, "phone"]]);
  });
});

describe("manual links and unlinks", () => {
  it("win over the automatic links: relinking never changes or removes them, even for a buyer that left the mirror", async () => {
    await seedBuyers();
    await customer("CWA-test0001", "whatsapp", [["wa_id", "77000000001"]]);
    await customer("CWA-test0002", "whatsapp", [["wa_id", "971500000001"]]);
    await customer("CWA-test0003", "whatsapp", []);
    expect(await linkCustomer(db, "CWA-test0001", UZ, "apps-script:owner@example.com", NOW)).toEqual({ changed: true });
    expect(await unlinkCustomer(db, "CWA-test0002", "apps-script:owner@example.com", NOW)).toEqual({ changed: true });
    expect(await relinkBuyers(db, NOW)).toEqual(zero());
    expect(await links()).toEqual([
      { customer_id: "CWA-test0001", buyer_code: UZ, how: "manual", by: "apps-script:owner@example.com" },
      { customer_id: "CWA-test0002", buyer_code: null, how: "manual", by: "apps-script:owner@example.com" },
    ]);
    // the same decision again changes nothing; a manual link to another buyer replaces it
    expect(await linkCustomer(db, "CWA-test0001", UZ, "kim", NOW)).toEqual({ changed: false });
    expect(await unlinkCustomer(db, "CWA-test0002", "kim", NOW)).toEqual({ changed: false });
    expect(await linkCustomer(db, "CWA-test0003", KZ, "kim", NOW)).toEqual({ changed: true });
    // the buyer leaves the mirror: the manual row stays (it comes back with the buyer)
    await db.query("DELETE FROM crm_erp_buyers WHERE code = $1", [UZ]);
    await relinkBuyers(db, NOW);
    expect((await links()).map((l) => [l.customer_id, l.buyer_code, l.how])).toEqual([["CWA-test0001", UZ, "manual"], ["CWA-test0002", null, "manual"], ["CWA-test0003", KZ, "manual"]]);
    // refusals
    await expect(linkCustomer(db, "C-missing", KZ, "kim", NOW)).rejects.toThrow(new BuyerLinkError("고객이 없습니다"));
    await expect(linkCustomer(db, "CWA-test0003", "KZ.NOBODY", "kim", NOW)).rejects.toThrow(new BuyerLinkError("ERP 바이어가 없습니다"));
    await expect(unlinkCustomer(db, "C-missing", "kim", NOW)).rejects.toThrow(new BuyerLinkError("고객이 없습니다"));
    await expect(linkCustomer(db, "CWA-test0003", KZ, " ", NOW)).rejects.toThrow(BuyerLinkError);
  });
});

describe("Telegram contacts", () => {
  it("matches by phone (one buyer), username (@name · t.me/name, any case), else a name candidate in the calling-code country; manual and dismissed stay", async () => {
    await seedBuyers();
    await contact({ user_id: "7000000001", phone: "77000000001", first: "Kazakh", last: "Contact" });
    await contact({ user_id: "7000000002", username: "KZ_Test_Buyer", first: "Someone" });
    await contact({ user_id: "7000000003", phone: "971500000009", username: "example_trading" });
    await contact({ user_id: "7000000004", phone: "998900000001", first: "Aziz", last: "Motor" }); // UZ number, 0.947
    await contact({ user_id: "7000000005", phone: "77000000005", first: "Aziz", last: "Motors" }); // a KZ number: other country
    await contact({ user_id: "7000000006", first: "Aziz", last: "Motors" }); // no number: country unknown
    await contact({ user_id: "7000000007", phone: "998900000007", first: "Azis", last: "Motors" }); // 0.80
    await contact({ user_id: "7000000008", buyer_code: KZ, match: "manual" });
    await contact({ user_id: "7000000009", phone: "77000000001", match: "dismissed" });
    await contact({ user_id: "7000000010", phone: "971500000010", first: "Example", last: "Trade Co" }); // the alias, AE number
    const r = await relinkBuyers(db, NOW);
    expect(r).toEqual({ ...zero(), contacts: { phone: 1, username: 2, name: 2 } });
    expect(await contacts()).toEqual([
      { user_id: "7000000001", buyer_code: KZ, match: "phone", score: null },
      { user_id: "7000000002", buyer_code: KZ, match: "username", score: null },
      { user_id: "7000000003", buyer_code: AE, match: "username", score: null },
      { user_id: "7000000004", buyer_code: UZ, match: "name", score: 0.947 },
      { user_id: "7000000005", buyer_code: null, match: null, score: null },
      { user_id: "7000000006", buyer_code: null, match: null, score: null },
      { user_id: "7000000007", buyer_code: null, match: null, score: null },
      { user_id: "7000000008", buyer_code: KZ, match: "manual", score: null },
      { user_id: "7000000009", buyer_code: null, match: "dismissed", score: null },
      { user_id: "7000000010", buyer_code: AE, match: "name", score: 1 },
    ]);
    expect(await relinkBuyers(db, NOW)).toEqual(zero());
    // the buyer's phone changes: the phone match goes (nothing else matches that contact)
    await db.query("UPDATE crm_erp_buyers SET phones = '{}' WHERE code = $1", [KZ]);
    await relinkBuyers(db, NOW);
    expect((await contacts()).find((c) => c.user_id === "7000000001")).toEqual({ user_id: "7000000001", buyer_code: null, match: null, score: null });
  });

  it("a phone in two buyers is no phone match: the username or name decides, and the phone is reported", async () => {
    const id = await seedBuyers();
    await buyer(id, { code: "AE.EXAMPLE TWO", name: "EXAMPLE TWO", phones: ["971500000001"] });
    await contact({ user_id: "7000000003", phone: "971500000001", username: "example_trading" });
    expect(await relinkBuyers(db, NOW)).toEqual({ ...zero(), contacts: { phone: 0, username: 1, name: 0 }, ambiguous: 1 });
    expect((await contacts())[0]).toMatchObject({ buyer_code: AE, match: "username" });
  });

  it("tg_contact links: a customer whose Telegram id is a phone / username / manual contact; a candidate links nothing until confirmed; dismissing unlinks", async () => {
    await seedBuyers();
    await contact({ user_id: "7000000001", phone: "77000000001", first: "Kazakh", last: "Contact" });
    await contact({ user_id: "7000000004", phone: "998900000001", first: "Aziz", last: "Motor" });
    await contact({ user_id: "7000000008", buyer_code: AE, match: "manual" });
    await customer("CTG-test0001", "telegram", [["tg_user_id", "7000000001"]]);
    await customer("CTG-test0004", "telegram", [["tg_user_id", "7000000004"]]);
    await customer("CTG-test0008", "telegram", [["tg_user_id", "7000000008"]]);
    await customer("CTG-test0009", "telegram", [["tg_user_id", "7000000099"]]); // not a contact
    expect(await relinkBuyers(db, NOW)).toEqual({ ...zero(), linked: { phone: 0, tg_contact: 2 }, contacts: { phone: 1, username: 0, name: 1 } });
    expect((await links()).map((l) => [l.customer_id, l.buyer_code, l.how, l.by])).toEqual([
      ["CTG-test0001", KZ, "tg_contact", LINK_ACTOR],
      ["CTG-test0008", AE, "tg_contact", LINK_ACTOR],
    ]);
    // a person confirms the candidate: the contact is manual and its customer linked in the same transaction
    expect((await confirmTgContact(db, "7000000004", UZ, NOW)).linked.tg_contact).toBe(1);
    expect((await contacts()).find((c) => c.user_id === "7000000004")).toEqual({ user_id: "7000000004", buyer_code: UZ, match: "manual", score: null });
    expect((await links()).find((l) => l.customer_id === "CTG-test0004")).toMatchObject({ buyer_code: UZ, how: "tg_contact" });
    // the phone match is dismissed: never matched again, its customer's link goes
    await dismissTgContact(db, "7000000001", NOW);
    expect(await relinkBuyers(db, NOW)).toEqual(zero());
    expect((await contacts()).find((c) => c.user_id === "7000000001")).toEqual({ user_id: "7000000001", buyer_code: null, match: "dismissed", score: null });
    expect((await links()).map((l) => l.customer_id)).toEqual(["CTG-test0004", "CTG-test0008"]);
    // a phone link wins over a Telegram contact of the same buyer; contact and number naming two buyers link nothing
    // (the Telegram ids move to two new customers: the old ones lose their links)
    await db.query("DELETE FROM crm_customer_identities WHERE customer_id IN ('CTG-test0008', 'CTG-test0004')");
    await customer("CTG-test0010", "telegram", [["tg_user_id", "7000000008"], ["phone_e164", "+971500000001"]]);
    await customer("CTG-test0011", "telegram", [["tg_user_id", "7000000004"], ["phone_e164", "+77000000001"]]);
    await relinkBuyers(db, NOW);
    expect((await links()).map((l) => [l.customer_id, l.buyer_code, l.how])).toEqual([["CTG-test0010", AE, "phone"]]);
    // refusals
    await expect(confirmTgContact(db, "7000009999", UZ, NOW)).rejects.toThrow(new BuyerLinkError("Telegram 연락처가 없습니다"));
    await expect(confirmTgContact(db, "7000000004", "UZ.NOBODY", NOW)).rejects.toThrow(new BuyerLinkError("ERP 바이어가 없습니다"));
    await expect(dismissTgContact(db, "7000009999", NOW)).rejects.toThrow(new BuyerLinkError("Telegram 연락처가 없습니다"));
  });

  it("a person's contact link to a buyer that left the mirror links no customer until it comes back", async () => {
    const id = await seedBuyers();
    await contact({ user_id: "7000000008", buyer_code: UZ, match: "manual" });
    await customer("CTG-test0008", "telegram", [["tg_user_id", "7000000008"]]);
    await relinkBuyers(db, NOW);
    expect((await links()).map((l) => l.buyer_code)).toEqual([UZ]);
    await db.query("DELETE FROM crm_erp_buyers WHERE code = $1", [UZ]);
    await relinkBuyers(db, NOW);
    expect(await links()).toEqual([]);
    expect((await contacts())[0]).toMatchObject({ buyer_code: UZ, match: "manual" });
    await buyer(id, { code: UZ, name: "AZIZ MOTORS" });
    await relinkBuyers(db, NOW);
    expect((await links()).map((l) => [l.buyer_code, l.how])).toEqual([[UZ, "tg_contact"]]);
  });
});

describe("the buyer's Telegram customer (BUYER_TG_DRAFT)", () => {
  it("a linked Telegram customer first, else the contact's customer, else a new CTG customer from the contact (identity, profile, tg_contact link); refused without a contact", async () => {
    await seedBuyers();
    await contact({ user_id: "7000000001", phone: "77000000001", first: "Kazakh", last: "Contact", username: "kz_contact01" });
    await relinkBuyers(db, NOW);
    const who = { by: "apps-script:owner@example.com", now: NOW };
    // nobody yet: a customer is made from the contact
    const made = await telegramCustomerForBuyer(db, KZ, who);
    expect(made.created).toBe(true);
    expect(made.customer_id).toMatch(/^CTG-[0-9a-f]{10}$/);
    const c = (await new CrmRepository(db).getCustomer(made.customer_id))!;
    expect(c).toMatchObject({ name: "Kazakh Contact", channel: "telegram", phone: null, country: null, created_at: NOW.toISOString() });
    expect(await new MessageRepository(db).findIdentity("tg_user_id", "7000000001")).toBe(made.customer_id);
    const profile = (await db.query("SELECT tg_user_id::text AS id, username, first_name, last_name FROM crm_tg_contacts WHERE customer_id = $1", [made.customer_id])).rows[0];
    expect(profile).toEqual({ id: "7000000001", username: "kz_contact01", first_name: "Kazakh", last_name: "Contact" });
    expect((await links()).map((l) => [l.customer_id, l.buyer_code, l.how, l.by])).toEqual([[made.customer_id, KZ, "tg_contact", who.by]]);
    // again: the linked customer, nothing new; relinking keeps the link as it is
    expect(await telegramCustomerForBuyer(db, KZ, who)).toEqual({ customer_id: made.customer_id, created: false });
    expect(await relinkBuyers(db, NOW)).toEqual(zero());
    expect((await db.query("SELECT 1 FROM crm_customers")).rows).toHaveLength(1);
    // the contact's existing customer, manually unlinked, is used and stays unlinked
    await contact({ user_id: "7000000003", phone: "971500000003", username: "example_trading" });
    await customer("CTG-test0003", "telegram", [["tg_user_id", "7000000003"]]);
    await unlinkCustomer(db, "CTG-test0003", "kim", NOW);
    await relinkBuyers(db, NOW);
    expect(await telegramCustomerForBuyer(db, AE, who)).toEqual({ customer_id: "CTG-test0003", created: false });
    expect((await links()).find((l) => l.customer_id === "CTG-test0003")).toMatchObject({ buyer_code: null, how: "manual" });
    // no matched contact and no linked Telegram customer
    await expect(telegramCustomerForBuyer(db, UZ, who)).rejects.toThrow(BuyerLinkError);
    await expect(telegramCustomerForBuyer(db, UZ, who)).rejects.toThrow(/Telegram 연락처가 없습니다/);
    await expect(telegramCustomerForBuyer(db, "UZ.NOBODY", who)).rejects.toThrow(new BuyerLinkError("ERP 바이어가 없습니다"));
  });
});

describe("cost and transactions", () => {
  it("runs in the caller's transaction (the ERP import's hook) and takes a handful of statements", async () => {
    await seedBuyers();
    await contact({ user_id: "7000000001", phone: "77000000001", first: "Kazakh", last: "Contact" });
    await customer("CWA-test0001", "whatsapp", [["wa_id", "77000000001"]]);
    await customer("CTG-test0001", "telegram", [["tg_user_id", "7000000001"]]);
    await linkCustomer(db, "CWA-test0001", AE, "kim", NOW);
    await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ('CTG-test0001', $1, 'phone', 'crm:auto')", [UZ]); // stale
    let statements = 0;
    const r = await db.transaction(async (tx) => {
      const counted: Queryable = {
        query: <R,>(sql: string, params?: unknown[]) => {
          statements += 1;
          return tx.query<R>(sql, params);
        },
        exec: (sql) => tx.exec(sql),
      };
      return relinkBuyers(counted, NOW);
    });
    expect(r).toEqual({ ...zero(), linked: { phone: 0, tg_contact: 1 }, contacts: { phone: 1, username: 0, name: 0 } });
    expect(statements).toBeLessThanOrEqual(8);
    expect((await links()).map((l) => [l.customer_id, l.buyer_code, l.how])).toEqual([["CTG-test0001", KZ, "tg_contact"], ["CWA-test0001", AE, "manual"]]);
    // a rolled-back import leaves nothing behind
    await expect(db.transaction(async (tx) => {
      await tx.query("DELETE FROM crm_tg_account_contacts");
      await relinkBuyers(tx, NOW);
      throw new Error("import failed");
    })).rejects.toThrow("import failed");
    expect((await links()).map((l) => l.customer_id)).toEqual(["CTG-test0001", "CWA-test0001"]);
  });

  it("odd mirror and contact data never make it throw (the ERP import rolls back when its hook does)", async () => {
    const id = await importRow();
    await db.query(
      `INSERT INTO crm_erp_buyers (code, iso, name, phone, messenger, phones, aliases, legacy, import_id) VALUES
         ('XX-ODD-01', NULL, 'XX-ODD-01', 'no number', '@@ t.me/ @ x', '{}', '{"not": "a list"}', true, $1),
         ('KZ.ODD TWO', 'KZ', '-', NULL, NULL, '{77000000001,77000000001}', '[null, 7, "KZ.", "  "]', false, $1),
         ('KZ.ODD THREE', 'KZ', 'ODD THREE', NULL, 'Telegram @odd_three_buyer @odd_three_buyer', '{77000000001}', '[]', false, $1)`,
      [id],
    );
    await contact({ user_id: "7000000001", phone: "77000000001", first: "", last: null, username: "odd_three_buyer" });
    await contact({ user_id: "7000000002", first: "ü", last: "—" });
    await contact({ user_id: "7000000003", phone: "9990000001", first: "Odd", last: "Three" }); // +999: no country, no candidate
    await customer("CWA-test0001", "whatsapp", [["wa_id", "77000000001"], ["phone_e164", "+77000000001"]]);
    const r = await db.transaction((tx) => relinkBuyers(tx, NOW));
    // the number is in two buyers' phones (once twice in one buyer): no phone link; the username still decides the contact
    expect(r).toEqual({ ...zero(), contacts: { phone: 0, username: 1, name: 0 }, ambiguous: 1 });
    expect((await contacts()).map((c) => [c.user_id, c.buyer_code, c.match])).toEqual([["7000000001", "KZ.ODD THREE", "username"], ["7000000002", null, null], ["7000000003", null, null]]);
    expect(await links()).toEqual([]);
  });
});

describe("names, usernames and calling codes", () => {
  it("normalises names (letters and digits, case- and diacritic-folded, token-sorted) and compares them with Dice on bigrams", () => {
    expect(normalizeName("Tëst  BUYER-1")).toBe("1 buyer test");
    expect(normalizeName("Ёлкин  Тест")).toBe("елкин тест");
    expect(nameSimilarity("Test Buyer", "BUYER test")).toBe(1);
    expect(nameSimilarity("Tést Büyer", "TEST BUYER")).toBe(1);
    expect(nameSimilarity("abcd", "abce")).toBeCloseTo(2 / 3, 6);
    expect(nameSimilarity("Test Buyer LLC", "Test Buyer")).toBeCloseTo(18 / 22, 6);
    expect(nameSimilarity("", "Test")).toBe(0);
    expect(nameSimilarity("Aziz Motor", "AZIZ MOTORS")).toBeGreaterThanOrEqual(0.85);
    expect(nameSimilarity("Azis Motors", "AZIZ MOTORS")).toBeLessThan(0.85);
  });

  it("matches a contact against buyer names and aliases without the code's country prefix, only in its calling-code countries", () => {
    const index = new BuyerIndex([
      { code: KZ, iso: "KZ", name: "TEST BUYER", messenger: null, phones: [], aliases: [] },
      { code: "RU.TEST BUYER", iso: "RU", name: "RU.TEST BUYER", messenger: null, phones: [], aliases: [] },
      { code: "XX-LEGACY", iso: null, name: "TEST BUYER", messenger: null, phones: [], aliases: [] },
    ]);
    // +7 is Kazakhstan and Russia: both are candidates; the higher score, then the code, wins
    expect(index.match({ user_id: "7000000001", phone_e164: "77000000001", first_name: "Test", last_name: "Buyer", username: null })).toEqual({ buyer_code: KZ, match: "name", score: 1, ambiguous_phone: false });
    expect(index.match({ user_id: "7000000002", phone_e164: "971500000002", first_name: "Test", last_name: "Buyer", username: null })).toEqual({ buyer_code: null, match: null, score: null, ambiguous_phone: false });
  });

  it("reads Telegram usernames from the messenger field (@name, t.me/name), not e-mail addresses or t.me service paths", () => {
    expect(messengerUsernames("WhatsApp +7 700 000 0001, Telegram @kz_test_buyer")).toEqual(["kz_test_buyer"]);
    expect(messengerUsernames("https://t.me/Example_Trading")).toEqual(["example_trading"]);
    expect(messengerUsernames("telegram.me/s/Some_User1 · t.me/@Other_User").sort()).toEqual(["other_user", "some_user1"]);
    expect(messengerUsernames("t.me/joinchat/abcdefg · t.me/+77000000001 · test.buyer@example.com")).toEqual([]);
    expect(messengerUsernames(null)).toEqual([]);
  });

  it("knows the calling codes of the export markets: the longest prefix wins, +7 and +1 name several countries", () => {
    expect(callingCountries("+7 700 000 0001")).toEqual(["KZ", "RU"]);
    expect(callingCountries("77000000001")).toEqual(["KZ", "RU"]);
    expect(callingCountries("+1 809 000 0001")).toEqual(expect.arrayContaining(["US", "CA", "DO", "JM", "TT"]));
    const cases: Array<[string, string]> = [
      ["+998 90 000 0001", "UZ"], ["+996 700 000 001", "KG"], ["+992 90 000 0001", "TJ"], ["+993 60 000 001", "TM"], ["+994 50 000 0001", "AZ"],
      ["+995 500 000 001", "GE"], ["+374 90 000 001", "AM"], ["+976 8800 0001", "MN"], ["+971 50 000 0001", "AE"], ["+966 50 000 0001", "SA"],
      ["+968 9000 0001", "OM"], ["+974 3300 0001", "QA"], ["+965 5000 0001", "KW"], ["+973 3600 0001", "BH"], ["+962 79 000 0001", "JO"],
      ["+964 750 000 0001", "IQ"], ["+961 3 000 001", "LB"], ["+963 9 0000 0001", "SY"], ["+967 7 0000 001", "YE"], ["+20 100 000 0001", "EG"],
      ["+218 91 000 0001", "LY"], ["+213 550 00 00 01", "DZ"], ["+216 20 000 001", "TN"], ["+249 90 000 0001", "SD"], ["+251 91 000 0001", "ET"],
      ["+254 700 000 001", "KE"], ["+255 700 000 001", "TZ"], ["+256 700 000 001", "UG"], ["+234 800 000 0001", "NG"], ["+233 20 000 0001", "GH"],
      ["+225 07 0000 0001", "CI"], ["+221 70 000 0001", "SN"], ["+237 6 0000 0001", "CM"], ["+243 81 000 0001", "CD"], ["+244 900 000 001", "AO"],
      ["+27 60 000 0001", "ZA"], ["+93 70 000 0001", "AF"], ["+92 300 000 0001", "PK"], ["+880 1700 000001", "BD"], ["+94 70 000 0001", "LK"],
      ["+95 9 000 00001", "MM"], ["+855 12 000 001", "KH"], ["+856 20 0000 0001", "LA"], ["+84 90 000 0001", "VN"], ["+66 80 000 0001", "TH"],
      ["+63 900 000 0001", "PH"], ["+62 800 0000 0001", "ID"], ["+60 10 000 0001", "MY"], ["+82 10-0000-0001", "KR"], ["+86 130 0000 0001", "CN"],
      ["+81 90 0000 0001", "JP"], ["+52 55 0000 0001", "MX"], ["+502 5000 0001", "GT"], ["+503 7000 0001", "SV"], ["+504 9000 0001", "HN"],
      ["+505 8000 0001", "NI"], ["+506 8000 0001", "CR"], ["+507 6000 0001", "PA"], ["+57 300 000 0001", "CO"], ["+51 900 000 001", "PE"],
      ["+593 90 000 0001", "EC"], ["+591 7000 0001", "BO"], ["+595 900 000 001", "PY"], ["+56 9 0000 0001", "CL"], ["+54 9 11 0000 0001", "AR"],
      ["+598 90 000 001", "UY"], ["+55 11 90000 0001", "BR"], ["+58 400 000 0001", "VE"], ["+380 50 000 0001", "UA"], ["+375 29 000 0001", "BY"],
      ["+373 600 00 001", "MD"], ["+90 500 000 0001", "TR"], ["+98 900 000 0001", "IR"], ["+972 50 000 0001", "IL"], ["+357 90 000001", "CY"],
      ["+30 690 000 0001", "GR"], ["+49 150 0000 0001", "DE"], ["+31 6 0000 0001", "NL"], ["+32 470 00 00 01", "BE"], ["+33 6 00 00 00 01", "FR"],
      ["+44 7000 000001", "GB"], ["+39 300 000 0001", "IT"], ["+34 600 000 001", "ES"], ["+48 500 000 001", "PL"], ["+370 600 00001", "LT"],
      ["+371 2000 0001", "LV"], ["+372 5000 0001", "EE"], ["+358 40 000 0001", "FI"], ["+46 70 000 0001", "SE"], ["+47 400 00 001", "NO"],
      ["+45 20 00 00 01", "DK"], ["+61 400 000 001", "AU"], ["+64 20 000 0001", "NZ"],
    ];
    for (const [phone, country] of cases) expect(callingCountries(phone), phone).toContain(country);
    expect(callingCountries("+212 600 000 001")).toEqual(["MA", "EH"]);
    expect(callingCountries("+999 000 0001")).toEqual([]);
    expect(callingCountries("010-0000-0001")).toEqual([]);
    expect(callingCountries("+82 10")).toEqual([]);
  });

  it("checks buyer codes and Telegram ids as the screen's requests carry them", () => {
    expect([KZ, "LEGACY-001", "가".repeat(80)].map(isBuyerCode)).toEqual([true, true, true]);
    expect(["", "  ", "x".repeat(81), "KZ.TEST\nBUYER", 7, null].map(isBuyerCode)).toEqual([false, false, false, false, false, false]);
    expect([tgUserIdText("7000000001"), tgUserIdText(7000000001), tgUserIdText(" 7000000001 ")]).toEqual(["7000000001", "7000000001", "7000000001"]);
    expect([tgUserIdText("0"), tgUserIdText("-7000000001"), tgUserIdText("70000000a1"), tgUserIdText(1.5), tgUserIdText(null)]).toEqual([null, null, null, null, null]);
  });
});

describe("name masking (the Claude parser's copy and the screens)", () => {
  it("adds a linked buyer's name and aliases to the customer's names: no country prefix, legal forms, trade words or words the parser reads", async () => {
    const id = await seedBuyers();
    await buyer(id, { code: "KZ.ALMATY AUTO", name: "ALMATY AUTO TRADING LLC", aliases: ["KZ.NURLAN AUTO"] });
    await customer("CWA-test0001", "whatsapp", [["wa_id", "77000000001"]], "Kazakh Customer");
    await customer("CWA-test0002", "whatsapp", [], "Second Customer");
    await customer("CWA-test0003", "whatsapp", [], "Third Customer");
    await relinkBuyers(db, NOW);
    await linkCustomer(db, "CWA-test0002", AE, "kim", NOW);
    await linkCustomer(db, "CWA-test0003", "KZ.ALMATY AUTO", "kim", NOW);
    const names = await customerAliases(db, ["CWA-test0001", "CWA-test0002", "CWA-test0003"]);
    expect(Object.fromEntries(names)).toEqual({
      "CWA-test0001": ["Kazakh Customer", "TEST BUYER"],
      "CWA-test0002": ["Second Customer", "EXAMPLE"], // "TRADING", "TRADE", "CO" are no names
      // "ALMATY" (a destination), "AUTO" (a transmission), "TRADING" and "LLC" stay readable
      "CWA-test0003": ["Third Customer", "NURLAN"],
    });
    // an unlinked customer keeps its own names only
    await unlinkCustomer(db, "CWA-test0001", "kim", NOW);
    expect((await customerAliases(db, ["CWA-test0001"])).get("CWA-test0001")).toEqual(["Kazakh Customer"]);
  });
});
