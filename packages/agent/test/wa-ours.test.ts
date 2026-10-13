import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MessageRepository, type Db } from "../src/storage/index.js";
import { WaOnboardingRepository } from "../src/storage/wa-onboarding.js";
import { accountNoticeFor, entryIsOurs } from "../src/whatsapp/ours.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { accountUpdateEnvelope, metaJson, textEnvelope, WABA_ID } from "./helpers/wa.js";

const PORTFOLIO = "300000000000003";
const OTHER = "100000000000999";

describe("whatsapp/ours.ts — one rule for webhook, worker and the sync gate", () => {
  it("our WABA id, or only account_update changes naming our WABA in waba_info", () => {
    expect(entryIsOurs({ id: WABA_ID, changes: [] }, WABA_ID)).toBe(true);
    expect(entryIsOurs({ id: PORTFOLIO, changes: [{ field: "account_update", value: { event: "PARTNER_ADDED", waba_info: { waba_id: WABA_ID } } }] }, WABA_ID)).toBe(true);
    for (const e of [
      { id: OTHER, changes: [{ field: "messages", value: {} }] },
      { id: PORTFOLIO, changes: [{ field: "account_update", value: { waba_info: { waba_id: OTHER } } }] },
      { id: PORTFOLIO, changes: [{ field: "account_update", value: {} }] },
      { id: PORTFOLIO, changes: [] },
      { id: PORTFOLIO, changes: [{ field: "account_update", value: { waba_info: { waba_id: WABA_ID } } }, { field: "messages", value: {} }] },
      { id: PORTFOLIO, changes: "x" },
      null,
    ]) expect(entryIsOurs(e as never, WABA_ID), JSON.stringify(e)).toBe(false);
    expect(accountNoticeFor([null, 1], WABA_ID)).toBe(false);
  });
});

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => db?.close());
beforeEach(async () => resetTestDb(db));

describe("webhookSeenSince", () => {
  it("counts our messages and a partner notice naming our WABA; not other accounts or the dashboard sample", async () => {
    const repo = new WaOnboardingRepository(db);
    const inbox = new MessageRepository(db);
    const since = new Date(Date.now() - 60_000).toISOString();
    await inbox.insertInbox(metaJson(accountUpdateEnvelope({ event: "PARTNER_ADDED", waba_info: { waba_id: OTHER } }, PORTFOLIO)));
    await inbox.insertInbox(metaJson({ object: "whatsapp_business_account", entry: [{ id: "0", changes: [{ field: "messages", value: { metadata: { phone_number_id: "123456123" } } }] }] }));
    expect(await repo.webhookSeenSince(WABA_ID, since)).toBeNull();
    const notice = await inbox.insertInbox(metaJson(accountUpdateEnvelope({ event: "PARTNER_ADDED", waba_info: { waba_id: WABA_ID } }, PORTFOLIO)));
    expect(await repo.webhookSeenSince(WABA_ID, since)).toMatchObject({ inbox_id: notice.id });
    const msg = await inbox.insertInbox(metaJson(textEnvelope({ id: "wamid.O2", from: "15550100009", body: "y", at: "2026-10-13T00:00:00Z" })));
    expect(await repo.webhookSeenSince(WABA_ID, since)).toMatchObject({ inbox_id: msg.id });
    // nothing after a later `since`
    expect(await repo.webhookSeenSince(WABA_ID, new Date(Date.now() + 60_000).toISOString())).toBeNull();
  });
});
