/**
 * The cloud CRM's 시험 대역 search backend (PRD §3 D17) and, since kit 0.5.0, the fallback of the live MQ search
 * (cloud/mq-backend.ts, §3 D18): AUTO AUCTION ANALYSIS's daily normalized export in its own bucket
 * (CRM_AAA_NORM_BUCKET, e.g. g9-g9auto-data), read-only and only under norm/:
 *
 *   norm/dashboard_<D>.json               listing, prices, result, estimate, C codes (required)
 *   norm/lot_norm_<D>_<cb>.jsonl.gz       lot400 and the node chain (optional)
 *   norm/nodes_<D>_<cb>.jsonl.gz          node prefix vectors (optional, with lot_norm)
 *
 * The day is turned into the same in-memory world as the trial console (trial/aaa-parse.ts buildAaaDay drops
 * ext_lot_id, node keys and vin10; trial/world-core.ts buildTrialWorld) and searched the way the trial console does:
 * the rule parser, targeting as a dry run (no dispatch, no outbox, no stored search, no database at all - the VM runs
 * with production dependencies only, without PGlite) and the in-process X3 stand-in. Its T block is a test hash, not
 * the sentence embedding: every result says so (시험 대역 T).
 *
 * Only names matching the AAA file patterns directly under norm/ are opened; collector files (plate numbers, full
 * VINs) never are. The world is cached by date and object generations and rebuilt when AAA uploads new files.
 *
 * Kit 0.12.8 (owner ① "AAA 날짜 미입력시 > 경매 진행 중 또는 경매 진행 예정(출품 확정 분) 전체"): a search without a date
 * (openLive) reads every dashboard day from today (KST) on - not only the newest day, which missed today's and
 * tomorrow's rounds (LIVE_LISTINGS_REVIEW C6) - merged into one world (trial/aaa-parse.ts mergeAaaDays) that is judged at
 * now; past days are not read. Kit 0.12.9 (owner 2026-10-26, Q169): no day limit any more - 0.12.8 stopped at today + the
 * setting listing_horizon_days (30). A chosen day stays that day as it was (open).
 */
import { gunzipSync } from "node:zlib";
import type { AgentConfig, Customer, Inquiry, ProcessTrace, SearchResponse } from "@crm/contracts";
import { kstDate } from "../listing.js";
import { AAA_FILE_PATTERNS, buildAaaDay, mergeAaaDays, type AaaDay, type VectorFileSource } from "../trial/aaa-parse.js";
import { a0Excluded, searchHitRows, type A0Excluded, type SearchHitRow } from "../trial/hits.js";
import { buildTrialWorld, type TrialWorld } from "../trial/world-core.js";
import { target, type TargetingContext, type TargetingDeps, type TargetingResult } from "../v6/targeting.js";
import { GcsError, type GcsObject, type ReadOnlyStore } from "./gcs.js";

export const AAA_NORM_PREFIX = "norm/";
/** A day file larger than this is not downloaded (a whole day of lots is a few MB). */
export const AAA_MAX_OBJECT_BYTES = 128 * 1024 * 1024;
/** Decompressed size limit of one jsonl.gz file. */
const MAX_GUNZIP_BYTES = 1024 * 1024 * 1024;
/** Worlds kept in memory (the live scope, and the newest day or other dates a test asked for). */
const KEEP_WORLDS = 3;
/**
 * Parsed days kept for the live scope's merge and the chosen days: every dashboard day from today on (AAA lists about a
 * week ahead - kit 0.12.9 reads them all, Q169) and a few chosen ones. More days than this still merge (each is parsed
 * again on the next build instead of being kept).
 */
const KEEP_DAYS = 40;

/** A problem with the AAA data the screen shows as it is (Korean, no object contents). */
export class AaaDataError extends Error {
  override name = "AaaDataError";
}

export interface AaaWorld {
  /** The day searched; null for the live scope (kit 0.12.8 - every day from today, `days`). */
  date: string | null;
  /** The days in the world, oldest first (one for a chosen day). */
  days: string[];
  /** The live scope in words ("진행 중 · 예정 전체 (10-25 ~ 10-31)"); null for a chosen day. */
  scope: string | null;
  /** Dates with a dashboard in norm/, oldest first. */
  dates: string[];
  /** date + object generations: a new key means AAA uploaded new files. */
  key: string;
  world: TrialWorld;
}

/** The live scope by the days it holds: "진행 중 · 예정 전체 (10-25 ~ 10-31)" (MM-DD, KST). */
export const liveScopeText = (days: readonly string[]): string => {
  const [a, b] = [days[0]!.slice(5), days.at(-1)!.slice(5)];
  return `진행 중 · 예정 전체 (${a === b ? a : `${a} ~ ${b}`})`;
};

export interface AaaNormOptions {
  store: ReadOnlyStore;
  bucket: string;
  now?: () => Date;
  /** The norm/ listing is reused for this long (default 300 s); `fresh` reads it again. */
  refreshSeconds?: number;
  maxObjectBytes?: number;
}

interface DayObjects {
  dashboard: GcsObject;
  lotNorms: Array<{ version: string; obj: GcsObject }>;
  nodesFiles: Array<{ version: string; obj: GcsObject }>;
}

const base = (name: string): string | null => (name.startsWith(AAA_NORM_PREFIX) && !name.slice(AAA_NORM_PREFIX.length).includes("/") ? name.slice(AAA_NORM_PREFIX.length) : null);

/** Korean text for a bucket failure: the HTTP status and what to check, never a token or object content. */
function bucketError(err: unknown, bucket: string): Error {
  if (err instanceof AaaDataError) return err;
  if (err instanceof GcsError) {
    const hint = err.status === 403 || err.status === 401
      ? " — VM 서비스 계정에 norm/ 읽기 권한이 없습니다 (Cloud Shell 에서 AAA_NORM_BUCKET 을 붙여 bootstrap 을 다시 실행)"
      : err.status === 404
        ? " — 버킷 이름을 확인하세요"
        : "";
    return new AaaDataError(`AAA 버킷 gs://${bucket}/norm/ 을 읽지 못했습니다 (${err.status ? `HTTP ${err.status}` : "응답 없음"})${hint}`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

export class AaaNormBackend {
  readonly bucket: string;
  private readonly now: () => Date;
  private listing: { at: number; days: Map<string, GcsObject> } | null = null;
  private readonly dayFiles = new Map<string, { at: number; files: DayObjects }>();
  private readonly worlds = new Map<string, AaaWorld>();
  private building = new Map<string, Promise<AaaWorld>>();
  /** Parsed days by their key (date + generations), for the live scope's merge. */
  private readonly days = new Map<string, AaaDay>();
  private reading = new Map<string, Promise<AaaDay>>();
  /** Worlds built by this process (tests check the cache with it). */
  builds = 0;

  constructor(private readonly opts: AaaNormOptions) {
    this.bucket = opts.bucket;
    this.now = opts.now ?? (() => new Date());
  }

  private fresh(at: number, force: boolean): boolean {
    return !force && this.now().getTime() - at < (this.opts.refreshSeconds ?? 300) * 1000;
  }

  /** Dates with a dashboard file in norm/, oldest first. */
  async dates(opts: { fresh?: boolean } = {}): Promise<string[]> {
    return [...(await this.dashboards(!!opts.fresh)).keys()].sort();
  }

  private async dashboards(force: boolean): Promise<Map<string, GcsObject>> {
    if (this.listing && this.fresh(this.listing.at, force)) return this.listing.days;
    let objects: GcsObject[];
    try {
      objects = await this.opts.store.list(`${AAA_NORM_PREFIX}dashboard_`);
    } catch (err) {
      throw bucketError(err, this.bucket);
    }
    const days = new Map<string, GcsObject>();
    for (const o of objects) {
      const m = AAA_FILE_PATTERNS.dashboard.exec(base(o.name) ?? "");
      if (m) days.set(m[1]!, o);
    }
    this.listing = { at: this.now().getTime(), days };
    return days;
  }

  private async files(date: string, dashboard: GcsObject, force: boolean): Promise<DayObjects> {
    const known = this.dayFiles.get(date);
    if (known && known.files.dashboard.generation === dashboard.generation && this.fresh(known.at, force)) return known.files;
    const pick = async (kind: "lotNorm" | "nodes", prefix: string) => {
      const out: Array<{ version: string; obj: GcsObject }> = [];
      for (const o of await this.opts.store.list(`${AAA_NORM_PREFIX}${prefix}${date}_`)) {
        const m = AAA_FILE_PATTERNS[kind].exec(base(o.name) ?? "");
        if (m && m[1] === date) out.push({ version: m[2]!, obj: o });
      }
      return out;
    };
    let files: DayObjects;
    try {
      files = { dashboard, lotNorms: await pick("lotNorm", "lot_norm_"), nodesFiles: await pick("nodes", "nodes_") };
    } catch (err) {
      throw bucketError(err, this.bucket);
    }
    this.dayFiles.set(date, { at: this.now().getTime(), files });
    return files;
  }

  /** The world of `date` (the newest day when not given), built once per set of object generations. */
  async open(date?: string | null, opts: { fresh?: boolean } = {}): Promise<AaaWorld> {
    const force = !!opts.fresh;
    const days = await this.dashboards(force);
    const dates = [...days.keys()].sort();
    if (!dates.length) throw new AaaDataError(`AAA 버킷 gs://${this.bucket}/norm/ 에 dashboard_<날짜>.json 이 없습니다`);
    const pick = date ?? dates.at(-1)!;
    const dashboard = days.get(pick);
    if (!dashboard) throw new AaaDataError(`${pick} 의 AAA 데이터(norm/dashboard_${pick}.json)가 없습니다 — 있는 날짜: ${dates.slice(-7).join(", ")}`);
    const files = await this.files(pick, dashboard, force);
    const key = this.dayKey(pick, files);
    return this.world(key, dates, async () => ({ date: pick, days: [pick], scope: null, world: this.trialWorld(await this.readDay(pick, key, files), dates) }));
  }

  /**
   * The live scope (kit 0.12.8 - owner ①; kit 0.12.9 - Q169, no day limit): every dashboard day from today (KST, of
   * `now`) on, merged into one world - the lots in auction today, their 유찰 until the round closes and every listing to
   * come that AAA has a day file for; days before today are not read. Built once per set of days and object generations,
   * and per today (which copy of a lot is kept depends on it).
   */
  async openLive(now: Date, opts: { fresh?: boolean } = {}): Promise<AaaWorld> {
    const force = !!opts.fresh;
    const days = await this.dashboards(force);
    const dates = [...days.keys()].sort();
    if (!dates.length) throw new AaaDataError(`AAA 버킷 gs://${this.bucket}/norm/ 에 dashboard_<날짜>.json 이 없습니다`);
    const today = kstDate(now.getTime());
    const pick = dates.filter((d) => d >= today);
    if (!pick.length) throw new AaaDataError(`AAA norm/ 에 오늘(${today}) 이후 날짜가 없습니다 — 경매 진행 중 · 예정 출품을 찾지 못함 · 있는 날짜: ${dates.slice(-7).join(", ")} (날짜를 고르면 그날 그대로 검색)`);
    const parts: Array<{ date: string; key: string; files: DayObjects }> = [];
    for (const d of pick) {
      const files = await this.files(d, days.get(d)!, force);
      parts.push({ date: d, key: this.dayKey(d, files), files });
    }
    const key = ["live", today, ...parts.map((p) => p.key)].join("||");
    // days that left the window are not read again by the live scope (a chosen past date parses its day anew), and an
    // older live world gives way to this one
    for (const k of [...this.days.keys()]) if (k.slice(0, 10) < today) this.days.delete(k);
    for (const k of [...this.worlds.keys()]) if (k.startsWith("live||") && k !== key) this.worlds.delete(k);
    return this.world(key, dates, async () => {
      // one day that cannot be read (a broken or vanished file) leaves the others searchable: it is named in the
      // warnings, and the world is not kept so the next search tries that day again
      const read: AaaDay[] = [];
      const skipped: string[] = [];
      for (const p of parts) {
        try {
          read.push(await this.readDay(p.date, p.key, p.files));
        } catch (err) {
          if (!(err instanceof AaaDataError)) throw err;
          skipped.push(`${p.date}: 읽지 못함 — ${err.message}`);
        }
      }
      if (!read.length) throw new AaaDataError(`AAA norm/ 의 오늘(${today}) 이후 날짜를 하나도 읽지 못했습니다 — ${skipped[0]}`);
      const got = read.map((d) => d.date);
      const merged = mergeAaaDays(read, today);
      merged.warnings.push(...skipped);
      return { date: null, days: got, scope: liveScopeText(got), world: this.trialWorld(merged, dates, `live-${got[0]}_${got.at(-1)}`), partial: skipped.length > 0 };
    });
  }

  /** The key of a day's files: date + object generations (a new key means AAA uploaded new files). */
  private dayKey(date: string, files: DayObjects): string {
    return [date, files.dashboard.generation, ...[...files.lotNorms, ...files.nodesFiles].map((f) => `${base(f.obj.name)}@${f.obj.generation}`).sort()].join("|");
  }

  /** A world by its key: cached (the newest KEEP_WORLDS), built once while other callers wait for it. */
  private async world(key: string, dates: string[], make: () => Promise<Omit<AaaWorld, "dates" | "key"> & { partial?: boolean }>): Promise<AaaWorld> {
    const cached = this.worlds.get(key);
    if (cached) return { ...cached, dates };
    let pending = this.building.get(key);
    if (!pending) {
      pending = make()
        .then(({ partial, ...w }): AaaWorld => {
          this.builds += 1;
          const built: AaaWorld = { ...w, dates, key };
          if (!partial) {
            this.worlds.set(key, built);
            while (this.worlds.size > KEEP_WORLDS) this.worlds.delete(this.worlds.keys().next().value!);
          }
          return built;
        })
        .finally(() => this.building.delete(key));
      this.building.set(key, pending);
    }
    return { ...(await pending), dates };
  }

  /** The trial world of a (merged) day; `tag` names its release instead of the day. */
  private trialWorld(day: AaaDay, dates: string[], tag?: string): TrialWorld {
    try {
      return buildTrialWorld(day, { dir: `gs://${this.bucket}/norm/`, dates, ignored: [], ...(tag ? { tag } : {}) });
    } catch (err) {
      if (err instanceof AaaDataError) throw err;
      throw new AaaDataError(`AAA ${tag ?? day.date} 정규화 파일을 읽지 못했습니다 (${(err as Error).name || "Error"}) — AAA 인코더 출력 형식을 확인하세요`);
    }
  }

  /** One day's files parsed (trial/aaa-parse.ts buildAaaDay), once per key while kept; a date read again replaces its older copy. */
  private async readDay(date: string, key: string, files: DayObjects): Promise<AaaDay> {
    const known = this.days.get(key);
    if (known) return known;
    let pending = this.reading.get(key);
    if (!pending) {
      pending = this.parseDay(date, files)
        .then((day) => {
          for (const k of [...this.days.keys()]) if (k.startsWith(`${date}|`)) this.days.delete(k);
          this.days.set(key, day);
          while (this.days.size > KEEP_DAYS) this.days.delete(this.days.keys().next().value!);
          return day;
        })
        .finally(() => this.reading.delete(key));
      this.reading.set(key, pending);
    }
    return pending;
  }

  private async parseDay(date: string, files: DayObjects): Promise<AaaDay> {
    const max = this.opts.maxObjectBytes ?? AAA_MAX_OBJECT_BYTES;
    for (const o of [files.dashboard, ...files.lotNorms.map((f) => f.obj), ...files.nodesFiles.map((f) => f.obj)]) {
      if (o.size > max) throw new AaaDataError(`${base(o.name)} 이 너무 큽니다 (${Math.round(o.size / 1048576)} MB) — 읽지 않음`);
    }
    const read = async (o: GcsObject): Promise<Uint8Array> => {
      let bytes: Uint8Array | null;
      try {
        bytes = await this.opts.store.getBytes(o.name);
      } catch (err) {
        throw bucketError(err, this.bucket);
      }
      if (bytes === null) throw new AaaDataError(`${base(o.name)} 을 읽는 사이에 지워졌습니다 — 잠시 뒤 다시 하세요`);
      if (bytes.length > max) throw new AaaDataError(`${base(o.name)} 이 너무 큽니다 — 읽지 않음`);
      return bytes;
    };
    // only the pair buildAaaDay picks (the dashboard's codebook version) is downloaded: rows() runs on demand
    const source = (f: { version: string; obj: GcsObject }): VectorFileSource => ({
      version: f.version,
      name: base(f.obj.name)!,
      bytes: f.obj.size,
      rows: async function* () {
        let text: string;
        try {
          text = gunzipSync(await read(f.obj), { maxOutputLength: MAX_GUNZIP_BYTES }).toString("utf8");
        } catch (err) {
          if (err instanceof AaaDataError) throw err;
          throw new AaaDataError(`${base(f.obj.name)} 의 압축을 풀지 못했습니다`);
        }
        for (const line of text.split("\n")) {
          if (!line.trim()) continue;
          try {
            yield JSON.parse(line) as unknown;
          } catch {
            yield null;
          }
        }
      },
    });
    const dashboard = { name: base(files.dashboard.name)!, text: new TextDecoder().decode(await read(files.dashboard)) };
    try {
      return await buildAaaDay({ date, dashboard, lotNorms: files.lotNorms.map(source), nodesFiles: files.nodesFiles.map(source) });
    } catch (err) {
      if (err instanceof AaaDataError) throw err;
      throw new AaaDataError(`${dashboard.name} 을 읽지 못했습니다 (${(err as Error).name || "Error"}) — AAA 인코더 출력 형식을 확인하세요`);
    }
  }
}

/** One dry-run search over a world: what targeting decided, the X3 hits in search order and the 4.1 trace. */
export interface AaaRun {
  result: TargetingResult;
  hits: SearchHitRow[];
  results: SearchResponse["results"];
  process: ProcessTrace | null;
  /** AUTO AUCTION ANALYSIS's A0 counts (X3 `diagnostics.excluded`); null from the trial world. */
  a0?: A0Excluded | null;
}

/** The targeting context of a dry run: only the inquiring customer, no profile, no clusters, no consent records. */
export function dryRunContext(customer: Customer): TargetingContext {
  return { customers: new Map([[customer.customer_id, customer]]), profiles: new Map(), customerClusters: [], affinity: {}, lotBoost: {}, lastInbound: new Map() };
}

/**
 * METHOD 3 as a dry run against the world, the way the trial console runs it: `target` with only this customer and no
 * profile, then the same request again with the process trace (the stand-in is deterministic). Nothing is stored or
 * sent; the dispatch plans of the result are never used.
 */
export async function runAaaSearch(w: TrialWorld, inquiry: Inquiry, customer: Customer, now: string, cfg: AgentConfig, listingClock?: TargetingDeps["listingClock"]): Promise<AaaRun> {
  const result = await target(inquiry, dryRunContext(customer), { search: w.search, embedder: w.embedder, lots: w.lotSource, ...(listingClock ? { listingClock } : {}) }, now, cfg);
  const response = await w.search.search({ ...result.request, return: { ...result.request.return, process_trace: true } });
  return { result, hits: searchHitRows(response.results, result), results: response.results, process: response.diagnostics.process ?? null, a0: a0Excluded(response.diagnostics) };
}
