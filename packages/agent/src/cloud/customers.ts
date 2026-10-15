/**
 * state/customers.json for the Apps Script screen (PRD §3 D22): the customers the screen's 대화 · 고객 로그 · 거래 진행
 * views list, with their 24-hour window, consent, message counts, deals (14 stages) and their events, staff notes and
 * the CRM's own messages to them (dispatches: offers and drafts written on the screen).
 *
 * Which customers: those with a message or an inquiry in the last 14 days, a deal in progress or changed in the last 90
 * days, a note in the last 14 days, or a dispatch waiting for approval - the most recently active 500. Names are shown
 * as stored (the screen already shows them on approval cards); numbers and Telegram user ids only as their last four
 * digits, never a Telegram username. Note texts are what staff typed on the screen. Dispatch bodies are the exact
 * messages the customer would get.
 */
import { DealRepository, type CustomerNote, type Deal, type DealEvent } from "../storage/deals.js";
import type { Db } from "../storage/db.js";
import { last4 } from "./inquiries.js";

export const CUSTOMER_DAYS = 14;
export const DEAL_DAYS = 90;
export const CUSTOMER_LIMIT = 500;
export const WINDOW_HOURS = 24;
/** The CRM's messages to a customer kept in customers.json (newest first, within CUSTOMER_DAYS). */
export const DISPATCHES_PER_CUSTOMER = 20;
export const MAX_DISPATCH_BODY = 4096;

export interface CloudCustomerCard {
  customer_id: string;
  name: string | null;
  phone_last4: string | null;
  /** The last four digits of the Telegram user id (a Telegram customer has no phone); never the username. */
  tg_last4: string | null;
  country: string | null;
  lang: string | null;
  channel: string | null;
  quote_currency: string | null;
  /** When the CRM recorded the customer (else its first message). */
  since: string | null;
  /**
   * The newest live message from the customer on the customer's channel: WhatsApp (crm_wa_contacts; the 24-hour window
   * is open until this + 24 h) or Telegram (crm_tg_contacts; nothing is sent on Telegram before kit 0.9.2).
   */
  last_in_at: string | null;
  /** The newest consent record (purpose all or service): granted, revoked, or none recorded. */
  consent: "granted" | "revoked" | null;
  counts: { in: number; out: number; echo: number; open: number; inquiries: number; dispatches: number };
  /** The newest activity (message, inquiry, deal change, note, dispatch) - the list order. */
  last_at: string | null;
}

export type CloudDeal = Deal;
export type CloudDealEvent = DealEvent;
export type CloudNote = CustomerNote;

export interface CloudCustomerDispatch {
  dispatch_id: string;
  customer_id: string;
  /** draft = written on the screen (MESSAGE_DRAFT); offer = lots the CRM proposes after a search. */
  kind: "draft" | "offer";
  status: string;
  created_at: string | null;
  decided_at: string | null;
  decided_by: string | null;
  /** The exact message the customer would get (cut at 4,096 characters). */
  body: string;
  lots: number;
}

export interface CloudCustomers {
  schema_version: 1;
  generated_at: string;
  days: number;
  window_hours: number;
  customers: CloudCustomerCard[];
  deals: CloudDeal[];
  events: CloudDealEvent[];
  notes: CloudNote[];
  dispatches: CloudCustomerDispatch[];
}

const iso = (v: Date | string | null | undefined): string | null => (v === null || v === undefined || v === "" ? null : new Date(v).toISOString());

export async function buildCustomers(db: Db, now: Date): Promise<CloudCustomers> {
  const generated_at = now.toISOString();
  const since = new Date(now.getTime() - CUSTOMER_DAYS * 86_400_000).toISOString();
  const dealSince = new Date(now.getTime() - DEAL_DAYS * 86_400_000).toISOString();
  const deals = new DealRepository(db);
  const listed = await deals.listDeals(dealSince);

  // customers with recent activity, newest first
  const { rows: active } = await db.query<{ customer_id: string; last_at: Date | string }>(
    `SELECT customer_id, max(at) AS last_at FROM (
       SELECT customer_id, sent_at AS at FROM crm_messages WHERE customer_id IS NOT NULL AND sent_at >= $1
       UNION ALL SELECT customer_id, created_at FROM crm_inquiries WHERE created_at >= $1
       UNION ALL SELECT customer_id, updated_at FROM crm_deals WHERE status IN ('open', 'hold') OR updated_at >= $2
       UNION ALL SELECT customer_id, at FROM crm_customer_notes WHERE at >= $1
       UNION ALL SELECT data->'recipient_ids'->>0, created_at FROM crm_dispatches WHERE status = 'pending_approval' OR created_at >= $1
     ) a WHERE customer_id IS NOT NULL AND customer_id IN (SELECT customer_id FROM crm_customers)
     GROUP BY customer_id ORDER BY max(at) DESC, customer_id LIMIT $3`,
    [since, dealSince, CUSTOMER_LIMIT],
  );
  const ids = active.map((r) => r.customer_id);
  const lastAt = new Map(active.map((r) => [r.customer_id, iso(r.last_at)]));
  if (!ids.length) return { schema_version: 1, generated_at, days: CUSTOMER_DAYS, window_hours: WINDOW_HOURS, customers: [], deals: [], events: [], notes: [], dispatches: [] };

  const { rows: cards } = await db.query<{
    customer_id: string; name: string | null; phone: string | null; country: string | null; language: string | null; channel: string | null; quote_currency: string | null;
    created_at: Date | string | null; last_inbound_at: Date | string | null; tg_user_id: string | null; consent: string | null;
    n_in: number; n_out: number; n_echo: number; n_open: number; n_inq: number; n_disp: number;
  }>(
    `SELECT c.customer_id, c.data->>'name' AS name, c.data->>'phone' AS phone, c.country, c.data->>'language' AS language, c.channel,
            c.data->>'quote_currency' AS quote_currency,
            coalesce(c.created_at, (SELECT min(m.sent_at) FROM crm_messages m WHERE m.customer_id = c.customer_id)) AS created_at,
            CASE WHEN lower(c.channel) = 'telegram' THEN t.last_inbound_at ELSE w.last_inbound_at END AS last_inbound_at, t.tg_user_id::text AS tg_user_id,
            (SELECT status FROM crm_consents k WHERE k.customer_id = c.customer_id AND k.purpose IN ('all', 'service') ORDER BY k.at DESC, k.id DESC LIMIT 1) AS consent,
            (SELECT count(*) FILTER (WHERE direction = 'in') FROM crm_messages m WHERE m.customer_id = c.customer_id)::int AS n_in,
            (SELECT count(*) FILTER (WHERE direction = 'out') FROM crm_messages m WHERE m.customer_id = c.customer_id)::int AS n_out,
            (SELECT count(*) FILTER (WHERE direction = 'echo') FROM crm_messages m WHERE m.customer_id = c.customer_id)::int AS n_echo,
            (SELECT count(*) FILTER (WHERE direction = 'in' AND state = 'open') FROM crm_messages m WHERE m.customer_id = c.customer_id)::int AS n_open,
            (SELECT count(*) FROM crm_inquiries q WHERE q.customer_id = c.customer_id)::int AS n_inq,
            (SELECT count(*) FROM crm_dispatches d WHERE d.data->'recipient_ids' @> jsonb_build_array(c.customer_id))::int AS n_disp
       FROM crm_customers c LEFT JOIN crm_wa_contacts w ON w.customer_id = c.customer_id
       LEFT JOIN crm_tg_contacts t ON t.customer_id = c.customer_id
      WHERE c.customer_id = ANY($1::text[])`,
    [ids],
  );
  const byId = new Map(cards.map((r) => [r.customer_id, r]));
  const customers: CloudCustomerCard[] = ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    return [{
      customer_id: r.customer_id,
      name: r.name,
      phone_last4: last4(r.phone),
      tg_last4: last4(r.tg_user_id),
      country: r.country,
      lang: r.language,
      channel: r.channel,
      quote_currency: r.quote_currency,
      since: iso(r.created_at),
      last_in_at: iso(r.last_inbound_at),
      consent: r.consent === "granted" || r.consent === "revoked" ? r.consent : null,
      counts: { in: r.n_in, out: r.n_out, echo: r.n_echo, open: r.n_open, inquiries: r.n_inq, dispatches: r.n_disp },
      last_at: lastAt.get(id) ?? null,
    }];
  });
  const listedIds = new Set(customers.map((c) => c.customer_id));
  const dealList = listed.filter((d) => listedIds.has(d.customer_id));

  const { rows: disp } = await db.query<{ dispatch_id: string; customer_id: string; data: Record<string, unknown>; status: string; created_at: Date | string; decided_at: Date | string | null; decided_by: string | null }>(
    `SELECT dispatch_id, customer_id, data, status, created_at, decided_at, decided_by FROM (
       SELECT dispatch_id, data->'recipient_ids'->>0 AS customer_id, data, status, created_at, decided_at, decided_by,
              row_number() OVER (PARTITION BY data->'recipient_ids'->>0 ORDER BY created_at DESC, dispatch_id DESC) AS n
         FROM crm_dispatches WHERE data->'recipient_ids'->>0 = ANY($1::text[]) AND (status = 'pending_approval' OR created_at >= $2)
     ) x WHERE n <= $3 ORDER BY created_at DESC, dispatch_id DESC`,
    [[...listedIds], since, DISPATCHES_PER_CUSTOMER],
  );
  const dispatches: CloudCustomerDispatch[] = disp.map((d) => ({
    dispatch_id: d.dispatch_id,
    customer_id: d.customer_id,
    kind: d.data.kind === "draft" ? "draft" : "offer",
    status: d.status,
    created_at: iso(d.created_at),
    decided_at: iso(d.decided_at),
    decided_by: d.decided_by,
    body: String(d.data.body ?? "").slice(0, MAX_DISPATCH_BODY),
    lots: Array.isArray(d.data.lot_keys) ? d.data.lot_keys.length : 0,
  }));

  return {
    schema_version: 1,
    generated_at,
    days: CUSTOMER_DAYS,
    window_hours: WINDOW_HOURS,
    customers,
    deals: dealList,
    events: await deals.listEvents(dealList.map((d) => d.deal_id)),
    notes: await deals.listNotes([...listedIds]),
    dispatches,
  };
}
