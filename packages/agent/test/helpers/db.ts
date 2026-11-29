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
       crm_dispatches, crm_outbox, crm_customer_vectors, crm_customer_blocks, crm_agent_state, crm_searches,
       crm_customer_identities, crm_customer_merge_candidates, crm_wa_inbox, crm_messages, crm_message_label_log,
       crm_wa_status_events, crm_wa_contacts, crm_consents, crm_classifier_models, crm_cloud_requests, crm_deals, crm_deal_events,
       crm_customer_notes, crm_wa_onboarding_events, crm_wa_address_book, crm_erp_outbox,
       crm_tg_inbox, crm_tg_connections, crm_tg_owners, crm_tg_contacts, crm_tg_media, crm_tg_deleted,
       crm_erp_imports, crm_erp_buyers, crm_erp_contracts, crm_buyer_links, crm_tg_account_contacts, crm_tg_account_status,
       crm_web_posts, crm_web_drafts, crm_templates, crm_erp_seller, crm_web_draft_links, crm_photo_info,
       crm_mark_requests, crm_marks, crm_track_events, crm_message_stages, crm_stage_batches, crm_message_stage_requests,
       crm_stage_calls, crm_adhoc_searches, crm_web_users, crm_message_previews,
       crm_segments, crm_segment_prefs, crm_vehicle_cluster_replica, crm_kakao_inbox
       RESTART IDENTITY CASCADE;
     ALTER SEQUENCE crm_deal_no RESTART WITH 1`,
  );
}
