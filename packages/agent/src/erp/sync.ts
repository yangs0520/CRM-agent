/**
 * ERP day-close ledger sync from Google Drive (kit 0.10.0, docs/BUYER_LINK_REVIEW.md): placeholder with the fixed
 * exported names for the parallel build - Part A implements it (erpDriveSyncFromEnv · ErpDriveSync.tick).
 */
import type { Db, Queryable } from "../storage/db.js";

export interface ErpSyncReport {
  status: "ok" | "failed" | "unchanged";
  file_name: string | null;
  buyers: number;
  contracts: number;
  error: string | null;
}

export interface ErpDriveSyncOptions {
  log?: (line: string) => void;
  /** Runs in the import's transaction after the mirror is replaced (Part C passes relinkBuyers). */
  onImported?: (q: Queryable) => Promise<void>;
}

export class ErpDriveSync {
  constructor(
    readonly db: Db,
    readonly folderId: string,
    readonly opts: ErpDriveSyncOptions = {},
  ) {}

  /** At most once per interval, at start, and when forced (the screen's ERP_SYNC); null when it did not run. */
  async tick(_now: Date, _opts: { force?: boolean } = {}): Promise<ErpSyncReport | null> {
    return null;
  }
}

/** The sync for ERP_DRIVE_FOLDER (null when unset). */
export function erpDriveSyncFromEnv(env: NodeJS.ProcessEnv, db: Db, opts: ErpDriveSyncOptions = {}): ErpDriveSync | null {
  const folder = (env.ERP_DRIVE_FOLDER ?? "").trim();
  return folder ? new ErpDriveSync(db, folder, opts) : null;
}
