/**
 * The ERP access point (PRD §3 D23, Q79; docs/ERP_INTERFACE.md): the outbox rows the deferred trigger writes for every
 * deal change (staff and automatic), the feed built from them under the erp-feed/0.2 contract, its order, cursor and
 * acknowledgement, the ERP key on a deal, `crm erp …` on the command line - and that no customer name, phone, e-mail or
 * note ever reaches the feed. A live PostgreSQL 16 block checks the read lock that keeps the feed gap-free while
 * changes commit concurrently. Synthetic data only.
 */
import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ERP_DOC_KINDS,
  ERP_DOC_STATES,
  ERP_DEAL_STATUSES,
  ERP_FEED_SCHEMA,
  ERP_PROPOSAL_KINDS,
  ERP_REF_RE,
  ERP_STAGE_COUNT,
  ErpChange,
  ErpDealSnapshot,
  ErpFeedItem,
  ErpFeedStatus,
} from "@crm/contracts";
import { main } from "../src/cli.js";
import { ErpBuyerRepository, type ContractRow, type ErpImportMeta } from "../src/erp/buyers.js";
import { buildBuyers } from "../src/cloud/buyers.js";
import { erpCommand, ErpError as CliErpError, statusLines } from "../src/erp/cli.js";
import { erpAutoStageFromEnv, erpDealSync, erpMoveNote } from "../src/erp/deal-stages.js";
import { docHolder, docIndex, docNumber, erpStageFacts, erpStageName, groupDocs, newestDocsFirst } from "../src/erp/docs.js";
import { ErpError, ErpFeed } from "../src/erp/feed.js";
import { parseErpLedger, PI_NO_RE, piNoOf, type ErpExtract } from "../src/erp/ledger.js";
import { CrmRepository, DEAL_DOCS, DEAL_STAGE_COUNT, DEAL_STATUSES, DealRepository, DOC_STATES, ERP_ACTOR, migrate, MIGRATIONS, openPglite, pgDb, PROPOSAL_KINDS, type Db } from "../src/storage/index.js";
import { DispatchApprovals } from "../src/v6/approvals.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { seedCloud, SEED_EMAIL, SEED_PHONE } from "./helpers/cloud-seed.js";
import { ledgerFile } from "./helpers/drive-mock.js";

const SCHEMAS = fileURLToPath(new URL("../../contracts/schemas/", import.meta.url));
const STAFF = "apps-script:staff@example.com";
const NOW = new Date("2026-10-13T03:00:00.000Z");
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 9, 11, h, m)).toISOString();
/** Nothing of the seeded customer (name "Test Aziz", phone, e-mail) and none of the notes may leave through the feed. */
const PRIVATE = ["Aziz", SEED_PHONE, SEED_PHONE.slice(1), SEED_EMAIL, "계약금", "전화", "secret note"];

let db: Db;
const feed = () => new ErpFeed(db, { now: () => NOW });

beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
});
afterAll(async () => db?.close());

/** A deal of the seeded customer C1 through create, proposal, payment, edit and a document step (5 changes). */
async function dealHistory(): Promise<{ inbound: string }> {
  const { inbound } = await seedCloud(db);
  const deals = new DealRepository(db);
  await deals.create({ customer_id: "C1", title: "쏘렌토 MQ4 2021", currency: "USD", offer_amount: 18400.5, message_id: inbound, note: `secret note ${SEED_PHONE}`, by: STAFF, at: at(2) });
  await deals.moveStage({ deal_id: "D-0001", stage: 3, proposal: "stock", by: STAFF, at: at(3) });
  await deals.moveStage({ deal_id: "D-0001", stage: 7, amount: 5520.25, paid_on: "2026-10-11", note: "계약금 Test Aziz", by: STAFF, at: at(4) });
  await deals.edit({ deal_id: "D-0001", changes: { pi_no: "PI-2026-0001", pi_amount: 18400, terms: "FOB Incheon", next_action: `Aziz ${SEED_PHONE} 에게 전화` }, by: STAFF, at: at(5) });
  await deals.moveStage({ deal_id: "D-0001", stage: 13, doc: { kind: "deregistration", state: "requested" }, by: STAFF, at: at(6) });
  return { inbound };
}

describe("ERP outbox and feed (erp-feed/0.2)", () => {
  it("has one item per deal change, with the deal as it stood after that change", async () => {
    const { inbound } = await dealHistory();
    const items = await feed().list();
    expect(items.map((i) => [i.id, i.event_id, i.kind, i.change.from_stage, i.change.to_stage, i.deal.stage])).toEqual([
      ["1", "1", "create", null, 1, 1],
      ["2", "2", "stage", 1, 3, 3],
      ["3", "3", "stage", 3, 7, 7],
      ["4", "4", "edit", null, null, 7],
      ["5", "5", "stage", 7, 13, 13],
    ]);
    const [create, proposal, payment, edit, doc] = items as [ErpFeedItem, ErpFeedItem, ErpFeedItem, ErpFeedItem, ErpFeedItem];
    expect(create).toEqual({
      schema: ERP_FEED_SCHEMA,
      id: "1",
      event_id: "1",
      at: at(2),
      kind: "create",
      actor: STAFF,
      deal_id: "D-0001",
      erp_ref: null,
      change: { from_stage: null, to_stage: 1, amount: null, paid_on: null, currency: null, has_note: true, message_id: inbound, data: {} },
      deal: {
        deal_id: "D-0001", customer_id: "C1", title: "쏘렌토 MQ4 2021", stage: 1, status: "open", currency: "USD", offer_amount: "18400.50", pi_no: null, pi_amount: null,
        received_amount: "0.00", terms: null, proposal: {}, docs: {}, erp_ref: null, created_at: at(2), updated_at: at(2), stage_at: at(2),
      },
      acked_at: null,
    });
    expect(proposal.change).toMatchObject({ data: { proposal: ["stock"] }, has_note: false, message_id: null });
    expect(proposal.deal).toMatchObject({ proposal: { stock: at(3) }, stage_at: at(3), received_amount: "0.00" });
    // a payment: exact decimal strings, the day and the deal's currency
    expect(payment.change).toEqual({ from_stage: 3, to_stage: 7, amount: "5520.25", paid_on: "2026-10-11", currency: "USD", has_note: true, message_id: null, data: {} });
    expect(payment.deal).toMatchObject({ stage: 7, received_amount: "5520.25", offer_amount: "18400.50" });
    // an edit: field names only; the values after it are in the snapshot, next_action is not in the feed at all
    expect([...edit.change.data.changed!].sort()).toEqual(["next_action", "pi_amount", "pi_no", "terms"]);
    expect(edit.deal).toMatchObject({ pi_no: "PI-2026-0001", pi_amount: "18400.00", terms: "FOB Incheon" });
    expect(Object.keys(edit.deal)).not.toContain("next_action");
    expect(Object.keys(edit.deal)).not.toContain("assignee");
    expect(doc.change.data).toEqual({ doc: { kind: "deregistration", state: "requested" } });
    expect(doc.deal.docs).toEqual({ deregistration: { state: "requested", at: at(6) } });
    // every item passes the contract as it travels (JSON), and nothing personal or free-text travels with it
    for (const item of items) expect(ErpFeedItem.parse(JSON.parse(JSON.stringify(item)))).toEqual(item);
    const wire = items.map((i) => JSON.stringify(i)).join("\n");
    for (const s of PRIVATE) expect(wire, s).not.toContain(s);
    expect(wire).toContain('"terms":"FOB Incheon"'); // the deal's own fields do travel
  });

  it("records the automatic moves (actor crm:auto) like staff changes", async () => {
    await seedCloud(db);
    const deals = new DealRepository(db);
    await deals.create({ customer_id: "C1", title: "쏘렌토", by: "kim", at: at(0) });
    expect(await deals.autoAdvance(at(2))).toEqual([{ deal_id: "D-0001", to: 2 }]);
    await new DispatchApprovals(new CrmRepository(db), () => at(3)).approve("D1", { by: "kim" });
    expect(await deals.autoAdvance(at(4))).toEqual([{ deal_id: "D-0001", to: 3 }]);
    const items = await feed().list();
    expect(items.map((i) => [i.kind, i.actor, i.at, i.change.from_stage, i.change.to_stage, i.change.has_note, i.deal.stage])).toEqual([
      ["create", "kim", at(0), null, 1, false, 1],
      ["stage", "crm:auto", at(2), 1, 2, true, 2],
      ["stage", "crm:auto", at(4), 2, 3, true, 3],
    ]);
    expect(items[2]!.change.data).toEqual({ proposal: ["stock", "price"] });
    expect(items[2]!.deal.proposal).toEqual({ stock: at(4), price: at(4) });
    expect(JSON.stringify(items)).not.toContain("자동"); // the automatic notes stay in the CRM
  });

  it("takes the snapshot at commit, after every statement of the change; a rolled-back change leaves nothing", async () => {
    await seedCloud(db);
    await new DealRepository(db).create({ customer_id: "C1", title: "쏘렌토", by: "kim", at: at(0) });
    await db.transaction(async (tx) => {
      await tx.query("INSERT INTO crm_deal_events (deal_id, at, actor, kind, data) VALUES ('D-0001', $1, 'kim', 'edit', $2)", [at(1), JSON.stringify({ changed: { title: { from: "쏘렌토", to: "쏘렌토 MQ4" } } })]);
      await tx.query("UPDATE crm_deals SET title = '쏘렌토 MQ4', updated_at = $1 WHERE deal_id = 'D-0001'", [at(1)]);
    });
    await expect(
      db.transaction(async (tx) => {
        await tx.query("INSERT INTO crm_deal_events (deal_id, at, actor, kind) VALUES ('D-0001', $1, 'kim', 'edit')", [at(2)]);
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    const items = await feed().list();
    expect(items.map((i) => [i.id, i.kind, i.deal.title, i.deal.updated_at])).toEqual([
      ["1", "create", "쏘렌토", at(0)],
      ["2", "edit", "쏘렌토 MQ4", at(1)],
    ]);
    expect(items[1]!.change.data).toEqual({ changed: ["title"] });
  });

  it("reads in outbox order from a cursor, within the limit", async () => {
    await dealHistory();
    const f = feed();
    const ids = async (o: Parameters<ErpFeed["list"]>[0]) => (await f.list(o)).map((i) => i.id);
    expect(await ids({ limit: 2 })).toEqual(["1", "2"]);
    expect(await ids({ after: "2", limit: 2 })).toEqual(["3", "4"]);
    expect(await ids({ after: 4 })).toEqual(["5"]);
    expect(await ids({ after: "5" })).toEqual([]);
    expect(await ids({ after: "0", limit: 1000 })).toEqual(["1", "2", "3", "4", "5"]);
    expect(await ids({ limit: 1 })).toEqual(["1"]);
    for (const limit of [0, 1001, 1.5, -1, Number.NaN]) await expect(f.list({ limit }), String(limit)).rejects.toThrow(ErpError);
    for (const after of ["-1", "abc", "1e3", "01", " ", "99999999999999999999", "9223372036854775808"]) await expect(f.list({ after }), after).rejects.toThrow(ErpError);
    await expect(f.list({ after: -1 })).rejects.toThrow(ErpError);
    expect(await ids({ after: "9223372036854775807" })).toEqual([]);
  });

  it("acknowledges up to an id, once; unacknowledged items stay in the feed", async () => {
    await dealHistory();
    const f = feed();
    expect(await f.ack({ upto: "2", by: "erp" })).toBe(2);
    expect(await f.ack({ upto: "2" })).toBe(0); // idempotent
    expect((await f.list()).map((i) => i.id)).toEqual(["3", "4", "5"]);
    const all = await f.list({ includeAcked: true });
    expect(all.map((i) => i.acked_at)).toEqual([NOW.toISOString(), NOW.toISOString(), null, null, null]);
    expect(await f.status()).toEqual({ schema: ERP_FEED_SCHEMA, pending: 3, acked: 2, oldest_pending_at: expect.any(String), last_acked_at: NOW.toISOString(), linked_deals: 0 });
    expect(await f.ack({ upto: 100, by: "erp-connector" })).toBe(3);
    const by = await db.query<{ acked_by: string }>("SELECT acked_by FROM crm_erp_outbox ORDER BY id");
    expect(by.rows.map((r) => r.acked_by)).toEqual(["erp", "erp", "erp-connector", "erp-connector", "erp-connector"]);
    // a later change is a new pending item; acknowledging the old range again does not touch it
    await new DealRepository(db).edit({ deal_id: "D-0001", changes: { status: "hold" }, by: STAFF, at: at(7) });
    expect(await f.ack({ upto: "5" })).toBe(0);
    expect((await f.list()).map((i) => [i.id, i.deal.status])).toEqual([["6", "hold"]]);
    expect(await f.status()).toMatchObject({ pending: 1, acked: 5 });
    for (const bad of ["", "  ", "x".repeat(81), "a\nb", "a\u0007b"]) await expect(f.ack({ upto: "6", by: bad }), JSON.stringify(bad)).rejects.toThrow(ErpError);
    for (const bad of ["x", "-1", "1.0", ""]) await expect(f.ack({ upto: bad }), bad).rejects.toThrow(ErpError);
    expect(await f.ack({ upto: "6", by: "가".repeat(80) })).toBe(1);
  });

  it("links an ERP key to one deal, records the link as a change, and refuses bad or taken keys", async () => {
    await dealHistory();
    await new DealRepository(db).create({ customer_id: "C1", title: "투싼", by: STAFF, at: at(7) }); // D-0002, item 6
    const f = feed();
    expect(await f.link("D-0001", "INV-2026/001", "erp")).toEqual({ deal_id: "D-0001", erp_ref: "INV-2026/001", previous: null, changed: true });
    let items = await f.list();
    const link = items.at(-1)!;
    expect(link).toMatchObject({ id: "7", kind: "edit", actor: "erp", at: NOW.toISOString(), deal_id: "D-0001", erp_ref: "INV-2026/001", change: { has_note: false, data: { changed: ["erp_ref"] } } });
    expect(link.deal).toMatchObject({ erp_ref: "INV-2026/001", stage: 13, updated_at: NOW.toISOString() });
    // older items of the deal carry today's key on top, the key of their time in the snapshot
    expect(items[0]).toMatchObject({ deal_id: "D-0001", erp_ref: "INV-2026/001", deal: { erp_ref: null } });
    expect(items[5]).toMatchObject({ deal_id: "D-0002", erp_ref: null });
    // the same key again: nothing recorded
    expect(await f.link("D-0001", "INV-2026/001")).toMatchObject({ changed: false });
    expect((await f.list()).length).toBe(7);
    // one deal per key (kit 0.12.9, Q171: the other deal by its title, never its D-number)
    await expect(f.link("D-0002", "INV-2026/001")).rejects.toThrow(new ErpError("ERP 참조 INV-2026/001: 이미 다른 거래 '쏘렌토 MQ4 2021' 에 연결되어 있습니다"));
    // another key replaces the old one
    expect(await f.link("D-0001", "INV-2026/002", "erp")).toEqual({ deal_id: "D-0001", erp_ref: "INV-2026/002", previous: "INV-2026/001", changed: true });
    expect(await f.link("D-0002", "INV-2026/001", "erp")).toMatchObject({ changed: true, previous: null });
    items = await f.list();
    expect(items.map((i) => [i.id, i.deal_id, i.erp_ref, i.deal.erp_ref]).slice(-2)).toEqual([
      ["8", "D-0001", "INV-2026/002", "INV-2026/002"],
      ["9", "D-0002", "INV-2026/001", "INV-2026/001"],
    ]);
    expect(await f.status()).toMatchObject({ linked_deals: 2, pending: 9 });
    // the column CHECK, checked first
    for (const ref of ["-abc", "a b", "x".repeat(65), "가나", "", "INV#1", "a\nb"]) await expect(f.link("D-0001", ref), ref).rejects.toThrow(ErpError);
    for (const id of ["12", "D-12", "d-0001", ""]) await expect(f.link(id, "INV-1"), id).rejects.toThrow(ErpError);
    await expect(f.link("D-9999", "INV-9")).rejects.toThrow(new ErpError("없는 거래입니다: D-9999"));
    await expect(f.link("D-0001", "INV-9", "")).rejects.toThrow(ErpError);
    for (const ok of ["a", "A1.b_c:d/e-f", "x".repeat(64)]) expect(ERP_REF_RE.test(ok), ok).toBe(true);
    // the deal log the screen shows has the link with its actor
    const ev = await new DealRepository(db).listEvents(["D-0001"]);
    expect(ev[0]).toMatchObject({ kind: "edit", actor: "erp", data: { changed: { erp_ref: { from: "INV-2026/001", to: "INV-2026/002" } } } });
    // a key on the wrong deal comes off again (recorded); a deal without a key is left as it is
    expect(await f.unlink("D-0002", "kim")).toEqual({ deal_id: "D-0002", erp_ref: null, previous: "INV-2026/001", changed: true });
    expect(await f.unlink("D-0002")).toMatchObject({ changed: false, previous: null });
    const off = (await f.list()).at(-1)!;
    expect(off).toMatchObject({ id: "10", kind: "edit", actor: "kim", deal_id: "D-0002", erp_ref: null, deal: { erp_ref: null }, change: { data: { changed: ["erp_ref"] } } });
    expect(await f.link("D-0001", "INV-2026/001", "erp")).toMatchObject({ changed: true, previous: "INV-2026/002" });
    await expect(f.unlink("D-9999")).rejects.toThrow(new ErpError("없는 거래입니다: D-9999"));
    for (const id of ["12", "d-0001", ""]) await expect(f.unlink(id), id).rejects.toThrow(ErpError);
  });

  it("counts pending, acknowledged and linked for g9crm status", async () => {
    const f = feed();
    const empty = await f.status();
    expect(empty).toEqual({ schema: ERP_FEED_SCHEMA, pending: 0, acked: 0, oldest_pending_at: null, last_acked_at: null, linked_deals: 0 });
    expect(statusLines(empty, true)).toEqual(["확인 전 0건 · 확인함 0건 · ERP 참조가 있는 거래 0건 — 아직 읽는 ERP 없음"]);
    await dealHistory();
    await f.ack({ upto: "3" });
    await f.link("D-0001", "SO-77");
    const s = await f.status();
    expect(s).toMatchObject({ pending: 3, acked: 3, last_acked_at: NOW.toISOString(), linked_deals: 1 });
    expect(Date.parse(s.oldest_pending_at!)).not.toBeNaN();
    expect(statusLines(s, true)).toEqual([`확인 전 3건 (가장 오래된 변경 ${kstOf(s.oldest_pending_at!)}) · 확인함 3건 (마지막 2026-10-13 12:00 KST) · ERP 참조가 있는 거래 1건`]);
    const full = statusLines(s, false);
    expect(full).toHaveLength(4);
    expect(full[0]).toContain(ERP_FEED_SCHEMA);
  });

  it("kit 0.12.8 ②: a deal made from an inquiry keeps it (number, 탐색 대상) on the deal only - the feed's snapshot stays erp-feed/0.2's strict shape", async () => {
    await seedCloud(db);
    const deals = new DealRepository(db);
    const d = await deals.create({ customer_id: "C1", title: "쏘렌토", inquiry_id: "Q1", target: "기아 쏘렌토 › 전 세대", by: STAFF, at: at(2) });
    expect(d).toMatchObject({ inquiry_id: "Q1", inquiry_no: "INQ_261011-001", target: "기아 쏘렌토 › 전 세대" });
    const items = await feed().list();
    expect(items).toHaveLength(1);
    expect(ErpFeedItem.parse(items[0])).toEqual(items[0]);
    expect(ErpDealSnapshot.parse(items[0]!.deal)).toEqual(items[0]!.deal);
    expect(JSON.stringify(items)).not.toMatch(/INQ[_-]|inquiry|탐색/u);
  });
});

describe("migration 009 on a database that already has deals (kit 0.7.0)", () => {
  it("puts each existing deal in the feed once - its latest change, the deal as it is now - and then every new change", async () => {
    const old = await openPglite();
    try {
      await migrate(old, MIGRATIONS.filter((m) => m.version < "009"));
      await seedCloud(old);
      const deals = new DealRepository(old);
      await deals.create({ customer_id: "C1", title: "쏘렌토", currency: "USD", by: STAFF, at: at(1) }); // D-0001
      await deals.moveStage({ deal_id: "D-0001", stage: 4, by: STAFF, at: at(2) });
      await deals.edit({ deal_id: "D-0001", changes: { pi_no: "PI-7", pi_amount: 12500 }, by: STAFF, at: at(3) });
      await deals.create({ customer_id: "C1", title: "투싼", by: STAFF, at: at(4) }); // D-0002
      expect(await migrate(old)).toEqual(["009_erp_access", "010_telegram", "011_buyers", "012_web_posts", "013_web_drafts", "014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
      const f = new ErpFeed(old, { now: () => NOW });
      const items = await f.list();
      expect(items.map((i) => [i.deal_id, i.kind, i.event_id, i.at])).toEqual([
        ["D-0001", "edit", "3", at(3)],
        ["D-0002", "create", "4", at(4)],
      ]);
      expect(items[0]!.deal).toMatchObject({ stage: 4, pi_no: "PI-7", pi_amount: "12500.00", currency: "USD", erp_ref: null });
      for (const i of items) expect(ErpFeedItem.parse(i)).toEqual(i);
      // from here on, every change
      await deals.moveStage({ deal_id: "D-0002", stage: 2, by: STAFF, at: at(5) });
      expect((await f.list()).map((i) => [i.deal_id, i.kind])).toEqual([["D-0001", "edit"], ["D-0002", "create"], ["D-0002", "stage"]]);
    } finally {
      await old.close();
    }
  });
});

describe("migration 019 (kit 0.12.6): the 14-stage table → 13 stages", () => {
  it("renumbers the deals, their history and every feed row - acknowledged ones too; one edit event (stage from → to) on each deal it moved, in the feed with the new number; a read from the start is all erp-feed/0.2", async () => {
    const old = await openPglite();
    try {
      await migrate(old, MIGRATIONS.filter((m) => m.version < "019"));
      await seedCloud(old);
      const deals = new DealRepository(old);
      // kit 0.12.5's table: 9 대금 확인 · 10 완납 확인 · 11 계약 완료 · 12 선적 대기 · 13 출고 · 14 서류
      for (const [i, stage] of [9, 10, 11, 12, 13, 13].entries()) {
        await deals.create({ customer_id: "C1", title: `차량 ${i + 1}`, by: STAFF, at: at(1) });
        await deals.moveStage({ deal_id: `D-000${i + 1}`, stage, by: STAFF, at: at(2) });
      }
      await old.query("UPDATE crm_deals SET stage = 14 WHERE deal_id = 'D-0006'");
      await old.query("INSERT INTO crm_deal_events (deal_id, at, actor, kind, from_stage, to_stage) VALUES ('D-0006', $1, $2, 'stage', 13, 14)", [at(3), STAFF]);
      await old.query(`INSERT INTO crm_deal_events (deal_id, at, actor, kind, data) VALUES ('D-0006', $1, $2, 'edit', '{"changed":{"terms":{"from":null,"to":"FOB"}}}')`, [at(3, 30), STAFF]);
      // the ERP has read everything but D-0006's last change at 14 (kit 0.12.5's feed) - D-0002's move to 10 and D-0006's
      // to 14 among the rows it acknowledged
      await old.query("UPDATE crm_erp_outbox SET acked_at = $1, acked_by = 'erp' WHERE id < (SELECT max(id) FROM crm_erp_outbox)", [at(4)]);
      const f = new ErpFeed(old, { now: () => NOW });
      const last = (await old.query<{ id: string }>("SELECT max(id)::text AS id FROM crm_deal_events")).rows[0]!.id;
      expect(await migrate(old)).toEqual(["019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
      const stages = await old.query<{ deal_id: string; stage: number }>("SELECT deal_id, stage FROM crm_deals ORDER BY deal_id");
      expect(stages.rows.map((r) => [r.deal_id, r.stage])).toEqual([["D-0001", 9], ["D-0002", 9], ["D-0003", 9], ["D-0004", 11], ["D-0005", 12], ["D-0006", 13]]);
      const moves = await old.query<{ deal_id: string; from_stage: number; to_stage: number }>("SELECT deal_id, from_stage, to_stage FROM crm_deal_events WHERE kind = 'stage' ORDER BY id");
      expect(moves.rows.map((r) => [r.deal_id, r.from_stage, r.to_stage])).toEqual([["D-0001", 1, 9], ["D-0002", 1, 9], ["D-0003", 1, 9], ["D-0004", 1, 11], ["D-0005", 1, 12], ["D-0006", 1, 12], ["D-0006", 12, 13]]);
      const notes = await old.query<{ deal_id: string; actor: string; kind: string; note: string; data: unknown }>("SELECT deal_id, actor, kind, note, data FROM crm_deal_events WHERE id > $1::bigint ORDER BY id", [last]);
      const note = (deal_id: string, text: string, from: number, to: number) => ({ deal_id, actor: "crm:migrate", kind: "edit", note: `단계 표 14 → 13: ${text}`, data: { changed: { stage: { from, to } } } });
      expect(notes.rows).toEqual([
        note("D-0002", "10 완납 확인 → 9 대금 완납", 10, 9),
        note("D-0003", "11 계약 완료 → 9 대금 완납", 11, 9),
        note("D-0004", "선적 대기 12 → 11 (번호만)", 12, 11),
        note("D-0005", "출고 13 → 12 (번호만)", 13, 12),
        note("D-0006", "서류 14 → 13 (번호만)", 14, 13),
      ]);
      // the feed: the row not acknowledged renumbered, then the five edits with the new numbers - all valid erp-feed/0.2
      const items = await f.list();
      expect(items.map((i) => [i.deal_id, i.kind, i.deal.stage, i.change.data.changed ?? null])).toEqual([
        ["D-0006", "edit", 13, ["terms"]],
        ["D-0002", "edit", 9, ["stage"]],
        ["D-0003", "edit", 9, ["stage"]],
        ["D-0004", "edit", 11, ["stage"]],
        ["D-0005", "edit", 12, ["stage"]],
        ["D-0006", "edit", 13, ["stage"]],
      ]);
      for (const i of items) expect(ErpFeedItem.parse(i)).toEqual(i);
      // acknowledged rows are renumbered as well (old 10 → 9, old 14 → 13): read again from the start (--after 0), every
      // item is valid erp-feed/0.2 and a stage move's snapshot stands at the stage the move went to
      const ackedOld = await old.query<{ stage: number }>("SELECT (deal->>'stage')::int AS stage FROM crm_erp_outbox WHERE acked_at IS NOT NULL AND kind = 'stage' ORDER BY id");
      expect(ackedOld.rows.map((r) => r.stage)).toEqual([9, 9, 9, 11, 12, 12, 13]);
      const all = await f.list({ after: "0", includeAcked: true });
      expect(all).toHaveLength(19); // 6 creates · 7 moves · the edit at 14 · 5 notes
      for (const i of all) expect(ErpFeedItem.parse(i)).toEqual(i);
      const moved = all.filter((i) => i.kind === "stage");
      expect(moved.map((i) => [i.deal_id, i.acked_at !== null, i.change.from_stage, i.change.to_stage, i.deal.stage])).toEqual([
        ["D-0001", true, 1, 9, 9],
        ["D-0002", true, 1, 9, 9],
        ["D-0003", true, 1, 9, 9],
        ["D-0004", true, 1, 11, 11],
        ["D-0005", true, 1, 12, 12],
        ["D-0006", true, 1, 12, 12],
        ["D-0006", true, 12, 13, 13],
      ]);
      for (const i of all) expect(i.deal.stage).toBeLessThanOrEqual(ERP_STAGE_COUNT);
      await expect(old.query("UPDATE crm_deals SET stage = 14 WHERE deal_id = 'D-0001'")).rejects.toThrow(/crm_deals_stage_check/);
      await expect(old.query("SELECT dereg_date FROM crm_erp_contracts")).resolves.toBeTruthy();
    } finally {
      await old.close();
    }
  });
});

const kstOf = (iso: string) => `${new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 16).replace("T", " ")} KST`;

describe("erp-feed/0.2 contract", () => {
  const item = (): ErpFeedItem => ({
    schema: ERP_FEED_SCHEMA,
    id: "1",
    event_id: "1",
    at: at(2),
    kind: "stage",
    actor: STAFF,
    deal_id: "D-0001",
    erp_ref: null,
    change: { from_stage: 3, to_stage: 7, amount: "5520.25", paid_on: "2026-10-11", currency: "USD", has_note: true, message_id: "M-0123456789abcdef", data: {} },
    deal: {
      deal_id: "D-0001", customer_id: "CWA-0a1b2c3d4e", title: "쏘렌토", stage: 7, status: "open", currency: "USD", offer_amount: "18400.50", pi_no: null, pi_amount: null,
      received_amount: "5520.25", terms: null, proposal: {}, docs: {}, erp_ref: null, created_at: at(1), updated_at: at(2), stage_at: at(2),
    },
    acked_at: null,
  });

  it("accepts a well-formed item and rejects anything beyond its fields", () => {
    expect(ErpFeedItem.parse(item())).toEqual(item());
    const bad = (mutate: (x: Record<string, any>) => void) => {
      const x = JSON.parse(JSON.stringify(item())) as Record<string, any>;
      mutate(x);
      return ErpFeedItem.safeParse(x).success;
    };
    // no customer details, no notes, no extra keys anywhere
    expect(bad((x) => (x.deal.customer_name = "Test Aziz"))).toBe(false);
    expect(bad((x) => (x.customer = { name: "Test Aziz", phone: SEED_PHONE }))).toBe(false);
    expect(bad((x) => (x.change.note = "계약금"))).toBe(false);
    expect(bad((x) => (x.deal.next_action = "call"))).toBe(false);
    expect(bad((x) => (x.change.data.changed = { pi_no: { from: null, to: "PI-1" } }))).toBe(false);
    expect(bad((x) => (x.deal.proposal.other = at(1)))).toBe(false);
    // amounts are two-decimal strings, never numbers
    expect(bad((x) => (x.change.amount = 5520.25))).toBe(false);
    for (const a of ["5520.2", "5520", "05.00", "-1.00", "1e3", "1234567890123.00"]) expect(bad((x) => (x.deal.offer_amount = a)), a).toBe(false);
    for (const a of ["0.00", "999999999999.99"]) expect(bad((x) => (x.deal.offer_amount = a)), a).toBe(true);
    // ids, times, stages, schema
    expect(bad((x) => (x.id = 1))).toBe(false);
    expect(bad((x) => (x.at = "2026-10-11T02:00:00+09:00"))).toBe(false);
    expect(bad((x) => (x.deal.stage = 14))).toBe(false); // 13 stages since erp-feed/0.2 (kit 0.12.6)
    expect(bad((x) => (x.schema = "erp-feed/0.1"))).toBe(false);
    expect(bad((x) => (x.erp_ref = "bad ref"))).toBe(false);
    // limits count characters as PostgreSQL does: 120 Hangul or 120 astral characters fit, 121 do not
    expect(bad((x) => (x.deal.title = "가".repeat(120)))).toBe(true);
    expect(bad((x) => (x.deal.title = "🚗".repeat(120)))).toBe(true);
    expect(bad((x) => (x.deal.title = "🚗".repeat(121)))).toBe(false);
  });

  it("names the CRM's own values: stages, statuses, proposal and document kinds", () => {
    expect(ERP_STAGE_COUNT).toBe(DEAL_STAGE_COUNT);
    expect([...ERP_DEAL_STATUSES]).toEqual([...DEAL_STATUSES]);
    expect([...ERP_PROPOSAL_KINDS]).toEqual([...PROPOSAL_KINDS]);
    expect([...ERP_DOC_KINDS]).toEqual([...DEAL_DOCS]);
    expect([...ERP_DOC_STATES]).toEqual([...DOC_STATES]);
    expect(ErpChange.safeParse(item().change).success).toBe(true);
    expect(ErpDealSnapshot.safeParse(item().deal).success).toBe(true);
    expect(ErpFeedStatus.safeParse({ schema: ERP_FEED_SCHEMA, pending: 0, acked: 0, oldest_pending_at: null, last_acked_at: null, linked_deals: 0, extra: 1 }).success).toBe(false);
  });

  it("is exported as JSON Schema for a non-TypeScript ERP connector, closed to unknown keys", () => {
    for (const name of ["ErpFeedItem", "ErpChange", "ErpDealSnapshot", "ErpFeedStatus", "ErpDecimal", "ErpRef"]) expect(existsSync(`${SCHEMAS}${name}.schema.json`), name).toBe(true);
    const s = JSON.parse(readFileSync(`${SCHEMAS}ErpFeedItem.schema.json`, "utf8")) as { properties: Record<string, { const?: string; properties?: Record<string, unknown>; additionalProperties?: boolean }>; required: string[]; additionalProperties: boolean };
    expect(s.additionalProperties).toBe(false);
    expect(s.properties.schema!.const).toBe(ERP_FEED_SCHEMA);
    expect(s.required).toEqual(["schema", "id", "event_id", "at", "kind", "actor", "deal_id", "erp_ref", "change", "deal", "acked_at"]);
    expect(s.properties.deal!.additionalProperties).toBe(false);
    expect(Object.keys(s.properties.deal!.properties!)).not.toContain("next_action");
    expect(s.properties.change!.additionalProperties).toBe(false);
    expect(Object.keys(s.properties.change!.properties!)).not.toContain("note");
  });
});

describe("crm erp", () => {
  const cli = async (sub: string | undefined, args: string[] = [], values: Record<string, string | boolean | undefined> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    let opened = 0;
    const code = await erpCommand(sub, args, values, {}, {
      openDb: async () => {
        opened += 1;
        return { ...db, close: async () => {} };
      },
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      now: () => NOW,
    });
    return { code, out, err, opened };
  };

  it("feed: JSON lines on stdout and one Korean line on stderr; --after re-reads acknowledged items", async () => {
    await dealHistory();
    let r = await cli("feed", [], { limit: "2" });
    expect(r.code).toBe(0);
    expect(r.out.map((l) => ErpFeedItem.parse(JSON.parse(l)).id)).toEqual(["1", "2"]);
    expect(r.err).toEqual(["ERP 피드 2건 (번호 1 ~ 2) — 확인 전 모두 5건 · 받은 뒤 erp ack --upto 2 · 더 있을 수 있음 — 이어서 --after 2"]);
    r = await cli("ack", [], { upto: "2" });
    expect(r.out).toEqual(["ERP 피드 확인: 2건 (번호 2 까지, erp) · 남은 확인 전 3건"]);
    r = await cli("ack", [], { upto: "2", by: "erp-test" });
    expect(r.out).toEqual(["ERP 피드 확인: 새로 확인한 항목 없음 (번호 2 까지, erp-test) · 남은 확인 전 3건"]);
    r = await cli("feed");
    expect(r.out.map((l) => (JSON.parse(l) as ErpFeedItem).id)).toEqual(["3", "4", "5"]);
    expect(r.err).toEqual(["ERP 피드 3건 (번호 3 ~ 5) — 확인 전 모두 3건 · 받은 뒤 erp ack --upto 5"]);
    r = await cli("feed", [], { after: "0", limit: "3" });
    expect(r.out.map((l) => (JSON.parse(l) as ErpFeedItem).acked_at === null)).toEqual([false, false, true]);
    expect(r.err).toEqual(["ERP 피드 3건 (번호 1 ~ 3) — 번호 0 다음부터, 확인한 것 포함 · 더 있을 수 있음 — 이어서 --after 3"]);
    await cli("ack", [], { upto: "5" });
    r = await cli("feed");
    expect([r.out, r.err]).toEqual([[], ["ERP 피드 0건 — 확인 전 변경 없음"]]);
    const all = (await cli("feed", [], { after: "0" })).out.join("\n");
    for (const s of PRIVATE) expect(all, s).not.toContain(s);
  });

  it("link and status", async () => {
    await dealHistory();
    expect((await cli("link", ["D-0001", "INV-1"])).out).toEqual(["거래 D-0001 ↔ ERP 참조 INV-1 연결됨 (erp)"]);
    expect((await cli("link", ["D-0001", "INV-1"])).out).toEqual(["거래 D-0001: 이미 ERP 참조 INV-1 에 연결되어 있음 (바뀐 것 없음)"]);
    expect((await cli("link", ["D-0001", "INV-2"], { by: "kim" })).out).toEqual(["거래 D-0001 의 ERP 참조를 바꿨습니다: INV-1 → INV-2 (kim)"]);
    expect((await cli("unlink", ["D-0001"])).out).toEqual(["거래 D-0001 의 ERP 참조 INV-2 를 뺐습니다 (erp)"]);
    expect((await cli("unlink", ["D-0001"])).out).toEqual(["거래 D-0001: ERP 참조가 없음 (바뀐 것 없음)"]);
    expect((await cli("link", ["D-0001", "INV-2"], { by: "kim" })).out).toEqual(["거래 D-0001 ↔ ERP 참조 INV-2 연결됨 (kim)"]);
    const brief = await cli("status", [], { brief: true });
    expect(brief.out).toHaveLength(1);
    // 5 deal changes + link, change, unlink, link again
    expect(brief.out[0]).toMatch(/^확인 전 9건 \(가장 오래된 변경 .+ KST\) · 확인함 0건 · ERP 참조가 있는 거래 1건$/u);
    const json = await cli("status", [], { json: true });
    expect(ErpFeedStatus.parse(JSON.parse(json.out[0]!))).toMatchObject({ pending: 9, acked: 0, linked_deals: 1 });
    expect((await cli("status")).out).toHaveLength(4);
  });

  it("kit 0.12.9: link · unlink take a deal by the 탐색번호 of the inquiry it started from too - when exactly one deal did", async () => {
    await seedCloud(db);
    const deals = new DealRepository(db);
    await deals.create({ customer_id: "C1", title: "쏘렌토", inquiry_id: "Q1", by: STAFF, at: at(1) }); // D-0001 from INQ_261011-001
    expect((await cli("link", ["INQ_261011-001", "INV-7"])).out).toEqual(["거래 D-0001 ↔ ERP 참조 INV-7 연결됨 (erp)"]);
    expect((await cli("unlink", ["INQ_261011-001"])).out).toEqual(["거래 D-0001 의 ERP 참조 INV-7 를 뺐습니다 (erp)"]);
    // no deal from it, or two: refused (ErpError) - the deal id says which
    await expect(cli("link", ["INQ_261011-002", "INV-7"])).rejects.toThrow(new ErpError("탐색번호 INQ_261011-002 로 만든 거래가 없습니다"));
    await deals.create({ customer_id: "C1", title: "투싼", inquiry_id: "Q1", by: STAFF, at: at(2) }); // D-0002, the same inquiry
    await expect(cli("link", ["INQ_261011-001", "INV-7"])).rejects.toThrow(new ErpError("탐색번호 INQ_261011-001 로 만든 거래가 2건입니다 — 거래 번호(D-0001)로 적으세요"));
    expect((await cli("link", ["D-0002", "INV-7"])).out).toEqual(["거래 D-0002 ↔ ERP 참조 INV-7 연결됨 (erp)"]);
  });

  it("refuses bad input before opening the database (ErpError, exit 2)", async () => {
    const bad: Array<[string | undefined, string[], Record<string, string | boolean | undefined>]> = [
      [undefined, [], {}],
      ["bogus", [], {}],
      ["feed", ["x"], {}],
      ["feed", [], { limit: "0" }],
      ["feed", [], { limit: "1001" }],
      ["feed", [], { limit: "ten" }],
      ["feed", [], { after: "-3" }],
      ["feed", [], { upto: "3" }],
      ["feed", [], { by: "kim" }],
      ["ack", [], {}],
      ["ack", [], { upto: "x" }],
      ["ack", [], { upto: "3", by: " " }],
      ["ack", [], { upto: "3", limit: "5" }],
      ["ack", ["3"], {}],
      ["link", ["D-0001"], {}],
      ["link", ["D-0001", "INV 1"], {}],
      ["link", ["0001", "INV-1"], {}],
      ["link", ["INQ-261011-001", "INV-1"], {}], // 022's shape: the 탐색번호 is INQ_ since kit 0.12.9
      ["link", ["D-0001", "INV-1", "x"], {}],
      ["link", ["D-0001", "INV-1"], { after: "1" }],
      ["unlink", [], {}],
      ["unlink", ["D-0001", "INV-1"], {}],
      ["unlink", ["0001"], {}],
      ["unlink", ["D-0001"], { upto: "1" }],
      ["status", [], { brief: true, json: true }],
      ["status", ["x"], {}],
      ["status", [], { upto: "1" }],
    ];
    for (const [sub, args, values] of bad) {
      const run = erpCommand(sub, args, values, {}, { openDb: async () => { throw new Error("opened"); }, out: () => {}, err: () => {} });
      await expect(run, JSON.stringify([sub, args, values])).rejects.toBeInstanceOf(CliErpError);
    }
    expect(CliErpError).toBe(ErpError);
    // the other commands' options are not erp's business
    expect((await cli("status", [], { remote: false, brief: false, port: "1" })).code).toBe(0);
  });

  it("runs through main() on a PGlite folder; exit 2 with the Korean message on bad input", { timeout: 120_000 }, async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "crm-erp-")), "db");
    const out: string[] = [];
    const err: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    const error = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" ")));
    try {
      const local = await openPglite(dir);
      await migrate(local);
      await new CrmRepository(local).upsertCustomer({ customer_id: "C1", name: "Test Aziz", channel: "whatsapp", phone: SEED_PHONE, email: SEED_EMAIL });
      const deals = new DealRepository(local);
      await deals.create({ customer_id: "C1", title: "포터2 2020 · 2대", currency: "USD", offer_amount: 9800, note: "Test Aziz", by: STAFF, at: at(1) });
      await deals.moveStage({ deal_id: "D-0001", stage: 2, by: STAFF, at: at(2) });
      await local.close();
      expect(await main(["--pglite", dir, "erp", "feed"], {})).toBe(0);
      expect(out.map((l) => ErpFeedItem.parse(JSON.parse(l)).kind)).toEqual(["create", "stage"]);
      expect(err).toEqual(["ERP 피드 2건 (번호 1 ~ 2) — 확인 전 모두 2건 · 받은 뒤 erp ack --upto 2"]);
      expect(out.join("\n")).not.toContain("Aziz");
      out.length = 0;
      err.length = 0;
      expect(await main(["--pglite", dir, "erp", "ack", "--upto", "1", "--by", "erp-test"], {})).toBe(0);
      expect(await main(["--pglite", dir, "erp", "link", "D-0001", "PI-ERP-1"], {})).toBe(0);
      expect(await main(["--pglite", dir, "erp", "status", "--brief"], {})).toBe(0);
      expect(out).toEqual([
        "ERP 피드 확인: 1건 (번호 1 까지, erp-test) · 남은 확인 전 1건",
        "거래 D-0001 ↔ ERP 참조 PI-ERP-1 연결됨 (erp)",
        expect.stringMatching(/^확인 전 2건 .+ · 확인함 1건 .+ · ERP 참조가 있는 거래 1건$/u),
      ]);
      expect(await main(["--pglite", dir, "erp", "feed", "--limit", "0"], {})).toBe(2);
      expect(err.at(-1)).toBe('crm: --limit 은 1 ~ 1000 입니다: "0"');
      expect(await main(["--pglite", dir, "erp", "link", "D-0002", "PI-ERP-1"], {})).toBe(2);
      expect(err.at(-1)).toBe("crm: 없는 거래입니다: D-0002");
      expect(await main(["erp"], {})).toBe(2); // no database needed to refuse
      expect(err.at(-1)).toBe("crm: erp 다음에 feed · ack · link · unlink · status 중 하나를 적으세요");
    } finally {
      log.mockRestore();
      error.mockRestore();
      rmSync(join(dir, ".."), { recursive: true, force: true });
    }
  });
});

// ---- live PostgreSQL 16: the read lock keeps the feed gap-free (same scratch-cluster approach as postgres-live.test.ts)

/* ── kit 0.12.9 (owner 2026-10-26 ① "고객별 ERP 거래 단계 CRM 연동" - "진행 거래는 자동 이동"; Q171 · Q173): the ERP's
   P/I-only documents in the mirror (025_erp_pi_docs), the documents and their stage (erp/docs.ts) and what the ERP does
   to open deals by itself (erp/deal-stages.ts: 견적번호 → 계약번호, the automatic link, the forward moves) ── */
const KZ = "KZ.TEST BUYER";
const ERP_META: ErpImportMeta = { source: "file", file_name: "재고관리대장_원장_마감_20261012.json", close_date: "2026-10-12", at: "2026-10-12T09:00:00.000Z" };
const ERP_BUYERS = [{ id: "cu1", code: KZ, iso: "KZ", name: "Test Buyer", phone: "+7 700 000 0001", aliases: [] }];
/** An issued P/I (ctDoc of the representative vehicle). */
const piDoc = (o: Record<string, unknown> = {}) => ({ type: "PI", locked: true, piDate: "2026-10-12", piNo: "PI_261012-01", terms: { currency: "KRW" }, ...o });
/** Parse a synthetic ledger of the Kazakh buyer and these vehicles (and vouchers) and import it as the mirror. */
async function importLedger(vehicles: unknown[], vouchers: unknown[] = []): Promise<ErpExtract> {
  const extract = parseErpLedger(ledgerFile({ customers: ERP_BUYERS, vehicles, vouchers }), { now: new Date("2026-10-12T03:00:00Z") });
  await new ErpBuyerRepository(db).importExtract(extract, ERP_META);
  return extract;
}
/** One mirror line as the screen files read it (CONTRACT_COLUMNS). */
const line = (o: Partial<ContractRow> & Pick<ContractRow, "erp_vid">): ContractRow => ({
  buyer_code: KZ, contract_no: null, contract_date: null, model: null, year: null, vin_tail: null, amount_krw: null, amount_usd: null, received_krw: 0, last_paid_date: null,
  status: "진행", close_kind: null, paid_date: null, in_date: null, out_date: null, shipped: false, doc: null, currency: null, dereg_date: null, pi_date: null, final_date: null,
  pi_no: null, doc_vid: null, ...o,
});
const erpEvents = async (dealId: string) =>
  (await db.query<{ kind: string; from_stage: number | null; to_stage: number | null; amount: string | null; paid_on: string | null; note: string | null; data: Record<string, unknown> }>(
    "SELECT kind, from_stage, to_stage, amount::text AS amount, to_char(paid_on, 'YYYY-MM-DD') AS paid_on, note, data FROM crm_deal_events WHERE deal_id = $1 AND actor = $2 ORDER BY id",
    [dealId, ERP_ACTOR],
  )).rows;
const dealOf = async (id: string) => (await new DealRepository(db).getDeal(id))!;
const refOf = async (id: string) => (await db.query<{ erp_ref: string | null }>("SELECT erp_ref FROM crm_deals WHERE deal_id = $1", [id])).rows[0]!.erp_ref;
/**
 * The seeded customer C1 (inquiry Q1 and its offer D1 of the lot with VIS NA123456 - approved here) linked by hand to the
 * Kazakh buyer of the mirror these vehicles make.
 */
async function erpWorld(vehicles: unknown[], vouchers: unknown[] = []): Promise<void> {
  await seedCloud(db);
  await new DispatchApprovals(new CrmRepository(db), () => at(1)).approve("D1", { by: "kim" });
  await importLedger(vehicles, vouchers);
  await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ('C1', $1, 'manual', 'kim')", [KZ]);
}
/** A vehicle of the buyer in stock under the P/I `doc` (its VIN ends in `tail`). */
const quoted = (id: string, tail: string, doc: Record<string, unknown> | null, o: Record<string, unknown> = {}) => ({
  id, status: "미판매", customer: KZ, model: "기아 쏘렌토", year: 2021, vin: `TESTVIN00${id.toUpperCase().padEnd(2, "0").slice(0, 2)}${tail}`, salesKrw: 30_000_000, ...(doc ? { ctDoc: doc } : {}), ...o,
});

describe("kit 0.12.9 ① ERP 거래 단계: P/I-only documents in the mirror", () => {
  it("parses the vehicles of an issued P/I that are stock (견적): the representative and those under it - buyer, P/I 발행일, 견적번호 (PI_YYMMDD-NN only), document vehicle; contracts get the P/I 발행일 (converted ones only), 정식 계약일 and 견적번호", () => {
    const x = parseErpLedger(
      ledgerFile({
        customers: ERP_BUYERS,
        vouchers: [],
        vehicles: [
          // a P/I-only document of three vehicles: the representative and two under it (one without a buyer code of its own)
          { id: "p1", status: "미판매", customer: KZ, model: "기아 쏘렌토", year: 2021, vin: "TESTVIN00P1123456", salesKrw: 30_000_000, salesUsd: 22_000, inDate: "2026-10-01", carNo: "12가3456", ctDoc: piDoc({ piDate: "2026-10-20", piNo: "PI_261020-01", terms: { currency: "USD" } }) },
          { id: "p2", status: "미판매", customer: KZ, ctRef: "p1", model: "현대 투싼", year: 2020, vin: "TESTVIN00P2234567", salesKrw: 20_000_000 },
          { id: "p3", status: "미판매", ctRef: "p1", model: "기아 모닝", year: 2019, vin: "TESTVIN00P3345678" },
          // a P/I form never issued (not locked): stock only
          { id: "p4", status: "미판매", customer: KZ, vin: "TESTVIN00P4456789", ctDoc: { type: "PI", piDate: "2026-10-21" } },
          // an issued document without a type is a P/I (the ERP's (type||'PI')); a 견적번호 of another shape is left out
          { id: "p5", status: "미판매", customer: KZ, model: "기아 레이", vin: "TESTVIN00P5567890", ctDoc: { locked: true, piDate: "2026.10.21", piNo: "PI-261021-01" } },
          // stock under a formal document is no 견적 (only a P/I counts)
          { id: "p6", status: "미판매", customer: KZ, vin: "TESTVIN00P6678901", ctDoc: { type: "FINAL", locked: true } },
          // a contract converted from a numbered P/I: P/I 발행일, 정식 계약일, 견적번호 (an 8-digit day)
          {
            id: "c1", status: "계약완료", customer: KZ, contractDate: "2026-10-05", contractNo: "G9_261005-01", model: "현대 포터2", year: 2020, vin: "TESTVIN00C1789012", salesKrw: 18_000_000, received: 5_000_000,
            ctDoc: { type: "FINAL", rev: 1, locked: true, piOrigin: true, piDate: "2026-10-01", finalDate: "2026-10-05", piNo: "pi_20261001-03" },
          },
          // a formal contract made as such: its piDate is the form's default, not a P/I 발행일
          { id: "c2", status: "판매완료", customer: KZ, contractDate: "2026-09-01", contractNo: "G9_260901-01", vin: "TESTVIN00C2890123", salesKrw: 10_000_000, received: 10_000_000, paidDate: "2026-09-10", ctDoc: { type: "FINAL", rev: 1, locked: true, piDate: "2026-09-01", finalDate: "2026-09-01" } },
          // stock under a contract's formal document: no 견적
          { id: "p7", status: "미판매", customer: KZ, ctRef: "c1", vin: "TESTVIN00P7901234" },
          // a P/I nobody's: left out, counted
          { id: "p8", status: "미판매", customer: "", vin: "TESTVIN00P8012345", ctDoc: piDoc({ piNo: "PI_261022-01" }) },
        ],
      }),
      { now: new Date("2026-10-22T03:00:00Z") },
    );
    const quote = { contract_no: null, contract_date: null, received_krw: 0, last_paid_date: null, status: "견적", close_kind: null, paid_date: null, out_date: null, shipped: false, doc: "P/I", stock_days: null, band: null };
    expect(x.contracts).toEqual([
      { ...quote, erp_vid: "p1", buyer_code: KZ, model: "기아 쏘렌토", year: 2021, vin_tail: "123456", amount_krw: 30_000_000, amount_usd: 22_000, in_date: "2026-10-01", currency: "USD", pi_date: "2026-10-20", pi_no: "PI_261020-01", doc_vid: "p1" },
      { ...quote, erp_vid: "p2", buyer_code: KZ, model: "현대 투싼", year: 2020, vin_tail: "234567", amount_krw: 20_000_000, amount_usd: null, in_date: null, currency: "USD", pi_date: "2026-10-20", pi_no: "PI_261020-01", doc_vid: "p1" },
      // no buyer code of its own: the representative's
      { ...quote, erp_vid: "p3", buyer_code: KZ, model: "기아 모닝", year: 2019, vin_tail: "345678", amount_krw: null, amount_usd: null, in_date: null, currency: "USD", pi_date: "2026-10-20", pi_no: "PI_261020-01", doc_vid: "p1" },
      { ...quote, erp_vid: "p5", buyer_code: KZ, model: "기아 레이", year: null, vin_tail: "567890", amount_krw: null, amount_usd: null, in_date: null, pi_date: "2026-10-21", doc_vid: "p5" },
      {
        erp_vid: "c1", buyer_code: KZ, contract_no: "G9_261005-01", contract_date: "2026-10-05", model: "현대 포터2", year: 2020, vin_tail: "789012", amount_krw: 18_000_000, amount_usd: null, received_krw: 5_000_000,
        last_paid_date: null, status: "진행", close_kind: null, paid_date: null, in_date: null, out_date: null, shipped: false, doc: "정식 01차", stock_days: null, band: null,
        pi_date: "2026-10-01", final_date: "2026-10-05", pi_no: "PI_20261001-03",
      },
      {
        erp_vid: "c2", buyer_code: KZ, contract_no: "G9_260901-01", contract_date: "2026-09-01", model: null, year: null, vin_tail: "890123", amount_krw: 10_000_000, amount_usd: null, received_krw: 10_000_000,
        last_paid_date: null, status: "완납", close_kind: null, paid_date: "2026-09-10", in_date: null, out_date: null, shipped: false, doc: "정식 01차", stock_days: null, band: null, final_date: "2026-09-01",
      },
    ]);
    expect(x.buyers.map((b) => b.code)).toEqual([KZ]);
    expect(x.warning).toBe("건너뛴 견적(P/I) 1건(바이어 코드 없음 1)");
  });

  it("reads a 견적번호 only in its shape: PI_ + YYMMDD or YYYYMMDD + - + 2-3 digits", () => {
    expect(PI_NO_RE.source).toBe("^PI_(?:[0-9]{6}|[0-9]{8})-[0-9]{2,3}$");
    const shapes: Array<[unknown, string | null]> = [
      ["PI_261020-01", "PI_261020-01"],
      ["PI_20261020-01", "PI_20261020-01"],
      [" pi_261020-001 ", "PI_261020-001"],
      ["PI_261020-1", null],
      ["PI_261020-0001", null],
      ["PI-261020-01", null],
      ["PI_2610201-01", null],
      ["G9_261020-01", null],
      [261020, null],
      [null, null],
    ];
    for (const [v, want] of shapes) expect(piNoOf({ piNo: v }), String(v)).toBe(want);
    expect(piNoOf(null)).toBeNull();
  });

  it("imports the 견적 lines into the mirror (025_erp_pi_docs) with their P/I columns - never the plate or more of the VIN than its tail", async () => {
    const x = await importLedger([
      quoted("p1", "123456", piDoc(), { carNo: "12가3456" }),
      quoted("p2", "234567", null, { ctRef: "p1" }),
      { id: "c1", status: "계약완료", customer: KZ, contractDate: "2026-10-05", contractNo: "G9_261005-01", vin: "TESTVIN00C1789012", salesKrw: 18_000_000, ctDoc: { type: "FINAL", rev: 1, locked: true, piOrigin: true, piDate: "2026-10-01", finalDate: "2026-10-05" } },
    ]);
    expect(x.contracts).toHaveLength(3);
    const { rows } = await db.query<Record<string, unknown>>(
      "SELECT erp_vid, status, contract_no, to_char(pi_date, 'YYYY-MM-DD') AS pi_date, to_char(final_date, 'YYYY-MM-DD') AS final_date, pi_no, doc_vid, vin_tail, doc FROM crm_erp_contracts ORDER BY erp_vid",
    );
    expect(rows).toEqual([
      { erp_vid: "c1", status: "진행", contract_no: "G9_261005-01", pi_date: "2026-10-01", final_date: "2026-10-05", pi_no: null, doc_vid: null, vin_tail: "789012", doc: "정식 01차" },
      { erp_vid: "p1", status: "견적", contract_no: null, pi_date: "2026-10-12", final_date: null, pi_no: "PI_261012-01", doc_vid: "p1", vin_tail: "123456", doc: "P/I" },
      { erp_vid: "p2", status: "견적", contract_no: null, pi_date: "2026-10-12", final_date: null, pi_no: "PI_261012-01", doc_vid: "p1", vin_tail: "234567", doc: "P/I" },
    ]);
    const all = JSON.stringify((await db.query("SELECT * FROM crm_erp_contracts")).rows);
    for (const s of ["12가3456", "TESTVIN"]) expect(all, s).not.toContain(s);
    // a P/I is no contract (kit 0.12.9 review): the counts named 계약 - the import line, g9crm erp status, buyers.json - leave the 견적 lines out
    const repo = new ErpBuyerRepository(db);
    expect([await repo.counts(), (await repo.lastOk())?.contracts]).toEqual([{ buyers: 1, contracts: 1 }, 1]);
    expect((await buildBuyers(db, NOW, { maxContracts: 1 })).erp).toMatchObject({ contracts: 1, error: "화면에는 최근 계약 0건(전체 1건) · 견적 1건(전체 2건)만 보냅니다" });
  });

  it("migration 025 on a mirror imported before it: the lines stay (the P/I columns empty until the next import); a 견적 line takes no number, no contract date and needs its document vehicle; a 견적번호 only in its shape", async () => {
    const old = await openPglite();
    try {
      await migrate(old, MIGRATIONS.filter((m) => m.version < "025"));
      const { rows } = await old.query<{ id: string }>("INSERT INTO crm_erp_imports (source, file_name, status) VALUES ('file', 'old.json', 'ok') RETURNING import_id::text AS id");
      const id = rows[0]!.id;
      await old.query("INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, status, import_id) VALUES ('v1', $1, 'G9_261001-01', '진행', $2)", [KZ, id]);
      expect(await migrate(old)).toEqual(["025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
      expect((await old.query("SELECT erp_vid, status, pi_date, final_date, pi_no, doc_vid FROM crm_erp_contracts")).rows).toEqual([{ erp_vid: "v1", status: "진행", pi_date: null, final_date: null, pi_no: null, doc_vid: null }]);
      const insert = (vid: string, o: { status?: string; no?: string | null; date?: string | null; pi?: string | null; docVid?: string | null }) =>
        old.query("INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, status, pi_no, doc_vid, import_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)", [
          vid, KZ, o.no ?? null, o.date ?? null, o.status ?? "견적", o.pi ?? null, o.docVid ?? null, id,
        ]);
      await insert("q1", { pi: "PI_261012-01", docVid: "q1" });
      await insert("q2", { docVid: "q1" });
      await expect(insert("q3", { no: "G9_261012-01", docVid: "q3" })).rejects.toThrow(/crm_erp_contracts_quote_check/);
      await expect(insert("q4", { date: "2026-10-12", docVid: "q4" })).rejects.toThrow(/crm_erp_contracts_quote_check/);
      await expect(insert("q5", {})).rejects.toThrow(/crm_erp_contracts_quote_check/);
      await expect(insert("q6", { pi: "PI-261012-01", docVid: "q6" })).rejects.toThrow(/pi_no_check/);
      await expect(insert("q7", { status: "보류", docVid: "q7" })).rejects.toThrow(/crm_erp_contracts_status_check/);
      // a deal's ERP key takes a 견적번호 as it takes a 계약번호
      expect(ERP_REF_RE.test("PI_261012-01")).toBe(true);
    } finally {
      await old.close();
    }
  });
});

describe("kit 0.12.9 ① ERP 거래 단계: documents and their stage (erp/docs.ts)", () => {
  it("groups lines into documents: a contract by its number, a P/I document by its 견적번호 or representative; numbers on one line and a 견적 line under a contract line make one document", () => {
    const docs = groupDocs([
      // a contract converted from a numbered P/I, one vehicle still only quoted under the same 견적번호
      line({ erp_vid: "c1", contract_no: "G9_261015-01", contract_date: "2026-10-15", pi_no: "PI_261012-01", pi_date: "2026-10-12", status: "진행", doc: "정식 01차", model: "Kia Sorento", vin_tail: "123456", amount_krw: 30_000_000 }),
      line({ erp_vid: "q1", status: "견적", pi_no: "PI_261012-01", pi_date: "2026-10-12", doc: "P/I", doc_vid: "c1", model: "Hyundai Tucson", vin_tail: "234567", amount_krw: 20_000_000 }),
      // ERP v132 (no 견적번호): a deposit made the representative a contract, the vehicle under it is still stock under its P/I
      line({ erp_vid: "c2", contract_no: "G9_261016-01", contract_date: "2026-10-16", doc: "P/I", vin_tail: "345678" }),
      line({ erp_vid: "q2", status: "견적", doc: "P/I", doc_vid: "c2", vin_tail: "456789" }),
      // two P/I documents without a number: one each
      line({ erp_vid: "a1", status: "견적", doc: "P/I", doc_vid: "a1", pi_date: "2026-10-10", vin_tail: "567890" }),
      line({ erp_vid: "a2", status: "견적", doc: "P/I", doc_vid: "a1", pi_date: "2026-10-10" }),
      line({ erp_vid: "b1", status: "견적", doc: "P/I", doc_vid: "b1", pi_date: "2026-10-11" }),
    ]).sort(newestDocsFirst);
    expect(docs.map((d) => [d.key, d.kind, d.contract_no, d.pi_no, d.numbers, d.status, d.lines.map((l) => l.erp_vid), d.date])).toEqual([
      ["G9_261016-01", "contract", "G9_261016-01", null, ["G9_261016-01"], "진행", ["c2", "q2"], "2026-10-16"],
      ["G9_261015-01", "contract", "G9_261015-01", "PI_261012-01", ["G9_261015-01", "PI_261012-01"], "진행", ["c1", "q1"], "2026-10-15"],
      ["vid:b1", "pi", null, null, [], "견적", ["b1"], "2026-10-11"],
      ["vid:a1", "pi", null, null, [], "견적", ["a1", "a2"], "2026-10-10"],
    ]);
    const c1 = docs[1]!;
    expect([c1.cars, c1.models, c1.vin_tails, c1.amount_krw]).toEqual([2, ["Kia Sorento", "Hyundai Tucson"], ["123456", "234567"], 50_000_000]);
    expect(docNumber(c1)).toBe("G9_261015-01");
    expect(docNumber(docs[2]!)).toBeNull();
    const index = docIndex(docs);
    expect([index.get("PI_261012-01")?.key, index.get("G9_261015-01")?.key, index.get("G9_261016-01")?.key]).toEqual(["G9_261015-01", "G9_261015-01", "G9_261016-01"]);
    // held by a deal through either number
    expect(docHolder(c1, new Map([["PI_261012-01", "D-0007"]]))).toBe("D-0007");
    expect(docHolder(c1, new Map([["PI_261012-01", "D-0007"]]), "D-0007")).toBeNull();
  });

  it("dates the stage facts by the P/I 발행일 (5) and the 정식 계약일 (8); the stage is the highest fact, 물류 only once paid in full; a terminated document shows none", () => {
    const [pi] = groupDocs([line({ erp_vid: "q1", status: "견적", doc: "P/I", doc_vid: "q1", pi_no: "PI_261012-01", pi_date: "2026-10-12", in_date: "2026-10-01" })]);
    // in stock already, but a P/I owes nothing and is no contract: 입고 is no stage of it
    expect(pi!.facts).toEqual([{ stage: 5, what: "P/I PI_261012-01", date: "2026-10-12" }, { stage: 10, what: "입고", date: "2026-10-01" }]);
    expect([pi!.stage, erpStageName(pi!.stage)]).toEqual([5, "견적 전송"]);
    const [formal] = groupDocs([
      line({ erp_vid: "c1", contract_no: "G9_261015-01", contract_date: "2026-10-15", doc: "정식 01차", pi_date: "2026-10-12", final_date: "2026-10-14", received_krw: 30_000_000, amount_krw: 30_000_000, last_paid_date: "2026-10-20", status: "완납", paid_date: "2026-10-20", in_date: "2026-10-01", shipped: true, out_date: "2026-10-22" }),
    ]);
    expect(formal!.facts).toEqual([
      { stage: 5, what: "P/I → 정식 01차", date: "2026-10-12" },
      { stage: 7, what: "입금 30,000,000원", date: "2026-10-20" },
      { stage: 8, what: "정식 계약서 (정식 01차)", date: "2026-10-14" },
      { stage: 9, what: "완납", date: "2026-10-20" },
      { stage: 10, what: "입고", date: "2026-10-01" },
      { stage: 12, what: "출고", date: "2026-10-22" },
    ]);
    expect(formal!.stage).toBe(12);
    // the same not paid in full: 계약 stages only
    expect(groupDocs([line({ ...formal!.lines[0]!, status: "진행", paid_date: null, received_krw: 10_000_000 })])[0]!.stage).toBe(8);
    const [gone] = groupDocs([line({ erp_vid: "t1", contract_no: "G9_261001-01", status: "종결", close_kind: "terminated", doc: "P/I", received_krw: 5_000_000 })]);
    expect([gone!.facts, gone!.stage, gone!.terminated, gone!.close_kind]).toEqual([[], null, true, "terminated"]);
    // erpStageFacts as the hints read it
    expect(erpStageFacts({ ...formal!, pi: true, formal: null, pi_no: null }).slice(0, 1)).toEqual([{ stage: 5, what: "P/I", date: "2026-10-12" }]);
  });
});

describe("kit 0.12.9 ① ERP 거래 단계: open deals follow their ERP document (erp/deal-stages.ts)", () => {
  it("links an open deal made from an inquiry to the one document of the customer's buyer with a vehicle the inquiry offered (the lot's VIS), then moves it to the document's stage - actor crm:erp, in the ERP feed; nothing more on the next pass", async () => {
    await erpWorld([quoted("p1", "123456", piDoc()), quoted("p2", "999999", null, { ctRef: "p1" }), quoted("x1", "777777", piDoc({ piNo: "PI_261012-02" }))]);
    const deals = new DealRepository(db);
    await deals.create({ customer_id: "C1", title: "쏘렌토 2021", inquiry_id: "Q1", by: STAFF, at: at(2) }); // D-0001 at 1
    const r = await erpDealSync(db, NOW);
    expect(r).toEqual({ refs: 0, links: 1, moves: [{ deal_id: "D-0001", to: 5 }], failed: 0, errors: [] });
    expect([await refOf("D-0001"), (await dealOf("D-0001")).stage]).toEqual(["PI_261012-01", 5]);
    expect(await erpEvents("D-0001")).toEqual([
      { kind: "edit", from_stage: null, to_stage: null, amount: null, paid_on: null, note: null, data: { changed: { erp_ref: { from: null, to: "PI_261012-01" } } } },
      { kind: "stage", from_stage: 1, to_stage: 5, amount: null, paid_on: null, note: "ERP — P/I PI_261012-01", data: {} },
    ]);
    // the ERP feed has both, by crm:erp, within erp-feed/0.2
    const items = (await feed().list()).filter((i) => i.actor === ERP_ACTOR);
    expect(items.map((i) => [i.kind, i.change.to_stage, i.deal.erp_ref, i.deal.stage])).toEqual([["edit", null, "PI_261012-01", 1], ["stage", 5, "PI_261012-01", 5]]);
    for (const i of items) expect(ErpFeedItem.parse(JSON.parse(JSON.stringify(i)))).toEqual(i);
    // the next pass: nothing left to do
    expect(await erpDealSync(db, NOW)).toEqual({ refs: 0, links: 0, moves: [], failed: 0, errors: [] });
  });

  it("links nothing when several documents no deal holds have an offered vehicle, or the one has no number yet (ERP v132 P/I); a document another deal holds is not counted", async () => {
    await erpWorld([quoted("p1", "123456", piDoc()), quoted("q1", "654321", piDoc({ piNo: "PI_261012-02" }))]);
    // a second approved offer of the same inquiry to C1: another car (its own stock: items[].vis)
    const crm = new CrmRepository(db);
    await crm.recordDispatch({ dispatch_id: "D2", inquiry_id: "Q1", channel: "whatsapp", created_at: at(3), subject: "s", currency: "KRW", body: "2. Kia", recipient_ids: ["C1"], lot_keys: [], items: [{ lot_key: "x", vis: "NB654321" }] });
    await new DispatchApprovals(crm, () => at(4)).approve("D2", { by: "kim" });
    const deals = new DealRepository(db);
    await deals.create({ customer_id: "C1", title: "쏘렌토", inquiry_id: "Q1", by: STAFF, at: at(5) }); // D-0001
    expect(await erpDealSync(db, NOW)).toMatchObject({ links: 0, moves: [] });
    expect(await refOf("D-0001")).toBeNull();
    // another deal holds one of the two: the other is the one left (and each moves to its document's stage)
    await deals.create({ customer_id: "C1", title: "다른 거래", by: STAFF, at: at(5) }); // D-0002
    await new ErpFeed(db, { now: () => NOW }).link("D-0002", "PI_261012-02", STAFF);
    expect(await erpDealSync(db, NOW)).toMatchObject({ links: 1, moves: [{ deal_id: "D-0001", to: 5 }, { deal_id: "D-0002", to: 5 }] });
    expect(await refOf("D-0001")).toBe("PI_261012-01");
    // ERP v132: a P/I without a 견적번호 has no key to put on a deal - nothing, until the ERP numbers it
    await resetTestDb(db);
    await erpWorld([quoted("p1", "123456", piDoc({ piNo: undefined }))]);
    await new DealRepository(db).create({ customer_id: "C1", title: "쏘렌토", inquiry_id: "Q1", by: STAFF, at: at(5) });
    expect(await erpDealSync(db, NOW)).toEqual({ refs: 0, links: 0, moves: [], failed: 0, errors: [] });
    // and a deal without an inquiry, or whose customer is no buyer's, is never linked by itself
    await new DealRepository(db).create({ customer_id: "C1", title: "문의 없음", by: STAFF, at: at(5) });
    expect(await erpDealSync(db, NOW)).toMatchObject({ links: 0 });
  });

  it("moves open deals forward only, to the document's stage (물류 once paid in full); a deal in won records the payment at 7 and 9 - stopping at 9 on the way to a 물류 stage; hold, cancelled and done deals are never touched", async () => {
    const contract = (o: Record<string, unknown> = {}) => ({
      id: "c1", status: "계약완료", customer: KZ, contractDate: "2026-10-05", contractNo: "G9_261005-01", model: "기아 쏘렌토", year: 2021, vin: "TESTVIN00C1123456",
      salesKrw: 30_000_000, received: 10_000_000, inDate: "2026-10-01", ctDoc: { type: "FINAL", rev: 1, locked: true, piOrigin: true, piDate: "2026-10-01", finalDate: "2026-10-05" }, ...o,
    });
    await erpWorld([contract()], [{ id: "x1", type: "입금", vid: "c1", date: "2026-10-06", amount: 10_000_000 }]);
    const deals = new DealRepository(db);
    const f = new ErpFeed(db, { now: () => NOW });
    const make = async (o: { title: string; stage: number; currency?: string; status?: "hold" | "cancelled" | "done" }) => {
      const d = await deals.create({ customer_id: "C1", title: o.title, stage: o.stage, currency: o.currency ?? null, by: STAFF, at: at(2) });
      if (o.status) await deals.edit({ deal_id: d.deal_id, changes: { status: o.status }, by: STAFF, at: at(2) });
      return d.deal_id;
    };
    const krw = await make({ title: "원화 거래", stage: 3, currency: "KRW" }); // D-0001
    await f.link(krw, "G9_261005-01", STAFF);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [{ deal_id: krw, to: 7 }, { deal_id: krw, to: 8 }] });
    // 7 with the money the ERP received and its day, then 8 (정식 계약)
    expect((await erpEvents(krw)).map((e) => [e.from_stage, e.to_stage, e.amount, e.paid_on, e.note])).toEqual([
      [3, 7, "10000000.00", "2026-10-06", "ERP — 입금 10,000,000원"],
      [7, 8, null, null, "ERP — 정식 계약서 (정식 01차)"],
    ]);
    expect(await dealOf(krw)).toMatchObject({ stage: 8, received_amount: 10_000_000 });
    // the ERP: paid in full and shipped - 9 with what the deal has not recorded, then 12
    await importLedger([contract({ status: "판매완료", received: 30_000_000, paidDate: "2026-10-09", outStatus: "출고완료", outDate: "2026-10-10" })], [
      { id: "x1", type: "입금", vid: "c1", date: "2026-10-06", amount: 10_000_000 },
      { id: "x2", type: "입금", vid: "c1", date: "2026-10-09", amount: 20_000_000 },
    ]);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [{ deal_id: krw, to: 9 }, { deal_id: krw, to: 12 }] });
    expect((await erpEvents(krw)).slice(2).map((e) => [e.from_stage, e.to_stage, e.amount, e.paid_on, e.note])).toEqual([
      [8, 9, "20000000.00", "2026-10-09", "ERP — 완납"],
      [9, 12, null, null, "ERP — 출고"],
    ]);
    expect(await dealOf(krw)).toMatchObject({ stage: 12, received_amount: 30_000_000 });
    // never back: a deal past the document's stage stays; the others are never touched, whatever the document shows
    await f.unlink(krw, STAFF);
    const ahead = await make({ title: "앞선 거래", stage: 13 }); // D-0002
    await f.link(ahead, "G9_261005-01", STAFF);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [] });
    await f.unlink(ahead, STAFF);
    for (const status of ["hold", "cancelled", "done"] as const) {
      const id = await make({ title: status, stage: 2, status });
      await f.link(id, "G9_261005-01", STAFF);
      expect(await erpDealSync(db, NOW), status).toMatchObject({ refs: 0, links: 0, moves: [] });
      expect((await dealOf(id)).stage, status).toBe(2);
      expect(await erpEvents(id), status).toEqual([]);
      await f.unlink(id, STAFF);
    }
    // a dollar deal: no amount from the won figures, straight to the stage
    const usd = await make({ title: "달러 거래", stage: 3, currency: "USD" });
    await f.link(usd, "G9_261005-01", STAFF);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [{ deal_id: usd, to: 12 }] });
    expect(await dealOf(usd)).toMatchObject({ stage: 12, received_amount: 0 });
  });

  it("a deal staff moved back is not moved again until the ERP shows a stage above the one it was moved back from", async () => {
    await erpWorld([{ id: "c1", status: "계약완료", customer: KZ, contractDate: "2026-10-05", contractNo: "G9_261005-01", vin: "TESTVIN00C1123456", salesKrw: 30_000_000, received: 10_000_000, ctDoc: { type: "PI", locked: true, piDate: "2026-10-01" } }]);
    const deals = new DealRepository(db);
    const d = (await deals.create({ customer_id: "C1", title: "쏘렌토", stage: 4, by: STAFF, at: at(2) })).deal_id;
    await new ErpFeed(db, { now: () => NOW }).link(d, "G9_261005-01", STAFF);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [{ deal_id: d, to: 7 }] });
    await deals.moveStage({ deal_id: d, stage: 5, note: "입금 확인 전 — 은행 확인 대기", by: STAFF, at: at(3) });
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [] });
    expect((await dealOf(d)).stage).toBe(5);
    // the ERP shows more (the formal contract: 8 > 7) - it moves again
    await importLedger([{ id: "c1", status: "계약완료", customer: KZ, contractDate: "2026-10-05", contractNo: "G9_261005-01", vin: "TESTVIN00C1123456", salesKrw: 30_000_000, received: 10_000_000, ctDoc: { type: "FINAL", rev: 1, locked: true, finalDate: "2026-10-08" } }]);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [{ deal_id: d, to: 8 }] });
  });

  it("an open deal holding a 견적번호 takes the 계약번호 once the document has one (deposit or 정식) - an edit by crm:erp; never one another deal holds", async () => {
    await erpWorld([quoted("p1", "123456", piDoc())]);
    const deals = new DealRepository(db);
    const d = (await deals.create({ customer_id: "C1", title: "쏘렌토", stage: 5, by: STAFF, at: at(2) })).deal_id;
    await new ErpFeed(db, { now: () => NOW }).link(d, "PI_261012-01", STAFF);
    expect(await erpDealSync(db, NOW)).toMatchObject({ refs: 0, moves: [] });
    // the ERP converted the P/I (it keeps its 견적번호): a contract with its own number
    await importLedger([{ ...quoted("p1", "123456", { type: "FINAL", rev: 1, locked: true, piOrigin: true, piDate: "2026-10-12", finalDate: "2026-10-15", piNo: "PI_261012-01" }), status: "계약완료", contractDate: "2026-10-15", contractNo: "G9_261015-01" }]);
    expect(await erpDealSync(db, NOW)).toMatchObject({ refs: 1, moves: [{ deal_id: d, to: 8 }] });
    expect(await refOf(d)).toBe("G9_261015-01");
    expect((await erpEvents(d))[0]).toMatchObject({ kind: "edit", data: { changed: { erp_ref: { from: "PI_261012-01", to: "G9_261015-01" } } } });
    expect((await feed().list()).filter((i) => i.actor === ERP_ACTOR).map((i) => [i.kind, i.erp_ref])).toEqual([["edit", "G9_261015-01"], ["stage", "G9_261015-01"]]);
    // a hold deal on the 견적번호 of another converted document is left as it is
    await importLedger([
      { ...quoted("p1", "123456", { type: "FINAL", rev: 1, locked: true, piOrigin: true, piDate: "2026-10-12", finalDate: "2026-10-15", piNo: "PI_261012-01" }), status: "계약완료", contractDate: "2026-10-15", contractNo: "G9_261015-01" },
      { ...quoted("p2", "234567", { type: "FINAL", rev: 1, locked: true, piOrigin: true, piDate: "2026-10-13", piNo: "PI_261013-01" }), status: "계약완료", contractDate: "2026-10-16", contractNo: "G9_261016-01" },
    ]);
    const hold = (await deals.create({ customer_id: "C1", title: "보류", stage: 5, by: STAFF, at: at(2) })).deal_id;
    await new ErpFeed(db, { now: () => NOW }).link(hold, "PI_261013-01", STAFF);
    await deals.edit({ deal_id: hold, changes: { status: "hold" }, by: STAFF, at: at(2) });
    expect(await erpDealSync(db, NOW)).toMatchObject({ refs: 0 });
    expect(await refOf(hold)).toBe("PI_261013-01");
  });

  it("kit 0.12.9 review: links nothing while another deal without a key - open or on hold, from an inquiry that offered the car - finds the same document; the deal that is left takes it", async () => {
    await erpWorld([quoted("p1", "123456", piDoc())]);
    const deals = new DealRepository(db);
    await deals.create({ customer_id: "C1", title: "쏘렌토 2021", inquiry_id: "Q1", by: STAFF, at: at(2) }); // D-0001
    await deals.create({ customer_id: "C1", title: "쏘렌토 다시", inquiry_id: "Q1", by: STAFF, at: at(3) }); // D-0002
    expect(await erpDealSync(db, NOW)).toEqual({ refs: 0, links: 0, moves: [], failed: 0, errors: [] });
    // on hold, the other still counts (it may be the sale); cancelled, it does not
    await deals.edit({ deal_id: "D-0002", changes: { status: "hold" }, by: STAFF, at: at(4) });
    expect(await erpDealSync(db, NOW)).toMatchObject({ links: 0, moves: [] });
    expect([await refOf("D-0001"), await refOf("D-0002")]).toEqual([null, null]);
    await deals.edit({ deal_id: "D-0002", changes: { status: "cancelled" }, by: STAFF, at: at(5) });
    expect(await erpDealSync(db, NOW)).toMatchObject({ links: 1, moves: [{ deal_id: "D-0001", to: 5 }] });
    expect(await refOf("D-0001")).toBe("PI_261012-01");
  });

  it("kit 0.12.9 review: the automatic link never gives a deal a closed (종결) document, or one older than its inquiry - an earlier car of the buyer whose VIN ends the same", async () => {
    const earlier = (id: string, no: string, day: string, o: Record<string, unknown> = {}) => ({
      id, status: "판매완료", customer: KZ, contractDate: day, contractNo: no, model: "현대 투싼", year: 2019, vin: `TESTVIN00${id.toUpperCase()}123456`, salesKrw: 20_000_000,
      received: 20_000_000, paidDate: day, ctDoc: { type: "FINAL", rev: 1, locked: true, finalDate: day }, ...o,
    });
    const before = [earlier("t1", "G9_250302-01", "2025-03-02", { outStatus: "출고완료", outDate: "2025-03-20", ctClose: { kind: "final" } }), earlier("t2", "G9_261001-01", "2026-10-01")];
    await erpWorld(before);
    await new DealRepository(db).create({ customer_id: "C1", title: "쏘렌토 2021", inquiry_id: "Q1", by: STAFF, at: at(2) }); // Q1 came in on 2026-10-11
    expect(await erpDealSync(db, NOW)).toEqual({ refs: 0, links: 0, moves: [], failed: 0, errors: [] });
    // the P/I the ERP issues for the offered car after the inquiry: that one
    await importLedger([...before, quoted("p1", "123456", piDoc())]);
    expect(await erpDealSync(db, NOW)).toMatchObject({ links: 1, moves: [{ deal_id: "D-0001", to: 5 }] });
    expect(await refOf("D-0001")).toBe("PI_261012-01");
  });

  it("kit 0.12.9 review: a move back holds the deal only below a stage an ERP move put it at under the document it holds now - relinked to another document (before or after the move back), it follows that one", async () => {
    const contract = (id: string, no: string, day: string, tail: string, o: Record<string, unknown> = {}) => ({
      id, status: "계약완료", customer: KZ, contractDate: day, contractNo: no, model: "기아 쏘렌토", year: 2021, vin: `TESTVIN00${id.toUpperCase()}${tail}`, salesKrw: 30_000_000,
      received: 10_000_000, ctDoc: { type: "FINAL", rev: 1, locked: true, finalDate: day }, ...o,
    });
    const shipped = { status: "판매완료", received: 30_000_000, paidDate: "2026-10-09", outStatus: "출고완료", outDate: "2026-10-10" };
    // the wrong one: paid and shipped (12); the right ones: formal contracts with a deposit (8)
    await erpWorld([contract("w1", "G9_261005-01", "2026-10-05", "111111", shipped), contract("r1", "G9_261006-01", "2026-10-06", "222222"), contract("s1", "G9_261007-01", "2026-10-07", "333333")]);
    const deals = new DealRepository(db);
    const f = new ErpFeed(db, { now: () => NOW });
    const usd = async (title: string) => (await deals.create({ customer_id: "C1", title, stage: 3, currency: "USD", by: STAFF, at: at(2) })).deal_id;
    const back = (deal_id: string, stage: number) => deals.moveStage({ deal_id, stage, note: "잘못 연결한 계약", by: STAFF, at: at(3) });
    // relinked first, then moved back
    const a = await usd("달러 1");
    await f.link(a, "G9_261005-01", STAFF);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [{ deal_id: a, to: 12 }] });
    await f.link(a, "G9_261006-01", STAFF);
    await back(a, 3);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [{ deal_id: a, to: 8 }] });
    // moved back first, then relinked
    const b = await usd("달러 2");
    await f.link(b, "G9_261005-01", STAFF);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [{ deal_id: b, to: 12 }] });
    await back(b, 3);
    await f.link(b, "G9_261007-01", STAFF);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [{ deal_id: b, to: 8 }] });
    // under the document it holds now, a move back from the ERP's stage still holds it
    await back(a, 5);
    expect(await erpDealSync(db, NOW)).toMatchObject({ moves: [] });
    expect((await dealOf(a)).stage).toBe(5);
  });

  it("CRM_ERP_AUTO_STAGE: on unless it reads off", () => {
    expect(erpAutoStageFromEnv({})).toBe(true);
    expect(erpAutoStageFromEnv({ CRM_ERP_AUTO_STAGE: "on" })).toBe(true);
    expect(erpAutoStageFromEnv({ CRM_ERP_AUTO_STAGE: " OFF " })).toBe(false);
    expect(erpAutoStageFromEnv({ CRM_ERP_AUTO_STAGE: "off" })).toBe(false);
    expect(erpMoveNote("입금 10,000,000원")).toBe("ERP — 입금 10,000,000원");
  });
});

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
const owner = isRoot ? postgresUid() : null;
const why = !existsSync(join(BIN, "initdb")) ? `no PostgreSQL server binaries in ${BIN}` : !vectorInstalled() ? "pgvector is not installed" : isRoot && !owner ? "running as root without a postgres user" : null;
function pgRun(cmd: string, args: string[]): string {
  const [file, argv] = isRoot ? ["runuser", ["-u", "postgres", "--", join(BIN, cmd), ...args]] : [join(BIN, cmd), args];
  return execFileSync(file, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
function reachable(dir: string): boolean {
  try {
    execFileSync("runuser", ["-u", "postgres", "--", "test", "-w", dir], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}
/** Until another session of the scratch database waits for a lock (the reader's LOCK TABLE, the UPDATE on a unique key). */
async function lockWaiter(q: Db): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    const { rows } = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = 'crm' AND wait_event_type = 'Lock'");
    if (rows[0]!.n > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("no session started waiting for a lock");
}

describe.skipIf(why !== null)(`ERP feed on live PostgreSQL (${why ?? BIN})`, () => {
  let dir = "";
  let data = "";
  let url = "";
  let live: Db | null = null;
  let started = false;

  beforeAll(async () => {
    dir = mkdtempSync(join(process.env.CRM_TEST_PG_DIR ?? tmpdir(), "crm-erp-pg-"));
    if (owner) {
      chownSync(dir, owner.uid, owner.gid);
      if (!reachable(dir)) {
        rmSync(dir, { recursive: true, force: true });
        dir = mkdtempSync("/tmp/crm-erp-pg-");
        chownSync(dir, owner.uid, owner.gid);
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
    url = `postgresql://crm_test@127.0.0.1:${port}/crm`;
    live = pgDb(url, { max: 4 });
    await migrate(live);
    await new CrmRepository(live).upsertCustomer({ customer_id: "C1", name: "Test Aziz", channel: "whatsapp", phone: SEED_PHONE });
    const deals = new DealRepository(live);
    await deals.create({ customer_id: "C1", title: "쏘렌토", by: STAFF, at: at(0) }); // D-0001, outbox 1
    await deals.create({ customer_id: "C1", title: "투싼", by: STAFF, at: at(0) }); // D-0002, outbox 2
  }, 120_000);

  afterAll(async () => {
    await live?.close();
    if (started) pgRun("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it("waits for a change that holds a smaller id and is still committing, so a cursor never skips it", async () => {
    const slow = new pg.Client({ connectionString: url });
    const fast = new pg.Client({ connectionString: url });
    await slow.connect();
    await fast.connect();
    try {
      // slow: draws outbox id 3 now (trigger fired early) and stays open
      await slow.query("BEGIN");
      await slow.query("SET CONSTRAINTS crm_erp_outbox_capture IMMEDIATE");
      await slow.query("INSERT INTO crm_deal_events (deal_id, at, actor, kind, data) VALUES ('D-0001', now(), 'kim', 'edit', '{\"changed\": {\"title\": {}}}')");
      // fast: id 4, committed
      await fast.query("INSERT INTO crm_deal_events (deal_id, at, actor, kind, data) VALUES ('D-0002', now(), 'kim', 'edit', '{\"changed\": {\"title\": {}}}')");
      // a plain read now sees 1, 2, 4 - a cursor at 4 would never see 3
      expect((await live!.query<{ id: string }>("SELECT id::text AS id FROM crm_erp_outbox ORDER BY id")).rows.map((r) => r.id)).toEqual(["1", "2", "4"]);
      const f = new ErpFeed(live!);
      let done = false;
      const reading = f.list({ after: "2" }).then((items) => {
        done = true;
        return items;
      });
      await lockWaiter(live!);
      expect(done).toBe(false); // the feed waits for the committing change
      await slow.query("COMMIT");
      expect((await reading).map((i) => [i.id, i.deal_id])).toEqual([
        ["3", "D-0001"],
        ["4", "D-0002"],
      ]);
      // acknowledging needs no wait and only touches what is committed
      expect(await f.ack({ upto: "4" })).toBe(4);
    } finally {
      await slow.end();
      await fast.end();
    }
  });

  it("maps two links of the same key at once to the ERP error (UNIQUE decides)", async () => {
    const other = new pg.Client({ connectionString: url });
    await other.connect();
    try {
      await other.query("BEGIN");
      await other.query("UPDATE crm_deals SET erp_ref = 'RACE-1' WHERE deal_id = 'D-0002'");
      const f = new ErpFeed(live!);
      const linking = f.link("D-0001", "RACE-1").then(
        () => null,
        (e: unknown) => e,
      );
      await lockWaiter(live!); // the UPDATE waits on the other session's uncommitted key
      await other.query("COMMIT");
      const e = await linking;
      expect(e).toBeInstanceOf(ErpError);
      expect((e as Error).message).toBe("ERP 참조 RACE-1: 이미 다른 거래에 연결되어 있습니다");
      expect((await live!.query<{ erp_ref: string | null }>("SELECT erp_ref FROM crm_deals WHERE deal_id = 'D-0001'")).rows[0]!.erp_ref).toBeNull();
    } finally {
      await other.end();
    }
  });
});
