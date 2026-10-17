#!/usr/bin/env node
/**
 * crm - CRM agent command line (TypeScript).
 *
 *   crm migrate
 *   crm admin [--host 127.0.0.1] [--port 8765]
 *   crm llm-pin [--env ANTHROPIC_API_KEY] [--save]
 *   crm import-workspace <dir>
 *   crm --pglite <dir> trial --data <dir> [--date YYYY-MM-DD] [--port 8766]
 *   crm wa-webhook [--port 8790]                       WhatsApp webhook (127.0.0.1 behind the TLS proxy)
 *   crm wa-worker [--once] [--interval 5]               inbox → customers → message log → inquiries
 *   crm messages import-export --file <txt> --me <name> [--customer-phone +…] [--customer-id C…] [--utc-offset +09:00]
 *   crm messages export-for-labeling --out <jsonl> [--limit N]
 *   crm messages import-labels --file <jsonl> --source claude-session|manual [--by <name>]
 *   crm messages train [--apply]
 *   crm eval-search --data <dir> --set <jsonl> [--date YYYY-MM-DD] [--json] [--bootstrap 2000] [--seed 1]
 *   crm cloud-sync [--bucket B] [--interval 30] [--once]   bucket bridge for the Apps Script screen (CRM VM);
 *                                                         CRM_AMQP_URL = live AAA search over RabbitMQ (X2 → X3),
 *                                                         CRM_AAA_NORM_BUCKET = AAA's norm/ export (시험 대역, fallback),
 *                                                         CRM_X5_URL = X5 lot lookup over the VPC
 *   crm mq-check [--release R] [--lane interactive|batch] [--timeout S]   one X2 → X3 round trip
 *   crm x5-check [--release R] [lot_key …]              one X5 lookup (ID token from the metadata server)
 *   crm web-posts [--site g9-promo] [--interval 60] [--once]  web release hand-off: WhatsApp posts of the G9 web platform
 *                                                         -> CRM send gate (CRM_WEB_FUNCTIONS_URL, CRM_WEBHOOK_SECRET(_FILE))
 *   crm studio request (--photo-prefix P | --stock-ids a,b) [--reason manual] [--by NAME]   web draft request over MQ /studio
 *   crm studio events [--interval 30] [--once]            consume crm.studio (draft.started · data.received · draft.ready ·
 *                                                         draft.failed), send unconfirmed draft.request / draft.released again
 *   crm studio status [--limit 20]                        the web drafts the CRM requested (no MQ)
 *   crm version
 *
 * Database: CRM_DATABASE_URL (postgresql://...), or --pglite <dir> for a local
 * in-process database (development only; needs the dev dependencies).
 */
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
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
import { MessageRepository } from "./storage/messages.js";
import { InquiryParser } from "./parser/index.js";
import { MessageClassifier } from "./messages/log.js";
import { applyModel, exportForLabeling, importLabels, trainFromLog } from "./messages/dataset.js";
import { ConfigError, webhookConfigFromEnv, workerConfigFromEnv } from "./whatsapp/config.js";
import { startWebhookServer } from "./whatsapp/webhook-server.js";
import { runWorkerLoop, WhatsAppInbound } from "./whatsapp/inbound.js";
import { importChatExport, ImportError } from "./whatsapp/import-export.js";
import { parseEvalSet } from "./eval/grades.js";
import { runEvalSearch } from "./eval/harness.js";
import { formatEvalReport } from "./eval/report.js";
import { AaaNormBackend } from "./cloud/aaa-norm.js";
import { CloudBridge, parseApprovers, passLine, runCloudSyncLoop } from "./cloud/bridge.js";
import { InquiryExporter } from "./cloud/inquiries.js";
import { BUCKET_RE, GCE_METADATA_TOKEN_URL, GCS_API_BASE, GcsClient, metadataTokenProvider } from "./cloud/gcs.js";
import { KIT_VERSION } from "./version.js";
import { DEFAULT_WEB_SITE, WEB_SITE_RE, WebFunctionsClient } from "./web/client.js";
import { handoffLine, runWebPostsLoop, WebPostHandoff, webPostsConfigFromEnv } from "./web/handoff.js";
import { AAA_BASELINE } from "@crm/contracts";
import { mqBackendFromEnv } from "./cloud/mq-backend.js";
import { writeServiceStatus } from "./cloud/status-file.js";
import { AmqpSearchClient, amqpConnector, SEARCH_EXCHANGE } from "./mq/client.js";
import { runMqCheck } from "./mq/check.js";
import { RELEASE_ID_RE } from "./mq/release.js";
import { amqpSettingsFromEnv, describeAmqp, MqConfigError, mqTimeoutMs } from "./mq/settings.js";
import { runX5Check, X5_AUDIENCE, X5ConfigError, x5FromEnv } from "./x5/client.js";
import { ApproveClient } from "./studio/approve.js";
import { REASONS, draftRefText, photoPrefixInput, splitStockIds } from "./studio/contract.js";
import { DraftInputError, WebDraftFlow } from "./studio/flow.js";
import { eventHandler, runStudioLoop, studioClientFromEnv, studioLine, writeStudioStatus } from "./studio/service.js";
import { approveConfigFromEnv, STUDIO_OFF_TEXT, studioSendingEnabled } from "./studio/settings.js";
import type { StudioMqClient } from "./studio/client.js";
import { STATUS_TEXT } from "./admin/web-drafts.js";

const USAGE = `usage: crm [--pglite <dir>] <command> [options]

commands:
  migrate                         apply database migrations
  admin [--host H] [--port P]     관리 화면: offer markup, USD/EUR rates, search-score threshold, 발송 승인, 메시지 로그
                                  (loopback only, default 127.0.0.1:${DEFAULT_PORT})
  llm-pin [--env NAME] [--save]   print (and with --save store) the SHA-256 fingerprint of the company Claude key
  import-workspace <dir>          move a JSON workspace (data/sample layout) into PostgreSQL
  trial --data <dir> [--date D] [--host H] [--port P]
                                  시험 콘솔: METHOD 1-4 on AUTO AUCTION ANALYSIS encoder files
                                  (dashboard_<D>.json [+ lot_norm / nodes]); needs --pglite, sends nothing,
                                  default 127.0.0.1:${TRIAL_PORT}
  wa-webhook [--port P]           WhatsApp webhook, 127.0.0.1 only (default WA_WEBHOOK_PORT or 8790); env WA_APP_SECRET(_FILE),
                                  WA_APP_SECRET_PREVIOUS(_FILE), WA_WEBHOOK_VERIFY_TOKEN(_FILE), WA_WABA_ID, WA_PHONE_NUMBER_ID,
                                  WA_WEBHOOK_MAX_BYTES; database CRM_WA_INGEST_DATABASE_URL (else CRM_DATABASE_URL)
  wa-worker [--once] [--interval S]
                                  WhatsApp inbox → customers → message log → classification → inquiries (receives only;
                                  WA_SEND_ENABLED must stay false); --once for cron and tests
  messages import-export --file F --me NAME [--customer-phone N | --customer-id ID] [--utc-offset +09:00]
                                  a WhatsApp "Export chat" .txt into the message log (history: no inquiries, no window)
  messages export-for-labeling --out F [--limit N]
                                  unlabelled customer messages as PII-redacted JSONL (keep it out of the repository)
  messages import-labels --file F --source claude-session|manual [--by NAME]
  messages train [--apply]        learned classifier from the labelled messages (stored in the CRM DB); --apply re-labels
  eval-search --data D --set F [--date D] [--json] [--bootstrap B] [--seed S]
                                  search quality on a labelled set (JSONL: gold grades or a gold intent) through the trial
                                  world: nDCG · recall · MRR · wrong-model and empty rates · threshold sweep · paired
                                  consistency; aggregates only, no database (docs/search_quality_methodology.md)
  cloud-sync [--bucket B] [--interval S] [--once]
                                  bucket bridge for the Apps Script screen (CRM VM): requests/<id>.json (approve / reject
                                  a dispatch, relabel a message, set its state, test an inquiry; accounts in
                                  CRM_CLOUD_APPROVERS only) -> requests/<id>.done.json (+ state/tests/<id>.json), then
                                  state/summary|messages|approvals|inquiries.json (redacted text, last 4 digits only);
                                  bucket default CRM_BUCKET, every 30 s; token from the GCE metadata server; sends
                                  nothing. Searches (dry runs), first that answers: CRM_AMQP_URL + CRM_AMQP_CA = AUTO
                                  AUCTION ANALYSIS over RabbitMQ (X2 -> X3; CRM_MQ_TIMEOUT_SECONDS default 20,
                                  CRM_RELEASE_ID until AAA announces one, CRM_EMBEDDER_URL = embedder sidecar, else
                                  the stand-in T), CRM_AAA_NORM_BUCKET = AAA's norm/ day files (시험 대역 T), else none;
                                  CRM_X5_URL = X5 lot lookup (POST /x5/lots, Google ID token); CRM_MQ_STATUS_FILE =
                                  JSON status for g9crm status
  mq-check [--release R] [--lane interactive|batch] [--timeout S]
                                  one X2 -> X3 round trip over CRM_AMQP_URL: TLS + login, crm.search.reply (passive),
                                  a minimal X2 (random draw, k 1, no customer) -> "worker answered in N ms" / AAA
                                  error / no worker queue for the release / no answer in time; exit 0 when AAA answered
  x5-check [--release R] [lot_key ...]
                                  one X5 lookup over CRM_X5_URL with an ID token from the metadata server (audience
                                  g9-aaa-x5); without lot keys a probe key that AAA reports missing; exit 0 when AAA
                                  answered
  web-posts [--site S] [--interval S] [--once]
                                  web release hand-off (CRM VM): WhatsApp posts the G9 web platform released with its
                                  approval key (signed GET postOutbox, site default ${DEFAULT_WEB_SITE}) become dispatches
                                  waiting for approval, one per customer whose newest WhatsApp marketing consent is a
                                  grant (at most CRM_WEB_POSTS_MAX_RECIPIENTS, default 200); results go back as counts
                                  (signed POST postResult: accepted / skipped - never sent, there is no sender). Env
                                  CRM_WEB_FUNCTIONS_URL, CRM_WEBHOOK_SECRET(_FILE), CRM_WEB_POSTS_APPROVAL = crm (a person
                                  approves, default) | web-key (the web approval key approves, consent re-checked);
                                  every 60 s, --once for one pass
  studio request (--photo-prefix P | --stock-ids A,B) [--reason manual|stock|price|schedule] [--by NAME]
                                  웹 시안 요청 (PRD §3 D27): a crm_web_drafts row and draft.request on MQ /studio
                                  (CRM_STUDIO_AMQP_URL, else CRM_AMQP_URL with vhost /studio; CRM_AMQP_CA) - reference
                                  values only (photos/<day>/<house_round>/ or VIS; a leading gs:// or g9-g9auto-data/
                                  is dropped, a missing final / added); K Car · 오토벨 folders only, KOLON refused; exit 1
                                  when the broker did not confirm (g9-crm-studio sends it again); CRM_STUDIO_ENABLED=0
                                  switches the CRM's sending on /studio off (here and on the admin screen)
  studio events [--interval S] [--once]
                                  consume crm.studio (draft.started · data.received · draft.ready · draft.failed) into
                                  crm_web_drafts, send unconfirmed draft.request / draft.released again every 30 s;
                                  CRM_STUDIO_STATUS_FILE = JSON status for g9crm status. Approving is on the admin screen
                                  only (the key goes once to crmApproveDraft over signed HTTPS, never on MQ)
  studio status [--limit N]       the requested web drafts, newest first (status, reason, reference, counts, addresses)
  version                         print the kit version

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
      once: { type: "boolean", default: false },
      interval: { type: "string" },
      file: { type: "string" },
      me: { type: "string" },
      "customer-phone": { type: "string" },
      "customer-id": { type: "string" },
      "utc-offset": { type: "string" },
      out: { type: "string" },
      source: { type: "string" },
      by: { type: "string" },
      apply: { type: "boolean", default: false },
      limit: { type: "string" },
      set: { type: "string" },
      json: { type: "boolean", default: false },
      bootstrap: { type: "string" },
      seed: { type: "string" },
      bucket: { type: "string" },
      site: { type: "string" },
      release: { type: "string" },
      lane: { type: "string" },
      timeout: { type: "string" },
      "photo-prefix": { type: "string" },
      "stock-ids": { type: "string" },
      reason: { type: "string" },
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
        const drafts = adminDraftFlow(db, env);
        const server = await startAdminServer(new SettingsStore(db, location), {
          host: values.host,
          port,
          approvals: new DispatchApprovals(repo),
          activeFingerprint: () => repo.latestEmbedderFingerprint(),
          messages: new MessageRepository(db),
          webDrafts: drafts.flow,
        });
        console.log(`관리 화면: http://${shown(server, values.host, port)}  (웹 시안: ${drafts.note} · Ctrl+C to stop)`);
        await untilStopped(server);
        await drafts.client?.close();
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
      case "wa-webhook": {
        const cfg = webhookConfigFromEnv(env);
        const port = values.port === undefined ? cfg.port : Number(values.port);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`invalid --port ${values.port}`);
        // the ingest role may only insert into crm_wa_inbox: migrations run elsewhere (crm migrate), except on a local PGlite
        let db: Db;
        if (values.pglite) {
          db = await openPglite(values.pglite);
          await migrate(db);
        } else {
          const url = env.CRM_WA_INGEST_DATABASE_URL ?? env.CRM_DATABASE_URL;
          if (!url) throw new UsageError("CRM_WA_INGEST_DATABASE_URL (or CRM_DATABASE_URL) is not set (or pass --pglite <dir>)");
          db = pgDb(url, { max: 4 });
        }
        const server = await startWebhookServer(cfg, new MessageRepository(db), { host: values.host, port });
        console.log(`WhatsApp webhook: http://${shown(server, values.host, port)}/webhooks/whatsapp  (behind the TLS proxy; Ctrl+C to stop)`);
        await untilStopped(server);
        await db.close();
        return 0;
      }
      case "wa-worker": {
        const wcfg = workerConfigFromEnv(env);
        const interval = Number(values.interval ?? 5);
        if (!Number.isFinite(interval) || interval < 1 || interval > 3600) throw new UsageError(`invalid --interval ${values.interval}`);
        const { db, location } = await openDb(values.pglite, env);
        try {
          await migrate(db);
          const cfg = await new SettingsStore(db, location).loadConfig();
          const parser = new InquiryParser({ useLlm: cfg.use_llm, model: cfg.llm_model, apiKeySha256: cfg.llm_api_key_sha256, apiKeyEnv: cfg.llm_api_key_env });
          const inbound = new WhatsAppInbound(db, { parser });
          if (values.once) {
            const report = await inbound.runOnce();
            const purged = await inbound.messages.purgeInbox(wcfg.retentionDays);
            const expiredParked = await inbound.messages.expireParkedInbox(wcfg.retentionDays);
            console.log(JSON.stringify({ ...report, purged, expired_parked: expiredParked }));
            return report.failed_rows ? 1 : 0;
          }
          const stop = new AbortController();
          process.once("SIGINT", () => stop.abort());
          process.once("SIGTERM", () => stop.abort());
          console.log(`wa-worker: every ${interval} s, receive only (Ctrl+C to stop)`);
          await runWorkerLoop(inbound, { intervalSeconds: interval, retentionDays: wcfg.retentionDays, signal: stop.signal });
          return 0;
        } finally {
          await db.close();
        }
      }
      case "messages":
        return await messagesCommand(rest[0], values, env);
      case "eval-search":
        return await evalSearchCommand(values);
      case "cloud-sync":
        return await cloudSyncCommand(values, env);
      case "web-posts":
        return await webPostsCommand(values, env);
      case "mq-check":
        return await mqCheckCommand(values, env);
      case "x5-check":
        return await x5CheckCommand(values, rest, env);
      case "studio":
        return await studioCommand(rest[0], values, env);

      case "version":
        console.log(KIT_VERSION);
        return 0;
      default:
        throw new UsageError(`unknown command ${JSON.stringify(command)}`);
    }
  } catch (err) {
    if (err instanceof ConfigError || err instanceof ImportError || err instanceof MqConfigError || err instanceof X5ConfigError || err instanceof DraftInputError) {
      console.error(`crm: ${err.message}`);
      return 2;
    }
    if (err instanceof UsageError) {
      console.error(`crm: ${err.message}\n\n${USAGE}`);
      return 2;
    }
    console.error(`crm: ${(err as Error).message}`);
    return 1;
  }
}

interface MessagesArgs {
  pglite?: string;
  file?: string;
  me?: string;
  "customer-phone"?: string;
  "customer-id"?: string;
  "utc-offset"?: string;
  out?: string;
  source?: string;
  by?: string;
  apply?: boolean;
  limit?: string;
}

/** `crm messages <sub>`: chat-export import and the labelled dataset. Output is counts and ids only. */
async function messagesCommand(sub: string | undefined, values: MessagesArgs, env: NodeJS.ProcessEnv): Promise<number> {
  const subs = ["import-export", "export-for-labeling", "import-labels", "train"];
  if (!sub || !subs.includes(sub)) throw new UsageError(`messages needs one of: ${subs.join(", ")}`);
  if (sub === "import-export" && (!values.file || !values.me)) throw new UsageError("messages import-export needs --file <txt> and --me <G9 display name>");
  if (sub === "export-for-labeling" && !values.out) throw new UsageError("messages export-for-labeling needs --out <jsonl>");
  if (sub === "import-labels" && (!values.file || (values.source !== "claude-session" && values.source !== "manual"))) {
    throw new UsageError("messages import-labels needs --file <jsonl> and --source claude-session|manual");
  }
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new UsageError(`invalid --limit ${values.limit}`);
  const { db } = await openDb(values.pglite, env);
  try {
    await migrate(db);
    const repo = new MessageRepository(db);
    switch (sub) {
      case "import-export": {
        const report = await importChatExport(db, readFileSync(values.file!, "utf8"), {
          me: values.me!,
          customerPhone: values["customer-phone"] ?? null,
          customerId: values["customer-id"] ?? null,
          ...(values["utc-offset"] ? { utcOffset: values["utc-offset"] } : {}),
        });
        console.log(JSON.stringify(report));
        return 0;
      }
      case "export-for-labeling": {
        const rows = await exportForLabeling(repo, limit === undefined ? {} : { limit });
        writeFileSync(values.out!, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""), { mode: 0o600 });
        console.log(JSON.stringify({ written: rows.length, out: values.out }));
        return 0;
      }
      case "import-labels": {
        const source = values.source as "claude-session" | "manual";
        const report = await importLabels(repo, readFileSync(values.file!, "utf8"), source, values.by ?? source);
        console.log(JSON.stringify(report));
        return report.invalid || report.unknown_id ? 1 : 0;
      }
      default: {
        const t = await trainFromLog(repo, { by: values.by ?? "crm messages train" });
        const applied = values.apply ? await applyModel(repo, new MessageClassifier(repo)) : null;
        console.log(JSON.stringify({ version: t.version, examples: t.examples, customers: t.customers, vocabulary: t.vocabulary, labels: t.labels, ...(applied ? { applied } : {}) }));
        return 0;
      }
    }
  } finally {
    await db.close();
  }
}

/** `crm eval-search`: a labelled set through the trial world; prints the report (text, or JSON with --json). */
async function evalSearchCommand(values: { data?: string; set?: string; date?: string; json?: boolean; bootstrap?: string; seed?: string }): Promise<number> {
  if (!values.data || !values.set) throw new UsageError("eval-search needs --data <folder with dashboard_<date>.json> and --set <jsonl>");
  if (values.date && !/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new UsageError(`invalid --date ${values.date}`);
  const resamples = values.bootstrap === undefined ? 2000 : Number(values.bootstrap);
  if (!Number.isInteger(resamples) || resamples < 0 || resamples > 100_000) throw new UsageError(`invalid --bootstrap ${values.bootstrap}`);
  const seed = values.seed === undefined ? 1 : Number(values.seed);
  if (!Number.isInteger(seed)) throw new UsageError(`invalid --seed ${values.seed}`);
  const { lines, errors } = parseEvalSet(readFileSync(values.set, "utf8"));
  if (errors.length || !lines.length) {
    for (const e of errors.slice(0, 20)) console.error(`crm: ${values.set}:${e.line}: ${e.message}`);
    if (errors.length > 20) console.error(`crm: … ${errors.length - 20} more`);
    if (!lines.length && !errors.length) console.error(`crm: ${values.set}: no inquiries`);
    return 2;
  }
  const world = await openTrialWorld(values.data, values.date);
  const report = await runEvalSearch(world, lines, { bootstrap: { resamples, seed } });
  console.log(values.json ? JSON.stringify(report, null, 2) : formatEvalReport(report));
  return 0;
}

/**
 * `crm cloud-sync`: the bucket bridge loop (or one pass with --once). CRM_GCS_API_BASE / CRM_GCE_METADATA_URL point it
 * at local mocks in tests; only https or a loopback http address is accepted.
 */
async function cloudSyncCommand(values: { pglite?: string; bucket?: string; interval?: string; once?: boolean }, env: NodeJS.ProcessEnv): Promise<number> {
  const bucket = values.bucket ?? env.CRM_BUCKET ?? "";
  if (!bucket) throw new UsageError("cloud-sync needs --bucket <name> or CRM_BUCKET");
  if (!BUCKET_RE.test(bucket)) throw new UsageError(`invalid bucket name ${JSON.stringify(bucket)}`);
  const interval = Number(values.interval ?? 30);
  if (!Number.isFinite(interval) || interval < 5 || interval > 3600) throw new UsageError(`invalid --interval ${values.interval} (5-3600 s)`);
  const apiBase = endpoint(env.CRM_GCS_API_BASE, GCS_API_BASE, "CRM_GCS_API_BASE");
  const tokenUrl = endpoint(env.CRM_GCE_METADATA_URL, GCE_METADATA_TOKEN_URL, "CRM_GCE_METADATA_URL");
  const approvers = parseApprovers(env.CRM_CLOUD_APPROVERS);
  if (!approvers.length) console.error("crm: CRM_CLOUD_APPROVERS is empty - every request from the Apps Script screen is refused");
  const aaaBucket = (env.CRM_AAA_NORM_BUCKET ?? "").trim();
  if (aaaBucket && !BUCKET_RE.test(aaaBucket)) throw new UsageError(`invalid CRM_AAA_NORM_BUCKET ${JSON.stringify(aaaBucket)}`);
  if (aaaBucket && aaaBucket === bucket) throw new UsageError("CRM_AAA_NORM_BUCKET must be the AUTO AUCTION ANALYSIS bucket, not the CRM bucket");
  const tokens = metadataTokenProvider({ url: tokenUrl });
  const store = new GcsClient({ bucket, apiBase, tokens });
  const aaa = aaaBucket ? new AaaNormBackend({ bucket: aaaBucket, store: new GcsClient({ bucket: aaaBucket, apiBase, tokens }) }) : null;
  const x5 = x5FromEnv(env);
  // a one-off pass must not share crm.search.reply with the running g9-crm-sync (each would take the other's replies)
  const live = mqBackendFromEnv(env, { lots: x5?.source ?? null, privateReply: !!values.once });
  const statusFile = (env.CRM_MQ_STATUS_FILE ?? "").trim();
  const writeStatus = () => {
    if (statusFile) writeServiceStatus(statusFile, { mq: live ? live.backend.status() : null, x5: x5 ? { url: x5.url, last_ok_at: x5.source.lastOkAt, last_error: x5.source.lastError } : null, aaa_norm: aaaBucket || null });
  };
  const { db } = await openDb(values.pglite, env);
  let ticker: NodeJS.Timeout | undefined;
  try {
    await migrate(db);
    const bridge = new CloudBridge(db, { store, approvers, inquiries: new InquiryExporter({ aaa, mq: live?.backend ?? null }) });
    const passLog = (line: string) => console.log(live ? `${line} mq=${live.client.status().state}` : line);
    if (live) {
      // the first pass waits up to 5 s for the connection; after that it reconnects in the background
      live.client.start();
      await live.client.connect().catch(() => {});
    }
    writeStatus();
    if (values.once) {
      const report = await bridge.runOnce();
      passLog(passLine(report));
      writeStatus();
      return report.deferred ? 1 : 0;
    }
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    ticker = setInterval(writeStatus, 10_000);
    ticker.unref();
    const searchLine = [live ? `MQ ${live.target}` : null, aaa ? `gs://${aaaBucket}/norm/ (시험 대역${live ? ", 대신" : ""})` : null].filter(Boolean).join(" → ") || "연결 전";
    console.log(`cloud-sync: gs://${bucket} every ${interval} s, approvers ${approvers.length}, AAA ${searchLine}, X5 ${x5 ? x5.url : "꺼짐"} (Ctrl+C to stop)`);
    await runCloudSyncLoop(bridge, { intervalSeconds: interval, signal: stop.signal, log: passLog });
    return 0;
  } finally {
    clearInterval(ticker);
    await live?.client.close();
    await db.close();
  }
}

/**
 * `crm web-posts`: the web release hand-off loop (or one pass with --once). Settings from the environment
 * (webPostsConfigFromEnv - a missing one stops with its name); the secret is never printed. --once exits 1 when the
 * outbox could not be read or a result did not reach the web (both are tried again on the next pass).
 */
async function webPostsCommand(values: { pglite?: string; site?: string; interval?: string; once?: boolean }, env: NodeJS.ProcessEnv): Promise<number> {
  const site = values.site ?? DEFAULT_WEB_SITE;
  if (!WEB_SITE_RE.test(site)) throw new UsageError(`invalid --site ${JSON.stringify(site)}`);
  const interval = Number(values.interval ?? 60);
  if (!Number.isFinite(interval) || interval < 5 || interval > 3600) throw new UsageError(`invalid --interval ${values.interval} (5-3600 s)`);
  const cfg = webPostsConfigFromEnv(env);
  const client = new WebFunctionsClient({ baseUrl: cfg.baseUrl, secret: cfg.secret });
  const { db } = await openDb(values.pglite, env);
  try {
    await migrate(db);
    const handoff = new WebPostHandoff(db, { client, siteId: site, approval: cfg.approval, maxRecipients: cfg.maxRecipients });
    if (values.once) {
      const report = await handoff.runOnce();
      console.log(handoffLine(report));
      return report.outbox_error || report.report_errors ? 1 : 0;
    }
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    console.log(`web-posts: ${new URL(cfg.baseUrl).host} site ${site} every ${interval} s, approval ${cfg.approval}, at most ${cfg.maxRecipients} recipients a post, no sender - nothing is sent (Ctrl+C to stop)`);
    await runWebPostsLoop(handoff, { intervalSeconds: interval, signal: stop.signal });
    return 0;
  } finally {
    await db.close();
  }
}

/** `crm mq-check`: connect with CRM_AMQP_URL, one minimal X2, report what came back (Korean). Exit 0 when AAA answered. */
async function mqCheckCommand(values: { release?: string; lane?: string; timeout?: string }, env: NodeJS.ProcessEnv): Promise<number> {
  const lane = values.lane ?? "interactive";
  if (lane !== "interactive" && lane !== "batch") throw new UsageError(`invalid --lane ${values.lane} (interactive | batch)`);
  const timeoutEnv = values.timeout === undefined ? env : { ...env, CRM_MQ_TIMEOUT_SECONDS: values.timeout };
  const release = (values.release ?? env.CRM_RELEASE_ID ?? "").trim() || AAA_BASELINE.release_id;
  if (!RELEASE_ID_RE.test(release)) throw new UsageError(`invalid --release ${JSON.stringify(release)}`);
  const settings = amqpSettingsFromEnv(env);
  if (!settings) {
    console.error("crm: CRM_AMQP_URL 이 없습니다 — MQ 접속 정보가 아직 CRM VM 에 없습니다 (Cloud Shell 에서 bootstrap.sh 를 다시 실행하면 옮겨짐)");
    return 2;
  }
  // its own exclusive reply queue: g9-crm-sync is consuming crm.search.reply at the same time
  const client = new AmqpSearchClient({ connector: amqpConnector(settings), target: describeAmqp(settings), timeoutMs: mqTimeoutMs(timeoutEnv), reconnect: false, privateReply: true, log: () => {} });
  try {
    console.log(`MQ ${describeAmqp(settings)} · release ${release} · ${lane}`);
    const r = await runMqCheck(client, { release, lane });
    if (r.outcome !== "connect_failed") console.log(`연결됨 (TLS · 로그인 · 응답 큐 ${client.replyQueue}) → ${SEARCH_EXCHANGE} / ${r.routing_key} → ${r.queue}`);
    console.log(r.message);
    return r.outcome === "answered" || r.outcome === "aaa_error" ? 0 : 1;
  } finally {
    await client.close();
  }
}

/** `crm x5-check`: one POST /x5/lots with an ID token; counts and the key · year · maker · model of found lots only. */
async function x5CheckCommand(values: { release?: string }, keys: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const x5 = x5FromEnv(env);
  if (!x5) {
    console.error("crm: CRM_X5_URL 이 없습니다 — X5 가 꺼져 있습니다 (Cloud Shell 에서 AAA_VM=g9-collector 를 붙여 bootstrap.sh 를 다시 실행)");
    return 2;
  }
  const release = (values.release ?? env.CRM_RELEASE_ID ?? "").trim() || AAA_BASELINE.release_id;
  console.log(`X5 ${x5.source.url} · release ${release} · ID 토큰 대상 ${X5_AUDIENCE}`);
  const r = await runX5Check(x5.source, { release, keys });
  for (const line of r.lines) console.log(line);
  return r.ok ? 0 : 1;
}

/**
 * The admin screen's 웹 시안 page: a publish-only /studio client (connecting in the background) and the crmApproveDraft
 * client, each only when its settings are there. A bad setting is reported and leaves that half off - the rest of the
 * admin screen still starts.
 */
function adminDraftFlow(db: Db, env: NodeJS.ProcessEnv): { flow: WebDraftFlow; client: StudioMqClient | null; note: string } {
  let client: StudioMqClient | null = null;
  let approver: ApproveClient | null = null;
  const notes: string[] = [];
  const sending = studioSendingEnabled(env);
  try {
    const s = sending ? studioClientFromEnv(env) : null;
    if (!sending) notes.push("요청 꺼짐(CRM_STUDIO_ENABLED=0)");
    else if (s) {
      client = s.client;
      client.start();
      notes.push(`요청 ${s.target}`);
    } else notes.push("요청 꺼짐(MQ 접속 정보 없음)");
  } catch (err) {
    notes.push(`요청 꺼짐(${(err as Error).message})`);
  }
  try {
    const cfg = approveConfigFromEnv(env);
    if (cfg) {
      approver = new ApproveClient(cfg);
      notes.push(`승인 ${new URL(cfg.baseUrl).host}`);
    } else notes.push("승인 꺼짐(웹 함수 주소 · CRM_WEBHOOK_SECRET 없음)");
  } catch (err) {
    notes.push(`승인 꺼짐(${(err as Error).message})`);
  }
  return { flow: new WebDraftFlow(db, { publisher: client, publisherOff: sending ? null : STUDIO_OFF_TEXT, approver }), client, note: notes.join(" · ") };
}

interface StudioArgs {
  pglite?: string;
  "photo-prefix"?: string;
  "stock-ids"?: string;
  reason?: string;
  by?: string;
  interval?: string;
  once?: boolean;
  limit?: string;
}

/** `crm studio request | events | status` (PRD §3 D27). Output: request ids, statuses, references and counts - no secret. */
async function studioCommand(sub: string | undefined, values: StudioArgs, env: NodeJS.ProcessEnv): Promise<number> {
  const subs = ["request", "events", "status"];
  if (!sub || !subs.includes(sub)) throw new UsageError(`studio needs one of: ${subs.join(", ")}`);
  if (sub === "status") {
    const limit = values.limit === undefined ? 20 : Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new UsageError(`invalid --limit ${values.limit}`);
    const { db } = await openDb(values.pglite, env);
    try {
      await migrate(db);
      const flow = new WebDraftFlow(db, { publisher: null, approver: null });
      const counts = await flow.drafts.statusCounts();
      console.log(`웹 시안: ${Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(" · ") || "없음"}`);
      for (const d of await flow.drafts.list(limit)) {
        const where = d.status === "released" ? ` · 운영 ${d.live_url}` : d.preview_url ? ` · 미리보기 ${d.preview_url}` : "";
        const why = d.status === "failed" ? ` · ${d.failure_stage}/${d.failure_code}` : d.approve_error ? ` · 승인 ${d.approve_error}` : "";
        // a row STUDIO has answered was received, confirmed or not
        const sent = d.request_sent_at || d.status !== "requested" ? "" : " · MQ 아직 안 보냄";
        console.log(`${d.created_at.slice(0, 16)}Z ${d.request_id} ${d.status} (${STATUS_TEXT[d.status]}) · ${d.reason} · ${draftRefText(d.ref)}${why}${where}${sent}`);
      }
      return 0;
    } finally {
      await db.close();
    }
  }
  if (sub === "request") {
    const prefix = values["photo-prefix"];
    const ids = values["stock-ids"];
    if ((prefix === undefined) === (ids === undefined)) throw new UsageError("studio request needs --photo-prefix <photos/<day>/<house_round>/> or --stock-ids <VIS,VIS,...> (one of them)");
    const reason = values.reason ?? "manual";
    if (!(REASONS as readonly string[]).includes(reason)) throw new UsageError(`invalid --reason ${reason} (${REASONS.join(" | ")})`);
    if (!studioSendingEnabled(env)) {
      console.error(`crm: ${STUDIO_OFF_TEXT}`);
      return 2;
    }
    const s = studioClientFromEnv(env, { reconnect: false, log: () => {} });
    if (!s) {
      console.error("crm: MQ 접속 정보(CRM_STUDIO_AMQP_URL 또는 CRM_AMQP_URL)가 없습니다 — Cloud Shell 에서 bootstrap.sh 를 다시 실행하면 옮겨짐");
      return 2;
    }
    const { db } = await openDb(values.pglite, env);
    try {
      await migrate(db);
      const flow = new WebDraftFlow(db, { publisher: s.client, approver: null, log: () => {} });
      const r = await flow.request({ reason, ref: prefix !== undefined ? { photoPrefix: photoPrefixInput(prefix) } : { stockIds: splitStockIds(ids!) }, requestedBy: values.by ?? "crm studio request" });
      if (r.sent) console.log(`요청 ${r.row.request_id} · ${draftRefText(r.row.ref)} · ${reason} → draft.request 보냄 (${s.target})`);
      else console.log(`요청 ${r.row.request_id} · ${draftRefText(r.row.ref)} 기록함 — MQ 로 보내지 못함: ${r.error} (g9-crm-studio 가 다시 보냄)`);
      return r.sent ? 0 : 1;
    } finally {
      await s.client.close();
      await db.close();
    }
  }
  // events
  const interval = Number(values.interval ?? 30);
  if (!Number.isFinite(interval) || interval < 5 || interval > 3600) throw new UsageError(`invalid --interval ${values.interval} (5-3600 s)`);
  const { db } = await openDb(values.pglite, env);
  let client: StudioMqClient | null = null;
  try {
    await migrate(db);
    let flow: WebDraftFlow | null = null;
    const s = studioClientFromEnv(env, { onEvent: (e) => eventHandler(flow!)(e), ...(values.once ? { reconnect: false } : {}) });
    if (!s) {
      console.error("crm: MQ 접속 정보(CRM_STUDIO_AMQP_URL 또는 CRM_AMQP_URL)가 없습니다 — Cloud Shell 에서 bootstrap.sh 를 다시 실행하면 옮겨짐");
      return 2;
    }
    client = s.client;
    flow = new WebDraftFlow(db, { publisher: client, approver: null });
    const statusFile = (env.CRM_STUDIO_STATUS_FILE ?? "").trim();
    if (values.once) {
      try {
        await client.connect();
      } catch (err) {
        console.error(`crm: ${(err as Error).message}`);
        writeStudioStatus(statusFile, client.status(), await flow.drafts.statusCounts(), null);
        return 1;
      }
      const resent = await flow.resendUnsent();
      // what is already waiting in crm.studio: until a quiet half second (at most 5 s)
      let seen = -1;
      for (let i = 0; i < 50 && seen !== client.status().received; i++) {
        seen = client.status().received;
        await new Promise((r) => setTimeout(r, 500));
      }
      const counts = await flow.drafts.statusCounts();
      console.log(studioLine(client.status(), counts, resent));
      writeStudioStatus(statusFile, client.status(), counts, resent);
      return resent.errors ? 1 : 0;
    }
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    client.start();
    console.log(`studio events: ${s.target} · crm.studio → crm_web_drafts · resend every ${interval} s (Ctrl+C to stop)`);
    await runStudioLoop(flow, client, { intervalSeconds: interval, signal: stop.signal, statusFile });
    return 0;
  } finally {
    await client?.close();
    await db.close();
  }
}

/** An endpoint override: https anywhere, http only on a loopback address (test mocks). */
function endpoint(value: string | undefined, fallback: string, name: string): string {
  if (!value) return fallback;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new UsageError(`${name} is not a URL`);
  }
  const loopback = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new UsageError(`${name} must be https (or http on 127.0.0.1)`);
  return value;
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
