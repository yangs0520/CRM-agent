import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { AdminInputError, CrmRepository, importWorkspace, LEGACY_VERSIONS, migrate, MigrationLineError, MIGRATIONS, openPglite, parseOfferMarkup, renameLegacyMigrations, SettingsStore, type Db } from "../src/storage/index.js";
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
    expect(rows.map((r) => r.version)).toEqual(["001_init", "002_methods", "003_dispatch_approval", "004_whatsapp", "005_vis", "006_cloud_requests", "007_deals", "008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers", "012_web_posts", "013_web_drafts", "014_templates", "015_photo_info"]);
    const ext = await db.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'");
    expect(ext.rows).toHaveLength(1);
  });

  it("bring a database up to date with whatever it lacks: 0.12.0 … 0.12.2 lack 015_photo_info, 0.11.0 014_templates too, 0.10.0 012_web_posts · 013_web_drafts too, and a synthetic order with 012 · 013 recorded before 008_wa_onboarding … 011_buyers", async () => {
    for (const lacking of [
      ["015_photo_info"],
      ["014_templates", "015_photo_info"],
      ["012_web_posts", "013_web_drafts", "014_templates", "015_photo_info"],
      ["008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers", "014_templates", "015_photo_info"],
    ]) {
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

  it("stop before any change (no rename either) on a database of the unreleased kit011-i build (012_templates), with a clear error", async () => {
    // kit011-i: 001 … 011, the web line's 007_web_posts · 008_web_drafts after them, and its own 012_templates
    const kit011i = [...MIGRATIONS.slice(0, 11), { version: "007_web_posts", sql: MIGRATIONS[11]!.sql }, { version: "008_web_drafts", sql: MIGRATIONS[12]!.sql }];
    const versions = async (d: Db) => (await d.query<{ version: string }>("SELECT version FROM crm_schema_migrations ORDER BY version")).rows.map((r) => r.version);
    const tables = async (d: Db) => (await d.query<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1")).rows.map((r) => r.t);
    const old = await openPglite();
    try {
      await migrate(old, kit011i);
      await old.query("INSERT INTO crm_schema_migrations (version) VALUES ('012_templates')");
      const before = { versions: await versions(old), tables: await tables(old) };
      expect(before.versions).toEqual(expect.arrayContaining(["007_web_posts", "008_web_drafts", "012_templates"]));
      // migrate() and `crm migrate`'s renameLegacyMigrations() both stop before the rename
      for (const run of [() => migrate(old), () => renameLegacyMigrations(old)]) {
        const err = await run().then(() => null, (e: unknown) => e);
        expect(err).toEqual(expect.any(MigrationLineError));
        expect((err as MigrationLineError).versions).toEqual(["012_templates"]);
        expect((err as Error).message).toContain("적용되어 있습니다: 012_templates — 배포하지 않은 개발판(kit011-i");
        expect((err as Error).message).toContain("아무것도 바꾸지 않고 멈췄습니다");
        // nothing applied or renamed: 007_web_posts · 008_web_drafts still recorded, no crm_templates, the same tables
        expect({ versions: await versions(old), tables: await tables(old) }).toEqual(before);
      }
      expect(before.tables).not.toContain("crm_templates");
    } finally {
      await old.close();
    }
  });

  // Kit 0.11.0 (PR #2, branch claude/web-posts-handoff c5a3a49) applied 001 … 011, 012_web_posts and 013_web_drafts with
  // exactly this SQL. A version is recorded whole, so an edit to one of them would never reach a database that ran it:
  // kit 0.12.0's changes to those tables are in 014_templates.
  const KIT_0_11_0 = ["001_init", "002_methods", "003_dispatch_approval", "004_whatsapp", "005_vis", "006_cloud_requests", "007_deals", "008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers", "012_web_posts", "013_web_drafts"];

  it("keeps the migrations kit 0.11.0 (c5a3a49) applied: the same 13 versions in its order, 012 · 013 with its SQL", () => {
    const sha = (sql: string) => createHash("sha256").update(sql).digest("hex");
    expect(MIGRATIONS.slice(0, 13).map((m) => m.version)).toEqual(KIT_0_11_0);
    expect(MIGRATIONS.slice(13).map((m) => m.version)).toEqual(["014_templates", "015_photo_info"]);
    expect(Object.fromEntries(MIGRATIONS.slice(11, 13).map((m) => [m.version, sha(m.sql)]))).toEqual({
      "012_web_posts": "99d84c665f365692def6b687b010662ff6c091294c6d4f25288da41de41af96e",
      "013_web_drafts": "2bf6041093eb2bc41a534e467930e01232514c2e62b4139756ee560229cb8191",
    });
  });

  it("upgrades a kit 0.11.0 (c5a3a49) database with 014_templates · 015_photo_info and a 0.10.0 one with 012 … 015 - its web posts and drafts kept, customer-page accepted, a page link to a draft made before the upgrade", async () => {
    const cases = [
      { kit: "0.11.0", applied: KIT_0_11_0, gets: ["014_templates", "015_photo_info"] },
      { kit: "0.10.0", applied: KIT_0_11_0.slice(0, 11), gets: ["012_web_posts", "013_web_drafts", "014_templates", "015_photo_info"] },
    ];
    const REQ = "0123456789abcdef0123456789abcdef";
    const post = (id: string, state: string) =>
      old.query("INSERT INTO crm_web_posts (site_id, post_id, url, title, fetched_at, approval, state) VALUES ('g9-web', $1, 'https://g9.example/p', 'Page', now(), 'crm', $2)", [id, state]);
    const draft = () =>
      old.query("INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, created_at, updated_at) VALUES ($1, 'g9-web', 'manual', '{\"stockIds\": [\"NA123456\"]}', 'kim', 'ready', now(), now())", [REQ]);
    let old!: Db;
    for (const c of cases) {
      old = await openPglite();
      try {
        expect(await migrate(old, MIGRATIONS.filter((m) => c.applied.includes(m.version)))).toEqual(c.applied);
        await old.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ('C1', 'whatsapp', '{}')");
        // what kit 0.11.0 stored before the upgrade: a web post and a ready draft
        if (c.kit === "0.11.0") {
          await post("P1", "queued");
          await draft();
          await expect(post("P0", "customer-page")).rejects.toThrow(); // 0.11.0's check has no customer-page
        }
        expect([c.kit, await migrate(old)]).toEqual([c.kit, c.gets]);
        expect(await migrate(old)).toEqual([]);
        if (c.kit === "0.10.0") await draft();
        // the 0.11.0 rows are still there; the state check now takes customer-page and still refuses anything else
        if (c.kit === "0.11.0") expect((await old.query("SELECT post_id, state FROM crm_web_posts")).rows).toEqual([{ post_id: "P1", state: "queued" }]);
        await post("P2", "customer-page");
        await expect(post("P3", "sent")).rejects.toThrow();
        // 014's page links reference crm_web_drafts (013): to the existing draft yes, to an unknown request no
        await old.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'C1', 'kim')", [REQ]);
        await expect(old.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'C1', 'kim')", ["f".repeat(32)])).rejects.toThrow();
        expect((await old.query("SELECT count(*)::int AS n FROM crm_templates")).rows).toEqual([{ n: 0 }]);
        expect((await old.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'crm_erp_contracts' AND column_name = 'currency'")).rows).toHaveLength(1);
        const { rows } = await old.query<{ version: string }>("SELECT version FROM crm_schema_migrations ORDER BY version");
        expect(rows.map((r) => r.version)).toEqual([...KIT_0_11_0, "014_templates", "015_photo_info"].sort());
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
    // (here on a database that has 014_templates too; the shape without it, with its rows, is in the next tests)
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
      await migrate(posts, MIGRATIONS.filter((m) => !["013_web_drafts", "014_templates"].includes(m.version)));
      await posts.exec("UPDATE crm_schema_migrations SET version = '007_web_posts' WHERE version = '012_web_posts'");
      expect(await migrate(posts)).toEqual(["013_web_drafts", "014_templates"]);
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
      await migrate(stray, MIGRATIONS.filter((m) => !["013_web_drafts", "014_templates"].includes(m.version)));
      await stray.exec("CREATE TABLE crm_web_drafts (request_id text PRIMARY KEY)");
      await expect(migrate(stray)).rejects.toThrow(/^마이그레이션 013_web_drafts 적용 실패: .*crm_web_drafts.* already exists/u);
    } finally {
      await stray.close();
    }
  });

  // The owner's g9-crm (kit 0.12.1): it ran the web line's kit 0.6.3 or 0.7.1 before 0.8.0, so its record holds the web
  // tables as 007_web_posts · 008_web_drafts (their DDL is that of 012 · 013 - only the comments differ, compared against
  // kits 0.6.2 · 0.6.3 · 0.7.1, the web line's 0.5.0 … 0.5.2 of the time included), then 008_wa_onboarding … 011_buyers
  // from 0.8.0 … 0.10.0. Kit 0.11.0 stopped there
  // with `relation "crm_web_posts" already exists`; 0.12.0's guard would have stopped it too.
  const LEGACY_WEB = [{ version: "007_web_posts", sql: MIGRATIONS[11]!.sql }, { version: "008_web_drafts", sql: MIGRATIONS[12]!.sql }];
  const OWNER_SHAPES = {
    // 0.7.1: 001 … 007_deals, 007_web_posts, 008_web_drafts; then 0.8.0 … 0.10.0
    "0.7.1 → 0.10.0": [...MIGRATIONS.slice(0, 7), ...LEGACY_WEB, ...MIGRATIONS.slice(7, 11)],
    // 0.6.3: 001 … 006, 007_web_posts, 008_web_drafts; then 0.8.0 … 0.10.0 (007_deals with them)
    "0.6.3 → 0.10.0": [...MIGRATIONS.slice(0, 6), ...LEGACY_WEB, ...MIGRATIONS.slice(6, 11)],
  };
  const REQ = "0123456789abcdef0123456789abcdef";
  /** An owner-shaped database with a web post and a ready web draft in it, the record as the old kits left it. */
  const ownerDb = async (shape: readonly { version: string; sql: string }[]) => {
    const d = await openPglite();
    // one call: renameLegacyMigrations() runs first and finds nothing, then the list is applied in its order
    await migrate(d, shape);
    await d.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ('C1', 'telegram', '{}')");
    await d.query("INSERT INTO crm_web_posts (site_id, post_id, url, title, fetched_at, approval, state, dispatch_count) VALUES ('g9-web', 'P1', 'https://g9.example/p', 'Page', now(), 'crm', 'approved', 3)");
    await d.query("INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, created_at, updated_at) VALUES ($1, 'g9-web', 'manual', '{\"stockIds\": [\"NA123456\"]}', 'kim', 'ready', now(), now())", [REQ]);
    return d;
  };
  const recorded = async (d: Db) => (await d.query<{ version: string }>("SELECT version FROM crm_schema_migrations ORDER BY version")).rows.map((r) => r.version);
  /** The rows the old kits stored are still there; the state check takes customer-page and still refuses anything else. */
  const expectUpgraded = async (d: Db) => {
    expect(await recorded(d)).toEqual(MIGRATIONS.map((m) => m.version).sort());
    expect((await d.query("SELECT post_id, state, dispatch_count FROM crm_web_posts")).rows).toEqual([{ post_id: "P1", state: "approved", dispatch_count: 3 }]);
    expect((await d.query("SELECT request_id, status FROM crm_web_drafts")).rows).toEqual([{ request_id: REQ, status: "ready" }]);
    await d.query("INSERT INTO crm_web_posts (site_id, post_id, url, title, fetched_at, approval, state) VALUES ('g9-web', 'P2', 'https://g9.example/c', 'Customer page', now(), 'crm', 'customer-page')");
    await expect(d.query("INSERT INTO crm_web_posts (site_id, post_id, url, title, fetched_at, approval, state) VALUES ('g9-web', 'P3', 'https://g9.example/x', 'X', now(), 'crm', 'sent')")).rejects.toThrow(/crm_web_posts_state_check/u);
    await d.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'C1', 'kim')", [REQ]);
    expect((await d.query("SELECT count(*)::int AS n FROM crm_templates")).rows).toEqual([{ n: 0 }]);
  };

  it("kit 0.12.1 on the owner's VM (web tables recorded as 007_web_posts · 008_web_drafts, then 008 … 011): renames both, applies 014_templates (and 015_photo_info) only, keeps the rows, takes customer-page", async () => {
    for (const [shape, applied] of Object.entries(OWNER_SHAPES)) {
      // `crm migrate` (the install: renameLegacyMigrations() to print the renames, then migrate()) and migrate() alone
      // (what every other crm command runs first)
      for (const path of ["crm migrate", "migrate()"]) {
        const d = await ownerDb(applied);
        try {
          expect(await recorded(d)).toEqual(expect.arrayContaining(["007_web_posts", "008_web_drafts", "011_buyers"]));
          // the check those kits made has no customer-page (and is the one 014_templates drops by name)
          await expect(d.query("INSERT INTO crm_web_posts (site_id, post_id, url, title, fetched_at, approval, state) VALUES ('g9-web', 'P0', 'https://g9.example/c', 'C', now(), 'crm', 'customer-page')")).rejects.toThrow(/crm_web_posts_state_check/u);
          if (path === "crm migrate") expect([shape, await renameLegacyMigrations(d)]).toEqual([shape, [["007_web_posts", "012_web_posts"], ["008_web_drafts", "013_web_drafts"]]]);
          expect([shape, path, await migrate(d)]).toEqual([shape, path, ["014_templates", "015_photo_info"]]);
          expect(await migrate(d)).toEqual([]);
          expect(await renameLegacyMigrations(d)).toEqual([]);
          await expectUpgraded(d);
        } finally {
          await d.close();
        }
      }
    }
  });

  it("kit 0.12.1 on the owner's VM after kit 0.11.1 already renamed the rows (012 · 013 recorded): applies 014_templates (and 015_photo_info) only", async () => {
    const d = await ownerDb(OWNER_SHAPES["0.7.1 → 0.10.0"]);
    try {
      // kit 0.11.1: the same rename, then nothing to apply (its list ends at 013_web_drafts)
      expect(await migrate(d, MIGRATIONS.slice(0, 13))).toEqual([]);
      expect(await recorded(d)).toEqual(MIGRATIONS.slice(0, 13).map((m) => m.version).sort());
      expect(await renameLegacyMigrations(d)).toEqual([]);
      expect(await migrate(d)).toEqual(["014_templates", "015_photo_info"]);
      await expectUpgraded(d);
    } finally {
      await d.close();
    }
  });

  it("kit 0.12.3 on a kit 0.12.2 database: applies 015_photo_info only (crm_photo_info: request ids of 32 hex, 1-50 VIS, the customer's rows go with the customer)", async () => {
    const d = await openPglite();
    try {
      await migrate(d, MIGRATIONS.filter((m) => m.version !== "015_photo_info"));
      await d.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ('C1', 'telegram', '{}')");
      expect(await migrate(d)).toEqual(["015_photo_info"]);
      expect(await migrate(d)).toEqual([]);
      const row = (id: string, vis: string[], screen = "req-0001") =>
        d.query("INSERT INTO crm_photo_info (request_id, screen_request, customer_id, vis, requested_by, requested_at) VALUES ($1, $2, 'C1', $3::text[], 'kim', now())", [id, screen, vis]);
      await row("0".repeat(32), ["AB123456"]);
      for (const [id, vis, screen] of [["NOT-HEX", ["AB123456"], "req-0002"], ["1".repeat(32), [], "req-0003"], ["2".repeat(32), Array.from({ length: 51 }, () => "AB123456"), "req-0004"], ["3".repeat(32), ["AB123456"], ""]] as const) {
        await expect(row(id, [...vis], screen), id).rejects.toThrow();
      }
      await expect(d.query("INSERT INTO crm_photo_info (request_id, screen_request, customer_id, vis, requested_by, requested_at) VALUES ($1, 'r', 'C-none', '{AB123456}', 'kim', now())", ["4".repeat(32)])).rejects.toThrow();
      await d.query("DELETE FROM crm_customers WHERE customer_id = 'C1'");
      expect((await d.query("SELECT count(*)::int AS n FROM crm_photo_info")).rows).toEqual([{ n: 0 }]);
      expect((await d.query("SELECT indexname FROM pg_indexes WHERE tablename = 'crm_photo_info' ORDER BY 1")).rows).toEqual([{ indexname: "crm_photo_info_pkey" }, { indexname: "crm_photo_info_requested" }]);
    } finally {
      await d.close();
    }
  });

  it("drops an old row whose current name is recorded too (007_web_posts next to 012_web_posts), changing nothing else", async () => {
    const d = await openPglite();
    try {
      await migrate(d);
      const all = await recorded(d);
      await d.query("INSERT INTO crm_schema_migrations (version) VALUES ('007_web_posts')");
      expect(await renameLegacyMigrations(d)).toEqual([["007_web_posts", "012_web_posts"]]);
      expect(await recorded(d)).toEqual(all);
      // through migrate() as well: the row goes, nothing is applied
      await d.query("INSERT INTO crm_schema_migrations (version) VALUES ('007_web_posts'), ('008_web_drafts')");
      expect(await migrate(d)).toEqual([]);
      expect(await recorded(d)).toEqual(all);
    } finally {
      await d.close();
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
      expect(await migrate(old)).toEqual(["005_vis", "006_cloud_requests", "007_deals", "008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers", "012_web_posts", "013_web_drafts", "014_templates", "015_photo_info"]);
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
