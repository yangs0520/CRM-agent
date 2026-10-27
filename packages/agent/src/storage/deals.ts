/**
 * Deals and customer notes (PRD §3 D22). A deal is one sale to one customer, followed through 13 stages in three groups
 * (kit 0.12.6, owner 2026-10-25 - 인쿼리 · 계약 · 물류; the 14-stage table before it is renumbered by migration
 * 019_stages13); staff move it on the Apps Script screen (cloud/bridge.ts), message labels, the message stages and the
 * ERP's facts only suggest the next stage - for a deal in progress only: one on hold (보류) or cancelled (취소) moves by
 * hand alone (kit 0.12.9, Q173). Kit 0.12.9 (owner 2026-10-26): a new deal starts from a customer inquiry (the screen's
 * DEAL_CREATE carries it); deal_id (D-0001) stays the key of the records and requests and is never shown - the screen
 * names a deal by its chain number, 탐색번호 INQ_… → the ERP's 견적번호 PI_… → 계약번호 G9_…, else its title; the 견적
 * (PI number and amount) and the contract come from the ERP. Every change is an event with its actor, time and evidence
 * message. A change carrying a screen request id is applied once: a retried request finds its event (or deal, or note)
 * and changes nothing. Amounts are internal values and never reach a customer.
 */
import type { Db, Queryable } from "./db.js";
import { notCancelledSql } from "./repository.js";

export const DEAL_STAGE_GROUPS = ["inquiry", "contract", "logistics"] as const;
export type DealStageGroup = (typeof DEAL_STAGE_GROUPS)[number];
/** The groups as the screen names them. */
export const DEAL_STAGE_GROUP_NAMES: Readonly<Record<DealStageGroup, string>> = { inquiry: "인쿼리", contract: "계약", logistics: "물류" };

/** The 13 stages (Korean name as the screen shows it, English as the business uses it). `key` is stable. */
export const DEAL_STAGES: ReadonlyArray<{ no: number; key: string; ko: string; en: string; group: DealStageGroup }> = [
  { no: 1, key: "inquiry", ko: "인쿼리", en: "Inquiry", group: "inquiry" },
  { no: 2, key: "searching", ko: "탐색", en: "Searching", group: "inquiry" },
  { no: 3, key: "proposal", ko: "제시", en: "Proposal [stock | price]", group: "inquiry" },
  { no: 4, key: "contract_request", ko: "계약 요청", en: "Contract Request", group: "contract" },
  { no: 5, key: "pi", ko: "견적 전송", en: "PI (Proforma Invoice)", group: "contract" },
  { no: 6, key: "fund_transfer", ko: "송금", en: "Fund Transfer", group: "contract" },
  { no: 7, key: "transfer_confirm", ko: "입금 확인", en: "Confirm", group: "contract" },
  { no: 8, key: "contract", ko: "계약 체결", en: "Contract", group: "contract" },
  { no: 9, key: "full_payment", ko: "대금 완납", en: "Full payment", group: "contract" },
  { no: 10, key: "stock_in", ko: "입고", en: "Stock-in", group: "logistics" },
  { no: 11, key: "awaiting_shipment", ko: "선적 대기", en: "Awaiting shipment", group: "logistics" },
  { no: 12, key: "release", ko: "출고", en: "Release", group: "logistics" },
  { no: 13, key: "documentation", ko: "서류", en: "Documentation [Request | Transmitted]", group: "logistics" },
];
export const DEAL_STAGE_COUNT = DEAL_STAGES.length;
/** "단계는 1 ~ 13 입니다" - what a stage outside the table is told. */
export const STAGE_RANGE_ERROR = `단계는 1 ~ ${DEAL_STAGES.length} 입니다`;
/** Stages that confirm money received: the amount and day are recorded with the move (입금 확인 · 대금 완납). */
export const PAYMENT_STAGES: readonly number[] = [7, 9];
export const PROPOSAL_STAGE = 3;
export const PROPOSAL_KINDS = ["stock", "price"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export const DOCS_STAGE = 13;
/**
 * The 14-stage table (kits 0.7.0 - 0.12.5) → the 13 stages: 10 완납 확인 and 11 계약 완료 become 9 대금 완납, 12 선적 대기 ·
 * 13 출고 · 14 서류 move one down, 입고 (10) is new (owner 2026-10-25). Migration 019_stages13 applies the same map.
 */
export const OLD_STAGE_MAP: Readonly<Record<number, number>> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 9, 11: 9, 12: 11, 13: 12, 14: 13 };
/** 수출신고필증 (수출 면장) and 말소증, each requested by the customer and then sent. */
export const DEAL_DOCS = ["export_declaration", "deregistration"] as const;
export type DealDoc = (typeof DEAL_DOCS)[number];
export const DOC_STATES = ["requested", "sent"] as const;
export type DocState = (typeof DOC_STATES)[number];
export const DEAL_STATUSES = ["open", "hold", "done", "cancelled"] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];
/** The four classes as the screen names them (kit 0.12.8, owner: 진행 | 보류 | 완료 | 취소); the stored keys stay. */
export const DEAL_STATUS_NAMES: Readonly<Record<DealStatus, string>> = { open: "진행", hold: "보류", done: "완료", cancelled: "취소" };
export const DEAL_ID_RE = /^D-[0-9]{4,}$/u;
export const MAX_DEAL_TITLE = 120;
export const MAX_DEAL_TERMS = 200;
export const MAX_NEXT_ACTION = 120;
export const MAX_PI_NO = 40;
/** crm_deals.target: the 탐색 대상 label of the deal's inquiry (v6/inquiry-target.ts targetSnapshot cuts it to this). */
export const MAX_DEAL_TARGET = 160;
export const MAX_CUSTOMER_NOTE = 200;
/** Amounts up to 10^12 (numeric(14,2)). */
export const MAX_AMOUNT = 999_999_999_999;
/** Actor of the automatic stage moves. */
export const AUTO_ACTOR = "crm:auto";
/**
 * Actor of what the ERP's documents do to deals by themselves (kit 0.12.9, erp/deal-stages.ts): an open deal linked to its
 * document, its 견적번호 key replaced by the 계약번호, its stage moved forward to the document's.
 */
export const ERP_ACTOR = "crm:erp";

/** A change the domain refuses (the message is shown to staff). */
export class DealError extends Error {
  override name = "DealError";
}

export interface Deal {
  deal_id: string;
  customer_id: string;
  title: string;
  stage: number;
  status: DealStatus;
  currency: string | null;
  offer_amount: number | null;
  pi_no: string | null;
  pi_amount: number | null;
  received_amount: number;
  terms: string | null;
  next_action: string | null;
  proposal: Partial<Record<ProposalKind, string>>;
  docs: Partial<Record<DealDoc, { state: DocState; at: string }>>;
  assignee: string | null;
  created_at: string;
  created_by: string;
  updated_at: string;
  stage_at: string;
  /**
   * Kit 0.12.8: the inquiry the deal started from (the 새 거래 dialog's 문의 (탐색번호)), its 탐색번호 INQ_YYMMDD-NNN (kit
   * 0.12.9's form) and the 탐색 대상 label as it read then ("차종·세대 | 하위군", v6/inquiry-target.ts); null for a deal made
   * without one (before kit 0.12.9 - since then the screen makes deals from an inquiry only).
   */
  inquiry_id: string | null;
  inquiry_no: string | null;
  target: string | null;
}

export interface DealEvent {
  id: string;
  deal_id: string;
  customer_id: string;
  at: string;
  actor: string;
  kind: "create" | "stage" | "edit";
  from_stage: number | null;
  to_stage: number | null;
  amount: number | null;
  paid_on: string | null;
  message_id: string | null;
  note: string | null;
  data: Record<string, unknown>;
}

export interface CustomerNote {
  id: string;
  customer_id: string;
  at: string;
  actor: string;
  text: string;
}

/**
 * Fields `edit` may change (null clears an optional one). pi_no · pi_amount: no screen request sets them since kit 0.12.9
 * (the 견적 comes from the ERP - DEAL_EDIT refuses them, PI_FROM_ERP); the stored columns and the ERP feed's snapshot keep
 * them as they are.
 */
export interface DealChanges {
  title?: string;
  status?: DealStatus;
  currency?: string | null;
  offer_amount?: number | null;
  pi_no?: string | null;
  pi_amount?: number | null;
  terms?: string | null;
  next_action?: string | null;
}
/** The fields a DEAL_EDIT request may carry (kit 0.12.9: no pi_no · pi_amount - PI_FROM_ERP). */
export const DEAL_EDIT_FIELDS = ["title", "status", "currency", "offer_amount", "terms", "next_action"] as const satisfies ReadonlyArray<keyof DealChanges>;
/** DEAL_EDIT naming pi_no or pi_amount (kit 0.12.9, owner 2026-10-26): the 견적 (PI) comes from the ERP integration. */
export const PI_FIELDS: readonly string[] = ["pi_no", "pi_amount"];
export const PI_FROM_ERP = "견적 번호 · 금액은 ERP 에서 옵니다";
/** DEAL_CREATE without inquiry_id (kit 0.12.9, owner 2026-10-26 "새 거래는 문의에서만"). */
export const DEAL_NEEDS_INQUIRY = "문의(탐색번호)를 골라야 거래를 만들 수 있습니다";

interface Who {
  by: string;
  at: string;
  request_id?: string | null;
}

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
/** A real calendar day as YYYY-MM-DD. */
export const isDay = (s: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/u.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const actor = (by: string): string => {
  const a = by.trim();
  if (!a || a.length > 80) throw new DealError("담당자 계정 이름이 잘못되었습니다 (80자까지)");
  return a;
};
const clean = (s: string | null | undefined, max: number, what: string): string | null => {
  if (s === null || s === undefined) return null;
  const t = s.trim();
  if (!t) return null;
  if ([...t].length > max) throw new DealError(`${what}은(는) ${max}자까지입니다`);
  return t;
};
const amount = (v: number | null | undefined, what: string): number | null => {
  if (v === null || v === undefined) return null;
  if (!Number.isFinite(v) || v < 0 || v > MAX_AMOUNT) throw new DealError(`${what}이(가) 올바르지 않습니다`);
  return Math.round(v * 100) / 100;
};
export const stageName = (n: number): string => DEAL_STAGES[n - 1]?.ko ?? String(n);

// kit 0.12.8 (022_inquiry_no): the deal's inquiry, its number and the 탐색 대상 are read through to_jsonb, so deals still
// read and move on a database migrated only up to an earlier version (the ERP migration tests make their deals before 009
// and 019); the number by a scalar subquery - the deal is read FOR UPDATE, which an outer join would refuse
const DEAL_COLUMNS = `deal_id, customer_id, title, stage, status, currency, offer_amount::float8 AS offer_amount, pi_no, pi_amount::float8 AS pi_amount,
  received_amount::float8 AS received_amount, terms, next_action, proposal, docs, assignee, created_at, created_by, updated_at, stage_at,
  to_jsonb(crm_deals) ->> 'inquiry_id' AS inquiry_id, to_jsonb(crm_deals) ->> 'target' AS target,
  (SELECT to_jsonb(i) ->> 'inquiry_no' FROM crm_inquiries i WHERE i.inquiry_id = to_jsonb(crm_deals) ->> 'inquiry_id') AS inquiry_no`;
type DealRow = Omit<Deal, "created_at" | "updated_at" | "stage_at" | "offer_amount" | "pi_amount" | "received_amount"> & {
  created_at: Date | string;
  updated_at: Date | string;
  stage_at: Date | string;
  offer_amount: number | string | null;
  pi_amount: number | string | null;
  received_amount: number | string;
};
const toDeal = (r: DealRow): Deal => ({
  ...r,
  stage: Number(r.stage),
  offer_amount: num(r.offer_amount),
  pi_amount: num(r.pi_amount),
  received_amount: Number(r.received_amount),
  proposal: (r.proposal ?? {}) as Deal["proposal"],
  docs: (r.docs ?? {}) as Deal["docs"],
  created_at: iso(r.created_at)!,
  updated_at: iso(r.updated_at)!,
  stage_at: iso(r.stage_at)!,
});

export class DealRepository {
  constructor(readonly db: Db) {}

  async getDeal(id: string, q: Queryable = this.db): Promise<Deal | null> {
    const { rows } = await q.query<DealRow>(`SELECT ${DEAL_COLUMNS} FROM crm_deals WHERE deal_id = $1`, [id]);
    return rows[0] ? toDeal(rows[0]) : null;
  }

  /**
   * A new deal of a customer (stage 1 unless given). Kit 0.12.8: with the inquiry it starts from (the customer's own) and
   * its 탐색 대상 label - kept on the deal, and with the inquiry's number on the create event, so the timeline reads
   * "INQ_261025-001 새 거래 — 1 인쿼리 '…'" after the inquiry has left inquiries.json. The inquiry stays optional here
   * (deals made before kit 0.12.9, the tests); the screen's DEAL_CREATE must name one (cloud/bridge.ts DEAL_NEEDS_INQUIRY).
   */
  async create(input: { customer_id: string; title: string; stage?: number; currency?: string | null; offer_amount?: number | null; message_id?: string | null; note?: string | null; inquiry_id?: string | null; target?: string | null } & Who): Promise<Deal> {
    const by = actor(input.by);
    const title = clean(input.title, MAX_DEAL_TITLE, "차량");
    if (!title) throw new DealError("차량(거래 이름)을 입력하세요");
    const stage = input.stage ?? 1;
    if (!Number.isInteger(stage) || stage < 1 || stage > DEAL_STAGE_COUNT) throw new DealError(STAGE_RANGE_ERROR);
    const currency = input.currency ? input.currency.trim().toUpperCase() : null;
    if (currency !== null && !/^[A-Z]{3}$/u.test(currency)) throw new DealError("통화는 USD 처럼 세 글자입니다");
    const offer = amount(input.offer_amount, "제시가");
    const note = clean(input.note, 200, "메모");
    const inquiryId = input.inquiry_id ? input.inquiry_id : null;
    const target = inquiryId ? clean(input.target, MAX_DEAL_TARGET, "탐색 대상") : null;
    return this.db.transaction(async (tx) => {
      if (input.request_id) {
        const { rows } = await tx.query<DealRow>(`SELECT ${DEAL_COLUMNS} FROM crm_deals WHERE request_id = $1`, [input.request_id]);
        if (rows[0]) return toDeal(rows[0]);
      }
      const c = await tx.query("SELECT 1 FROM crm_customers WHERE customer_id = $1", [input.customer_id]);
      if (!c.rows.length) throw new DealError("고객이 없습니다");
      let inquiryNo: string | null = null;
      if (inquiryId) {
        // the texts of the screen's other inquiry requests (cloud/bridge.ts MARK_INQUIRY_MISSING · MARK_INQUIRY_OTHER)
        const { rows: q } = await tx.query<{ customer_id: string; inquiry_no: string }>("SELECT customer_id, inquiry_no FROM crm_inquiries WHERE inquiry_id = $1", [inquiryId]);
        if (!q[0]) throw new DealError("문의가 없습니다");
        if (q[0].customer_id !== input.customer_id) throw new DealError("다른 고객의 문의입니다");
        inquiryNo = q[0].inquiry_no;
      }
      const { rows: n } = await tx.query<{ n: string | number }>("SELECT nextval('crm_deal_no') AS n");
      const id = `D-${String(n[0]!.n).padStart(4, "0")}`;
      // the inquiry columns only when there is one (a deal without stays writable before 022, as DEAL_COLUMNS reads it)
      await tx.query(
        `INSERT INTO crm_deals (deal_id, customer_id, title, stage, currency, offer_amount, assignee, request_id, created_at, created_by, updated_at, stage_at${inquiryId ? ", inquiry_id, target" : ""})
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $7, $9, $9${inquiryId ? ", $10, $11" : ""})`,
        [id, input.customer_id, title, stage, currency, offer, by, input.request_id ?? null, input.at, ...(inquiryId ? [inquiryId, target] : [])],
      );
      await tx.query(
        "INSERT INTO crm_deal_events (deal_id, at, actor, kind, to_stage, message_id, note, data) VALUES ($1, $2, $3, 'create', $4, $5, $6, $7)",
        [id, input.at, by, stage, input.message_id ?? null, note, JSON.stringify(inquiryId ? { title, inquiry_id: inquiryId, inquiry_no: inquiryNo, target } : { title })],
      );
      return (await this.getDeal(id, tx))!;
    });
  }

  /**
   * Move a deal to a stage (forward, or back to correct a mistake - with the reason as its note, PRD Q76). At 7 and 9 a
   * confirmed payment (amount, day) is added to the received amount; at 3 the proposal kinds (stock / price) and at 13 a
   * document step are recorded, also when the deal is already at that stage. A finished deal (완료) is not moved. A deal
   * on hold (보류) or cancelled (취소) moves by hand only (kit 0.12.9, Q173): staff may move it, its status stays.
   * `onlyForward` (the automatic moves): nothing happens unless the deal is open and below `stage`.
   */
  async moveStage(input: {
    deal_id: string;
    stage: number;
    amount?: number | null;
    paid_on?: string | null;
    proposal?: ProposalKind | readonly ProposalKind[] | null;
    onlyForward?: boolean;
    doc?: { kind: DealDoc; state: DocState } | null;
    message_id?: string | null;
    note?: string | null;
  } & Who): Promise<{ deal: Deal; applied: boolean }> {
    const by = actor(input.by);
    const stage = input.stage;
    if (!Number.isInteger(stage) || stage < 1 || stage > DEAL_STAGE_COUNT) throw new DealError(STAGE_RANGE_ERROR);
    const paid = amount(input.amount, "입금액");
    if (paid !== null && (paid <= 0 || !PAYMENT_STAGES.includes(stage))) throw new DealError("입금액은 입금 확인 · 대금 완납 단계에서만 0보다 크게 적습니다");
    if (input.paid_on && paid === null) throw new DealError("입금일은 입금액과 함께 적습니다");
    if (input.paid_on && !isDay(input.paid_on)) throw new DealError("입금일은 YYYY-MM-DD 로 적으세요");
    const proposals: ProposalKind[] = input.proposal ? (typeof input.proposal === "string" ? [input.proposal as ProposalKind] : [...input.proposal]) : [];
    if (proposals.some((k) => !(PROPOSAL_KINDS as readonly string[]).includes(k))) throw new DealError("제시 종류는 재고 · 가격입니다");
    if (proposals.length && stage !== PROPOSAL_STAGE) throw new DealError("재고 · 가격 제시는 3단계(제시)에서만 기록합니다");
    if (input.doc && stage !== DOCS_STAGE) throw new DealError(`서류 요청 · 전송은 ${DOCS_STAGE}단계(서류)에서만 기록합니다`);
    const note = clean(input.note, 200, "메모");
    return this.db.transaction(async (tx) => {
      if (input.request_id) {
        const { rows } = await tx.query<{ deal_id: string }>("SELECT deal_id FROM crm_deal_events WHERE request_id = $1", [input.request_id]);
        if (rows[0]) return { deal: (await this.getDeal(rows[0].deal_id, tx))!, applied: false };
      }
      const { rows } = await tx.query<DealRow>(`SELECT ${DEAL_COLUMNS} FROM crm_deals WHERE deal_id = $1 FOR UPDATE`, [input.deal_id]);
      if (!rows[0]) throw new DealError("거래가 없습니다");
      const d = toDeal(rows[0]);
      // the automatic moves: a deal in progress only - one on hold or cancelled moves by hand alone (Q173)
      if (input.onlyForward && (d.status !== "open" || d.stage >= stage)) return { deal: d, applied: false };
      if (d.status === "done") throw new DealError(`${DEAL_STATUS_NAMES[d.status]}된 거래입니다 — 상태를 진행으로 바꾼 뒤 옮기세요`);
      if (stage === d.stage && paid === null && !proposals.length && !input.doc) throw new DealError(`이미 ${stage}단계(${stageName(stage)})입니다`);
      if (stage < d.stage && !note) throw new DealError(`${d.stage}단계(${stageName(d.stage)})에서 ${stage}단계로 되돌리는 이유를 메모에 적으세요`);
      const proposal = { ...d.proposal };
      for (const k of proposals) proposal[k] = input.at;
      const docs = { ...d.docs };
      if (input.doc) docs[input.doc.kind] = { state: input.doc.state, at: input.at };
      await tx.query(
        `UPDATE crm_deals SET stage = $2, stage_at = CASE WHEN stage = $2 THEN stage_at ELSE $3 END, received_amount = received_amount + $4,
                proposal = $5, docs = $6, updated_at = $3 WHERE deal_id = $1`,
        [d.deal_id, stage, input.at, paid ?? 0, JSON.stringify(proposal), JSON.stringify(docs)],
      );
      await tx.query(
        `INSERT INTO crm_deal_events (deal_id, at, actor, kind, from_stage, to_stage, amount, paid_on, message_id, note, data, request_id)
         VALUES ($1, $2, $3, 'stage', $4, $5, $6, $7, $8, $9, $10, $11)`,
        [d.deal_id, input.at, by, d.stage, stage, paid, input.paid_on ?? null, input.message_id ?? null, note,
          JSON.stringify({ ...(proposals.length ? { proposal: proposals } : {}), ...(input.doc ? { doc: input.doc } : {}), ...(paid !== null && d.currency ? { currency: d.currency } : {}) }),
          input.request_id ?? null],
      );
      return { deal: (await this.getDeal(d.deal_id, tx))!, applied: true };
    });
  }

  /**
   * The automatic stages (PRD Q73): an open deal at 인쿼리 moves to 탐색 when an auction search is stored for its
   * customer after it entered that stage, and a deal below 제시 moves to 제시 (stock and price) when an offer with lots
   * to its customer is approved after that. Drafts (kind draft) are not offers. Returns the moves made.
   *
   * Kit 0.12.10 (every new inquiry searched by itself - cloud/bridge.ts autoSearch): a deal made from an inquiry moves on
   * its own inquiry's searches and offers only - a search or an offer of another inquiry of the customer is that
   * inquiry's. A deal without an inquiry (made before kit 0.12.9) moves on any search of its customer, and an offer for no
   * inquiry of the customer (none, or a group offer from another customer's inquiry) on every deal, as before. Its inquiry's search counts even when stored before the deal was made (the
   * automatic search runs as the inquiry arrives, the deal comes later) - unless staff moved the deal back to 인쿼리
   * since (stage_at after created_at): then only a search after that.
   */
  async autoAdvance(at: string): Promise<Array<{ deal_id: string; to: number }>> {
    const moves: Array<{ deal_id: string; to: number }> = [];
    // the deal's inquiry through to_jsonb, as DEAL_COLUMNS reads it (a database migrated only up to before 022)
    const { rows: offered } = await this.db.query<{ deal_id: string }>(
      `SELECT d.deal_id FROM crm_deals d
        WHERE d.status = 'open' AND d.stage < $1 AND EXISTS (
          SELECT 1 FROM crm_dispatches x WHERE x.status = 'approved' AND x.data->'recipient_ids' @> jsonb_build_array(d.customer_id)
             AND coalesce(x.data->>'kind', 'offer') <> 'draft' AND jsonb_typeof(x.data->'lot_keys') = 'array' AND jsonb_array_length(x.data->'lot_keys') > 0
             AND x.decided_at > d.stage_at
             -- kit 0.12.11: a Telegram offer moves the deal once its cancel window is over, never when it was cancelled
             AND ${notCancelledSql("x", "$2::timestamptz")}
             -- an offer for another inquiry of this customer is that inquiry's (a group offer from another customer's counts)
             AND NOT EXISTS (SELECT 1 FROM crm_inquiries i WHERE i.inquiry_id = x.inquiry_id AND i.customer_id = d.customer_id
                               AND to_jsonb(d) ->> 'inquiry_id' IS NOT NULL AND i.inquiry_id <> to_jsonb(d) ->> 'inquiry_id'))
        ORDER BY d.deal_id`,
      [PROPOSAL_STAGE, at],
    );
    for (const r of offered) {
      const m = await this.moveStage({ deal_id: r.deal_id, stage: PROPOSAL_STAGE, proposal: PROPOSAL_KINDS, onlyForward: true, note: "차량 제시 발송 승인 (자동)", by: AUTO_ACTOR, at });
      if (m.applied) moves.push({ deal_id: r.deal_id, to: PROPOSAL_STAGE });
    }
    const { rows: searched } = await this.db.query<{ deal_id: string }>(
      `SELECT d.deal_id FROM crm_deals d
        WHERE d.status = 'open' AND d.stage = 1 AND EXISTS (
          SELECT 1 FROM crm_searches s WHERE s.customer_id = d.customer_id AND
            CASE WHEN to_jsonb(d) ->> 'inquiry_id' IS NULL THEN s.created_at > d.stage_at
                 ELSE s.inquiry_id = to_jsonb(d) ->> 'inquiry_id' AND (s.created_at > d.stage_at OR d.stage_at <= d.created_at) END)
        ORDER BY d.deal_id`,
    );
    for (const r of searched) {
      const m = await this.moveStage({ deal_id: r.deal_id, stage: 2, onlyForward: true, note: "경매 검색 (자동)", by: AUTO_ACTOR, at });
      if (m.applied) moves.push({ deal_id: r.deal_id, to: 2 });
    }
    return moves;
  }

  /** Change a deal's details or status; returns the names of the fields that changed (none: nothing recorded). */
  async edit(input: { deal_id: string; changes: DealChanges; note?: string | null } & Who): Promise<{ deal: Deal; changed: string[] }> {
    const by = actor(input.by);
    const c = input.changes;
    const next: Record<string, unknown> = {};
    if (c.title !== undefined) {
      const t = clean(c.title, MAX_DEAL_TITLE, "차량");
      if (!t) throw new DealError("차량(거래 이름)을 입력하세요");
      next.title = t;
    }
    if (c.status !== undefined) {
      if (!(DEAL_STATUSES as readonly string[]).includes(c.status)) throw new DealError("거래 상태를 고르세요");
      next.status = c.status;
    }
    if (c.currency !== undefined) {
      const cur = c.currency ? c.currency.trim().toUpperCase() : null;
      if (cur !== null && !/^[A-Z]{3}$/u.test(cur)) throw new DealError("통화는 USD 처럼 세 글자입니다");
      next.currency = cur;
    }
    if (c.offer_amount !== undefined) next.offer_amount = amount(c.offer_amount, "제시가");
    if (c.pi_amount !== undefined) next.pi_amount = amount(c.pi_amount, "PI 금액");
    if (c.pi_no !== undefined) next.pi_no = clean(c.pi_no, MAX_PI_NO, "PI 번호");
    if (c.terms !== undefined) next.terms = clean(c.terms, MAX_DEAL_TERMS, "거래 조건");
    if (c.next_action !== undefined) next.next_action = clean(c.next_action, MAX_NEXT_ACTION, "다음 할 일");
    if (!Object.keys(next).length) throw new DealError("바꿀 항목이 없습니다");
    const note = clean(input.note, 200, "메모");
    return this.db.transaction(async (tx) => {
      if (input.request_id) {
        const { rows } = await tx.query<{ deal_id: string; data: { changed?: Record<string, unknown> } }>("SELECT deal_id, data FROM crm_deal_events WHERE request_id = $1", [input.request_id]);
        if (rows[0]) return { deal: (await this.getDeal(rows[0].deal_id, tx))!, changed: Object.keys(rows[0].data?.changed ?? {}) };
      }
      const { rows } = await tx.query<DealRow>(`SELECT ${DEAL_COLUMNS} FROM crm_deals WHERE deal_id = $1 FOR UPDATE`, [input.deal_id]);
      if (!rows[0]) throw new DealError("거래가 없습니다");
      const d = toDeal(rows[0]) as unknown as Record<string, unknown>;
      const changed: Record<string, { from: unknown; to: unknown }> = {};
      for (const [k, v] of Object.entries(next)) if (d[k] !== v) changed[k] = { from: d[k] ?? null, to: v };
      const keys = Object.keys(changed);
      if (!keys.length) return { deal: toDeal(rows[0]), changed: [] };
      const sets = keys.map((k, i) => `${k} = $${i + 3}`).join(", ");
      await tx.query(`UPDATE crm_deals SET ${sets}, updated_at = $2 WHERE deal_id = $1`, [input.deal_id, input.at, ...keys.map((k) => changed[k]!.to)]);
      await tx.query(
        "INSERT INTO crm_deal_events (deal_id, at, actor, kind, note, data, request_id) VALUES ($1, $2, $3, 'edit', $4, $5, $6)",
        [input.deal_id, input.at, by, note, JSON.stringify({ changed }), input.request_id ?? null],
      );
      return { deal: (await this.getDeal(input.deal_id, tx))!, changed: keys };
    });
  }

  async addNote(input: { customer_id: string; text: string } & Who): Promise<CustomerNote> {
    const by = actor(input.by);
    const text = clean(input.text, MAX_CUSTOMER_NOTE, "메모");
    if (!text) throw new DealError("메모를 입력하세요");
    return this.db.transaction(async (tx) => {
      if (input.request_id) {
        const { rows } = await tx.query<NoteRow>("SELECT id::text AS id, customer_id, at, actor, text FROM crm_customer_notes WHERE request_id = $1", [input.request_id]);
        if (rows[0]) return toNote(rows[0]);
      }
      const c = await tx.query("SELECT 1 FROM crm_customers WHERE customer_id = $1", [input.customer_id]);
      if (!c.rows.length) throw new DealError("고객이 없습니다");
      const { rows } = await tx.query<NoteRow>(
        "INSERT INTO crm_customer_notes (customer_id, at, actor, text, request_id) VALUES ($1, $2, $3, $4, $5) RETURNING id::text AS id, customer_id, at, actor, text",
        [input.customer_id, input.at, by, text, input.request_id ?? null],
      );
      return toNote(rows[0]!);
    });
  }

  /** Deals in progress or on hold, and the others changed since `since`; newest change first. */
  async listDeals(since: string, limit = 1000): Promise<Deal[]> {
    const { rows } = await this.db.query<DealRow>(
      `SELECT ${DEAL_COLUMNS} FROM crm_deals WHERE status IN ('open', 'hold') OR updated_at >= $1 ORDER BY updated_at DESC, deal_id DESC LIMIT $2`,
      [since, limit],
    );
    return rows.map(toDeal);
  }

  /** Events of these deals, newest first (at most `perDeal` each). */
  async listEvents(dealIds: readonly string[], perDeal = 60): Promise<DealEvent[]> {
    if (!dealIds.length) return [];
    const { rows } = await this.db.query<Omit<DealEvent, "at" | "amount" | "paid_on" | "from_stage" | "to_stage"> & { at: Date | string; amount: number | string | null; paid_on: string | null; from_stage: number | null; to_stage: number | null }>(
      `SELECT id, deal_id, customer_id, at, actor, kind, from_stage, to_stage, amount, paid_on, message_id, note, data FROM (
         SELECT e.id::text AS id, e.deal_id, d.customer_id, e.at, e.actor, e.kind, e.from_stage, e.to_stage, e.amount::float8 AS amount, to_char(e.paid_on, 'YYYY-MM-DD') AS paid_on, e.message_id, e.note, e.data,
                row_number() OVER (PARTITION BY e.deal_id ORDER BY e.at DESC, e.id DESC) AS n, e.id AS seq
           FROM crm_deal_events e JOIN crm_deals d ON d.deal_id = e.deal_id WHERE e.deal_id = ANY($1::text[])
       ) x WHERE n <= $2 ORDER BY at DESC, seq DESC`,
      [[...dealIds], perDeal],
    );
    return rows.map((r) => ({
      ...r,
      at: iso(r.at)!,
      amount: num(r.amount),
      from_stage: r.from_stage === null ? null : Number(r.from_stage),
      to_stage: r.to_stage === null ? null : Number(r.to_stage),
      data: (r.data ?? {}) as Record<string, unknown>,
    }));
  }

  /** Notes of these customers, newest first (at most `perCustomer` each). */
  async listNotes(customerIds: readonly string[], perCustomer = 20): Promise<CustomerNote[]> {
    if (!customerIds.length) return [];
    const { rows } = await this.db.query<NoteRow>(
      `SELECT id, customer_id, at, actor, text FROM (
         SELECT id::text AS id, customer_id, at, actor, text, row_number() OVER (PARTITION BY customer_id ORDER BY at DESC, id DESC) AS n, id AS seq
           FROM crm_customer_notes WHERE customer_id = ANY($1::text[])
       ) x WHERE n <= $2 ORDER BY at DESC, seq DESC`,
      [[...customerIds], perCustomer],
    );
    return rows.map(toNote);
  }
}

type NoteRow = Omit<CustomerNote, "at"> & { at: Date | string };
const toNote = (r: NoteRow): CustomerNote => ({ id: String(r.id), customer_id: r.customer_id, at: iso(r.at)!, actor: r.actor, text: r.text });
