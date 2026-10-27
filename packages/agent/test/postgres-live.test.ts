/**
 * The CRM migrations and a few repository calls against a real PostgreSQL server (the CRM VM runs PostgreSQL 16 with
 * pgvector), not PGlite: a scratch cluster is created with initdb on a free loopback port, used through node-postgres
 * (the production driver) and removed again.
 *
 * Skipped when the server binaries are missing (CRM_TEST_PG_BIN, default /usr/lib/postgresql/16/bin) or the pgvector
 * extension is not installed (Debian / Ubuntu package postgresql-16-pgvector). Under root the cluster runs as the
 * `postgres` user (initdb refuses root). CRM_TEST_PG_DIR chooses where the scratch cluster goes (default the OS temp dir).
 */
import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCloudState, CloudBridge } from "../src/cloud/bridge.js";
import type { ObjectStore } from "../src/cloud/gcs.js";
import { CrmRepository, MessageRepository, MIGRATIONS, migrate, pgDb, PhotoInfoRepository, WebDraftRepository, type Db } from "../src/storage/index.js";
import { newRequestId, parseCrmInbound } from "../src/studio/contract.js";
import { PhotoPickRepository } from "../src/storage/photo-picks.js";
import { ThumbJobRepository } from "../src/storage/photo-thumbs.js";
import { MarkRepository } from "../src/storage/marks.js";
import { buildMarks } from "../src/cloud/marks.js";
import { DispatchApprovals } from "../src/v6/approvals.js";
import { TelegramRepository } from "../src/storage/telegram.js";
import type { TgUserApi } from "../src/telegram/user/api.js";
import { TgSender } from "../src/telegram/user/sender.js";
import { businessLink, missingEchoes } from "../src/telegram/user/status.js";
import { WebFunctionsClient } from "../src/web/client.js";
import { WebPostHandoff } from "../src/web/handoff.js";
import { Secret } from "../src/whatsapp/config.js";
import { TOTAL_DIM } from "@crm/encoding";
import { startWebMock } from "./helpers/web-mock.js";

const BIN = process.env.CRM_TEST_PG_BIN ?? "/usr/lib/postgresql/16/bin";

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

const isRoot = userInfo().uid === 0;
const owner = isRoot ? postgresUid() : null;
const why = !existsSync(join(BIN, "initdb")) ? `no PostgreSQL server binaries in ${BIN}` : !vectorInstalled() ? "pgvector is not installed" : isRoot && !owner ? "running as root without a postgres user" : null;

/** A server command, as the postgres user when this runs as root. */
function run(cmd: string, args: string[]): string {
  const [file, argv] = isRoot ? ["runuser", ["-u", "postgres", "--", join(BIN, cmd), ...args]] : [join(BIN, cmd), args];
  return execFileSync(file, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Whether the postgres user can write into `dir`. */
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

describe.skipIf(why !== null)(`live PostgreSQL (${why ?? BIN})`, () => {
  let dir = "";
  let data = "";
  let db: Db | null = null;
  let base = "";
  let started = false;

  beforeAll(async () => {
    dir = mkdtempSync(join(process.env.CRM_TEST_PG_DIR ?? tmpdir(), "crm-pg-"));
    if (owner) {
      chownSync(dir, owner.uid, owner.gid);
      if (!reachable(dir)) {
        // a parent the postgres user cannot enter (a 0700 home or session folder): use /tmp
        rmSync(dir, { recursive: true, force: true });
        dir = mkdtempSync("/tmp/crm-pg-");
        chownSync(dir, owner.uid, owner.gid);
      }
    }
    data = join(dir, "data");
    run("initdb", ["-D", data, "-U", "crm_test", "--auth=trust", "-E", "UTF8", "--no-locale", "--no-sync"]);
    const port = await freePort();
    run("pg_ctl", ["-D", data, "-l", join(dir, "server.log"), "-w", "-t", "60", "-o", `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, "start"]);
    started = true;
    base = `postgresql://crm_test@127.0.0.1:${port}`;
    const admin = pgDb(`${base}/postgres`, { max: 1 });
    await admin.query("CREATE DATABASE crm");
    await admin.close();
    db = pgDb(`${base}/crm`, { max: 4 });
  }, 120_000);

  afterAll(async () => {
    await db?.close();
    if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it("applies every migration once, on PostgreSQL 16 with pgvector", async () => {
    const version = await db!.query<{ v: string }>("SELECT current_setting('server_version') AS v");
    expect(version.rows[0]!.v).toMatch(/^16\./);
    expect(await migrate(db!)).toEqual(MIGRATIONS.map((m) => m.version));
    expect(MIGRATIONS.at(-1)!.version).toBe("027_studio_approve", "028_message_previews");
    expect(await migrate(db!)).toEqual([]);
    const ext = await db!.query<{ extname: string }>("SELECT extname FROM pg_extension WHERE extname = 'vector'");
    expect(ext.rows).toHaveLength(1);
  });

  it("several processes migrating an empty database at once (the services right after a fresh install): no error, each migration applied once - the record table is created under the advisory lock", async () => {
    // kit 0.12.1 review (F3): CREATE TABLE IF NOT EXISTS crm_schema_migrations ran before the lock, and concurrent first
    // runs failed with `duplicate key value violates unique constraint "pg_type_typname_nsp_index"` or `relation
    // "crm_schema_migrations" already exists` (6 at once: 11 of 15 rounds). PGlite runs one query at a time - only a
    // real server shows it.
    const admin = pgDb(`${base}/postgres`, { max: 1 });
    try {
      for (let round = 1; round <= 4; round++) {
        const name = `crm_race_${round}`;
        await admin.query(`CREATE DATABASE ${name}`);
        const pools = Array.from({ length: 8 }, () => pgDb(`${base}/${name}`, { max: 1 }));
        try {
          const results = await Promise.allSettled(pools.map((p) => migrate(p)));
          expect(results.flatMap((r) => (r.status === "rejected" ? [`round ${round}: ${(r.reason as Error).message}`] : []))).toEqual([]);
          const applied = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
          expect(applied.sort()).toEqual(MIGRATIONS.map((m) => m.version).sort());
          const recorded = await pools[0]!.query<{ version: string }>("SELECT version FROM crm_schema_migrations ORDER BY version");
          expect(recorded.rows.map((r) => r.version)).toEqual(MIGRATIONS.map((m) => m.version).sort());
        } finally {
          await Promise.all(pools.map((p) => p.close()));
        }
        await admin.query(`DROP DATABASE ${name}`);
      }
    } finally {
      await admin.close();
    }
  }, 120_000);

  it("stores and reads customers, vectors, dispatches, the outbox and messages through node-postgres", async () => {
    const crm = new CrmRepository(db!);
    const messages = new MessageRepository(db!);
    await crm.upsertCustomer({ customer_id: "C-LIVE", name: "Test Buyer", channel: "whatsapp", phone: "+998000000009", language: "en" });
    expect((await crm.getCustomer("C-LIVE"))?.name).toBe("Test Buyer");
    const vector = Array.from({ length: TOTAL_DIM }, (_, i) => (i % 7) / 8);
    await crm.putCustomerVector({ customer_id: "C-LIVE", release_id: "r-live", kind: "preference", vector, n_inputs: 2 });
    expect((await crm.getCustomerVector("C-LIVE", "r-live"))?.vector).toEqual(vector);
    await crm.recordDispatch({ dispatch_id: "D-LIVE", inquiry_id: null, channel: "whatsapp", created_at: "2026-10-11T01:00:00Z", subject: "s", body: "1. test", recipient_ids: ["C-LIVE"], lot_keys: [] });
    await new DispatchApprovals(crm, () => "2026-10-11T02:00:00.000Z").approve("D-LIVE", { by: "apps-script:owner@example.com" });
    const [d] = await crm.listDispatches();
    expect([d!.status, d!.decided_by, d!.decided_at]).toEqual(["approved", "apps-script:owner@example.com", "2026-10-11T02:00:00.000Z"]);
    expect((await db!.query("SELECT 1 FROM crm_outbox")).rows).toHaveLength(1);
    const id = await messages.insertMessage({ channel: "whatsapp", external_id: "wamid.LIVE", direction: "in", source: "live", customer_id: "C-LIVE", type: "text", sent_at: "2026-10-11T01:30:00Z", text: "photos please" });
    await messages.setState(id!, { state: "doing", by: "apps-script:owner@example.com" });
    // the bridge's export queries on the real server
    const state = await buildCloudState(db!, { now: () => new Date("2026-10-11T03:00:00Z") });
    expect(state.messages.messages.map((m) => [m.message_id, m.state, m.customer?.phone_last4, m.customer?.lang])).toEqual([[id, "doing", "0009", "en"]]);
    // kit 0.12.10: with the recipient and the send columns (none for a WhatsApp dispatch); kit 0.12.11: send_at (a queued one's)
    expect(state.approvals.recent_decided).toEqual([
      {
        dispatch_id: "D-LIVE", status: "approved", decided_by: "apps-script:owner@example.com", decided_at: "2026-10-11T02:00:00.000Z",
        customer: { customer_id: "C-LIVE", name: "Test Buyer", channel: "whatsapp" }, send_state: null, sent_at: null, send_error: null, send_at: null,
      },
    ]);
    expect(state.summary.counts).toMatchObject({ pending_approvals: 0, messages_today: 1, unprocessed: 0 });

    // two bridge passes at once over a pooled connection: the request claim (crm_cloud_requests) lets one apply it
    const objects = new Map<string, string>([["requests/reqLive00001.json", JSON.stringify({ schema_version: 1, id: "reqLive00001", kind: "MESSAGE_STATE", message_id: id, state: "done", actor: "owner@example.com" })]]);
    const store: ObjectStore = {
      list: async (prefix) => [...objects.keys()].filter((n) => n.startsWith(prefix)).map((name) => ({ name, size: objects.get(name)!.length, generation: "1", time_created: "2026-10-11T02:59:00Z", updated: "" })),
      getText: async (name) => objects.get(name) ?? null,
      putJson: async (name, value, opts) => {
        if (opts?.ifGenerationMatch === 0 && objects.has(name)) return null;
        objects.set(name, JSON.stringify(value));
        return { generation: "1" };
      },
      delete: async (name) => objects.delete(name),
    };
    const bridge = () => new CloudBridge(db!, { store, approvers: ["owner@example.com"], now: () => new Date("2026-10-11T03:00:00Z"), heartbeatSeconds: 0, log: () => {} });
    const [a, b] = await Promise.all([bridge().runOnce(), bridge().runOnce()]);
    expect(a.requests + b.requests).toBe(1);
    expect(JSON.parse(objects.get("requests/reqLive00001.done.json")!)).toMatchObject({ ok: true });
    expect((await messages.labelLog(id!)).filter((e) => e.source === "state" && e.new_state === "done")).toHaveLength(1);
    expect((await db!.query<{ ok: boolean }>("SELECT ok FROM crm_cloud_requests WHERE request_id = 'reqLive00001'")).rows).toEqual([{ ok: true }]);
  });

  it("two web hand-off passes at once over pooled connections: one claim, one set of dispatches, one postResult", async () => {
    // PGlite runs every query one at a time, so only a real server shows that the claim (INSERT ... ON CONFLICT DO
    // NOTHING) and the report lock (FOR UPDATE SKIP LOCKED) hold when two passes overlap
    const secret = "test-crm-webhook-secret-live-0123456789abcdef";
    const web = await startWebMock({ secret });
    try {
      const crm = new CrmRepository(db!);
      const messages = new MessageRepository(db!);
      for (let n = 1; n <= 3; n++) {
        await crm.upsertCustomer({ customer_id: `C-WEB${n}`, name: `Test Buyer ${n}`, channel: "whatsapp", phone: `+1555010${1000 + n}`, language: "en" });
        await messages.addConsent({ customer_id: `C-WEB${n}`, channel: "whatsapp", purpose: "marketing", status: "granted", method: "test", evidence: `wamid.live-web-${n}`, recorded_by: "test", at: "2026-10-01T00:00:00Z" });
      }
      web.addPost({ id: "p-live" });
      web.resultDelayMs = 400; // the first report holds its row lock while the web answers
      const client = new WebFunctionsClient({ baseUrl: web.base, secret: new Secret(secret), retryDelaysMs: [1, 1] });
      const pass = () => new WebPostHandoff(db!, { client, siteId: "g9-promo", approval: "crm", maxRecipients: 200, now: () => new Date("2026-10-11T03:00:00Z") }).runOnce();
      const [a, b] = await Promise.all([pass(), pass()]);
      expect(a.new_posts + b.new_posts).toBe(1);
      expect(a.dispatches + b.dispatches).toBe(3);
      expect(a.reported + b.reported).toBe(1);
      expect(a.report_errors + b.report_errors).toBe(0);
      const ds = (await crm.listDispatches()).filter((d) => d.source === "web-release");
      expect(ds.map((d) => (d.recipient_ids as string[])[0]).sort()).toEqual(["C-WEB1", "C-WEB2", "C-WEB3"]);
      expect(web.calls.filter((c) => c.fn === "postResult").map((c) => c.status)).toEqual([200]);
      expect(web.posts.get("p-live")).toMatchObject({ status: "accepted", recipients: 3 });
      expect(web.calls.every((c) => c.signature === "ok")).toBe(true);
    } finally {
      await web.close();
    }
  });

  it("web drafts over pooled connections: the same event twice at once applies once, two approvals at once claim once", async () => {
    // the row lock (SELECT ... FOR UPDATE) of crm_web_drafts only matters when two connections race (PGlite has one)
    const repo = new WebDraftRepository(db!);
    const id = newRequestId();
    await repo.create({ request_id: id, site_id: "g9-promo", reason: "manual", ref: { photoPrefix: "photos/2026-10-06/x_1/" }, requested_by: "live", at: "2026-10-12T05:00:00.000Z" });
    const ready = parseCrmInbound({
      content: Buffer.from(JSON.stringify({ kind: "g9-studio/1", type: "draft.ready", requestId: id, siteId: "g9-promo", from: "studio", at: "2026-10-12T05:01:00.000Z", draftId: "d1", previewUrl: "https://g9-web-test--c-d1.web.app", versionName: "sites/g9-web-test/versions/d1", expireTime: "2099-01-01T00:00:00Z", configVersion: 3, vehicles: 1, photos: 2, photosDropped: { plateMasking: 0, missing: 0 } })),
      fields: { routingKey: "draft.ready" },
      properties: {},
    });
    if (!ready.ok) throw new Error(ready.why);
    const outcomes = await Promise.all([repo.applyEvent(ready, "2026-10-12T05:01:01.000Z"), repo.applyEvent(ready, "2026-10-12T05:01:01.000Z")]);
    expect(outcomes.sort()).toEqual(["applied", "duplicate"]);
    expect((await repo.get(id))!.events.map((e) => e.type)).toEqual(["draft.request", "draft.ready"]);
    const claims = await Promise.all([repo.claimApproval(id, "2026-10-12T05:02:00.000Z"), repo.claimApproval(id, "2026-10-12T05:02:00.000Z")]);
    expect(claims.map((c) => (c.ok ? "ok" : c.why)).sort()).toEqual(["busy", "ok"]);
    expect((await repo.get(id))!.status).toBe("approving");
  });

  it("kit 0.12.3 photo info over pooled connections: the same photos.ready twice at once applies once; VIS as text[]; pruned after a day", async () => {
    const repo = new PhotoInfoRepository(db!);
    await db!.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CTG-live-p1', 'telegram', '{}') ON CONFLICT DO NOTHING");
    const id = newRequestId();
    const made = await repo.create({ request_id: id, screen_request: "req-live-p1", customer_id: "CTG-live-p1", dispatch_id: null, vis: ["AB123456", "KL123456"], requested_by: "live", at: "2026-10-19T05:00:00.000Z" });
    expect(made).toMatchObject({ request_id: id, vis: ["AB123456", "KL123456"], requested_at: "2026-10-19T05:00:00.000Z", sent_at: null, answer: null });
    expect(await repo.create({ request_id: id, screen_request: "other", customer_id: "CTG-live-p1", dispatch_id: null, vis: ["ZZ999999"], requested_by: "x", at: "2026-10-19T06:00:00.000Z" })).toEqual(made);
    const ready = parseCrmInbound({
      content: Buffer.from(JSON.stringify({ kind: "g9-studio/1", type: "photos.ready", requestId: id, siteId: "g9-promo", from: "aaa", at: "2026-10-19T05:00:02.000Z", vehicles: [{ stockId: "KL123456", site: "kolon", lots: 1, auction: { sourcePhotos: 9, extracted: false, extractedPhotos: 0, extractedOn: null }, g9: null, usable: null, excluded: null }], missing: ["AB123456"] })),
      fields: { routingKey: "photos.ready" },
      properties: {},
    });
    if (!ready.ok || ready.type !== "photos.ready") throw new Error(ready.ok ? ready.type : ready.why);
    const outcomes = await Promise.all([repo.answer(id, ready.photos, ready.env.at, "2026-10-19T05:00:03.000Z"), repo.answer(id, ready.photos, ready.env.at, "2026-10-19T05:00:03.000Z")]);
    expect(outcomes.sort()).toEqual(["applied", "duplicate"]);
    expect(await repo.get(id)).toMatchObject({ answered_at: "2026-10-19T05:00:03.000Z", sent_at: "2026-10-19T05:00:03.000Z", answer: { at: "2026-10-19T05:00:02.000Z", vehicles: [{ stockId: "KL123456", site: "kolon", g9: null }], missing: ["AB123456"] } });
    expect((await repo.recent("2026-10-19T04:00:00.000Z")).map((r) => r.request_id)).toEqual([id]);
    expect(await repo.prune("2026-10-20T05:00:00.000Z")).toBe(1);
    expect(await repo.get(id)).toBeNull();
  });

  it("kit 0.12.4 thumbnail jobs and picks over pooled connections: bytes past 2^31 as a number, jsonb cars and vehicles, one start, the same photos.extracted twice at once applies once, two page requests at once use a pick once, photo info by text[] overlap", async () => {
    const jobs = new ThumbJobRepository(db!);
    const picks = new PhotoPickRepository(db!);
    const info = new PhotoInfoRepository(db!);
    await db!.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CTG-live-t1', 'telegram', '{}') ON CONFLICT DO NOTHING");
    const KO = "kolon|R1396|01|A|0001";
    // the photo info a job reads its lots from
    const rid = newRequestId();
    await info.create({ request_id: rid, screen_request: "req-live-t0", customer_id: "CTG-live-t1", dispatch_id: "D-1", vis: ["AB123456", "KL123456"], requested_by: "live", at: "2026-10-19T05:00:00.000Z" });
    const V = (stockId: string, thumbs: Array<{ lot_key: string; seqs: number[] }>) => ({ stockId, site: null, lots: null, auction: null, g9: null, usable: null, excluded: null, thumbs });
    await info.answer(rid, { vehicles: [V("KL123456", [{ lot_key: KO, seqs: [3, 7] }])], missing: ["AB123456"], thumbsSupported: true }, "2026-10-19T05:00:01.000Z", "2026-10-19T05:00:01.000Z");
    expect(Object.fromEntries(await info.latestThumbs("CTG-live-t1", "D-1", ["KL123456", "AB123456", "ZZ999999"], "2026-10-19T04:00:00.000Z"))).toEqual({
      KL123456: { kind: "lots", lots: [{ lot_key: KO, seqs: [3, 7] }], request_id: rid },
      AB123456: { kind: "lots", lots: [], request_id: rid },
      ZZ999999: { kind: "none" },
    });
    const J = newRequestId();
    expect(await jobs.create({ job_id: J, screen_request: "req-live-t1", customer_id: "CTG-live-t1", dispatch_id: "D-1", vis: ["KL123456", "AB123456"], requested_by: "live", at: "2026-10-19T05:00:00.000Z" })).toMatchObject({
      created: true,
      row: { vis: ["KL123456", "AB123456"], vis_key: "AB123456,KL123456", state: "queued", cars: [], bytes: 0, created_at: "2026-10-19T05:00:00.000Z" },
    });
    const cars = [{ vis: "KL123456", lots: [{ lot_no: 1, site: "kolon" as const, photos: 2 }], total: 2 }, { vis: "AB123456", lots: [], total: 0 }];
    const rows = [3, 7].map((seq, i) => ({ vis: "KL123456", lot_no: 1, idx: i + 1, lot_key: KO, seq }));
    expect((await Promise.all([jobs.start(J, cars, rows), jobs.start(J, cars, rows)])).sort()).toEqual([false, true]);
    await jobs.markPack(J, "KL123456", 1, [{ idx: 1, state: "ok", bytes: 2_000_000_000 }, { idx: 2, state: "ok", bytes: 2_000_000_000 }]);
    expect(await jobs.get(J)).toMatchObject({ state: "fetch", cars, photos: 2, fetched: 2, failed: 0, bytes: 4_000_000_000 });
    expect((await jobs.photos(J)).map((p) => [p.idx, p.seq, p.state, p.pack])).toEqual([[1, 3, "ok", 1], [2, 7, "ok", 1]]);
    expect(await jobs.counts("CTG-live-t1", "D-1", "2026-10-19T00:00:00.000Z")).toEqual({ mine: 1, all: 1 });
    // a pick of those photos
    const P = newRequestId();
    const vehicles = [{ stockId: "KL123456", lot_key: KO, seqs: [7, 3], job: J, idx: [2, 1] }];
    await picks.create({ pick_id: P, draft_request_id: newRequestId(), screen_request: "req-live-p1", customer_id: "CTG-live-t1", dispatch_id: "D-1", vehicles, requested_by: "live", at: "2026-10-19T05:01:00.000Z" });
    await picks.markSent(P, "2026-10-19T05:01:01.000Z");
    const extracted = { vehicles: [{ stockId: "KL123456", lotKey: KO, total: 2, extracted: 2, failed: 0, seqs: [7, 3] }], missing: [], error: null };
    expect((await Promise.all([picks.answer(P, extracted, "2026-10-19T05:02:00.000Z", "2026-10-19T05:02:01.000Z"), picks.answer(P, extracted, "2026-10-19T05:02:00.000Z", "2026-10-19T05:02:01.000Z")])).sort()).toEqual(["applied", "duplicate"]);
    expect(await picks.get(P)).toMatchObject({ vehicles, answered_at: "2026-10-19T05:02:01.000Z", answer: { at: "2026-10-19T05:02:00.000Z", vehicles: extracted.vehicles } });
    expect((await Promise.all([picks.markUsed(P, "req-live-page-1", "2026-10-19T05:03:00.000Z"), picks.markUsed(P, "req-live-page-2", "2026-10-19T05:03:00.000Z")])).sort()).toEqual([false, true]);
    expect(await jobs.prune("2026-10-20T05:00:01.000Z")).toEqual([J]);
    expect(await picks.prune("2026-11-19T05:01:01.000Z")).toBe(1);
  });

  it("kit 0.12.5 marks over pooled connections: a set's cars from jsonb, mark ids past 2^31 as numbers, the same mark.result twice at once applies once, the same events twice at once stored once, the deal-end and proposal queries, marks.json", async () => {
    const marks = new MarkRepository(db!);
    const INQ = "Q-20261024093000-live01";
    const K1 = "kcar|E1001|ANSEONG||7";
    const K2 = "glovis|1136|1100||0101";
    await db!.query("INSERT INTO crm_customers (customer_id, country, channel, data) VALUES ('CTG-live-m1', 'kz', 'telegram', '{}') ON CONFLICT DO NOTHING");
    await db!.query("INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data) VALUES ($1, 'CTG-live-m1', '2026-10-24T00:00:00Z', 'open', 'telegram', '{}')", [INQ]);
    const R = newRequestId();
    const made = await marks.createRequest({ request_id: R, kind: "set", source: "screen", screen_request: "req-live-m1", dispatch_id: null, inquiry_id: INQ, customer_id: "CTG-live-m1", country: "KZ", vehicles: [{ lot_key: K1, vis: "AB123456" }, { lot_key: K2, vis: null }], requested_by: "live", at: "2026-10-24T00:00:00.000Z" });
    expect(made).toMatchObject({ created: true, row: { created_at: "2026-10-24T00:00:00.000Z", vehicles: [{ lot_key: K1, vis: "AB123456" }, { lot_key: K2, vis: null }] } });
    await marks.markSent(R, "2026-10-24T00:00:01.000Z");
    const result = { inquiryId: INQ, customerRef: "CTG-live-m1", country: "KZ", cleared: null, vehicles: [{ lotKey: K1, vis: "AB123456", status: "marked" as const, markId: 3_000_000_001 }, { lotKey: K2, vis: null, status: "already" as const, markId: 3_000_000_002 }], error: null };
    const twice = await Promise.all([marks.answerResult(R, result, "2026-10-24T00:00:02.000Z", "2026-10-24T00:00:03.000Z"), marks.answerResult(R, result, "2026-10-24T00:00:02.000Z", "2026-10-24T00:00:03.000Z")]);
    expect(twice.map((x) => x.outcome).sort()).toEqual(["applied", "duplicate"]);
    expect((await marks.marksOf([INQ])).map((m) => [m.lot_key, m.status, m.active, m.mark_id, m.since])).toEqual([
      [K2, "already", true, 3_000_000_002, "2026-10-24T00:00:02.000Z"],
      [K1, "marked", true, 3_000_000_001, "2026-10-24T00:00:02.000Z"],
    ]);
    const ev = { kind: "EXPIRED" as const, at: "2026-11-08T00:00:00.000Z", lotKey: null, vis: "AB123456", markId: 3_000_000_001, lot: null, history: null, price: null, result: null, other: null, expired: { days: 14, last_date: "2026-10-24" } };
    const stored = await Promise.all([marks.addEvents({ inquiryId: INQ, customerRef: "CTG-live-m1", events: [ev] }, newRequestId(), "2026-11-08T00:00:01.000Z"), marks.addEvents({ inquiryId: INQ, customerRef: "CTG-live-m1", events: [ev] }, newRequestId(), "2026-11-08T00:00:01.000Z")]);
    expect(stored.map((x) => x.added).sort()).toEqual([0, 1]);
    expect((await marks.eventsOf([INQ], 10)).map((e) => [e.id > 0, e.mark_id, e.kind, e.at])).toEqual([[true, 3_000_000_001, "EXPIRED", "2026-11-08T00:00:00.000Z"]]);
    expect((await marks.marksOf([INQ])).find((m) => m.lot_key === K1)).toMatchObject({ active: false, until: "2026-11-08T00:00:00.000Z", ended: "expired" });
    // the deal end (the deal's edit to done after the marks) and an approved proposal to the inquirer
    await db!.query("INSERT INTO crm_deals (deal_id, customer_id, title, stage, status, created_at, created_by, updated_at, stage_at) VALUES ('D-9901', 'CTG-live-m1', 'Kia', 1, 'done', '2026-11-09T00:00:00Z', 'live', '2026-11-10T00:00:00Z', '2026-11-09T00:00:00Z')");
    expect(await marks.endedInquiries()).toEqual([{ inquiry_id: INQ, customer_id: "CTG-live-m1", ended: "2026-11-10T00:00:00.000Z" }]);
    await db!.query(
      "INSERT INTO crm_dispatches (dispatch_id, inquiry_id, channel, created_at, data, status, decided_by, decided_at) VALUES ('D-live-m1', $1, 'telegram', now(), $2, 'approved', 'live', now() + interval '1 minute')",
      [INQ, JSON.stringify({ recipient_ids: ["CTG-live-m1"], lot_keys: [K1] })],
    );
    expect(await marks.dispatchesToMark((await marks.cutoff())!)).toEqual([{ dispatch_id: "D-live-m1", inquiry_id: INQ, customer_id: "CTG-live-m1", country: "KZ", vehicles: [{ lot_key: K1, vis: null }] }]);
    expect(await marks.statusCounts()).toMatchObject({ marks: { requested: 0, active: 1 } });
    const file = await buildMarks(db!, new Date("2026-11-10T01:00:00.000Z"), { available: true });
    expect(file.inquiries.find((q) => q.inquiry_id === INQ)).toMatchObject({ customer_id: "CTG-live-m1", active: 1, requests: [{ kind: "set", sent: true, answered_at: "2026-10-24T00:00:03.000Z" }], cars: [{ vis: null, house: "오토벨", active: true }, { vis: "AB123456", house: "K Car", active: false, ended: "expired", events: [{ kind: "EXPIRED", expired: { days: 14, last_date: "2026-10-24" } }] }] });
  });

  it("kit 0.12.8 탐색번호: inquiries of one KST day stored at once from several workers (open transactions, pooled connections) get distinct numbers in a row; an upsert at the same time keeps its number", async () => {
    const crm = new CrmRepository(db!);
    await crm.upsertCustomer({ customer_id: "C-LIVE-INQ", name: "Test Buyer", channel: "telegram", language: "en" });
    // 2026-11-01T15:10Z is 11-02 00:10 KST: the day 261102
    const at = (i: number) => new Date(Date.UTC(2026, 10, 1, 15, 10 + i)).toISOString();
    await crm.upsertInquiry({ inquiry_id: "Q-live-inq-0", customer_id: "C-LIVE-INQ", created_at: at(0), text: "Sorento", source: "telegram" });
    // each worker inserts and keeps its transaction open a little (the draft flusher writes the outbox row after it)
    const pause = () => new Promise((r) => setTimeout(r, 50));
    const results = await Promise.allSettled([
      ...Array.from({ length: 6 }, (_, i) => db!.transaction(async (tx) => {
        await crm.upsertInquiry({ inquiry_id: `Q-live-inq-${i + 1}`, customer_id: "C-LIVE-INQ", created_at: at(i + 1), text: "Carnival", source: "telegram" }, tx);
        await pause();
      })),
      db!.transaction(async (tx) => {
        await crm.upsertInquiry({ inquiry_id: "Q-live-inq-0", customer_id: "C-LIVE-INQ", created_at: at(0), text: "Sorento 2021", source: "telegram", status: "processed" }, tx);
        await pause();
      }),
    ]);
    expect(results.flatMap((r) => (r.status === "rejected" ? [(r.reason as Error).message] : []))).toEqual([]);
    const { rows } = await db!.query<{ inquiry_id: string; inquiry_no: string }>("SELECT inquiry_id, inquiry_no FROM crm_inquiries WHERE customer_id = 'C-LIVE-INQ' ORDER BY inquiry_no");
    expect(rows.find((r) => r.inquiry_id === "Q-live-inq-0")!.inquiry_no).toBe("INQ_261102-001");
    expect(rows.map((r) => r.inquiry_no)).toEqual(Array.from({ length: 7 }, (_, i) => `INQ_261102-${String(i + 1).padStart(3, "0")}`));
  });

  it("kit 0.12.10: a Telegram send in the conversation through node-postgres - the sender's row, the bot's echo marking it once, the missing-echo count, the sending account's Business connection", async () => {
    const crm = new CrmRepository(db!);
    const messages = new MessageRepository(db!);
    const tg = new TelegramRepository(db!);
    await crm.upsertCustomer({ customer_id: "CTG-live01", name: "Test Buyer", channel: "telegram", phone: null, country: null });
    await messages.linkIdentity("tg_user_id", "7000000101", "CTG-live01", "2026-10-11T01:00:00Z");
    await crm.recordDispatch({ dispatch_id: "draft-live01", inquiry_id: null, channel: "telegram", created_at: "2026-10-11T01:00:00Z", kind: "draft", subject: "직접 작성", body: "Yes, lot 3", recipient_ids: ["CTG-live01"], lot_keys: [] });
    await db!.query("UPDATE crm_dispatches SET status = 'approved', decided_by = 'kim', decided_at = '2026-10-11T02:59:00Z', send_state = 'queued', next_send_at = '2026-10-11T02:59:00Z' WHERE dispatch_id = 'draft-live01'");
    const now = new Date("2026-10-11T03:00:00Z");
    const api: TgUserApi = {
      me: async () => ({ user_id: "7000000001", first_name: "G9 Test", last_name: null, username: null, phone_last4: "0001" }),
      contacts: async () => [],
      resolveUser: async () => "-1234567890123",
      sendText: async () => "501",
      logout: async () => {},
      close: async () => {},
    };
    expect(await new TgSender(db!, api, { minGapSeconds: 0, dailyMax: 10, now: () => now, log: () => {}, sleep: async () => {} }).run("7000000001")).toMatchObject({ sent: 1 });
    const ext = "b:7000000001:7000000101:501";
    expect(await messages.getMessageByExternalId("telegram", ext)).toMatchObject({
      direction: "echo", customer_id: "CTG-live01", dispatch_id: "draft-live01", sent_at: now.toISOString(), text: "Yes, lot 3", data: { dispatch_id: "draft-live01", origin: "crm", logged_by: "tg-user" },
    });
    const later = new Date(now.getTime() + 11 * 60_000);
    expect(await missingEchoes(db!, later)).toBe(1);
    expect([await tg.markBotEcho(ext, "2026-10-11T03:00:05Z"), await tg.markBotEcho(ext, "2026-10-11T03:01:00Z")]).toEqual([true, false]);
    expect((await messages.getMessageByExternalId("telegram", ext))!.data.bot_echo_at).toBe("2026-10-11T03:00:05.000Z");
    expect(await missingEchoes(db!, later)).toBe(0);
    // the sending account's Business connection, by its whole id: none, another account's, its own (off)
    expect(await businessLink(db!, "7000000001")).toEqual({ state: "none", others_last4: [] });
    await tg.upsertConnection({ connection_id: "live-conn-1", owner_user_id: "7000000002", is_enabled: true });
    await tg.setOwner("7000000002", "allowed", "test");
    expect(await businessLink(db!, "7000000001")).toEqual({ state: "other", others_last4: ["0002"] });
    await tg.upsertConnection({ connection_id: "live-conn-2", owner_user_id: "7000000001", is_enabled: false });
    await tg.setOwner("7000000001", "allowed", "test");
    expect(await businessLink(db!, "7000000001")).toEqual({ state: "off", others_last4: [] });
  });
});
