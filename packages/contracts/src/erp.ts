/**
 * ERP access point (PRD §3 D23, Q79; docs/ERP_INTERFACE.md): the deal-change feed an ERP reads with `crm erp feed`.
 *
 * One item per crm_deal_events row (create, stage, edit - by staff or automatic), captured into crm_erp_outbox by a
 * deferred trigger at commit with the deal as it stood then. The CRM sends nothing: an ERP reads the feed and
 * acknowledges what it took (`crm erp ack --upto <id>`). Delivery is at-least-once - a consumer dedupes by `id`
 * (or `event_id`, the same change).
 *
 * Strict on purpose (unlike the WhatsApp payloads): every object rejects unknown keys, so nothing beyond these fields
 * can leave the CRM through the feed. Not in the feed: customer personal data (the customer is its customer_id only -
 * no name, phone, e-mail or country), free-text notes (crm_deal_events.note: only `has_note`), the staff memo
 * next_action and the assignee, chats and message texts (`message_id` is the evidence message's id), and the old and
 * new values of an edit (field names only - the deal snapshot holds the values after the change).
 *
 * Amounts are decimal strings with exactly two decimals ("1234.50"), never JSON numbers: numeric(14,2) in the database,
 * passed through as text so nothing is rounded. Times are ISO 8601 in UTC ("2026-10-13T01:02:03.456Z").
 */
import { z } from "zod";

/**
 * erp-feed/0.2 (kit 0.12.6): the 13 stages (인쿼리 1-3 · 계약 4-9 · 물류 10-13, owner 2026-10-25) - 0.1 had 14. Every
 * outbox row, acknowledged or not, was renumbered when migration 019_stages13 ran (10 · 11 → 9, 12-14 → 11-13), so an
 * item read again (--after) carries 0.2 numbers too.
 */
export const ERP_FEED_SCHEMA = "erp-feed/0.2";
/**
 * The ERP's key on a deal (crm_deals.erp_ref, same CHECK): an invoice, order or record number of the ERP - kit 0.12.9: the
 * ERP document's 계약번호 (G9_YYMMDD-NN) or a P/I document's 견적번호 (PI_YYMMDD-NN).
 */
export const ERP_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/u;
/** Outbox and event ids: bigint as a digit string. */
export const ERP_ID_RE = /^(0|[1-9][0-9]{0,18})$/u;
/** numeric(14,2) as text: up to 12 integer digits and always two decimals. */
export const ERP_DECIMAL_RE = /^(0|[1-9][0-9]{0,11})\.[0-9]{2}$/u;
export const ERP_DEAL_ID_RE = /^D-[0-9]{4,}$/u;
/** Deal field names in an edit (changed values are not in the feed). */
export const ERP_FIELD_RE = /^[a-z][a-z0-9_]{0,39}$/u;

export const ERP_CHANGE_KINDS = ["create", "stage", "edit"] as const;
export const ERP_DEAL_STATUSES = ["open", "hold", "done", "cancelled"] as const;
export const ERP_PROPOSAL_KINDS = ["stock", "price"] as const;
export const ERP_DOC_KINDS = ["export_declaration", "deregistration"] as const;
export const ERP_DOC_STATES = ["requested", "sent"] as const;
export const ERP_STAGE_COUNT = 13;

/** Text of at most `max` characters as PostgreSQL counts them (code points; one may take two UTF-16 units). */
const text = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max * 2)
    .refine((s) => [...s].length <= max, { message: `at most ${max} characters` });
const isoUtc = z.iso.datetime();
const stage = z.number().int().min(1).max(ERP_STAGE_COUNT);
const currency = z.string().regex(/^[A-Z]{3}$/u);

export const ErpDecimal = z.string().regex(ERP_DECIMAL_RE);
export type ErpDecimal = z.infer<typeof ErpDecimal>;
export const ErpRef = z.string().regex(ERP_REF_RE);
export type ErpRef = z.infer<typeof ErpRef>;
const ErpId = z.string().regex(ERP_ID_RE);

/** The deal when the change committed (crm_deals without next_action, assignee and the screen request id). */
export const ErpDealSnapshot = z.strictObject({
  deal_id: z.string().regex(ERP_DEAL_ID_RE),
  /** The CRM's own customer id (random, e.g. "CWA-…") - the only reference to the customer. */
  customer_id: text(1, 128),
  /** The car(s), as staff write it. */
  title: text(1, 120),
  stage,
  status: z.enum(ERP_DEAL_STATUSES),
  currency: currency.nullable(),
  /** 제시가 - the price agreed with the customer. */
  offer_amount: ErpDecimal.nullable(),
  pi_no: text(0, 40).nullable(),
  pi_amount: ErpDecimal.nullable(),
  /** Sum of the payments staff confirmed (stages 7 and 9 - 입금 확인 · 대금 완납). */
  received_amount: ErpDecimal,
  terms: text(0, 200).nullable(),
  /** Stage 3: when stock and price were proposed. */
  proposal: z.strictObject({ stock: isoUtc.optional(), price: isoUtc.optional() }),
  /** Stage 13 (서류): 수출신고필증 and 말소증, each requested by the customer and then sent. */
  docs: z.strictObject({
    export_declaration: z.strictObject({ state: z.enum(ERP_DOC_STATES), at: isoUtc }).optional(),
    deregistration: z.strictObject({ state: z.enum(ERP_DOC_STATES), at: isoUtc }).optional(),
  }),
  erp_ref: ErpRef.nullable(),
  created_at: isoUtc,
  updated_at: isoUtc,
  /** When the current stage was entered. */
  stage_at: isoUtc,
});
export type ErpDealSnapshot = z.infer<typeof ErpDealSnapshot>;

/** What this change did. Stages are set on create (to_stage) and stage moves; a payment carries amount and day. */
export const ErpChange = z.strictObject({
  from_stage: stage.nullable(),
  to_stage: stage.nullable(),
  /** A payment staff confirmed with this move (stages 7 and 9). */
  amount: ErpDecimal.nullable(),
  paid_on: z.iso.date().nullable(),
  /** The deal's currency when the payment was recorded. */
  currency: currency.nullable(),
  /** Staff wrote a note with the change; the note itself is not in the feed. */
  has_note: z.boolean(),
  /** The customer message this change rests on (its id only). */
  message_id: text(1, 200).nullable(),
  data: z.strictObject({
    proposal: z.array(z.enum(ERP_PROPOSAL_KINDS)).min(1).optional(),
    doc: z.strictObject({ kind: z.enum(ERP_DOC_KINDS), state: z.enum(ERP_DOC_STATES) }).optional(),
    /** Names of the fields an edit changed (the new values are in `deal`). */
    changed: z.array(z.string().regex(ERP_FIELD_RE)).min(1).optional(),
  }),
});
export type ErpChange = z.infer<typeof ErpChange>;

export const ErpFeedItem = z.strictObject({
  schema: z.literal(ERP_FEED_SCHEMA),
  /** Outbox id: increasing, the cursor (`--after`) and the acknowledgement (`ack --upto`). */
  id: ErpId,
  /** crm_deal_events.id - the same change; one outbox row per event. */
  event_id: ErpId,
  /** When the change happened. */
  at: isoUtc,
  kind: z.enum(ERP_CHANGE_KINDS),
  /**
   * Who made it: the staff account of the screen ("apps-script:…"), "crm:auto" for the automatic moves, "crm:erp" for what
   * the ERP's documents did to an open deal by themselves (kit 0.12.9: the link, 견적번호 → 계약번호, the forward moves),
   * or the ERP.
   */
  actor: text(1, 80),
  deal_id: z.string().regex(ERP_DEAL_ID_RE),
  /** The deal's ERP key when the feed is read (deal.erp_ref is the one at the change). */
  erp_ref: ErpRef.nullable(),
  change: ErpChange,
  deal: ErpDealSnapshot,
  /** When an ERP acknowledged this item (null: not yet). */
  acked_at: isoUtc.nullable(),
});
export type ErpFeedItem = z.infer<typeof ErpFeedItem>;

/** `crm erp status --json`. */
export const ErpFeedStatus = z.strictObject({
  schema: z.literal(ERP_FEED_SCHEMA),
  pending: z.number().int().nonnegative(),
  acked: z.number().int().nonnegative(),
  /** When the oldest change not yet acknowledged committed. */
  oldest_pending_at: isoUtc.nullable(),
  last_acked_at: isoUtc.nullable(),
  /** Deals with an ERP key. */
  linked_deals: z.number().int().nonnegative(),
});
export type ErpFeedStatus = z.infer<typeof ErpFeedStatus>;
