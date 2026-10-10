#!/usr/bin/env node
/**
 * crm - CRM agent command line (TypeScript).
 *
 *   crm migrate
 *   crm admin [--host 127.0.0.1] [--port 8765]
 *   crm llm-pin [--env ANTHROPIC_API_KEY] [--save]
 *   crm import-workspace <dir>
 *
 * Database: CRM_DATABASE_URL (postgresql://...), or --pglite <dir> for a local
 * in-process database (development only; needs the dev dependencies).
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DEFAULT_PORT, startAdminServer } from "./admin/server.js";
import { keyFingerprint } from "./parser/claude.js";
import { describeDatabase, openPglite, pgDb, type Db } from "./storage/db.js";
import { importWorkspace } from "./storage/import-workspace.js";
import { migrate } from "./storage/migrations.js";
import { SettingsStore } from "./storage/settings.js";

const USAGE = `usage: crm [--pglite <dir>] <command> [options]

commands:
  migrate                         apply database migrations
  admin [--host H] [--port P]     관리 화면: set the offer markup (loopback only, default 127.0.0.1:${DEFAULT_PORT})
  llm-pin [--env NAME] [--save]   print (and with --save store) the SHA-256 fingerprint of the company Claude key
  import-workspace <dir>          move a JSON workspace (data/sample layout) into PostgreSQL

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
      port: { type: "string", default: String(DEFAULT_PORT) },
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
        const port = Number(values.port);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`invalid --port ${values.port}`);
        const { db, location } = await openDb(values.pglite, env);
        await migrate(db);
        const server = await startAdminServer(new SettingsStore(db, location), { host: values.host, port });
        const addr = server.address();
        const shown = typeof addr === "object" && addr ? `${addr.family === "IPv6" ? `[${addr.address}]` : addr.address}:${addr.port}` : `${values.host}:${port}`;
        console.log(`관리 화면: http://${shown}  (Ctrl+C to stop)`);
        await new Promise<void>((resolve) => {
          const stop = () => server.close(() => resolve());
          process.once("SIGINT", stop);
          process.once("SIGTERM", stop);
        });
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
