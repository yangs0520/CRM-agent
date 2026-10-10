/** One in-process PostgreSQL per test file (starting PGlite is the slow part); tables are emptied between tests. */
import { migrate, openPglite, type Db } from "../../src/storage/index.js";

export async function openTestDb(): Promise<Db> {
  const db = await openPglite();
  await migrate(db);
  return db;
}

export async function resetTestDb(db: Db): Promise<void> {
  await db.exec(
    `TRUNCATE crm_settings, crm_admin_log, crm_customers, crm_lots, crm_inquiries, crm_purchases, crm_feedback,
       crm_dispatches, crm_outbox, crm_customer_vectors, crm_customer_blocks, crm_agent_state, crm_searches RESTART IDENTITY CASCADE`,
  );
}
