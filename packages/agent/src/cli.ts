#!/usr/bin/env node
/**
 * crm - CRM agent command line (TypeScript).
 *
 *   crm migrate
 *   crm admin [--host 127.0.0.1] [--port 8765]
 *   crm llm-pin [--env ANTHROPIC_API_KEY] [--save]
 *   crm import-workspace <dir>
 *   crm --pglite <dir> trial --data <dir> [--date YYYY-MM-DD] [--port 8766]
 *   crm wa-webhook [--port 8790]                       WhatsApp webhook (127.0.0.1 behind the proxy)
 *   crm wa-worker [--once] [--interval 5]               inbox → customers → message log → inquiries
 *   crm tg-webhook [--port 8793]                       Telegram webhook (127.0.0.1 behind the proxy; no bot token)
 *   crm kakao-webhook [--port 8795]                    KakaoTalk webhook (127.0.0.1 behind the proxy; receive only, no API key)
 *   crm tg-worker [--once] [--interval 5]               Telegram inbox → business accounts → customers → message log → inquiries
 *   crm tg-botinfo | tg-setwebhook [--force] [--previous-url URL] | tg-unsetwebhook | tg-status [--remote] [--brief] |
 *       tg-allow --user ID | tg-deny --user ID | tg-media-retry
 *   crm tg-user-login --result-fd 3 | tg-user-logout | tg-user-whoami   the company Telegram account's session (MTProto)
 *   crm tg-user [--once] [--interval 5]                  that session: contacts → buyers, approved Telegram sends, status
 *   crm tg-user-status [--brief] | tg-contacts-sync      its status / ask it to read the contacts now (database only)
 *   crm messages import-export --file <txt> --me <name> [--customer-phone +…] [--customer-id C…] [--utc-offset +09:00]
 *   crm messages export-for-labeling --out <jsonl> [--limit N]
 *   crm messages import-labels --file <jsonl> --source claude-session|manual [--by <name>]
 *   crm messages train [--apply]
 *   crm eval-search --data <dir> --set <jsonl> [--date YYYY-MM-DD] [--json] [--bootstrap 2000] [--seed 1]
 *   crm cloud-sync [--bucket B] [--interval 30] [--once]   bucket bridge for the Apps Script screen (CRM VM);
 *                                                         CRM_AMQP_URL = live AAA search over RabbitMQ (X2 → X3),
 *                                                         CRM_AAA_NORM_BUCKET = AAA's norm/ export (시험 대역, fallback),
 *                                                         CRM_X5_URL = X5 lot lookup over the VPC
 *                                                         --web 8794 / CRM_WEB_PORT + CRM_WEB_PROJECT = the dedicated
 *                                                         screen's web API (Firebase ID tokens; kit 0.12.7)
 *   crm web-users list | add <email> <approver|staff|viewer> | off <email>   the dedicated screen's accounts
 *   crm mq-check [--release R] [--lane interactive|batch] [--timeout S]   one X2 → X3 round trip
 *   crm x5-check [--release R] [lot_key …]              one X5 lookup (ID token from the metadata server)
 *   crm wa-connect --result-fd 3 [--port 8792]          WhatsApp coexistence: the one-time Embedded Signup page + code exchange
 *   crm wa-subscribe | wa-sync [--type …] | wa-status [--remote] [--brief]
 *   crm privacy-page --company NAME --contact EMAIL     the /privacy page (HTML on stdout)
 *   crm erp feed|ack|link|unlink|status                 ERP access point: deal-change feed (docs/ERP_INTERFACE.md)
 *   crm erp-drive check --folder <ID|URL> | erp-drive account | erp-import [--file F] [--force] |
 *       erp-buyers-status [--brief]                     the ERP day-close ledger from Google Drive (read-only buyer mirror)
 *   crm web-posts [--site g9-promo] [--interval 60] [--once]  web release hand-off: WhatsApp posts of the G9 web platform
 *                                                         -> CRM send gate (CRM_WEB_FUNCTIONS_URL, CRM_WEBHOOK_SECRET(_FILE))
 *   crm studio request (--photo-prefix P | --stock-ids a,b) [--reason manual] [--by NAME]   web draft request over MQ /studio
 *   crm studio events [--interval 30] [--once]            consume crm.studio (draft.started · data.received · draft.ready ·
 *                                                         draft.failed · photos.ready), send unconfirmed draft.request /
 *                                                         draft.released again, drop photo info rows after 24 h; kit
 *                                                         0.12.11: approve the dedicated address's requests with the
 *                                                         VM's STUDIO 승인키 (studio/vm-key.ts)
 *   crm studio status [--limit 20]                        the web drafts the CRM requested (no MQ)
 *   crm templates seed | list [--all] [--brief] | approve <T01|all> --by NAME | retire <Txx> --by NAME
 *                                                         boilerplate types (정형 문구, kit 0.12.0): seed v1, list, approve
 *   crm stages run [--interval 20] [--once] | backfill [--days 90] [--limit N] [--dry-run] [--by NAME] |
 *       cancel <batch_id> | export --out <jsonl> [--days 365] [--manual-only] | status [--brief]
 *                                                         message stages (kit 0.12.6): Claude reads each message's deal stage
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
import { preferIpv4Connections } from "./net-defaults.js";
import { describeDatabase, openPglite, pgDb, type Db } from "./storage/db.js";
import { importWorkspace } from "./storage/import-workspace.js";
import { migrate, renameLegacyMigrations } from "./storage/migrations.js";
import { SettingsStore } from "./storage/settings.js";
import { TrialConsole } from "./trial/console.js";
import { startTrialServer, TRIAL_PORT } from "./trial/server.js";
import { openTrialWorld } from "./trial/world.js";
import { CRMAgent } from "./v6/agent.js";
import { DispatchApprovals, telegramSendFromEnv } from "./v6/approvals.js";
import { CrmRepository } from "./storage/repository.js";
import { MessageRepository } from "./storage/messages.js";
import { InquiryParser } from "./parser/index.js";
import { MessageClassifier } from "./messages/log.js";
import { applyModel, exportForLabeling, importLabels, trainFromLog } from "./messages/dataset.js";
import { ConfigError, describeAccount, describeWebhookMode, webhookConfigFromEnv, workerConfigFromEnv } from "./whatsapp/config.js";
import { startWebhookServer } from "./whatsapp/webhook-server.js";
import { sendDelayFromEnv, TG_WEBHOOK_PATH, tgWebhookConfigFromEnv, tgWebhookUrlFromEnv, tgWorkerConfigFromEnv } from "./telegram/config.js";
import { startTgWebhookServer } from "./telegram/webhook-server.js";
import { KAKAO_WEBHOOK_PATH, kakaoWebhookConfigFromEnv } from "./kakao/config.js";
import { startKakaoWebhookServer } from "./kakao/webhook-server.js";
import { KakaoRepository } from "./storage/kakao.js";
import { TelegramRepository } from "./storage/telegram.js";
import { TgBotApi } from "./telegram/bot-api.js";
import { runTgWorkerLoop, TelegramInbound, tgHousekeeping } from "./telegram/inbound.js";
import { buildTgStatus, TgRemoteStatus, tgStatusFileToRead, writeTgStatusFile } from "./telegram/status.js";
import { tgCommand, type TgCommand } from "./telegram/cli.js";
import { tgUserCommand, type TgUserCommand } from "./telegram/user/cli.js";
import { runWorkerLoop, WhatsAppInbound } from "./whatsapp/inbound.js";
import { importChatExport, ImportError } from "./whatsapp/import-export.js";
import { parseEvalSet } from "./eval/grades.js";
import { runEvalSearch } from "./eval/harness.js";
import { formatEvalReport } from "./eval/report.js";
import { AaaNormBackend } from "./cloud/aaa-norm.js";
import { autoLinkFromEnv, autoSearchFromEnv, CloudBridge, parseApprovers, passLine, runCloudSyncLoop, SyncWake } from "./cloud/bridge.js";
import { reauthMinutesFromEnv, startWebApi, StateMirror } from "./cloud/web-api.js";
import { FIREBASE_JWKS_URL, FirebaseTokenVerifier, JwksCache, PROJECT_ID_RE } from "./cloud/web-auth.js";
import { normalizeWebEmail, WEB_ROLE_NAME, WEB_ROLES, WebUserRepository, type WebRole } from "./storage/web-users.js";
import { relinkBuyers } from "./buyers/link.js";
import { erpAutoStageFromEnv } from "./erp/deal-stages.js";
import { erpDriveSyncFromEnv, type ErpDriveSync } from "./erp/sync.js";
import { InquiryExporter } from "./cloud/inquiries.js";
import { BUCKET_RE, GCE_METADATA_TOKEN_URL, GCS_API_BASE, GcsClient, metadataTokenProvider } from "./cloud/gcs.js";
import { KIT_VERSION } from "./version.js";
import { DEFAULT_WEB_SITE, WEB_SITE_RE, WebFunctionsClient } from "./web/client.js";
import { handoffLine, runWebPostsLoop, WebPostHandoff, webPostsConfigFromEnv } from "./web/handoff.js";
import { AAA_BASELINE } from "@crm/contracts";
import { mqBackendFromEnv } from "./cloud/mq-backend.js";
import { writeServiceStatus, type ServiceStatus } from "./cloud/status-file.js";
import { AmqpSearchClient, amqpConnector, SEARCH_EXCHANGE } from "./mq/client.js";
import { runMqCheck } from "./mq/check.js";
import { RELEASE_ID_RE } from "./mq/release.js";
import { amqpSettingsFromEnv, describeAmqp, MqConfigError, mqTimeoutMs } from "./mq/settings.js";
import { runX5Check, X5_AUDIENCE, X5ConfigError, x5FromEnv } from "./x5/client.js";
import { runThumbLoop, ThumbFetcher, THUMBS_OFF } from "./cloud/thumbs.js";
import { waCommand, type WaCommand } from "./whatsapp/cli.js";
import { erpCommand, ErpError } from "./erp/cli.js";
import { erpDriveCommand, type ErpDriveCommand } from "./erp/drive-cli.js";
import { ApproveClient } from "./studio/approve.js";
import { REASONS, draftRefText, photoPrefixInput, splitStockIds } from "./studio/contract.js";
import { DraftInputError, WebDraftFlow } from "./studio/flow.js";
import { crmMarkLedgerFromEnv, crmSegmentLedgerFromEnv, type NatsTlsLedgerFabric } from "./studio/nats-fabric.js";
import { pageRemovalFromEnv } from "./studio/remove-page.js";
import { eventHandler, marksPass, runStudioLoop, studioClientFromEnv, studioLine, writeStudioStatus } from "./studio/service.js";
import { approveConfigFromEnv, STUDIO_OFF_TEXT, studioCustomerPagesFromEnv, studioSendingEnabled } from "./studio/settings.js";
import { runStudioApprovals, StudioApprovals, studioKeyFromEnv, studioKeyLabel } from "./studio/vm-key.js";
import type { StudioMqClient } from "./studio/client.js";
import { STATUS_TEXT } from "./admin/web-drafts.js";
import { TemplateError, templatesCommand } from "./messages/templates.js";
import { StagesUsageError, stagesCommand } from "./messages/stages-cli.js";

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
                                  WA_APP_SECRET_PREVIOUS(_FILE), WA_WEBHOOK_VERIFY_TOKEN(_FILE), WA_WEBHOOK_MAX_BYTES;
                                  WA_WABA_ID + WA_PHONE_NUMBER_ID set together (both unset = pending mode: the handshake works
                                  and every signed body is stored for the worker); database CRM_WA_INGEST_DATABASE_URL (else
                                  CRM_DATABASE_URL)
  wa-worker [--once] [--interval S]
                                  WhatsApp inbox → customers → message log → classification → inquiries (receives only;
                                  WA_SEND_ENABLED must stay false); env WA_WABA_ID + WA_PHONE_NUMBER_ID: entries of other
                                  accounts are skipped; --once for cron and tests
  tg-webhook [--port P]           Telegram webhook, 127.0.0.1 only (default TG_WEBHOOK_PORT or 8793); env TG_WEBHOOK_SECRET(_FILE)
                                  (the X-Telegram-Bot-Api-Secret-Token value), TG_WEBHOOK_MAX_BYTES; stores the four business
                                  updates only; never reads the bot token; database CRM_TG_INGEST_DATABASE_URL (else
                                  CRM_DATABASE_URL)
  kakao-webhook [--port P]        KakaoTalk webhook, 127.0.0.1 only (default KAKAO_WEBHOOK_PORT or 8795); env
                                  KAKAO_WEBHOOK_SECRET(_FILE) (the X-Kakao-Webhook-Secret header or ?token= value),
                                  KAKAO_WEBHOOK_MAX_BYTES; stores each JSON event for a later worker and sends nothing; reads
                                  no API key; database CRM_KAKAO_INGEST_DATABASE_URL (else CRM_DATABASE_URL)
  tg-worker [--once] [--interval S]
                                  Telegram inbox → business accounts (only those allowed with tg-allow; others held, denied
                                  ones dropped) → customers → message log → classification → inquiries; attachments ≤ 20 MB
                                  into CRM_BUCKET media/telegram/ (TG_MEDIA=off: none). Receives only (sending is tg-user).
                                  env TG_BOT_TOKEN(_FILE), TG_API_BASE, TG_INBOX_RETENTION_DAYS (30), TG_HELD_DAYS
                                  (7), CRM_TG_STATUS_FILE (JSON for g9crm status); --once for cron and tests
  tg-botinfo                      which bot TG_BOT_TOKEN belongs to (getMe, getWebhookInfo): @username, display name, Business
                                  Mode, webhook none / this CRM / another host; a refused token is 1; no database
  tg-setwebhook [--force] [--previous-url URL]
                                  getMe → getWebhookInfo → setWebhook(CRM_PUBLIC_URL/webhooks/telegram, TG_WEBHOOK_SECRET, the
                                  four business updates, 4 connections; pending updates kept) → getWebhookInfo; another URL
                                  already set on the bot is refused without --force, except exactly --previous-url (this
                                  CRM's webhook at its previous public address); no database
  tg-unsetwebhook                 deleteWebhook (pending updates kept); no database
  tg-status [--remote] [--brief]  business accounts, inbox, attachments; --remote asks the Bot API too (getMe, getWebhookInfo;
                                  needs TG_BOT_TOKEN)
  tg-allow --user ID              allow a business account (its owner's user id, from tg-status): its held updates are
                                  processed; without --user nothing is allowed - the accounts waiting are listed (exit 2)
  tg-deny --user ID               deny a business account: its held updates are deleted, later ones finished without a body
  tg-media-retry                  attachments marked failed back in line: the worker fetches them again
  tg-user-login --result-fd N     a new session of the company Telegram account (MTProto, GramJS): sends the login code,
                                  prompts for it (and the 2-step password, hidden) on the terminal, the session string to
                                  file descriptor N only, "계정: <이름> @<username> · 사용자 ID …1234" on stdout; env
                                  TG_USER_API_ID, TG_USER_API_HASH(_FILE), TG_USER_PHONE; no database
  tg-user-logout                  auth.LogOut of TG_USER_SESSION(_FILE) (stop tg-user first); no database
  tg-user-whoami                  the account line of TG_USER_SESSION(_FILE); no database
  tg-user [--once] [--interval S] the session's service (the only process that holds it): the account's contacts that match ERP
                                  buyers, CRM customers or a person's decision → crm_tg_account_contacts (unmatched ones never
                                  stored) → buyer links; approved Telegram dispatches sent when TG_SEND_ENABLED=true (gap
                                  TG_SEND_MIN_GAP_SECONDS 3, TG_SEND_DAILY_MAX 100 a KST day, approvals older than
                                  TG_SEND_MAX_AGE_HOURS 72 not sent); status crm_tg_account_status; one per database (a
                                  second one exits 2); env TG_USER_API_ID, TG_USER_API_HASH(_FILE), TG_USER_SESSION(_FILE),
                                  TG_CONTACTS_INTERVAL_HOURS (6)
  tg-user-status [--brief]        the service's status row in Korean (database only)
  tg-contacts-sync                ask the running service to read the contacts on its next pass (database only)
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
  cloud-sync [--bucket B] [--interval S] [--once] [--web PORT]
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
                                  JSON status for g9crm status. Buyers (0.10.0): ERP_DRIVE_FOLDER = the ERP day-close
                                  ledger folder (imported when due or on ERP_SYNC; state/buyers.json), buyer links
                                  re-applied every 5 min; TG_SEND_ENABLED=true allows Telegram drafts and approvals
                                  (CRM_SEND_DELAY_SECONDS, default 30: an approved one waits that long - its cancel
                                  window - before the tg-user sender takes it; 0 = at once);
                                  STUDIO_CUSTOMER_PAGES=true allows customer photo page requests (default off - the
                                  admin screen then approves no customer's draft either). Thumbnails (0.12.4): with
                                  CRM_X5_URL the collector's thumbnails of STUDIO_THUMBS jobs are fetched beside the
                                  loop (GET /x5/thumb -> thumbs/<job>/<VIS>/<k>.json); CRM_THUMBS=off switches that off.
                                  ERP deal stages (0.12.9): open deals are linked to their ERP document and moved forward
                                  by its stage (actor crm:erp); CRM_ERP_AUTO_STAGE=off leaves it to suggestions.
                                  Automatic search (0.12.10): each new customer inquiry is searched by itself and stored
                                  (actor crm:auto - its recommendations wait for a person); CRM_AUTO_SEARCH=off stops it
                                  Link drafts (0.12.11): a released customer photo page gets its T11 [링크 보내기] draft
                                  by itself (actor crm:auto, pending in 발송 승인, once a page); CRM_AUTO_LINK=off stops it
                                  Dedicated screen (0.12.7): --web PORT or CRM_WEB_PORT (the kit: 8794) with
                                  CRM_WEB_PROJECT = the Firebase project opens the web API (POST /api/v1/me|state|
                                  requests|result|test|thumbs|thumb-pack|preview, Firebase ID token, roles of web-users) on
                                  CRM_WEB_HOST (default 0.0.0.0); a request it writes wakes the loop. 0.12.11:
                                  STUDIO_APPROVE ([사진 페이지 승인]) wants a Google sign-in within CRM_WEB_REAUTH_MINUTES
                                  (5-240, default 30); preview = an approver's preview page, from the database
  web-users list | add EMAIL approver|staff|viewer | off EMAIL
                                  the dedicated screen's Google accounts (CRM_CLOUD_APPROVERS are approvers without a
                                  row; staff cannot approve or reject a send, viewers send nothing); from the next request
  mq-check [--release R] [--lane interactive|batch] [--timeout S]
                                  one X2 -> X3 round trip over CRM_AMQP_URL: TLS + login, crm.search.reply (passive),
                                  a minimal X2 (random draw, k 1, no customer) -> "worker answered in N ms" / AAA
                                  error / no worker queue for the release / no answer in time; exit 0 when AAA answered
  x5-check [--release R] [lot_key ...]
                                  one X5 lookup over CRM_X5_URL with an ID token from the metadata server (audience
                                  g9-aaa-x5); without lot keys a probe key that AAA reports missing; exit 0 when AAA
                                  answered
  wa-connect --result-fd N [--port P] [--timeout-minutes M]
                                  WhatsApp coexistence (PRD §3 D23): serve the one-time Embedded Signup v4 page on
                                  127.0.0.1 (default 8792, public through CRM_PUBLIC_URL/connect/<token>), exchange the code,
                                  check the account, subscribe the app; WA_WABA_ID / WA_PHONE_NUMBER_ID / WA_ACCESS_TOKEN go to
                                  file descriptor N only (sudo g9crm wa connect stores them); env WA_APP_ID, WA_ES_CONFIG_ID,
                                  WA_APP_SECRET, CRM_PUBLIC_URL
  wa-subscribe                    POST /<WABA>/subscribed_apps again (env WA_WABA_ID, WA_ACCESS_TOKEN)
  wa-sync [--type contacts|history|both]
                                  ask Meta for the Business app's contacts and chat history (once each, within 24 h of
                                  connecting, only after a webhook of this account has arrived)
  wa-status [--remote] [--brief]  connection, subscription, sync and last webhook; --remote asks the Graph API too
  privacy-page --company NAME --contact EMAIL [--date YYYY-MM-DD]
                                  the privacy policy page (Korean + English) as HTML on stdout
  erp feed [--after ID] [--limit N] | erp ack --upto ID [--by NAME] | erp link <deal_id|INQ_…> <erp_ref> [--by NAME] |
  erp unlink <deal_id|INQ_…> [--by NAME] |
  erp status [--brief|--json]     ERP access point (docs/ERP_INTERFACE.md): every deal change as JSON lines. Without --after:
                                  the changes not yet acknowledged; with --after: everything after ID (re-read). Nothing is sent
  erp-drive check --folder <ID|URL>
                                  the ERP day-close ledger folder on Google Drive (no database): "폴더: <이름>", then the newest
                                  재고관리대장_원장_마감_YYYYMMDD.json (size, modified) or "마감 원장 파일이 없습니다"; a refusal
                                  names the account to share the folder with (Viewer). Token: g9-crm-drive (IAM Credentials,
                                  drive.readonly) minted with the VM's metadata token; env ERP_DRIVE_SA (default
                                  g9-crm-drive@<project>), ERP_METADATA_BASE / ERP_IAMCRED_API_BASE / ERP_DRIVE_API_BASE (tests)
  erp-drive account               that account's e-mail (g9-crm-drive@<project>.iam.gserviceaccount.com)
  erp-import [--file F] [--force] one import now into the read-only buyer mirror: the newest close file of ERP_DRIVE_FOLDER (or a
                                  local ledger JSON); skipped when the mirror already holds it, unless --force
  erp-buyers-status [--brief]     the mirror (buyers, contracts, the ledger it holds) and the latest attempts
  web-posts [--site S] [--interval S] [--once]
                                  web release hand-off (CRM VM): WhatsApp posts the G9 web platform released with its
                                  approval key (signed GET postOutbox, site default ${DEFAULT_WEB_SITE}) become dispatches
                                  waiting for approval, one per customer whose newest WhatsApp marketing consent is a
                                  grant (at most CRM_WEB_POSTS_MAX_RECIPIENTS, default 200); results go back as counts
                                  (signed POST postResult: accepted / skipped - never sent, there is no sender). Env
                                  CRM_WEB_FUNCTIONS_URL, CRM_WEBHOOK_SECRET(_FILE), CRM_WEB_POSTS_APPROVAL = crm (a person
                                  approves, default) | web-key (the web approval key approves, consent re-checked);
                                  every 60 s, --once for one pass. Only with CRM_WEB_POSTS_HANDOFF=on (web.env - sudo
                                  g9crm web-posts on); otherwise exit 2 before the database or the web is touched
  studio request (--photo-prefix P | --stock-ids A,B) [--reason manual|stock|price|schedule] [--by NAME]
                                  웹 시안 요청 (PRD §3 D27): a crm_web_drafts row and draft.request on MQ /studio
                                  (CRM_STUDIO_AMQP_URL, else CRM_AMQP_URL with vhost /studio; CRM_AMQP_CA) - reference
                                  values only (photos/<day>/<house_round>/ or VIS; a leading gs:// or g9-g9auto-data/
                                  is dropped, a missing final / added); K Car · 오토벨 · KOLON folders only; exit 1
                                  when the broker did not confirm (g9-crm-studio sends it again); CRM_STUDIO_ENABLED=0
                                  switches the CRM's sending on /studio off in each process that reads it (here, the
                                  admin screen, cloud-sync, studio events)
  studio events [--interval S] [--once]
                                  consume crm.studio (draft.started · data.received · draft.ready · draft.failed) into
                                  crm_web_drafts and photos.ready (kit 0.12.3) into crm_photo_info, send unconfirmed
                                  draft.request / draft.released again and drop photo info rows after 24 h every 30 s;
                                  kit 0.12.5: mark.result · mark.state · track.event into the AAA marks, approved vehicle
                                  proposals marked, inquiries of customers whose deals ended cleared, mark requests
                                  sent again (CRM_STUDIO_ENABLED=0: receive only); CRM_STUDIO_STATUS_FILE = JSON status
                                  for g9crm status. Approving: the admin screen (the key typed, once to crmApproveDraft
                                  over signed HTTPS, never on MQ) and, kit 0.12.11, the dedicated address's [사진 페이지
                                  승인] - every 5 s the requests on the draft rows go to crmApproveDraft with the STUDIO
                                  승인키 the owner registered on the VM (STUDIO_APPROVER_EMAIL · STUDIO_APPROVAL_KEY_B64 ·
                                  STUDIO_KEY_SET_AT from studio-key.env, and web.env); one bad-key or locked answer stops
                                  them until the key is registered again (not with --once)
  studio status [--limit N]       the requested web drafts, newest first (status, reason, reference, counts, addresses)
  templates seed | list [--all] [--brief] | approve <T01|all> --by NAME | retire <Txx> --by NAME
                                  정형 문구 (kit 0.12.0): seed puts the v1 texts in as 승인 대기 (only those absent);
                                  list prints "정형 문구: 사용 중 N종 · 승인 대기 M종", then every version with its ko / en
                                  texts and variables (--all: retired ones too, --brief: the first line only); approve
                                  makes the newest proposed version active (the older active one retired); retire stops
                                  using a type
  stages run [--interval S] [--once] | backfill [--days N] [--limit N] [--dry-run] [--by NAME] |
         cancel <batch_id> | export --out F [--days N] [--manual-only] | status [--brief]
                                  message stages (kit 0.12.6): run = read the deal stage (1-13, 0 = none) of each new
                                  conversation message with Claude (the pinned key, a redacted copy, at most
                                  CRM_STAGE_DAILY_MAX a day) and import finished backfill batches; CRM_STAGE_CLASSIFY=off
                                  pauses it; CRM_STAGE_STATUS_FILE = JSON status for g9crm status. backfill = past messages
                                  through the Message Batches API (half price; --dry-run counts and estimates). export =
                                  the training data as JSONL (redacted, pseudonymous ids, 0600). cancel = give up a
                                  batch (cancelled at Anthropic while it runs, its messages released). Suggestions only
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
  // IPv4 first, 5 s per address: Node's 250 ms cut the handshake to api.telegram.org short on the VM (net-defaults.ts)
  preferIpv4Connections();
  let parsed;
  try {
    parsed = parseArgs({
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
        after: { type: "string" },
        upto: { type: "string" },
        type: { type: "string" },
        remote: { type: "boolean", default: false },
        brief: { type: "boolean", default: false },
        company: { type: "string" },
        contact: { type: "string" },
        "result-fd": { type: "string" },
        "timeout-minutes": { type: "string" },
        user: { type: "string" },
        force: { type: "boolean", default: false },
        "previous-url": { type: "string" },
        folder: { type: "string" },
        all: { type: "boolean", default: false },
        days: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        "manual-only": { type: "boolean", default: false },
        web: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (err) {
    console.error(`crm: ${(err as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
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
          const renamed = await renameLegacyMigrations(db);
          if (renamed.length) console.log(`renamed: ${renamed.map(([old, current]) => `${old} → ${current}`).join(", ")} (kits 0.6.2–0.7.1 recorded the same tables under the old names)`);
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
        // Telegram approvals only while TG_SEND_ENABLED (tg-send.env) is true; kit 0.12.11: each waits out its cancel window
        // (CRM_SEND_DELAY_SECONDS - send-delay.env) before the sender takes it
        const telegramSend = telegramSendFromEnv(env);
        const sendDelaySeconds = sendDelayFromEnv(env);
        const { db, location } = await openDb(values.pglite, env);
        await migrate(db);
        const repo = new CrmRepository(db);
        const drafts = await adminDraftFlow(db, env);
        const server = await startAdminServer(new SettingsStore(db, location), {
          host: values.host,
          port,
          approvals: new DispatchApprovals(repo, undefined, { telegramSend, sendDelaySeconds }),
          activeFingerprint: () => repo.latestEmbedderFingerprint(),
          messages: new MessageRepository(db),
          webDrafts: drafts.flow,
        });
        console.log(`관리 화면: http://${shown(server, values.host, port)}  (웹 시안: ${drafts.note} · Ctrl+C to stop)`);
        await untilStopped(server);
        await drafts.client?.close();
        await drafts.ledgerFabric?.close();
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
        console.log(`WhatsApp webhook: http://${shown(server, values.host, port)}/webhooks/whatsapp  (behind the proxy; Ctrl+C to stop)`);
        console.log(`WhatsApp webhook mode: ${describeWebhookMode(cfg)}`);
        await untilStopped(server);
        await db.close();
        return 0;
      }
      case "tg-webhook": {
        // the webhook secret only: the bot token is never read here (the worker and the tg-* commands hold it)
        const cfg = tgWebhookConfigFromEnv(env);
        const port = values.port === undefined ? cfg.port : Number(values.port);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`invalid --port ${values.port}`);
        // the ingest role may only insert into crm_tg_inbox: migrations run elsewhere (crm migrate), except on a local PGlite
        let db: Db;
        if (values.pglite) {
          db = await openPglite(values.pglite);
          await migrate(db);
        } else {
          const url = env.CRM_TG_INGEST_DATABASE_URL ?? env.CRM_DATABASE_URL;
          if (!url) throw new UsageError("CRM_TG_INGEST_DATABASE_URL (or CRM_DATABASE_URL) is not set (or pass --pglite <dir>)");
          db = pgDb(url, { max: 4 });
        }
        const server = await startTgWebhookServer(cfg, new TelegramRepository(db), { host: values.host, port });
        console.log(`Telegram webhook: http://${shown(server, values.host, port)}${TG_WEBHOOK_PATH}  (behind the proxy; Ctrl+C to stop)`);
        await untilStopped(server);
        await db.close();
        return 0;
      }
      case "kakao-webhook": {
        // the webhook secret only: no Kakao or dealer API key is read here, and nothing is sent
        const cfg = kakaoWebhookConfigFromEnv(env);
        const port = values.port === undefined ? cfg.port : Number(values.port);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`invalid --port ${values.port}`);
        // the ingest role may only insert into crm_kakao_inbox: migrations run elsewhere (crm migrate), except on a local PGlite
        let db: Db;
        if (values.pglite) {
          db = await openPglite(values.pglite);
          await migrate(db);
        } else {
          const url = env.CRM_KAKAO_INGEST_DATABASE_URL ?? env.CRM_DATABASE_URL;
          if (!url) throw new UsageError("CRM_KAKAO_INGEST_DATABASE_URL (or CRM_DATABASE_URL) is not set (or pass --pglite <dir>)");
          db = pgDb(url, { max: 4 });
        }
        const server = await startKakaoWebhookServer(cfg, new KakaoRepository(db), { host: values.host, port });
        console.log(`KakaoTalk webhook: http://${shown(server, values.host, port)}${KAKAO_WEBHOOK_PATH}  (behind the proxy; Ctrl+C to stop)`);
        await untilStopped(server);
        await db.close();
        return 0;
      }
      case "tg-worker":
        return await tgWorkerCommand(values, env);
      case "wa-worker": {
        const wcfg = workerConfigFromEnv(env);
        const interval = Number(values.interval ?? 5);
        if (!Number.isFinite(interval) || interval < 1 || interval > 3600) throw new UsageError(`invalid --interval ${values.interval}`);
        const { db, location } = await openDb(values.pglite, env);
        try {
          await migrate(db);
          const cfg = await new SettingsStore(db, location).loadConfig();
          const parser = new InquiryParser({ useLlm: cfg.use_llm, model: cfg.llm_model, apiKeySha256: cfg.llm_api_key_sha256, apiKeyEnv: cfg.llm_api_key_env });
          const inbound = new WhatsAppInbound(db, { parser, account: wcfg.account });
          if (values.once) {
            const report = await inbound.runOnce();
            const purged = await inbound.messages.purgeInbox(wcfg.retentionDays);
            const expiredParked = await inbound.messages.expireParkedInbox(wcfg.retentionDays);
            const removedContacts = await inbound.messages.purgeAddressBookMarkers(wcfg.retentionDays);
            console.log(JSON.stringify({ ...report, purged, expired_parked: expiredParked, purged_removed_contacts: removedContacts }));
            return report.failed_rows ? 1 : 0;
          }
          const stop = new AbortController();
          process.once("SIGINT", () => stop.abort());
          process.once("SIGTERM", () => stop.abort());
          const scope = wcfg.account ? `account ${describeAccount(wcfg.account)}, entries of other accounts skipped` : "no account set (WA_WABA_ID / WA_PHONE_NUMBER_ID), nothing filtered";
          console.log(`wa-worker: every ${interval} s, receive only; ${scope} (Ctrl+C to stop)`);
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
      case "web-users":
        return await webUsersCommand(rest, values, env);
      case "web-posts":
        return await webPostsCommand(values, env);
      case "mq-check":
        return await mqCheckCommand(values, env);
      case "x5-check":
        return await x5CheckCommand(values, rest, env);
      case "wa-connect":
      case "wa-subscribe":
      case "wa-sync":
      case "wa-status":
      case "privacy-page":
        return await waCommand(command as WaCommand, values, env, { openDb: async () => (await openDb(values.pglite, env)).db });
      case "erp":
        return await erpCommand(rest[0], rest.slice(1), values, env, { openDb: async () => (await openDb(values.pglite, env)).db });
      case "erp-drive":
      case "erp-import":
      case "erp-buyers-status":
        return await erpDriveCommand(command as ErpDriveCommand, rest, values, env, { openDb: async () => (await openDb(values.pglite, env)).db });
      case "tg-botinfo":
      case "tg-setwebhook":
      case "tg-unsetwebhook":
      case "tg-status":
      case "tg-allow":
      case "tg-deny":
      case "tg-media-retry":
        return await tgCommand(command as TgCommand, values, env, { openDb: async () => (await openDb(values.pglite, env)).db });
      case "tg-user-login":
      case "tg-user-logout":
      case "tg-user-whoami":
      case "tg-user":
      case "tg-user-status":
      case "tg-contacts-sync":
        return await tgUserCommand(command as TgUserCommand, values, env, { openDb: async () => (await openDb(values.pglite, env)).db });
      case "studio":
        return await studioCommand(rest[0], values, env);
      case "templates":
        return await templatesCommand(rest[0], rest.slice(1), values, { openDb: async () => (await openDb(values.pglite, env)).db });
      case "stages":
        return await stagesCommand(rest[0], values, env, { openDb: (dir) => openDb(dir, env) }, rest.slice(1));

      case "version":
        console.log(KIT_VERSION);
        return 0;
      default:
        throw new UsageError(`unknown command ${JSON.stringify(command)}`);
    }
  } catch (err) {
    if (err instanceof ConfigError || err instanceof ImportError || err instanceof MqConfigError || err instanceof X5ConfigError || err instanceof ErpError || err instanceof DraftInputError || err instanceof TemplateError || err instanceof StagesUsageError) {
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

/**
 * `crm tg-worker`: the Telegram receive worker loop (or one pass with --once: a JSON report line, exit 1 when a row
 * failed). TG_SEND_ENABLED is checked first (either value: the worker sends nothing); the token goes to the Bot API client only.
 * CRM_GCS_API_BASE / CRM_GCE_METADATA_URL point attachments at local mocks in tests (https or loopback http only).
 */
async function tgWorkerCommand(values: { pglite?: string; once?: boolean; interval?: string }, env: NodeJS.ProcessEnv): Promise<number> {
  const wcfg = tgWorkerConfigFromEnv(env);
  const interval = Number(values.interval ?? 5);
  if (!Number.isFinite(interval) || interval < 1 || interval > 3600) throw new UsageError(`invalid --interval ${values.interval}`);
  const api = new TgBotApi({ base: wcfg.apiBase, token: wcfg.token });
  const store =
    wcfg.media && wcfg.bucket
      ? new GcsClient({
          bucket: wcfg.bucket,
          apiBase: endpoint(env.CRM_GCS_API_BASE, GCS_API_BASE, "CRM_GCS_API_BASE"),
          tokens: metadataTokenProvider({ url: endpoint(env.CRM_GCE_METADATA_URL, GCE_METADATA_TOKEN_URL, "CRM_GCE_METADATA_URL") }),
        })
      : null;
  let expectedUrl: string | null = null;
  try {
    expectedUrl = env.CRM_PUBLIC_URL?.trim() ? tgWebhookUrlFromEnv(env) : null;
  } catch {
    // the status file then judges the webhook by its path
  }
  // the status file's Bot API facts (getMe hourly, getWebhookInfo every 5 minutes)
  const remote = wcfg.statusFile ? new TgRemoteStatus(api, { expectedUrl }) : null;
  const { db, location } = await openDb(values.pglite, env);
  try {
    await migrate(db);
    const cfg = await new SettingsStore(db, location).loadConfig();
    const parser = new InquiryParser({ useLlm: cfg.use_llm, model: cfg.llm_model, apiKeySha256: cfg.llm_api_key_sha256, apiKeyEnv: cfg.llm_api_key_env });
    const inbound = new TelegramInbound(db, { parser, api, store, media: wcfg.media });
    if (values.once) {
      const report = await inbound.runOnce();
      const kept = await tgHousekeeping(inbound.tg, { retentionDays: wcfg.retentionDays, heldDays: wcfg.heldDays, store });
      if (wcfg.statusFile && remote) {
        await remote.refresh();
        writeTgStatusFile(wcfg.statusFile, await buildTgStatus(inbound.tg, remote, new Date(), { heldDays: wcfg.heldDays }));
      }
      console.log(JSON.stringify({ ...report, ...kept }));
      return report.failed_rows ? 1 : 0;
    }
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    const media = store ? `attachments into gs://${wcfg.bucket}/media/telegram/` : `attachments not fetched (${wcfg.media ? "no CRM_BUCKET" : "TG_MEDIA=off"})`;
    console.log(`tg-worker: every ${interval} s, receive only; allowed business accounts only (sudo g9crm tg status → sudo g9crm tg allow <ID>); ${media} (Ctrl+C to stop)`);
    await runTgWorkerLoop(inbound, { intervalSeconds: interval, retentionDays: wcfg.retentionDays, heldDays: wcfg.heldDays, signal: stop.signal, statusFile: wcfg.statusFile, remote });
    return 0;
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
 * The cloud-sync pass's ERP day-close ledger sync, or null (ERP_DRIVE_FOLDER unset). A bad erp.env value turns off the
 * ERP sync only - one line naming the variable, never its value - and the bridge runs on: stopping the command would
 * leave the screen without its VM (systemd restarting it every 30 s).
 */
function cloudSyncErp(env: NodeJS.ProcessEnv, db: Db): ErpDriveSync | null {
  try {
    return erpDriveSyncFromEnv(env, db, { log: (line) => console.log(line), onImported: (q) => relinkBuyers(q, new Date()).then(() => undefined) });
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    const name = /^[A-Z][A-Z0-9_]{2,63}(?=\s|$)/u.exec(err.message)?.[0] ?? "erp.env";
    console.error(`ERP 원장: 설정 오류 — 자동 읽기 꺼짐 (${name})`);
    return null;
  }
}

/**
 * `crm cloud-sync`: the bucket bridge loop (or one pass with --once). CRM_GCS_API_BASE / CRM_GCE_METADATA_URL point it
 * at local mocks in tests; only https or a loopback http address is accepted.
 */
async function cloudSyncCommand(values: { pglite?: string; bucket?: string; interval?: string; once?: boolean; web?: string }, env: NodeJS.ProcessEnv): Promise<number> {
  const bucket = values.bucket ?? env.CRM_BUCKET ?? "";
  if (!bucket) throw new UsageError("cloud-sync needs --bucket <name> or CRM_BUCKET");
  if (!BUCKET_RE.test(bucket)) throw new UsageError(`invalid bucket name ${JSON.stringify(bucket)}`);
  const interval = Number(values.interval ?? 30);
  if (!Number.isFinite(interval) || interval < 5 || interval > 3600) throw new UsageError(`invalid --interval ${values.interval} (5-3600 s)`);
  const apiBase = endpoint(env.CRM_GCS_API_BASE, GCS_API_BASE, "CRM_GCS_API_BASE");
  const tokenUrl = endpoint(env.CRM_GCE_METADATA_URL, GCE_METADATA_TOKEN_URL, "CRM_GCE_METADATA_URL");
  const approvers = parseApprovers(env.CRM_CLOUD_APPROVERS);
  if (!approvers.length) console.error("crm: CRM_CLOUD_APPROVERS is empty - every request from the Apps Script screen is refused");
  // Telegram drafts and approvals from the screen only while TG_SEND_ENABLED (tg-send.env) is true; kit 0.12.11: an
  // approved one waits CRM_SEND_DELAY_SECONDS (send-delay.env, default 30) for a [보내기 취소] before the sender takes it
  const telegramSend = telegramSendFromEnv(env);
  const sendDelaySeconds = sendDelayFromEnv(env);
  // kit 0.12.9: the ERP's documents link and move open deals unless CRM_ERP_AUTO_STAGE=off (erp/deal-stages.ts)
  const erpAutoStage = erpAutoStageFromEnv(env);
  // kit 0.12.10: every new customer inquiry searched by itself and stored, unless CRM_AUTO_SEARCH=off (cloud/bridge.ts)
  const autoSearch = autoSearchFromEnv(env);
  // kit 0.12.11 (4-1): a released customer page gets its T11 link draft by itself, unless CRM_AUTO_LINK=off (studio-pages.env)
  const autoLink = autoLinkFromEnv(env);
  const aaaBucket = (env.CRM_AAA_NORM_BUCKET ?? "").trim();
  if (aaaBucket && !BUCKET_RE.test(aaaBucket)) throw new UsageError(`invalid CRM_AAA_NORM_BUCKET ${JSON.stringify(aaaBucket)}`);
  if (aaaBucket && aaaBucket === bucket) throw new UsageError("CRM_AAA_NORM_BUCKET must be the AUTO AUCTION ANALYSIS bucket, not the CRM bucket");
  const tokens = metadataTokenProvider({ url: tokenUrl });
  const store = new GcsClient({ bucket, apiBase, tokens });
  const aaa = aaaBucket ? new AaaNormBackend({ bucket: aaaBucket, store: new GcsClient({ bucket: aaaBucket, apiBase, tokens }) }) : null;
  const x5 = x5FromEnv(env);
  // kit 0.12.4: the collector's thumbnails come over the same X5 connection unless CRM_THUMBS=off
  const thumbSource = x5 && (env.CRM_THUMBS ?? "").trim().toLowerCase() !== "off" ? x5.thumbs : null;
  // a one-off pass must not share crm.search.reply with the running g9-crm-sync (each would take the other's replies)
  const live = mqBackendFromEnv(env, { lots: x5?.source ?? null, privateReply: !!values.once, emptyFallback: !!aaa });
  // kit 0.12.7: the dedicated screen's web API beside the loop (--web <port> or CRM_WEB_PORT, with CRM_WEB_PROJECT). A bad
  // value turns the dedicated screen off with one line naming it - the bucket bridge (the Apps Script screen) runs on
  let web: ReturnType<typeof webApiFromEnv> = null;
  if (!values.once) {
    try {
      web = webApiFromEnv(values.web, env);
    } catch (err) {
      if (!(err instanceof UsageError)) throw err;
      console.error(`web-api: 설정 오류 — 전용 주소 꺼짐 (${err.message})`);
    }
  }
  let webState: ServiceStatus["web"] = web ? { port: web.port, project: web.project, listening: false } : null;
  const statusFile = (env.CRM_MQ_STATUS_FILE ?? "").trim();
  const writeStatus = () => {
    if (statusFile) writeServiceStatus(statusFile, { mq: live ? live.backend.status() : null, x5: x5 ? { url: x5.url, last_ok_at: x5.source.lastOkAt, last_error: x5.source.lastError } : null, aaa_norm: aaaBucket || null, web: webState });
  };
  const { db } = await openDb(values.pglite, env);
  let ticker: NodeJS.Timeout | undefined;
  let studioClient: StudioMqClient | null = null;
  let studioLedgerFabric: NatsTlsLedgerFabric | null = null;
  let webServer: Server | null = null;
  try {
    await migrate(db);
    // the ERP day-close ledger from Drive (ERP_DRIVE_FOLDER; erp.env): each import relinks the buyers in its transaction
    const erp = cloudSyncErp(env, db);
    // STUDIO_REQUEST (kit 0.12.0): a publish-only /studio client from mq.env, as the admin screen's (connects in the background)
    const studio = await adminDraftFlow(db, env);
    studioClient = studio.client;
    studioLedgerFabric = studio.ledgerFabric;
    // SIGTERM also ends a pass's wait for photos.ready (STUDIO_PHOTOS) and the thumbnail fetcher between photos
    const stop = new AbortController();
    // kit 0.12.4: the thumbnail fetcher (STUDIO_THUMBS jobs) beside the bridge loop, on its own tick
    const fetcher = thumbSource ? new ThumbFetcher(db, { store, source: thumbSource }) : null;
    const mirror = web ? new StateMirror(store) : null;
    const wake = new SyncWake();
    const bridge = new CloudBridge(db, {
      // kit 0.12.8: a search a person runs asks X5 for its hits' photos over the same thumbnail source
      store, approvers, inquiries: new InquiryExporter({ aaa, mq: live?.backend ?? null, thumbs: thumbSource }), telegramSend, sendDelaySeconds, erp, studio: studio.flow, signal: stop.signal,
      thumbs: { available: !!fetcher, off: fetcher ? null : THUMBS_OFF }, mirror, erpAutoStage, autoSearch, autoLink,
      // kit 0.12.11: summary.json telegram_receive reads the tg-worker's status file (the same user, 0644)
      tgStatusFile: tgStatusFileToRead(env),
    });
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
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    if (web && mirror) {
      try {
        webServer = await startWebApi({
          port: web.port, host: web.host, db, approvers, store, mirror, bucket, kitVersion: KIT_VERSION, reauthMinutes: web.reauthMinutes,
          verifier: new FirebaseTokenVerifier(web.project, new JwksCache({ url: web.jwksUrl })),
          wake: () => wake.wake(), log: (line) => console.log(line),
        });
        webState = { port: web.port, project: web.project, listening: true };
      } catch (err) {
        // the bucket bridge (the Apps Script screen) runs on without the dedicated screen
        console.error(`web-api: ${web.host}:${web.port} 을 열지 못했습니다 (${(err as NodeJS.ErrnoException).code ?? (err as Error).name}) — 전용 주소 꺼짐`);
      }
    }
    ticker = setInterval(writeStatus, 10_000);
    ticker.unref();
    const searchLine = [live ? `MQ ${live.target}` : null, aaa ? `gs://${aaaBucket}/norm/ (시험 대역${live ? ", 대신" : ""})` : null].filter(Boolean).join(" → ") || "연결 전";
    console.log(`cloud-sync: gs://${bucket} every ${interval} s, approvers ${approvers.length}, AAA ${searchLine}, X5 ${x5 ? x5.url : "꺼짐"}, ERP 원장 ${erp ? "Drive" : "꺼짐"}, ERP 거래 단계 ${erpAutoStage ? "자동" : "제안만(CRM_ERP_AUTO_STAGE=off)"}, 새 문의 자동 탐색 ${autoSearch ? "켜짐" : "꺼짐(CRM_AUTO_SEARCH=off)"}, Telegram 발송 ${telegramSend ? `켜짐(취소 창 ${sendDelaySeconds}초)` : "꺼짐"}, 고객 사진 페이지 ${!studio.flow.customerPages ? "꺼짐" : studioClient ? "요청 가능" : "켜짐 · MQ 없음"}, 배포 뒤 링크 초안 ${autoLink ? "자동" : "꺼짐(CRM_AUTO_LINK=off)"}, 썸네일 ${fetcher ? "켜짐" : x5 ? "꺼짐(CRM_THUMBS=off)" : "꺼짐(X5 없음)"}, 전용 주소 ${webServer && web ? `웹 API :${web.port} (Firebase ${web.project})` : "꺼짐"} (Ctrl+C to stop)`);
    const thumbLoop = fetcher ? runThumbLoop(fetcher, { signal: stop.signal }) : Promise.resolve();
    await runCloudSyncLoop(bridge, { intervalSeconds: interval, signal: stop.signal, log: passLog, wake });
    await thumbLoop;
    return 0;
  } finally {
    clearInterval(ticker);
    if (webServer) await new Promise<void>((resolve) => webServer!.close(() => resolve()));
    await live?.client.close();
    await studioClient?.close();
    await studioLedgerFabric?.close();
    await db.close();
  }
}

/**
 * The dedicated screen's web API settings (kit 0.12.7): --web <port> or CRM_WEB_PORT turns it on, CRM_WEB_PROJECT is the
 * Firebase project (the tokens' aud), CRM_WEB_HOST the address (default 0.0.0.0 - the VM has no external address and the
 * firewall lets only the Cloud Run relay in) and CRM_WEB_JWKS_URL Google's keys (tests point it at a local mock).
 * Null when off; a bad value stops the command with its name.
 */
function webApiFromEnv(flag: string | undefined, env: NodeJS.ProcessEnv): { port: number; host: string; project: string; jwksUrl: string; reauthMinutes: number } | null {
  const raw = (flag ?? env.CRM_WEB_PORT ?? "").trim();
  if (!raw || raw === "off") return null;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new UsageError(`invalid --web / CRM_WEB_PORT ${JSON.stringify(raw)} (1024-65535)`);
  const project = (env.CRM_WEB_PROJECT ?? "").trim();
  if (!PROJECT_ID_RE.test(project)) throw new UsageError("CRM_WEB_PROJECT (the Firebase project id) is missing or not a project id");
  const host = (env.CRM_WEB_HOST ?? "").trim() || "0.0.0.0";
  if (!/^[0-9.]{7,15}$|^[0-9a-f:]{2,39}$/iu.test(host)) throw new UsageError("CRM_WEB_HOST must be an IP address");
  // kit 0.12.11: [사진 페이지 승인] only after a Google sign-in this recent (5-240 minutes, default 30)
  let reauthMinutes: number;
  try {
    reauthMinutes = reauthMinutesFromEnv(env);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  return { port, host, project, jwksUrl: endpoint(env.CRM_WEB_JWKS_URL, FIREBASE_JWKS_URL, "CRM_WEB_JWKS_URL"), reauthMinutes };
}

/**
 * `crm web-users list | add <email> <approver|staff|viewer> | off <email>`: the dedicated screen's accounts (kit 0.12.7,
 * storage/web-users.ts). The install's approvers (CRM_CLOUD_APPROVERS) are listed as approvers without a row; `off` on
 * one of them writes a row that keeps them out of the dedicated screen only.
 */
async function webUsersCommand(args: string[], values: { pglite?: string }, env: NodeJS.ProcessEnv): Promise<number> {
  const [sub, ...rest] = args;
  const approvers = parseApprovers(env.CRM_CLOUD_APPROVERS);
  const roles = WEB_ROLES.join("|");
  if (sub !== "list" && sub !== "add" && sub !== "off") throw new UsageError(`web-users list | add <Google 이메일> <${roles}> | off <Google 이메일>`);
  const email = sub === "list" ? "" : normalizeWebEmail(rest[0] ?? "");
  if (sub !== "list" && !email) throw new UsageError("Google 계정 이메일을 적으세요 (예: name@gmail.com)");
  const role = sub === "add" ? (rest[1] ?? "").trim().toLowerCase() : "";
  if (sub === "add" && !(WEB_ROLES as readonly string[]).includes(role)) throw new UsageError(`역할은 ${WEB_ROLES.map((r) => `${r}(${WEB_ROLE_NAME[r]})`).join(" · ")} 중 하나입니다`);
  const { db } = await openDb(values.pglite, env);
  try {
    await migrate(db);
    const repo = new WebUserRepository(db);
    const at = new Date().toISOString();
    if (sub === "add") {
      const created = await repo.add(email!, role as WebRole, at);
      console.log(`${created ? "더함" : "바꿈 · 켬"}: ${email} — ${WEB_ROLE_NAME[role as WebRole]}(${role}) · 다음 요청부터`);
      return 0;
    }
    if (sub === "off") {
      if (!(await repo.off(email!, at, approvers))) {
        console.error(`없는 계정입니다: ${email} (sudo g9crm web user list)`);
        return 1;
      }
      console.log(`끔: ${email} — 다음 요청부터 전용 주소에 들어오지 못합니다${approvers.includes(email!) ? " (Apps Script 화면은 버킷 권한 — bootstrap 의 APPROVERS 로 정함)" : ""}`);
      return 0;
    }
    const rows = await repo.list();
    const seen = new Set(rows.map((r) => r.email));
    const lines = [
      ...approvers.filter((a) => !seen.has(a)).map((a) => `  ${a}  승인자(approver)  켜짐  설치 승인자(APPROVERS)`),
      ...rows.map((r) => `  ${r.email}  ${WEB_ROLE_NAME[r.role]}(${r.role})  ${r.active ? "켜짐" : "꺼짐"}  ${r.updated_at.slice(0, 10)}${approvers.includes(r.email) ? " · 설치 승인자" : ""}`),
    ];
    console.log(`전용 주소 계정 ${lines.length}개 (역할: 승인자 = 모든 요청 · 직원 = 발송 승인 · 반려 빼고 · 보기 전용 = 요청 없음)`);
    for (const l of lines) console.log(l);
    return 0;
  } finally {
    await db.close();
  }
}

/**
 * `crm web-posts`: the web release hand-off loop (or one pass with --once). Settings from the environment
 * (webPostsConfigFromEnv - a missing one stops with its name); the secret is never printed. --once exits 1 when the
 * outbox could not be read or a result did not reach the web (both are tried again on the next pass).
 * Runs only with the switch CRM_WEB_POSTS_HANDOFF=on (`g9crm web-posts on` writes it into web.env): otherwise exit 2
 * before the database or the web is touched. The unit the web line's kits (0.6.2-0.7.1) enabled whenever web.env
 * existed may still be restarting on a VM, and any restart between the setup's code swap and its own decision on the
 * unit runs the new code - neither works through the web's outbox without that decision (kit 0.12.1 review).
 */
async function webPostsCommand(values: { pglite?: string; site?: string; interval?: string; once?: boolean }, env: NodeJS.ProcessEnv): Promise<number> {
  const site = values.site ?? DEFAULT_WEB_SITE;
  if (!WEB_SITE_RE.test(site)) throw new UsageError(`invalid --site ${JSON.stringify(site)}`);
  const interval = Number(values.interval ?? 60);
  if (!Number.isFinite(interval) || interval < 5 || interval > 3600) throw new UsageError(`invalid --interval ${values.interval} (5-3600 s)`);
  if ((env.CRM_WEB_POSTS_HANDOFF ?? "").trim() !== "on") {
    console.error("crm: 웹 게시 인계가 꺼져 있습니다 — CRM_WEB_POSTS_HANDOFF=on 이 아님(켜기: sudo g9crm web-posts on). 아무것도 하지 않았습니다");
    return 2;
  }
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
async function adminDraftFlow(
  db: Db,
  env: NodeJS.ProcessEnv,
): Promise<{ flow: WebDraftFlow; client: StudioMqClient | null; ledgerFabric: NatsTlsLedgerFabric | null; note: string }> {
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
  // customer photo pages (STUDIO_REQUEST and the approval of a customer's draft): off unless studio-pages.env says true
  const customerPages = studioCustomerPagesFromEnv(env);
  notes.push(`고객 사진 페이지 ${customerPages ? "켜짐" : "꺼짐(sudo g9crm studio pages on)"}`);
  const ledger = sending ? await crmMarkLedgerFromEnv(db, env) : { adapter: null, fabric: null, note: null };
  if (ledger.note) notes.push(ledger.note);
  return {
    flow: new WebDraftFlow(db, {
      publisher: client,
      publisherOff: sending ? null : STUDIO_OFF_TEXT,
      approver,
      customerPages,
      marksLedger: ledger.adapter,
    }),
    client,
    ledgerFabric: ledger.fabric,
    note: notes.join(" · "),
  };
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
        // kit 0.12.4: a customer page (STUDIO 0.3.0) - its own address, and when it goes (the deal's end) or went
        const page = d.audience === "customer" && d.status === "released" ? (d.removed_at ? ` · 고객 페이지 삭제됨 ${d.removed_at.slice(0, 16)}Z` : d.remove_at ? ` · 고객 페이지 삭제 예정 ${d.remove_at.slice(0, 16)}Z` : " · 고객 페이지") : "";
        const where = d.status === "released" ? ` · 운영 ${d.live_url}${page}` : d.preview_url ? ` · 미리보기 ${d.preview_url}` : "";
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
  let ledgerFabric: NatsTlsLedgerFabric | null = null;
  let segmentFabric: NatsTlsLedgerFabric | null = null;
  try {
    await migrate(db);
    let flow: WebDraftFlow | null = null;
    const s = studioClientFromEnv(env, { onEvent: (e) => eventHandler(flow!)(e), ...(values.once ? { reconnect: false } : {}) });
    if (!s) {
      console.error("crm: MQ 접속 정보(CRM_STUDIO_AMQP_URL 또는 CRM_AMQP_URL)가 없습니다 — Cloud Shell 에서 bootstrap.sh 를 다시 실행하면 옮겨짐");
      return 2;
    }
    client = s.client;
    // CRM_STUDIO_ENABLED=0 in this unit too: it only receives (no resend, no AAA marks of its own - kit 0.12.5)
    const sending = studioSendingEnabled(env);
    // kit 0.12.11: the dedicated address's [사진 페이지 승인] - crmApproveDraft with web.env and the STUDIO 승인키 the owner
    // registered on this VM (studio-key.env, loaded by g9-crm-studio only); the one-off pass (--once) approves nothing
    let approver: ApproveClient | null = null;
    let approverNote = "";
    if (!values.once) {
      try {
        const cfg = approveConfigFromEnv(env);
        approver = cfg ? new ApproveClient(cfg) : null;
      } catch (err) {
        approverNote = ` (${(err as Error).message})`;
      }
    }
    const ledger = sending ? await crmMarkLedgerFromEnv(db, env) : { adapter: null, fabric: null, note: null };
    ledgerFabric = ledger.fabric;
    const segLedger = sending
      ? await crmSegmentLedgerFromEnv(db, env, { sharedFabric: ledgerFabric })
      : { adapter: null, fabric: null, ownsFabric: false, note: null };
    segmentFabric = segLedger.ownsFabric ? segLedger.fabric : null;
    flow = new WebDraftFlow(db, {
      publisher: sending ? client : null,
      publisherOff: sending ? null : STUDIO_OFF_TEXT,
      approver,
      customerPages: studioCustomerPagesFromEnv(env),
      marksLedger: ledger.adapter,
    });
    const statusFile = (env.CRM_STUDIO_STATUS_FILE ?? "").trim();
    // kit 0.12.4: customer pages taken down at the deal's end (web.env · studio-pages.env STUDIO_PAGE_KEEP_DAYS)
    const pages = pageRemovalFromEnv(db, env);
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
      const removed = await pages.removal.pass();
      // kit 0.12.5: the marks as the service's pass does them (resend, approved proposals, deals ended)
      await marksPass(flow, (line) => console.error(`crm: ${line}`));
      await segLedger.adapter?.runPass().catch((err: Error) => console.error(`crm: studio segment-ledger error=${err.name || "Error"}`));
      const counts = await flow.drafts.statusCounts();
      const marks = await flow.marks.statusCounts();
      console.log(studioLine(client.status(), counts, resent, marks));
      writeStudioStatus(statusFile, client.status(), counts, resent, marks);
      return resent.errors || removed.errors ? 1 : 0;
    }
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    client.start();
    const vmKey = studioKeyFromEnv(env);
    const approvals = new StudioApprovals(flow, { key: vmKey.key, keyError: vmKey.error });
    const keyState = await approvals.publish(true);
    const approveNote = `사진 페이지 승인(전용 주소): STUDIO 승인키 ${studioKeyLabel(keyState)}${approver ? "" : ` · 웹 함수 없음${approverNote}`}`;
    const ledgerNote = [ledger.note, segLedger.note].filter(Boolean).map((n) => ` · ${n}`).join("");
    console.log(`studio events: ${s.target} · crm.studio → crm_web_drafts · ${sending ? `resend every ${interval} s` : "sending off (CRM_STUDIO_ENABLED=0) - receive only"} · ${pages.note} · ${approveNote}${ledgerNote} (Ctrl+C to stop)`);
    const approving = runStudioApprovals(approvals, { signal: stop.signal });
    await runStudioLoop(flow, client, { intervalSeconds: interval, signal: stop.signal, statusFile, pages: pages.removal, approvals, segmentsLedger: segLedger.adapter });
    await approving;
    return 0;
  } finally {
    await client?.close();
    await segmentFabric?.close();
    await ledgerFabric?.close();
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
