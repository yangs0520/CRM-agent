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
