/**
 * ERP day-close ledger sync from Google Drive (kit 0.10.0, docs/BUYER_LINK_REVIEW.md, Q88 phase 1 · Q89): the newest
 * `재고관리대장_원장_마감_YYYYMMDD.json` of ERP_DRIVE_FOLDER becomes the CRM's read-only buyer mirror (erp/buyers.ts).
 *
 *   when    at start, then at most once per ERP_DRIVE_INTERVAL_MIN (default 30, 5-1440) - at once when forced (the
 *           screen's ERP_SYNC request; `crm erp-import` runs one import now)
 *   which   the latest date in the file name - not after tomorrow (KST): a later one is a typo that would win every pass
 *           until that day, so it is passed over and counted in the import's warning - then the latest modifiedTime
 *           (erp/drive.ts chooseCloseFile)
 *   skip    the file the mirror holds - the same Drive id and md5 (modifiedTime when Drive gives no md5) as the last ok
 *           import - while that import is also the latest attempt: after a failed attempt the file is imported again,
 *           so the status recovers without waiting for a new close file. `force` imports it anyway.
 *   import  download (64 MiB, 120 s) → parse (erp/ledger.ts) → one transaction: the import lock, the skip check again
 *           (another process may have just imported it), replace the mirror, onImported (relinkBuyers, Part C). Any
 *           failure - listing, an empty folder, download, parse, the hook - is a `failed` row with a Korean error and
 *           the previous mirror stays.
 *   guard   a ledger without buyers, or with fewer than half the buyers of a mirror of 20 or more, is refused like any
 *           other failure (erp/buyers.ts). Only the operator's `crm erp-import --force` (run with force) lets it in - the
 *           screen's ERP_SYNC (tick with force) imports now, but never past the guard.
 *
 * The raw file is held in memory only: never written to disk or the bucket. Log lines are Korean - file names, counts
 * and errors, never a buyer, a phone number or a token.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import type { Db, Queryable } from "../storage/db.js";
import { ConfigError, intFromEnv } from "../whatsapp/config.js";
import { cutMessage, errorClass, ErpBuyerRepository, ErpImportError, type ErpImportMeta, type ErpImportRow } from "./buyers.js";
import {
  chooseCloseFile,
  closeDateOfName,
  ERP_DRIVE_FOLDER_RE,
  ERP_DRIVE_MAX_BYTES,
  ErpDriveError,
  erpDriveClientFromEnv,
  parseDriveFolder,
  tooLargeText,
  type DriveCloseFile,
  type ErpDriveLike,
} from "./drive.js";
import { cleanText, ErpLedgerError, joinWarnings, parseErpLedger, type ErpExtract } from "./ledger.js";

export const ERP_DRIVE_DEFAULT_INTERVAL_MIN = 30;
/** The file name of an attempt that failed before a file was chosen (the folder could not be listed, or has none). */
export const ERP_DRIVE_FOLDER_LABEL = "(Drive 폴더)";

export interface ErpSyncReport {
  status: "ok" | "failed" | "unchanged";
  file_name: string | null;
  buyers: number;
  contracts: number;
  error: string | null;
  /** The file's close date (YYYY-MM-DD), when known. */
  close_date?: string | null;
  /** An ok import's warning (another format version, rows left out). */
  warning?: string | null;
}

export interface ErpDriveSyncOptions {
  log?: (line: string) => void;
  /** Runs in the import's transaction after the mirror is replaced (Part C passes relinkBuyers). */
  onImported?: (q: Queryable) => Promise<void>;
  /** The Drive client (default: erpDriveClientFromEnv(process.env)); tests substitute it. */
  client?: ErpDriveLike;
  /** Minutes between passes (ERP_DRIVE_INTERVAL_MIN: 5-1440, default 30). */
  intervalMinutes?: number;
}

const md5Hex = (bytes: Uint8Array): string => createHash("md5").update(bytes).digest("hex");

/** A failure as the import row and the log show it: our own errors' Korean message, else the class and a code. */
export function erpFailureMessage(err: unknown): string {
  if (err instanceof ErpDriveError || err instanceof ErpLedgerError || err instanceof ErpImportError) return cutMessage(err.message);
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^E[A-Z]{2,20}$/u.test(code)) return `원장 파일을 읽지 못했습니다 (${code})`;
  const state = typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code) ? ` ${code}` : "";
  return `원장을 저장하지 못했습니다 (${errorClass(err)}${state})`;
}

/** True when `f` is the file of `last`: the same Drive id, and the same md5 - or modifiedTime when either has no md5. */
export function sameDriveFile(last: ErpImportRow | null | undefined, f: DriveCloseFile): boolean {
  if (!last || last.source !== "drive" || last.file_id !== f.id) return false;
  if (f.md5 && last.md5) return f.md5 === last.md5;
  return f.modified_at !== null && last.modified_at !== null && Date.parse(f.modified_at) === Date.parse(last.modified_at);
}

/** The import the mirror holds, when it is also the latest attempt and `same` says it is this file; else null. */
async function heldImport(repo: ErpBuyerRepository, same: (row: ErpImportRow) => boolean, q?: Queryable): Promise<ErpImportRow | null> {
  const [last] = await repo.lastImports(1, q);
  return last && last.status === "ok" && same(last) ? last : null;
}

/**
 * Parse → one transaction (lock, the skip check again, replace, hook). Null: skipped as unchanged. `force` imports the
 * file the mirror holds again; `shrink` lets it past the shrink guard (erp/buyers.ts); `warning` (the file choice's)
 * goes before the ledger's own in the import row.
 */
async function importBytes(
  db: Db,
  repo: ErpBuyerRepository,
  bytes: Uint8Array,
  meta: ErpImportMeta,
  opts: { force: boolean; shrink: boolean; now: Date; same: (row: ErpImportRow) => boolean; warning?: string | null },
): Promise<{ extract: ErpExtract; buyers: number; contracts: number } | null> {
  const parsed = parseErpLedger(bytes, { now: opts.now });
  const extract = opts.warning ? { ...parsed, warning: joinWarnings([opts.warning, parsed.warning]) } : parsed;
  const result = await db.transaction(async (tx) => {
    await repo.lock(tx);
    if (!opts.force && (await heldImport(repo, opts.same, tx))) return null;
    return repo.importExtract(extract, meta, tx, { force: opts.shrink });
  });
  return result ? { extract, buyers: result.buyers, contracts: result.contracts } : null;
}

const okReport = (fileName: string, closeDate: string | null, r: { extract: ErpExtract; buyers: number; contracts: number }): ErpSyncReport => ({
  status: "ok",
  file_name: fileName,
  buyers: r.buyers,
  contracts: r.contracts,
  error: null,
  close_date: closeDate,
  warning: r.extract.warning,
});

const unchangedReport = (fileName: string, held: ErpImportRow): ErpSyncReport => ({
  status: "unchanged",
  file_name: fileName,
  buyers: held.buyers,
  contracts: held.contracts,
  error: null,
  close_date: held.close_date,
  warning: held.warning,
});

/** The one log line of an attempt (Korean; file name, counts, error - no data). */
export function erpSyncLine(r: ErpSyncReport): string {
  if (r.status === "ok") return `ERP 원장 불러옴: ${r.file_name} · 바이어 ${r.buyers} · 계약 ${r.contracts}${r.warning ? ` · 경고: ${r.warning}` : ""}`;
  if (r.status === "unchanged") return `ERP 원장 바뀐 것 없음: ${r.file_name} (바이어 ${r.buyers} · 계약 ${r.contracts})`;
  return `ERP 원장 불러오기 실패: ${r.error}`;
}

/** Record a failed attempt (a failure to record it is logged, never thrown) and build its report. */
async function failed(repo: ErpBuyerRepository, meta: ErpImportMeta, error: string, log: (line: string) => void): Promise<ErpSyncReport> {
  try {
    await repo.recordFailure(meta, error);
  } catch (err) {
    log(`ERP 원장: 실패 기록을 남기지 못했습니다 (${errorClass(err)})`);
  }
  return { status: "failed", file_name: meta.file_name === ERP_DRIVE_FOLDER_LABEL ? null : meta.file_name, buyers: 0, contracts: 0, error, close_date: meta.close_date ?? null };
}

export class ErpDriveSync {
  readonly client: ErpDriveLike;
  readonly intervalMs: number;
  readonly #log: (line: string) => void;
  #lastRun: number | null = null;
  #running = false;

  constructor(
    readonly db: Db,
    readonly folderId: string,
    readonly opts: ErpDriveSyncOptions = {},
  ) {
    if (!ERP_DRIVE_FOLDER_RE.test(folderId)) throw new RangeError("ERP_DRIVE_FOLDER is not a Google Drive folder id");
    const minutes = opts.intervalMinutes ?? ERP_DRIVE_DEFAULT_INTERVAL_MIN;
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) throw new RangeError("ERP_DRIVE_INTERVAL_MIN must be 5-1440 minutes");
    this.intervalMs = minutes * 60_000;
    this.client = opts.client ?? erpDriveClientFromEnv(process.env);
    this.#log = opts.log ?? ((line) => console.log(line));
  }

  /**
   * At most once per interval, at start, and when forced (the screen's ERP_SYNC: then the newest file is imported even
   * when it is the one the mirror holds - never past the shrink guard); null when it did not run (not due, or a pass
   * still running). Never throws for Drive, the file or the database: a failure is a `failed` report (and row).
   */
  async tick(now: Date, opts: { force?: boolean } = {}): Promise<ErpSyncReport | null> {
    if (this.#running) return null;
    const force = opts.force === true;
    const since = this.#lastRun === null ? null : now.getTime() - this.#lastRun;
    // a clock set back (since < 0) does not hold the pass off for that long
    if (!force && since !== null && since >= 0 && since < this.intervalMs) return null;
    return this.#pass(now, { force, shrink: false });
  }

  /**
   * One attempt now, whatever the interval (`crm erp-import`); it counts as the interval's pass. `force` - the
   * operator's --force - imports the file the mirror holds again and lets in a ledger that shrinks the mirror.
   */
  async run(now: Date, opts: { force?: boolean } = {}): Promise<ErpSyncReport> {
    const force = opts.force === true;
    return this.#pass(now, { force, shrink: force });
  }

  async #pass(now: Date, opts: { force: boolean; shrink: boolean }): Promise<ErpSyncReport> {
    this.#running = true;
    this.#lastRun = now.getTime();
    try {
      const report = await this.#attempt(now, opts);
      this.#log(erpSyncLine(report));
      return report;
    } finally {
      this.#running = false;
    }
  }

  async #attempt(now: Date, { force, shrink }: { force: boolean; shrink: boolean }): Promise<ErpSyncReport> {
    const repo = new ErpBuyerRepository(this.db, this.opts.onImported ? { onImported: this.opts.onImported } : {});
    let meta: ErpImportMeta = { source: "drive", file_id: null, file_name: ERP_DRIVE_FOLDER_LABEL, at: now.toISOString() };
    try {
      const listing = await this.client.listCloseFiles(this.folderId);
      const choice = chooseCloseFile(listing.files, now);
      const file = choice.file;
      if (!file) {
        // Drive lists a folder that is not shared with the caller as empty: the folder itself then answers 404
        if (!listing.seen) await this.client.folder(this.folderId);
        const more = [listing.truncated ? "폴더에 파일이 많아 최근 수정된 것만 봄" : null, choice.warning].filter(Boolean).map((s) => ` · ${s}`).join("");
        throw new ErpImportError(`마감 원장 파일이 없습니다 (재고관리대장_원장_마감_YYYYMMDD.json${more})`);
      }
      meta = { source: "drive", file_id: file.id, file_name: file.name, close_date: file.close_date, md5: file.md5, modified_at: file.modified_at, at: now.toISOString() };
      const same = (row: ErpImportRow) => sameDriveFile(row, file);
      if (!force) {
        const held = await heldImport(repo, same);
        if (held) return unchangedReport(file.name, held);
      }
      const bytes = await this.client.download(file);
      // Drive gives every uploaded file an md5; one computed here keeps the skip check exact if it did not
      meta = { ...meta, md5: file.md5 ?? md5Hex(bytes) };
      const r = await importBytes(this.db, repo, bytes, meta, { force, shrink, now, same, warning: choice.warning });
      if (!r) return unchangedReport(file.name, (await repo.lastOk())!);
      return okReport(file.name, file.close_date, r);
    } catch (err) {
      return failed(repo, meta, erpFailureMessage(err), this.#log);
    }
  }
}

/**
 * One import of a local ledger file (`crm erp-import --file`), read into memory (64 MiB at most): skipped when its md5
 * is the mirror's and that import is the latest attempt (unless forced), else imported like a Drive file - a failure is
 * a `failed` row, the previous mirror stays. `force` (the operator's --force) also lets it past the shrink guard.
 */
export async function importErpFile(
  db: Db,
  path: string,
  opts: { force?: boolean; now?: Date; onImported?: (q: Queryable) => Promise<void>; log?: (line: string) => void } = {},
): Promise<ErpSyncReport> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? (() => {});
  const repo = new ErpBuyerRepository(db, opts.onImported ? { onImported: opts.onImported } : {});
  const name = cleanText(basename(path), 200) ?? "(이름 없는 파일)";
  let meta: ErpImportMeta = { source: "file", file_id: null, file_name: name, close_date: closeDateOfName(name), at: now.toISOString() };
  try {
    const st = statSync(path);
    if (!st.isFile()) throw new ErpImportError("원장 파일이 아닙니다 (일반 파일이 아님)");
    if (st.size > ERP_DRIVE_MAX_BYTES) throw new ErpImportError(tooLargeText(ERP_DRIVE_MAX_BYTES));
    const bytes = readFileSync(path);
    const md5 = md5Hex(bytes);
    meta = { ...meta, md5, modified_at: st.mtime.toISOString() };
    const same = (row: ErpImportRow) => row.md5 === md5;
    const force = opts.force === true;
    if (!force) {
      const held = await heldImport(repo, same);
      if (held) return unchangedReport(name, held);
    }
    const r = await importBytes(db, repo, bytes, meta, { force, shrink: force, now, same });
    const report = r ? okReport(name, meta.close_date ?? null, r) : unchangedReport(name, (await repo.lastOk())!);
    log(erpSyncLine(report));
    return report;
  } catch (err) {
    const report = await failed(repo, meta, erpFailureMessage(err), log);
    log(erpSyncLine(report));
    return report;
  }
}

/**
 * The sync for ERP_DRIVE_FOLDER (null when unset): a folder id or a Drive folder URL; ERP_DRIVE_INTERVAL_MIN (5-1440,
 * default 30); the Drive client from the environment (erpDriveClientFromEnv). A bad value is a ConfigError (its name).
 */
export function erpDriveSyncFromEnv(env: NodeJS.ProcessEnv, db: Db, opts: ErpDriveSyncOptions = {}): ErpDriveSync | null {
  const raw = (env.ERP_DRIVE_FOLDER ?? "").trim();
  if (!raw) return null;
  const folder = parseDriveFolder(raw);
  if (!folder) throw new ConfigError("ERP_DRIVE_FOLDER is not a Google Drive folder id or folder URL (sudo g9crm erp drive <폴더 URL 또는 ID>)");
  const minutes = intFromEnv(env, "ERP_DRIVE_INTERVAL_MIN", ERP_DRIVE_DEFAULT_INTERVAL_MIN, 5, 1440);
  return new ErpDriveSync(db, folder, { ...opts, client: opts.client ?? erpDriveClientFromEnv(env), intervalMinutes: opts.intervalMinutes ?? minutes });
}
