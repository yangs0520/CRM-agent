/**
 * ERP access point (PRD §3 D23, Q79 "ERP 접속 포인트만 형성 → 추후 구현에서 사용"; docs/ERP_INTERFACE.md): the deal-change
 * feed, its acknowledgement, the ERP's key on a deal and the counts for `g9crm status`. Nothing is sent from here.
 *
 * Source: crm_erp_outbox (migration 009). Every crm_deal_events row - create, stage, edit, by staff, by the automatic
 * moves (actor crm:auto; kit 0.12.9: crm:erp - erp/deal-stages.ts) or by `link` below - gets one outbox row from a deferred trigger at commit, holding the deal as
 * it stood after the whole change. Items are built from the outbox row and its event and validated against the
 * contract (`ErpFeedItem`, erp-feed/0.2 - 13 stages since kit 0.12.6) before they leave; an item that does not fit stops the read (Error, exit 1)
 * instead of being skipped, so a reader never silently misses a change.
 *
 * Allow-list, not deny-list: only the contract's fields are copied out. The customer is its customer_id; the event note
 * becomes `has_note`; an edit gives the changed field names, not their old or new values; next_action, assignee and the
 * screen request id are not in the snapshot (the trigger leaves them out). Amounts are read as numeric(14,2) text in SQL
 * ("1234.50") so no value passes through a float.
 *
 * Ordering: outbox ids come from a sequence inside the commit-time trigger, so two deal changes committing at once could
 * become visible out of id order. `list` therefore takes a SHARE lock on crm_erp_outbox for its one query: it waits for
 * the transactions that hold an outbox id and are still committing (they hold ROW EXCLUSIVE until they end) and keeps new
 * ones out for those milliseconds. Every id it returns is then followed by no smaller id that commits later - a cursor
 * (`after`) never skips a row, and `ack({upto})` with the last id read never acknowledges a row the reader has not seen.
 * Acknowledging does not take the lock: a row still committing stays unacknowledged and comes in the next read.
 */
import {
  ERP_DOC_KINDS,
  ERP_DOC_STATES,
  ERP_FEED_SCHEMA,
  ERP_FIELD_RE,
  ERP_ID_RE,
  ERP_PROPOSAL_KINDS,
  ERP_REF_RE,
  ErpFeedItem,
  ErpFeedStatus,
  type ErpChange,
  type ErpDealSnapshot,
} from "@crm/contracts";
import type { Db } from "../storage/db.js";
import { DEAL_ID_RE } from "../storage/deals.js";
import { INQUIRY_NO_RE } from "../storage/repository.js";

/** Bad input to the access point (the message is Korean and shown as is; exit 2 on the command line). */
export class ErpError extends Error {
  override name = "ErpError";
}

export const ERP_FEED_DEFAULT_LIMIT = 100;
export const ERP_FEED_MAX_LIMIT = 1000;
/** Default actor of `ack` and `link`. */
export const ERP_DEFAULT_ACTOR = "erp";
const BIGINT_MAX = 9_223_372_036_854_775_807n;
/** A reader waits at most this long for deal changes that are committing. */
const LOCK_TIMEOUT = "10s";

export interface ErpListOptions {
  /** Only items after this outbox id (digit string or integer). */
  after?: string | number | null;
  /** 1 ~ 1000, default 100. */
  limit?: number;
  /** Also items an ERP already acknowledged (re-reading); default only the unacknowledged ones. */
  includeAcked?: boolean;
}

export interface ErpLinkResult {
  deal_id: string;
  /** The key now (null after unlink). */
  erp_ref: string | null;
  /** The key before (null: the deal had none). */
  previous: string | null;
  /** false: the deal already had this key - nothing recorded. */
  changed: boolean;
}

/** An outbox or event id from the command line or a caller: a digit string within bigint. */
export function parseErpId(v: string | number | bigint, what: string): string {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" && Number.isSafeInteger(v) ? String(v) : typeof v === "bigint" ? v.toString() : "";
  if (!ERP_ID_RE.test(s) || BigInt(s) > BIGINT_MAX) throw new ErpError(`${what} 은(는) 0 이상의 정수(피드 항목 번호)입니다: ${JSON.stringify(String(v)).slice(0, 40)}`);
  return s;
}

/** Who acknowledged or linked: 1 ~ 80 characters, no control characters. */
export function parseErpActor(v: string | undefined | null): string {
  const s = (v ?? ERP_DEFAULT_ACTOR).trim();
  if (!s || [...s].length > 80 || /[\u0000-\u001f\u007f-\u009f]/u.test(s)) throw new ErpError("--by 는 1 ~ 80자 이름입니다 (제어 문자 없이)");
  return s;
}

/** A deal id as the CRM writes it (D-0001). */
export function parseDealId(v: string): string {
  const id = String(v ?? "").trim();
  if (!DEAL_ID_RE.test(id)) throw new ErpError(`거래 번호는 D-0001 처럼 적습니다: ${JSON.stringify(id).slice(0, 40)}`);
  return id;
}

/**
 * A deal as `erp link` · `erp unlink` take it (kit 0.12.9): its id (D-0001), or the 탐색번호 (INQ_YYMMDD-NNN) of the
 * inquiry it started from - the screen shows no deal id since Q171. ErpFeed.dealOf finds the deal of a 탐색번호.
 */
export function parseDealRef(v: string): string {
  const s = String(v ?? "").trim();
  if (INQUIRY_NO_RE.test(s)) return s;
  if (!DEAL_ID_RE.test(s)) throw new ErpError(`거래는 거래 번호(D-0001) 또는 탐색번호(INQ_261025-001)로 적습니다: ${JSON.stringify(s).slice(0, 40)}`);
  return s;
}

/** The ERP's key, checked like the crm_deals.erp_ref CHECK. */
export function parseErpRef(v: string): string {
  const ref = String(v ?? "").trim();
  if (!ERP_REF_RE.test(ref)) throw new ErpError("ERP 참조는 영문 · 숫자로 시작하고 영문 · 숫자 · . _ : / - 만 써서 64자까지입니다");
  return ref;
}

export function parseErpLimit(v: number | string | undefined): number {
  if (v === undefined) return ERP_FEED_DEFAULT_LIMIT;
  const n = typeof v === "number" ? v : /^[0-9]{1,5}$/u.test(v.trim()) ? Number(v.trim()) : Number.NaN;
  if (!Number.isInteger(n) || n < 1 || n > ERP_FEED_MAX_LIMIT) throw new ErpError(`--limit 은 1 ~ ${ERP_FEED_MAX_LIMIT} 입니다: ${JSON.stringify(String(v)).slice(0, 40)}`);
  return n;
}

const iso = (v: unknown): string | null => {
  if (!(typeof v === "string" || v instanceof Date)) return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const has = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

interface FeedRow {
  id: string;
  event_id: string;
  kind: string;
  deal_id: string;
  deal: unknown;
  acked_at: Date | string | null;
  at: Date | string;
  actor: string;
  from_stage: number | string | null;
  to_stage: number | string | null;
  amount: string | null;
  paid_on: string | null;
  message_id: string | null;
  has_note: boolean;
  data: unknown;
  erp_ref_now: string | null;
  offer_amount: string | null;
  pi_amount: string | null;
  received_amount: string | null;
}

const FEED_SQL = `
SELECT o.id::text AS id, o.event_id::text AS event_id, o.kind, o.deal_id, o.deal, o.acked_at,
       e.at, e.actor, e.from_stage, e.to_stage, e.amount::text AS amount, to_char(e.paid_on, 'YYYY-MM-DD') AS paid_on,
       e.message_id, coalesce(e.note, '') <> '' AS has_note, e.data, d.erp_ref AS erp_ref_now,
       (o.deal->>'offer_amount')::numeric(14, 2)::text AS offer_amount,
       (o.deal->>'pi_amount')::numeric(14, 2)::text AS pi_amount,
       (o.deal->>'received_amount')::numeric(14, 2)::text AS received_amount
  FROM crm_erp_outbox o
  JOIN crm_deal_events e ON e.id = o.event_id
  LEFT JOIN crm_deals d ON d.deal_id = o.deal_id
 WHERE o.id > $1::bigint AND ($2::boolean OR o.acked_at IS NULL)
 ORDER BY o.id
 LIMIT $3`;

function snapshot(row: FeedRow): ErpDealSnapshot {
  const d = obj(row.deal);
  const p = obj(d.proposal);
  const proposal: ErpDealSnapshot["proposal"] = {};
  for (const k of ERP_PROPOSAL_KINDS) {
    const at = iso(p[k]);
    if (at) proposal[k] = at;
  }
  const rawDocs = obj(d.docs);
  const docs: ErpDealSnapshot["docs"] = {};
  for (const k of ERP_DOC_KINDS) {
    const step = obj(rawDocs[k]);
    const at = iso(step.at);
    if (has(ERP_DOC_STATES, step.state) && at) docs[k] = { state: step.state, at };
  }
  return {
    deal_id: String(d.deal_id ?? ""),
    customer_id: String(d.customer_id ?? ""),
    title: String(d.title ?? ""),
    stage: Number(d.stage),
    status: d.status as ErpDealSnapshot["status"],
    currency: str(d.currency),
    offer_amount: row.offer_amount,
    pi_no: str(d.pi_no),
    pi_amount: row.pi_amount,
    received_amount: row.received_amount ?? "",
    terms: str(d.terms),
    proposal,
    docs,
    erp_ref: str(d.erp_ref),
    created_at: iso(d.created_at) ?? "",
    updated_at: iso(d.updated_at) ?? "",
    stage_at: iso(d.stage_at) ?? "",
  };
}

function change(row: FeedRow): ErpChange {
  const raw = obj(row.data);
  const data: ErpChange["data"] = {};
  if (Array.isArray(raw.proposal)) {
    const kinds = ERP_PROPOSAL_KINDS.filter((k) => (raw.proposal as unknown[]).includes(k));
    if (kinds.length) data.proposal = kinds;
  }
  const doc = obj(raw.doc);
  if (has(ERP_DOC_KINDS, doc.kind) && has(ERP_DOC_STATES, doc.state)) data.doc = { kind: doc.kind, state: doc.state };
  if (raw.changed !== null && typeof raw.changed === "object" && !Array.isArray(raw.changed)) {
    const names = Object.keys(raw.changed).filter((n) => ERP_FIELD_RE.test(n));
    if (names.length) data.changed = names;
  }
  const currency = str(raw.currency);
  return {
    from_stage: row.from_stage === null ? null : Number(row.from_stage),
    to_stage: row.to_stage === null ? null : Number(row.to_stage),
    amount: row.amount,
    paid_on: row.paid_on,
    currency: row.amount !== null && currency && /^[A-Z]{3}$/u.test(currency) ? currency : null,
    has_note: row.has_note === true,
    message_id: row.message_id,
    data,
  };
}

/** One outbox row as a contract item; throws (Error, not ErpError) when it does not fit - naming fields, never values. */
function toFeedItem(row: FeedRow): ErpFeedItem {
  const item = {
    schema: ERP_FEED_SCHEMA,
    id: row.id,
    event_id: row.event_id,
    at: iso(row.at) ?? "",
    kind: row.kind,
    actor: row.actor,
    deal_id: row.deal_id,
    erp_ref: row.erp_ref_now,
    change: change(row),
    deal: snapshot(row),
    acked_at: iso(row.acked_at),
  };
  const parsed = ErpFeedItem.safeParse(item);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join(".") || "(item)"))].slice(0, 8).join(", ");
    throw new Error(`ERP 피드 항목 ${row.id} 이(가) 계약 ${ERP_FEED_SCHEMA} 에 맞지 않습니다 (${fields}) — 읽기를 멈춥니다`);
  }
  return parsed.data;
}

const isUniqueViolation = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === "23505";

export class ErpFeed {
  private readonly now: () => Date;

  constructor(
    readonly db: Db,
    opts: { now?: () => Date } = {},
  ) {
    this.now = opts.now ?? (() => new Date());
  }

  /** Feed items in outbox order: after `after`, at most `limit`, unacknowledged only unless `includeAcked`. */
  async list(opts: ErpListOptions = {}): Promise<ErpFeedItem[]> {
    const after = opts.after === undefined || opts.after === null ? "0" : parseErpId(opts.after, "--after");
    const limit = parseErpLimit(opts.limit);
    const rows = await this.db.transaction(async (tx) => {
      await tx.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
      await tx.query("LOCK TABLE crm_erp_outbox IN SHARE MODE");
      return (await tx.query<FeedRow>(FEED_SQL, [after, opts.includeAcked === true, limit])).rows;
    });
    return rows.map(toFeedItem);
  }

  /** Acknowledge every item up to `upto` that is not acknowledged yet; returns how many were newly acknowledged. */
  async ack(input: { upto: string | number | bigint; by?: string | null }): Promise<number> {
    const upto = parseErpId(input.upto, "--upto");
    const by = parseErpActor(input.by);
    const { rows } = await this.db.query<{ n: number | string }>(
      `WITH a AS (UPDATE crm_erp_outbox SET acked_at = $2, acked_by = $3 WHERE id <= $1::bigint AND acked_at IS NULL RETURNING 1)
       SELECT count(*)::int AS n FROM a`,
      [upto, this.now().toISOString(), by],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * The deal a parseDealRef value names: an id as it is; a 탐색번호 - the one deal made from that inquiry (none, or several
   * deals of the same inquiry: refused - the id then says which).
   */
  async dealOf(ref: string): Promise<string> {
    if (!INQUIRY_NO_RE.test(ref)) return parseDealId(ref);
    const { rows } = await this.db.query<{ deal_id: string }>(
      "SELECT d.deal_id FROM crm_deals d JOIN crm_inquiries i ON i.inquiry_id = d.inquiry_id WHERE i.inquiry_no = $1 ORDER BY d.deal_id",
      [ref],
    );
    if (rows.length === 1) return rows[0]!.deal_id;
    throw new ErpError(rows.length ? `탐색번호 ${ref} 로 만든 거래가 ${rows.length}건입니다 — 거래 번호(D-0001)로 적으세요` : `탐색번호 ${ref} 로 만든 거래가 없습니다`);
  }

  /**
   * Set the ERP's key on a deal (crm_deals.erp_ref). A key belongs to one deal; the same key again changes nothing; a
   * different key replaces the old one. The change is a deal event (edit of erp_ref, actor `by`), so the screen's deal
   * log and the feed show it like any other change.
   */
  async link(dealId: string, erpRef: string, by?: string | null): Promise<ErpLinkResult> {
    const id = parseDealId(dealId);
    const ref = parseErpRef(erpRef);
    const actor = parseErpActor(by);
    const at = this.now().toISOString();
    try {
      return await this.db.transaction(async (tx) => {
        const { rows } = await tx.query<{ erp_ref: string | null }>("SELECT erp_ref FROM crm_deals WHERE deal_id = $1 FOR UPDATE", [id]);
        if (!rows[0]) throw new ErpError(`없는 거래입니다: ${id}`);
        const previous = rows[0].erp_ref;
        if (previous === ref) return { deal_id: id, erp_ref: ref, previous, changed: false };
        // the other deal by its title (kit 0.12.9, Q171: the deal number D-0001 is never shown - the screen answers with this)
        const taken = await tx.query<{ title: string }>("SELECT title FROM crm_deals WHERE erp_ref = $1 AND deal_id <> $2", [ref, id]);
        if (taken.rows[0]) throw new ErpError(`ERP 참조 ${ref}: 이미 다른 거래 '${taken.rows[0].title}' 에 연결되어 있습니다`);
        await tx.query("UPDATE crm_deals SET erp_ref = $2, updated_at = $3 WHERE deal_id = $1", [id, ref, at]);
        await tx.query("INSERT INTO crm_deal_events (deal_id, at, actor, kind, data) VALUES ($1, $2, $3, 'edit', $4)", [
          id,
          at,
          actor,
          JSON.stringify({ changed: { erp_ref: { from: previous, to: ref } } }),
        ]);
        return { deal_id: id, erp_ref: ref, previous, changed: true };
      });
    } catch (err) {
      // two links of the same key at once: the column's UNIQUE decides
      if (isUniqueViolation(err)) throw new ErpError(`ERP 참조 ${ref}: 이미 다른 거래에 연결되어 있습니다`);
      throw err;
    }
  }

  /**
   * Take a deal's ERP key off (a key put on the wrong deal); recorded as an edit like `link`. A deal without a key is
   * left as it is (changed false, nothing recorded).
   */
  async unlink(dealId: string, by?: string | null): Promise<ErpLinkResult> {
    const id = parseDealId(dealId);
    const actor = parseErpActor(by);
    const at = this.now().toISOString();
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ erp_ref: string | null }>("SELECT erp_ref FROM crm_deals WHERE deal_id = $1 FOR UPDATE", [id]);
      if (!rows[0]) throw new ErpError(`없는 거래입니다: ${id}`);
      const previous = rows[0].erp_ref;
      if (previous === null) return { deal_id: id, erp_ref: null, previous, changed: false };
      await tx.query("UPDATE crm_deals SET erp_ref = NULL, updated_at = $2 WHERE deal_id = $1", [id, at]);
      await tx.query("INSERT INTO crm_deal_events (deal_id, at, actor, kind, data) VALUES ($1, $2, $3, 'edit', $4)", [
        id,
        at,
        actor,
        JSON.stringify({ changed: { erp_ref: { from: previous, to: null } } }),
      ]);
      return { deal_id: id, erp_ref: null, previous, changed: true };
    });
  }

  async status(): Promise<ErpFeedStatus> {
    const { rows } = await this.db.query<{ pending: number | string; acked: number | string; oldest_pending_at: Date | string | null; last_acked_at: Date | string | null; linked: number | string }>(
      `SELECT count(*) FILTER (WHERE acked_at IS NULL)::int AS pending, count(*) FILTER (WHERE acked_at IS NOT NULL)::int AS acked,
              min(created_at) FILTER (WHERE acked_at IS NULL) AS oldest_pending_at, max(acked_at) AS last_acked_at,
              (SELECT count(*)::int FROM crm_deals WHERE erp_ref IS NOT NULL) AS linked
         FROM crm_erp_outbox`,
    );
    const r = rows[0]!;
    return ErpFeedStatus.parse({
      schema: ERP_FEED_SCHEMA,
      pending: Number(r.pending),
      acked: Number(r.acked),
      oldest_pending_at: iso(r.oldest_pending_at),
      last_acked_at: iso(r.last_acked_at),
      linked_deals: Number(r.linked),
    });
  }
}
