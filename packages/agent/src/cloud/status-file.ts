/**
 * The service status `sudo g9crm status` reads (CRM_MQ_STATUS_FILE, e.g. /run/g9-crm-sync/status.json from the unit's
 * RuntimeDirectory): MQ connection state, active release, last reply, breaker, X5 and the norm/ bucket. Written
 * atomically (temporary file + rename), 0644 - it holds no secret (the MQ target is host · port · vhost · user).
 */
import { renameSync, writeFileSync } from "node:fs";
import type { CloudMqStatus } from "./mq-backend.js";

export interface ServiceStatus {
  mq: CloudMqStatus | null;
  x5: { url: string; last_ok_at?: string | null; last_error?: string | null } | null;
  aaa_norm: string | null;
  /** Kit 0.12.7: the dedicated screen's web API (crm cloud-sync --web) - port, Firebase project, whether it listens. */
  web?: { port: number; project: string; listening: boolean } | null;
}

/** The web draft service's status (CRM_STUDIO_STATUS_FILE, /run/g9-crm-studio/status.json): MQ /studio state and counts. */
export interface StudioServiceStatus {
  studio: Record<string, unknown>;
}

/** The message stage service's status (kit 0.12.6, CRM_STAGE_STATUS_FILE, /run/g9-crm-stage/status.json): counts and the last error class. */
export interface StageServiceStatus {
  stages: Record<string, unknown>;
}

export function writeServiceStatus(file: string, status: ServiceStatus | StudioServiceStatus | StageServiceStatus, now: Date = new Date()): void {
  try {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ schema_version: 1, written_at: now.toISOString(), ...status }, null, 1) + "\n", { mode: 0o644 });
    renameSync(tmp, file);
  } catch (err) {
    console.error(`status file error=${(err as NodeJS.ErrnoException).code ?? (err as Error).name}`);
  }
}
