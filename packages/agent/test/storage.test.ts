import { mkdtempSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { AdminInputError, CrmRepository, importWorkspace, LEGACY_VERSIONS, migrate, MIGRATIONS, openPglite, parseOfferMarkup, renameLegacyMigrations, SettingsStore, type Db } from "../src/storage/index.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => resetTestDb(db));
afterAll(async () => db?.close());

const customer = { customer_id: "C1", name: "Almaty Motors", country: "KZ", phone: "+77011234567", channel: "whatsapp" };

describe("migrations", () => {
  it("apply once and are recorded", async () => {
    expect(await migrate(db)).toEqual([]);
    const { rows } = await db.query<{ version: string }>("SELECT version FROM crm_schema_migrations");
    expect(rows.map((r) => r.version)).toEqual(["001_init", "002_methods", "003_dispatch_approval", "004_whatsapp", "005_vis", "006_cloud_requests", "007_deals", "008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers", "012_web_posts", "013_web_drafts"]);
    const ext = await db.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'");
    expect(ext.rows).toHaveLength(1);
  });

  it("bring a database from either branch's kit up to date: 0.10.0 lacks 012_web_posts · 013_web_drafts, 0.7.1 lacks 008_wa_onboarding … 011_buyers", async () => {
    for (const lacking of [["012_web_posts", "013_web_drafts"], ["008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers"]]) {
      const old = await openPglite();
      try {
        await migrate(old, MIGRATIONS.filter((m) => !lacking.includes(m.version)));
        expect(await migrate(old)).toEqual(lacking);
        expect(await migrate(old)).toEqual([]);
      } finally {
        await old.close();
      }
    }
  });

  it("recognises the names kits 0.6.2–0.7.1 recorded (007_web_posts · 008_web_drafts): the rows are renamed to 012 · 013 and the tables are not created again", async () => {
    expect(LEGACY_VERSIONS).toEqual({ "007_web_posts": "012_web_posts", "008_web_drafts": "013_web_drafts" });
    const versions = async (d: Db) => (await d.query<{ version: string }>("SELECT version FROM crm_schema_migrations ORDER BY version")).rows.map((r) => r.version);
    const all = MIGRATIONS.map((m) => m.version).sort();
    // the owner's VM: 0.7.1 (001 … 007_deals + 007_web_posts + 008_web_drafts), then 0.8.0 … 0.10.0 (008 … 011) - the
    // tables exist, the record holds the old names; 0.11.0 stopped here with `relation "crm_web_posts" already exists`
    const vm = await openPglite();
    try {
      await migrate(vm);
      await vm.exec("UPDATE crm_schema_migrations SET version = '007_web_posts' WHERE version = '012_web_posts'; UPDATE crm_schema_migrations SET version = '008_web_drafts' WHERE version = '013_web_drafts'");
      expect(await migrate(vm)).toEqual([]);
      expect(await versions(vm)).toEqual(all);
      expect(await renameLegacyMigrations(vm)).toEqual([]);
      // the rename is reported once, by whoever asks first
      await vm.exec("UPDATE crm_schema_migrations SET version = '007_web_posts' WHERE version = '012_web_posts'");
      expect(await renameLegacyMigrations(vm)).toEqual([["007_web_posts", "012_web_posts"]]);
      expect(await versions(vm)).toEqual(all);
    } finally {
      await vm.close();
    }
    // a 0.6.2 database (web posts only): the old row is renamed and the web drafts migration is the one applied
    const posts = await openPglite();
    try {
      await migrate(posts, MIGRATIONS.filter((m) => m.version !== "013_web_drafts"));
      await posts.exec("UPDATE crm_schema_migrations SET version = '007_web_posts' WHERE version = '012_web_posts'");
      expect(await migrate(posts)).toEqual(["013_web_drafts"]);
      expect(await versions(posts)).toEqual(all);
    } finally {
      await posts.close();
    }
    // both names recorded (a record edited by hand): the old row goes, nothing is applied
    const both = await openPglite();
    try {
      await migrate(both);
      await both.exec("INSERT INTO crm_schema_migrations (version) VALUES ('008_web_drafts')");
      expect(await renameLegacyMigrations(both)).toEqual([["008_web_drafts", "013_web_drafts"]]);
      expect(await migrate(both)).toEqual([]);
      expect(await versions(both)).toEqual(all);
    } finally {
      await both.close();
    }
    // a table that exists without any record (neither name) still stops the install, naming the migration
    const stray = await openPglite();
    try {
      await migrate(stray, MIGRATIONS.filter((m) => m.version !== "013_web_drafts"));
      await stray.exec("CREATE TABLE crm_web_drafts (request_id text PRIMARY KEY)");
      await expect(migrate(stray)).rejects.toThrow(/^마이그레이션 013_web_drafts 적용 실패: .*crm_web_drafts.* already exists/u);
    } finally {
      await stray.close();
    }
  });
});

describe("VIS and 재고번호 (PRD §3 D15, Q34)", () => {
  const lot = { make: "kia", model: "sorento", year: 2019, mileage_km: 80_000, price: 20_000_000 };

  it("adds the vis column to existing lots, taking a VIS the stored record already holds", async () => {
    const old = await openPglite();
    try {
      await migrate(old, MIGRATIONS.filter((m) => m.version < "005"));
      const row = (id: string, data: object) => old.query("INSERT INTO crm_lots (vehicle_id, lot_key, auction_result, status, data) VALUES ($1, $1, $2, 'available', $3)", [id, (data as { auction_result: string }).auction_result, JSON.stringify(data)]);
      await row("L1", { vehicle_id: "L1", ...lot, auction_result: "won", vis: "NA123456" });
      await row("L2", { vehicle_id: "L2", ...lot, auction_result: "upcoming" });
      await row("L3", { vehicle_id: "L3", ...lot, auction_result: "won", vis: "12가3456" }); // never a plate
      expect(await migrate(old)).toEqual(["005_vis", "006_cloud_requests", "007_deals", "008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers", "012_web_posts", "013_web_drafts"]);
      const { rows } = await old.query<{ vehicle_id: string; vis: string | null; stock_no: string | null }>("SELECT vehicle_id, vis, stock_no FROM crm_lots ORDER BY vehicle_id");
      expect(rows).toEqual([
        { vehicle_id: "L1", vis: "NA123456", stock_no: "NA123456" },
        { vehicle_id: "L2", vis: null, stock_no: null },
        { vehicle_id: "L3", vis: null, stock_no: null },
      ]);
    } finally {
      await old.close();
    }
  });

  it("numbers G9's own stock by its VIS: the stock number follows the lot state; no other value is ever stored", async () => {
    const repo = new CrmRepository(db);
    await repo.upsertLot({ vehicle_id: "A1", ...lot, vis: "PA000001" }); // an upcoming auction lot
    await repo.upsertLot({ vehicle_id: "A2", ...lot, vis: "PA000001", auction_result: "won" }); // the same car relisted and won
    await repo.upsertLot({ vehicle_id: "A3", ...lot, vis: null, auction_result: "purchased" }); // no VIN: no stock number
    await repo.upsertLot({ vehicle_id: "A4", ...lot });
    const cols = async () => (await db.query<{ vehicle_id: string; vis: string | null; stock_no: string | null }>("SELECT vehicle_id, vis, stock_no FROM crm_lots ORDER BY vehicle_id")).rows;
    expect(await cols()).toEqual([
      { vehicle_id: "A1", vis: "PA000001", stock_no: null },
      { vehicle_id: "A2", vis: "PA000001", stock_no: "PA000001" },
      { vehicle_id: "A3", vis: null, stock_no: null },
      { vehicle_id: "A4", vis: null, stock_no: null },
    ]);
    expect((await repo.lotsByVis("pa 000001")).map((v) => v.vehicle_id).sort()).toEqual(["A1", "A2"]);
    expect((await repo.lotsByVis("PA000001", { stock: true })).map((v) => v.vehicle_id)).toEqual(["A2"]);
    expect(await repo.lotsByVis("12가3456")).toEqual([]);
    // sold on: the stock number goes with the state
    await repo.upsertLot({ vehicle_id: "A2", ...lot, vis: "PA000001", auction_result: "sold" });
    expect((await cols()).find((r) => r.vehicle_id === "A2")!.stock_no).toBeNull();
    await expect(repo.upsertLot({ vehicle_id: "A5", ...lot, vis: "12가3456" })).rejects.toThrow();
    await expect(db.query("UPDATE crm_lots SET vis = '12가3456' WHERE vehicle_id = 'A4'")).rejects.toThrow();
  });
});

describe("settings and admin log", () => {
  it("default config, validated markup changes, audit trail newest first", async () => {
    const store = new SettingsStore(db, "pglite:memory");
    expect((await store.loadConfig()).offer_markup).toBe(1.25);
    const entry = await store.setOfferMarkup("1.3", { actor: " ops ", note: "Q4 pricing" });
    expect(entry).toMatchObject({ setting: "offer_markup", old: 1.25, new: 1.3, actor: "ops", note: "Q4 pricing" });
    expect(entry.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    for (const bad of ["0.99", "3.01", "abc", "nan", "inf", "", "   "]) await expect(store.setOfferMarkup(bad)).rejects.toThrow(AdminInputError);
    await store.setOfferMarkup(1.4);
    expect((await store.loadConfig()).offer_markup).toBe(1.4);
    const log = await store.readAdminLog();
    expect(log.map((e) => e.new)).toEqual([1.4, 1.3]);
  });

  it("rounds like Python round(x, 4) (half-even on the exact value)", () => {
    expect(parseOfferMarkup("1.03125")).toBe(1.0312);
    expect(parseOfferMarkup(" 1.25 ")).toBe(1.25);
    expect(() => parseOfferMarkup("1e309")).toThrow(/사이여야/);
  });

  it("saving the agent config never reverts an admin-screen value", async () => {
    const store = new SettingsStore(db, "pglite:memory");
    const stale = await store.loadConfig();
    await store.setOfferMarkup("1.5");
    await store.saveConfig({ ...stale, top_vehicles: 7 }, { keepAdminSettings: true });
    const cfg = await store.loadConfig();
    expect(cfg.offer_markup).toBe(1.5);
    expect(cfg.top_vehicles).toBe(7);
  });

  it("serialises concurrent markup writes", async () => {
    const store = new SettingsStore(db, "pglite:memory");
    await Promise.all(["1.3", "1.35", "1.4"].map((v) => store.setOfferMarkup(v)));
    const log = await store.readAdminLog();
    expect(log).toHaveLength(3);
    // each write saw the previous one: the old values chain from 1.25 through every new value
    const chain = new Map(log.map((e) => [e.old, e.new]));
    let v: number | undefined = 1.25;
    for (let i = 0; i < 3; i++) v = chain.get(v!);
    expect(v).toBe((await store.loadConfig()).offer_markup);
  });
});

describe("repository", () => {
  it("round-trips customers, lots, inquiries, purchases and feedback", async () => {
    const repo = new CrmRepository(db);
    await repo.upsertCustomer(customer);
    await repo.upsertCustomer({ ...customer, country: "UZ" });
    expect((await repo.getCustomer("C1"))?.country).toBe("UZ");
    await repo.upsertLot({ vehicle_id: "V1", make: "kia", model: "sorento", year: 2019, mileage_km: 80_000, price: 20_000_000, auction_result: "passed", reserve_price: 18_000_000 });
    expect((await repo.getLot("V1"))?.reserve_price).toBe(18_000_000);
    await repo.upsertInquiry({ inquiry_id: "Q1", customer_id: "C1", created_at: "2026-10-09T10:00:00Z", text: "Sorento 2019, tel 010-1234-5678" });
    expect((await repo.listInquiries("C1"))[0]?.text).toContain("010-1234-5678"); // original text stays in the CRM
    await repo.upsertPurchase({ purchase_id: "P1", customer_id: "C1", vehicle_id: "V1", price: 21_000_000, purchased_at: "2026-10-09T11:00:00Z" });
    await repo.addFeedback({ event_id: "E1", customer_id: "C1", outcome: "replied", created_at: "2026-10-09T12:00:00Z" });
    await repo.addFeedback({ event_id: "E1", customer_id: "C1", outcome: "rejected", created_at: "2026-10-09T12:00:00Z" });
    expect((await repo.listFeedback("C1")).map((e) => e.outcome)).toEqual(["replied"]);
  });

  it("enqueues a dispatch only when a person approves it, in the same transaction", async () => {
    const repo = new CrmRepository(db);
    await repo.upsertCustomer(customer);
    const d = { dispatch_id: "D1", inquiry_id: null, channel: "whatsapp", created_at: "2026-10-09T10:00:00Z" };
    await repo.recordDispatch(d);
    expect((await repo.listDispatches("pending_approval")).map((x) => x.dispatch_id)).toEqual(["D1"]);
    expect((await db.query("SELECT 1 FROM crm_outbox")).rows).toHaveLength(0); // planned, not sent
    const who = { by: "operator", note: "ok", at: "2026-10-09T10:05:00Z" };
    await expect(repo.decideDispatch("D1", "approved", who, { message_id: "M2", exchange: "crm", routing_key: "x", payload: undefined })).rejects.toThrow();
    expect((await repo.listDispatches())[0]!.status).toBe("pending_approval"); // rolled back with the bad message
    await expect(db.query("UPDATE crm_dispatches SET status = 'approved' WHERE dispatch_id = 'D1'")).rejects.toThrow(); // a decision needs its approver
    await repo.decideDispatch("D1", "approved", who, { message_id: "M1", exchange: "crm", routing_key: "dispatch.whatsapp", payload: [1, 2] });
    expect((await repo.listDispatches())[0]).toMatchObject({ dispatch_id: "D1", status: "approved", decided_by: "operator", decision_note: "ok", decided_at: "2026-10-09T10:05:00.000Z" });
    await expect(repo.decideDispatch("D1", "rejected", who)).rejects.toThrow(/already approved/);
    await repo.recordDispatch({ ...d, dispatch_id: "D2" });
    await repo.decideDispatch("D2", "rejected", { by: "operator", at: "2026-10-09T10:06:00Z" });
    expect((await db.query("SELECT 1 FROM crm_outbox")).rows).toHaveLength(1); // the rejected one never enqueues
    const claimed = await db.transaction(async (tx) => {
      const rows = await repo.claimOutbox(tx);
      await repo.markFailed(tx, rows[0]!.id, "broker down");
      return rows;
    });
    expect(claimed.map((m) => [m.message_id, m.payload])).toEqual([["M1", [1, 2]]]);
    expect(await db.transaction((tx) => repo.claimOutbox(tx))).toEqual([]); // backing off
    await db.query("UPDATE crm_outbox SET next_attempt_at = now()");
    await db.transaction(async (tx) => repo.markPublished(tx, (await repo.claimOutbox(tx)).map((m) => m.id)));
    const { rows } = await db.query<{ attempts: number; published: boolean }>("SELECT attempts, published_at IS NOT NULL AS published FROM crm_outbox");
    expect(rows).toEqual([{ attempts: 1, published: true }]);
  });

  it("keeps customer vectors per encoder release", async () => {
    const repo = new CrmRepository(db);
    await repo.upsertCustomer(customer);
    const v = Array.from({ length: 576 }, (_, i) => (i % 7) / 8);
    await repo.putCustomerVector({ customer_id: "C1", release_id: "r2026.10.1", kind: "preference", vector: v, n_inputs: 3 });
    expect((await repo.getCustomerVector("C1", "r2026.10.1"))?.vector).toEqual(v);
    expect(await repo.getCustomerVector("C1", "r2026.11.1")).toBeNull();
    expect(await repo.customersWithoutVector("r2026.11.1")).toEqual(["C1"]);
    await expect(repo.putCustomerVector({ customer_id: "C1", release_id: "r", kind: "preference", vector: [1, 2], n_inputs: 1 })).rejects.toThrow(/576/);
    await expect(repo.putCustomerVector({ customer_id: "C1", release_id: "", kind: "preference", vector: v, n_inputs: 1 })).rejects.toThrow(/release_id/);
    await repo.putCustomerBlock("C1", "cb1", [0.5, 1, 0]);
    expect(await repo.getCustomerBlock("C1", "cb1")).toEqual([0.5, 1, 0]);
  });
});

describe("workspace import", () => {
  it("moves the Python sample workspace and is idempotent", async () => {
    const ws = mkdtempSync(join(tmpdir(), "crm-ws-"));
    onTestFinished(() => rmSync(ws, { recursive: true, force: true }));
    cpSync(new URL("../../../data/sample", import.meta.url), ws, { recursive: true });
    const dispatch = { dispatch_id: "D9", inquiry_id: "Q1", customer_cluster_id: 0, recipient_ids: ["C001"], vehicle_ids: ["V0001"], channel: "whatsapp", subject: "s", message: "m", created_at: "2026-10-01T09:00:00Z" };
    writeFileSync(join(ws, "outbox.jsonl"), JSON.stringify(dispatch) + "\n");
    writeFileSync(join(ws, "admin_log.jsonl"), JSON.stringify({ at: "2026-10-01T09:00:00+00:00", setting: "offer_markup", old: 1.25, new: 1.3, actor: "kim", note: null }) + "\n");
    const first = await importWorkspace(db, ws);
    expect(first.customers).toBeGreaterThan(0);
    expect(first.lots).toBeGreaterThan(0);
    expect(first.admin_log).toBe(1);
    expect(first.dispatches).toBe(1);
    const again = await importWorkspace(db, ws);
    expect(again.admin_log).toBe(0);
    const counts = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_customers");
    expect(counts.rows[0]!.n).toBe(first.customers);
    const store = new SettingsStore(db, "pglite:memory");
    expect((await store.readAdminLog()).map((e) => [e.old, e.new, e.actor])).toEqual([[1.25, 1.3, "kim"]]);
  });
});
