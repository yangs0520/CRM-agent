/**
 * ERP 거래 단계 연동 (kit 0.12.9, owner 2026-10-26 ① "고객별 ERP 거래 단계 CRM 연동" - "진행 거래는 자동 이동"; Q171 · Q173):
 * what the cloud-sync pass does with the ERP's documents (erp/docs.ts) on the CRM's deals, right after the automatic
 * 탐색 · 제시 moves (DealRepository.autoAdvance):
 *
 *   follow   an open deal holding a 견적번호 (PI_…) whose document now has a 계약번호 (a deposit or the formal contract -
 *            ERP R-12.8 · R-13.2) takes the 계약번호 as its erp_ref
 *   link     an open deal without erp_ref, made from an inquiry, whose customer is linked to a buyer of the mirror, is
 *            linked to that buyer's document when exactly one document no deal holds and not terminated has a vehicle
 *            whose VIN tail (last 6) is that of a VIS the deal's inquiry offered the customer (its approved offers: the
 *            items' VIS and the offered lots' VIS); none or several - or the one has no number yet: nothing (the screen
 *            keeps offering the candidates, DEAL_ERP_LINK)
 *   advance  an open deal holding a document moves forward - never back - to the document's stage (the highest ERP fact;
 *            물류 10 - 13 only once paid in full, as the hints), note "ERP — <what the fact says>"; a deal in won records
 *            the payment at 7 · 9 as the hint's add_krw would: passing 9 on the way to a 물류 stage (or 7 on the way to
 *            8) it stops there first with the amount. A deal staff moved back is not moved again until the ERP shows a
 *            stage above the one it was moved back from.
 *
 * Every change is an ordinary deal event by actor crm:erp (ERP_ACTOR) - a link through ErpFeed.link, a move through
 * DealRepository.moveStage - so the deal log and the ERP feed (erp-feed/0.2, the outbox trigger) show it. Hold (보류),
 * cancelled (취소) and done (완료) deals are never touched (Q173: they move by hand only). Nothing here reads the feed and
 * the mirror changes only on an ERP import, so nothing loops: a second pass finds nothing left to do. The cloud-sync
 * service runs it unless CRM_ERP_AUTO_STAGE=off; off, the deals' ERP suggestions (stage_hint) work as in kit 0.12.8.
 * Logs carry counts and error classes only.
 */
import type { Db } from "../storage/db.js";
import { DealRepository, ERP_ACTOR, isDay, MAX_AMOUNT, PAYMENT_STAGES } from "../storage/deals.js";
import { docHolder, docIndex, docNumber, dealRefs, ERP_STAGE, paymentAdd, readDocs, type ErpDoc } from "./docs.js";
import { ErpFeed } from "./feed.js";
import { PI_NO_RE } from "./ledger.js";

/** The env switch of the cloud-sync service (systemd env): "off" turns the automatic link and moves off. */
export const ERP_AUTO_STAGE_ENV = "CRM_ERP_AUTO_STAGE";
/** CRM_ERP_AUTO_STAGE: on unless it reads "off" (any case, spaces around). */
export const erpAutoStageFromEnv = (env: Readonly<Record<string, string | undefined>>): boolean => (env[ERP_AUTO_STAGE_ENV] ?? "").trim().toLowerCase() !== "off";

/** The note of a move: "ERP — " and what the fact says ("ERP — 입금 12,000,000원"). */
export const erpMoveNote = (what: string): string => [...`ERP — ${what}`].slice(0, 200).join("");

export interface ErpDealSyncReport {
  /** Deals whose 견적번호 key became the 계약번호. */
  refs: number;
  /** Deals linked to a document. */
  links: number;
  /** Stage moves made (a payment step and the move after it count as two). */
  moves: Array<{ deal_id: string; to: number }>;
  /** Deals a step failed on (the next pass tries again), and the error classes - for the log line, never a message. */
  failed: number;
  errors: string[];
}

interface OpenDeal {
  deal_id: string;
  customer_id: string;
  stage: number;
  currency: string | null;
  received_amount: number;
  erp_ref: string | null;
  inquiry_id: string | null;
}

/** An error's class name ("TypeError"), never its text. */
const errorName = (err: unknown): string => {
  const n = (err as { name?: unknown } | null)?.name;
  return typeof n === "string" && /^[A-Za-z][A-Za-z0-9_]{0,40}$/u.test(n) ? n : "Error";
};

/**
 * The VIN tails (last 6) of the VIS each deal's inquiry offered its customer: the approved offers (crm_dispatches) of
 * that inquiry to that customer - their items' VIS (G9's own stock) and the VIS of the lots they offered (crm_lots, an
 * auction lot before G9 bought it too).
 */
export async function offeredTails(db: Db, dealIds: readonly string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!dealIds.length) return out;
  const { rows } = await db.query<{ deal_id: string; tail: string }>(
    `SELECT DISTINCT d.deal_id, right(v.vis, 6) AS tail
       FROM crm_deals d
       JOIN crm_dispatches x ON x.inquiry_id = d.inquiry_id AND x.status = 'approved' AND x.data->'recipient_ids' @> jsonb_build_array(d.customer_id)
       CROSS JOIN LATERAL (
         SELECT it->>'vis' AS vis FROM jsonb_array_elements(CASE WHEN jsonb_typeof(x.data->'items') = 'array' THEN x.data->'items' ELSE '[]'::jsonb END) it
         UNION
         SELECT l.vis FROM crm_lots l
          WHERE l.vis IS NOT NULL
            AND l.vehicle_id IN (SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(x.data->'lot_keys') = 'array' THEN x.data->'lot_keys' ELSE '[]'::jsonb END))
       ) v
      WHERE d.deal_id = ANY($1::text[]) AND v.vis ~ '^[A-HJ-NPR-Z0-9]{8}$'`,
    [[...dealIds]],
  );
  for (const r of rows) out.set(r.deal_id, (out.get(r.deal_id) ?? new Set<string>()).add(r.tail));
  return out;
}

/**
 * Follow, link and advance (see the header) for every open deal, in that order; returns what it did. A failure on one
 * deal is counted and the others go on.
 */
export async function erpDealSync(db: Db, now: Date): Promise<ErpDealSyncReport> {
  const report: ErpDealSyncReport = { refs: 0, links: 0, moves: [], failed: 0, errors: [] };
  const { rows: open } = await db.query<OpenDeal>(
    `SELECT deal_id, customer_id, stage, currency, received_amount::float8 AS received_amount, erp_ref, inquiry_id
       FROM crm_deals WHERE status = 'open' ORDER BY deal_id`,
  );
  if (!open.length) return report;
  const { rows: links } = await db.query<{ customer_id: string; code: string }>(
    "SELECT l.customer_id, b.code FROM crm_buyer_links l JOIN crm_erp_buyers b ON b.code = l.buyer_code WHERE l.customer_id = ANY($1::text[])",
    [[...new Set(open.map((d) => d.customer_id))]],
  );
  const buyerOf = new Map(links.map((l) => [l.customer_id, l.code]));
  const docs = await readDocs(db, { buyers: [...new Set(buyerOf.values())], numbers: open.flatMap((d) => (d.erp_ref ? [d.erp_ref] : [])) });
  if (!docs.length) return report;
  const index = docIndex(docs);
  const refs = await dealRefs(db);
  const feed = new ErpFeed(db, { now: () => now });
  const failed = new Set<string>();
  const fail = (d: OpenDeal, err: unknown): void => {
    failed.add(d.deal_id);
    const name = errorName(err);
    if (!report.errors.includes(name)) report.errors.push(name);
  };
  const relink = async (d: OpenDeal, ref: string): Promise<boolean> => {
    try {
      const r = await feed.link(d.deal_id, ref, ERP_ACTOR);
      if (d.erp_ref) refs.delete(d.erp_ref);
      refs.set(ref, d.deal_id);
      d.erp_ref = ref;
      return r.changed;
    } catch (err) {
      // the key taken meanwhile (ErpError) or the database: the next pass reads the deal again
      fail(d, err);
      return false;
    }
  };

  // follow: the 견적번호 key of an open deal → its document's 계약번호
  for (const d of open) {
    if (!d.erp_ref || !PI_NO_RE.test(d.erp_ref)) continue;
    const doc = index.get(d.erp_ref);
    if (!doc?.contract_no || docHolder(doc, refs, d.deal_id)) continue;
    if (await relink(d, doc.contract_no)) report.refs += 1;
  }

  // link: the one document of the customer's buyer with a vehicle the deal's inquiry offered
  const loose = open.filter((d) => !d.erp_ref && d.inquiry_id && buyerOf.has(d.customer_id));
  const tails = await offeredTails(db, loose.map((d) => d.deal_id));
  for (const d of loose) {
    const mine = tails.get(d.deal_id);
    if (!mine?.size) continue;
    const code = buyerOf.get(d.customer_id)!;
    const hits = docs.filter((x) => x.buyer_code === code && !x.terminated && !docHolder(x, refs) && x.vin_tails.some((t) => mine.has(t)));
    const no = hits.length === 1 ? docNumber(hits[0]!) : null;
    if (no && (await relink(d, no))) report.links += 1;
  }

  // advance: forward only, to the document's stage
  const linked = open.filter((d) => d.erp_ref && !failed.has(d.deal_id));
  if (!linked.length) {
    report.failed = failed.size;
    return report;
  }
  const { rows: back } = await db.query<{ deal_id: string; back: number }>(
    `SELECT deal_id, max(from_stage)::int AS back FROM crm_deal_events
      WHERE kind = 'stage' AND to_stage < from_stage AND deal_id = ANY($1::text[]) GROUP BY deal_id`,
    [linked.map((d) => d.deal_id)],
  );
  const backFrom = new Map(back.map((r) => [r.deal_id, Number(r.back)]));
  const deals = new DealRepository(db);
  const at = now.toISOString();
  for (const d of linked) {
    const doc = index.get(d.erp_ref!);
    if (!doc || doc.stage === null || doc.stage <= d.stage) continue;
    const top = doc.stage;
    // staff moved it back: the ERP has to show a stage above the one it was moved back from
    const was = backFrom.get(d.deal_id);
    if (was !== undefined && top <= was) continue;
    try {
      for (const to of steps(d, doc, top)) {
        const fact = doc.facts.find((f) => f.stage === to);
        if (!fact) break;
        let amount = PAYMENT_STAGES.includes(to) ? paymentAdd(d, doc, to).add : null;
        if (amount !== null && amount > MAX_AMOUNT) amount = null;
        const m = await deals.moveStage({
          deal_id: d.deal_id,
          stage: to,
          amount,
          paid_on: amount !== null && fact.date && isDay(fact.date) ? fact.date : null,
          onlyForward: true,
          note: erpMoveNote(fact.what),
          by: ERP_ACTOR,
          at,
        });
        if (!m.applied) break;
        report.moves.push({ deal_id: d.deal_id, to });
        d.stage = m.deal.stage;
        d.received_amount = m.deal.received_amount;
      }
    } catch (err) {
      fail(d, err);
    }
  }
  report.failed = failed.size;
  return report;
}

/**
 * The moves to `top`: a deal in won that has money to record stops at the payment stage it would pass first - 9 on the
 * way to a 물류 stage, 7 on the way to 8 - so the amount is recorded with its stage, as staff would by hand.
 */
function steps(d: OpenDeal, doc: ErpDoc, top: number): number[] {
  const out: number[] = [];
  if (d.currency === "KRW") {
    if (top > ERP_STAGE.paid && d.stage < ERP_STAGE.paid && paymentAdd(d, doc, ERP_STAGE.paid).add !== null) out.push(ERP_STAGE.paid);
    else if (top === ERP_STAGE.formal && d.stage < ERP_STAGE.received && paymentAdd(d, doc, ERP_STAGE.received).add !== null) out.push(ERP_STAGE.received);
  }
  out.push(top);
  return out;
}
