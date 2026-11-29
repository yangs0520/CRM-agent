/**
 * CRM schema (PRD §3 D5: PostgreSQL dedicated to the CRM). Applied in order, each
 * in one transaction under an advisory lock; applied versions are recorded in
 * crm_schema_migrations. Never edit a released migration - add the next one. A migration released under another
 * name is renamed in the record (LEGACY_VERSIONS), never applied twice.
 */
import type { Db } from "./db.js";

export interface Migration {
  version: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: "001_init",
    sql: `
CREATE EXTENSION IF NOT EXISTS vector;

-- AgentConfig as one JSON document (key 'agent_config'); the admin screen changes offer_markup
CREATE TABLE crm_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- audit trail of admin-screen changes
CREATE TABLE crm_admin_log (
  id        text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  seq       bigserial NOT NULL,  -- write order (ties on at)
  at        timestamptz NOT NULL DEFAULT now(),
  setting   text NOT NULL,
  old_value jsonb,
  new_value jsonb NOT NULL,
  actor     text CHECK (char_length(actor) <= 80),
  note      text CHECK (char_length(note) <= 200)
);
CREATE INDEX crm_admin_log_at ON crm_admin_log (at DESC, seq DESC);

-- records keep the validated domain object in data; typed columns are for lookups.
-- Contact details and inquiry text are personal data: they stay in this database,
-- only redacted copies leave the CRM (FR-2.1).
CREATE TABLE crm_customers (
  customer_id text PRIMARY KEY,
  country     text,
  channel     text NOT NULL,
  created_at  timestamptz,
  data        jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- lots as the CRM saw and offered them (snapshot; the ledger is AUTO AUCTION ANALYSIS, read over X5)
CREATE TABLE crm_lots (
  vehicle_id     text PRIMARY KEY,
  lot_key        text UNIQUE,
  release_id     text,
  auction_result text NOT NULL,
  status         text NOT NULL,
  data           jsonb NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE crm_inquiries (
  inquiry_id  text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES crm_customers (customer_id),
  created_at  timestamptz NOT NULL,
  status      text NOT NULL,
  source      text NOT NULL,
  data        jsonb NOT NULL
);
CREATE INDEX crm_inquiries_customer ON crm_inquiries (customer_id, created_at DESC);

CREATE TABLE crm_purchases (
  purchase_id  text PRIMARY KEY,
  customer_id  text NOT NULL REFERENCES crm_customers (customer_id),
  vehicle_id   text NOT NULL,
  purchased_at timestamptz NOT NULL,
  data         jsonb NOT NULL
);
CREATE INDEX crm_purchases_customer ON crm_purchases (customer_id);

CREATE TABLE crm_feedback (
  event_id    text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES crm_customers (customer_id),
  outcome     text NOT NULL,
  created_at  timestamptz NOT NULL,
  data        jsonb NOT NULL
);
CREATE INDEX crm_feedback_customer ON crm_feedback (customer_id, created_at DESC);

CREATE TABLE crm_dispatches (
  dispatch_id text PRIMARY KEY,
  inquiry_id  text,
  channel     text NOT NULL,
  created_at  timestamptz NOT NULL,
  data        jsonb NOT NULL
);

-- transactional outbox to RabbitMQ (PRD §3 R3): written in the same transaction as the record
CREATE TABLE crm_outbox (
  id              bigserial PRIMARY KEY,
  message_id      text NOT NULL UNIQUE,
  exchange        text NOT NULL,
  routing_key     text NOT NULL,
  payload         jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz,
  last_error      text
);
CREATE INDEX crm_outbox_pending ON crm_outbox (next_attempt_at) WHERE published_at IS NULL;

-- customer preference = block-wise mean of inquiry T and v6 lot vectors, tagged with the encoder release (PRD §3 R6, Q18)
CREATE TABLE crm_customer_vectors (
  customer_id text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  release_id  text NOT NULL,
  kind        text NOT NULL DEFAULT 'preference',
  vector      vector(576) NOT NULL,
  n_inputs    integer NOT NULL CHECK (n_inputs > 0),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, release_id, kind)
);

-- customer attributes kept outside the 576 layout (country, budget band, RFM, channel, tier, language)
CREATE TABLE crm_customer_blocks (
  customer_id   text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  block_version text NOT NULL,
  "values"      real[] NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, block_version)
);
`,
  },
  {
    version: "002_methods",
    sql: `
-- METHOD 1-4 state between runs: clusters, match report, learned affinity, boosts, counters (PRD §3 R6)
CREATE TABLE crm_agent_state (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- METHOD 3 results (one per inquiry search)
CREATE TABLE crm_searches (
  search_id   text PRIMARY KEY,
  inquiry_id  text NOT NULL,
  customer_id text NOT NULL REFERENCES crm_customers (customer_id),
  release_id  text NOT NULL,
  created_at  timestamptz NOT NULL,
  data        jsonb NOT NULL
);
CREATE INDEX crm_searches_inquiry ON crm_searches (inquiry_id);

-- purchases and outcomes refer to v6 lots (PRD §10)
ALTER TABLE crm_purchases ADD COLUMN lot_key text;
ALTER TABLE crm_feedback ADD COLUMN lot_key text;
CREATE INDEX crm_feedback_lot ON crm_feedback (lot_key);
`,
  },
  {
    version: "003_dispatch_approval",
    sql: `
-- PRD Q24: auction-lot information and photos go out only after a person approves the dispatch in the CRM.
-- Rows written before this migration were enqueued at once, so they count as approved.
ALTER TABLE crm_dispatches ADD COLUMN status text NOT NULL DEFAULT 'approved'
  CHECK (status IN ('pending_approval', 'approved', 'rejected'));
ALTER TABLE crm_dispatches ALTER COLUMN status SET DEFAULT 'pending_approval';
ALTER TABLE crm_dispatches ADD COLUMN decided_by text;
ALTER TABLE crm_dispatches ADD COLUMN decided_at timestamptz;
ALTER TABLE crm_dispatches ADD COLUMN decision_note text;
-- a decision needs its approver and time
ALTER TABLE crm_dispatches ADD CONSTRAINT crm_dispatches_decided CHECK (status = 'pending_approval' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL));
CREATE INDEX crm_dispatches_pending ON crm_dispatches (created_at) WHERE status = 'pending_approval';
`,
  },
  {
    version: "004_whatsapp",
    sql: `
-- WhatsApp inbound (whatsapp-design §6) and the customer message log (impl-decisions R1, R7, R8).
-- Numbers, BSUIDs, profile names and message texts are personal data: they stay in this database.
-- Deployment grants (not run here): the webhook role crm_wa_ingest gets INSERT and SELECT (id) on
-- crm_wa_inbox and USAGE on its sequence, nothing else; the worker role the rest.

-- every way to reach a customer; the same (kind, value) is the same customer
CREATE TABLE crm_customer_identities (
  kind        text NOT NULL CHECK (kind IN ('wa_id', 'wa_bsuid', 'wa_parent_bsuid', 'wa_username', 'phone_e164', 'email')),
  value       text NOT NULL,  -- wa_id as received (digits, no '+'), BSUID as received
  customer_id text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, value)
);
CREATE INDEX crm_customer_identities_customer ON crm_customer_identities (customer_id);

-- identities of one event that point at two customers: flagged for a person, never merged automatically
CREATE TABLE crm_customer_merge_candidates (
  id          bigserial PRIMARY KEY,
  customer_a  text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  customer_b  text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  reason      text NOT NULL,  -- which kinds disagreed ('wa_id_vs_bsuid'), never the values
  evidence    text,           -- message id
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by text CHECK (char_length(resolved_by) <= 80),
  CHECK (customer_a < customer_b),
  UNIQUE (customer_a, customer_b, reason)
);

-- webhook bodies as received (signature already checked); the worker parses them; purged after WA_INBOX_RETENTION_DAYS
CREATE TABLE crm_wa_inbox (
  id              bigserial PRIMARY KEY,
  body_sha256     bytea NOT NULL UNIQUE,
  raw             bytea NOT NULL,
  received_at     timestamptz NOT NULL DEFAULT now(),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),  -- also the lease of a claimed row
  processed_at    timestamptz,
  parked_at       timestamptz,                         -- after 5 failed attempts a person looks at it
  last_error      text,                                -- error class only, never payload text
  result          jsonb                                -- counts only
);
CREATE INDEX crm_wa_inbox_pending ON crm_wa_inbox (next_attempt_at) WHERE processed_at IS NULL AND parked_at IS NULL;

-- the customer message log: every channel and direction, live, coexistence history and imported chats
CREATE TABLE crm_messages (
  message_id    text PRIMARY KEY,
  channel       text NOT NULL,
  external_id   text NOT NULL,  -- wamid; a content hash for imported chat-export lines
  direction     text NOT NULL CHECK (direction IN ('in', 'out', 'echo')),  -- echo = staff sent it from the phone app
  source        text NOT NULL CHECK (source IN ('live', 'history', 'import')),
  customer_id   text REFERENCES crm_customers (customer_id),
  type          text NOT NULL,  -- text, image, interactive, button, location, contacts, reaction, unsupported, …
  sent_at       timestamptz NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  text          text,           -- original text or caption
  media         jsonb,          -- [{kind, id, mime_type, sha256, filename, omitted}] - metadata only, never bytes
  context_id    text,           -- the message this one replies to
  lang          text,
  inquiry_id    text,           -- set when folded into an inquiry
  dispatch_id   text,
  labels        jsonb NOT NULL DEFAULT '[]',  -- [{label, confidence, source, sources, evidence, …}]
  label_source  text CHECK (label_source IN ('rules', 'learned', 'claude-session', 'claude', 'manual')),
  model_version bigint,         -- learned model applied, if any
  state         text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'doing', 'done')),
  assignee      text CHECK (char_length(assignee) <= 80),
  note          text CHECK (char_length(note) <= 200),
  status        text,           -- outbound delivery: accepted < sent < delivered < read; failed
  status_at     timestamptz,
  draft         boolean NOT NULL DEFAULT false,  -- waiting in the customer's inquiry draft (debounce)
  data          jsonb NOT NULL DEFAULT '{}',     -- refs, flags (stale, future), location, shared contacts, error codes
  UNIQUE (channel, external_id)
);
CREATE INDEX crm_messages_customer ON crm_messages (customer_id, sent_at DESC);
CREATE INDEX crm_messages_open ON crm_messages (sent_at DESC) WHERE state <> 'done';
CREATE INDEX crm_messages_draft ON crm_messages (customer_id, sent_at) WHERE draft;

-- audit of label and state changes (classifier, Claude session imports, staff)
CREATE TABLE crm_message_label_log (
  id         bigserial PRIMARY KEY,
  message_id text NOT NULL REFERENCES crm_messages (message_id) ON DELETE CASCADE,
  at         timestamptz NOT NULL DEFAULT now(),
  actor      text NOT NULL CHECK (char_length(actor) <= 80),
  source     text NOT NULL,  -- label source of the new labels, or 'state'
  old_labels jsonb,          -- label ids only
  new_labels jsonb,
  old_state  text,
  new_state  text,
  note       text CHECK (char_length(note) <= 200)
);
CREATE INDEX crm_message_label_log_message ON crm_message_label_log (message_id, at DESC);

-- status callbacks, once per (wamid, status); no recipient number
CREATE TABLE crm_wa_status_events (
  wamid  text NOT NULL,
  status text NOT NULL,
  at     timestamptz NOT NULL,
  stale  boolean NOT NULL DEFAULT false,
  data   jsonb NOT NULL,  -- error codes and titles, pricing
  PRIMARY KEY (wamid, status)
);

-- 24 h window per customer: the newest live user message (never echoes, history, imports or our sends)
CREATE TABLE crm_wa_contacts (
  customer_id     text PRIMARY KEY REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  last_inbound_at timestamptz NOT NULL,
  profile_name    text
);

-- consent and suppression (FR-6.10); the newest row per (customer, channel, purpose) is in force
CREATE TABLE crm_consents (
  id          bigserial PRIMARY KEY,
  customer_id text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  channel     text NOT NULL,
  purpose     text NOT NULL CHECK (purpose IN ('marketing', 'service', 'all')),
  status      text NOT NULL CHECK (status IN ('granted', 'revoked')),
  night_ok    boolean NOT NULL DEFAULT false,
  method      text NOT NULL,  -- 'opt_out_keyword', 'wa_button', 'web_form', 'verbal_logged', …
  evidence    text,           -- message id
  recorded_by text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'revoked' OR evidence IS NOT NULL),
  UNIQUE (customer_id, channel, purpose, status, evidence)
);
CREATE INDEX crm_consents_lookup ON crm_consents (customer_id, channel, purpose, at DESC);

-- learned message-label models (messages/learn.ts): token weights, no message text; the newest version is applied
CREATE TABLE crm_classifier_models (
  version    bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL CHECK (char_length(created_by) <= 80),
  examples   integer NOT NULL,
  customers  integer NOT NULL,
  vocabulary integer NOT NULL,
  model      jsonb NOT NULL
);
`,
  },
  {
    version: "005_vis",
    sql: `
-- VIS = VIN positions 10-17, the vehicle identifier (PRD §3 D15, Q34); null = no VIN (never the plate number).
-- lot_key stays the internal listing reference (price, X5, VIN-less lots).
ALTER TABLE crm_lots ADD COLUMN vis text CHECK (vis ~ '^[A-HJ-NPR-Z0-9]{8}$');
UPDATE crm_lots SET vis = data->>'vis' WHERE data->>'vis' ~ '^[A-HJ-NPR-Z0-9]{8}$';
CREATE INDEX crm_lots_vis ON crm_lots (vis) WHERE vis IS NOT NULL;
-- 재고번호: G9's own stock (won at auction or purchased) is numbered by its VIS
ALTER TABLE crm_lots ADD COLUMN stock_no text GENERATED ALWAYS AS (CASE WHEN auction_result IN ('won', 'purchased') THEN vis END) STORED;
CREATE INDEX crm_lots_stock_no ON crm_lots (stock_no) WHERE stock_no IS NOT NULL;
`,
  },
  {
    version: "006_cloud_requests",
    sql: `
-- Requests of the Apps Script screen (cloud/bridge.ts, PRD §3 D16): one row per request id, claimed before the
-- request is applied and finished with its answer. Two passes at once never apply the same request, and a request
-- whose answer file could not be written is answered again from here instead of being applied twice.
CREATE TABLE crm_cloud_requests (
  request_id  text PRIMARY KEY CHECK (request_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  claimed_by  text NOT NULL CHECK (char_length(claimed_by) <= 80),
  claimed_at  timestamptz NOT NULL,
  finished_at timestamptz,
  ok          boolean,
  error       text CHECK (char_length(error) <= 200),
  CHECK ((finished_at IS NULL) = (ok IS NULL))
);
CREATE INDEX crm_cloud_requests_claimed ON crm_cloud_requests (claimed_at);
`,
  },
  {
    version: "007_deals",
    sql: `
-- Deals (PRD §3 D22): one sale to one customer, followed through the 14 stages (storage/deals.ts DEAL_STAGES).
-- Staff move a deal on the Apps Script screen; message labels only suggest the next stage. Amounts are internal values.
CREATE SEQUENCE crm_deal_no;
CREATE TABLE crm_deals (
  deal_id         text PRIMARY KEY CHECK (deal_id ~ '^D-[0-9]{4,}$'),
  customer_id     text NOT NULL REFERENCES crm_customers (customer_id),
  title           text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),  -- the car(s), as staff write it
  stage           smallint NOT NULL CHECK (stage BETWEEN 1 AND 14),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'hold', 'done', 'cancelled')),
  currency        text CHECK (currency ~ '^[A-Z]{3}$'),
  offer_amount    numeric(14, 2) CHECK (offer_amount >= 0),     -- 제시가 (the price agreed with the customer)
  pi_no           text CHECK (char_length(pi_no) <= 40),
  pi_amount       numeric(14, 2) CHECK (pi_amount >= 0),
  received_amount numeric(14, 2) NOT NULL DEFAULT 0 CHECK (received_amount >= 0),  -- sum of confirmed payments
  terms           text CHECK (char_length(terms) <= 200),
  next_action     text CHECK (char_length(next_action) <= 120),
  proposal        jsonb NOT NULL DEFAULT '{}',  -- stage 3: {"stock": at, "price": at}
  docs            jsonb NOT NULL DEFAULT '{}',  -- stage 14: {"export_declaration": {"state", "at"}, "deregistration": …}
  assignee        text CHECK (char_length(assignee) <= 80),
  request_id      text UNIQUE,                  -- the screen request that created it (a retried request creates nothing)
  created_at      timestamptz NOT NULL,
  created_by      text NOT NULL CHECK (char_length(created_by) <= 80),
  updated_at      timestamptz NOT NULL,
  stage_at        timestamptz NOT NULL          -- when the current stage was entered
);
CREATE INDEX crm_deals_customer ON crm_deals (customer_id, created_at DESC);
CREATE INDEX crm_deals_active ON crm_deals (updated_at DESC) WHERE status IN ('open', 'hold');

-- every change of a deal: who, when, what, and the message it rests on
CREATE TABLE crm_deal_events (
  id          bigserial PRIMARY KEY,
  deal_id     text NOT NULL REFERENCES crm_deals (deal_id) ON DELETE CASCADE,
  at          timestamptz NOT NULL,
  actor       text NOT NULL CHECK (char_length(actor) <= 80),
  kind        text NOT NULL CHECK (kind IN ('create', 'stage', 'edit')),
  from_stage  smallint CHECK (from_stage BETWEEN 1 AND 14),
  to_stage    smallint CHECK (to_stage BETWEEN 1 AND 14),
  amount      numeric(14, 2) CHECK (amount > 0),  -- a payment confirmed at this step
  paid_on     date,
  message_id  text,                               -- evidence (crm_messages.message_id)
  note        text CHECK (char_length(note) <= 200),
  data        jsonb NOT NULL DEFAULT '{}',        -- changed fields, proposal / document step
  request_id  text UNIQUE
);
CREATE INDEX crm_deal_events_deal ON crm_deal_events (deal_id, at DESC, id DESC);

-- staff notes on a customer
CREATE TABLE crm_customer_notes (
  id          bigserial PRIMARY KEY,
  customer_id text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  at          timestamptz NOT NULL,
  actor       text NOT NULL CHECK (char_length(actor) <= 80),
  text        text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 200),
  request_id  text UNIQUE
);
CREATE INDEX crm_customer_notes_customer ON crm_customer_notes (customer_id, at DESC);
`,
  },
  {
    version: "008_wa_onboarding",
    sql: `
-- WhatsApp coexistence onboarding (PRD §3 D23, kit 0.8.0): what was connected and when, the app subscription, the one-time
-- contact and history sync requests, and account_update notices. IDs are Meta's numeric ids (not phone numbers); the
-- access token is never stored here (root-only file on the VM).
CREATE TABLE crm_wa_onboarding_events (
  id              bigserial PRIMARY KEY,
  at              timestamptz NOT NULL DEFAULT now(),
  kind            text NOT NULL CHECK (kind IN ('connected', 'subscribed', 'sync_requested', 'account_update')),
  waba_id         text CHECK (waba_id ~ '^[0-9]{5,25}$'),
  phone_number_id text CHECK (phone_number_id ~ '^[0-9]{5,25}$'),
  sync_type       text CHECK (sync_type IN ('smb_app_state_sync', 'history')),
  data            jsonb NOT NULL DEFAULT '{}',  -- Meta request id, account_update event name; no personal data
  actor           text CHECK (char_length(actor) <= 80),
  CHECK ((kind = 'sync_requested') = (sync_type IS NOT NULL))
);
CREATE INDEX crm_wa_onboarding_events_kind ON crm_wa_onboarding_events (kind, at DESC, id DESC);

-- the WhatsApp Business app's address book (field smb_app_state_sync): names staff gave to numbers. Not customers by
-- itself - a number becomes a customer only when it writes; then this name stands in for a missing profile name.
CREATE TABLE crm_wa_address_book (
  phone_digits text PRIMARY KEY CHECK (phone_digits ~ '^[0-9]{6,15}$'),
  full_name    text CHECK (char_length(full_name) <= 200),
  first_name   text CHECK (char_length(first_name) <= 200),
  synced_at    timestamptz NOT NULL,                 -- Meta's timestamp of the newest change applied
  updated_at   timestamptz NOT NULL DEFAULT now()
);
`,
  },
  {
    version: "009_erp_access",
    sql: `
-- ERP access point (PRD §3 D23, Q79; docs/ERP_INTERFACE.md): the link key on the deal and a feed of every deal change.
-- Each crm_deal_events row (create, stage, edit - staff or automatic) gets one outbox row at commit, with the deal as it
-- stood then; deals that exist when this runs get one row each (their latest change). Nothing is sent: an ERP reads
-- the feed (crm erp feed) and acknowledges what it took (crm erp ack).
-- No personal data: the customer is its customer_id only.
ALTER TABLE crm_deals ADD COLUMN erp_ref text UNIQUE CHECK (erp_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$');

CREATE TABLE crm_erp_outbox (
  id         bigserial PRIMARY KEY,
  event_id   bigint NOT NULL UNIQUE REFERENCES crm_deal_events (id) ON DELETE CASCADE,
  deal_id    text NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('create', 'stage', 'edit')),
  deal       jsonb NOT NULL,                     -- the deal when the change committed
  created_at timestamptz NOT NULL DEFAULT now(),
  acked_at   timestamptz,
  acked_by   text CHECK (char_length(acked_by) <= 80)
);
CREATE INDEX crm_erp_outbox_pending ON crm_erp_outbox (id) WHERE acked_at IS NULL;

-- the deal as the feed shows it (no next_action, no assignee: working notes, not for the ERP)
CREATE FUNCTION crm_erp_deal_snapshot(d crm_deals) RETURNS jsonb LANGUAGE sql STABLE AS $fn$
  SELECT jsonb_build_object(
           'deal_id', d.deal_id, 'customer_id', d.customer_id, 'title', d.title, 'stage', d.stage, 'status', d.status,
           'currency', d.currency, 'offer_amount', d.offer_amount, 'pi_no', d.pi_no, 'pi_amount', d.pi_amount,
           'received_amount', d.received_amount, 'terms', d.terms, 'proposal', d.proposal, 'docs', d.docs,
           'erp_ref', d.erp_ref, 'created_at', d.created_at, 'updated_at', d.updated_at, 'stage_at', d.stage_at)
$fn$;

CREATE FUNCTION crm_erp_outbox_capture() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  INSERT INTO crm_erp_outbox (event_id, deal_id, kind, deal)
  SELECT NEW.id, d.deal_id, NEW.kind, crm_erp_deal_snapshot(d) FROM crm_deals d WHERE d.deal_id = NEW.deal_id
  ON CONFLICT (event_id) DO NOTHING;
  RETURN NULL;
END
$fn$;

-- deferred to commit, so the snapshot shows the deal after every statement of the change
CREATE CONSTRAINT TRIGGER crm_erp_outbox_capture AFTER INSERT ON crm_deal_events
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION crm_erp_outbox_capture();

-- deals that already exist (kit 0.7.0): one item each - their latest change, with the deal as it is now - so an ERP that
-- starts reading sees every deal once; their older changes stay out of the feed
INSERT INTO crm_erp_outbox (event_id, deal_id, kind, deal)
SELECT e.id, d.deal_id, e.kind, crm_erp_deal_snapshot(d)
  FROM crm_deals d
  JOIN LATERAL (SELECT x.id, x.kind FROM crm_deal_events x WHERE x.deal_id = d.deal_id ORDER BY x.at DESC, x.id DESC LIMIT 1) e ON true
 ORDER BY e.id;
`,
  },
  {
    version: "010_telegram",
    sql: `
-- Telegram receive (kit 0.9.0, docs/TELEGRAM_CHANNEL_REVIEW.md): a Business-mode "connected bot" on the company Telegram
-- account. Ids, usernames, names and texts are personal data: they stay in this database. The bot token is never stored.
ALTER TABLE crm_customer_identities DROP CONSTRAINT crm_customer_identities_kind_check;
ALTER TABLE crm_customer_identities ADD CONSTRAINT crm_customer_identities_kind_check
  CHECK (kind IN ('wa_id','wa_bsuid','wa_parent_bsuid','wa_username','phone_e164','email','tg_user_id','tg_username'));

-- Telegram webhook bodies. The ingest role crm_tg_ingest may only INSERT and SELECT (id) (deployment grants, setup_crm_vm.sh).
-- update_id is the dedupe key while Telegram may redeliver (it keeps undelivered updates 24 h); the worker sets it to NULL
-- 48 h after the row is finished, because Telegram restarts update ids at random after a week without updates.
CREATE TABLE crm_tg_inbox (
  id bigserial PRIMARY KEY,
  update_id bigint UNIQUE CHECK (update_id >= 0),
  raw bytea NOT NULL,                          -- emptied when the whole update was foreign (another or a denied account)
  received_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),  -- also the lease of a claimed row
  processed_at timestamptz,
  parked_at timestamptz,                       -- after 5 failed attempts (or 7 days of Bot API outage) a person looks at it
  held_connection text,                        -- waiting for the account's decision (\`g9crm tg allow|deny <사용자 ID>\`)
                                               -- or for the Bot API to know the connection
  held_at timestamptz,
  last_error text,                             -- error class only, never payload text
  result jsonb                                 -- counts only
);
CREATE INDEX crm_tg_inbox_pending ON crm_tg_inbox (next_attempt_at) WHERE processed_at IS NULL AND parked_at IS NULL AND held_connection IS NULL;
CREATE INDEX crm_tg_inbox_held ON crm_tg_inbox (held_connection) WHERE held_connection IS NOT NULL;

-- Business connections the bot has seen (business_connection updates, or getBusinessConnection on a cache miss).
CREATE TABLE crm_tg_connections (
  connection_id text PRIMARY KEY,
  owner_user_id bigint NOT NULL,
  owner_chat_id bigint,
  owner_username text,
  owner_name text,
  is_enabled boolean NOT NULL,
  rights jsonb NOT NULL DEFAULT '{}',
  connected_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_tg_connections_owner ON crm_tg_connections (owner_user_id);

-- The allowlist: business accounts (owner user ids) whose chats the CRM records. Anyone can connect a public bot to
-- their own business account, so nothing is recorded for an owner until it is allowed (\`g9crm tg allow <사용자 ID>\`).
CREATE TABLE crm_tg_owners (
  owner_user_id bigint PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('allowed','denied')),
  decided_at timestamptz NOT NULL DEFAULT now(),
  decided_by text NOT NULL
);

-- Telegram profile of a customer (name masking, the 0.9.1 24-hour rule).
CREATE TABLE crm_tg_contacts (
  customer_id text PRIMARY KEY REFERENCES crm_customers(customer_id) ON DELETE CASCADE,
  tg_user_id bigint NOT NULL UNIQUE,
  username text,
  first_name text,
  last_name text,
  language_code text,
  owner_user_id bigint,
  last_inbound_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Attachment downloads (getFile ≤ 20 MB) into the CRM bucket, retried apart from the inbox.
CREATE TABLE crm_tg_media (
  id bigserial PRIMARY KEY,
  message_id text NOT NULL REFERENCES crm_messages(message_id) ON DELETE CASCADE,
  idx integer NOT NULL,
  file_id text NOT NULL,
  file_unique_id text NOT NULL,
  kind text NOT NULL,
  mime_type text,
  size bigint,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','stored','too_large','failed','skipped')),
  attempts integer NOT NULL DEFAULT 0,         -- every try (drives the backoff)
  hard_attempts integer NOT NULL DEFAULT 0,    -- failures about the file only: failed at 5 (temporary errors: 7 days)
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  object_name text,
  sha256 text,
  stored_size bigint,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, idx)
);
CREATE INDEX crm_tg_media_pending ON crm_tg_media (next_attempt_at) WHERE status = 'pending';

-- Deletes that came before their message (inbox rows are retried on their own clocks): the message's external id
-- (b:<account>:<chat>:<message>), so the message is logged already marked deleted when it comes. Kept 8 days.
CREATE TABLE crm_tg_deleted (
  external_id text PRIMARY KEY,
  deleted_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
`,
  },
  {
    version: "011_buyers",
    sql: `
-- Buyers (kit 0.10.0, docs/BUYER_LINK_REVIEW.md, PRD §3 D25): a read-only mirror of the ERP's buyers and contracts,
-- imported from its day-close ledger on Google Drive (no costs, margins, vendors, plate numbers or memos); which CRM
-- customer belongs to which buyer; the company Telegram account's contacts that match buyers (MTProto session); and
-- the send state of approved Telegram messages.
CREATE TABLE crm_erp_imports (
  import_id   bigserial PRIMARY KEY,
  source      text NOT NULL CHECK (source IN ('drive', 'file')),
  file_id     text CHECK (char_length(file_id) <= 200),
  file_name   text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
  close_date  date,
  md5         text CHECK (md5 ~ '^[0-9a-f]{32}$'),
  modified_at timestamptz,
  exported_at timestamptz,
  imported_at timestamptz NOT NULL DEFAULT now(),
  status      text NOT NULL CHECK (status IN ('ok', 'failed')),
  error       text CHECK (char_length(error) <= 300),
  warning     text CHECK (char_length(warning) <= 300),
  buyers      integer NOT NULL DEFAULT 0,
  contracts   integer NOT NULL DEFAULT 0,
  age_bands   jsonb NOT NULL DEFAULT '{"watch": 30, "long": 40, "bad": 60}'
);
CREATE TABLE crm_erp_buyers (
  code      text PRIMARY KEY CHECK (char_length(code) BETWEEN 1 AND 80),
  iso       text CHECK (iso ~ '^[A-Z]{2}$'),
  name      text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  phone     text CHECK (char_length(phone) <= 80),
  messenger text CHECK (char_length(messenger) <= 120),
  email     text CHECK (char_length(email) <= 160),
  phones    text[] NOT NULL DEFAULT '{}',
  aliases   jsonb NOT NULL DEFAULT '[]',
  legacy    boolean NOT NULL DEFAULT false,
  import_id bigint NOT NULL REFERENCES crm_erp_imports (import_id)
);
CREATE INDEX crm_erp_buyers_phones ON crm_erp_buyers USING gin (phones);
CREATE TABLE crm_erp_contracts (
  erp_vid        text PRIMARY KEY CHECK (char_length(erp_vid) BETWEEN 1 AND 80),
  buyer_code     text NOT NULL CHECK (char_length(buyer_code) BETWEEN 1 AND 80),
  contract_no    text CHECK (char_length(contract_no) <= 64),
  contract_date  date,
  model          text CHECK (char_length(model) <= 120),
  year           smallint,
  vin_tail       text CHECK (vin_tail ~ '^[A-Z0-9]{1,6}$'),
  amount_krw     numeric(16, 0),
  amount_usd     numeric(14, 2),
  received_krw   numeric(16, 0) NOT NULL DEFAULT 0,
  last_paid_date date,
  status         text NOT NULL CHECK (status IN ('진행', '완납', '종결')),
  close_kind     text CHECK (close_kind IN ('final', 'terminated')),
  paid_date      date,
  in_date        date,
  out_date       date,
  shipped        boolean NOT NULL DEFAULT false,
  doc            text CHECK (char_length(doc) <= 20),
  import_id      bigint NOT NULL REFERENCES crm_erp_imports (import_id)
);
CREATE INDEX crm_erp_contracts_buyer ON crm_erp_contracts (buyer_code, contract_date DESC);
CREATE INDEX crm_erp_contracts_no ON crm_erp_contracts (contract_no) WHERE contract_no IS NOT NULL;
CREATE TABLE crm_buyer_links (
  customer_id text PRIMARY KEY REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  buyer_code  text CHECK (char_length(buyer_code) BETWEEN 1 AND 80),
  how         text NOT NULL CHECK (how IN ('phone', 'tg_contact', 'manual')),
  by          text NOT NULL CHECK (char_length(by) BETWEEN 1 AND 80),
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_buyer_links_buyer ON crm_buyer_links (buyer_code) WHERE buyer_code IS NOT NULL;
CREATE TABLE crm_tg_account_contacts (
  user_id     text PRIMARY KEY CHECK (user_id ~ '^[1-9][0-9]{0,19}$'),
  access_hash text CHECK (access_hash ~ '^-?[0-9]{1,20}$'),
  phone_e164  text CHECK (phone_e164 ~ '^[1-9][0-9]{6,14}$'),
  first_name  text CHECK (char_length(first_name) <= 128),
  last_name   text CHECK (char_length(last_name) <= 128),
  username    text CHECK (username ~ '^[A-Za-z0-9_]{1,64}$'),
  mutual      boolean NOT NULL DEFAULT false,
  in_contacts boolean NOT NULL DEFAULT true,
  buyer_code  text CHECK (char_length(buyer_code) BETWEEN 1 AND 80),
  match       text CHECK (match IN ('phone', 'username', 'name', 'manual', 'dismissed')),
  score       real,
  seen_at     timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_tg_account_contacts_phone ON crm_tg_account_contacts (phone_e164) WHERE phone_e164 IS NOT NULL;
CREATE INDEX crm_tg_account_contacts_buyer ON crm_tg_account_contacts (buyer_code) WHERE buyer_code IS NOT NULL;
CREATE TABLE crm_tg_account_status (
  id         smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  data       jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE crm_dispatches
  ADD COLUMN send_state      text CHECK (send_state IN ('queued', 'sending', 'sent', 'failed')),
  ADD COLUMN send_attempts   integer NOT NULL DEFAULT 0,
  ADD COLUMN next_send_at    timestamptz,
  ADD COLUMN sent_at         timestamptz,
  ADD COLUMN sent_message_id text CHECK (char_length(sent_message_id) <= 40),
  ADD COLUMN send_error      text CHECK (char_length(send_error) <= 300);
CREATE INDEX crm_dispatches_send ON crm_dispatches (next_send_at) WHERE send_state IN ('queued', 'sending');
`,
  },
  // The web line (web posts hand-off, web drafts; kits 0.6.2 · 0.6.3 · 0.7.1 of branch claude/web-posts-handoff, which
  // recorded them as 007_web_posts / 008_web_drafts - the owner's g9-crm ran one before 0.8.0, see LEGACY_VERSIONS)
  // joined the 0.10.0 line in kit 0.11.0 (PR #2, c5a3a49) as 012_web_posts / 013_web_drafts after 011_buyers. Their SQL
  // stays exactly as 0.11.0 applied it; kit 0.12.0's changes to those tables are in 014_templates.
  {
    version: "012_web_posts",
    sql: `
-- WhatsApp posts the G9 web platform handed to the CRM send gate (web/handoff.ts, PRD §3 D26, transfer X6): one row per
-- (site, post) as fetched from postOutbox, what the CRM made of it and what it reported back with postResult. The row
-- holds the page's address, title and caption only; the recipients are in the post's crm_dispatches rows and only their
-- count goes back to the web. Claimed with the insert, so two passes at once never plan the same post twice.
CREATE TABLE crm_web_posts (
  site_id         text NOT NULL CHECK (site_id ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
  post_id         text NOT NULL CHECK (char_length(post_id) BETWEEN 1 AND 60),
  release_id      text NOT NULL DEFAULT '' CHECK (char_length(release_id) <= 200),
  url             text NOT NULL CHECK (char_length(url) <= 2000),
  title           text NOT NULL CHECK (char_length(title) <= 300),
  caption         text CHECK (char_length(caption) <= 2000),
  posted_at       timestamptz,  -- createdAt on the web
  fetched_at      timestamptz NOT NULL,
  -- crm: a person approves each dispatch; web-key: the web approval-key release counts as the approval (still through
  -- DispatchApprovals: consent re-check, outbox in the same transaction)
  approval        text NOT NULL CHECK (approval IN ('crm', 'web-key')),
  -- queued: dispatches wait for a decision · approved: all decided, at least one approved (outbox; no sender yet) ·
  -- rejected: every dispatch rejected · no-audience: nobody to send to · invalid: no https URL or no title
  state           text NOT NULL CHECK (state IN ('queued', 'approved', 'rejected', 'no-audience', 'invalid')),
  audience_count  integer NOT NULL DEFAULT 0 CHECK (audience_count >= 0),  -- consented WhatsApp customers before the cap
  dispatch_count  integer NOT NULL DEFAULT 0 CHECK (dispatch_count >= 0),  -- dispatches planned (at most the cap)
  report_status   text CHECK (report_status IN ('accepted', 'skipped')),   -- never 'sent': the CRM has no WhatsApp sender
  report_note     text CHECK (char_length(report_note) <= 300),
  reported_at     timestamptz,  -- null while report_status still has to reach the web
  report_attempts integer NOT NULL DEFAULT 0 CHECK (report_attempts >= 0),
  last_error      text CHECK (char_length(last_error) <= 200),  -- operation and HTTP status only
  final           boolean NOT NULL DEFAULT false,  -- 404 / 409 from the web, or 'skipped' reported: nothing more to report
  PRIMARY KEY (site_id, post_id)
);
CREATE INDEX crm_web_posts_open ON crm_web_posts (fetched_at) WHERE NOT final;
`,
  },
  {
    version: "013_web_drafts",
    sql: `
-- Web page drafts the CRM asked the STUDIO VM for over MQ /studio (studio/flow.ts, PRD §3 D27, transfer X7): one row per
-- request id (32 lowercase hex = the message correlation id), what the chain reported (draft.started · data.received ·
-- draft.ready · draft.failed) and the CRM approval (crmApproveDraft on the web, then draft.released on MQ). The row holds
-- reference values only (a photo folder prefix or stock ids), the preview / live addresses and counts - never the
-- approval key, a plate number, a full VIN or customer data.
CREATE TABLE crm_web_drafts (
  request_id     text PRIMARY KEY CHECK (request_id ~ '^[0-9a-f]{32}$'),
  site_id        text NOT NULL CHECK (site_id ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
  reason         text NOT NULL CHECK (reason IN ('manual', 'stock', 'price', 'schedule')),
  ref            jsonb NOT NULL,  -- {photoPrefix} or {stockIds: [VIS, ...]}
  requested_by   text NOT NULL CHECK (char_length(requested_by) BETWEEN 1 AND 80),
  -- requested -> started -> data_received -> ready | failed; ready -> approving -> released | approve_failed (-> approving);
  -- ready | approve_failed | approving -> superseded (a newer CRM draft of the site replaced it on the web: final)
  status         text NOT NULL CHECK (status IN ('requested', 'started', 'data_received', 'ready', 'failed', 'approving', 'released', 'approve_failed', 'superseded')),
  draft_id       text CHECK (draft_id ~ '^[A-Za-z0-9_-]{1,60}$'),
  preview_url    text CHECK (char_length(preview_url) <= 2000),
  version_name   text CHECK (char_length(version_name) <= 200),
  config_version integer CHECK (config_version >= 0),
  expire_time    timestamptz,
  counts         jsonb NOT NULL DEFAULT '{}',  -- data.received and draft.ready counts (vehicles, photos, dropped ...)
  failure_stage  text CHECK (failure_stage IN ('data', 'photos', 'build', 'check', 'deploy', 'register')),
  failure_code   text CHECK (char_length(failure_code) <= 80),
  approve_error  text CHECK (char_length(approve_error) <= 80),  -- the web's refusal code (bad-key, stale, ...) or HTTP status
  approved_by    text CHECK (char_length(approved_by) <= 200),  -- the approver e-mail the web accepted
  approved_at    timestamptz,
  live_url       text CHECK (char_length(live_url) <= 2000),
  release_name   text CHECK (char_length(release_name) <= 300),
  request_sent_at  timestamptz,  -- draft.request confirmed by the broker (null = to be sent again)
  released_sent_at timestamptz,  -- draft.released confirmed by the broker (null while released = to be sent again)
  last_error     text CHECK (char_length(last_error) <= 200),  -- MQ error class only
  events         jsonb NOT NULL DEFAULT '[]',  -- [{type, at}] as the chain reported it (newest 30)
  created_at     timestamptz NOT NULL,
  updated_at     timestamptz NOT NULL
);
CREATE INDEX crm_web_drafts_created ON crm_web_drafts (created_at DESC);
CREATE INDEX crm_web_drafts_unsent ON crm_web_drafts (created_at) WHERE (status = 'requested' AND request_sent_at IS NULL) OR (status = 'released' AND released_sent_at IS NULL);
`,
  },
  {
    version: "014_templates",
    sql: `
-- Boilerplate types (정형 문구, kit 0.12.0, messages/templates.ts): versioned, proposed until a person approves them
-- (Q108); one active version per type. Bodies hold {{variable}} slots, filled on the VM from their sources only.
CREATE TABLE crm_templates (
  type_id     text NOT NULL CHECK (type_id ~ '^T[0-9]{2}$'),
  version     integer NOT NULL CHECK (version >= 1),
  status      text NOT NULL CHECK (status IN ('proposed', 'active', 'retired')),
  purpose     text NOT NULL CHECK (purpose IN ('reply', 'service', 'proposal')),
  name_ko     text NOT NULL CHECK (char_length(name_ko) BETWEEN 1 AND 40),
  bodies      jsonb NOT NULL,          -- {"ko": "...", "en": "..."} with {{variable}} slots
  variables   jsonb NOT NULL,          -- [{name, source, required, format}]
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_by  text CHECK (char_length(decided_by) <= 80),
  decided_at  timestamptz,
  PRIMARY KEY (type_id, version)
);
CREATE UNIQUE INDEX crm_templates_one_active ON crm_templates (type_id) WHERE status = 'active';

-- G9's own seller settings from the ERP day-close ledger (settings.seller - Q110): one row, replaced with each import
-- (erp/buyers.ts). The account goes into a message only through T04; logs and status show its last four digits.
CREATE TABLE crm_erp_seller (
  id             boolean PRIMARY KEY DEFAULT true CHECK (id),
  name           text CHECK (char_length(name) <= 200),
  bank           text CHECK (char_length(bank) <= 200),
  account        text CHECK (char_length(account) <= 200),
  beneficiary    text CHECK (char_length(beneficiary) <= 200),
  swift          text CHECK (char_length(swift) <= 200),
  account_digits text CHECK (account_digits ~ '^[0-9]{0,64}$'),  -- the account reduced to digits (for comparison)
  import_id      bigint,                                          -- crm_erp_imports row it came from
  changed_at     timestamptz,                                     -- when the account last changed between imports
  previous_last4 text CHECK (previous_last4 ~ '^[0-9]{0,4}$')
);

-- The contract currency of each mirror line (the ERP document's terms.currency): T04 states the amount in it, never
-- the won conversion of a contract in another currency. Empty until the next ERP import.
ALTER TABLE crm_erp_contracts ADD COLUMN currency text CHECK (currency ~ '^[A-Z]{3}$');

-- STUDIO page requests made from a customer's conversation or approval card (Q104): whom the page is for. The page
-- link itself goes out only as an approved T11 draft (messages/gates.ts checks the link against these rows).
CREATE TABLE crm_web_draft_links (
  request_id   text NOT NULL REFERENCES crm_web_drafts (request_id) ON DELETE CASCADE,
  customer_id  text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  dispatch_id  text CHECK (char_length(dispatch_id) <= 200),
  created_by   text NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 80),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, customer_id)
);
CREATE INDEX crm_web_draft_links_customer ON crm_web_draft_links (customer_id);

-- The release of a customer's 1:1 page (a CRM request with crm_web_draft_links, kit 0.12.0) is recorded with the state
-- customer-page: no ad, no dispatches (web/handoff.ts). 012_web_posts created the check without it.
ALTER TABLE crm_web_posts DROP CONSTRAINT crm_web_posts_state_check;
ALTER TABLE crm_web_posts ADD CONSTRAINT crm_web_posts_state_check
  CHECK (state IN ('queued', 'approved', 'rejected', 'no-audience', 'invalid', 'customer-page'));
`,
  },
  {
    version: "015_photo_info",
    sql: `
-- The photo info step before a customer's photo page (kit 0.12.3, storage/photo-info.ts): the screen's STUDIO_PHOTOS
-- sends photos.info {stockIds} over MQ /studio, the collector answers photos.ready (counts, flags, a day and a short
-- token per vehicle - studio/contract.ts parseCrmInbound). One row per request id (32 lowercase hex = the message
-- correlation id, derived from the screen's request id); kept 24 hours (the studio service prunes). VIS only - no
-- photo address, object name, plate number or full VIN.
CREATE TABLE crm_photo_info (
  request_id     text PRIMARY KEY CHECK (request_id ~ '^[0-9a-f]{32}$'),
  screen_request text NOT NULL CHECK (char_length(screen_request) BETWEEN 1 AND 200),  -- the Apps Script request id
  customer_id    text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  dispatch_id    text CHECK (char_length(dispatch_id) <= 200),
  vis            text[] NOT NULL CHECK (cardinality(vis) BETWEEN 1 AND 50),
  requested_by   text NOT NULL CHECK (char_length(requested_by) BETWEEN 1 AND 80),
  requested_at   timestamptz NOT NULL,
  sent_at        timestamptz,  -- photos.info confirmed by the broker
  send_error     text CHECK (char_length(send_error) <= 200),  -- why it was not (Korean, no secret)
  answered_at    timestamptz,  -- photos.ready received
  answer         jsonb         -- {at, vehicles, missing} as parsed (the newest envelope time kept)
);
CREATE INDEX crm_photo_info_requested ON crm_photo_info (requested_at);
`,
  },
  {
    version: "016_photo_thumbs",
    sql: `
-- Thumbnails and picks (kit 0.12.4, collector v7.12.18): the screen's STUDIO_THUMBS makes a thumbnail job of 1-10 cars
-- (storage/photo-thumbs.ts) that the fetcher in g9-crm-sync (cloud/thumbs.ts) fills from the collector's X5 thumbs
-- (GET /x5/thumb) into thumbs/<job>/<VIS>/<k>.json of the CRM bucket; STUDIO_PICKS sends the photos a person ticked as
-- photos.extract over MQ /studio (storage/photo-picks.ts) and the collector answers photos.extracted. Lot keys and photo
-- numbers are kept here only (requests to the collector) - never in a state file, on a screen or in a log. Jobs go after
-- 24 hours (the fetcher prunes them with their objects), picks after 30 days (the studio service).
CREATE TABLE crm_thumb_jobs (
  job_id         text PRIMARY KEY CHECK (job_id ~ '^[0-9a-f]{32}$'),
  screen_request text NOT NULL CHECK (char_length(screen_request) BETWEEN 1 AND 200),  -- the Apps Script request id
  customer_id    text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  dispatch_id    text CHECK (char_length(dispatch_id) <= 200),
  vis            text[] NOT NULL CHECK (cardinality(vis) BETWEEN 1 AND 10),
  vis_key        text NOT NULL CHECK (char_length(vis_key) BETWEEN 1 AND 200),  -- the VIS sorted, joined by ","
  requested_by   text NOT NULL CHECK (char_length(requested_by) BETWEEN 1 AND 80),
  created_at     timestamptz NOT NULL,
  state          text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'fetch', 'done', 'failed')),
  error          text CHECK (char_length(error) <= 200),  -- why it failed (Korean)
  done_at        timestamptz,
  cars           jsonb NOT NULL DEFAULT '[]',  -- per VIS its lots as shown: [{vis, lots: [{lot_no, site, photos}], total}] (no lot key)
  photos         int NOT NULL DEFAULT 0,
  fetched        int NOT NULL DEFAULT 0,
  failed         int NOT NULL DEFAULT 0,
  bytes          bigint NOT NULL DEFAULT 0
);
CREATE INDEX crm_thumb_jobs_customer ON crm_thumb_jobs (customer_id, dispatch_id, created_at);
CREATE INDEX crm_thumb_jobs_created ON crm_thumb_jobs (created_at);
CREATE TABLE crm_thumb_photos (
  job_id   text NOT NULL REFERENCES crm_thumb_jobs (job_id) ON DELETE CASCADE,
  vis      text NOT NULL,
  lot_no   int NOT NULL CHECK (lot_no BETWEEN 1 AND 5),  -- the order of the car's lots in the collector's answer
  idx      int NOT NULL CHECK (idx BETWEEN 1 AND 48),    -- the order within the car's shown photos
  lot_key  text NOT NULL CHECK (char_length(lot_key) BETWEEN 1 AND 200),
  seq      int NOT NULL CHECK (seq BETWEEN 1 AND 999),
  state    text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'ok', 'expired', 'pending', 'missing', 'failed', 'cap')),
  bytes    int NOT NULL DEFAULT 0,
  pack     int CHECK (pack BETWEEN 1 AND 48),  -- thumbs/<job>/<VIS>/<pack>.json once written
  PRIMARY KEY (job_id, vis, idx)
);
CREATE TABLE crm_photo_picks (
  pick_id          text PRIMARY KEY CHECK (pick_id ~ '^[0-9a-f]{32}$'),  -- = photos.extract requestId
  draft_request_id text NOT NULL UNIQUE CHECK (draft_request_id ~ '^[0-9a-f]{32}$'),  -- the draft.request that uses them
  screen_request   text NOT NULL UNIQUE CHECK (char_length(screen_request) BETWEEN 1 AND 200),
  customer_id      text NOT NULL REFERENCES crm_customers (customer_id) ON DELETE CASCADE,
  dispatch_id      text CHECK (char_length(dispatch_id) <= 200),
  vehicles         jsonb NOT NULL,  -- what was sent: [{stockId, lot_key, seqs, job, idx}]
  requested_by     text NOT NULL CHECK (char_length(requested_by) BETWEEN 1 AND 80),
  requested_at     timestamptz NOT NULL,
  sent_at          timestamptz,  -- photos.extract confirmed by the broker
  send_error       text CHECK (char_length(send_error) <= 200),
  resent_at        timestamptz,  -- sent once more after 30 minutes without an answer (the studio service)
  answered_at      timestamptz,  -- photos.extracted received
  answer           jsonb,        -- {at, vehicles, missing, error} as parsed (the newest envelope time kept)
  used_at          timestamptz,  -- a STUDIO_REQUEST (picks_request) made its page with them
  used_by_request  text CHECK (char_length(used_by_request) <= 200)
);
CREATE INDEX crm_photo_picks_requested ON crm_photo_picks (requested_at);
`,
  },
  {
    version: "017_customer_pages",
    sql: `
-- STUDIO 0.3.0 customer pages (kit 0.12.4, Catalogue-STUDIO web/README §1.2, owner 2026-10-19): draft.ready says who the
-- page is for (audience - "public" when STUDIO does not say, as before) and, for one customer's page, its id, the address
-- it has once released (…/p/<id>/ on the customer-pages site) and its address on the preview channel (what the approver
-- opens). crmApproveDraft (with the approver's plateChecked) answers the page's address and STUDIO's expiry; the studio
-- service takes the page down with crmRemovePage at the customer's deal end + STUDIO_PAGE_KEEP_DAYS (remove_at, the days
-- it was set with), tries at most 5 times a day (remove_fails since remove_fail_since) and records removed_at - also when
-- the web had nothing left to take down (STUDIO's own expiry). Addresses and codes only - no plate, VIN or customer data.
ALTER TABLE crm_web_drafts
  ADD COLUMN audience          text NOT NULL DEFAULT 'public' CHECK (audience IN ('public', 'customer')),
  ADD COLUMN page_id           text CHECK (page_id ~ '^[0-9a-f]{12}$'),
  ADD COLUMN page_url          text CHECK (char_length(page_url) <= 500),
  ADD COLUMN preview_page_url  text CHECK (char_length(preview_page_url) <= 500),
  ADD COLUMN page_expires_at   timestamptz,  -- STUDIO's own expiry of a released customer page (crmApproveDraft expiresAt)
  ADD COLUMN remove_at         timestamptz,  -- the deal's end + keep days (null: no deal end yet)
  ADD COLUMN remove_keep_days  smallint CHECK (remove_keep_days BETWEEN 1 AND 365),
  ADD COLUMN removed_at        timestamptz,  -- taken down (crmRemovePage, or nothing left to take down on the web)
  ADD COLUMN remove_error      text CHECK (char_length(remove_error) <= 80),  -- the last try's code (busy, release-failed, http-…)
  ADD COLUMN remove_fails      smallint NOT NULL DEFAULT 0 CHECK (remove_fails >= 0),
  ADD COLUMN remove_fail_since timestamptz;
CREATE INDEX crm_web_drafts_customer_pages ON crm_web_drafts (approved_at) WHERE audience = 'customer' AND status = 'released' AND removed_at IS NULL;
`,
  },
  {
    version: "018_marks",
    sql: `
-- AAA inquiry marking and per-customer tracking (kit 0.12.5, collector v7.12.21 - storage/marks.ts, studio/marks.ts): the
-- CRM marks an inquiry's cars at the collector over MQ /studio (mark.set - automatically when a vehicle proposal is
-- approved after this migration, or ticked on the screen's search results), ends it (mark.clear - the customer's deals
-- ended, or [추적 끝]) and lists it (mark.list); the collector answers mark.result · mark.state and sends each inquiry's
-- auction events as track.event. One request row per request id (32 lowercase hex = the message correlation id), one
-- car row per (inquiry, lot) as the CRM asked for it, the events as received (the collector's lot description and
-- 만원 prices - a hammer price for the owner's screen only). Lot keys stay here and in requests to the collector - never
-- in a state file, on a screen or in a log; no plate number or full VIN anywhere.
CREATE TABLE crm_mark_requests (
  request_id     text PRIMARY KEY CHECK (request_id ~ '^[0-9a-f]{32}$'),
  kind           text NOT NULL CHECK (kind IN ('set', 'clear', 'list')),
  source         text NOT NULL CHECK (source IN ('dispatch', 'screen', 'deal_end')),
  screen_request text UNIQUE,                 -- MARK_SET / MARK_CLEAR / MARK_LIST screen request id
  dispatch_id    text UNIQUE,                 -- source dispatch: the approved vehicle proposal
  inquiry_id     text NOT NULL,
  customer_id    text NOT NULL,
  country        text CHECK (country ~ '^[A-Z]{2}$'),
  vehicles       jsonb NOT NULL DEFAULT '[]', -- set: [{lot_key, vis}]
  requested_by   text NOT NULL CHECK (char_length(requested_by) BETWEEN 1 AND 80),
  created_at     timestamptz NOT NULL,
  sent_at        timestamptz,
  send_error     text,
  resent_at      timestamptz,
  answered_at    timestamptz,
  answer         jsonb,
  error          text                         -- the collector's error token
);
CREATE INDEX crm_mark_requests_inquiry ON crm_mark_requests (inquiry_id, created_at DESC);
CREATE TABLE crm_marks (
  inquiry_id  text NOT NULL,
  lot_key     text NOT NULL,
  customer_id text NOT NULL,
  vis         text,
  mark_id     bigint,
  status      text NOT NULL CHECK (status IN ('requested','marked','already','unmarked','not_marked','unknown_lot','no_identity','refused')),
  active      boolean NOT NULL DEFAULT false,
  source      text NOT NULL CHECK (source IN ('dispatch', 'screen')),
  request_id  text NOT NULL,
  since       timestamptz,
  until       timestamptz,
  ended       text CHECK (ended IN ('cleared', 'expired', 'unmarked')),
  created_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL,
  PRIMARY KEY (inquiry_id, lot_key)
);
CREATE INDEX crm_marks_customer ON crm_marks (customer_id);
CREATE INDEX crm_marks_mark ON crm_marks (mark_id);
CREATE TABLE crm_track_events (
  id          bigserial PRIMARY KEY,
  inquiry_id  text NOT NULL,
  customer_id text NOT NULL,
  mark_id     bigint NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('RELIST','PRICE_CHANGE','RESULT','CROSS_LIST','EXPIRED')),
  at          timestamptz NOT NULL,
  lot_key     text,
  vis         text,
  data        jsonb NOT NULL,                 -- {lot, history, price, result, other, expired} as parsed
  request_id  text NOT NULL,
  received_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX crm_track_events_once ON crm_track_events (inquiry_id, mark_id, kind, at, coalesce(lot_key, ''), md5(data::text)); -- two CROSS_LIST of a lot in one second differ in other
CREATE INDEX crm_track_events_customer ON crm_track_events (customer_id, at DESC);
`,
  },
  {
    version: "019_stages13",
    sql: `
-- The 13 stages (kit 0.12.6, owner 2026-10-25 - 인쿼리 · 계약 · 물류; storage/deals.ts DEAL_STAGES · OLD_STAGE_MAP): 10 완납 확인
-- and 11 계약 완료 become 9 대금 완납, 12 선적 대기 · 13 출고 · 14 서류 move one down (11 · 12 · 13), 입고 (10) is new. Every
-- deal whose number changes gets one note event first (actor crm:migrate; data as an edit's: stage from → to); the history
-- (from_stage · to_stage) and every ERP feed row's snapshot - acknowledged or not, as the feed labels them all
-- erp-feed/0.2 and takes their change from the renumbered history - are renumbered with the same map, so a deal's
-- events read in the new table.
ALTER TABLE crm_deals DROP CONSTRAINT crm_deals_stage_check;
ALTER TABLE crm_deal_events DROP CONSTRAINT crm_deal_events_from_stage_check;
ALTER TABLE crm_deal_events DROP CONSTRAINT crm_deal_events_to_stage_check;
UPDATE crm_deal_events SET
  from_stage = CASE WHEN from_stage IN (10, 11) THEN 9 WHEN from_stage >= 12 THEN from_stage - 1 ELSE from_stage END,
  to_stage = CASE WHEN to_stage IN (10, 11) THEN 9 WHEN to_stage >= 12 THEN to_stage - 1 ELSE to_stage END
 WHERE from_stage >= 10 OR to_stage >= 10;
-- the event table's checks go back before the notes: an insert leaves the ERP outbox trigger pending (deferred), and
-- PostgreSQL alters no table with pending trigger events
ALTER TABLE crm_deal_events ADD CONSTRAINT crm_deal_events_from_stage_check CHECK (from_stage BETWEEN 1 AND 13);
ALTER TABLE crm_deal_events ADD CONSTRAINT crm_deal_events_to_stage_check CHECK (to_stage BETWEEN 1 AND 13);
INSERT INTO crm_deal_events (deal_id, at, actor, kind, note, data)
SELECT d.deal_id, now(), 'crm:migrate', 'edit',
       CASE d.stage
         WHEN 10 THEN '단계 표 14 → 13: 10 완납 확인 → 9 대금 완납'
         WHEN 11 THEN '단계 표 14 → 13: 11 계약 완료 → 9 대금 완납'
         WHEN 12 THEN '단계 표 14 → 13: 선적 대기 12 → 11 (번호만)'
         WHEN 13 THEN '단계 표 14 → 13: 출고 13 → 12 (번호만)'
         ELSE '단계 표 14 → 13: 서류 14 → 13 (번호만)'
       END,
       jsonb_build_object('changed', jsonb_build_object('stage', jsonb_build_object('from', d.stage,
         'to', CASE WHEN d.stage IN (10, 11) THEN 9 ELSE d.stage - 1 END)))
  FROM crm_deals d WHERE d.stage >= 10 ORDER BY d.deal_id;
UPDATE crm_deals SET stage = CASE WHEN stage IN (10, 11) THEN 9 ELSE stage - 1 END WHERE stage >= 10;
UPDATE crm_erp_outbox SET deal = jsonb_set(deal, '{stage}',
       to_jsonb(CASE WHEN (deal->>'stage')::int IN (10, 11) THEN 9 ELSE (deal->>'stage')::int - 1 END))
 WHERE jsonb_typeof(deal->'stage') = 'number' AND (deal->>'stage')::int >= 10;
ALTER TABLE crm_deals ADD CONSTRAINT crm_deals_stage_check CHECK (stage BETWEEN 1 AND 13);

-- The ERP's 수출 말소일 (vehicle.deregDate) on the mirror (kit 0.12.6 - the 서류 stage's fact); filled by the next import.
ALTER TABLE crm_erp_contracts ADD COLUMN dereg_date date;
`,
  },
  {
    version: "020_message_stages",
    sql: `
-- Message stages (kit 0.12.6, owner 2026-10-25 - Claude Opus 5.5 at low effort; messages/stages.ts): the deal stage each
-- conversation message belongs to (1-13 of storage/deals.ts DEAL_STAGES, 0 = none), as Claude read it from the message
-- and the messages before it (a redacted copy - messages/dataset.ts redactForLabeling) and as staff corrected it on the
-- screen (MESSAGE_STAGE). Both are kept: the correction is the label, Claude's reading the training data's other
-- half. Suggestions only - nothing moves a deal by itself (owner: "모두 제안"). No message text here.
CREATE TABLE crm_message_stages (
  message_id        text PRIMARY KEY REFERENCES crm_messages (message_id) ON DELETE CASCADE,
  claude_stage      smallint CHECK (claude_stage BETWEEN 0 AND 13),
  claude_confidence real CHECK (claude_confidence BETWEEN 0 AND 1),
  claude_evidence   jsonb NOT NULL DEFAULT '[]',                       -- quotes Claude gave (at most 3, found in the text)
  claude_model      text CHECK (char_length(claude_model) <= 80),
  claude_via        text CHECK (claude_via IN ('live', 'batch')),
  claude_at         timestamptz,
  manual_stage      smallint CHECK (manual_stage BETWEEN 0 AND 13),
  manual_by         text CHECK (char_length(manual_by) <= 80),
  manual_at         timestamptz,
  manual_request    text UNIQUE,                                       -- the MESSAGE_STAGE screen request
  attempts          smallint NOT NULL DEFAULT 0,
  next_at           timestamptz,                                       -- a failed reading is tried again after this
  error             text CHECK (char_length(error) <= 200),
  final             boolean NOT NULL DEFAULT false,                    -- a billed answer without a reading: never asked again
  batch_id          text                                               -- the backfill batch it waits in
);
CREATE INDEX crm_message_stages_batch ON crm_message_stages (batch_id) WHERE batch_id IS NOT NULL;
-- the backfill of past messages through the Message Batches API (crm stages backfill): one row per batch
CREATE TABLE crm_stage_batches (
  batch_id    text PRIMARY KEY CHECK (char_length(batch_id) BETWEEN 1 AND 100),
  created_at  timestamptz NOT NULL,
  created_by  text NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 80),
  requests    int NOT NULL,
  model       text NOT NULL,
  state       text NOT NULL CHECK (state IN ('submitted', 'ended', 'imported', 'failed', 'canceled')),
  checked_at  timestamptz,
  ended_at    timestamptz,
  imported_at timestamptz,
  succeeded   int NOT NULL DEFAULT 0,
  errored     int NOT NULL DEFAULT 0,
  error       text CHECK (char_length(error) <= 300),
  -- the first of a run of 404s (Anthropic does not know the batch - another workspace's key, put right in time?): the
  -- batch is given up once they last 24 h; an answer that knows it again clears it
  not_found_since timestamptz
);
-- every MESSAGE_STAGE screen request applied, kept for good: a request handled again (its claim gone stale after a
-- restart) changes nothing, even after a newer correction of the same message (as crm_deal_events.request_id for deals)
CREATE TABLE crm_message_stage_requests (
  request_id text PRIMARY KEY CHECK (char_length(request_id) BETWEEN 1 AND 100),
  message_id text NOT NULL REFERENCES crm_messages (message_id) ON DELETE CASCADE,
  stage      smallint NOT NULL CHECK (stage BETWEEN 0 AND 13),
  at         timestamptz NOT NULL
);
-- the live calls Anthropic billed (a reading, or an answer that gave none - a refusal, no or malformed structured
-- output): the daily cap counts these, across restarts; kept 2 days. No message id, no text.
CREATE TABLE crm_stage_calls (
  at timestamptz NOT NULL,
  ok boolean NOT NULL
);
CREATE INDEX crm_stage_calls_at ON crm_stage_calls (at);

-- Ad-hoc searches (임의 검색, kit 0.12.6 - the screen's INQUIRY_TEST): every one kept 90 days with who ran it, the
-- redacted text and the result as the screen shows it (no lot key, no customer) - or why it failed; lots: the VIS ->
-- lot key of its hits for the search's photos (SEARCH_THUMBS), never exported.
CREATE TABLE crm_adhoc_searches (
  search_id     text PRIMARY KEY CHECK (search_id ~ '^[A-Za-z0-9_-]{8,64}$'),  -- the screen request id
  at            timestamptz NOT NULL,
  actor         text NOT NULL CHECK (char_length(actor) BETWEEN 1 AND 80),
  text_redacted text NOT NULL,
  aaa_date      date,
  backend       text NOT NULL,
  hits_total    int NOT NULL DEFAULT 0,
  picks         int NOT NULL DEFAULT 0,
  error         text CHECK (char_length(error) <= 300),
  result        jsonb,
  lots          jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX crm_adhoc_searches_at ON crm_adhoc_searches (at DESC);

-- Thumbnails to look at (kit 0.12.6 - SEARCH_THUMBS from a search result): no customer, nothing picked from them; the
-- lot of each car comes with the job (view_lots: VIS -> lot key, from the search) instead of a photo info answer.
ALTER TABLE crm_thumb_jobs ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE crm_thumb_jobs ADD COLUMN purpose text NOT NULL DEFAULT 'pick' CHECK (purpose IN ('pick', 'view'));
ALTER TABLE crm_thumb_jobs ADD COLUMN view_lots jsonb;
ALTER TABLE crm_thumb_jobs ADD CONSTRAINT crm_thumb_jobs_view_shape CHECK (
  (purpose = 'pick' AND customer_id IS NOT NULL AND view_lots IS NULL) OR (purpose = 'view' AND customer_id IS NULL AND view_lots IS NOT NULL));
`,
  },
  {
    version: "021_web_users",
    sql: `
-- Accounts of the dedicated screen (kit 0.12.7, PRD R17 G안 - https://g9-crm.web.app, Google sign-in through Firebase;
-- storage/web-users.ts): the Google accounts that get in and their role. The install's approvers (CRM_CLOUD_APPROVERS)
-- are approvers there without a row; a row decides for its account (sudo g9crm web user add|off). Read on every
-- request: an account turned off is refused from its next request on.
CREATE TABLE crm_web_users (
  email      text PRIMARY KEY CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
  role       text NOT NULL CHECK (role IN ('approver', 'staff', 'viewer')),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
`,
  },
  {
    version: "022_inquiry_no",
    sql: `
-- 탐색번호 (kit 0.12.8, owner 2026-10-25 ② - "탐색번호 형식번호 변경: INQ-신청일자-순번"; storage/repository.ts): every customer
-- inquiry gets a display number INQ-YYMMDD-NNN - YYMMDD the KST day of its created_at (신청일자: the customer's last
-- message of the inquiry), NNN its place in that day from 001 (4 digits and more after 999). inquiry_id (Q-…) stays the
-- key everywhere (X2 origin, the random seed, AAA marks, the outbox, the graph); the number is for the screen and is
-- never sent to a customer. The rows that exist are numbered by created_at, inquiry_id; new rows by the trigger in insert
-- order - the day's highest number + 1 under a per-day advisory lock, so two workers of one day never take the same
-- number (UNIQUE backs it). An upsert of an inquiry that exists keeps its number (its ON CONFLICT update never sets it).
-- 임의 검색 (crm_adhoc_searches) get none. KST has no daylight saving: UTC + 9 hours.
ALTER TABLE crm_inquiries ADD COLUMN inquiry_no text UNIQUE CHECK (inquiry_no ~ '^INQ-[0-9]{6}-[0-9]{3,}$');
WITH n AS (
  SELECT inquiry_id, to_char((created_at AT TIME ZONE 'UTC') + interval '9 hours', 'YYMMDD') AS d,
         row_number() OVER (PARTITION BY to_char((created_at AT TIME ZONE 'UTC') + interval '9 hours', 'YYMMDD') ORDER BY created_at, inquiry_id) AS s
    FROM crm_inquiries
)
UPDATE crm_inquiries i SET inquiry_no = 'INQ-' || n.d || '-' || lpad(n.s::text, greatest(3, length(n.s::text)), '0')
  FROM n WHERE n.inquiry_id = i.inquiry_id;

CREATE FUNCTION crm_inquiry_no() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  day text := to_char((NEW.created_at AT TIME ZONE 'UTC') + interval '9 hours', 'YYMMDD');
  n bigint;
BEGIN
  IF NEW.inquiry_no IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- held to the end of the transaction: a second insert of the same day waits, then reads this one's number
  PERFORM pg_advisory_xact_lock(hashtext('crm_inquiry_no:' || day));
  SELECT coalesce(max(substring(inquiry_no FROM 12)::bigint), 0) + 1 INTO n FROM crm_inquiries WHERE inquiry_no LIKE 'INQ-' || day || '-%';
  NEW.inquiry_no := 'INQ-' || day || '-' || lpad(n::text, greatest(3, length(n::text)), '0');
  RETURN NEW;
END
$fn$;
CREATE TRIGGER crm_inquiry_no BEFORE INSERT ON crm_inquiries FOR EACH ROW EXECUTE FUNCTION crm_inquiry_no();
ALTER TABLE crm_inquiries ALTER COLUMN inquiry_no SET NOT NULL;

-- A deal's inquiry (kit 0.12.8 ② - the 새 거래 dialog's 문의 (탐색번호)): the inquiry it started from (no foreign key - a
-- reference as crm_searches · crm_dispatches keep it) and the 탐색 대상 label as it read when the deal was made
-- ("차종·세대 | 하위군", v6/inquiry-target.ts). Neither goes into the ERP feed (crm_erp_deal_snapshot lists its fields).
ALTER TABLE crm_deals ADD COLUMN inquiry_id text;
ALTER TABLE crm_deals ADD COLUMN target text CHECK (char_length(target) <= 160);
CREATE INDEX crm_deals_inquiry ON crm_deals (inquiry_id) WHERE inquiry_id IS NOT NULL;
`,
  },
  // kit 0.12.9 (owner 2026-10-26, Q169): the setting is gone (no day limit - contracts/src/config.ts), so the value this
  // writes is inert: AgentConfig drops it when it reads the row and the next settings write leaves it out. Kept as applied.
  {
    version: "023_listing_horizon",
    sql: `
-- 출품 창 (kit 0.12.8, owner 2026-10-25 ① - "AAA 날짜 미입력시>경매 진행 중 또는 경매 진행 예정(출품 확정 분) 전체 대상
-- 조회"): listing_horizon_days' default went 7 → 30 (contracts/src/config.ts). The stored config (crm_settings
-- 'agent_config') keeps every key with the default it had when it was written - the admin screen's markup · FX · threshold
-- and \`crm llm-pin --save\` (cred set anthropic) all write it whole - so a VM that saved its settings before 0.12.8 would
-- keep 7. No screen or command ever set this key: a stored 7 is the old default and becomes 30; any other value stays.
UPDATE crm_settings SET value = jsonb_set(value, '{listing_horizon_days}', '30'::jsonb), updated_at = now()
 WHERE key = 'agent_config' AND value->>'listing_horizon_days' = '7';
`,
  },
  {
    version: "024_inquiry_no_underscore",
    sql: `
-- 탐색번호 INQ_YYMMDD-NNN (kit 0.12.9, owner 2026-10-26 - the shape of the ERP's numbers: 견적번호 PI_YYMMDD-NN, 계약번호
-- G9_YYMMDD-NN; a deal reads by the chain 탐색번호 INQ_… → 견적번호 PI_… → 계약번호 G9_…): 022's INQ-YYMMDD-NNN takes an
-- underscore after INQ. The stored numbers are renamed in place (the day and the number of the day stay, so nothing
-- collides: every stored number had the old shape), then the shape CHECK and the insert trigger's prefix follow, and the
-- copies the deals' create events keep (data.inquiry_no - the timeline reads by it after the inquiry has left
-- inquiries.json). An UPDATE of crm_deal_events records nothing in the ERP feed: its capture trigger is AFTER INSERT (009),
-- and the feed's snapshot never carries the inquiry. "_" is a LIKE wildcard: the trigger finds the day's numbers by
-- left(inquiry_no, 11).
ALTER TABLE crm_inquiries DROP CONSTRAINT crm_inquiries_inquiry_no_check;
UPDATE crm_inquiries SET inquiry_no = 'INQ_' || substring(inquiry_no FROM 5) WHERE inquiry_no LIKE 'INQ-%';
ALTER TABLE crm_inquiries ADD CONSTRAINT crm_inquiries_inquiry_no_check CHECK (inquiry_no ~ '^INQ_[0-9]{6}-[0-9]{3,}$');

CREATE OR REPLACE FUNCTION crm_inquiry_no() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  day text := to_char((NEW.created_at AT TIME ZONE 'UTC') + interval '9 hours', 'YYMMDD');
  n bigint;
BEGIN
  IF NEW.inquiry_no IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- held to the end of the transaction: a second insert of the same day waits, then reads this one's number
  PERFORM pg_advisory_xact_lock(hashtext('crm_inquiry_no:' || day));
  SELECT coalesce(max(substring(inquiry_no FROM 12)::bigint), 0) + 1 INTO n FROM crm_inquiries WHERE left(inquiry_no, 11) = 'INQ_' || day || '-';
  NEW.inquiry_no := 'INQ_' || day || '-' || lpad(n::text, greatest(3, length(n::text)), '0');
  RETURN NEW;
END
$fn$;

UPDATE crm_deal_events SET data = jsonb_set(data, '{inquiry_no}', to_jsonb('INQ_' || substring(data->>'inquiry_no' FROM 5)))
 WHERE kind = 'create' AND data->>'inquiry_no' LIKE 'INQ-%';
`,
  },
  {
    version: "025_erp_pi_docs",
    sql: `
-- ERP 거래 단계 (kit 0.12.9, owner 2026-10-26 ① "고객별 ERP 거래 단계 CRM 연동", Q171; erp/ledger.ts · erp/docs.ts): the mirror
-- also holds the ERP's P/I-only documents - each vehicle of one (a 미판매 vehicle under an issued P/I, its own or that of
-- the vehicle it is under: ERP R-13.10 piIssued) is a line with status 견적, without a contract number or date, and with
-- doc_vid: the vehicle that holds its P/I (the representative's own id for itself) - the key of a P/I document the ERP
-- gave no number. Every line gets the document's P/I 발행일 (ctDoc.piDate), 정식 계약일 (ctDoc.finalDate, formal
-- documents) and 견적번호 (ctDoc.piNo, PI_YYMMDD-NN / PI_YYYYMMDD-NN - ERP v133 numbers its P/Is; null before). Read-only
-- like the rest of the mirror (Q89); empty until the next import. crm_deals.erp_ref takes a 견적번호 as it takes a
-- 계약번호 (its CHECK allows both).
ALTER TABLE crm_erp_contracts DROP CONSTRAINT crm_erp_contracts_status_check;
ALTER TABLE crm_erp_contracts ADD CONSTRAINT crm_erp_contracts_status_check CHECK (status IN ('견적', '진행', '완납', '종결'));
ALTER TABLE crm_erp_contracts ADD COLUMN pi_date date;
ALTER TABLE crm_erp_contracts ADD COLUMN final_date date;
ALTER TABLE crm_erp_contracts ADD COLUMN pi_no text CHECK (pi_no ~ '^PI_([0-9]{6}|[0-9]{8})-[0-9]{2,3}$');
ALTER TABLE crm_erp_contracts ADD COLUMN doc_vid text CHECK (char_length(doc_vid) BETWEEN 1 AND 80);
-- a 견적 line is no contract: no number, no contract date, never closed; its document vehicle is known
ALTER TABLE crm_erp_contracts ADD CONSTRAINT crm_erp_contracts_quote_check
  CHECK (status <> '견적' OR (contract_no IS NULL AND contract_date IS NULL AND close_kind IS NULL AND doc_vid IS NOT NULL));
CREATE INDEX crm_erp_contracts_pi_no ON crm_erp_contracts (pi_no) WHERE pi_no IS NOT NULL;
`,
  },
  {
    version: "026_auto_search",
    sql: `
-- 자동 탐색 (kit 0.12.10, owner 2026-10-26 ③ "고객 인쿼리 입력시 > AAA 함수 호출: 고객+조건식 입력 > 조건 부합 차량 데이터
-- 탐색 > 탐색 완료시: 결과 값 > 차량 제시 추천"): each customer inquiry is searched once by itself when it comes in
-- (cloud/bridge.ts autoSearch) and stored as its search by crm:auto - here what came of it: stored (the search, its
-- backend and picks), failed (tried again after 10 minutes, three times in all) or skipped (why: a withdrawn customer, no
-- AAA search on this VM). The reason is the VM's own Korean words - never a customer's text, a lot key or a VIN.
CREATE TABLE crm_auto_searches (
  inquiry_id  text PRIMARY KEY REFERENCES crm_inquiries (inquiry_id) ON DELETE CASCADE,
  state       text NOT NULL CHECK (state IN ('stored', 'failed', 'skipped')),
  search_id   text,
  backend     text CHECK (backend IN ('mq', 'aaa-norm')),
  picks       integer CHECK (picks >= 0),
  reason      text CHECK (char_length(reason) <= 300),
  attempts    integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  next_at     timestamptz,
  at          timestamptz NOT NULL,
  CHECK (state <> 'stored' OR (search_id IS NOT NULL AND backend IS NOT NULL AND picks IS NOT NULL))
);
CREATE INDEX crm_auto_searches_retry ON crm_auto_searches (next_at) WHERE state = 'failed';
`,
  },
  {
    version: "027_studio_approve",
    sql: `
-- 사진 페이지 승인 (kit 0.12.11, owner 2026-10-26 ① "VM 보관 + 로그인 토큰"): an approver's [사진 페이지 승인] on the
-- dedicated address (STUDIO_APPROVE through the bridge) is recorded on the draft row - the address the Firebase token
-- proved, when, the plate · VIN label check and the screen request - and the studio service (g9-crm-studio, the one
-- process that holds the STUDIO 승인키) approves it with crmApproveDraft and closes it (done, and why not in Korean).
-- The key is never here. 4-1: the T11 [링크 보내기] draft the VM prepared by itself once the page was released (its
-- dispatch) or why it did not (the VM's own words) - once per page; the pages released before this kit are marked done.
ALTER TABLE crm_web_drafts
  ADD COLUMN approve_requested_by text CHECK (char_length(approve_requested_by) <= 254),
  ADD COLUMN approve_requested_at timestamptz,
  ADD COLUMN approve_plate_checked boolean,
  ADD COLUMN approve_request_id text CHECK (char_length(approve_request_id) <= 64),
  ADD COLUMN approve_request_done_at timestamptz,
  ADD COLUMN approve_request_error text CHECK (char_length(approve_request_error) <= 300),
  ADD COLUMN auto_link_dispatch_id text CHECK (char_length(auto_link_dispatch_id) <= 120),
  ADD COLUMN auto_link_reason text CHECK (char_length(auto_link_reason) <= 300),
  ADD COLUMN auto_link_at timestamptz;
CREATE INDEX crm_web_drafts_approve_pending ON crm_web_drafts (approve_requested_at)
  WHERE approve_request_id IS NOT NULL AND approve_request_done_at IS NULL;
UPDATE crm_web_drafts SET auto_link_at = now(), auto_link_reason = '키트 0.12.11 전에 배포된 페이지'
 WHERE status = 'released';
`,
  },
  {
    version: "028_message_previews",
    sql: `
-- 고객 사진 보기 (kit 0.12.11 ②, owner 2026-10-26 "고객이 송부한 사진 이미지 또는 문자 이미지 CRM 대화창 확인 불가" → "눌러서 보기 ·
-- 14일"; messages/previews.ts): the screen copy of a customer's image in the CRM bucket (previews/<message_id>/<idx>.json,
-- 600 KB of image at most), one row per attachment - channel-neutral. Kept 14 days: the bucket's lifecycle rule and the
-- worker's hourly prune (rows and objects). source: what the copy was made from - another size of a photo, the stored
-- file itself, an image document's thumbnail.
CREATE TABLE crm_message_previews (
  message_id  text NOT NULL REFERENCES crm_messages (message_id) ON DELETE CASCADE,
  idx         integer NOT NULL CHECK (idx BETWEEN 0 AND 9),
  object_name text NOT NULL CHECK (object_name ~ '^previews/M-[0-9a-f]{16}/[0-9][.]json$'),
  mime        text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  w           integer CHECK (w BETWEEN 1 AND 65535),
  h           integer CHECK (h BETWEEN 1 AND 65535),
  bytes       integer NOT NULL CHECK (bytes BETWEEN 1 AND 600000),
  source      text NOT NULL CHECK (source IN ('photo', 'original', 'thumbnail')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, idx)
);
CREATE INDEX crm_message_previews_created ON crm_message_previews (created_at);
-- Telegram: the size a photo's copy is made from (the largest at most 1280 px and about 450 KB), or an image document's
-- thumbnail - fetched like the file itself (getFile), for customers' attachments only (an echo's stay empty)
ALTER TABLE crm_tg_media ADD COLUMN preview_file_id text;
ALTER TABLE crm_tg_media ADD COLUMN preview_file_unique_id text;
ALTER TABLE crm_tg_media ADD COLUMN preview_size bigint;
ALTER TABLE crm_tg_media ADD COLUMN preview_w integer;
ALTER TABLE crm_tg_media ADD COLUMN preview_h integer;
-- (review) a copy that failed for a temporary reason (the bucket, Telegram's network or 5xx) is made again on a later
-- pass, at most 3 more times: the failed tries, and when the next is due (NULL: none - made, given up, never failed)
ALTER TABLE crm_tg_media ADD COLUMN preview_tries integer NOT NULL DEFAULT 0;
ALTER TABLE crm_tg_media ADD COLUMN preview_retry_at timestamptz;
CREATE INDEX crm_tg_media_preview_retry ON crm_tg_media (preview_retry_at) WHERE preview_retry_at IS NOT NULL;
`,
  },
  {
    version: "029_marks_ledger",
    sql: `
-- ARCHITECTOR P4-3 (D-045 · Q-CRM-001 Q1~Q4; studio/marks-ledger.ts): additive shared-ledger columns and idempotency
-- indexes on 018_marks tables so CRM_MARK_TRANSPORT=mq|dual|ledger (default mq) can propose arch.request
-- (crm.mark_set:<req_id> · crm.mark_clear:<req_id>) onto REQ and project LED_MRK (aaa.mark · aaa.track_event) + LED_REQ
-- into local rows with zero AAA RPCs. Legacy MQ rows (event_id IS NULL, mark_id bigint) keep their exact constraints.
ALTER TABLE crm_mark_requests
  ADD COLUMN request_oid     text CHECK (request_oid ~ '^crm[.]mark_(set|clear):[0-9a-f]{32}$'),
  ADD COLUMN transport       text NOT NULL DEFAULT 'mq' CHECK (transport IN ('mq', 'dual', 'ledger')),
  ADD COLUMN decision_state  text CHECK (decision_state IN ('pending', 'accepted', 'done', 'rejected', 'expired', 'superseded')),
  ADD COLUMN decision_reason text CHECK (char_length(decision_reason) <= 80);
CREATE UNIQUE INDEX crm_mark_requests_request_oid ON crm_mark_requests (request_oid) WHERE request_oid IS NOT NULL;

ALTER TABLE crm_marks
  ADD COLUMN mark_oid         text CHECK (mark_oid ~ '^aaa[.]mark:MK-[0-9A-Za-z_-]+$'),
  ADD COLUMN vehicle_key      text CHECK (vehicle_key ~ '^(VIS:[A-HJ-NPR-Z0-9]{8}|LOT:(kcar|glovis|kolon)[|][^|[:space:]]{1,40}[|][^|[:space:]]{0,20}[|][^|[:space:]]{0,20}[|][^|[:space:]]{1,40})$'),
  ADD COLUMN vehicle_key_prev text CHECK (vehicle_key_prev ~ '^(VIS:[A-HJ-NPR-Z0-9]{8}|LOT:(kcar|glovis|kolon)[|][^|[:space:]]{1,40}[|][^|[:space:]]{0,20}[|][^|[:space:]]{0,20}[|][^|[:space:]]{1,40})$'),
  ADD COLUMN ledger_sync_rev  bigint CHECK (ledger_sync_rev >= 0);
CREATE INDEX crm_marks_mark_oid ON crm_marks (mark_oid) WHERE mark_oid IS NOT NULL;

ALTER TABLE crm_track_events
  ALTER COLUMN mark_id DROP NOT NULL,
  ADD COLUMN event_id text CHECK (char_length(event_id) BETWEEN 1 AND 120),
  ADD COLUMN mark_oid text CHECK (mark_oid ~ '^aaa[.]mark:MK-[0-9A-Za-z_-]+$'),
  ADD CONSTRAINT crm_track_events_mark_ref_check CHECK (mark_id IS NOT NULL OR mark_oid IS NOT NULL);
CREATE UNIQUE INDEX crm_track_events_ledger_once ON crm_track_events (event_id, inquiry_id)
  WHERE event_id IS NOT NULL;
`,
  },
  {
    version: "030_segments_vehicle_clusters",
    sql: `
-- ARCHITECTOR PN-19 (P4-4, D-045, Q-CRM-001 Q5): CRM owns authoritative customer segments (crm.segment:SG-<id> on CUS,
-- 12 P1 fields projected to views.aaa) and maintains a local read-only replica of AAA vehicle clusters
-- (aaa.vehicle_cluster:VC-<id> on NRM, 4 P1 + 2 P2 fields projected to views.crm). Internal spherical k-means customer
-- clusters (v6/clustering.ts) remain decoupled and only enter crm_segments when an operator explicitly saves a segment.
CREATE TABLE crm_segments (
  segment_id       text PRIMARY KEY CHECK (segment_id ~ '^SG-[0-9A-Za-z_-]{1,77}$'),
  name             text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  countries        text[] NOT NULL DEFAULT '{}' CHECK (cardinality(countries) <= 64),
  price_min_man    int CHECK (price_min_man IS NULL OR price_min_man >= 0),
  price_max_man    int CHECK (price_max_man IS NULL OR (price_max_man >= 0 AND (price_min_man IS NULL OR price_min_man <= price_max_man))),
  threshold        double precision NOT NULL DEFAULT 0.70 CHECK (threshold > 0 AND threshold <= 1),
  notify           boolean NOT NULL DEFAULT false,
  note             text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  version          int NOT NULL DEFAULT 1 CHECK (version >= 1),
  active           boolean NOT NULL DEFAULT true,
  baseline_at      timestamptz,
  legacy_group_id  bigint UNIQUE CHECK (legacy_group_id IS NULL OR legacy_group_id > 0),
  sync_rev         bigint NOT NULL DEFAULT 0 CHECK (sync_rev >= 0),
  tombstoned       boolean NOT NULL DEFAULT false,
  ledger_epoch     text CHECK (ledger_epoch IS NULL OR char_length(ledger_epoch) BETWEEN 1 AND 80),
  entry_hash       text CHECK (entry_hash IS NULL OR entry_hash ~ '^[0-9a-f]{64}$'),
  view_fingerprint text CHECK (view_fingerprint IS NULL OR view_fingerprint ~ '^[0-9a-f]{64}$'),
  published_at     timestamptz,
  updated_by       text NOT NULL DEFAULT 'crm' CHECK (char_length(updated_by) BETWEEN 1 AND 120),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_segments_active_idx ON crm_segments (active, updated_at DESC) WHERE NOT tombstoned;
CREATE INDEX crm_segments_unpublished_idx ON crm_segments (updated_at ASC) WHERE published_at IS NULL AND sync_rev >= 1;

CREATE TABLE crm_segment_prefs (
  segment_id text NOT NULL REFERENCES crm_segments (segment_id) ON DELETE CASCADE,
  ord        int NOT NULL CHECK (ord >= 0 AND ord < 200),
  kind       text NOT NULL CHECK (kind IN ('NODE', 'SUB', 'CLUSTER', 'FAMILY', 'MAKER', 'RULE', 'LIKE', 'CGROUP')),
  ref        text NOT NULL CHECK (char_length(ref) BETWEEN 1 AND 160),
  weight     double precision NOT NULL CHECK (weight >= -10 AND weight <= 10 AND weight <> 0),
  PRIMARY KEY (segment_id, ord)
);

CREATE TABLE crm_vehicle_cluster_replica (
  cluster_id       text PRIMARY KEY CHECK (cluster_id ~ '^VC-[0-9A-Za-z_-]{1,77}$'),
  source_epoch     text NOT NULL CHECK (char_length(source_epoch) BETWEEN 1 AND 80),
  sync_rev         bigint NOT NULL CHECK (sync_rev >= 1),
  seq              bigint NOT NULL DEFAULT 0 CHECK (seq >= 0),
  node_d           text NOT NULL CHECK (char_length(node_d) BETWEEN 1 AND 200),
  node_c           text NOT NULL CHECK (char_length(node_c) BETWEEN 1 AND 200),
  ratio_median     double precision CHECK (ratio_median IS NULL OR ratio_median >= 0),
  matches          jsonb NOT NULL DEFAULT '[]',
  feedback         jsonb NOT NULL DEFAULT '[]',
  view_fingerprint text NOT NULL CHECK (view_fingerprint ~ '^[0-9a-f]{64}$'),
  entry_hash       text NOT NULL CHECK (entry_hash ~ '^[0-9a-f]{64}$'),
  synced_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_vehicle_cluster_replica_synced_idx ON crm_vehicle_cluster_replica (synced_at DESC);
`,
  },
  {
    version: "031_kakao_inbox",
    sql: `
-- KakaoTalk receive (docs/KAKAO_REVIEW.md §2): webhook bodies as they arrived. The ingest role crm_kakao_ingest may only
-- INSERT and SELECT (id) (deployment grants, setup_crm_vm.sh). The sender's event format is not fixed yet, so the dedupe
-- key is the SHA-256 of the raw bytes: the same delivery again is a no-op. User keys and texts are personal data: they
-- stay in this database. No API key is stored.
CREATE TABLE crm_kakao_inbox (
  id bigserial PRIMARY KEY,
  event_key text UNIQUE CHECK (event_key ~ '^[0-9a-f]{64}$'),
  raw bytea NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),  -- also the lease of a claimed row
  processed_at timestamptz,
  parked_at timestamptz,                       -- after repeated failures a person looks at it
  last_error text,                             -- error class only, never payload text
  result jsonb                                 -- counts only
);
CREATE INDEX crm_kakao_inbox_pending ON crm_kakao_inbox (next_attempt_at) WHERE processed_at IS NULL AND parked_at IS NULL;
`,
  },
];

/**
 * The names an earlier kit recorded for the same migrations. Kits 0.6.2 · 0.6.3 · 0.7.1 (the web drafts branch) applied
 * the web posts and web drafts tables as 007_web_posts and 008_web_drafts; kit 0.11.0 renamed them to 012 · 013 (the
 * base's 007_deals … 011_buyers took the numbers in between). The SQL never changed, so a database that carries the old
 * names already has the tables: migrate() renames the rows instead of creating the tables again (the owner's 0.11.0
 * install stopped with `relation "crm_web_posts" already exists` on a VM that had run 0.7.1 before 0.8.0).
 */
export const LEGACY_VERSIONS: Readonly<Record<string, string>> = { "007_web_posts": "012_web_posts", "008_web_drafts": "013_web_drafts" };

/**
 * Versions no released kit applied and this line cannot bring up to date: 012_templates is the name the unreleased
 * kit011-i build (this branch's first 0.11.0, before PR #2's 0.11.0 took 012 · 013) recorded for an earlier form of
 * what kit 0.12.0 applies as 014_templates - its SQL differs, so 014_templates would stop at CREATE TABLE crm_templates.
 * The web line's own names 007_web_posts · 008_web_drafts are not here: kits 0.6.2 · 0.6.3 · 0.7.1 were installed (the
 * owner's g9-crm), their tables are the same as 012 · 013, and renameLegacyMigrations() renames those rows.
 */
export const FOREIGN_MIGRATIONS: readonly string[] = ["012_templates"];

/** The database carries FOREIGN_MIGRATIONS: nothing was applied or renamed. */
export class MigrationLineError extends Error {
  constructor(readonly versions: readonly string[]) {
    super(
      `이 DB 에는 이 키트가 올릴 수 없는 마이그레이션이 적용되어 있습니다: ${versions.join(", ")} — 배포하지 않은 개발판(kit011-i, 정형 문구 표를 012_templates 로 적은 판)이 만든 DB 입니다. ` +
        "아무것도 바꾸지 않고 멈췄습니다. 그 판을 설치하기 전의 백업으로 DB 를 되돌린 뒤 다시 실행하거나, 이 DB 를 그대로 둔 채 개발 쪽에 알려 주세요.",
    );
    this.name = "MigrationLineError";
  }
}

const SCHEMA_TABLE = "CREATE TABLE IF NOT EXISTS crm_schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())";

/**
 * Rename the recorded LEGACY_VERSIONS to their current names (an old row whose current name is recorded as well is
 * dropped); returns the [old, current] pairs changed. migrate() runs it first; `crm migrate` runs it to say what it did.
 * Throws MigrationLineError, before any change, on a database that carries FOREIGN_MIGRATIONS.
 * The record table itself is created under the same advisory lock: several processes starting on an empty database at
 * once (the services after a fresh install) would otherwise race on CREATE TABLE IF NOT EXISTS (`duplicate key value
 * violates unique constraint "pg_type_typname_nsp_index"`).
 */
export async function renameLegacyMigrations(db: Db): Promise<Array<[string, string]>> {
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('crm_schema_migrations'))");
    await tx.exec(SCHEMA_TABLE);
    const foreign = await tx.query<{ version: string }>("SELECT version FROM crm_schema_migrations WHERE version = ANY($1::text[]) ORDER BY version", [[...FOREIGN_MIGRATIONS]]);
    if (foreign.rows.length) throw new MigrationLineError(foreign.rows.map((r) => r.version));
    const renamed: Array<[string, string]> = [];
    for (const [old, current] of Object.entries(LEGACY_VERSIONS)) {
      const has = await tx.query("SELECT 1 FROM crm_schema_migrations WHERE version = $1", [old]);
      if (!has.rows.length) continue;
      const dup = await tx.query("SELECT 1 FROM crm_schema_migrations WHERE version = $1", [current]);
      if (dup.rows.length) await tx.query("DELETE FROM crm_schema_migrations WHERE version = $1", [old]);
      else await tx.query("UPDATE crm_schema_migrations SET version = $2 WHERE version = $1", [old, current]);
      renamed.push([old, current]);
    }
    return renamed;
  });
}

/**
 * Apply pending migrations (after renaming legacy version names); returns the versions applied now. Throws
 * MigrationLineError, before any change, on a database of another line.
 */
export async function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): Promise<string[]> {
  await renameLegacyMigrations(db);
  const applied: string[] = [];
  for (const m of migrations) {
    const done = await db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('crm_schema_migrations'))");
      const seen = await tx.query("SELECT 1 FROM crm_schema_migrations WHERE version = $1", [m.version]);
      if (seen.rows.length) return false;
      try {
        await tx.exec(m.sql);
      } catch (e) {
        // which migration failed, and the database's own reason (the usual one: a table made under another name)
        throw new Error(`마이그레이션 ${m.version} 적용 실패: ${(e as Error).message}`, { cause: e });
      }
      await tx.query("INSERT INTO crm_schema_migrations (version) VALUES ($1)", [m.version]);
      return true;
    });
    if (done) applied.push(m.version);
  }
  return applied;
}
