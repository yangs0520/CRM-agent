/**
 * One-time move of a Python JSON workspace into PostgreSQL (PRD §14 migration).
 * Idempotent: re-running updates records and skips log lines already imported.
 * Not imported: state.json and vectorbook.json - profiles, clusters and customer
 * vectors are rebuilt from v6 lot vectors under the current release (§3 R6).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentConfig } from "@crm/contracts";
import type { Db } from "./db.js";
import { CrmRepository } from "./repository.js";

export interface ImportReport {
  customers: number;
  lots: number;
  inquiries: number;
  purchases: number;
  feedback: number;
  dispatches: number;
  admin_log: number;
  config: boolean;
}

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  const text = readFileSync(path, "utf8").trim();
  return text ? (JSON.parse(text) as T) : fallback;
}

function readJsonl(path: string): Array<{ line: string; value: Record<string, unknown> }> {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({ line, value: JSON.parse(line) as Record<string, unknown> }));
}

const lineId = (prefix: string, line: string): string => `${prefix}:${createHash("sha256").update(line, "utf8").digest("hex").slice(0, 32)}`;

/** Python isoformat without offset ("2026-01-26T09:00:00") is UTC in the workspace. */
function utc(value: unknown): unknown {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(value) ? `${value}Z` : value;
}

export async function importWorkspace(db: Db, root: string): Promise<ImportReport> {
  if (!existsSync(join(root, "customers.json")) || !existsSync(join(root, "vehicles.json"))) {
    throw new Error(`${root} is not a CRM workspace (customers.json / vehicles.json missing)`);
  }
  const repo = new CrmRepository(db);
  const report: ImportReport = { customers: 0, lots: 0, inquiries: 0, purchases: 0, feedback: 0, dispatches: 0, admin_log: 0, config: false };
  await db.transaction(async (tx) => {
    for (const c of readJson<Array<Record<string, unknown>>>(join(root, "customers.json"), [])) {
      await repo.upsertCustomer({ ...c, created_at: utc(c.created_at) } as never, tx);
      report.customers += 1;
    }
    for (const v of readJson<Array<Record<string, unknown>>>(join(root, "vehicles.json"), [])) {
      await repo.upsertLot(v as never, tx);
      report.lots += 1;
    }
    for (const q of readJson<Array<Record<string, unknown>>>(join(root, "inquiries.json"), [])) {
      await repo.upsertInquiry({ ...q, created_at: utc(q.created_at) } as never, tx);
      report.inquiries += 1;
    }
    for (const p of readJson<Array<Record<string, unknown>>>(join(root, "purchases.json"), [])) {
      await repo.upsertPurchase({ ...p, purchased_at: utc(p.purchased_at) } as never, tx);
      report.purchases += 1;
    }
    for (const { value } of readJsonl(join(root, "feedback.jsonl"))) {
      await repo.addFeedback({ ...value, created_at: utc(value.created_at) } as never, tx);
      report.feedback += 1;
    }
    for (const { value } of readJsonl(join(root, "outbox.jsonl"))) {
      const d = value as { dispatch_id?: string; inquiry_id?: string | null; channel?: string; created_at?: string };
      if (!d.dispatch_id || !d.channel || !d.created_at) continue;
      await tx.query(
        `INSERT INTO crm_dispatches (dispatch_id, inquiry_id, channel, created_at, data) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (dispatch_id) DO NOTHING`,
        [d.dispatch_id, d.inquiry_id ?? null, d.channel, utc(d.created_at), JSON.stringify(value)],
      );
      report.dispatches += 1;
    }
    for (const { line, value } of readJsonl(join(root, "admin_log.jsonl"))) {
      if (typeof value.setting !== "string" || value.new === undefined) continue;
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO crm_admin_log (id, at, setting, old_value, new_value, actor, note) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING RETURNING id`,
        [lineId("ws", line), utc(value.at), value.setting, JSON.stringify(value.old ?? null), JSON.stringify(value.new), value.actor ?? null, value.note ?? null],
      );
      report.admin_log += rows.length;
    }
    const cfgPath = join(root, "config.json");
    if (existsSync(cfgPath)) {
      const cfg = AgentConfig.parse(readJson(cfgPath, {}));
      await tx.query(
        `INSERT INTO crm_settings (key, value) VALUES ('agent_config', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(cfg)],
      );
      report.config = true;
    }
  });
  return report;
}
