import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { AdminInputError, CrmRepository, importWorkspace, LEGACY_VERSIONS, migrate, MigrationLineError, MIGRATIONS, openPglite, parseOfferMarkup, renameLegacyMigrations, SettingsStore, type Db } from "../src/storage/index.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { PhotoInfoRepository } from "../src/storage/photo-info.js";
import { PhotoPickRepository } from "../src/storage/photo-picks.js";
import { ThumbJobRepository, visKey } from "../src/storage/photo-thumbs.js";
import { MarkRepository } from "../src/storage/marks.js";
import { DealRepository } from "../src/storage/deals.js";
import { INQUIRY_NO_RE } from "../src/storage/repository.js";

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
    expect(rows.map((r) => r.version)).toEqual(["001_init", "002_methods", "003_dispatch_approval", "004_whatsapp", "005_vis", "006_cloud_requests", "007_deals", "008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers", "012_web_posts", "013_web_drafts", "014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
    const ext = await db.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'");
    expect(ext.rows).toHaveLength(1);
  });

  it("bring a database up to date with whatever it lacks: 0.12.5 lacks 019_stages13 · 020_message_stages, 0.12.4 018_marks too, 0.12.3 016_photo_thumbs · 017_customer_pages too, 0.12.0 … 0.12.2 015_photo_info too, 0.11.0 014_templates too, 0.10.0 012_web_posts · 013_web_drafts too, and a synthetic order with 012 · 013 recorded before 008_wa_onboarding … 011_buyers", async () => {
    for (const lacking of [
      ["019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"],
      ["018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"],
      ["016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"],
      ["015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"],
      ["014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"],
      ["012_web_posts", "013_web_drafts", "014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"],
      ["008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers", "014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"],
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
    // seven scratch databases: more than the default 20 s when the whole suite runs at once
  }, 120_000);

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
    expect(MIGRATIONS.slice(13).map((m) => m.version)).toEqual(["014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
    expect(Object.fromEntries(MIGRATIONS.slice(11, 13).map((m) => [m.version, sha(m.sql)]))).toEqual({
      "012_web_posts": "99d84c665f365692def6b687b010662ff6c091294c6d4f25288da41de41af96e",
      "013_web_drafts": "2bf6041093eb2bc41a534e467930e01232514c2e62b4139756ee560229cb8191",
    });
  });

  it("upgrades a kit 0.11.0 (c5a3a49) database with 014_templates … 016_photo_thumbs and a 0.10.0 one with 012 … 016 - its web posts and drafts kept, customer-page accepted, a page link to a draft made before the upgrade", async () => {
    const cases = [
      { kit: "0.11.0", applied: KIT_0_11_0, gets: ["014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"] },
      { kit: "0.10.0", applied: KIT_0_11_0.slice(0, 11), gets: ["012_web_posts", "013_web_drafts", "014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"] },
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
        expect(rows.map((r) => r.version)).toEqual([...KIT_0_11_0, "014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"].sort());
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
      await migrate(posts, MIGRATIONS.filter((m) => !["013_web_drafts", "014_templates", "017_customer_pages", "027_studio_approve"].includes(m.version)));
      await posts.exec("UPDATE crm_schema_migrations SET version = '007_web_posts' WHERE version = '012_web_posts'");
      expect(await migrate(posts)).toEqual(["013_web_drafts", "014_templates", "017_customer_pages", "027_studio_approve"]);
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
      await migrate(stray, MIGRATIONS.filter((m) => !["013_web_drafts", "014_templates", "017_customer_pages", "027_studio_approve"].includes(m.version)));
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

  it("kit 0.12.1 on the owner's VM (web tables recorded as 007_web_posts · 008_web_drafts, then 008 … 011): renames both, applies 014_templates (and 015_photo_info · 016_photo_thumbs) only, keeps the rows, takes customer-page", async () => {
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
          expect([shape, path, await migrate(d)]).toEqual([shape, path, ["014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]]);
          expect(await migrate(d)).toEqual([]);
          expect(await renameLegacyMigrations(d)).toEqual([]);
          await expectUpgraded(d);
        } finally {
          await d.close();
        }
      }
    }
  });

  it("kit 0.12.1 on the owner's VM after kit 0.11.1 already renamed the rows (012 · 013 recorded): applies 014_templates (and 015_photo_info · 016_photo_thumbs) only", async () => {
    const d = await ownerDb(OWNER_SHAPES["0.7.1 → 0.10.0"]);
    try {
      // kit 0.11.1: the same rename, then nothing to apply (its list ends at 013_web_drafts)
      expect(await migrate(d, MIGRATIONS.slice(0, 13))).toEqual([]);
      expect(await recorded(d)).toEqual(MIGRATIONS.slice(0, 13).map((m) => m.version).sort());
      expect(await renameLegacyMigrations(d)).toEqual([]);
      expect(await migrate(d)).toEqual(["014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
      await expectUpgraded(d);
    } finally {
      await d.close();
    }
  });

  it("kit 0.12.3 on a kit 0.12.2 database: applies 015_photo_info (and 0.12.4's 016_photo_thumbs · 017_customer_pages, 0.12.5's 018_marks) only - and 0.12.6's 019_stages13 · 020_message_stages (crm_photo_info: request ids of 32 hex, 1-50 VIS, the customer's rows go with the customer)", async () => {
    const d = await openPglite();
    try {
      await migrate(d, MIGRATIONS.filter((m) => m.version < "015"));
      await d.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ('C1', 'telegram', '{}')");
      expect(await migrate(d)).toEqual(["015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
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

  it("kit 0.12.4 on a kit 0.12.3 database: applies 017_customer_pages only - the drafts there become public pages, a customer page's fields are checked (page id 12 hex, addresses ≤ 500, keep days 1-365)", async () => {
    const d = await openPglite();
    try {
      await migrate(d, MIGRATIONS.filter((m) => m.version !== "017_customer_pages"));
      const REQ = "0123456789abcdef0123456789abcdef";
      await d.query("INSERT INTO crm_web_drafts (request_id, site_id, reason, ref, requested_by, status, created_at, updated_at) VALUES ($1, 'g9-promo', 'manual', '{\"stockIds\": [\"NA123456\"]}', 'kim', 'released', now(), now())", [REQ]);
      expect(await migrate(d)).toEqual(["017_customer_pages"]);
      expect(await migrate(d)).toEqual([]);
      expect((await d.query("SELECT audience, page_id, page_url, removed_at, remove_fails FROM crm_web_drafts")).rows).toEqual([{ audience: "public", page_id: null, page_url: null, removed_at: null, remove_fails: 0 }]);
      const set = (sql: string, ...v: unknown[]) => d.query(`UPDATE crm_web_drafts SET ${sql} WHERE request_id = $1`, [REQ, ...v]);
      await set("audience = 'customer', page_id = $2, page_url = $3, remove_keep_days = 15", REQ.slice(0, 12), `https://g9-pages.web.app/p/${REQ.slice(0, 12)}/`);
      for (const [sql, v] of [["audience = $2", "private"], ["page_id = $2", "0123"], ["page_id = $2", "0123456789AB"], ["page_url = $2", `https://x.web.app/${"a".repeat(500)}`], ["remove_keep_days = $2", 0], ["remove_keep_days = $2", 366], ["remove_error = $2", "x".repeat(81)]] as const) {
        await expect(set(sql, v), `${sql} ${String(v).slice(0, 20)}`).rejects.toThrow();
      }
      expect((await d.query("SELECT indexname FROM pg_indexes WHERE tablename = 'crm_web_drafts' AND indexname = 'crm_web_drafts_customer_pages'")).rows).toHaveLength(1);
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
      expect(await migrate(old)).toEqual(["005_vis", "006_cloud_requests", "007_deals", "008_wa_onboarding", "009_erp_access", "010_telegram", "011_buyers", "012_web_posts", "013_web_drafts", "014_templates", "015_photo_info", "016_photo_thumbs", "017_customer_pages", "018_marks", "019_stages13", "020_message_stages", "021_web_users", "022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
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

// ------------------------------------------------------------------ kit 0.12.4: thumbnails and picks

describe("thumbnail jobs and picks (kit 0.12.4, 016_photo_thumbs)", () => {
  const L1 = "kcar|E1001|V1|1|0001";
  const L2 = "glovis|E1135|01|A|0101";
  const at = (min: number) => new Date(Date.parse("2026-10-19T05:00:00.000Z") + min * 60_000).toISOString();
  const customers = async () => {
    for (const id of ["CTG-t1", "CTG-t2"]) await db.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ($1, 'telegram', '{}')", [id]);
  };

  it("kit 0.12.4 on a kit 0.12.3 database: applies 016_photo_thumbs only - ids of 32 hex, 1-10 cars, the states, lot 1-5 · idx 1-48 · photo 1-999, one pick per screen request and draft id; the customer's rows go with the customer", async () => {
    const d = await openPglite();
    try {
      // 020_message_stages changes crm_thumb_jobs: a kit 0.12.3 database has neither
      await migrate(d, MIGRATIONS.filter((m) => !["016_photo_thumbs", "020_message_stages"].includes(m.version)));
      await d.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ('C1', 'telegram', '{}')");
      expect(await migrate(d)).toEqual(["016_photo_thumbs", "020_message_stages"]);
      expect(await migrate(d)).toEqual([]);
      const job = (id: string, vis: string[], o: { state?: string; screen?: string } = {}) =>
        d.query("INSERT INTO crm_thumb_jobs (job_id, screen_request, customer_id, vis, vis_key, requested_by, created_at, state) VALUES ($1, $2, 'C1', $3::text[], 'k', 'kim', now(), $4)", [id, o.screen ?? "req-t-0001", vis, o.state ?? "queued"]);
      await job("a".repeat(32), ["AB123456"]);
      for (const [id, vis, o] of [["NOT-HEX", ["AB123456"], {}], ["b".repeat(32), [], {}], ["c".repeat(32), Array.from({ length: 11 }, () => "AB123456"), {}], ["d".repeat(32), ["AB123456"], { state: "sent" }], ["e".repeat(32), ["AB123456"], { screen: "" }]] as const) {
        await expect(job(id, [...vis], o), id).rejects.toThrow();
      }
      const photo = (lot: number, idx: number, seq: number, state = "queued") =>
        d.query("INSERT INTO crm_thumb_photos (job_id, vis, lot_no, idx, lot_key, seq, state) VALUES ($1, 'AB123456', $2, $3, $4, $5, $6)", ["a".repeat(32), lot, idx, L1, seq, state]);
      await photo(1, 1, 1);
      for (const [lot, idx, seq, state] of [[6, 2, 1, "queued"], [1, 49, 1, "queued"], [1, 3, 0, "queued"], [1, 4, 1000, "queued"], [1, 5, 1, "gone"], [1, 1, 2, "queued"]] as const) {
        await expect(photo(lot, idx, seq, state), `${lot}/${idx}/${seq}/${state}`).rejects.toThrow();
      }
      const pick = (id: string, draft: string, screen: string) =>
        d.query("INSERT INTO crm_photo_picks (pick_id, draft_request_id, screen_request, customer_id, vehicles, requested_by, requested_at) VALUES ($1, $2, $3, 'C1', '[]', 'kim', now())", [id, draft, screen]);
      await pick("1".repeat(32), "2".repeat(32), "req-p-0001");
      await expect(pick("3".repeat(32), "2".repeat(32), "req-p-0002")).rejects.toThrow();
      await expect(pick("3".repeat(32), "4".repeat(32), "req-p-0001")).rejects.toThrow();
      await expect(pick("bad", "4".repeat(32), "req-p-0003")).rejects.toThrow();
      await d.query("DELETE FROM crm_customers WHERE customer_id = 'C1'");
      for (const t of ["crm_thumb_jobs", "crm_thumb_photos", "crm_photo_picks"]) expect((await d.query(`SELECT count(*)::int AS n FROM ${t}`)).rows, t).toEqual([{ n: 0 }]);
      expect((await d.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename IN ('crm_thumb_jobs', 'crm_photo_picks') ORDER BY 1")).rows.map((r) => r.indexname)).toEqual([
        "crm_photo_picks_draft_request_id_key",
        "crm_photo_picks_pkey",
        "crm_photo_picks_requested",
        "crm_photo_picks_screen_request_key",
        "crm_thumb_jobs_created",
        "crm_thumb_jobs_customer",
        "crm_thumb_jobs_pkey",
      ]);
    } finally {
      await d.close();
    }
  });

  it("thumbnail jobs: create once, reuse (same customer · dispatch · cars, not failed, recent), counts, the next open job, start once, packs and counts, finish, prune", async () => {
    await customers();
    const jobs = new ThumbJobRepository(db);
    const J = (n: number) => String(n).repeat(32).slice(0, 32);
    const make = (id: string, o: { customer?: string; dispatch?: string | null; vis?: string[]; at?: string; screen?: string } = {}) =>
      jobs.create({ job_id: id, screen_request: o.screen ?? `req-${id.slice(0, 4)}`, customer_id: o.customer ?? "CTG-t1", dispatch_id: o.dispatch === undefined ? "D-1" : o.dispatch, vis: o.vis ?? ["KL123456", "AB123456"], requested_by: "apps-script:owner@example.com", at: o.at ?? at(0) });
    const first = await make(J(1));
    expect(first).toMatchObject({ created: true, row: { job_id: J(1), vis: ["KL123456", "AB123456"], vis_key: "AB123456,KL123456", state: "queued", error: null, cars: [], photos: 0, bytes: 0, created_at: at(0) } });
    expect(visKey(["KL123456", "AB123456"])).toBe("AB123456,KL123456");
    expect(await make(J(1), { vis: ["ZZ999999"] })).toEqual({ created: false, row: first.row });
    await make(J(2), { at: at(10), vis: ["AB123456", "KL123456"] });
    await make(J(3), { at: at(20), dispatch: null });
    await make(J(4), { at: at(30), customer: "CTG-t2" });
    // the newest of the same customer, dispatch and cars since the time given; a failed one is not reused
    expect((await jobs.findReusable("CTG-t1", "D-1", "AB123456,KL123456", at(-60)))?.job_id).toBe(J(2));
    expect(await jobs.finish(J(2), "failed", at(11), "시간 초과")).toBe(true);
    expect(await jobs.finish(J(2), "done", at(12))).toBe(false);
    expect((await jobs.findReusable("CTG-t1", "D-1", "AB123456,KL123456", at(-60)))?.job_id).toBe(J(1));
    expect(await jobs.findReusable("CTG-t1", "D-1", "AB123456,KL123456", at(1))).toBeNull();
    expect((await jobs.findReusable("CTG-t1", null, "AB123456,KL123456", at(-60)))?.job_id).toBe(J(3));
    expect(await jobs.counts("CTG-t1", "D-1", at(-60))).toEqual({ mine: 2, all: 4 });
    expect(await jobs.counts("CTG-t1", null, at(15))).toEqual({ mine: 1, all: 2 });
    // the oldest open job; started once, with its cars and rows
    expect((await jobs.next())?.job_id).toBe(J(1));
    const cars = [{ vis: "KL123456", lots: [{ lot_no: 1, site: "kolon" as const, photos: 2 }], total: 2 }, { vis: "AB123456", lots: [], total: 0 }];
    const rows = [
      { vis: "KL123456", lot_no: 1, idx: 1, lot_key: "kolon|R1396|01|A|0001", seq: 3 },
      { vis: "KL123456", lot_no: 1, idx: 2, lot_key: "kolon|R1396|01|A|0001", seq: 7 },
    ];
    expect(await jobs.start(J(1), cars, rows)).toBe(true);
    expect(await jobs.start(J(1), cars, rows)).toBe(false);
    expect(await jobs.get(J(1))).toMatchObject({ state: "fetch", cars, photos: 2, fetched: 0 });
    expect((await jobs.photos(J(1))).map((p) => [p.vis, p.idx, p.seq, p.state, p.pack])).toEqual([["KL123456", 1, 3, "queued", null], ["KL123456", 2, 7, "queued", null]]);
    await jobs.markPack(J(1), "KL123456", 1, [{ idx: 1, state: "ok", bytes: 1500 }, { idx: 2, state: "expired", bytes: 0 }]);
    expect(await jobs.get(J(1))).toMatchObject({ fetched: 1, failed: 1, bytes: 1500 });
    expect((await jobs.photos(J(1))).map((p) => [p.idx, p.state, p.bytes, p.pack])).toEqual([[1, "ok", 1500, 1], [2, "expired", 0, 1]]);
    expect(await jobs.finish(J(1), "done", at(5))).toBe(true);
    expect(await jobs.get(J(1))).toMatchObject({ state: "done", done_at: at(5), error: null });
    expect((await jobs.next())?.job_id).toBe(J(3));
    // jobs made before the time given go, with their rows
    expect(await jobs.prune(at(15))).toEqual([J(1), J(2)]);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_thumb_photos")).rows).toEqual([{ n: 0 }]);
    expect((await jobs.next())?.job_id).toBe(J(3));
  });

  it("picks: create once, the screen request's, sent · error · resent, answers (applied once, newer kept, only the cars sent, unknown), used by one page request, recent, unanswered, prune", async () => {
    await customers();
    const picks = new PhotoPickRepository(db);
    const vehicles = [{ stockId: "AB123456", lot_key: L1, seqs: [3, 1], job: "f".repeat(32), idx: [2, 1] }];
    const make = (id: string, screen: string, when = at(0)) =>
      picks.create({ pick_id: id, draft_request_id: id.replace(/./u, "9"), screen_request: screen, customer_id: "CTG-t1", dispatch_id: "D-1", vehicles, requested_by: "kim", at: when });
    const P = "a".repeat(32);
    const made = await make(P, "req-pick-0001");
    expect(made).toMatchObject({ pick_id: P, draft_request_id: `9${"a".repeat(31)}`, vehicles, sent_at: null, answer: null, used_at: null });
    expect(await make(P, "req-other")).toEqual(made);
    expect((await picks.getByScreen("req-pick-0001"))?.pick_id).toBe(P);
    expect(await picks.getByScreen("req-none")).toBeNull();
    await picks.markError(P, "x".repeat(300));
    expect((await picks.get(P))!.send_error).toHaveLength(200);
    await picks.markSent(P, at(1));
    expect(await picks.get(P)).toMatchObject({ sent_at: at(1), send_error: null });
    // no answer for 30 minutes: listed for the resend, once
    expect((await picks.unanswered(at(31))).map((r) => r.pick_id)).toEqual([P]);
    expect(await picks.unanswered(at(1))).toEqual([]);
    await picks.markResent(P, at(32));
    expect(await picks.unanswered(at(60))).toEqual([]);
    const answer = (extracted: number, o: { error?: string | null } = {}) => ({
      vehicles: [{ stockId: "AB123456", lotKey: L1, total: 2, extracted, failed: 2 - extracted, seqs: [3, 1].slice(0, extracted) }, { stockId: "ZZ999999", lotKey: L2, total: 1, extracted: 1, failed: 0, seqs: [1] }],
      missing: ["ZZ999998"],
      error: o.error ?? null,
    });
    expect(await picks.answer("b".repeat(32), answer(2), at(33), at(33))).toBe("unknown");
    expect(await picks.answer(P, answer(1), at(33), at(34))).toBe("applied");
    expect(await picks.answer(P, answer(0), at(32), at(35))).toBe("duplicate");
    expect(await picks.answer(P, answer(2, { error: "timeout" }), at(36), at(36))).toBe("duplicate");
    expect(await picks.get(P)).toMatchObject({
      answered_at: at(34),
      answer: { at: at(36), vehicles: [{ stockId: "AB123456", lotKey: L1, total: 2, extracted: 2, failed: 0, seqs: [3, 1] }], missing: [], error: "timeout" },
    });
    // one page request per pick: the same request again yes, another no
    expect(await picks.markUsed(P, "req-page-0001", at(40))).toBe(true);
    expect(await picks.markUsed(P, "req-page-0001", at(41))).toBe(true);
    expect(await picks.markUsed(P, "req-page-0002", at(42))).toBe(false);
    expect(await picks.get(P)).toMatchObject({ used_at: at(40), used_by_request: "req-page-0001" });
    await make("c".repeat(32), "req-pick-0002", at(-60 * 24 * 31));
    expect((await picks.recent(at(-60))).map((r) => r.pick_id)).toEqual([P]);
    expect(await picks.prune(at(-60 * 24 * 30))).toBe(1);
    expect((await picks.recent(at(-60 * 24 * 40))).map((r) => r.pick_id)).toEqual([P]);
  });

  it("photo info for the thumbnails: per VIS the newest answer of the customer and dispatch that asked for it - lots (lot keys kept), unsupported (a collector before v7.12.18) or none", async () => {
    await customers();
    const info = new PhotoInfoRepository(db);
    const ask = async (id: string, vis: string[], when: string, o: { dispatch?: string | null; customer?: string } = {}) =>
      info.create({ request_id: id, screen_request: `req-${id.slice(0, 6)}`, customer_id: o.customer ?? "CTG-t1", dispatch_id: o.dispatch === undefined ? "D-1" : o.dispatch, vis, requested_by: "kim", at: when });
    const V = (stockId: string, thumbs: Array<{ lot_key: string; seqs: number[] }> | null) => ({ stockId, site: "kcar" as const, lots: 1, auction: null, g9: null, usable: null, excluded: null, thumbs });
    await ask("1".repeat(32), ["AB123456", "KL123456"], at(0));
    await info.answer("1".repeat(32), { vehicles: [V("AB123456", [{ lot_key: L1, seqs: [1, 2] }]), V("KL123456", [])], missing: [], thumbsSupported: true }, at(0), at(0));
    await ask("2".repeat(32), ["AB123456"], at(5));
    await info.answer("2".repeat(32), { vehicles: [V("AB123456", [{ lot_key: L2, seqs: [4] }])], missing: [], thumbsSupported: true }, at(5), at(5));
    // an answer of an older collector, of another dispatch, and an unanswered newer request
    await ask("3".repeat(32), ["GL123456"], at(6));
    await info.answer("3".repeat(32), { vehicles: [V("GL123456", null)], missing: [], thumbsSupported: false }, at(6), at(6));
    await ask("4".repeat(32), ["MX123456"], at(7), { dispatch: null });
    await info.answer("4".repeat(32), { vehicles: [], missing: ["MX123456"], thumbsSupported: true }, at(7), at(7));
    await ask("5".repeat(32), ["AB123456"], at(8));
    const got = await info.latestThumbs("CTG-t1", "D-1", ["AB123456", "KL123456", "GL123456", "MX123456"], at(-60));
    expect(Object.fromEntries(got)).toEqual({
      AB123456: { kind: "lots", lots: [{ lot_key: L2, seqs: [4] }], request_id: "2".repeat(32) },
      KL123456: { kind: "lots", lots: [], request_id: "1".repeat(32) },
      GL123456: { kind: "unsupported" },
      MX123456: { kind: "none" },
    });
    // the other dispatch's answer: the car is in missing - no lots, not refused
    expect(Object.fromEntries(await info.latestThumbs("CTG-t1", null, ["MX123456"], at(-60)))).toEqual({ MX123456: { kind: "lots", lots: [], request_id: "4".repeat(32) } });
    // too old, or another customer's
    expect(Object.fromEntries(await info.latestThumbs("CTG-t1", "D-1", ["KL123456"], at(1)))).toEqual({ KL123456: { kind: "none" } });
    expect(Object.fromEntries(await info.latestThumbs("CTG-t2", "D-1", ["AB123456"], at(-60)))).toEqual({ AB123456: { kind: "none" } });
    // the answer keeps thumbsSupported; an answer of 0.12.3 (no such field) reads as unsupported
    await db.query("UPDATE crm_photo_info SET answer = answer - 'thumbsSupported' WHERE request_id = $1", ["2".repeat(32)]);
    expect(Object.fromEntries(await info.latestThumbs("CTG-t1", "D-1", ["AB123456"], at(-60)))).toEqual({ AB123456: { kind: "unsupported" } });
  });

  it("kit 0.12.4 review: an answer that cannot tell whether the collector serves thumbnails (thumbsSupported null - every VIS missing) is not 'unsupported'; an error answer is 'failed' with its token; both kept on the row", async () => {
    await customers();
    const info = new PhotoInfoRepository(db);
    const ask = (id: string, vis: string[], when: string) => info.create({ request_id: id, screen_request: `req-${id.slice(0, 6)}`, customer_id: "CTG-t1", dispatch_id: "D-1", vis, requested_by: "kim", at: when });
    // G9 stock with no auction record: the collector (v7.12.18) answers vehicles [] and every VIS missing
    await ask("6".repeat(32), ["AB123456", "KL123456"], at(0));
    expect(await info.answer("6".repeat(32), { vehicles: [], missing: ["AB123456", "KL123456"], thumbsSupported: null, error: null }, at(0), at(0))).toBe("applied");
    expect((await info.get("6".repeat(32)))!.answer).toMatchObject({ thumbsSupported: null, error: null, missing: ["AB123456", "KL123456"] });
    expect(Object.fromEntries(await info.latestThumbs("CTG-t1", "D-1", ["AB123456"], at(-60)))).toEqual({ AB123456: { kind: "lots", lots: [], request_id: "6".repeat(32) } });
    // the collector failed to build the answer (internal · bad-ref · too-large): failed, with its token
    await ask("7".repeat(32), ["GL123456"], at(1));
    await info.answer("7".repeat(32), { vehicles: [], missing: [], thumbsSupported: null, error: "internal" }, at(1), at(1));
    expect((await info.get("7".repeat(32)))!.answer).toMatchObject({ thumbsSupported: null, error: "internal" });
    expect(Object.fromEntries(await info.latestThumbs("CTG-t1", "D-1", ["GL123456"], at(-60)))).toEqual({ GL123456: { kind: "failed", error: "internal" } });
  });

  it("kit 0.12.4 review: a done job is reused only when every photo of it came (ok) - one expired, pending, missing, failed or capped is asked again; a queued or fetching job is reused", async () => {
    await customers();
    const jobs = new ThumbJobRepository(db);
    const key = "AB123456";
    const make = (id: string, when: string) => jobs.create({ job_id: id, screen_request: `req-${id.slice(0, 4)}`, customer_id: "CTG-t1", dispatch_id: "D-1", vis: [key], requested_by: "kim", at: when });
    const run = async (id: string, states: Array<"ok" | "expired" | "pending" | "missing" | "failed" | "cap">) => {
      await jobs.start(id, [{ vis: key, lots: [{ lot_no: 1, site: "kcar", photos: states.length }], total: states.length }], states.map((_, i) => ({ vis: key, lot_no: 1, idx: i + 1, lot_key: L1, seq: i + 1 })));
      await jobs.markPack(id, key, 1, states.map((state, i) => ({ idx: i + 1, state, bytes: state === "ok" ? 100 : 0 })));
      await jobs.finish(id, "done", at(1));
    };
    await make("a".repeat(32), at(0));
    // queued, then being fetched: reused
    expect((await jobs.findReusable("CTG-t1", "D-1", key, at(-60)))?.job_id).toBe("a".repeat(32));
    for (const bad of ["expired", "pending", "missing", "failed", "cap"] as const) {
      await db.query("DELETE FROM crm_thumb_jobs");
      await make("a".repeat(32), at(0));
      await run("a".repeat(32), ["ok", bad, "ok"]);
      expect(await jobs.get("a".repeat(32)), bad).toMatchObject({ state: "done", failed: 1 });
      expect(await jobs.findReusable("CTG-t1", "D-1", key, at(-60)), bad).toBeNull();
    }
    // every photo ok: reused; an older one with a photo not ok stays out even beside it
    await make("b".repeat(32), at(2));
    await run("b".repeat(32), ["ok", "ok"]);
    expect((await jobs.findReusable("CTG-t1", "D-1", key, at(-60)))?.job_id).toBe("b".repeat(32));
    await make("c".repeat(32), at(3));
    await run("c".repeat(32), ["expired"]);
    expect((await jobs.findReusable("CTG-t1", "D-1", key, at(-60)))?.job_id).toBe("b".repeat(32));
  });

  it("kit 0.12.4 second review: a car's newest lot keeps a done job from being reused by any photo not ok - photos of its older lots expired past D+2, missing or pending (shown only) never do, failed or capped ones do (third review); a car whose answer named lots but that got no row does, a car whose answer named none does not; a row the plan marks failed starts so", async () => {
    await customers();
    const jobs = new ThumbJobRepository(db);
    const vis = ["AB123456", "KL123456"];
    const key = visKey(vis);
    type State = "ok" | "expired" | "pending" | "missing" | "failed" | "cap";
    /** A done job: AB123456 with lot 1 and lot 2 photos in these states; KL123456 with lots named but no row, or none. */
    const run = async (id: string, minute: number, lot1: State[], lot2: State[], klLots: boolean) => {
      await jobs.create({ job_id: id, screen_request: `req-${id.slice(0, 4)}`, customer_id: "CTG-t1", dispatch_id: "D-1", vis, requested_by: "kim", at: at(minute) });
      const rows = [...lot1.map((_, i) => ({ lot_no: 1, lot_key: L1, seq: i + 1 })), ...lot2.map((_, i) => ({ lot_no: 2, lot_key: L2, seq: i + 1 }))].map((r, i) => ({ vis: "AB123456", idx: i + 1, ...r }));
      const cars = [
        { vis: "AB123456", lots: [{ lot_no: 1, site: "kcar" as const, photos: lot1.length }, { lot_no: 2, site: "glovis" as const, photos: lot2.length }], total: rows.length },
        { vis: "KL123456", lots: klLots ? [{ lot_no: 1, site: "kolon" as const, photos: 0 }] : [], total: 0 },
      ];
      expect(await jobs.start(id, cars, rows)).toBe(true);
      await jobs.markPack(id, "AB123456", 1, [...lot1, ...lot2].map((state, i) => ({ idx: i + 1, state, bytes: state === "ok" ? 100 : 0 })));
      await jobs.finish(id, "done", at(minute + 1));
    };
    // lot 1 all ok, lot 2 past D+2 (expired), one missing and one pending: reused although `failed` counts them
    await run("a".repeat(32), 0, ["ok", "ok"], ["expired", "missing", "pending"], false);
    expect(await jobs.get("a".repeat(32))).toMatchObject({ state: "done", fetched: 2, failed: 3 });
    expect((await jobs.findReusable("CTG-t1", "D-1", key, at(-60)))?.job_id).toBe("a".repeat(32));
    // a newer one whose newest lot has a photo a retry or [원본 받기] can change: not reused - the older one is
    for (const bad of ["expired", "pending", "missing", "failed", "cap"] as const) {
      await db.query("DELETE FROM crm_thumb_jobs WHERE job_id = $1", ["b".repeat(32)]);
      await run("b".repeat(32), 5, ["ok", bad], ["ok"], false);
      expect((await jobs.findReusable("CTG-t1", "D-1", key, at(-60)))?.job_id, bad).toBe("a".repeat(32));
    }
    // kit 0.12.4 third review: a newer one with a photo of an older lot failed (X5 could not list the lot, or the photo
    // did not come) or capped - asking again can bring it: not reused either
    for (const bad of ["failed", "cap"] as const) {
      await db.query("DELETE FROM crm_thumb_jobs WHERE job_id = $1", ["b".repeat(32)]);
      await run("b".repeat(32), 5, ["ok"], ["expired", bad], false);
      expect((await jobs.findReusable("CTG-t1", "D-1", key, at(-60)))?.job_id, `lot 2 ${bad}`).toBe("a".repeat(32));
    }
    // a newer one with KL123456's answer naming a lot but no row of it (X5 counted none, or knew no such lot): not reused
    await run("c".repeat(32), 10, ["ok"], [], true);
    expect((await jobs.findReusable("CTG-t1", "D-1", key, at(-60)))?.job_id).toBe("a".repeat(32));
    // a newer one like the first: reused
    await run("d".repeat(32), 15, ["ok"], ["expired"], false);
    expect((await jobs.findReusable("CTG-t1", "D-1", key, at(-60)))?.job_id).toBe("d".repeat(32));
    // the plan marks a row failed (a lot X5 could not list): it starts failed, not queued
    await jobs.create({ job_id: "e".repeat(32), screen_request: "req-eeee", customer_id: "CTG-t1", dispatch_id: "D-1", vis, requested_by: "kim", at: at(20) });
    await jobs.start("e".repeat(32), [], [{ vis: "AB123456", lot_no: 1, idx: 1, lot_key: L1, seq: 1, state: "failed" }, { vis: "AB123456", lot_no: 1, idx: 2, lot_key: L1, seq: 2 }]);
    expect((await jobs.photos("e".repeat(32))).map((p) => [p.idx, p.state, p.pack])).toEqual([[1, "failed", null], [2, "queued", null]]);
  });
});

describe("AAA marks (kit 0.12.5, 018_marks)", () => {
  const INQ = "Q-20261024093000-a1b2c3";
  const L1 = "kcar|E1001|ANSEONG||7";
  const L2 = "glovis|1136|1100||0101";
  const at = (min: number) => new Date(Date.parse("2026-10-24T00:00:00.000Z") + min * 60_000).toISOString();
  const R = (n: number) => n.toString(16).padStart(32, "0");

  it("kit 0.12.5 on a kit 0.12.4 database: applies 018_marks only - request ids of 32 hex, the kinds, sources and statuses as listed, the actor 1-80, a country of two capitals, one request per screen request and per proposal; a car once per inquiry and lot; an event once per inquiry, mark, kind, time, lot (no lot counts as one) and content", async () => {
    const d = await openPglite();
    try {
      // 029_marks_ledger changes crm_mark_requests · crm_marks · crm_track_events: a kit 0.12.4 database has neither
      await migrate(d, MIGRATIONS.filter((m) => !["018_marks", "029_marks_ledger"].includes(m.version)));
      expect(await migrate(d)).toEqual(["018_marks", "029_marks_ledger"]);
      expect(await migrate(d)).toEqual([]);
      const req = (o: Record<string, unknown>) => {
        const r = { request_id: R(1), kind: "set", source: "screen", screen_request: null, dispatch_id: null, country: null, requested_by: "kim", ...o };
        return d.query(
          "INSERT INTO crm_mark_requests (request_id, kind, source, screen_request, dispatch_id, inquiry_id, customer_id, country, requested_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, 'C1', $7, $8, now())",
          [r.request_id, r.kind, r.source, r.screen_request, r.dispatch_id, INQ, r.country, r.requested_by],
        );
      };
      await req({ screen_request: "req-0125-0001", dispatch_id: "D-1", country: "KZ" });
      await req({ request_id: R(2), kind: "clear", source: "deal_end" });
      for (const bad of [
        { request_id: "NOT-HEX" },
        { request_id: R(3), kind: "unset" },
        { request_id: R(3), source: "cli" },
        { request_id: R(3), requested_by: "" },
        { request_id: R(3), requested_by: "x".repeat(81) },
        { request_id: R(3), country: "kz" },
        { request_id: R(3), screen_request: "req-0125-0001" },
        { request_id: R(3), dispatch_id: "D-1" },
        { request_id: R(1) },
      ]) {
        await expect(req(bad), JSON.stringify(bad)).rejects.toThrow();
      }
      const mark = (lot: string, o: Record<string, unknown> = {}) =>
        d.query("INSERT INTO crm_marks (inquiry_id, lot_key, customer_id, status, source, request_id, ended, created_at, updated_at) VALUES ($1, $2, 'C1', $3, $4, $5, $6, now(), now())", [
          INQ, lot, o.status ?? "requested", o.source ?? "screen", R(1), o.ended ?? null,
        ]);
      await mark(L1);
      await mark(L2, { status: "refused", source: "dispatch", ended: "expired" });
      for (const bad of [[L1, {}], ["kcar|E1|V||9", { status: "deleted" }], ["kcar|E1|V||9", { source: "deal_end" }], ["kcar|E1|V||9", { ended: "gone" }]] as const) {
        await expect(mark(bad[0], bad[1]), JSON.stringify(bad)).rejects.toThrow();
      }
      const ev = (o: { kind?: string; lot?: string | null } = {}) =>
        d.query(
          "INSERT INTO crm_track_events (inquiry_id, customer_id, mark_id, kind, at, lot_key, data, request_id, received_at) VALUES ($1, 'C1', 7, $2, $3, $4, '{}', $5, now()) ON CONFLICT DO NOTHING RETURNING id",
          [INQ, o.kind ?? "RELIST", at(0), o.lot === undefined ? L1 : o.lot, R(9)],
        );
      expect((await ev()).rows).toHaveLength(1);
      expect((await ev()).rows).toHaveLength(0);
      expect((await ev({ lot: L2 })).rows).toHaveLength(1);
      expect((await ev({ lot: null })).rows).toHaveLength(1);
      expect((await ev({ lot: null })).rows).toHaveLength(0);
      expect((await ev({ kind: "EXPIRED", lot: null })).rows).toHaveLength(1);
      // two CROSS_LIST of one lot in one second differ in their content (the other lot)
      const cross = (other: string) =>
        d.query(
          "INSERT INTO crm_track_events (inquiry_id, customer_id, mark_id, kind, at, lot_key, data, request_id, received_at) VALUES ($1, 'C1', 7, 'CROSS_LIST', $2, $3, $4::jsonb, $5, now()) ON CONFLICT DO NOTHING RETURNING id",
          [INQ, at(1), L1, JSON.stringify({ other }), R(9)],
        );
      expect((await cross("K Car 안성 7")).rows).toHaveLength(1);
      expect((await cross("KOLON 1395 12")).rows).toHaveLength(1);
      expect((await cross("K Car 안성 7")).rows).toHaveLength(0);
      await expect(ev({ kind: "MATCH" })).rejects.toThrow();
      expect((await d.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename IN ('crm_mark_requests', 'crm_marks', 'crm_track_events') ORDER BY 1")).rows.map((r) => r.indexname)).toEqual([
        "crm_mark_requests_dispatch_id_key",
        "crm_mark_requests_inquiry",
        "crm_mark_requests_pkey",
        "crm_mark_requests_request_oid",
        "crm_mark_requests_screen_request_key",
        "crm_marks_customer",
        "crm_marks_mark",
        "crm_marks_mark_oid",
        "crm_marks_pkey",
        "crm_track_events_customer",
        "crm_track_events_ledger_once",
        "crm_track_events_once",
        "crm_track_events_pkey",
      ]);
    } finally {
      await d.close();
    }
  });

  it("MarkRepository: a request once, with a set's cars (an active car kept as it is, another asked for again starting over); sent · error · resent; unsent and unanswered leave out a row without cars, one with the CRM's own error and a set cleared after; the counts; the inquiries by their newest activity, their cars (active first), newest requests and events", async () => {
    const repo = new MarkRepository(db);
    const set = (id: string, vehicles: Array<{ lot_key: string; vis: string | null }>, when: string, o: Record<string, unknown> = {}) =>
      repo.createRequest({ request_id: id, kind: "set", source: "screen", screen_request: null, dispatch_id: null, inquiry_id: INQ, customer_id: "CTG-m1", country: null, vehicles, requested_by: "kim", at: when, ...o });
    const first = await set(R(1), [{ lot_key: L1, vis: "AB123456" }, { lot_key: L2, vis: null }], at(0));
    expect(first).toMatchObject({ created: true, row: { request_id: R(1), kind: "set", vehicles: [{ lot_key: L1, vis: "AB123456" }, { lot_key: L2, vis: null }], created_at: at(0), sent_at: null, answer: null, error: null } });
    expect(await set(R(1), [{ lot_key: "kcar|E9|V||9", vis: null }], at(1))).toEqual({ created: false, row: first.row });
    const row = async (lot: string) => (await repo.marksOf([INQ])).find((m) => m.lot_key === lot)!;
    expect(await repo.marksOf([INQ])).toHaveLength(2);
    // the collector marked L1 (mark 7); L2 was not found there
    const result = (vehicles: Array<{ lotKey: string; status: "marked" | "unknown_lot"; markId: number | null }>) => ({ inquiryId: INQ, customerRef: "CTG-m1", country: null, cleared: null, vehicles: vehicles.map((v) => ({ ...v, vis: null })), error: null });
    expect(await repo.answerResult(R(1), result([{ lotKey: L1, status: "marked", markId: 7 }, { lotKey: L2, status: "unknown_lot", markId: null }]), at(2), at(2))).toEqual({ outcome: "applied", kind: "set" });
    expect(await row(L1)).toMatchObject({ status: "marked", active: true, mark_id: 7, since: at(2), vis: "AB123456", request_id: R(1), created_at: at(0) });
    // asked for again: the active L1 as it is (its VIS kept), L2 starts over (requested, this request, created now)
    await set(R(2), [{ lot_key: L1, vis: null }, { lot_key: L2, vis: "MU123456" }], at(10));
    expect(await row(L1)).toMatchObject({ status: "marked", active: true, mark_id: 7, since: at(2), vis: "AB123456", request_id: R(1), created_at: at(0), updated_at: at(10) });
    expect(await row(L2)).toMatchObject({ status: "requested", active: false, vis: "MU123456", request_id: R(2), created_at: at(10), since: null, until: null, ended: null });
    // sent · error · resent
    await repo.markSendError(R(2), "x".repeat(300));
    expect((await repo.getRequest(R(2)))!.send_error).toHaveLength(200);
    await repo.markSent(R(2), at(11));
    await repo.markSent(R(2), at(12));
    expect(await repo.getRequest(R(2))).toMatchObject({ sent_at: at(11), send_error: null });
    // the resend's lists: R(1) answered (an answer proves it arrived), R(2) confirmed without an answer
    expect((await repo.getRequest(R(1)))!.sent_at).toBe(at(2));
    expect(await repo.unsent(at(100))).toEqual([]);
    const OLD_ENOUGH = at(-1000);
    expect((await repo.unanswered(at(100), at(100), OLD_ENOUGH)).map((r) => r.request_id)).toEqual([R(2)]);
    expect(await repo.unanswered(at(11), at(11), OLD_ENOUGH)).toEqual([]);
    // sent again: then only once the again-time is past it, while the request is younger than the bound
    await repo.markResent(R(2), at(45));
    await repo.markResent(R(2), at(50));
    expect((await repo.getRequest(R(2)))!.resent_at).toBe(at(50));
    expect(await repo.unanswered(at(100), at(40), OLD_ENOUGH)).toEqual([]);
    expect((await repo.unanswered(at(100), at(60), OLD_ENOUGH)).map((r) => r.request_id)).toEqual([R(2)]);
    expect(await repo.unanswered(at(100), at(60), at(10))).toEqual([]);
    // a set without cars (the CRM's no-lots) is never sent; a list and a set not confirmed are, once a minute old
    await repo.createRequest({ request_id: R(3), kind: "set", source: "dispatch", screen_request: null, dispatch_id: "D-1", inquiry_id: INQ, customer_id: "CTG-m1", country: null, vehicles: [], requested_by: "dispatch-approval", at: at(20), error: "no-lots" });
    await repo.createRequest({ request_id: R(4), kind: "list", source: "screen", screen_request: "req-0125-0050", dispatch_id: null, inquiry_id: INQ, customer_id: "CTG-m1", country: null, vehicles: [], requested_by: "kim", at: at(21) });
    await set(R(8), [{ lot_key: L1, vis: null }], at(25));
    expect((await repo.unsent(at(100))).map((r) => r.request_id)).toEqual([R(4), R(8)]);
    expect((await repo.unsent(at(22))).map((r) => r.request_id)).toEqual([R(4)]);
    // a clear made after a set: the set is not sent any more (unsent or unanswered)
    await repo.createRequest({ request_id: R(5), kind: "clear", source: "screen", screen_request: "req-0125-0051", dispatch_id: null, inquiry_id: INQ, customer_id: "CTG-m1", country: null, vehicles: [], requested_by: "kim", at: at(30) });
    expect((await repo.unsent(at(100))).map((r) => r.request_id)).toEqual([R(4), R(5)]);
    await db.query("UPDATE crm_mark_requests SET resent_at = NULL WHERE request_id = $1", [R(2)]);
    expect(await repo.unanswered(at(100), at(100), OLD_ENOUGH)).toEqual([]);
    expect(await repo.statusCounts()).toEqual({ marks: { requested: 1, active: 1 }, track_events: 0 });

    // the inquiries for marks.json: by their newest activity (a car's change, an event, a request) since the time given
    const OTHER = "Q-20261020000000-d4e5f6";
    const OLD = "Q-20260801000000-a0a0a0";
    await repo.addEvents({ inquiryId: OTHER, customerRef: "CTG-m2", events: Array.from({ length: 12 }, (_, i) => ({ kind: "RELIST" as const, at: at(40 + i), lotKey: L1, vis: null, markId: 9, lot: null, history: null, price: null, result: null, other: null, expired: null })) }, R(6), at(60));
    await db.query("INSERT INTO crm_marks (inquiry_id, lot_key, customer_id, status, source, request_id, created_at, updated_at) VALUES ($1, $2, 'CTG-m3', 'marked', 'screen', $3, $4, $4)", [OLD, L1, R(7), at(-90 * 24 * 60)]);
    for (let i = 0; i < 6; i++) await repo.createRequest({ request_id: R(20 + i), kind: "list", source: "screen", screen_request: `req-0125-01${i}`, dispatch_id: null, inquiry_id: INQ, customer_id: "CTG-m1", country: null, vehicles: [], requested_by: "kim", at: at(70 + i) });
    expect(await repo.recentInquiries(at(-60 * 24 * 60), 200)).toEqual([
      { inquiry_id: INQ, customer_id: "CTG-m1", at: at(75) },
      { inquiry_id: OTHER, customer_id: "CTG-m2", at: at(51) },
    ]);
    expect((await repo.recentInquiries(at(-100 * 24 * 60), 200)).map((r) => r.inquiry_id)).toEqual([INQ, OTHER, OLD]);
    expect((await repo.recentInquiries(at(-100 * 24 * 60), 1)).map((r) => r.inquiry_id)).toEqual([INQ]);
    expect((await repo.marksOf([INQ])).map((m) => [m.lot_key, m.active])).toEqual([[L1, true], [L2, false]]);
    expect((await repo.requestsOf([INQ, OTHER], 5)).map((r) => r.request_id)).toEqual([R(25), R(24), R(23), R(22), R(21)]);
    const events = await repo.eventsOf([INQ, OTHER], 10);
    expect(events.map((e) => e.at)).toEqual(Array.from({ length: 10 }, (_, i) => at(51 - i)));
    expect(events[0]).toMatchObject({ inquiry_id: OTHER, customer_id: "CTG-m2", mark_id: 9, kind: "RELIST", lot_key: L1, vis: null, request_id: R(6), received_at: at(60), data: { lot: null, history: null, price: null, result: null, other: null, expired: null } });
    expect(await repo.marksOf([])).toEqual([]);
  });

  it("review fixes: a clear never goes after a newer set went (a set's older unsent clears listed for it); a set or a clear answered internal is sent again and its next answer applied (a list only once); a collector status that changed nothing keeps an active car; inquiries with requests only listed; the newest clear the collector did", async () => {
    const repo = new MarkRepository(db);
    const Q2 = "Q-20261024100000-b2c3d4";
    const make = (id: string, kind: "set" | "clear" | "list", when: string, vehicles: Array<{ lot_key: string; vis: string | null }> = []) =>
      repo.createRequest({ request_id: id, kind, source: "screen", screen_request: null, dispatch_id: null, inquiry_id: Q2, customer_id: "CTG-r1", country: null, vehicles, requested_by: "kim", at: when });
    const ok = { inquiryId: Q2, customerRef: "CTG-r1", country: null, cleared: null, error: null };
    // a car active under mark 7
    await make(R(31), "set", at(0), [{ lot_key: L1, vis: "AB123456" }]);
    await repo.markSent(R(31), at(0));
    await repo.answerResult(R(31), { ...ok, vehicles: [{ lotKey: L1, status: "marked", markId: 7, vis: "AB123456" }] }, at(1), at(1));
    // a clear that did not go, then a set made after it: the set lists it to go first; once the set went the clear never goes
    await make(R(32), "clear", at(10));
    await make(R(33), "set", at(11), [{ lot_key: L2, vis: null }]);
    expect((await repo.unsentClears(Q2, at(11))).map((r) => r.request_id)).toEqual([R(32)]);
    expect(await repo.unsentClears(Q2, at(10))).toEqual([]);
    expect((await repo.unsent(at(100))).map((r) => r.request_id)).toEqual([R(32), R(33)]);
    await repo.markSent(R(33), at(12));
    expect(await repo.unsent(at(100))).toEqual([]);
    // the same for a clear that went without an answer
    await repo.markSent(R(32), at(10));
    expect((await repo.unanswered(at(100), at(100), at(-1000))).map((r) => r.request_id)).toEqual([R(33)]);
    // the set answered internal: sent again 30 minutes after that answer, and the next answer is applied
    await repo.answerResult(R(33), { ...ok, vehicles: [], error: "internal" }, at(13), at(13));
    expect((await repo.marksOf([Q2])).find((m) => m.lot_key === L2)).toMatchObject({ status: "refused", active: false });
    expect(await repo.unanswered(at(13), at(13), at(-1000))).toEqual([]);
    expect((await repo.unanswered(at(44), at(44), at(-1000))).map((r) => r.request_id)).toEqual([R(33)]);
    expect(await repo.answerResult(R(33), { ...ok, vehicles: [], error: "internal" }, at(13), at(14))).toEqual({ outcome: "duplicate", kind: "set" });
    expect(await repo.answerResult(R(33), { ...ok, vehicles: [{ lotKey: L2, status: "marked", markId: 8, vis: null }] }, at(50), at(50))).toEqual({ outcome: "applied", kind: "set" });
    expect((await repo.marksOf([Q2])).find((m) => m.lot_key === L2)).toMatchObject({ status: "marked", active: true, mark_id: 8 });
    expect(await repo.getRequest(R(33))).toMatchObject({ error: null, answered_at: at(50) });
    expect(await repo.answerResult(R(33), { ...ok, vehicles: [], error: "internal" }, at(49), at(51))).toEqual({ outcome: "duplicate", kind: "set" });
    expect((await repo.getRequest(R(33)))!.error).toBeNull();
    expect(await repo.unanswered(at(1000), at(1000), at(-1000))).toEqual([]);
    // a list answered internal is not sent again; a bad-ref answer is not either
    await make(R(34), "list", at(60));
    await repo.markSent(R(34), at(60));
    await repo.answerState(R(34), { inquiryId: Q2, customerRef: null, vehicles: [], error: "internal" }, at(61), at(61));
    await make(R(35), "set", at(62), [{ lot_key: L2, vis: null }]);
    await repo.markSent(R(35), at(62));
    await repo.answerResult(R(35), { ...ok, vehicles: [], error: "bad-ref" }, at(63), at(63));
    expect(await repo.unanswered(at(1000), at(1000), at(-1000))).toEqual([]);
    // the active L1 asked for again: unknown_lot, no_identity and not_marked change nothing at the collector - it stays as it is
    for (const [i, status] of (["unknown_lot", "no_identity", "not_marked"] as const).entries()) {
      await make(R(36 + i), "set", at(70 + i), [{ lot_key: L1, vis: null }]);
      await repo.answerResult(R(36 + i), { ...ok, vehicles: [{ lotKey: L1, status, markId: null, vis: null }] }, at(70 + i), at(70 + i));
      expect((await repo.marksOf([Q2])).find((m) => m.lot_key === L1), status).toMatchObject({ status: "marked", active: true, mark_id: 7, since: at(1), ended: null });
    }
    // a car asked for on two lots the collector marked once (L2 answered already, mark 8): mark.state ends every row of it
    await make(R(39), "set", at(73), [{ lot_key: "kcar|E1002|ANSEONG||8", vis: null }]);
    await repo.answerResult(R(39), { ...ok, vehicles: [{ lotKey: "kcar|E1002|ANSEONG||8", status: "already", markId: 8, vis: null }] }, at(73), at(73));
    const mark8 = async () => (await repo.marksOf([Q2])).filter((m) => m.mark_id === 8).sort((a, b) => a.lot_key.localeCompare(b.lot_key));
    expect((await mark8()).map((m) => [m.lot_key, m.active])).toEqual([[L2, true], ["kcar|E1002|ANSEONG||8", true]]);
    await make(R(44), "list", at(74));
    expect(await repo.answerState(R(44), { inquiryId: Q2, customerRef: null, error: null, vehicles: [{ lotKey: L2, vis: null, markId: 8, active: false, since: at(50), until: at(74), inquiryId: Q2, customerRef: "CTG-r1" }] }, at(74), at(74))).toEqual({ outcome: "applied", updated: 2 });
    expect((await mark8()).map((m) => [m.lot_key, m.active, m.until, m.ended])).toEqual([
      [L2, false, at(74), "expired"],
      ["kcar|E1002|ANSEONG||8", false, at(74), "expired"],
    ]);
    // a car asked for again (requested - waiting for a newer set's answer) still holding an old mark: an old, ended mark
    // in mark.state leaves it as it is (an active one would mark it)
    await make(R(45), "set", at(75), [{ lot_key: "kcar|E1003|ANSEONG||9", vis: null }]);
    await db.query("UPDATE crm_marks SET mark_id = 9 WHERE inquiry_id = $1 AND lot_key = 'kcar|E1003|ANSEONG||9'", [Q2]);
    await make(R(46), "list", at(76));
    expect(await repo.answerState(R(46), { inquiryId: Q2, customerRef: null, error: null, vehicles: [{ lotKey: "kcar|E1003|ANSEONG||9", vis: null, markId: 9, active: false, since: at(1), until: at(5), inquiryId: Q2, customerRef: "CTG-r1" }] }, at(76), at(76))).toEqual({ outcome: "applied", updated: 0 });
    expect((await repo.marksOf([Q2])).find((m) => m.lot_key === "kcar|E1003|ANSEONG||9")).toMatchObject({ status: "requested", active: false, ended: null, until: null });
    // a set a newer clear superseded, a clear after which a newer set went (checked again just before a send)
    expect(await repo.superseded({ request_id: R(45), kind: "set", inquiry_id: Q2, created_at: at(75) })).toBe(false);
    expect(await repo.superseded({ request_id: R(32), kind: "clear", inquiry_id: Q2, created_at: at(10) })).toBe(true);
    expect(await repo.superseded({ request_id: R(31), kind: "set", inquiry_id: Q2, created_at: at(0) })).toBe(true);
    expect(await repo.superseded({ request_id: R(46), kind: "list", inquiry_id: Q2, created_at: at(76) })).toBe(false);
    // the newest clear the collector did: the answer's own time; an error answer or none does not count
    expect(await repo.lastClears([Q2])).toEqual(new Map());
    await make(R(40), "clear", at(80));
    await repo.markSent(R(40), at(80));
    await repo.answerResult(R(40), { ...ok, vehicles: [], cleared: 2 }, at(81), at(85));
    await make(R(41), "clear", at(90));
    await repo.markSent(R(41), at(90));
    await repo.answerResult(R(41), { ...ok, vehicles: [], error: "internal" }, at(91), at(91));
    await make(R(42), "clear", at(95));
    expect(await repo.lastClears([Q2, INQ])).toEqual(new Map([[Q2, at(81)]]));
    // an inquiry with requests only (a proposal the CRM did not send - no lots) is listed for marks.json
    const Q3 = "Q-20261024110000-c3d4e5";
    await repo.createRequest({ request_id: R(43), kind: "set", source: "dispatch", screen_request: null, dispatch_id: "D-9", inquiry_id: Q3, customer_id: "CTG-r2", country: null, vehicles: [], requested_by: "dispatch-approval", at: at(200), error: "no-lots" });
    expect((await repo.recentInquiries(at(-1000), 200)).slice(0, 2)).toEqual([
      { inquiry_id: Q3, customer_id: "CTG-r2", at: at(200) },
      { inquiry_id: Q2, customer_id: "CTG-r1", at: at(95) },
    ]);
  });
});

describe("탐색번호 INQ_YYMMDD-NNN (kit 0.12.8 ②, 022_inquiry_no; kit 0.12.9, 024_inquiry_no_underscore)", () => {
  const no = async (id: string) => (await db.query<{ inquiry_no: string }>("SELECT inquiry_no FROM crm_inquiries WHERE inquiry_id = $1", [id])).rows[0]?.inquiry_no ?? null;

  it("numbers each customer inquiry by its KST day (신청일자) from 001, keeps the number on an upsert and grows past 999", async () => {
    const crm = new CrmRepository(db);
    await crm.upsertCustomer(customer);
    // 2026-10-24T15:30Z is 10-25 00:30 KST; 14:59Z is still 10-24 23:59 KST
    await crm.upsertInquiry({ inquiry_id: "Q-a", customer_id: "C1", created_at: "2026-10-24T15:30:00Z", text: "Sorento", source: "whatsapp" });
    await crm.upsertInquiry({ inquiry_id: "Q-b", customer_id: "C1", created_at: "2026-10-24T14:59:00Z", text: "K5", source: "whatsapp" });
    await crm.upsertInquiry({ inquiry_id: "Q-c", customer_id: "C1", created_at: "2026-10-25T05:00:00Z", text: "Carnival", source: "telegram" });
    expect([await no("Q-a"), await no("Q-b"), await no("Q-c")]).toEqual(["INQ_261025-001", "INQ_261024-001", "INQ_261025-002"]);
    // the same inquiry stored again (a re-parse, a status change): the same number, and no gap before the next one
    await crm.upsertInquiry({ inquiry_id: "Q-a", customer_id: "C1", created_at: "2026-10-24T15:30:00Z", text: "Sorento 2021", source: "whatsapp", status: "processed" });
    expect(await no("Q-a")).toBe("INQ_261025-001");
    await crm.upsertInquiry({ inquiry_id: "Q-d", customer_id: "C1", created_at: "2026-10-25T14:59:59Z", text: "Morning", source: "whatsapp" });
    expect(await no("Q-d")).toBe("INQ_261025-003");
    // a raw insert (imports, tests) is numbered too; past 999 the number takes a fourth digit
    await db.query("INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data, inquiry_no) VALUES ('Q-e', 'C1', '2026-10-26T01:00:00Z', 'new', 'import', '{}', 'INQ_261026-999')");
    await db.query("INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data) VALUES ('Q-f', 'C1', '2026-10-26T02:00:00Z', 'new', 'import', '{}')");
    expect(await no("Q-f")).toBe("INQ_261026-1000");
    expect(await crm.inquiryNo("Q-c")).toBe("INQ_261025-002");
    expect(await no("Q-f")).toMatch(INQUIRY_NO_RE);
    expect(await crm.inquiryNo("Q-none")).toBeNull();
    // the shape and the uniqueness are the database's (kit 0.12.9: 022's INQ- shape is refused too)
    await expect(db.query("UPDATE crm_inquiries SET inquiry_no = 'INQ_2610-1' WHERE inquiry_id = 'Q-a'")).rejects.toThrow();
    await expect(db.query("UPDATE crm_inquiries SET inquiry_no = 'INQ_261025-002' WHERE inquiry_id = 'Q-a'")).rejects.toThrow();
    await expect(db.query("UPDATE crm_inquiries SET inquiry_no = 'INQ-261025-009' WHERE inquiry_id = 'Q-a'")).rejects.toThrow();
  });

  it("numbers the inquiries made before 022 by KST day in created_at, inquiry_id order; new ones continue after them", async () => {
    const old = await openPglite();
    try {
      await migrate(old, MIGRATIONS.filter((m) => m.version < "022"));
      await old.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ('C1', 'whatsapp', '{}')");
      const add = (id: string, at: string) => old.query("INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data) VALUES ($1, 'C1', $2, 'new', 'whatsapp', '{}')", [id, at]);
      // inserted out of order: the numbers follow created_at (a tie: inquiry_id)
      await add("Q-3", "2026-10-25T02:00:00Z");
      await add("Q-1", "2026-10-24T16:00:00Z"); // 10-25 01:00 KST
      await add("Q-2b", "2026-10-25T02:00:00Z");
      await add("Q-0", "2026-10-24T10:00:00Z"); // 10-24 19:00 KST
      expect(await migrate(old)).toEqual(["022_inquiry_no", "023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
      const rows = await old.query<{ inquiry_id: string; inquiry_no: string }>("SELECT inquiry_id, inquiry_no FROM crm_inquiries ORDER BY inquiry_no");
      // (024 then puts the underscore after INQ)
      expect(rows.rows.map((r) => [r.inquiry_no, r.inquiry_id])).toEqual([
        ["INQ_261024-001", "Q-0"],
        ["INQ_261025-001", "Q-1"],
        ["INQ_261025-002", "Q-2b"],
        ["INQ_261025-003", "Q-3"],
      ]);
      await add("Q-4", "2026-10-25T03:00:00Z");
      expect((await old.query<{ inquiry_no: string }>("SELECT inquiry_no FROM crm_inquiries WHERE inquiry_id = 'Q-4'")).rows[0]!.inquiry_no).toBe("INQ_261025-004");
      // deals carry the inquiry and the 탐색 대상 label (no foreign key; the label 160 characters at most)
      const cols = await old.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'crm_deals' AND column_name IN ('inquiry_id', 'target') ORDER BY 1");
      expect(cols.rows.map((r) => r.column_name)).toEqual(["inquiry_id", "target"]);
    } finally {
      await old.close();
    }
  });

  it("024 (kit 0.12.9) renames every stored 탐색번호 INQ-… to INQ_… in place, with the copies the deals' create events keep - no ERP feed row; the day's next number follows; the old shape is refused", async () => {
    const old = await openPglite();
    try {
      await migrate(old, MIGRATIONS.filter((m) => m.version < "024"));
      const crm = new CrmRepository(old);
      await crm.upsertCustomer(customer);
      await crm.upsertInquiry({ inquiry_id: "Q-a", customer_id: "C1", created_at: "2026-10-24T15:30:00Z", text: "Sorento", source: "whatsapp" }); // 10-25 KST
      await crm.upsertInquiry({ inquiry_id: "Q-b", customer_id: "C1", created_at: "2026-10-25T05:00:00Z", text: "Carnival", source: "whatsapp" });
      await crm.upsertInquiry({ inquiry_id: "Q-c", customer_id: "C1", created_at: "2026-10-24T05:00:00Z", text: "K5", source: "whatsapp" }); // 10-24 KST
      const nos = async () => (await old.query<{ inquiry_id: string; inquiry_no: string }>("SELECT inquiry_id, inquiry_no FROM crm_inquiries ORDER BY inquiry_id")).rows.map((r) => [r.inquiry_id, r.inquiry_no]);
      expect(await nos()).toEqual([["Q-a", "INQ-261025-001"], ["Q-b", "INQ-261025-002"], ["Q-c", "INQ-261024-001"]]);
      // a 0.12.8 deal from Q-a (its create event keeps the number) and one made without an inquiry
      const deals = new DealRepository(old);
      await deals.create({ customer_id: "C1", title: "쏘렌토", inquiry_id: "Q-a", target: "기아 쏘렌토 › 전 세대", by: "kim", at: "2026-10-25T06:00:00Z" });
      await deals.create({ customer_id: "C1", title: "포터2", by: "kim", at: "2026-10-25T06:10:00Z" });
      const events = async () => (await old.query<{ deal_id: string; data: unknown }>("SELECT deal_id, data FROM crm_deal_events WHERE kind = 'create' ORDER BY id")).rows.map((r) => [r.deal_id, r.data]);
      expect(await events()).toEqual([["D-0001", { title: "쏘렌토", inquiry_id: "Q-a", inquiry_no: "INQ-261025-001", target: "기아 쏘렌토 › 전 세대" }], ["D-0002", { title: "포터2" }]]);
      const feed = async () => (await old.query<{ id: string; deal: unknown }>("SELECT id::text AS id, deal FROM crm_erp_outbox ORDER BY id")).rows;
      const feedBefore = await feed();
      expect(feedBefore).toHaveLength(2);
      expect(await migrate(old)).toEqual(["024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
      expect(await nos()).toEqual([["Q-a", "INQ_261025-001"], ["Q-b", "INQ_261025-002"], ["Q-c", "INQ_261024-001"]]);
      expect(await events()).toEqual([["D-0001", { title: "쏘렌토", inquiry_id: "Q-a", inquiry_no: "INQ_261025-001", target: "기아 쏘렌토 › 전 세대" }], ["D-0002", { title: "포터2" }]]);
      // the event update is no deal change: the ERP feed is as it was
      expect(await feed()).toEqual(feedBefore);
      expect(await deals.getDeal("D-0001")).toMatchObject({ inquiry_id: "Q-a", inquiry_no: "INQ_261025-001" });
      // new inquiries: the day's next number (an underscore is no LIKE wildcard here), a new day from 001
      await crm.upsertInquiry({ inquiry_id: "Q-d", customer_id: "C1", created_at: "2026-10-25T07:00:00Z", text: "Tucson", source: "telegram" });
      await crm.upsertInquiry({ inquiry_id: "Q-e", customer_id: "C1", created_at: "2026-10-26T01:00:00Z", text: "Bongo", source: "telegram" });
      expect([await crm.inquiryNo("Q-d"), await crm.inquiryNo("Q-e")]).toEqual(["INQ_261025-003", "INQ_261026-001"]);
      // the shape is the new one only
      await expect(old.query("UPDATE crm_inquiries SET inquiry_no = 'INQ-261025-009' WHERE inquiry_id = 'Q-a'")).rejects.toThrow();
      expect(await migrate(old)).toEqual([]);
    } finally {
      await old.close();
    }
  });

  it("023 lifts a stored listing_horizon_days of 7 (the old default every settings write kept) to 30; another value stays - kit 0.12.9 reads neither (the setting is gone, Q169)", async () => {
    for (const [stored, after] of [[7, 30], [14, 14]] as const) {
      const old = await openPglite();
      try {
        await migrate(old, MIGRATIONS.filter((m) => m.version < "023"));
        // a 0.12.7 VM's row: the whole config as written then (the admin screen's markup, llm-pin --save)
        const cfg = { ...JSON.parse(JSON.stringify((await new SettingsStore(old, "pglite:memory").loadConfig()))), listing_horizon_days: stored, offer_markup: 1.3 };
        await old.query("INSERT INTO crm_settings (key, value) VALUES ('agent_config', $1::jsonb)", [JSON.stringify(cfg)]);
        expect(await migrate(old)).toEqual(["023_listing_horizon", "024_inquiry_no_underscore", "025_erp_pi_docs", "026_auto_search", "027_studio_approve", "028_message_previews", "029_marks_ledger", "030_segments_vehicle_clusters", "031_kakao_inbox"]);
        // the row as 023 left it (AgentConfig no longer has the key, so loadConfig cannot show it)
        const raw = (await old.query<{ value: Record<string, unknown> }>("SELECT value FROM crm_settings WHERE key = 'agent_config'")).rows[0]!.value;
        expect([stored, raw.listing_horizon_days, raw.offer_markup]).toEqual([stored, after, 1.3]);
        // kit 0.12.9: the stored value is inert - dropped when the config is read, and gone from the row after the next write
        const now = await new SettingsStore(old, "pglite:memory").loadConfig();
        expect(now).not.toHaveProperty("listing_horizon_days");
        expect(now.offer_markup).toBe(1.3);
        await new SettingsStore(old, "pglite:memory").saveConfig(now);
        const rewritten = (await old.query<{ value: Record<string, unknown> }>("SELECT value FROM crm_settings WHERE key = 'agent_config'")).rows[0]!.value;
        expect(rewritten).not.toHaveProperty("listing_horizon_days");
        expect(rewritten.offer_markup).toBe(1.3);
      } finally {
        await old.close();
      }
    }
  });
});
