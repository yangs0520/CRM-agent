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
}

export function writeServiceStatus(file: string, status: ServiceStatus, now: Date = new Date()): void {
  try {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ schema_version: 1, written_at: now.toISOString(), ...status }, null, 1) + "\n", { mode: 0o644 });
    renameSync(tmp, file);
  } catch (err) {
    console.error(`cloud-sync status file error=${(err as NodeJS.ErrnoException).code ?? (err as Error).name}`);
  }
}
