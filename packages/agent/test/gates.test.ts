/**
 * The draft gates (kit 0.12.0, messages/gates.ts): the bank account check on every draft text (Q110 - NFKC, every
 * script's digits, invisible characters refused, IBANs, account-like runs near bank words in ko · en · ru · ar, long
 * runs anywhere, and what is not an account: contract numbers, B/L numbers, dates, the recipient's and its buyer's
 * phones, rendered amounts, years, web addresses, phone notation away from bank words), first contact (Q111), the
 * proposal consent rule (Q105) and the STUDIO page link (released, recent, for this customer, still the newest release,
 * once in the text). Synthetic data only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ACCOUNT_MISMATCH,
  ACCOUNT_MISSING,
  allowedValues,
  buyerProposalWithdrawn,
  checkDraftText,
  checkPageLink,
  DraftGateError,
  firstContacts,
  hasInvisible,
  INVISIBLE_REFUSED,
  isIban,
  isProposalDraft,
  NUMBER_REFUSED,
  PAGE_EXPIRED,
  PAGE_NEWER,
  PAGE_NO_PHOTOS,
  PAGE_REMOVE_DUE,
  PAGE_REMOVED,
  pageLink,
  proposalWithdrawn,
  scanAccounts,
  scanText,
  STUDIO_LINK_OTHER,
  STUDIO_LINK_REFUSED,
  studioHosts,
  studioLinkCount,
  urlCount,
} from "../src/messages/gates.js";
import { CrmRepository, MessageRepository, type Db } from "../src/storage/index.js";
import { TelegramRepository } from "../src/storage/telegram.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => resetTestDb(db));
afterAll(async () => db?.close());

const SELLER = "000000000000"; // 000-000-000000
const NONE = { literals: [], digits: [] } as const;
/** included and foreign of the scan (`account` - which foreign ones read as an account - is checked on its own). */
const scan = (text: string, allowed: { literals?: string[]; digits?: string[]; sellerAccount?: string } = {}, seller: string | null = SELLER) => {
  const { included, foreign } = scanAccounts(text, seller, { literals: allowed.literals ?? [], digits: allowed.digits ?? [], sellerAccount: allowed.sellerAccount ?? null });
  return { included, foreign };
};

describe("the bank account check (scanAccounts)", () => {
  it("G9's own account anywhere is included; any other account-like number is foreign; without a seller account every one is", () => {
    expect(scan("Bank: TEST BANK\nAccount No.: 000-000-000000\nBeneficiary: G9 TEST")).toEqual({ included: true, foreign: 0 });
    expect(scan("계좌번호 000 000 000000 으로 보내 주세요")).toEqual({ included: true, foreign: 0 });
    expect(scan("Please pay to account 1111-222-333333")).toEqual({ included: false, foreign: 1 });
    expect(scan("Account: 000-000-000000 or account 1111-222-333333")).toEqual({ included: true, foreign: 1 });
    expect(scan("Account No.: 000-000-000000", {}, null)).toEqual({ included: false, foreign: 1 });
    // 8 digits count only near a bank word; 10+ digits anywhere
    expect(scan("Order 12345678 is ready")).toEqual({ included: false, foreign: 0 });
    expect(scan("transfer to 12345678 please")).toEqual({ included: false, foreign: 1 });
    expect(scan("reference 1234567890")).toEqual({ included: false, foreign: 1 });
    // groups split by up to three of space · - · .
    expect(scan("acct 1111 - 222 - 333333")).toEqual({ included: false, foreign: 1 });
    expect(scan("nothing here: 12, 345, 678 and 9")).toEqual({ included: false, foreign: 0 });
  });

  it("reads every script's digits (NFKC, Arabic-Indic, fullwidth) and the bank words of ko · en · ru · ar", () => {
    expect(scanText("٠١٢٣٤٥٦٧٨٩ ۰۱۲ １２３ ०१२")).toBe("0123456789 012 123 012");
    expect(scan("حساب ١١١١٢٢٢٣٣٣٣٣٣")).toEqual({ included: false, foreign: 1 });
    expect(scan("Счёт: 12345678")).toEqual({ included: false, foreign: 1 });
    expect(scan("реквизиты 12 345 678")).toEqual({ included: false, foreign: 1 });
    expect(scan("은행 ０００－０００－００００００")).toEqual({ included: true, foreign: 0 });
    expect(scan("بنك ٠٠٠-٠٠٠-٠٠٠٠٠٠")).toEqual({ included: true, foreign: 0 });
    expect(scan("송금 12345678")).toEqual({ included: false, foreign: 1 });
    // a bank word inside another word does not count (Latin): "wireless", "cubic"
    expect(scan("wireless charger 12345678, cubic 87654321")).toEqual({ included: false, foreign: 0 });
  });

  it("IBANs: a valid one is an account (G9's when its digits match), an invalid shape is read by its digits", () => {
    expect(isIban("GB82 WEST 1234 5698 7654 32")).toBe(true);
    expect(isIban("GB82 WEST 1234 5698 7654 33")).toBe(false);
    expect(scan("IBAN GB82 WEST 1234 5698 7654 32")).toEqual({ included: false, foreign: 1 });
    expect(scan("pay to gb82west12345698765432")).toEqual({ included: false, foreign: 1 });
    expect(scan("IBAN GB82 WEST 1234 5698 7654 32", {}, "8212345698765432")).toEqual({ included: true, foreign: 0 });
  });

  it("not accounts: contract and B/L numbers, dates, the recipient's phones, rendered amounts, year lists, web addresses, phone notation away from bank words", () => {
    // G9's contract numbers (G9_ + a day that exists + the number of the day) are none, in the mirror yet or not
    expect(scan("계약 번호: G9_20261001-1 · 입금 확인 G9_260904-01")).toEqual({ included: false, foreign: 0 });
    expect(scan("계약 번호: G9_20261001-1 · 입금 확인 G9_260904-01", { literals: ["G9_20261001-1", "G9_260904-01"] })).toEqual({ included: false, foreign: 0 });
    // not a day, or digits going on: read by their digits
    expect(scan("입금 G9_20261332-01")).toEqual({ included: false, foreign: 1 });
    expect(scan("입금 G9_20261001-1112223334")).toEqual({ included: false, foreign: 1 });
    expect(scan("B/L No.: ABCD1234567890 deposit", { literals: ["ABCD1234567890"] })).toEqual({ included: false, foreign: 0 });
    // a bare-number literal is compared by its digits, never blanked
    expect(scan("deposit 1234567890", { literals: ["1234567890"] })).toEqual({ included: false, foreign: 0 });
    expect(scan("입금일 2026-10-15 · 2026.10.15 · 15.10.2026 · 20261015 transfer")).toEqual({ included: false, foreign: 0 });
    expect(scan("transfer 20261332")).toEqual({ included: false, foreign: 1 });
    expect(scan("call +7 700 000 0001 about the deposit", { digits: ["77000000001"] })).toEqual({ included: false, foreign: 0 });
    expect(scan("deposit 30 000 000 received", { digits: ["30000000"] })).toEqual({ included: false, foreign: 0 });
    expect(scan("we have Sorento 2019 2020 2021 2022 for transfer")).toEqual({ included: false, foreign: 0 });
    // a long id inside a web address counts only next to a bank word
    expect(scan("see https://g9-promo.web.app/v/12345678901234 for the photos")).toEqual({ included: false, foreign: 0 });
    expect(scan("pay to https://example.test/1111222333333 now")).toEqual({ included: false, foreign: 1 });
    expect(scan("send money to +1111222333333")).toEqual({ included: false, foreign: 1 });
    // phone notation counts as a phone away from bank words, not next to one
    expect(scan("Call me: +82 10 0000 0000 or 010-0000-0000")).toEqual({ included: false, foreign: 0 });
    expect(scan("account +82 10 0000 0000")).toEqual({ included: false, foreign: 1 });
    expect(scan("계좌 010-0000-0000")).toEqual({ included: false, foreign: 1 });
    expect(scan("Kia Sorento 2021 · 52,000 km · ₩3,850만 · USD 18,000.50", NONE)).toEqual({ included: false, foreign: 0 });
  });

  it("kit 0.12.9: the ERP's 견적번호 PI_ and the CRM's 탐색번호 INQ_ (yymmdd or yyyymmdd, a day that exists) are no account either - as G9_'s 계약번호", () => {
    const none = { included: false, foreign: 0 };
    expect(scan("견적 PI_260904-01 · 송금 후 PI_20261001-1 로 알려 주세요")).toEqual(none);
    expect(scan("Payment for P/I PI_261020-12 (your inquiry INQ_261025-001) received, thank you")).toEqual(none);
    expect(scan("송금 확인 — 탐색번호 INQ_20261025-001 · INQ_261025-1000")).toEqual(none);
    expect(scan("deposit for g9_261020-01, pi_261020-02 and inq_261025-003")).toEqual(none);
    // the chain in one reply: 탐색번호 → 견적번호 → 계약번호
    expect(scan("INQ_261025-001 → PI_261026-01 → G9_261027-01: please transfer the deposit")).toEqual(none);
    // not a day, or the number of the day too long (PI_: 1-3 digits, INQ_: 3-6) or too short: read by their digits
    expect(scan("입금 PI_20261332-01")).toEqual({ included: false, foreign: 1 });
    expect(scan("입금 PI_20261001-1112223334")).toEqual({ included: false, foreign: 1 });
    expect(scan("입금 INQ_261025-01")).toEqual({ included: false, foreign: 1 });
    expect(scan("입금 INQ_20261025-1234567")).toEqual({ included: false, foreign: 1 });
    expect(scan("입금 INQ_20261332-001")).toEqual({ included: false, foreign: 1 });
  });

  it("invisible characters: zero-width, direction marks and overrides, soft hyphen, BOM", () => {
    for (const ch of ["​", "‌", "‍", "‎", "‏", "‪", "‮", "⁦", "⁩", "­", "﻿", "⁠", "؜"]) expect(hasInvisible(`a${ch}b`), ch.codePointAt(0)!.toString(16)).toBe(true);
    expect(hasInvisible("Hello, 안녕하세요 — Привет ❤️ مرحبا")).toBe(false);
  });

  it("kit 0.12.0 review: blank characters that are not \\p{Cf} are refused too (CGJ, Hangul fillers, Khmer vowels, Mongolian selectors, Braille blank); emoji selectors stay", () => {
    for (const cp of [0x034f, 0x115f, 0x1160, 0x3164, 0xffa0, 0x2800, 0x17b4, 0x17b5, 0x180b, 0x180f]) {
      expect(hasInvisible(`1111222${String.fromCodePoint(cp)}333333`), cp.toString(16)).toBe(true);
    }
    expect(hasInvisible("Thanks 👍🏻 ✔️ 1️⃣")).toBe(false);
  });

  it("kit 0.12.0 review: a foreign account split by any dash, minus, slash, middle dot, comma, underscore, line break, 4+ spaces, a mark or a blank character is still found", () => {
    const seps = ["‐", "‑", "‒", "–", "—", "−", "⁃", "/", "·", "・", ",", "_", "'", "\n", " \n ", "    ", "͏", "️", "ㅤ", "ᅟ", "⠀", " / "];
    for (const s of seps) {
      const text = `Please pay to account 1111${s}222${s}333333`;
      expect(scanAccounts(text, SELLER, NONE), JSON.stringify(s)).toMatchObject({ included: false, foreign: 1, account: 1 });
    }
    // with no bank word near, a long run is still found (and read as a number, not an account)
    expect(scanAccounts("Ref: 1111‑222‑333333 thanks", SELLER, NONE)).toEqual({ included: false, foreign: 1, account: 0 });
    // G9's own account written with any separator is G9's
    for (const s of ["‑", "/", "–", " ", "_"]) expect(scanAccounts(`Account No.: 000${s}000${s}000000`, SELLER, NONE), s).toEqual({ included: true, foreign: 0, account: 0 });
    // a list with a comma and a space stays a list
    expect(scan("Lots 1023, 1045, 1102 and 1136")).toEqual({ included: false, foreign: 0 });
  });

  it("kit 0.12.0 review: G9's account as the ERP writes it counts whatever its separators - but not as part of a longer number", () => {
    const own = { sellerAccount: "(000)000-000000" };
    expect(scan("Account No.: (000)000-000000\nBeneficiary: G9 TEST", own)).toEqual({ included: true, foreign: 0 });
    // the ERP's writing without the literal: the "(" splits it, and the rest reads as a foreign account
    expect(scan("Account No.: (000)000-000000\nBeneficiary: G9 TEST")).toEqual({ included: false, foreign: 1 });
    // a longer number around it is not G9's
    expect(scan("Account No.: 9(000)000-0000009", own)).toEqual({ included: false, foreign: 1 });
    expect(scan("Account No.: 1-000-000-000000", { sellerAccount: "000-000-000000" })).toEqual({ included: false, foreign: 1 });
  });

  it("kit 0.12.0 review: numbers that are not accounts - a date with a time, an amount with its currency, a shipping number after its label or in B/L shape, G9's contract numbers, the VM's values", () => {
    const none = { included: false, foreign: 0 };
    expect(scan("입금 확인했습니다 (2026-10-17 10:30)")).toEqual(none);
    expect(scan("ETA 2026-11-02, payment due 2026-10-25 18:00 KST")).toEqual(none);
    expect(scan("payment at 10:30 2026-10-25")).toEqual(none);
    expect(scan("Сумма к оплате: 30 000 000 KRW")).toEqual(none);
    expect(scan("Payment: 30.000.000 KRW")).toEqual(none);
    expect(scan("Please pay USD 18,000.50 and ₩30,000,000")).toEqual(none);
    expect(scan("tracking number 1234567890")).toEqual(none);
    expect(scan("DHL 송장 번호: 1234567890")).toEqual(none);
    expect(scan("Your B/L number is ABCD1234567890")).toEqual(none);
    expect(scan("P/I G9_20261017-01 is ready. Please pay the deposit.")).toEqual(none);
    expect(scan("Hello Aibek 87000000001, the payment is received", { literals: ["Aibek 87000000001"] })).toEqual(none);
    // still refused: an amount shape next to the word account, a labelled number next to a bank word, an amount without currency
    expect(scanAccounts("account 30 000 000 KRW", SELLER, NONE)).toMatchObject({ foreign: 1, account: 1 });
    expect(scanAccounts("tracking 1234567890 - pay to it", SELLER, NONE)).toMatchObject({ foreign: 1 });
    expect(scanAccounts("deposit 30 000 000", SELLER, NONE)).toEqual({ included: false, foreign: 1, account: 0 });
    // a phone next to a payment word is refused with the neutral message; next to the word account, as an account
    expect(scanAccounts("송금 후 010-0000-0000 으로 연락 주세요", SELLER, NONE)).toEqual({ included: false, foreign: 1, account: 0 });
    expect(scanAccounts("계좌 010-0000-0000", SELLER, NONE)).toEqual({ included: false, foreign: 1, account: 1 });
  });

  it("kit 0.12.0 review: STUDIO addresses in a text - the site's hosts and preview channels, any case, with or without https", () => {
    const hosts = ["g9-promo.web.app", "g9-promo.firebaseapp.com"];
    expect(studioLinkCount("Photos: https://g9-promo.web.app", hosts)).toBe(1);
    expect(studioLinkCount("Photos: G9-PROMO.WEB.APP/x and g9-promo.firebaseapp.com.", hosts)).toBe(2);
    expect(studioLinkCount("preview https://g9-promo--crm-abc.web.app", hosts)).toBe(1);
    expect(studioLinkCount("evil-g9-promo.web.app g9-promo.web.app.evil.com https://example.test", hosts)).toBe(0);
  });
});

describe("with the database", () => {
  const crm = () => new CrmRepository(db);

  async function seller(account: string | null): Promise<void> {
    await db.query("INSERT INTO crm_erp_seller (id, bank, account, account_digits) VALUES (true, 'TEST BANK', $1, $2)", [account, (account ?? "").replace(/\D/gu, "")]);
  }

  it("checkDraftText: invisible characters and foreign accounts refused; G9's account included; the recipient's buyer phone, the mirror's contract numbers allowed", async () => {
    const { rows } = await db.query<{ id: string }>("INSERT INTO crm_erp_imports (source, file_name, status) VALUES ('file', 'x.json', 'ok') RETURNING import_id::text AS id");
    await db.query("INSERT INTO crm_erp_buyers (code, iso, name, phones, aliases, import_id) VALUES ('KZ.TEST BUYER', 'KZ', 'TEST BUYER', ARRAY['77000000001'], '[]', $1)", [rows[0]!.id]);
    await db.query(
      `INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, amount_krw, received_krw, status, import_id)
       VALUES ('V1', 'KZ.TEST BUYER', 'G9_20261001-1', '2026-10-01', 'Kia Sorento', 2021, 30000000, 0, '진행', $1)`,
      [rows[0]!.id],
    );
    await crm().upsertCustomer({ customer_id: "CTG-g0001", name: "Test", channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ('CTG-g0001', 'KZ.TEST BUYER', 'manual', 'test')");
    const p = { customerId: "CTG-g0001" };
    await expect(checkDraftText(db, "Hello​", p)).rejects.toThrow(INVISIBLE_REFUSED);
    // no seller row: an account is refused
    await expect(checkDraftText(db, "Account 000-000-000000", p)).rejects.toThrow(ACCOUNT_MISMATCH);
    await seller("000-000-000000");
    expect(await checkDraftText(db, "Account 000-000-000000", p)).toEqual({ account_included: true });
    await expect(checkDraftText(db, "Account 1111-222-333333", p)).rejects.toThrow(DraftGateError);
    expect(await checkDraftText(db, "Contract G9_20261001-1 · call +7 700 000 0001 for the transfer", p)).toEqual({ account_included: false });
    // kit 0.12.9: a reply quoting the 견적번호 and the 탐색번호 (in the mirror yet or not) is not refused
    expect(await checkDraftText(db, "P/I PI_261026-01 for your inquiry INQ_261025-001 - please transfer the deposit", p)).toEqual({ account_included: false });
    // kit 0.12.9: the mirror's 견적번호 too (a P/I-only document's PI_YYMMDD-NN), never a number next to a bank word that it does not hold
    await db.query("INSERT INTO crm_erp_contracts (erp_vid, buyer_code, status, pi_no, doc_vid, import_id) VALUES ('P1', 'KZ.TEST BUYER', '견적', 'PI_261010-01', 'P1', $1)", [rows[0]!.id]);
    expect(await checkDraftText(db, "Quote PI_261010-01 - the bank transfer details follow", p)).toEqual({ account_included: false });
    await expect(checkDraftText(db, "Quote PI_261099-01 - the bank transfer details follow", p)).rejects.toThrow(DraftGateError);
    // the amounts of the ERP rows a template uses
    expect(await checkDraftText(db, "deposit 30 000 000", { ...p, erpVids: ["V1"] })).toEqual({ account_included: false });
    // written as an amount but without its currency: refused, with the neutral message (not "a different account")
    await expect(checkDraftText(db, "deposit 30 000 000", p)).rejects.toThrow(NUMBER_REFUSED);
    expect(await checkDraftText(db, "deposit 30 000 000 KRW", p)).toEqual({ account_included: false });
    // the literals: the mirror's numbers, the typed B/L number, the ERP rows' texts and the name the VM puts in
    expect((await allowedValues(db, { ...p, erpVids: ["V1"], manual: { bl_no: "ABCD123456" } })).literals).toEqual(
      expect.arrayContaining(["G9_20261001-1", "ABCD123456", "Kia Sorento", "TEST BUYER"]),
    );
    expect((await allowedValues(db, p)).sellerAccount).toBe("000-000-000000");
    // a seller row without an account: refused again
    await db.query("UPDATE crm_erp_seller SET account = NULL, account_digits = ''");
    await expect(checkDraftText(db, "Account 000-000-000000", p)).rejects.toThrow(ACCOUNT_MISMATCH);
  });

  it("kit 0.12.0 review: checkDraftText - a STUDIO address only in a page link and only its own; a {{g9_bank}} type must hold G9's account", async () => {
    await crm().upsertCustomer({ customer_id: "CTG-s0001", name: "S", channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    await seller("000-000-000000");
    const p = { customerId: "CTG-s0001" };
    // the site's hosts are known before any page is on record
    expect(await studioHosts(db)).toEqual(["g9-promo.web.app", "g9-promo.firebaseapp.com"]);
    await expect(checkDraftText(db, "Photos of the cars we suggest: https://g9-promo.web.app", p)).rejects.toThrow(STUDIO_LINK_REFUSED);
    await expect(checkDraftText(db, "see G9-PROMO.firebaseapp.com", p)).rejects.toThrow(STUDIO_LINK_REFUSED);
    // a recorded live address on another host counts too
    await db.query(
      `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, created_at, updated_at)
       VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["ABC12345"]}', 'test', 'released', 'https://cars.example.test/p', now(), now(), now())`,
      ["d".repeat(32)],
    );
    await expect(checkDraftText(db, "https://cars.example.test/p", p)).rejects.toThrow(STUDIO_LINK_REFUSED);
    const page = { live_url: "https://g9-promo.web.app" };
    expect(await checkDraftText(db, "Photos: https://g9-promo.web.app", { ...p, webPage: page })).toEqual({ account_included: false });
    await expect(checkDraftText(db, "Photos: https://g9-promo.web.app and https://cars.example.test/p", { ...p, webPage: page })).rejects.toThrow(STUDIO_LINK_OTHER);
    // T04: G9's account must still be there, and the draft always carries it
    expect(await checkDraftText(db, "Account No.: 000-000-000000", { ...p, requireAccount: true })).toEqual({ account_included: true });
    await expect(checkDraftText(db, "Account No.: (see below)", { ...p, requireAccount: true })).rejects.toThrow(ACCOUNT_MISSING);
    await db.query("UPDATE crm_erp_seller SET account = '000/000/000000'");
    expect(await checkDraftText(db, "Account No.: 000/000/000000", { ...p, requireAccount: true })).toEqual({ account_included: true });
  });

  it("firstContacts: never a message (in, out or echo), no Telegram message from them, no dispatch sent", async () => {
    const messages = new MessageRepository(db);
    for (const id of ["CTG-f1", "CTG-f2", "CTG-f3", "CTG-f4"]) await crm().upsertCustomer({ customer_id: id, name: id, channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    await messages.insertMessage({ channel: "telegram", external_id: "b:1:2:3", direction: "echo", source: "live", customer_id: "CTG-f2", type: "text", sent_at: "2026-10-10T00:00:00Z", text: "hi" });
    await new TelegramRepository(db).upsertTgContact({ customer_id: "CTG-f3", tg_user_id: "7000000301" });
    await new TelegramRepository(db).touchTgInbound("CTG-f3", "2026-10-10T00:00:00Z");
    await crm().recordDispatch({ dispatch_id: "draft-f4", inquiry_id: null, channel: "telegram", created_at: "2026-10-10T00:00:00Z", kind: "draft", body: "x", recipient_ids: ["CTG-f4"] });
    expect([...(await firstContacts(db, ["CTG-f1", "CTG-f2", "CTG-f3", "CTG-f4"]))].sort()).toEqual(["CTG-f1", "CTG-f4"]);
    await db.query("UPDATE crm_dispatches SET status = 'approved', decided_by = 'approver@example.test', decided_at = now(), send_state = 'sent', sent_at = now()");
    expect([...(await firstContacts(db, ["CTG-f1", "CTG-f4", "", "CTG-f1"]))]).toEqual(["CTG-f1"]);
  });

  it("proposalWithdrawn (Q105): a marketing withdrawal always, an all withdrawal unless they wrote since; a later grant restores; a service withdrawal is the draft rule's", async () => {
    const messages = new MessageRepository(db);
    const tg = new TelegramRepository(db);
    for (const id of ["CTG-m", "CTG-a", "CTG-w", "CTG-g", "CTG-s"]) {
      await crm().upsertCustomer({ customer_id: id, name: id, channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
      await tg.upsertTgContact({ customer_id: id, tg_user_id: `70000004${id.length}${id.charCodeAt(4)}` });
    }
    const consent = (id: string, purpose: "marketing" | "all" | "service", status: "granted" | "revoked", at: string, evidence = `m-${id}-${at}`) =>
      messages.addConsent({ customer_id: id, channel: "whatsapp", purpose, status, method: "test", evidence, recorded_by: "test", at });
    await consent("CTG-m", "marketing", "revoked", "2026-10-05T00:00:00Z");
    await consent("CTG-a", "all", "revoked", "2026-10-05T00:00:00Z");
    await consent("CTG-w", "all", "revoked", "2026-10-05T00:00:00Z");
    await consent("CTG-g", "marketing", "revoked", "2026-10-05T00:00:00Z");
    await consent("CTG-g", "marketing", "granted", "2026-10-06T00:00:00Z");
    await consent("CTG-s", "service", "revoked", "2026-10-05T00:00:00Z");
    // all of them wrote after the withdrawals except CTG-a
    for (const id of ["CTG-m", "CTG-w", "CTG-g", "CTG-s"]) await tg.touchTgInbound(id, "2026-10-07T00:00:00Z");
    expect([...(await proposalWithdrawn(db, ["CTG-m", "CTG-a", "CTG-w", "CTG-g", "CTG-s"]))].sort()).toEqual(["CTG-a", "CTG-m"]);
    // a buyer is one person
    await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ('CTG-m', 'KZ.TEST BUYER', 'manual', 'test'), ('CTG-g', 'AE.EXAMPLE TRADING', 'manual', 'test')");
    expect(await buyerProposalWithdrawn(db, "KZ.TEST BUYER")).toBe(true);
    expect(await buyerProposalWithdrawn(db, "AE.EXAMPLE TRADING")).toBe(false);
    expect(isProposalDraft({ template: { purpose: "proposal" } })).toBe(true);
    expect(isProposalDraft({ web_page: { request_id: "x" } })).toBe(true);
    expect(isProposalDraft({ template: { purpose: "service" } })).toBe(false);
  });

  it("the STUDIO page link: released, https, within 14 days, made for this customer, still the newest release of its site, once in the text", async () => {
    const NOW = new Date("2026-10-17T03:00:00Z");
    await crm().upsertCustomer({ customer_id: "CTG-p1", name: "P1", channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    await crm().upsertCustomer({ customer_id: "CTG-p2", name: "P2", channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    const draft = (id: string, status: string, o: { live?: string | null; approved?: string | null } = {}) =>
      db.query(
        `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, counts, created_at, updated_at)
         VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["ABC12345"]}', 'test', $2, $3, $4, '{"vehicles": 1, "photos": 6}', '2026-10-10T00:00:00Z', '2026-10-10T00:00:00Z')`,
        [id, status, o.live ?? null, o.approved ?? null],
      );
    const link = (id: string, customer: string) => db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, $2, 'test')", [id, customer]);
    const A = "a".repeat(32);
    const B = "b".repeat(32);
    const C = "c".repeat(32);
    await draft(A, "ready");
    await link(A, "CTG-p1");
    await expect(pageLink(db, A, "CTG-p1", NOW)).rejects.toThrow(/아직 배포되지 않았습니다/u);
    await db.query("UPDATE crm_web_drafts SET status = 'released', live_url = 'http://g9-promo.web.app', approved_at = '2026-10-15T00:00:00Z' WHERE request_id = $1", [A]);
    await expect(pageLink(db, A, "CTG-p1", NOW)).rejects.toThrow(/https 페이지가 아닙니다/u);
    await db.query("UPDATE crm_web_drafts SET live_url = 'https://g9-promo.web.app' WHERE request_id = $1", [A]);
    expect(await pageLink(db, A, "CTG-p1", NOW)).toEqual({ request_id: A, live_url: "https://g9-promo.web.app", site_id: "g9-promo", released_at: "2026-10-15T00:00:00.000Z", audience: "public" });
    // kit 0.12.0 review (STUDIO-1): a page without a single photo (a VIS request of cars G9 has not shot) is no photo page
    await db.query(`UPDATE crm_web_drafts SET counts = '{"vehicles": 3, "photos": 0, "photosDropped": {"plateMasking": 0, "missing": 0}}' WHERE request_id = $1`, [A]);
    await expect(pageLink(db, A, "CTG-p1", NOW)).rejects.toThrow(PAGE_NO_PHOTOS);
    await db.query("UPDATE crm_web_drafts SET counts = '{}' WHERE request_id = $1", [A]);
    await expect(pageLink(db, A, "CTG-p1", NOW)).rejects.toThrow(PAGE_NO_PHOTOS);
    await db.query(`UPDATE crm_web_drafts SET counts = '{"vehicles": 1, "photos": 6}' WHERE request_id = $1`, [A]);
    // kit 0.12.0 review (STUDIO-4): a later release seen through the web's post outbox (a console release) - its own
    // release's post (written before the web answered the CRM) does not count
    const post = (id: string, at: string) =>
      db.query(
        `INSERT INTO crm_web_posts (site_id, post_id, release_id, url, title, posted_at, fetched_at, approval, state)
         VALUES ('g9-promo', $1, 'rel', 'https://g9-promo.web.app/en/', 'G9', $2, $2, 'crm', 'no-audience')`,
        [id, at],
      );
    await post("own", "2026-10-14T23:59:58Z");
    await post("other-site", "2026-10-16T00:00:00Z");
    await db.query("UPDATE crm_web_posts SET site_id = 'g9-other' WHERE post_id = 'other-site'");
    expect(await pageLink(db, A, "CTG-p1", NOW)).toMatchObject({ request_id: A });
    await post("console", "2026-10-15T06:00:00Z");
    await expect(pageLink(db, A, "CTG-p1", NOW)).rejects.toThrow(PAGE_NEWER);
    await db.query("DELETE FROM crm_web_posts");
    await expect(pageLink(db, A, "CTG-p2", NOW)).rejects.toThrow("이 고객을 위해 요청한 사진 페이지가 아닙니다");
    await expect(pageLink(db, A, "CTG-p1", new Date("2026-10-29T01:00:00Z"))).rejects.toThrow(/14일이 지난/u);
    await expect(pageLink(db, B, "CTG-p1", NOW)).rejects.toThrow("사진 페이지가 없습니다 — 화면을 새로 고치세요");
    // a newer release of the same site replaces what the address shows
    await draft(C, "released", { live: "https://g9-promo.web.app", approved: "2026-10-16T00:00:00Z" });
    await expect(pageLink(db, A, "CTG-p1", NOW)).rejects.toThrow(/더 새 배포가 있어/u);
    await link(C, "CTG-p1");
    const body = "See https://g9-promo.web.app\nThanks";
    expect(await checkPageLink(db, { request_id: C, live_url: "https://g9-promo.web.app" }, body, "CTG-p1", NOW)).toMatchObject({ request_id: C });
    await expect(checkPageLink(db, { request_id: C }, "no link", "CTG-p1", NOW)).rejects.toThrow("본문에 사진 페이지 주소가 정확히 한 번 있어야 합니다");
    await expect(checkPageLink(db, { request_id: C, live_url: "https://other.web.app" }, body, "CTG-p1", NOW)).rejects.toThrow(/주소가 바뀌었습니다/u);
    expect(urlCount("a https://x.web.app b https://x.web.app.", "https://x.web.app")).toBe(2);
    expect(urlCount("https://x.web.app/evil https://x.web.app.evil.com xhttps://x.web.app", "https://x.web.app")).toBe(0);
    expect(urlCount("(https://x.web.app), next", "https://x.web.app")).toBe(1);
  });

  it("kit 0.12.4 (STUDIO 0.3.0): a customer page links its own address while kept and not taken down - no newer-release rule, no 14 days; its release changes no public page; its addresses count as STUDIO addresses", async () => {
    const NOW = new Date("2026-10-17T03:00:00Z");
    await crm().upsertCustomer({ customer_id: "CTG-q1", name: "Q1", channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    await crm().upsertCustomer({ customer_id: "CTG-q2", name: "Q2", channel: "telegram", created_at: "2026-10-01T00:00:00Z" });
    const P = "d".repeat(32);
    const Q = "e".repeat(32);
    const PUB = "f".repeat(32);
    const PAGE = `https://g9-pages-test.web.app/p/${P.slice(0, 12)}/`;
    const draft = (id: string, o: { audience?: string; live?: string; page?: string | null; approved: string; expires?: string | null }) =>
      db.query(
        `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, counts, created_at, updated_at, audience, page_id, page_url, page_expires_at)
         VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["ABC12345"]}', 'test', 'released', $2, $3, '{"vehicles": 1, "photos": 6}', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z', $4, $5, $6, $7)`,
        [id, o.live ?? PAGE, o.approved, o.audience ?? "customer", (o.audience ?? "customer") === "customer" ? id.slice(0, 12) : null, o.page === undefined ? PAGE : o.page, o.expires ?? null],
      );
    const link = (id: string, customer: string) => db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, $2, 'test')", [id, customer]);
    // released 20 days ago (past the public 14 days), kept by STUDIO until the 20th
    await draft(P, { approved: "2026-09-27T00:00:00Z", expires: "2026-10-20T00:00:00Z" });
    await link(P, "CTG-q1");
    expect(await pageLink(db, P, "CTG-q1", NOW)).toEqual({ request_id: P, live_url: PAGE, site_id: "g9-promo", released_at: "2026-09-27T00:00:00.000Z", audience: "customer" });
    // a later public release, a later customer page, a web post: none changes what this page's own address shows
    await draft(PUB, { audience: "public", live: "https://g9-promo.web.app", page: null, approved: "2026-10-16T00:00:00Z" });
    await draft(Q, { approved: "2026-10-16T00:00:00Z", page: `https://g9-pages-test.web.app/p/${Q.slice(0, 12)}/`, live: `https://g9-pages-test.web.app/p/${Q.slice(0, 12)}/`, expires: "2026-10-31T00:00:00Z" });
    await db.query("INSERT INTO crm_web_posts (site_id, post_id, release_id, url, title, posted_at, fetched_at, approval, state) VALUES ('g9-promo', 'later', 'rel', 'https://g9-promo.web.app/en/', 'G9', '2026-10-16T06:00:00Z', '2026-10-16T06:00:00Z', 'crm', 'no-audience')");
    expect(await pageLink(db, P, "CTG-q1", NOW)).toMatchObject({ live_url: PAGE, audience: "customer" });
    // ... and a customer page's release is no newer release of the public site (the public page keeps its link)
    await link(PUB, "CTG-q1");
    await db.query("DELETE FROM crm_web_posts");
    expect(await pageLink(db, PUB, "CTG-q1", NOW)).toMatchObject({ live_url: "https://g9-promo.web.app", audience: "public" });
    // the body carries the page's own address once; the customer-pages host is a STUDIO host (no free-text link)
    expect(await checkPageLink(db, { request_id: P, live_url: PAGE }, `Photos: ${PAGE}`, "CTG-q1", NOW)).toMatchObject({ request_id: P });
    expect(await studioHosts(db)).toContain("g9-pages-test.web.app");
    await expect(checkDraftText(db, `see ${PAGE}`, { customerId: "CTG-q1" })).rejects.toThrow(STUDIO_LINK_REFUSED);
    // another customer: not theirs
    await expect(pageLink(db, P, "CTG-q2", NOW)).rejects.toThrow("이 고객을 위해 요청한 사진 페이지가 아닙니다");
    // no photo: not sent
    await db.query(`UPDATE crm_web_drafts SET counts = '{"vehicles": 1, "photos": 0}' WHERE request_id = $1`, [P]);
    await expect(pageLink(db, P, "CTG-q1", NOW)).rejects.toThrow(PAGE_NO_PHOTOS);
    await db.query(`UPDATE crm_web_drafts SET counts = '{"vehicles": 1, "photos": 6}' WHERE request_id = $1`, [P]);
    // past STUDIO's expiry; without one (none in the web's answer), 14 days after the release
    await expect(pageLink(db, P, "CTG-q1", new Date("2026-10-20T00:00:00Z"))).rejects.toThrow(PAGE_EXPIRED);
    await db.query("UPDATE crm_web_drafts SET page_expires_at = NULL WHERE request_id = $1", [P]);
    await expect(pageLink(db, P, "CTG-q1", NOW)).rejects.toThrow(PAGE_EXPIRED);
    expect(await pageLink(db, P, "CTG-q1", new Date("2026-10-10T00:00:00Z"))).toMatchObject({ request_id: P });
    await db.query("UPDATE crm_web_drafts SET page_expires_at = '2026-10-20T00:00:00Z' WHERE request_id = $1", [P]);
    // the removal at the deal's end: due, then done
    await db.query("UPDATE crm_web_drafts SET remove_at = '2026-10-17T02:00:00Z', remove_keep_days = 15 WHERE request_id = $1", [P]);
    await expect(pageLink(db, P, "CTG-q1", NOW)).rejects.toThrow(PAGE_REMOVE_DUE);
    expect(await pageLink(db, P, "CTG-q1", new Date("2026-10-17T01:00:00Z"))).toMatchObject({ request_id: P });
    await db.query("UPDATE crm_web_drafts SET removed_at = '2026-10-17T02:05:00Z' WHERE request_id = $1", [P]);
    await expect(pageLink(db, P, "CTG-q1", new Date("2026-10-17T01:00:00Z"))).rejects.toThrow(PAGE_REMOVED);
    // the texts say why and what to do, no value of the page
    for (const t of [PAGE_REMOVED, PAGE_REMOVE_DUE, PAGE_EXPIRED]) expect(t).toMatch(/다시 요청하세요$/u);
  });
});
