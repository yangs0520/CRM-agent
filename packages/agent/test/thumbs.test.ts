/**
 * Kit 0.12.4 thumbnail fetcher (cloud/thumbs.ts) against PGlite, the GCS stand-in and a stand-in thumb source (the
 * collector's X5 GET /x5/thumbs · /x5/thumb): a job's photo rows from the newest photos.ready (lots in the answer's order,
 * numbers ascending, 48 a car), packs of up to 12 photos and 2.5 MiB of base64 (created only when absent), the per-photo
 * failures, the 120 MiB cap, the state file (no lot key, no photo number), a stop between photos and the restart (packs
 * past the last recorded one deleted), the 30-minute timeout, X5 refusing the VM, the rate, the hourly prune and the
 * loop; `crm cloud-sync` with CRM_X5_URL / CRM_THUMBS. Synthetic data only: VIS like AB123456, lot keys like kcar|E1001|V1|1|0001, tiny made-up JPEGs.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { buildThumbState, MAX_CAR_PHOTOS, runThumbLoop, THUMB_TIMEOUT_TEXT, THUMB_X5_DOWN, THUMB_X5_REFUSED, ThumbFetcher, thumbPackName, THUMBS_OFF, thumbStateName, writeThumbState, type CloudThumbState } from "../src/cloud/thumbs.js";
import { GcsClient, metadataTokenProvider, type ObjectStore } from "../src/cloud/gcs.js";
import { PhotoInfoRepository } from "../src/storage/photo-info.js";
import { ThumbJobRepository, visKey } from "../src/storage/photo-thumbs.js";
import type { Db } from "../src/storage/index.js";
import type { ThumbFailure, ThumbList, ThumbPhoto, ThumbSource } from "../src/x5/thumbs.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { startGcsMock, type GcsMock } from "./helpers/gcs-mock.js";

const NOW = new Date("2026-10-19T05:00:00.000Z");
const C = "CTG-th0001";
const K1 = "kcar|E1001|V1|1|0001";
const G1 = "glovis|E1135|01|A|0101";
const KO = "kolon|R1396|01|A|0001";
const MX = "kcar|E1002|V1|1|0002";

/** A tiny synthetic JPEG whose filler byte is the photo number. */
const jpeg = (seq: number, n = 100) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, seq % 256), Buffer.from([0xff, 0xd9])]);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The collector's X5 thumbnails as the tests set them: per lot a list answer and per photo a failure (else a JPEG). */
class StandIn implements ThumbSource {
  readonly lists = new Map<string, ThumbList>();
  readonly failures = new Map<string, ThumbFailure>();
  readonly fetched: string[] = [];
  listed = 0;
  /** Called before each photo answer (a test may stop the fetcher here). */
  onPhoto: ((n: number) => void) | null = null;
  async list(lotKey: string): Promise<ThumbList> {
    this.listed += 1;
    return this.lists.get(lotKey) ?? { ok: false, kind: "not_supported" };
  }
  async photo(lotKey: string, seq: number): Promise<ThumbPhoto> {
    this.fetched.push(`${lotKey}#${seq}`);
    this.onPhoto?.(this.fetched.length);
    const f = this.failures.get(`${lotKey}#${seq}`) ?? this.failures.get(lotKey);
    return f ? { ok: false, kind: f } : { ok: true, bytes: jpeg(seq) };
  }
}

let db: Db;
let gcs: GcsMock;
let src: StandIn;
let logs: string[];

beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
  gcs = await startGcsMock();
  src = new StandIn();
  logs = [];
  await db.query("INSERT INTO crm_customers (customer_id, channel, data) VALUES ($1, 'telegram', '{}')", [C]);
});
afterEach(async () => gcs.close());
afterAll(async () => db?.close());

const store = () => new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens: metadataTokenProvider({ url: gcs.tokenUrl }), retryDelaysMs: [1, 1] });
const fetcher = (o: Partial<ConstructorParameters<typeof ThumbFetcher>[1]> = {}) =>
  new ThumbFetcher(db, { store: store(), source: src, now: () => NOW, log: (l) => logs.push(l), ratePerSecond: 10_000, ...o });
const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();

/** The collector's photos.ready for the dialog (5 minutes ago) and a job of its cars made a minute ago, as the bridge does. */
async function job(vis: string[], cars: Record<string, Array<{ lot_key: string; seqs: number[] }> | null>, o: { id?: string; made?: number; missing?: string[] } = {}): Promise<string> {
  const info = new PhotoInfoRepository(db);
  const rid = (o.id ?? "a".repeat(32)).replace(/./u, "e");
  await info.create({ request_id: rid, screen_request: `req-info-${rid.slice(0, 6)}`, customer_id: C, dispatch_id: "D-1", vis, requested_by: "kim", at: at(-5) });
  const vehicles = Object.entries(cars).map(([stockId, thumbs]) => ({ stockId, site: null, lots: thumbs?.length ?? null, auction: null, g9: null, usable: null, excluded: null, thumbs }));
  await info.answer(rid, { vehicles, missing: o.missing ?? [], thumbsSupported: true }, at(-5), at(-5));
  const id = o.id ?? "a".repeat(32);
  await new ThumbJobRepository(db).create({ job_id: id, screen_request: `req-thumbs-${id.slice(0, 6)}`, customer_id: C, dispatch_id: "D-1", vis, requested_by: "kim", at: at(o.made ?? -1) });
  return id;
}

type Pack = { v: number; job: string; vis: string; k: number; photos: Array<{ idx: number; lot_no: number; data?: string; error?: string }> };
const packsOf = (jobId: string, vis: string): Pack[] =>
  [...gcs.objects.keys()]
    .filter((n) => n.startsWith(`thumbs/${jobId}/${vis}/`))
    .map((n) => gcs.json(n) as Pack)
    .sort((a, b) => a.k - b.k);
const stateOf = (jobId: string) => gcs.json(thumbStateName(jobId)) as CloudThumbState;

describe("the thumbnail fetcher (kit 0.12.4)", () => {
  it("fills a job: lots in the answer's order, numbers ascending (asked again of X5), 48 a car; packs of 12 with each photo or why not; the state file and the log line carry no lot key or photo number", async () => {
    // AB123456: a K Car lot (14 photos; 4 expired, 5 pending, 6 gone, 7 X5 down) and an 오토벨 lot whose list X5 cannot
    // give (the answer's, sorted); KL123456: a KOLON lot X5 lists empty (the answer's kept); MX123456: 60 photos (48 shown);
    // ZZ999999: the collector had nothing
    const id = await job(["AB123456", "KL123456", "MX123456", "ZZ999999"], { AB123456: [{ lot_key: K1, seqs: range(1, 10) }, { lot_key: G1, seqs: [3, 1] }], KL123456: [{ lot_key: KO, seqs: [2, 1] }], MX123456: [{ lot_key: MX, seqs: range(1, 60).reverse() }] }, { missing: ["ZZ999999"] });
    src.lists.set(K1, { ok: true, seqs: range(1, 14).reverse(), photos: 14, where: "thumbs" });
    src.lists.set(KO, { ok: true, seqs: [], photos: 0, where: null });
    src.lists.set(MX, { ok: true, seqs: range(1, 60), photos: 60, where: "photos" });
    for (const [seq, kind] of [[4, "expired"], [5, "pending"], [6, "no_such_photo"], [7, "network"]] as const) src.failures.set(`${K1}#${seq}`, kind);
    await fetcher().tick();
    const jobs = new ThumbJobRepository(db);
    const row = (await jobs.get(id))!;
    expect(row).toMatchObject({ state: "done", error: null, photos: 16 + 2 + 48, fetched: 62, failed: 4, bytes: 62 * 106 });
    expect(row.cars).toEqual([
      { vis: "AB123456", lots: [{ lot_no: 1, site: "kcar", photos: 14 }, { lot_no: 2, site: "glovis", photos: 2 }], total: 16 },
      { vis: "KL123456", lots: [{ lot_no: 1, site: "kolon", photos: 2 }], total: 2 },
      { vis: "MX123456", lots: [{ lot_no: 1, site: "kcar", photos: 60 }], total: 60 },
      { vis: "ZZ999999", lots: [], total: 0 },
    ]);
    const photos = await jobs.photos(id);
    expect(photos.filter((p) => p.vis === "AB123456").map((p) => [p.idx, p.lot_no, p.seq])).toEqual([...range(1, 14).map((s) => [s, 1, s]), [15, 2, 1], [16, 2, 3]]);
    expect(photos.filter((p) => p.vis === "MX123456").map((p) => p.seq)).toEqual(range(1, MAX_CAR_PHOTOS));
    // one fetch per shown photo, nothing past 48 a car
    expect(src.fetched).toHaveLength(66);
    expect(src.listed).toBe(4);
    // the packs: 12 photos each, the photo itself (base64 of the JPEG) or why not
    const ab = packsOf(id, "AB123456");
    expect(ab.map((p) => [p.k, p.photos.map((x) => x.idx)])).toEqual([[1, range(1, 12)], [2, range(13, 16)]]);
    expect(ab[0]).toMatchObject({ v: 1, job: id, vis: "AB123456", k: 1 });
    expect(ab[0]!.photos.slice(2, 8)).toEqual([
      { idx: 3, lot_no: 1, data: jpeg(3).toString("base64") },
      { idx: 4, lot_no: 1, error: "expired" },
      { idx: 5, lot_no: 1, error: "pending" },
      { idx: 6, lot_no: 1, error: "missing" },
      { idx: 7, lot_no: 1, error: "failed" },
      { idx: 8, lot_no: 1, data: jpeg(8).toString("base64") },
    ]);
    expect(ab[1]!.photos.at(-1)).toEqual({ idx: 16, lot_no: 2, data: jpeg(3).toString("base64") });
    expect(packsOf(id, "MX123456").map((p) => p.photos.length)).toEqual([12, 12, 12, 12]);
    expect(packsOf(id, "KL123456").map((p) => p.photos.map((x) => [x.idx, Buffer.from(x.data!, "base64")[4]]))).toEqual([[[1, 1], [2, 2]]]);
    expect(packsOf(id, "ZZ999999")).toEqual([]);
    // the state file the screen polls
    const st = stateOf(id);
    expect(st).toMatchObject({
      v: 1,
      job: id,
      customer_id: C,
      dispatch_id: "D-1",
      state: "done",
      error: null,
      created_at: at(-1),
      expires_at: new Date(Date.parse(at(-1)) + 86_400_000).toISOString(),
      progress: { photos: 66, done: 66, failed: 4, packs: 7, packs_ready: 7 },
    });
    expect(st.vehicles.map((v) => [v.vis, v.shown, v.total, v.capped, v.packs.map((p) => [p.k, p.idx.length, p.ready])])).toEqual([
      ["AB123456", 16, 16, false, [[1, 12, true], [2, 4, true]]],
      ["KL123456", 2, 2, false, [[1, 2, true]]],
      ["MX123456", 48, 60, true, [[1, 12, true], [2, 12, true], [3, 12, true], [4, 12, true]]],
      ["ZZ999999", 0, 0, false, []],
    ]);
    expect(st.vehicles[0]!.lots).toEqual([{ lot_no: 1, site: "kcar", photos: 14 }, { lot_no: 2, site: "glovis", photos: 2 }]);
    expect(st.vehicles[0]!.photos.slice(3, 7)).toEqual([{ idx: 4, lot_no: 1, state: "expired" }, { idx: 5, lot_no: 1, state: "pending" }, { idx: 6, lot_no: 1, state: "missing" }, { idx: 7, lot_no: 1, state: "failed" }]);
    const text = JSON.stringify(st);
    for (const s of [K1, G1, KO, "E1001", "|", "seq", "lot_key", "http"]) expect(text, s).not.toContain(s);
    // counts only in the log
    expect(logs).toEqual([expect.stringMatching(new RegExp(`^cloud-sync thumbs job=${id.slice(0, 12)} vis=4 photos=66 packs=7 failed=4 bytes=0\\.0MB \\d+s$`, "u"))]);
    // nothing left to do
    await fetcher().tick();
    expect(src.fetched).toHaveLength(66);
  });

  it("splits a pack at 2.5 MiB of base64 (here a small limit) and caps a job's bytes (the rest 'cap', never fetched)", async () => {
    const id = await job(["AB123456"], { AB123456: [{ lot_key: K1, seqs: range(1, 20) }] });
    // a JPEG of 106 bytes is 144 base64 characters: 6 make 864, a 7th would pass 1,000
    await fetcher({ packBase64Bytes: 1_000, refresh: false }).tick();
    const packs = packsOf(id, "AB123456");
    expect(packs.map((p) => p.photos.length)).toEqual([6, 6, 6, 2]);
    for (const p of packs) expect(p.photos.reduce((n, x) => n + (x.data?.length ?? 0), 0)).toBeLessThanOrEqual(1_000);
    expect(packs.flatMap((p) => p.photos.map((x) => x.idx))).toEqual(range(1, 20));
    expect(src.listed).toBe(0);
    // 120 MiB a job (here 300 bytes): three photos fetched, the rest capped
    const capped = await job(["KL123456"], { KL123456: [{ lot_key: KO, seqs: range(1, 8) }] }, { id: "b".repeat(32) });
    const before = src.fetched.length;
    await fetcher({ maxJobBytes: 300, refresh: false }).tick();
    expect(src.fetched.length - before).toBe(3);
    expect(stateOf(capped).vehicles[0]!.photos.map((p) => p.state)).toEqual(["ok", "ok", "ok", "cap", "cap", "cap", "cap", "cap"]);
    expect(packsOf(capped, "KL123456")[0]!.photos[3]).toEqual({ idx: 4, lot_no: 1, error: "cap" });
    expect(await new ThumbJobRepository(db).get(capped)).toMatchObject({ state: "done", fetched: 3, failed: 5, bytes: 318 });
  });

  it("a stop between photos records nothing of the pack in hand; after a restart the job goes on - a pack written but not recorded is replaced - and each photo is in one pack", async () => {
    const id = await job(["AB123456"], { AB123456: [{ lot_key: K1, seqs: range(1, 30) }] });
    const stop = new AbortController();
    src.onPhoto = (n) => {
      if (n === 16) stop.abort();
    };
    await fetcher({ refresh: false }).tick(stop.signal);
    const jobs = new ThumbJobRepository(db);
    expect(await jobs.get(id)).toMatchObject({ state: "fetch", fetched: 12 });
    expect((await jobs.photos(id)).filter((p) => p.pack !== null).map((p) => p.idx)).toEqual(range(1, 12));
    expect(packsOf(id, "AB123456").map((p) => p.k)).toEqual([1]);
    expect(stateOf(id)).toMatchObject({ state: "fetch", progress: { photos: 30, done: 0 } });
    // a stop between writing pack 2 and recording it: an object the rows do not know (it would block the real pack 2)
    gcs.put(thumbPackName(id, "AB123456", 2), { v: 1, job: id, vis: "AB123456", k: 2, photos: [{ idx: 99, lot_no: 1, error: "failed" }] });
    gcs.put(thumbPackName(id, "AB123456", 3), { v: 1, job: id, vis: "AB123456", k: 3, photos: [] });
    src.onPhoto = null;
    const fetchedBefore = src.fetched.length;
    await fetcher({ refresh: false }).tick();
    expect(await jobs.get(id)).toMatchObject({ state: "done", fetched: 30 });
    // photos 13-30 fetched again (the ones in hand at the stop too), 1-12 not
    expect(src.fetched.slice(fetchedBefore).map((f) => Number(f.split("#")[1])).sort((a, b) => a - b)).toEqual(range(13, 30));
    const packs = packsOf(id, "AB123456");
    expect(packs.map((p) => [p.k, p.photos.map((x) => x.idx)])).toEqual([[1, range(1, 12)], [2, range(13, 24)], [3, range(25, 30)]]);
    expect(stateOf(id)).toMatchObject({ state: "done", progress: { photos: 30, done: 30, failed: 0, packs: 3, packs_ready: 3 } });
  });

  it("fails a job 30 minutes after its request, when X5 refuses this VM, or when X5 stays out of reach - said in the state file", async () => {
    const old = await job(["AB123456"], { AB123456: [{ lot_key: K1, seqs: [1, 2] }] }, { made: -31 });
    await fetcher().tick();
    expect(stateOf(old)).toMatchObject({ state: "failed", error: THUMB_TIMEOUT_TEXT });
    expect(src.fetched).toEqual([]);
    expect(logs).toEqual([expect.stringMatching(/^cloud-sync thumbs job=[0-9a-f]{12} state=failed vis=1 photos=0 packs=0 failed=0 bytes=0\.0MB \d+s$/u)]);
    const refused = await job(["KL123456"], { KL123456: [{ lot_key: KO, seqs: range(1, 5) }] }, { id: "b".repeat(32) });
    src.failures.set(KO, "forbidden");
    await fetcher().tick();
    expect(stateOf(refused)).toMatchObject({ state: "failed", error: THUMB_X5_REFUSED });
    const down = await job(["MX123456"], { MX123456: [{ lot_key: MX, seqs: range(1, 20) }] }, { id: "c".repeat(32) });
    src.failures.set(MX, "network");
    await fetcher().tick();
    expect(stateOf(down)).toMatchObject({ state: "failed", error: THUMB_X5_DOWN });
    expect(src.fetched.filter((f) => f.startsWith(MX))).toHaveLength(9);
    // a failed job is not taken again
    const n = src.fetched.length;
    await fetcher().tick();
    expect(src.fetched).toHaveLength(n);
  });

  it("kit 0.12.4 review: a lot X5 lists nothing for (its thumbs store dropped at D+2, nothing extracted) but counts photos of gets rows 1 … that count (48 a car) - X5 says per photo why (expired); a lot counted 0 gets none; without the refresh the answer's list only", async () => {
    // AB123456: lot 1 dropped (5 photos listed by the auction house), lot 2 counted 0; MX123456: 60 photos, none kept
    const id = await job(["AB123456", "MX123456"], { AB123456: [{ lot_key: K1, seqs: [] }, { lot_key: G1, seqs: [] }], MX123456: [{ lot_key: MX, seqs: [] }] });
    src.lists.set(K1, { ok: true, seqs: [], photos: 5, where: null });
    src.lists.set(G1, { ok: true, seqs: [], photos: 0, where: null });
    src.lists.set(MX, { ok: true, seqs: [], photos: 60, where: null });
    src.failures.set(K1, "expired");
    src.failures.set(MX, "expired");
    src.failures.set(`${MX}#2`, "pending");
    src.failures.set(`${MX}#3`, "unreadable");
    await fetcher().tick();
    const jobs = new ThumbJobRepository(db);
    expect((await jobs.get(id))!.cars).toEqual([
      { vis: "AB123456", lots: [{ lot_no: 1, site: "kcar", photos: 5 }, { lot_no: 2, site: "glovis", photos: 0 }], total: 5 },
      { vis: "MX123456", lots: [{ lot_no: 1, site: "kcar", photos: 60 }], total: 60 },
    ]);
    const photos = await jobs.photos(id);
    expect(photos.filter((p) => p.vis === "AB123456").map((p) => [p.idx, p.lot_no, p.seq, p.state])).toEqual(range(1, 5).map((n) => [n, 1, n, "expired"]));
    expect(photos.filter((p) => p.vis === "MX123456").map((p) => p.seq)).toEqual(range(1, MAX_CAR_PHOTOS));
    const st = stateOf(id);
    expect(st).toMatchObject({ state: "done", progress: { photos: 53, done: 53, failed: 53 } });
    expect(st.vehicles.map((v) => [v.vis, v.shown, v.total, v.capped])).toEqual([["AB123456", 5, 5, false], ["MX123456", 48, 60, true]]);
    expect(st.vehicles[1]!.photos.slice(0, 3).map((p) => p.state)).toEqual(["expired", "pending", "failed"]);
    // without the refresh (or X5 not listing the lot) nothing is guessed: the answer's list only
    const quiet = await job(["KL123456"], { KL123456: [{ lot_key: KO, seqs: [] }] }, { id: "b".repeat(32) });
    src.lists.set(KO, { ok: true, seqs: [], photos: 7, where: null });
    await fetcher({ refresh: false }).tick();
    expect(await jobs.get(quiet)).toMatchObject({ state: "done", photos: 0, cars: [{ vis: "KL123456", lots: [{ lot_no: 1, site: "kolon", photos: 0 }], total: 0 }] });
    // X5 not listing the lot (here a collector without /x5/thumbs): nothing guessed - one row of it failed, never fetched
    // (kit 0.12.4 second review: the screen says the thumbnails could not be read, not that the collector has none), its
    // count unknown (third review)
    const unlisted = await job(["KL123456"], { KL123456: [{ lot_key: KO, seqs: [] }] }, { id: "c".repeat(32) });
    src.lists.set(KO, { ok: false, kind: "not_supported" });
    const n = src.fetched.length;
    await fetcher().tick();
    expect(await jobs.get(unlisted)).toMatchObject({ state: "done", photos: 1, fetched: 0, failed: 1, cars: [{ vis: "KL123456", lots: [{ lot_no: 1, site: "kolon", photos: null }], total: 0 }] });
    expect(src.fetched).toHaveLength(n);
  });

  it("kit 0.12.4 second review: a lot X5 counts more photos of than it lists (past D+2 an earlier pick extracted a few; the thumbs store still filling) gets rows 1 … the count with the listed ones, its count shown - X5 serves the listed ones and says why not for the rest; 48 a car", async () => {
    // AB123456: lot 1 past D+2 with 5 of its 30 photos extracted by an earlier pick (the answer listed none), lot 2 past
    // D+2 with none extracted (25 photos); KL123456: lot 1 within D+2, 10 of its 12 photos in the thumbs store so far;
    // MX123456: 60 photos, two extracted past the car's 48
    const id = await job(["AB123456", "KL123456", "MX123456"], { AB123456: [{ lot_key: K1, seqs: [] }, { lot_key: G1, seqs: [] }], KL123456: [{ lot_key: KO, seqs: range(1, 10) }], MX123456: [{ lot_key: MX, seqs: [] }] });
    const picked = [3, 7, 12, 20, 25];
    src.lists.set(K1, { ok: true, seqs: picked, photos: 30, where: "photos" });
    src.lists.set(G1, { ok: true, seqs: [], photos: 25, where: null });
    src.lists.set(KO, { ok: true, seqs: range(1, 10), photos: 12, where: "thumbs" });
    src.lists.set(MX, { ok: true, seqs: [50, 55], photos: 60, where: "photos" });
    for (const s of range(1, 30)) if (!picked.includes(s)) src.failures.set(`${K1}#${s}`, "expired");
    src.failures.set(G1, "expired");
    for (const s of [11, 12]) src.failures.set(`${KO}#${s}`, "pending");
    for (const s of range(1, 60)) if (s !== 50 && s !== 55) src.failures.set(`${MX}#${s}`, "expired");
    await fetcher().tick();
    const jobs = new ThumbJobRepository(db);
    expect((await jobs.get(id))!.cars).toEqual([
      { vis: "AB123456", lots: [{ lot_no: 1, site: "kcar", photos: 30 }, { lot_no: 2, site: "glovis", photos: 25 }], total: 55 },
      { vis: "KL123456", lots: [{ lot_no: 1, site: "kolon", photos: 12 }], total: 12 },
      { vis: "MX123456", lots: [{ lot_no: 1, site: "kcar", photos: 60 }], total: 60 },
    ]);
    const photos = await jobs.photos(id);
    const ab = photos.filter((p) => p.vis === "AB123456");
    // lot 1 whole (30), then lot 2 up to the car's 48
    expect(ab.map((p) => [p.idx, p.lot_no, p.seq])).toEqual([...range(1, 30).map((s) => [s, 1, s]), ...range(1, 18).map((s) => [30 + s, 2, s])]);
    expect(ab.filter((p) => p.state === "ok").map((p) => [p.lot_no, p.seq])).toEqual(picked.map((s) => [1, s]));
    expect(ab.filter((p) => p.lot_no === 1 && p.state === "expired")).toHaveLength(25);
    expect(ab.filter((p) => p.lot_no === 2).every((p) => p.state === "expired")).toBe(true);
    expect(photos.filter((p) => p.vis === "KL123456").map((p) => [p.seq, p.state])).toEqual(range(1, 12).map((s) => [s, s > 10 ? "pending" : "ok"]));
    // the lot does not fit the car's 48: the two extracted past 48 (X5 serves them) first, then 1 … 46 - numbers
    // ascending (kit 0.12.4 third review; before, 1 … 48 all expired)
    expect(photos.filter((p) => p.vis === "MX123456").map((p) => [p.seq, p.state])).toEqual([...range(1, 46).map((s) => [s, "expired"]), [50, "ok"], [55, "ok"]]);
    const st = stateOf(id);
    expect(st.vehicles.map((v) => [v.vis, v.shown, v.total, v.capped, v.lots.map((l) => l.photos)])).toEqual([
      ["AB123456", 48, 55, true, [30, 25]],
      ["KL123456", 12, 12, false, [12]],
      ["MX123456", 48, 60, true, [60]],
    ]);
    // the newest lot has photos [원본 받기] can bring: the job is not reused
    expect(await jobs.findReusable(C, "D-1", visKey(["AB123456", "KL123456", "MX123456"]), at(-60))).toBeNull();
  });

  it("kit 0.12.4 second review: X5 failing to list a lot the answer names no photo of (out of reach, busy) gives one row of it failed - never fetched, counted in failed, the job not reused, its count unknown (third review); a lot X5 does not know gets none; a lot the answer names photos of is fetched from the answer's list", async () => {
    // AB123456: lot 1 unlisted (X5 out of reach), lot 2 named [1, 2] by the answer; KL123456: a lot X5 does not know;
    // MX123456: X5 busy
    const id = await job(["AB123456", "KL123456", "MX123456"], { AB123456: [{ lot_key: K1, seqs: [] }, { lot_key: G1, seqs: [2, 1] }], KL123456: [{ lot_key: KO, seqs: [] }], MX123456: [{ lot_key: MX, seqs: [] }] });
    src.lists.set(K1, { ok: false, kind: "network" });
    src.lists.set(G1, { ok: false, kind: "network" });
    src.lists.set(KO, { ok: false, kind: "unknown_lot" });
    src.lists.set(MX, { ok: false, kind: "busy" });
    await fetcher().tick();
    const jobs = new ThumbJobRepository(db);
    expect(await jobs.get(id)).toMatchObject({ state: "done", photos: 4, fetched: 2, failed: 2 });
    expect((await jobs.get(id))!.cars).toEqual([
      { vis: "AB123456", lots: [{ lot_no: 1, site: "kcar", photos: null }, { lot_no: 2, site: "glovis", photos: 2 }], total: 2 },
      { vis: "KL123456", lots: [{ lot_no: 1, site: "kolon", photos: 0 }], total: 0 },
      { vis: "MX123456", lots: [{ lot_no: 1, site: "kcar", photos: null }], total: 0 },
    ]);
    expect((await jobs.photos(id)).map((p) => [p.vis, p.idx, p.lot_no, p.state])).toEqual([
      ["AB123456", 1, 1, "failed"],
      ["AB123456", 2, 2, "ok"],
      ["AB123456", 3, 2, "ok"],
      ["MX123456", 1, 1, "failed"],
    ]);
    // only the answer's photos of lot 2 were asked for
    expect(src.fetched).toEqual([`${G1}#1`, `${G1}#2`]);
    expect(packsOf(id, "AB123456")[0]!.photos[0]).toEqual({ idx: 1, lot_no: 1, error: "failed" });
    expect(packsOf(id, "MX123456")[0]!.photos).toEqual([{ idx: 1, lot_no: 1, error: "failed" }]);
    expect(packsOf(id, "KL123456")).toEqual([]);
    const st = stateOf(id);
    expect(st).toMatchObject({ state: "done", progress: { photos: 4, done: 4, failed: 2 } });
    expect(st.vehicles.map((v) => [v.vis, v.photos.map((p) => p.state)])).toEqual([["AB123456", ["failed", "ok", "ok"]], ["KL123456", []], ["MX123456", ["failed"]]]);
    // the failed row is no photo of its lot: not in shown, as the lot is not in total
    expect(st.vehicles.map((v) => [v.vis, v.lots.map((l) => l.photos), v.shown, v.total, v.capped])).toEqual([["AB123456", [null, 2], 2, 2, false], ["KL123456", [0], 0, 0, false], ["MX123456", [null], 0, 0, false]]);
    // asking again fetches again
    expect(await jobs.findReusable(C, "D-1", visKey(["AB123456", "KL123456", "MX123456"]), at(-60))).toBeNull();
  });

  it("kit 0.12.4 third review: a lot that does not fit the car's 48 keeps the numbers X5 lists (it serves them) first, then the lowest of the rest, numbers ascending - the lot showing its count", async () => {
    // AB123456 listed again: lot 1 this week's (40 photos kept), lot 2 last week's past D+2 (30 photos; an earlier pick
    // extracted 10, 14, 22 and 27) - 8 places left; KL123456: lot 1 46 photos kept, lot 2 past D+2 (12 photos; 5, 6 and
    // 9 extracted) - 2 places left, both of the extracted
    const G2 = "glovis|E1128|01|A|0102";
    const id = await job(["AB123456", "KL123456"], { AB123456: [{ lot_key: K1, seqs: range(1, 40) }, { lot_key: G1, seqs: [] }], KL123456: [{ lot_key: KO, seqs: range(1, 46) }, { lot_key: G2, seqs: [] }] });
    src.lists.set(K1, { ok: true, seqs: range(1, 40), photos: 40, where: "thumbs" });
    src.lists.set(G1, { ok: true, seqs: [27, 10, 22, 14], photos: 30, where: "photos" });
    src.lists.set(KO, { ok: true, seqs: range(1, 46), photos: 46, where: "thumbs" });
    src.lists.set(G2, { ok: true, seqs: [9, 5, 6], photos: 12, where: "photos" });
    for (const s of range(1, 30)) if (![10, 14, 22, 27].includes(s)) src.failures.set(`${G1}#${s}`, "expired");
    for (const s of range(1, 12)) if (![5, 6, 9].includes(s)) src.failures.set(`${G2}#${s}`, "expired");
    await fetcher().tick();
    const jobs = new ThumbJobRepository(db);
    const photos = await jobs.photos(id);
    expect(photos.filter((p) => p.vis === "AB123456" && p.lot_no === 2).map((p) => [p.idx, p.seq, p.state])).toEqual([
      [41, 1, "expired"],
      [42, 2, "expired"],
      [43, 3, "expired"],
      [44, 4, "expired"],
      [45, 10, "ok"],
      [46, 14, "ok"],
      [47, 22, "ok"],
      [48, 27, "ok"],
    ]);
    expect(photos.filter((p) => p.vis === "KL123456" && p.lot_no === 2).map((p) => [p.idx, p.seq, p.state])).toEqual([[47, 5, "ok"], [48, 6, "ok"]]);
    // the photos the car's 48 left out are not fetched
    expect(src.fetched.filter((f) => f.startsWith(G2)).sort()).toEqual([`${G2}#5`, `${G2}#6`]);
    const st = stateOf(id);
    expect(st.vehicles.map((v) => [v.vis, v.shown, v.total, v.capped, v.lots.map((l) => l.photos)])).toEqual([
      ["AB123456", 48, 70, true, [40, 30]],
      ["KL123456", 48, 58, true, [46, 12]],
    ]);
  });

  it("kit 0.12.4 third review: X5 refusing this VM's list (403, or 401 after a fresh token) fails the job at once with THUMB_X5_REFUSED, as a refused photo does - not a row marked failed; X5 out of reach for every lot with no photo to fetch fails it with THUMB_X5_DOWN, beside a photo to fetch it does not", async () => {
    // the cars past D+2 (the answer names no photo): X5's allow list lacks this VM's account
    const refused = await job(["AB123456", "KL123456"], { AB123456: [{ lot_key: K1, seqs: [] }, { lot_key: G1, seqs: [] }], KL123456: [{ lot_key: KO, seqs: [] }] });
    src.lists.set(K1, { ok: false, kind: "forbidden" });
    await fetcher().tick();
    const jobs = new ThumbJobRepository(db);
    expect(await jobs.get(refused)).toMatchObject({ state: "failed", error: THUMB_X5_REFUSED, photos: 0, cars: [] });
    expect(stateOf(refused)).toMatchObject({
      state: "failed",
      error: THUMB_X5_REFUSED,
      progress: { photos: 0, done: 0, failed: 0 },
      vehicles: [{ vis: "AB123456", lots: [], shown: 0, total: 0, capped: false, photos: [] }, { vis: "KL123456", lots: [], photos: [] }],
    });
    // the bridge's first write only creates the file: one landing after the fetcher's end (built from the job before it
    // ended - here a job still queued) leaves that end; a plain write replaces it
    const raced = await job(["ZZ999999"], { ZZ999999: [{ lot_key: KO, seqs: [] }] }, { id: "e".repeat(32) });
    gcs.put(thumbStateName(raced), { v: 1, job: raced, state: "failed", error: THUMB_X5_REFUSED });
    await writeThumbState(store(), db, raced, NOW, undefined, { create: true });
    expect(stateOf(raced)).toMatchObject({ state: "failed", error: THUMB_X5_REFUSED });
    await writeThumbState(store(), db, raced, NOW);
    expect(stateOf(raced)).toMatchObject({ state: "queued", error: null });
    expect(await new ThumbJobRepository(db).finish(raced, "failed", NOW.toISOString(), THUMB_X5_REFUSED)).toBe(true);
    // the first refusal ends the plan: nothing more asked, nothing fetched
    expect(src.listed).toBe(1);
    expect(src.fetched).toEqual([]);
    expect(logs).toEqual([expect.stringMatching(new RegExp(`^cloud-sync thumbs job=${refused.slice(0, 12)} state=failed vis=2 photos=0 packs=0 failed=0 bytes=0\\.0MB \\d+s$`, "u"))]);
    // 401 after a fresh token: the same, for a lot the answer names photos of too
    const auth = await job(["GL123456"], { GL123456: [{ lot_key: MX, seqs: [1, 2] }] }, { id: "b".repeat(32) });
    src.lists.set(MX, { ok: false, kind: "auth" });
    await fetcher().tick();
    expect(stateOf(auth)).toMatchObject({ state: "failed", error: THUMB_X5_REFUSED });
    expect(src.fetched).toEqual([]);
    // X5 out of reach for every lot it is asked about, the answer naming no photo: THUMB_X5_DOWN, not rows marked failed
    const down = await job(["MX123456", "ZZ999999"], { MX123456: [{ lot_key: K1, seqs: [] }, { lot_key: G1, seqs: [] }], ZZ999999: [{ lot_key: KO, seqs: [] }] }, { id: "c".repeat(32) });
    for (const k of [K1, G1, KO]) src.lists.set(k, { ok: false, kind: "network" });
    await fetcher().tick();
    expect(await jobs.get(down)).toMatchObject({ state: "failed", error: THUMB_X5_DOWN, photos: 0 });
    expect(stateOf(down)).toMatchObject({ state: "failed", error: THUMB_X5_DOWN });
    // ... beside a lot the answer names photos of: those are fetched, the unlisted lot's row failed, the job done
    const partly = await job(["PT123456"], { PT123456: [{ lot_key: K1, seqs: [] }, { lot_key: G1, seqs: [1] }] }, { id: "d".repeat(32) });
    await fetcher().tick();
    expect(await jobs.get(partly)).toMatchObject({ state: "done", photos: 2, fetched: 1, failed: 1 });
    expect(src.fetched).toEqual([`${G1}#1`]);
  });

  it("kit 0.12.4 third review: a lot X5 could not list has an unknown count (null) - left out of total and, its row marked failed, of shown; capped = a lot of a known count shows fewer photos than it has", async () => {
    // AB123456: lot 1 past D+2 (the answer names no photo) X5 out of reach, lot 2 48 photos listed - 47 of them shown
    // after lot 1's row; KL123456: lot 1 X5 busy, lot 2 3 photos (all shown)
    const id = await job(["AB123456", "KL123456"], { AB123456: [{ lot_key: K1, seqs: [] }, { lot_key: G1, seqs: [] }], KL123456: [{ lot_key: KO, seqs: [] }, { lot_key: MX, seqs: [] }] });
    src.lists.set(K1, { ok: false, kind: "network" });
    src.lists.set(G1, { ok: true, seqs: range(1, 48), photos: 48, where: "thumbs" });
    src.lists.set(KO, { ok: false, kind: "busy" });
    src.lists.set(MX, { ok: true, seqs: [1, 2, 3], photos: 3, where: "thumbs" });
    await fetcher().tick();
    const jobs = new ThumbJobRepository(db);
    expect(await jobs.get(id)).toMatchObject({ state: "done", photos: 52, fetched: 50, failed: 2 });
    expect((await jobs.get(id))!.cars).toEqual([
      { vis: "AB123456", lots: [{ lot_no: 1, site: "kcar", photos: null }, { lot_no: 2, site: "glovis", photos: 48 }], total: 48 },
      { vis: "KL123456", lots: [{ lot_no: 1, site: "kolon", photos: null }, { lot_no: 2, site: "kcar", photos: 3 }], total: 3 },
    ]);
    const st = stateOf(id);
    expect(st.vehicles.map((v) => [v.vis, v.lots, v.shown, v.total, v.capped, v.photos.length])).toEqual([
      ["AB123456", [{ lot_no: 1, site: "kcar", photos: null }, { lot_no: 2, site: "glovis", photos: 48 }], 47, 48, true, 48],
      ["KL123456", [{ lot_no: 1, site: "kolon", photos: null }, { lot_no: 2, site: "kcar", photos: 3 }], 3, 3, false, 4],
    ]);
    expect(st.vehicles.map((v) => v.photos[0])).toEqual([{ idx: 1, lot_no: 1, state: "failed" }, { idx: 1, lot_no: 1, state: "failed" }]);
  });

  it("kit 0.12.4 review: the final state file is written before the job is marked done or failed - a write that fails leaves the job open, and the next tick writes it (no photo fetched again)", async () => {
    const id = await job(["AB123456"], { AB123456: [{ lot_key: K1, seqs: [1, 2, 3] }] });
    // the bucket refuses the job's state file once the job is done (after the client's own retries)
    let refuse = true;
    const real = store();
    const failing: ObjectStore = {
      list: (prefix) => real.list(prefix),
      getText: (name) => real.getText(name),
      delete: (name) => real.delete(name),
      putJson: async (name, value, opts) => {
        if (refuse && name === thumbStateName(id) && (value as { state?: string }).state !== "fetch") throw Object.assign(new Error("bucket down"), { name: "GcsError", status: 503 });
        return real.putJson(name, value, opts);
      },
    };
    await expect(fetcher({ store: failing, refresh: false, stateEveryMs: 3_600_000 }).tick()).rejects.toThrow("bucket down");
    const jobs = new ThumbJobRepository(db);
    // still open in the database: the screen's file says fetch, and the job is taken again
    expect(await jobs.get(id)).toMatchObject({ state: "fetch", fetched: 3 });
    expect(stateOf(id)).toMatchObject({ state: "fetch" });
    expect((await jobs.next())?.job_id).toBe(id);
    refuse = false;
    const fetched = src.fetched.length;
    await fetcher({ store: failing, refresh: false }).tick();
    expect(src.fetched).toHaveLength(fetched);
    expect(await jobs.get(id)).toMatchObject({ state: "done" });
    expect(stateOf(id)).toMatchObject({ state: "done", error: null, progress: { photos: 3, done: 3, failed: 0 } });
    // the same for a failed job (here its 30 minutes are over): the file first, then the database
    const late = await job(["KL123456"], { KL123456: [{ lot_key: KO, seqs: [1] }] }, { id: "b".repeat(32), made: -31 });
    const lateFailing: ObjectStore = { ...failing, putJson: async (name, value, opts) => (name === thumbStateName(late) ? Promise.reject(new Error("bucket down")) : real.putJson(name, value, opts)) };
    await expect(fetcher({ store: lateFailing }).tick()).rejects.toThrow("bucket down");
    expect(await jobs.get(late)).toMatchObject({ state: "queued" });
    await fetcher().tick();
    expect(await jobs.get(late)).toMatchObject({ state: "failed", error: THUMB_TIMEOUT_TEXT });
    expect(stateOf(late)).toMatchObject({ state: "failed", error: THUMB_TIMEOUT_TEXT });
  });

  it("fetches at most ratePerSecond photos a second (20 by default)", async () => {
    await job(["AB123456"], { AB123456: [{ lot_key: K1, seqs: range(1, 10) }] });
    const t0 = Date.now();
    await fetcher({ ratePerSecond: 20, refresh: false }).tick();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(400);
    expect(src.fetched).toHaveLength(10);
  });

  it("prunes hourly: jobs older than 24 hours with their packs, state files and rows, and the objects of jobs the database does not hold; a fresh job is kept", async () => {
    const oldId = await job(["AB123456"], { AB123456: [{ lot_key: K1, seqs: [1] }] }, { id: "1".repeat(32), made: -25 * 60 });
    const freshId = await job(["KL123456"], { KL123456: [{ lot_key: KO, seqs: [1] }] }, { id: "2".repeat(32), made: -2 });
    // both were fetched earlier (the old one before its timeout)
    for (const [id, vis] of [[oldId, "AB123456"], [freshId, "KL123456"]] as const) {
      gcs.put(thumbPackName(id, vis, 1), { v: 1, job: id, vis, k: 1, photos: [] });
      gcs.put(thumbStateName(id), { v: 1, job: id });
      await new ThumbJobRepository(db).finish(id, "done", at(-2));
    }
    const orphan = "3".repeat(32);
    gcs.put(thumbPackName(orphan, "MX123456", 1), { v: 1 });
    gcs.put(thumbStateName(orphan), { v: 1 });
    gcs.put("state/photo_info.json", { v: 1 });
    const f = fetcher();
    await f.tick();
    expect([...gcs.objects.keys()].sort()).toEqual([thumbStateName(freshId), "state/photo_info.json", thumbPackName(freshId, "KL123456", 1)].sort());
    expect(await new ThumbJobRepository(db).get(oldId)).toBeNull();
    expect(logs).toContain("cloud-sync thumbs pruned jobs=1 objects=4");
    // not again within the hour
    gcs.put(thumbStateName(orphan), { v: 1 });
    await f.tick();
    expect(gcs.objects.has(thumbStateName(orphan))).toBe(true);
  });

  it("the loop beside the bridge: ticks until the stop signal; a failing tick (the bucket answering 500) is logged by its error class and the job goes on at the next tick", async () => {
    const waitFor = async (cond: () => boolean) => {
      const end = Date.now() + 5_000;
      while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    };
    const id = await job(["AB123456"], { AB123456: [{ lot_key: K1, seqs: [1, 2, 3] }] });
    const stop = new AbortController();
    const loopLogs: string[] = [];
    const loop = runThumbLoop(fetcher(), { signal: stop.signal, tickMs: 20, log: (l) => loopLogs.push(l) });
    await waitFor(() => stateOf(id)?.state === "done");
    expect(stateOf(id)).toMatchObject({ state: "done" });
    // the bucket fails three times (the client's three attempts) while the next job starts: one error line, then done
    gcs.failNext = [500, 500, 500];
    const next = await job(["KL123456"], { KL123456: [{ lot_key: KO, seqs: [1, 2] }] }, { id: "b".repeat(32) });
    await waitFor(() => stateOf(next)?.state === "done");
    stop.abort();
    await loop;
    expect(stateOf(next)).toMatchObject({ state: "done", progress: { photos: 2, done: 2 } });
    expect(loopLogs).toEqual(["cloud-sync thumbs error=GcsError status=500"]);
    expect(src.fetched.filter((f) => f.startsWith(KO))).toHaveLength(2);
    // the state as the bridge writes it before the fetcher starts (queued, no photos yet)
    const queued = await job(["KL123456"], { KL123456: [{ lot_key: KO, seqs: [1] }] }, { id: "c".repeat(32) });
    expect(await buildThumbState(db, queued, NOW)).toMatchObject({
      state: "queued",
      progress: { photos: 0, done: 0, failed: 0, packs: 0, packs_ready: 0 },
      vehicles: [{ vis: "KL123456", lots: [], shown: 0, total: 0, capped: false, photos: [], packs: [] }],
    });
    expect(await buildThumbState(db, "f".repeat(32), NOW)).toBeNull();
  });
});

describe("crm cloud-sync and the thumbnails (kit 0.12.4)", () => {
  it("photo_info.json says whether thumbnails can be shown: with CRM_X5_URL yes, without it or with CRM_THUMBS=off no (THUMBS_OFF)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-thumbs-"));
    const out: string[] = [];
    const log = console.log;
    const error = console.error;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    console.error = () => {};
    try {
      const env = { CRM_GCS_API_BASE: gcs.base, CRM_GCE_METADATA_URL: gcs.tokenUrl, CRM_CLOUD_APPROVERS: "owner@example.com" };
      const run = async (more: Record<string, string>) => {
        expect(await main(["--pglite", dir, "cloud-sync", "--bucket", gcs.bucket, "--once"], { ...env, ...more })).toBe(0);
        return (gcs.json("state/photo_info.json") as { thumbs: unknown }).thumbs;
      };
      expect(await run({})).toEqual({ available: false, off: THUMBS_OFF });
      expect(await run({ CRM_X5_URL: "http://127.0.0.1:9" })).toEqual({ available: true, off: null });
      expect(await run({ CRM_X5_URL: "http://127.0.0.1:9", CRM_THUMBS: "off" })).toEqual({ available: false, off: THUMBS_OFF });
      expect(gcs.objects.has("state/photo_picks.json")).toBe(true);
      expect(out.join("\n")).not.toContain("127.0.0.1:9");
    } finally {
      console.log = log;
      console.error = error;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
