/**
 * The draft gates (kit 0.11.0, messages/gates.ts): the bank account check on every draft text (Q110 - NFKC, every
 * script's digits, invisible characters refused, IBANs, account-like runs near bank words in ko · en · ru · ar, long
 * runs anywhere, and what is not an account: contract numbers, B/L numbers, dates, the recipient's and its buyer's
 * phones, rendered amounts, years, web addresses, phone notation away from bank words), first contact (Q111), the
 * proposal consent rule (Q105) and the STUDIO page link (released, recent, for this customer, still the newest release,
 * once in the text). Synthetic data only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ACCOUNT_MISMATCH,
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
  pageLink,
  proposalWithdrawn,
  scanAccounts,
  scanText,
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
const scan = (text: string, allowed: { literals?: string[]; digits?: string[] } = {}, seller: string | null = SELLER) =>
  scanAccounts(text, seller, { literals: allowed.literals ?? [], digits: allowed.digits ?? [] });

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
    // unknown contract numbers near a bank word (입금) read as two account-like runs; as the mirror's numbers they are none
    expect(scan("계약 번호: G9_20261001-1 · 입금 확인 G9_260904-01")).toEqual({ included: false, foreign: 2 });
    expect(scan("계약 번호: G9_20261001-1 · 입금 확인 G9_260904-01", { literals: ["G9_20261001-1", "G9_260904-01"] })).toEqual({ included: false, foreign: 0 });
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

  it("invisible characters: zero-width, direction marks and overrides, soft hyphen, BOM", () => {
    for (const ch of ["​", "‌", "‍", "‎", "‏", "‪", "‮", "⁦", "⁩", "­", "﻿", "⁠", "؜"]) expect(hasInvisible(`a${ch}b`), ch.codePointAt(0)!.toString(16)).toBe(true);
    expect(hasInvisible("Hello, 안녕하세요 — Привет ❤️ مرحبا")).toBe(false);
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
    // the amounts of the ERP rows a template uses
    expect(await checkDraftText(db, "deposit 30 000 000", { ...p, erpVids: ["V1"] })).toEqual({ account_included: false });
    await expect(checkDraftText(db, "deposit 30 000 000", p)).rejects.toThrow(ACCOUNT_MISMATCH);
    expect((await allowedValues(db, { ...p, erpVids: ["V1"], manual: { bl_no: "ABCD123456" } })).literals).toEqual(["G9_20261001-1", "ABCD123456"]);
    // a seller row without an account: refused again
    await db.query("UPDATE crm_erp_seller SET account = NULL, account_digits = ''");
    await expect(checkDraftText(db, "Account 000-000-000000", p)).rejects.toThrow(ACCOUNT_MISMATCH);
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
        `INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, live_url, approved_at, created_at, updated_at)
         VALUES ($1, 'g9-promo', 'manual', '{"stockIds":["ABC12345"]}', 'test', $2, $3, $4, '2026-10-10T00:00:00Z', '2026-10-10T00:00:00Z')`,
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
    expect(await pageLink(db, A, "CTG-p1", NOW)).toEqual({ request_id: A, live_url: "https://g9-promo.web.app", site_id: "g9-promo", released_at: "2026-10-15T00:00:00.000Z" });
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
});
