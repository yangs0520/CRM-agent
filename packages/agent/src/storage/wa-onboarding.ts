/**
 * WhatsApp coexistence onboarding records (PRD §3 D23, migration 008): the connection made through the Embedded Signup
 * page, the app subscription to the WABA, the one-time contact and history sync requests and the account_update notices
 * the worker receives. The CLI (whatsapp/cli.ts) reads them to refuse a second history sync, a sync after the 24-hour
 * window or a sync before any webhook has arrived.
 *
 * Meta's ids only - never a phone number, a name or the access token.
 */
import type { Db, Queryable } from "./db.js";
import { entryIsOurs, type EntryLike } from "../whatsapp/ours.js";

export const ONBOARDING_KINDS = ["connected", "subscribed", "sync_requested", "account_update"] as const;
export type OnboardingKind = (typeof ONBOARDING_KINDS)[number];
export const SYNC_TYPES = ["smb_app_state_sync", "history"] as const;
export type SyncType = (typeof SYNC_TYPES)[number];
export const META_ID_RE = /^[0-9]{5,25}$/u;
/** Contacts and history can be requested within 24 hours of connecting (Meta); after that, offboard and connect again. */
export const SYNC_WINDOW_HOURS = 24;

export interface OnboardingEvent {
  id: string;
  at: string;
  kind: OnboardingKind;
  waba_id: string | null;
  phone_number_id: string | null;
  sync_type: SyncType | null;
  data: Record<string, unknown>;
  actor: string | null;
}

export interface NewOnboardingEvent {
  kind: OnboardingKind;
  at?: string;
  waba_id?: string | null;
  phone_number_id?: string | null;
  sync_type?: SyncType | null;
  data?: Record<string, unknown>;
  actor?: string | null;
}

interface Row {
  id: string;
  at: Date | string;
  kind: OnboardingKind;
  waba_id: string | null;
  phone_number_id: string | null;
  sync_type: SyncType | null;
  data: Record<string, unknown> | string | null;
  actor: string | null;
}

const COLUMNS = "id::text AS id, at, kind, waba_id, phone_number_id, sync_type, data, actor";

const toEvent = (r: Row): OnboardingEvent => ({
  id: r.id,
  at: new Date(r.at).toISOString(),
  kind: r.kind,
  waba_id: r.waba_id,
  phone_number_id: r.phone_number_id,
  sync_type: r.sync_type,
  data: typeof r.data === "string" ? (JSON.parse(r.data) as Record<string, unknown>) : (r.data ?? {}),
  actor: r.actor,
});

export class WaOnboardingRepository {
  constructor(readonly db: Db) {}

  async add(e: NewOnboardingEvent, q: Queryable = this.db): Promise<OnboardingEvent> {
    if (!(ONBOARDING_KINDS as readonly string[]).includes(e.kind)) throw new Error(`unknown onboarding kind ${e.kind}`);
    for (const id of [e.waba_id, e.phone_number_id]) if (id != null && !META_ID_RE.test(id)) throw new Error("Meta ids are 5-25 digits");
    const { rows } = await q.query<Row>(
      `INSERT INTO crm_wa_onboarding_events (at, kind, waba_id, phone_number_id, sync_type, data, actor)
       VALUES (coalesce($1::timestamptz, now()), $2, $3, $4, $5, $6, $7) RETURNING ${COLUMNS}`,
      [e.at ?? null, e.kind, e.waba_id ?? null, e.phone_number_id ?? null, e.sync_type ?? null, JSON.stringify(e.data ?? {}), e.actor ?? null],
    );
    return toEvent(rows[0]!);
  }

  /** The newest connection (kind connected), or null before the first one. */
  async latestConnection(): Promise<OnboardingEvent | null> {
    const { rows } = await this.db.query<Row>(`SELECT ${COLUMNS} FROM crm_wa_onboarding_events WHERE kind = 'connected' ORDER BY at DESC, id DESC LIMIT 1`);
    return rows[0] ? toEvent(rows[0]) : null;
  }

  /** Events recorded after `afterId` (a connection's id), oldest first. */
  async eventsAfter(afterId: string, limit = 200): Promise<OnboardingEvent[]> {
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM crm_wa_onboarding_events WHERE id > $1::bigint ORDER BY id LIMIT $2`,
      [afterId, limit],
    );
    return rows.map(toEvent);
  }

  /** The sync request of `syncType` made after connection `connectionId`, if any. */
  async syncRequestedAfter(connectionId: string, syncType: SyncType): Promise<OnboardingEvent | null> {
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM crm_wa_onboarding_events WHERE kind = 'sync_requested' AND sync_type = $2 AND id > $1::bigint ORDER BY id LIMIT 1`,
      [connectionId, syncType],
    );
    return rows[0] ? toEvent(rows[0]) : null;
  }

  /** Newest events of any kind, newest first (wa-status). */
  async recent(limit = 20): Promise<OnboardingEvent[]> {
    const { rows } = await this.db.query<Row>(`SELECT ${COLUMNS} FROM crm_wa_onboarding_events ORDER BY id DESC LIMIT $1`, [limit]);
    return rows.map(toEvent);
  }

  /**
   * The newest webhook body stored after `since` that carries an entry of `wabaId` (whatsapp/ours.ts - a partner
   * account_update naming it counts too; signature already checked by the webhook): proof that Meta delivers this account's webhooks to the CRM. Looks at the `scan` newest rows' ids first
   * and reads their bodies one at a time, newest first - in account mode the newest row almost always matches, so a
   * status line never pulls hundreds of bodies (up to 3.5 MiB each).
   */
  async webhookSeenSince(wabaId: string, since: string, scan = 500): Promise<{ inbox_id: string; received_at: string } | null> {
    const { rows: ids } = await this.db.query<{ id: string; received_at: Date | string }>(
      "SELECT id::text AS id, received_at FROM crm_wa_inbox WHERE received_at > $1::timestamptz ORDER BY id DESC LIMIT $2",
      [since, scan],
    );
    for (const r of ids) {
      const { rows } = await this.db.query<{ raw: Uint8Array }>("SELECT raw FROM crm_wa_inbox WHERE id = $1::bigint", [r.id]);
      if (!rows[0]) continue; // purged meanwhile
      let body: unknown;
      try {
        body = JSON.parse(Buffer.from(rows[0].raw).toString("utf8"));
      } catch {
        continue;
      }
      const entries = (body as { entry?: unknown } | null)?.entry;
      if (Array.isArray(entries) && entries.some((e) => entryIsOurs(e as EntryLike | null, wabaId))) {
        return { inbox_id: r.id, received_at: new Date(r.received_at).toISOString() };
      }
    }
    return null;
  }
}
