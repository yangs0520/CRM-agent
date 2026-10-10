#!/usr/bin/env node
/**
 * crm - CRM agent command line (TypeScript).
 *
 *   crm migrate
 *   crm admin [--host 127.0.0.1] [--port 8765]
 *   crm llm-pin [--env ANTHROPIC_API_KEY] [--save]
 *   crm import-workspace <dir>
 *   crm --pglite <dir> trial --data <dir> [--date YYYY-MM-DD] [--port 8766]
 *
 * Database: CRM_DATABASE_URL (postgresql://...), or --pglite <dir> for a local
 * in-process database (development only; needs the dev dependencies).
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DEFAULT_PORT, startAdminServer } from "./admin/server.js";
import type { Server } from "node:http";
import { keyFingerprint } from "./parser/claude.js";
import { describeDatabase, openPglite, pgDb, type Db } from "./storage/db.js";
import { importWorkspace } from "./storage/import-workspace.js";
import { migrate } from "./storage/migrations.js";
import { SettingsStore } from "./storage/settings.js";
import { TrialConsole } from "./trial/console.js";
import { startTrialServer, TRIAL_PORT } from "./trial/server.js";
import { openTrialWorld } from "./trial/world.js";
import { CRMAgent } from "./v6/agent.js";
import { DispatchApprovals } from "./v6/approvals.js";
import { CrmRepository } from "./storage/repository.js";

const USAGE = `usage: crm [--pglite <dir>] <command> [options]

commands:
  migrate                         apply database migrations
  admin [--host H] [--port P]     관리 화면: offer markup, USD/EUR rates, search-score threshold, 발송 승인 (loopback only, default 127.0.0.1:${DEFAULT_PORT})
  llm-pin [--env NAME] [--save]   print (and with --save store) the SHA-256 fingerprint of the company Claude key
  import-workspace <dir>          move a JSON workspace (data/sample layout) into PostgreSQL
  trial --data <dir> [--date D] [--host H] [--port P]
                                  시험 콘솔: METHOD 1-4 on AUTO AUCTION ANALYSIS encoder files
                                  (dashboard_<D>.json [+ lot_norm / nodes]); needs --pglite, sends nothing,
                                  default 127.0.0.1:${TRIAL_PORT}

database: CRM_DATABASE_URL=postgresql://..., or --pglite <dir> (local development)`;

interface Opened {
  db: Db;
  location: string;
}

async function openDb(pgliteDir: string | undefined, env: NodeJS.ProcessEnv): Promise<Opened> {
  if (pgliteDir) return { db: await openPglite(pgliteDir), location: `pglite:${pgliteDir}` };
  const url = env.CRM_DATABASE_URL;
  if (!url) throw new UsageError("CRM_DATABASE_URL is not set (or pass --pglite <dir>)");
  return { db: pgDb(url), location: describeDatabase(url) };
}

class UsageError extends Error {}

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      pglite: { type: "string" },
      host: { type: "string", default: "127.0.0.1" },
      port: { type: "string" },
      data: { type: "string" },
      date: { type: "string" },
      env: { type: "string" },
      save: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    console.log(USAGE);
    return command || values.help ? 0 : 2;
  }
  try {
    switch (command) {
      case "migrate": {
        const { db } = await openDb(values.pglite, env);
        try {
          const applied = await migrate(db);
          console.log(applied.length ? `applied: ${applied.join(", ")}` : "schema is up to date");
        } finally {
          await db.close();
        }
        return 0;
      }
      case "admin": {
        const port = Number(values.port ?? DEFAULT_PORT);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`invalid --port ${values.port}`);
        const { db, location } = await openDb(values.pglite, env);
        await migrate(db);
        const repo = new CrmRepository(db);
        const server = await startAdminServer(new SettingsStore(db, location), { host: values.host, port, approvals: new DispatchApprovals(repo), activeFingerprint: () => repo.latestEmbedderFingerprint() });
        const addr = server.address();
        console.log(`관리 화면: http://${shown(server, values.host, port)}  (Ctrl+C to stop)`);
        await untilStopped(server);
        await db.close();
        return 0;
      }
      case "trial": {
        const port = Number(values.port ?? TRIAL_PORT);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`invalid --port ${values.port}`);
        if (!values.data) throw new UsageError("trial needs --data <folder with dashboard_<date>.json>");
        // trial state (test customers, feedback, profiles) never goes into the CRM database
        if (!values.pglite) throw new UsageError("trial needs its own --pglite <dir>; it does not use CRM_DATABASE_URL");
        if (values.date && !/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new UsageError(`invalid --date ${values.date}`);
        const world = await openTrialWorld(values.data, values.date);
        const { db, location } = await openDb(values.pglite, env);
        await migrate(db);
        const agent = new CRMAgent({ db, lots: world.lotSource, search: world.search, embedder: world.embedder });
        const server = await startTrialServer(new TrialConsole(world, agent), new SettingsStore(db, location), { host: values.host, port });
        console.log(`시험 콘솔: http://${shown(server, values.host, port)}  (경매일 ${world.day.date} · 출품 ${world.lots.length}대 · 벡터 ${world.vector_source} · Ctrl+C to stop)`);
        await untilStopped(server);
        await db.close();
        return 0;
      }
      case "llm-pin": {
        const { db, location } = values.save ? await openDb(values.pglite, env) : { db: null, location: "" };
        try {
          const store = db ? new SettingsStore(db, location) : null;
          if (db) await migrate(db);
          const cfg = store ? await store.loadConfig() : null;
          const name = values.env ?? cfg?.llm_api_key_env ?? "ANTHROPIC_API_KEY";
          const key = env[name];
          if (!key) {
            console.error(`${name} is not set`);
            return 2;
          }
          const fingerprint = keyFingerprint(key);
          console.log(fingerprint);
          if (store && cfg) {
            await store.saveConfig({ ...cfg, llm_api_key_env: name, llm_api_key_sha256: fingerprint }, { keepAdminSettings: true });
            console.error(`pinned in ${location} (crm_settings)`);
          }
          return 0;
        } finally {
          await db?.close();
        }
      }
      case "import-workspace": {
        const dir = rest[0];
        if (!dir) throw new UsageError("import-workspace needs the workspace directory");
        const { db } = await openDb(values.pglite, env);
        try {
          await migrate(db);
          const report = await importWorkspace(db, dir);
          console.log(JSON.stringify(report));
        } finally {
          await db.close();
        }
        return 0;
      }
      default:
        throw new UsageError(`unknown command ${JSON.stringify(command)}`);
    }
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`crm: ${err.message}\n\n${USAGE}`);
      return 2;
    }
    console.error(`crm: ${(err as Error).message}`);
    return 1;
  }
}

function shown(server: Server, host: string, port: number): string {
  const addr = server.address();
  return typeof addr === "object" && addr ? `${addr.family === "IPv6" ? `[${addr.address}]` : addr.address}:${addr.port}` : `${host}:${port}`;
}

function untilStopped(server: Server): Promise<void> {
  return new Promise<void>((resolve) => {
    const stop = () => server.close(() => resolve());
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}

function isEntryPoint(): boolean {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
