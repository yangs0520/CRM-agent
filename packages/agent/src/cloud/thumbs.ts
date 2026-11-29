/**
 * The thumbnail fetcher (kit 0.12.4; owner Q4 "X5 연동 > 썸네일(중간 화질) CRM 확인 > CRM 사진 선택·생성"): it runs inside
 * g9-crm-sync beside the bucket bridge loop (its own 2 s tick, not in the bridge pass) and fills the thumbnail jobs the
 * screen's STUDIO_THUMBS made (cloud/bridge.ts, storage/photo-thumbs.ts) - one job at a time:
 *
 *   start   for each car the lots of the newest answered photos.ready of that customer / dispatch (storage/photo-info.ts
 *           latestThumbs - lot keys stay in the database), each lot's photo numbers asked again of X5 (GET /x5/thumbs:
 *           the kept copies and the extracted originals; the answer's list when X5 lists none or is older; when X5 counts
 *           more photos than it lists - its thumbs store dropped them at D+2 and none, or only an earlier pick's, were
 *           extracted, or the store is still filling - the numbers 1 … that count with the listed ones, the lot showing
 *           that count, so X5 serves the listed ones and says per photo why not for the rest: expired · pending ·
 *           unreadable; when X5 cannot list a lot the answer names no photo of - out of reach, a 5xx, busy, not a lot it
 *           does not know - one row of it marked failed and never fetched, so the screen says the thumbnails could not
 *           be read and the job is not reused, the lot's count unknown (null); X5 refusing this VM's list (401 · 403)
 *           fails the job at once, as a refused photo does, and so does X5 out of reach for every lot with no photo
 *           left to fetch), lots in the answer's order, numbers ascending, 48 photos a car at most (a lot that does not
 *           fit keeps the numbers X5 lists first, then the lowest of the rest) - the photo rows (idx 1-48)
 *   fetch   GET /x5/thumb for each photo (3 at a time, 20 a second at most), written in packs of up to 12 photos and
 *           2.5 MiB of base64 to thumbs/<job>/<VIS>/<k>.json of the CRM bucket (created only when absent): {"v":1, "job",
 *           "vis", "k", "photos": [{"idx", "lot_no", "data": <base64 JPEG>} | {"idx", "lot_no", "error": expired | pending
 *           | missing | failed | cap}]}; 120 MiB a job at most (the rest "cap"); a pack's photos are marked in the
 *           database when it is written, so after a stop (SIGTERM between photos) or a restart the job goes on with the
 *           photos not in a pack yet (packs written past the last marked one are deleted first)
 *   state   state/thumbs/<job>.json (CloudThumbState) when the job starts, after a pack (3 s apart at most) and at its end
 *   end     done, or failed with why: 30 minutes after the request ("시간 초과 — 대화 상자를 다시 여세요"), X5 refusing
 *           this VM, X5 out of reach - the final state file is written before the job is marked in the database, so a
 *           write that fails leaves the job open and the next tick writes it again
 *   prune   hourly: jobs older than 24 hours with their packs, state files and rows; packs and state files of jobs the
 *           database does not hold
 *
 * Nothing it writes or logs carries a lot key, a photo number, an address or a token: the state file and the packs name
 * photos by the car and idx only, the log line has counts.
 */
import type { Db } from "../storage/db.js";
import { PhotoInfoRepository } from "../storage/photo-info.js";
import { THUMB_JOB_KEEP_MS, ThumbJobRepository, type ThumbCar, type ThumbJobRow, type ThumbPhotoRow, type ThumbPhotoState, type ThumbPlanRow } from "../storage/photo-thumbs.js";
import { siteOfLotKey, type PhotoSite } from "../studio/contract.js";
import type { ThumbFailure, ThumbSource } from "../x5/thumbs.js";
import type { ObjectStore } from "./gcs.js";

/** Why the screen cannot show thumbnails (photo_info.json thumbs.off, STUDIO_THUMBS refused). */
export const THUMBS_OFF =
  "썸네일을 볼 수 없습니다 — 이 VM 에 X5 연결(CRM_X5_URL)이 없거나 CRM_THUMBS=off 입니다. Cloud Shell 에서 AAA_VM=g9-collector 를 붙여 bootstrap.sh 를 다시 실행하세요";
export const THUMB_TIMEOUT_TEXT = "시간 초과 — 대화 상자를 다시 여세요";
export const THUMB_X5_REFUSED = "X5 가 썸네일 요청을 받지 않습니다 (인증 · 허용 계정) — VM 에서 sudo g9crm status 의 X5 줄을 확인하세요";
export const THUMB_X5_DOWN = "X5 에 연결하지 못했습니다 — 잠시 뒤 대화 상자를 다시 여세요";

export const THUMB_TICK_MS = 2_000;
/** A job not finished this long after its request fails (the screen reads a job the VM holds up to 35 minutes - Index.html THUMB_JOB_WAIT_MS). */
export const THUMB_JOB_TIMEOUT_MS = 30 * 60_000;
export const THUMB_PRUNE_EVERY_MS = 3_600_000;
/** The photo info a job reads its lots from: made at most this long before the job. */
export const THUMB_INFO_WINDOW_MS = 60 * 60_000;
export const MAX_CAR_PHOTOS = 48;
export const MAX_JOB_PHOTOS = 480;
export const MAX_JOB_BYTES = 120 * 1024 * 1024;
export const PACK_PHOTOS = 12;
export const PACK_BASE64_BYTES = 2.5 * 1024 * 1024;
export const THUMB_CONCURRENCY = 3;
export const THUMB_RATE_PER_SECOND = 20;
/** The state file is written after a pack at most this often (and always when the job's state changes). */
export const THUMB_STATE_EVERY_MS = 3_000;
/** X5 out of reach this many times in a row: the job fails (THUMB_X5_DOWN). */
const NETWORK_FAILURES = 9;

export const thumbStateName = (job: string): string => `state/thumbs/${job}.json`;
export const thumbPackName = (job: string, vis: string, k: number): string => `thumbs/${job}/${vis}/${k}.json`;

// ------------------------------------------------------------------ state/thumbs/<job>.json

export interface CloudThumbVehicle {
  vis: string;
  /**
   * Its lots: the order of the collector's answer, the house, the photo count (not all shown past 48; null = unknown -
   * a lot X5 could not list, shown by one row marked failed: kit 0.12.4 third review).
   */
  lots: Array<{ lot_no: number; site: PhotoSite | null; photos: number | null }>;
  /**
   * Photos shown (rows, ≤ 48) and in all, both of the lots of a known count (the failed row of a lot of unknown count is
   * no photo of it); capped = a lot of a known count shows fewer photos than it has.
   */
  shown: number;
  total: number;
  capped: boolean;
  photos: Array<{ idx: number; lot_no: number; state: ThumbPhotoState }>;
  /** Packs written: thumbs/<job>/<vis>/<k>.json with these idx. */
  packs: Array<{ k: number; idx: number[]; ready: boolean }>;
}

export interface CloudThumbState {
  v: 1;
  generated_at: string;
  job: string;
  /** null: a view job (kit 0.12.6 - a search result's thumbnails, nothing picked from them). */
  customer_id: string | null;
  dispatch_id: string | null;
  purpose: ThumbJobRow["purpose"];
  state: ThumbJobRow["state"];
  /** Why it failed (Korean); null otherwise. */
  error: string | null;
  created_at: string;
  /** The packs and this file are deleted after this. */
  expires_at: string;
  progress: { photos: number; done: number; failed: number; packs: number; packs_ready: number };
  vehicles: CloudThumbVehicle[];
}

/** How a job ends, for the state file written just before the database says so (the fetcher's last write). */
export interface ThumbJobEnd {
  state: "done" | "failed";
  error: string | null;
}

/** The job's state file as the screen reads it (null = no such job); `end` = as it will be once finished. */
export async function buildThumbState(db: Db, jobId: string, now: Date, end?: ThumbJobEnd): Promise<CloudThumbState | null> {
  const jobs = new ThumbJobRepository(db);
  const job = await jobs.get(jobId);
  if (!job) return null;
  const rows = await jobs.photos(jobId);
  let packsReady = 0;
  let packsLeft = 0;
  const vehicles = job.vis.map((vis): CloudThumbVehicle => {
    const car = job.cars.find((c) => c.vis === vis);
    const mine = rows.filter((r) => r.vis === vis);
    const packs = new Map<number, number[]>();
    for (const r of mine) if (r.pack !== null) packs.set(r.pack, [...(packs.get(r.pack) ?? []), r.idx]);
    packsReady += packs.size;
    packsLeft += Math.ceil(mine.filter((r) => r.pack === null).length / PACK_PHOTOS);
    const total = car?.total ?? mine.length;
    // the rows of the lots of a known count: a lot X5 could not list (count null) shows one row marked failed, no photo
    // of it - left out of shown as the lot is of total (kit 0.12.4 third review)
    const lots = car?.lots ?? [];
    const unknown = new Set(lots.filter((l) => l.photos === null).map((l) => l.lot_no));
    const real = mine.filter((r) => !unknown.has(r.lot_no));
    return {
      vis,
      lots: lots.map((l) => ({ lot_no: l.lot_no, site: l.site, photos: l.photos })),
      shown: real.length,
      total,
      capped: lots.some((l) => l.photos !== null && real.filter((r) => r.lot_no === l.lot_no).length < l.photos),
      photos: mine.map((r) => ({ idx: r.idx, lot_no: r.lot_no, state: r.state })),
      packs: [...packs.entries()].sort(([a], [b]) => a - b).map(([k, idx]) => ({ k, idx: idx.sort((a, b) => a - b), ready: true })),
    };
  });
  return {
    v: 1,
    generated_at: now.toISOString(),
    job: job.job_id,
    customer_id: job.customer_id,
    dispatch_id: job.dispatch_id,
    purpose: job.purpose,
    state: end ? end.state : job.state,
    error: end ? end.error : job.error,
    created_at: job.created_at,
    expires_at: new Date(Date.parse(job.created_at) + THUMB_JOB_KEEP_MS).toISOString(),
    progress: {
      photos: rows.length,
      done: rows.filter((r) => r.pack !== null).length,
      failed: rows.filter((r) => r.state !== "ok" && r.state !== "queued").length,
      packs: packsReady + packsLeft,
      packs_ready: packsReady,
    },
    vehicles,
  };
}

/**
 * Write state/thumbs/<job>.json (the bridge when it makes a job, the fetcher as it goes and, with `end`, last). The
 * bridge's first write only creates it (`create`): the fetcher beside it may already have ended the job - a refused
 * list fails it at once (review F4) - and a later 'queued' write must not cover that end.
 */
export async function writeThumbState(store: ObjectStore, db: Db, jobId: string, now: Date, end?: ThumbJobEnd, opts: { create?: boolean } = {}): Promise<void> {
  const state = await buildThumbState(db, jobId, now, end);
  if (state) await store.putJson(thumbStateName(jobId), state, opts.create ? { ifGenerationMatch: 0 } : undefined);
}

// ------------------------------------------------------------------ the fetcher

export interface ThumbFetcherOptions {
  store: ObjectStore;
  source: ThumbSource;
  now?: () => Date;
  /** Counts only. */
  log?: (line: string) => void;
  /** Ask X5 for each lot's current photo numbers before fetching (default true). */
  refresh?: boolean;
  concurrency?: number;
  ratePerSecond?: number;
  stateEveryMs?: number;
  jobTimeoutMs?: number;
  maxJobBytes?: number;
  packBase64Bytes?: number;
}

/** A photo as it goes into a pack: its bytes or why not. */
type Fetched = { row: ThumbPhotoRow; state: Exclude<ThumbPhotoState, "queued">; data: string | null; bytes: number; failure: ThumbFailure | null };
/** A pack or state file of a job (thumbs/<job>/… · state/thumbs/<job>.json): the job id. */
const JOB_OBJECT = /^(?:state\/)?thumbs\/([0-9a-f]{32})(?:\/|\.json$)/u;

const PHOTO_STATE: Readonly<Record<ThumbFailure, Exclude<ThumbPhotoState, "queued" | "ok">>> = {
  expired: "expired",
  pending: "pending",
  no_such_photo: "missing",
  unknown_lot: "missing",
  unreadable: "failed",
  not_supported: "failed",
  bad: "failed",
  auth: "failed",
  forbidden: "failed",
  busy: "failed",
  network: "failed",
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });

export class ThumbFetcher {
  readonly jobs: ThumbJobRepository;
  private readonly info: PhotoInfoRepository;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  private lastPrune = 0;
  private nextStart = 0;

  constructor(
    readonly db: Db,
    private readonly opts: ThumbFetcherOptions,
  ) {
    this.jobs = new ThumbJobRepository(db);
    this.info = new PhotoInfoRepository(db);
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
  }

  /** One tick: the hourly prune when due, then the oldest open job (to its end, a stop or a failure). */
  async tick(signal?: AbortSignal): Promise<void> {
    if (!this.lastPrune || Date.now() - this.lastPrune >= THUMB_PRUNE_EVERY_MS) {
      this.lastPrune = Date.now();
      await this.prune();
    }
    if (signal?.aborted) return;
    const job = await this.jobs.next();
    if (job) await this.process(job, signal);
  }

  /** Jobs older than 24 hours go with their packs and state files, and so do the objects of jobs the database lacks. */
  async prune(): Promise<string[]> {
    // the objects are listed before the database is asked: a job made in between has its row before its first object
    const objects = [...(await this.opts.store.list("thumbs/")), ...(await this.opts.store.list("state/thumbs/"))];
    const gone = await this.jobs.prune(new Date(this.now().getTime() - THUMB_JOB_KEEP_MS).toISOString());
    const ids = [...new Set(objects.map((o) => JOB_OBJECT.exec(o.name)?.[1]).filter((x): x is string => !!x))];
    const { rows } = ids.length ? await this.db.query<{ job_id: string }>("SELECT job_id FROM crm_thumb_jobs WHERE job_id = ANY($1::text[])", [ids]) : { rows: [] };
    const held = new Set(rows.map((r) => r.job_id));
    let deleted = 0;
    for (const o of objects) {
      const id = JOB_OBJECT.exec(o.name)?.[1];
      if (id && !held.has(id)) {
        await this.opts.store.delete(o.name);
        deleted += 1;
      }
    }
    if (gone.length || deleted) this.log(`cloud-sync thumbs pruned jobs=${gone.length} objects=${deleted}`);
    return gone;
  }

  /** Work on one job until it is done or failed, or `signal` stops it between photos. */
  async process(start: ThumbJobRow, signal?: AbortSignal): Promise<void> {
    const t0 = Date.now();
    let job = start;
    const deadline = Date.parse(job.created_at) + (this.opts.jobTimeoutMs ?? THUMB_JOB_TIMEOUT_MS);
    if (this.now().getTime() >= deadline) return this.fail(job, THUMB_TIMEOUT_TEXT, t0);
    if (job.state === "queued") {
      const plan = await this.plan(job, signal);
      if (!plan) return;
      if ("error" in plan) return this.fail(job, plan.error, t0);
      if (!(await this.jobs.start(job.job_id, plan.cars, plan.photos))) return;
      job = (await this.jobs.get(job.job_id))!;
      await writeThumbState(this.opts.store, this.db, job.job_id, this.now());
    } else {
      // a job a stopped fetcher left: packs written past the last one recorded go first (their photos are fetched again)
      await this.dropUnrecorded(job);
    }
    let rows = await this.jobs.photos(job.job_id);
    let bytes = rows.reduce((n, r) => n + (r.pack !== null ? r.bytes : 0), 0);
    let lastState = Date.now();
    let networkRun = 0;
    const packMax = this.opts.packBase64Bytes ?? PACK_BASE64_BYTES;
    const maxBytes = this.opts.maxJobBytes ?? MAX_JOB_BYTES;
    const concurrency = Math.max(1, this.opts.concurrency ?? THUMB_CONCURRENCY);
    for (const vis of job.vis) {
      const mine = rows.filter((r) => r.vis === vis);
      let k = mine.reduce((m, r) => Math.max(m, r.pack ?? 0), 0) + 1;
      const todo = mine.filter((r) => r.pack === null);
      let pack: Fetched[] = [];
      let packSize = 0;
      const flush = async () => {
        if (!pack.length) return;
        const body = {
          v: 1,
          job: job.job_id,
          vis,
          k,
          photos: pack.map((f) => (f.data !== null ? { idx: f.row.idx, lot_no: f.row.lot_no, data: f.data } : { idx: f.row.idx, lot_no: f.row.lot_no, error: f.state })),
        };
        // created only when absent: a pack a stopped fetcher wrote for the same photos is already there (412)
        await this.opts.store.putJson(thumbPackName(job.job_id, vis, k), body, { ifGenerationMatch: 0 });
        await this.jobs.markPack(job.job_id, vis, k, pack.map((f) => ({ idx: f.row.idx, state: f.state, bytes: f.bytes })));
        k += 1;
        pack = [];
        packSize = 0;
        if (Date.now() - lastState >= (this.opts.stateEveryMs ?? THUMB_STATE_EVERY_MS)) {
          lastState = Date.now();
          await writeThumbState(this.opts.store, this.db, job.job_id, this.now());
        }
      };
      for (let i = 0; i < todo.length; i += concurrency) {
        // a stop between photos: nothing of the pack in hand is recorded - the next run fetches it again
        if (signal?.aborted) return;
        if (this.now().getTime() >= deadline) return this.fail(job, THUMB_TIMEOUT_TEXT, t0);
        const group = todo.slice(i, i + concurrency);
        // a row the plan marked already (a lot X5 could not list) goes into its pack as it is, never fetched
        const results = await Promise.all(group.map((row) => (row.state !== "queued" ? Promise.resolve(this.marked(row)) : bytes >= maxBytes ? Promise.resolve(this.capped(row)) : this.fetchOne(row))));
        // X5 refusing this VM fails every photo after it too: the job stops with why
        if (results.some((r) => r.failure === "auth" || r.failure === "forbidden")) return this.fail(job, THUMB_X5_REFUSED, t0);
        for (const f of results) {
          if (f.row.state === "queued") networkRun = f.failure === "network" ? networkRun + 1 : 0;
          const size = f.data !== null ? f.data.length : 64;
          if (pack.length && (pack.length >= PACK_PHOTOS || packSize + size > packMax)) await flush();
          pack.push(f);
          packSize += size;
          bytes += f.bytes;
        }
        if (networkRun >= NETWORK_FAILURES) return this.fail(job, THUMB_X5_DOWN, t0);
      }
      await flush();
    }
    // the final state file first: a write that fails leaves the job open (fetch), and the next tick - every photo in a
    // pack by now - writes it again before the job is marked done
    await writeThumbState(this.opts.store, this.db, job.job_id, this.now(), { state: "done", error: null });
    if (!(await this.jobs.finish(job.job_id, "done", this.now().toISOString()))) return;
    rows = await this.jobs.photos(job.job_id);
    this.log(this.line(job, rows, t0));
  }

  /**
   * The photo rows of a queued job (null when stopped meanwhile), or why it fails at once - X5 refusing this VM's list, or
   * out of reach for every lot it was asked about with no photo left to fetch; see the module comment.
   */
  private async plan(job: ThumbJobRow, signal?: AbortSignal): Promise<{ cars: ThumbCar[]; photos: ThumbPlanRow[] } | { error: string } | null> {
    const since = new Date(Date.parse(job.created_at) - THUMB_INFO_WINDOW_MS).toISOString();
    // a view job (kit 0.12.6) carries its lots - one a car, from the search; X5 lists its photos below
    const info: ReadonlyMap<string, { kind: string; lots?: Array<{ lot_key: string; seqs: number[] }> }> =
      job.purpose === "view"
        ? new Map(job.vis.map((v) => [v, { kind: "lots", lots: job.view_lots?.[v] ? [{ lot_key: job.view_lots[v]!, seqs: [] }] : [] }]))
        : await this.info.latestThumbs(job.customer_id!, job.dispatch_id, job.vis, since);
    const cars: ThumbCar[] = [];
    const photos: ThumbPlanRow[] = [];
    let asked = 0;
    let down = 0;
    for (const vis of job.vis) {
      const t = info.get(vis);
      const lots = t?.kind === "lots" ? (t.lots ?? []) : [];
      const car: ThumbCar = { vis, lots: [], total: 0 };
      let idx = 0;
      for (const [i, lot] of lots.entries()) {
        if (signal?.aborted) return null;
        let seqs = lot.seqs;
        let count = -1;
        let unlisted = false;
        // the numbers X5 lists of a lot it counts more photos of: served, so kept first when the lot does not fit
        let served: ReadonlySet<number> | null = null;
        if (this.opts.refresh !== false) {
          // what X5 can serve now (the thumbs store's copies and the extracted originals); none listed, or a collector
          // without /x5/thumbs: the answer's list
          const now = await this.opts.source.list(lot.lot_key);
          asked += 1;
          // X5 refusing this VM (401 after a fresh token, 403): it refuses every photo too - the job fails with why, as
          // a refused photo fails it (kit 0.12.4 third review)
          if (!now.ok && (now.kind === "auth" || now.kind === "forbidden")) return { error: THUMB_X5_REFUSED };
          if (!now.ok && now.kind === "network") down += 1;
          // X5 counts more photos than it lists (kit 0.12.4 second review - an earlier pick extracted a few, or none):
          // 1 … the count with the listed ones; X5 serves those and says why not for the rest, the lot shows its count
          if (now.ok && now.photos !== null && now.photos > now.seqs.length) {
            seqs = [...new Set([...Array.from({ length: Math.min(now.photos, MAX_CAR_PHOTOS) }, (_, j) => j + 1), ...now.seqs])];
            count = now.photos;
            served = new Set(now.seqs);
          } else if (now.ok && now.seqs.length) seqs = now.seqs;
          // X5 could not list a lot the answer names no photo of (not one it does not know): a row marked failed, its
          // count unknown
          else if (!now.ok && now.kind !== "unknown_lot" && !seqs.length) unlisted = true;
        }
        seqs = [...seqs].sort((a, b) => a - b);
        const listed = Math.max(count, seqs.length);
        car.lots.push({ lot_no: i + 1, site: siteOfLotKey(lot.lot_key), photos: unlisted ? null : listed });
        if (!unlisted) car.total += listed;
        if (unlisted && idx < MAX_CAR_PHOTOS && photos.length < MAX_JOB_PHOTOS) {
          idx += 1;
          photos.push({ vis, lot_no: i + 1, idx, lot_key: lot.lot_key, seq: 1, state: "failed" });
        }
        // the car's 48 (or the job's 480) cut the lot: the numbers X5 lists first (it serves them), then the lowest of
        // the rest - numbers ascending again (kit 0.12.4 third review)
        const room = Math.max(0, Math.min(MAX_CAR_PHOTOS - idx, MAX_JOB_PHOTOS - photos.length));
        if (served && seqs.length > room) {
          const first = seqs.filter((s) => served.has(s)).slice(0, room);
          seqs = [...first, ...seqs.filter((s) => !served.has(s)).slice(0, room - first.length)].sort((a, b) => a - b);
        }
        for (const seq of seqs) {
          if (idx >= MAX_CAR_PHOTOS || photos.length >= MAX_JOB_PHOTOS) break;
          idx += 1;
          photos.push({ vis, lot_no: i + 1, idx, lot_key: lot.lot_key, seq });
        }
      }
      cars.push(car);
    }
    // X5 out of reach for every lot it was asked about and no photo to fetch: the job fails with why, as a run of photos
    // out of reach does (kit 0.12.4 third review)
    if (asked && down === asked && !photos.some((p) => p.state !== "failed")) return { error: THUMB_X5_DOWN };
    return { cars, photos };
  }

  /** One thumbnail, at most ratePerSecond started a second. */
  private async fetchOne(row: ThumbPhotoRow): Promise<Fetched> {
    const gap = 1000 / Math.max(1, this.opts.ratePerSecond ?? THUMB_RATE_PER_SECOND);
    const now = Date.now();
    const wait = Math.max(0, this.nextStart - now);
    this.nextStart = Math.max(now, this.nextStart) + gap;
    if (wait) await sleep(wait);
    let r: Awaited<ReturnType<ThumbSource["photo"]>>;
    try {
      r = await this.opts.source.photo(row.lot_key, row.seq);
    } catch {
      r = { ok: false, kind: "network" };
    }
    if (r.ok) return { row, state: "ok", data: r.bytes.toString("base64"), bytes: r.bytes.length, failure: null };
    return { row, state: PHOTO_STATE[r.kind], data: null, bytes: 0, failure: r.kind };
  }

  private capped(row: ThumbPhotoRow): Fetched {
    return { row, state: "cap", data: null, bytes: 0, failure: null };
  }

  /** A row the plan marked (not queued): its state as it is, nothing fetched. */
  private marked(row: ThumbPhotoRow): Fetched {
    return { row, state: row.state === "queued" ? "failed" : row.state, data: null, bytes: 0, failure: null };
  }

  /** Packs of a resumed job past the last one its rows record are deleted (a stop between the write and the record). */
  private async dropUnrecorded(job: ThumbJobRow): Promise<void> {
    const rows = await this.jobs.photos(job.job_id);
    for (const o of await this.opts.store.list(`thumbs/${job.job_id}/`)) {
      const m = /^thumbs\/[0-9a-f]{32}\/([A-Z0-9]{8})\/(\d{1,2})\.json$/u.exec(o.name);
      if (!m) continue;
      const last = rows.filter((r) => r.vis === m[1]).reduce((n, r) => Math.max(n, r.pack ?? 0), 0);
      if (Number(m[2]) > last) await this.opts.store.delete(o.name);
    }
  }

  private async fail(job: ThumbJobRow, why: string, t0: number): Promise<void> {
    // the final state file first (as for done): a write that fails leaves the job open, and the next tick fails it again
    await writeThumbState(this.opts.store, this.db, job.job_id, this.now(), { state: "failed", error: why });
    if (!(await this.jobs.finish(job.job_id, "failed", this.now().toISOString(), why))) return;
    this.log(this.line(job, await this.jobs.photos(job.job_id), t0, true));
  }

  /** `cloud-sync thumbs job=<12> vis=n photos=m packs=p failed=f bytes=x.xMB <s>s` - counts only. */
  private line(job: ThumbJobRow, rows: readonly ThumbPhotoRow[], t0: number, failed = false): string {
    const packs = new Set(rows.filter((r) => r.pack !== null).map((r) => `${r.vis}/${r.pack}`)).size;
    const bad = rows.filter((r) => r.state !== "ok" && r.state !== "queued").length;
    const mb = rows.reduce((n, r) => n + r.bytes, 0) / 1_048_576;
    return `cloud-sync thumbs job=${job.job_id.slice(0, 12)}${failed ? " state=failed" : ""} vis=${job.vis.length} photos=${rows.length} packs=${packs} failed=${bad} bytes=${mb.toFixed(1)}MB ${Math.round((Date.now() - t0) / 1000)}s`;
  }
}

/** The fetcher's loop beside the bridge loop: a tick every `tickMs` until `signal` aborts; a failing tick is logged (error class). */
export async function runThumbLoop(fetcher: ThumbFetcher, opts: { signal: AbortSignal; tickMs?: number; log?: (line: string) => void }): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  while (!opts.signal.aborted) {
    try {
      await fetcher.tick(opts.signal);
    } catch (err) {
      const e = err as Error & { status?: number };
      log(`cloud-sync thumbs error=${e.name || "Error"}${typeof e.status === "number" ? ` status=${e.status}` : ""}`);
    }
    await sleep(opts.tickMs ?? THUMB_TICK_MS, opts.signal);
  }
}
