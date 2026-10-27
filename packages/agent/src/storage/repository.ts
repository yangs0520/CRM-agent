/**
 * CRM records in PostgreSQL. Each row keeps the validated domain object (data jsonb);
 * typed columns serve lookups. A dispatch waits for a person's approval (PRD Q24); the
 * approval and its outbox message are written in one transaction (PRD §3 R3).
 */
import { Customer, FeedbackEvent, Inquiry, normalizeVis, Purchase, Vehicle, type CustomerInput, type FeedbackEventInput, type InquiryInput, type PurchaseInput, type VehicleInput } from "@crm/contracts";
import { TOTAL_DIM } from "@crm/encoding";
import type { Db, Queryable } from "./db.js";

const json = (v: unknown): string => JSON.stringify(v);

/**
 * INQ_YYMMDD-NNN (migration 022_inquiry_no; kit 0.12.9's 024_inquiry_no_underscore put the underscore after INQ, the shape
 * of the ERP's PI_YYMMDD-NN · G9_YYMMDD-NN): the KST day of the inquiry, its place in the day from 001.
 */
export const INQUIRY_NO_RE = /^INQ_[0-9]{6}-[0-9]{3,}$/u;

/**
 * The 탐색번호 of these inquiries (kit 0.12.8 - the screen shows it next to every inquiry id): inquiry_id -> INQ_…;
 * ids with no inquiry are left out.
 */
export async function inquiryNos(q: Queryable, ids: readonly string[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x) => typeof x === "string" && x))];
  if (!list.length) return new Map();
  const { rows } = await q.query<{ inquiry_id: string; inquiry_no: string }>("SELECT inquiry_id, inquiry_no FROM crm_inquiries WHERE inquiry_id = ANY($1::text[])", [list]);
  return new Map(rows.map((r) => [r.inquiry_id, r.inquiry_no]));
}

export interface DispatchRecord {
  dispatch_id: string;
  inquiry_id: string | null;
  channel: string;
  created_at: string;
  [k: string]: unknown;
}

export type DispatchStatus = "pending_approval" | "approved" | "rejected";

/** A stored dispatch with its approval state. */
export interface DispatchRow extends Record<string, unknown> {
  dispatch_id: string;
  status: DispatchStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

/**
 * send_error of a Telegram send cancelled before it went (kit 0.12.11 - DISPATCH_CANCEL, v6/approvals.ts cancel): the
 * tg-user sender's own failures never say it.
 */
export const SEND_CANCELLED = "보내기 전에 취소함";

/**
 * SQL: the dispatch `alias` was not cancelled before it went (send_error SEND_CANCELLED) - and, with `now` (an SQL
 * expression of the time), is not a Telegram send still inside its cancel window (queued, next_send_at after `now`):
 * what reads approved offers as sent ones (the AAA marking, the deal moves) waits until the window is over. The text
 * holds no quote.
 */
export function notCancelledSql(alias: string, now?: string): string {
  const cancelled = `(${alias}.send_state IS DISTINCT FROM 'failed' OR ${alias}.send_error IS DISTINCT FROM '${SEND_CANCELLED}')`;
  return now ? `${cancelled} AND (${alias}.send_state IS DISTINCT FROM 'queued' OR ${alias}.next_send_at <= ${now})` : cancelled;
}

/** The send columns of a dispatch that decide its cancel window (cancelWindowEnd). */
export interface SendWindowColumns {
  status: string;
  send_state: string | null;
  send_attempts: number | string | null;
  send_error: string | null;
  next_send_at: Date | string | null;
}

/**
 * Kit 0.12.11 review (L3 · L4): when the cancel window of an approved Telegram send ends (next_send_at, ISO) while it may
 * still be cancelled - queued and never taken by the tg-user sender: no attempt counted (a NETWORK failure or a claim
 * left over may have gone out after all) and no send_error (a PEER_FLOOD · AUTH answer puts it back uncounted, with its
 * reason and a later time); null otherwise. A cancel is taken only before that time (DispatchApprovals.cancel), and
 * the screens offer [보내기 취소] only until then (approvals.json · customers.json send_at, the admin page).
 */
export function cancelWindowEnd(r: SendWindowColumns): string | null {
  if (r.status !== "approved" || r.send_state !== "queued" || Number(r.send_attempts ?? 0) > 0 || r.send_error !== null || r.next_send_at === null) return null;
  const t = new Date(r.next_send_at).getTime();
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** The dispatch is not waiting for a decision (already approved or rejected, or unknown). */
export class DispatchStateError extends Error {
  override name = "DispatchStateError";
}

export interface OutboxMessage {
  message_id: string;
  exchange: string;
  routing_key: string;
  payload: unknown;
}

export interface PendingOutbox extends OutboxMessage {
  id: string;
  attempts: number;
}

/** A customer's newest marketing / all consent record on a channel (CrmRepository.newestMarketingConsents). */
export interface MarketingConsent {
  purpose: "all" | "marketing";
  status: "granted" | "revoked";
  at: string;
}

export interface CustomerVector {
  customer_id: string;
  release_id: string;
  kind: string;
  vector: number[];
  /** Inputs the vector was built from (inquiry T vectors and lot vectors). */
  n_inputs: number;
}

type StoredDispatch = { data: Record<string, unknown>; status: DispatchStatus; decided_by: string | null; decided_at: Date | string | null; decision_note: string | null };

const dispatchRow = (r: StoredDispatch): DispatchRow => ({
  ...r.data,
  dispatch_id: String(r.data.dispatch_id),
  status: r.status,
  decided_by: r.decided_by,
  decided_at: r.decided_at === null ? null : new Date(r.decided_at).toISOString(),
  decision_note: r.decision_note,
});

export class CrmRepository {
  constructor(readonly db: Db) {}

  async upsertCustomer(input: CustomerInput, q: Queryable = this.db): Promise<Customer> {
    const c = Customer.parse(input);
    await q.query(
      `INSERT INTO crm_customers (customer_id, country, channel, created_at, data) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (customer_id) DO UPDATE SET country = EXCLUDED.country, channel = EXCLUDED.channel,
         created_at = EXCLUDED.created_at, data = EXCLUDED.data, updated_at = now()`,
      [c.customer_id, c.country, c.channel, c.created_at, json(c)],
    );
    return c;
  }

  async getCustomer(id: string): Promise<Customer | null> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_customers WHERE customer_id = $1", [id]);
    return rows[0] ? Customer.parse(rows[0].data) : null;
  }

  async listCustomers(): Promise<Customer[]> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_customers ORDER BY customer_id");
    return rows.map((r) => Customer.parse(r.data));
  }

  async upsertLot(input: VehicleInput, q: Queryable = this.db): Promise<Vehicle> {
    const v = Vehicle.parse(input);
    await q.query(
      `INSERT INTO crm_lots (vehicle_id, lot_key, release_id, auction_result, status, data, vis) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (vehicle_id) DO UPDATE SET lot_key = EXCLUDED.lot_key, release_id = EXCLUDED.release_id,
         auction_result = EXCLUDED.auction_result, status = EXCLUDED.status, data = EXCLUDED.data, vis = EXCLUDED.vis, updated_at = now()`,
      [v.vehicle_id, v.lot_key ?? null, v.release_id ?? null, v.auction_result, v.status, json(v), v.vis ?? null],
    );
    return v;
  }

  async getLot(vehicleId: string): Promise<Vehicle | null> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_lots WHERE vehicle_id = $1", [vehicleId]);
    return rows[0] ? Vehicle.parse(rows[0].data) : null;
  }

  /**
   * An inquiry is stored with its 탐색번호 (INQ_YYMMDD-NNN, kit 0.12.8 · 0.12.9): the insert trigger of migration
   * 022_inquiry_no (024_inquiry_no_underscore's form) numbers a new row; an upsert of one that exists keeps its number
   * (the update never sets inquiry_no).
   */
  async upsertInquiry(input: InquiryInput, q: Queryable = this.db): Promise<Inquiry> {
    const i = Inquiry.parse(input);
    await q.query(
      `INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (inquiry_id) DO UPDATE SET status = EXCLUDED.status, source = EXCLUDED.source, data = EXCLUDED.data`,
      [i.inquiry_id, i.customer_id, i.created_at, i.status, i.source, json(i)],
    );
    return i;
  }

  async listInquiries(customerId: string): Promise<Inquiry[]> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_inquiries WHERE customer_id = $1 ORDER BY created_at DESC", [customerId]);
    return rows.map((r) => Inquiry.parse(r.data));
  }

  async upsertPurchase(input: PurchaseInput, q: Queryable = this.db): Promise<Purchase> {
    const p = Purchase.parse(input);
    await q.query(
      `INSERT INTO crm_purchases (purchase_id, customer_id, vehicle_id, purchased_at, data, lot_key) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (purchase_id) DO UPDATE SET data = EXCLUDED.data, lot_key = EXCLUDED.lot_key`,
      [p.purchase_id, p.customer_id, p.vehicle_id, p.purchased_at, json(p), p.lot_key],
    );
    return p;
  }

  async addFeedback(input: FeedbackEventInput, q: Queryable = this.db): Promise<FeedbackEvent> {
    const e = FeedbackEvent.parse(input);
    await q.query(
      `INSERT INTO crm_feedback (event_id, customer_id, outcome, created_at, data, lot_key) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (event_id) DO NOTHING`,
      [e.event_id, e.customer_id, e.outcome, e.created_at, json(e), e.lot_key],
    );
    return e;
  }

  async listAllInquiries(): Promise<Inquiry[]> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_inquiries ORDER BY created_at, inquiry_id");
    return rows.map((r) => Inquiry.parse(r.data));
  }

  /** The 탐색번호 of an inquiry (INQ_YYMMDD-NNN); null when there is no such inquiry. */
  async inquiryNo(id: string, q: Queryable = this.db): Promise<string | null> {
    return (await inquiryNos(q, [id])).get(id) ?? null;
  }

  async getInquiry(id: string): Promise<Inquiry | null> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_inquiries WHERE inquiry_id = $1", [id]);
    return rows[0] ? Inquiry.parse(rows[0].data) : null;
  }

  async setInquiryStatus(id: string, status: Inquiry["status"]): Promise<void> {
    await this.db.query("UPDATE crm_inquiries SET status = $2, data = jsonb_set(data, '{status}', to_jsonb($2::text)) WHERE inquiry_id = $1", [id, status]);
  }

  /**
   * customer_id -> time of the customer's last inbound message: the newer of the latest inquiry and the
   * latest live WhatsApp user message (crm_wa_contacts), so a "thanks" or a reply without a new
   * inquiry keeps the window open (whatsapp-design §7.2, F2). Echoes and imported history never count.
   */
  async lastInbound(): Promise<Map<string, string>> {
    const { rows } = await this.db.query<{ customer_id: string; at: string }>(
      `SELECT customer_id, to_char(max(at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at FROM (
         SELECT customer_id, created_at AS at FROM crm_inquiries
         UNION ALL SELECT customer_id, last_inbound_at FROM crm_wa_contacts
       ) inbound GROUP BY customer_id`,
    );
    return new Map(rows.map((r) => [r.customer_id, r.at]));
  }

  /**
   * Customers whose newest consent record of a purpose (crm_consents, any channel) withdraws it: "all" wins over
   * "marketing"; a later grant of the same purpose restores contact. With the time of the withdrawal.
   */
  async consentWithdrawals(): Promise<Map<string, { scope: "all" | "marketing"; at: string }>> {
    const { rows } = await this.db.query<{ customer_id: string; purpose: "all" | "marketing"; at: Date | string }>(
      `SELECT customer_id, purpose, at FROM (
         SELECT DISTINCT ON (customer_id, purpose) customer_id, purpose, status, at FROM crm_consents
          WHERE purpose IN ('all', 'marketing') ORDER BY customer_id, purpose, at DESC, id DESC
       ) newest WHERE status = 'revoked'`,
    );
    const out = new Map<string, { scope: "all" | "marketing"; at: string }>();
    for (const r of rows) if (!out.has(r.customer_id) || r.purpose === "all") out.set(r.customer_id, { scope: r.purpose, at: new Date(r.at).toISOString() });
    return out;
  }

  /**
   * Each customer's newest consent record for marketing or all on one channel (crm_consents), the two purposes read
   * together: the latest word decides, and at the same moment a withdrawal wins over a grant - an "all" revocation at or
   * after a marketing grant blocks, a marketing grant after an older revocation restores contact. Customers without
   * such a record are absent. `customerIds` null = every customer. The approval of a dispatch without an inquiry
   * (v6/approvals.ts) reads it; the web hand-off audience (storage/web-posts.ts) applies the same rule in SQL.
   */
  async newestMarketingConsents(customerIds: readonly string[] | null, channel: string, q: Queryable = this.db): Promise<Map<string, MarketingConsent>> {
    if (customerIds && !customerIds.length) return new Map();
    const { rows } = await q.query<{ customer_id: string; purpose: "all" | "marketing"; status: "granted" | "revoked"; at: Date | string }>(
      `SELECT DISTINCT ON (customer_id) customer_id, purpose, status, at FROM crm_consents
        WHERE channel = $1 AND purpose IN ('marketing', 'all') AND ($2::text[] IS NULL OR customer_id = ANY($2::text[]))
        ORDER BY customer_id, at DESC, (status = 'revoked') DESC, id DESC`,
      [channel, customerIds ? [...customerIds] : null],
    );
    return new Map(rows.map((r) => [r.customer_id, { purpose: r.purpose, status: r.status, at: new Date(r.at).toISOString() }]));
  }

  /**
   * Each customer's latest withdrawal on any channel: for marketing and for all, the newest record across every channel
   * (a withdrawal wins a tie); when it is a revocation, its time - the later of the two. A later grant of the same
   * purpose on any channel lifts it. The web release hand-off leaves out a recipient whose withdrawal is at or after
   * their WhatsApp grant: a STOP written on Messenger stops an ad nobody asked for, as consentWithdrawals does for
   * METHOD 3 offers. `customerIds` null = every customer.
   */
  async latestWithdrawals(customerIds: readonly string[] | null, q: Queryable = this.db): Promise<Map<string, string>> {
    if (customerIds && !customerIds.length) return new Map();
    const { rows } = await q.query<{ customer_id: string; at: Date | string }>(
      `SELECT customer_id, max(at) AS at FROM (
         SELECT DISTINCT ON (customer_id, purpose) customer_id, status, at FROM crm_consents
          WHERE purpose IN ('marketing', 'all') AND ($1::text[] IS NULL OR customer_id = ANY($1::text[]))
          ORDER BY customer_id, purpose, at DESC, (status = 'revoked') DESC, id DESC
       ) newest WHERE status = 'revoked' GROUP BY customer_id`,
      [customerIds ? [...customerIds] : null],
    );
    return new Map(rows.map((r) => [r.customer_id, new Date(r.at).toISOString()]));
  }

  async listPurchases(): Promise<Purchase[]> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_purchases ORDER BY purchased_at, purchase_id");
    return rows.map((r) => Purchase.parse(r.data));
  }

  async listAllFeedback(): Promise<FeedbackEvent[]> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_feedback ORDER BY created_at, event_id");
    return rows.map((r) => FeedbackEvent.parse(r.data));
  }

  async listLots(): Promise<Vehicle[]> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_lots ORDER BY vehicle_id");
    return rows.map((r) => Vehicle.parse(r.data));
  }

  /** The stored lots of these ids (unknown ids are left out). */
  async getLots(ids: readonly string[]): Promise<Vehicle[]> {
    if (!ids.length) return [];
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_lots WHERE vehicle_id = ANY($1::text[]) ORDER BY vehicle_id", [ids]);
    return rows.map((r) => Vehicle.parse(r.data));
  }

  /**
   * The stored lots of one vehicle by its VIS (Q34; a relisted car has several), newest first; `stock` = G9's own
   * stock only, i.e. the lookup by 재고번호. A value that is no VIS finds nothing.
   */
  async lotsByVis(vis: string, opts: { stock?: boolean } = {}): Promise<Vehicle[]> {
    const v = normalizeVis(vis);
    if (!v) return [];
    const { rows } = await this.db.query<{ data: unknown }>(
      `SELECT data FROM crm_lots WHERE ${opts.stock ? "stock_no" : "vis"} = $1 ORDER BY updated_at DESC, vehicle_id`,
      [v],
    );
    return rows.map((r) => Vehicle.parse(r.data));
  }

  async setLotStatus(vehicleId: string, status: Vehicle["status"]): Promise<void> {
    await this.db.query("UPDATE crm_lots SET status = $2, data = jsonb_set(data, '{status}', to_jsonb($2::text)), updated_at = now() WHERE vehicle_id = $1", [vehicleId, status]);
  }

  async listDispatches(status?: DispatchStatus): Promise<DispatchRow[]> {
    const { rows } = await this.db.query<StoredDispatch>(
      `SELECT data, status, decided_by, decided_at, decision_note FROM crm_dispatches
        WHERE $1::text IS NULL OR status = $1 ORDER BY created_at, dispatch_id`,
      [status ?? null],
    );
    return rows.map(dispatchRow);
  }

  /** Dispatches whose Telegram send was cancelled before it went (kit 0.12.11 - no offer: METHOD 4 leaves them out). */
  async cancelledDispatchIds(): Promise<Set<string>> {
    const { rows } = await this.db.query<{ dispatch_id: string }>("SELECT dispatch_id FROM crm_dispatches d WHERE NOT " + notCancelledSql("d"));
    return new Set(rows.map((r) => r.dispatch_id));
  }

  /** One dispatch with its approval state; null when there is none. */
  async getDispatch(id: string): Promise<DispatchRow | null> {
    const { rows } = await this.db.query<StoredDispatch>("SELECT data, status, decided_by, decided_at, decision_note FROM crm_dispatches WHERE dispatch_id = $1", [id]);
    return rows[0] ? dispatchRow(rows[0]) : null;
  }

  /** The newest dispatches with this customer among the recipients (the message log's customer card). */
  async dispatchesFor(customerId: string, limit = 5): Promise<Array<{ dispatch_id: string; status: DispatchStatus; created_at: string }>> {
    const { rows } = await this.db.query<{ dispatch_id: string; status: DispatchStatus; created_at: Date | string }>(
      `SELECT dispatch_id, status, created_at FROM crm_dispatches WHERE data->'recipient_ids' @> jsonb_build_array($1::text)
        ORDER BY created_at DESC, dispatch_id LIMIT $2`,
      [customerId, limit],
    );
    return rows.map((r) => ({ dispatch_id: r.dispatch_id, status: r.status, created_at: new Date(r.created_at).toISOString() }));
  }

  /**
   * Approve or reject a pending dispatch. Approval enqueues its outbox message in the same
   * transaction; nothing reaches the outbox without it (PRD Q24). The row lock serialises two
   * operators deciding at once: the second gets DispatchStateError.
   */
  async decideDispatch(id: string, decision: "approved" | "rejected", who: { by: string; note?: string | null; at: string }, message?: OutboxMessage): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ status: DispatchStatus }>("SELECT status FROM crm_dispatches WHERE dispatch_id = $1 FOR UPDATE", [id]);
      if (!rows[0]) throw new DispatchStateError(`dispatch ${id} not found`);
      if (rows[0].status !== "pending_approval") throw new DispatchStateError(`dispatch ${id} is already ${rows[0].status}`);
      await tx.query("UPDATE crm_dispatches SET status = $2, decided_by = $3, decided_at = $4, decision_note = $5 WHERE dispatch_id = $1", [id, decision, who.by, who.at, who.note ?? null]);
      if (decision === "approved" && message) await this.enqueue(message, tx);
    });
  }

  async saveSearch(s: { search_id: string; inquiry_id: string; customer_id: string; release_id: string; created_at: string }, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_searches (search_id, inquiry_id, customer_id, release_id, created_at, data) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (search_id) DO NOTHING`,
      [s.search_id, s.inquiry_id, s.customer_id, s.release_id, s.created_at, json(s)],
    );
  }

  /** Embedder fingerprint of the newest stored search (the release in use), for the threshold on the admin screen. */
  async latestEmbedderFingerprint(): Promise<string | null> {
    const { rows } = await this.db.query<{ fp: string | null }>("SELECT data->'threshold'->>'fingerprint' AS fp FROM crm_searches ORDER BY created_at DESC LIMIT 1");
    return rows[0]?.fp ?? null;
  }

  async listSearches(inquiryId?: string): Promise<Array<Record<string, unknown>>> {
    const { rows } = inquiryId
      ? await this.db.query<{ data: Record<string, unknown> }>("SELECT data FROM crm_searches WHERE inquiry_id = $1 ORDER BY created_at", [inquiryId])
      : await this.db.query<{ data: Record<string, unknown> }>("SELECT data FROM crm_searches ORDER BY created_at");
    return rows.map((r) => r.data);
  }

  async getState<T = unknown>(key: string): Promise<T | null> {
    const { rows } = await this.db.query<{ value: T }>("SELECT value FROM crm_agent_state WHERE key = $1", [key]);
    return rows[0]?.value ?? null;
  }

  async putState(key: string, value: unknown, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_agent_state (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, json(value)],
    );
  }

  async listFeedback(customerId: string): Promise<FeedbackEvent[]> {
    const { rows } = await this.db.query<{ data: unknown }>("SELECT data FROM crm_feedback WHERE customer_id = $1 ORDER BY created_at", [customerId]);
    return rows.map((r) => FeedbackEvent.parse(r.data));
  }

  /** A planned dispatch, waiting for approval; nothing is enqueued until `decideDispatch` approves it. */
  async recordDispatch(d: DispatchRecord, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_dispatches (dispatch_id, inquiry_id, channel, created_at, data, status) VALUES ($1, $2, $3, $4, $5, 'pending_approval')
       ON CONFLICT (dispatch_id) DO NOTHING`,
      [d.dispatch_id, d.inquiry_id, d.channel, d.created_at, json(d)],
    );
  }

  async enqueue(m: OutboxMessage, q: Queryable = this.db): Promise<void> {
    await q.query(
      `INSERT INTO crm_outbox (message_id, exchange, routing_key, payload) VALUES ($1, $2, $3, $4) ON CONFLICT (message_id) DO NOTHING`,
      [m.message_id, m.exchange, m.routing_key, json(m.payload)],
    );
  }

  /** Due, unpublished messages; rows are locked until the caller's transaction ends (SKIP LOCKED lets publishers run side by side). */
  async claimOutbox(tx: Queryable, limit = 50): Promise<PendingOutbox[]> {
    const { rows } = await tx.query<PendingOutbox>(
      `SELECT id::text AS id, message_id, exchange, routing_key, payload, attempts FROM crm_outbox
        WHERE published_at IS NULL AND next_attempt_at <= now()
        ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    return rows;
  }

  async markPublished(tx: Queryable, ids: string[]): Promise<void> {
    if (ids.length) await tx.query("UPDATE crm_outbox SET published_at = now(), last_error = NULL WHERE id = ANY($1::bigint[])", [ids]);
  }

  /** Back off exponentially (capped at 1 h) after a failed publish. */
  async markFailed(tx: Queryable, id: string, error: string): Promise<void> {
    await tx.query(
      `UPDATE crm_outbox SET attempts = attempts + 1, last_error = left($2, 500),
         next_attempt_at = now() + least(interval '1 hour', interval '1 second' * power(2, attempts)) WHERE id = $1::bigint`,
      [id, error],
    );
  }

  async putCustomerVector(cv: CustomerVector): Promise<void> {
    if (cv.vector.length !== TOTAL_DIM) throw new RangeError(`customer vector must have ${TOTAL_DIM} dims, got ${cv.vector.length}`);
    if (!cv.vector.every(Number.isFinite)) throw new RangeError("customer vector has non-finite values");
    if (!cv.release_id) throw new RangeError("customer vector needs the encoder release_id it was built from");
    await this.db.query(
      `INSERT INTO crm_customer_vectors (customer_id, release_id, kind, vector, n_inputs) VALUES ($1, $2, $3, $4::vector, $5)
       ON CONFLICT (customer_id, release_id, kind) DO UPDATE SET vector = EXCLUDED.vector, n_inputs = EXCLUDED.n_inputs, updated_at = now()`,
      [cv.customer_id, cv.release_id, cv.kind, `[${cv.vector.join(",")}]`, cv.n_inputs],
    );
  }

  /** Only vectors of the requested release come back - vectors of different releases are never mixed (§3 R4). */
  async getCustomerVector(customerId: string, releaseId: string, kind = "preference"): Promise<CustomerVector | null> {
    const { rows } = await this.db.query<{ vector: number[]; n_inputs: number }>(
      "SELECT vector::real[] AS vector, n_inputs FROM crm_customer_vectors WHERE customer_id = $1 AND release_id = $2 AND kind = $3",
      [customerId, releaseId, kind],
    );
    const r = rows[0];
    return r ? { customer_id: customerId, release_id: releaseId, kind, vector: r.vector.map(Number), n_inputs: r.n_inputs } : null;
  }

  /** All customer vectors of one release and kind. */
  async listCustomerVectors(releaseId: string, kind = "preference"): Promise<CustomerVector[]> {
    const { rows } = await this.db.query<{ customer_id: string; vector: number[]; n_inputs: number }>(
      "SELECT customer_id, vector::real[] AS vector, n_inputs FROM crm_customer_vectors WHERE release_id = $1 AND kind = $2 ORDER BY customer_id",
      [releaseId, kind],
    );
    return rows.map((r) => ({ customer_id: r.customer_id, release_id: releaseId, kind, vector: r.vector.map(Number), n_inputs: r.n_inputs }));
  }

  /** Customers whose vector of this release is missing - to be rebuilt after a release switch. */
  async customersWithoutVector(releaseId: string, kind = "preference"): Promise<string[]> {
    const { rows } = await this.db.query<{ customer_id: string }>(
      `SELECT c.customer_id FROM crm_customers c
        WHERE NOT EXISTS (SELECT 1 FROM crm_customer_vectors v WHERE v.customer_id = c.customer_id AND v.release_id = $1 AND v.kind = $2)
        ORDER BY c.customer_id`,
      [releaseId, kind],
    );
    return rows.map((r) => r.customer_id);
  }

  async putCustomerBlock(customerId: string, blockVersion: string, values: number[]): Promise<void> {
    if (!values.every(Number.isFinite)) throw new RangeError("customer block has non-finite values");
    await this.db.query(
      `INSERT INTO crm_customer_blocks (customer_id, block_version, "values") VALUES ($1, $2, $3::real[])
       ON CONFLICT (customer_id, block_version) DO UPDATE SET "values" = EXCLUDED."values", updated_at = now()`,
      [customerId, blockVersion, values],
    );
  }

  async getCustomerBlock(customerId: string, blockVersion: string): Promise<number[] | null> {
    const { rows } = await this.db.query<{ values: number[] }>(
      `SELECT "values" FROM crm_customer_blocks WHERE customer_id = $1 AND block_version = $2`,
      [customerId, blockVersion],
    );
    return rows[0] ? rows[0].values.map(Number) : null;
  }
}
