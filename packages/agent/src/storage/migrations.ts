/**
 * CRM schema (PRD §3 D5: PostgreSQL dedicated to the CRM). Applied in order, each
 * in one transaction under an advisory lock; applied versions are recorded in
 * crm_schema_migrations. Never edit a released migration - add the next one.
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
  // 007_deals (kit 0.7.0) and 012_web_posts (kit 0.6.2) were released from two branches with the same number. Both
  // stay as they are: versions are recorded whole, so a database from either kit gets only the ones it lacks (kit 0.7.1).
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
];

/** Apply pending migrations; returns the versions applied now. */
export async function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): Promise<string[]> {
  await db.exec("CREATE TABLE IF NOT EXISTS crm_schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const applied: string[] = [];
  for (const m of migrations) {
    const done = await db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('crm_schema_migrations'))");
      const seen = await tx.query("SELECT 1 FROM crm_schema_migrations WHERE version = $1", [m.version]);
      if (seen.rows.length) return false;
      await tx.exec(m.sql);
      await tx.query("INSERT INTO crm_schema_migrations (version) VALUES ($1)", [m.version]);
      return true;
    });
    if (done) applied.push(m.version);
  }
  return applied;
}
