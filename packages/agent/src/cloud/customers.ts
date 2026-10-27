/**
 * state/customers.json for the Apps Script screen (PRD §3 D22): the customers the screen's 대화 · 고객 로그 · 거래 진행
 * views list, with their 24-hour window, consent, message counts, deals (13 stages - 14 before kit 0.12.6) and their events, staff notes and
 * the CRM's own messages to them (dispatches: offers and drafts written on the screen).
 *
 * Which customers: those with a message or an inquiry in the last 14 days, a deal in progress or changed in the last 90
 * days, a note in the last 14 days, or a dispatch waiting for approval - the most recently active 500. Names are shown
 * as stored (the screen already shows them on approval cards); numbers and Telegram user ids only as their last four
 * digits, never a Telegram username - except for a customer linked to a buyer of the ERP mirror (kit 0.10.0, Q91): its
 * card also carries the whole number (phone_full) and Telegram user id (tg_user_id) for the screen's conversation
 * links. A person's link to a code the mirror no longer has (the ERP dropped or renamed the buyer, and no buyer lists
 * the old code as an alias - buyers/link.ts) is shown as it is - buyer_code with buyer_in_erp false - and carries no
 * whole number; a person's unlink is buyer_unlinked (automatic linking is off for that customer). Note texts are what
 * staff typed on the screen. Dispatch bodies are the exact messages the customer would get; a Telegram dispatch
 * carries its send state (the tg-user service sends approved ones from the company account).
 *
 * Kit 0.12.0: each card says whether the company has ever been in touch with the customer (first_contact - the
 * [최초 연락] badge, Q111) and carries the customer's own profile name the boilerplate {{buyer_name}} takes without an
 * ERP buyer (profile_name - never the stored name, which may be one staff saved in the address book), each dispatch
 * the boilerplate type it was made from (template), its STUDIO page link (web_page) and whether the web post hand-off
 * made it (web_post).
 *
 * ERP suggestions on deals (Q94, phase 1 - data only; kit 0.12.6 owner "모두 제안"): the ERP contract its erp_ref names
 * (status, received, unpaid, paid and release), up to 5 contracts of the customer's buyer no deal holds yet (newest
 * first, one day's numbers as numbers), the facts its lines show for the 계약 · 물류 stages (erp_facts - P/I · 입금 · 정식
 * 계약서 · 완납 · 입고 · 출고 전 · 출고 · 말소) and the next stage they point to with what the stage dialog would add to the
 * deal's received amount.
 *
 * Kit 0.12.9 (owner 2026-10-26 ① "고객별 ERP 거래 단계 CRM 연동", Q171): the ERP's documents (erp/docs.ts) - the contracts and
 * the P/I-only documents (견적) of the mirror. Each card of a customer linked to a buyer of the mirror lists its buyer's
 * documents (erp_docs: newest first, at most 20 - the chain number 계약번호 G9_… / 견적번호 PI_…, day, cars, models,
 * status, money, the ERP stage and its facts, the deal that holds it); a deal's erp names its document by either number
 * (kind, 견적번호, the ERP stage), and the candidates take P/I documents that have a 견적번호. erp_auto_stage says whether
 * this VM moves open deals by the ERP (erp/deal-stages.ts - CRM_ERP_AUTO_STAGE); the suggestions stay either way.
 */
import { plusDigits } from "./buyers.js";
import { docHolder, docIndex, docNumber, dealRefs, ERP_STAGE, erpStageName, newestDocsFirst, paymentAdd, readDocs, type ErpDoc, type ErpStage, type ErpStageFact } from "../erp/docs.js";
import type { ErpContractStatus } from "../erp/ledger.js";
import { firstContacts } from "../messages/gates.js";
import { ownProfileName } from "../messages/templates.js";
import { cancelWindowEnd, WEB_RELEASE_SOURCE } from "../v6/approvals.js";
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
/** Kit 0.12.9: the ERP documents a card lists (newest first). */
export const ERP_DOCS_PER_CUSTOMER = 20;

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
   * is open until this + 24 h) or Telegram (crm_tg_contacts; shown only - the company account's session sends with no window).
   */
  last_in_at: string | null;
  /** The newest consent record (purpose all or service): granted, revoked, or none recorded. */
  consent: "granted" | "revoked" | null;
  counts: { in: number; out: number; echo: number; open: number; inquiries: number; dispatches: number };
  /** The newest activity (message, inquiry, deal change, note, dispatch) - the list order. */
  last_at: string | null;
  /** The ERP buyer code the customer is linked to (crm_buyer_links), also one the mirror no longer has; else null. */
  buyer_code: string | null;
  /** buyer_code is a buyer of the ERP mirror (buyers.json); false for a code the ERP dropped, or without a link. */
  buyer_in_erp: boolean;
  /** How: phone (WhatsApp number) · tg_contact (the company account's contact) · manual (on the screen); null when not linked. */
  buyer_how: "phone" | "tg_contact" | "manual" | null;
  /** A person unlinked the customer from any buyer (BUYER_UNLINK): automatic linking stays off for it. */
  buyer_unlinked: boolean;
  /** Linked to a buyer of the mirror only (Q91): the whole number, "+digits" (identity wa_id, else phone_e164). */
  phone_full: string | null;
  /** Linked to a buyer of the mirror only (Q91): the whole Telegram user id. */
  tg_user_id: string | null;
  /**
   * Kit 0.12.0 (Q111): the company has never been in touch with this customer - no message logged with them, no
   * Telegram message from them, no dispatch sent to them (messages/gates.ts firstContacts): the [최초 연락] badge.
   */
  first_contact: boolean;
  /**
   * Kit 0.12.0: the customer's own name as a boilerplate's {{buyer_name}} takes it without an ERP buyer
   * (messages/templates.ts ownProfileName): on Telegram the first and last name once the customer has written, on
   * WhatsApp the profile name; null otherwise. Never the stored name (`name` may be the one staff saved for a contact).
   */
  profile_name: string | null;
  /**
   * Kit 0.12.9: the documents of the customer's buyer (linked to a buyer of the mirror only; else empty) - newest first,
   * at most ERP_DOCS_PER_CUSTOMER. Several customers of one buyer list the same documents.
   */
  erp_docs: CloudErpDoc[];
}

/**
 * One ERP document of the customer's buyer (kit 0.12.9, erp/docs.ts): a contract (kind contract - its 계약번호, and the
 * 견적번호 it came from once the ERP numbers P/Is) or a P/I-only document (kind pi - its 견적번호, null before ERP v133).
 */
export interface CloudErpDoc {
  /** Stable within a mirror: the 계약번호, else the 견적번호, else "vid:" + the ERP vehicle holding the P/I. */
  key: string;
  kind: "pi" | "contract";
  contract_no: string | null;
  pi_no: string | null;
  status: ErpContractStatus;
  close_kind: "final" | "terminated" | null;
  /** The contract's date; a P/I document's P/I 발행일. */
  date: string | null;
  /** Vehicles not terminated (all when every one is) and up to 3 model names. */
  cars: number;
  models: string[];
  amount_krw: number | null;
  received_krw: number;
  unpaid_krw: number | null;
  /** The ERP stage: the highest fact's (물류 only once paid in full); null without one (a terminated document). */
  stage: ErpStage | null;
  stage_name: string | null;
  facts: CloudStageFact[];
  /** The deal that holds it (erp_ref = either number); null when none does. */
  deal: string | null;
}

/**
 * The ERP document a deal's erp_ref names - by its 계약번호 or (kit 0.12.9) its 견적번호 - with its vehicle lines summed up (a
 * terminated line - 파기 - left out of the money, paid and shipped while the document has others). The screen's deal
 * number (dealNo) reads contract_no, then pi_no.
 */
export interface CloudDealErp {
  /** Kit 0.12.9: pi while the document is P/I only (견적), contract once a vehicle of it is contracted. */
  kind: "pi" | "contract";
  /** The 계약번호; null while the document is a P/I only (kit 0.12.9). */
  contract_no: string | null;
  /** Kit 0.12.9: the 견적번호 (PI_YYMMDD-NN) once the ERP numbers its P/Is (v133); else null. */
  pi_no: string | null;
  status: ErpContractStatus;
  received_krw: number;
  /** null: in progress without a KRW amount (USD only) - what it owes in won is not known. */
  unpaid_krw: number | null;
  paid_date: string | null;
  shipped: boolean;
  out_date: string | null;
  /** Kit 0.12.9: the document's amount in won (a P/I's too), its day (contract date, a P/I's 발행일), cars and models. */
  amount_krw: number | null;
  date: string | null;
  cars: number;
  models: string[];
  /** Kit 0.12.9: the ERP stage of the document (erp/docs.ts docStage) and its name; null without one. */
  stage: ErpStage | null;
  stage_name: string | null;
}

/**
 * A document of the deal customer's buyer that no deal holds yet (DEAL_ERP_LINK): a contract with its 계약번호, or (kit
 * 0.12.9) a P/I-only document with its 견적번호.
 */
export interface CloudErpCandidate {
  no: string;
  /** Kit 0.12.9: contract · pi. */
  kind: "pi" | "contract";
  date: string | null;
  model: string | null;
  amount_krw: number | null;
}

export { ERP_STAGE, type ErpStage };
/** The stage names of the hints (storage/deals.ts DEAL_STAGES). */
const STAGE_WHY: Readonly<Record<ErpStage, string>> = { 5: "견적 전송", 7: "입금 확인", 8: "계약 체결", 9: "대금 완납", 10: "입고", 11: "선적 대기", 12: "출고", 13: "서류" };

/**
 * One thing the ERP shows for a 계약 · 물류 stage (erp/docs.ts erpStageFacts), in stage order: 5 P/I issued (P/I 발행일 -
 * kit 0.12.9; the contract date before) · 7 money received · 8 a formal contract (정식 n차, its 정식 계약일 - kit 0.12.9) · 9
 * paid in full · 10 every car in stock (입고일) · 11 in stock, paid and not shipped (선적 대기) · 12 shipped (출고) · 13 every
 * car deregistered for export (말소일) or the contract closed as final (수출 신고 - the ERP derives it from the close).
 * `what` is Korean for the screen; `date` the day it shows (null: the ERP has no day for it).
 */
export type CloudStageFact = ErpStageFact;

/**
 * The next stage the ERP points to (the first fact above the deal's stage; 10 - 13 once the contract is paid in full):
 * 5 견적 전송 · 7 입금 확인 (received, last payment day) · 8 계약 체결 · 9 대금 완납 (amount, paid day) · 10 입고 · 11 선적 대기 ·
 * 12 출고 (out day) · 13 서류.
 */
export interface CloudStageHint {
  to: ErpStage;
  why: string;
  /** The ERP's figure: what it received (7), the contract amount (9); null for the others. */
  amount_krw: number | null;
  /**
   * What the stage dialog should add to the deal's received amount (it adds what it is given): for a deal in KRW and
   * hints 7 · 9, the ERP's figure minus what the deal received already - null when nothing is left, for a deal in
   * another currency (or none) and for the other stages.
   */
  add_krw: number | null;
  date: string | null;
}

export type CloudDeal = Deal & { erp: CloudDealErp | null; erp_candidates: CloudErpCandidate[]; erp_facts: CloudStageFact[]; stage_hint: CloudStageHint | null };
export type CloudDealEvent = DealEvent;
export type CloudNote = CustomerNote;

export interface CloudCustomerDispatch {
  dispatch_id: string;
  customer_id: string;
  /** draft = written on the screen (MESSAGE_DRAFT); offer = lots the CRM proposes after a search. */
  kind: "draft" | "offer";
  /** The inquiry an offer answers (kit 0.12.6 - the chat's inquiry strip); null for a draft or a notice. */
  inquiry_id: string | null;
  /** Kit 0.12.8: that inquiry's 탐색번호 (INQ_YYMMDD-NNN since kit 0.12.9). */
  inquiry_no: string | null;
  status: string;
  created_at: string | null;
  decided_at: string | null;
  decided_by: string | null;
  /** The exact message the customer would get (cut at 4,096 characters). */
  body: string;
  lots: number;
  /** An approved Telegram message: queued (보낼 차례) · sending · sent · failed; null for anything else. */
  send_state: "queued" | "sending" | "sent" | "failed" | null;
  sent_at: string | null;
  /** Why it was not sent (Korean, from the sender). */
  send_error: string | null;
  /**
   * Kit 0.12.11: a queued one - when the sender may take it (the approval + the cancel window); [보내기 취소] stops it
   * until then. Null otherwise - kit 0.12.11 review: also once the sender tried it (a retry's time is no cancel window;
   * storage/repository.ts cancelWindowEnd).
   */
  send_at: string | null;
  /** Kit 0.12.0: a draft made from a boilerplate type (정형 문구) - its type, version, name and language; else null. */
  template: { type_id: string; version: number; name_ko: string; lang: string; purpose: string } | null;
  /** Kit 0.12.0: a draft carrying a STUDIO page link (T11) - its live address; else null. */
  web_page: { live_url: string } | null;
  /** A notice of a website post the web post hand-off planned (data.source web-release; kind offer, no lots). */
  web_post: boolean;
}

export interface CloudCustomers {
  schema_version: 1;
  generated_at: string;
  days: number;
  window_hours: number;
  /**
   * What the CRM can send on this VM: Telegram from the company account when TG_SEND_ENABLED; WhatsApp not yet. Kit
   * 0.12.11 review (L7): send_delay_seconds - the cancel window of a Telegram approval (CRM_SEND_DELAY_SECONDS, 0-600; 0 =
   * none): the screen's [보내기] texts say this number and offer no [보내기 취소] at 0. A VM before it sends none (read as 0).
   */
  channels: { telegram_send: boolean; whatsapp_send: false; send_delay_seconds: number };
  /**
   * Kit 0.12.9: this VM links open deals to their ERP document and moves them forward by its stage (erp/deal-stages.ts;
   * off with CRM_ERP_AUTO_STAGE=off). Absent from the file of a VM before 0.12.9 (the screen reads it as off).
   */
  erp_auto_stage: boolean;
  customers: CloudCustomerCard[];
  deals: CloudDeal[];
  events: CloudDealEvent[];
  notes: CloudNote[];
  dispatches: CloudCustomerDispatch[];
}

export interface BuildCustomersOptions {
  /** TG_SEND_ENABLED of this VM (channels.telegram_send). */
  telegramSend?: boolean;
  /** Kit 0.12.9: the ERP moves open deals on this VM (erp_auto_stage). */
  erpAutoStage?: boolean;
  /** Kit 0.12.11 review: CRM_SEND_DELAY_SECONDS of this VM (channels.send_delay_seconds); default 0. */
  sendDelaySeconds?: number;
}

const iso = (v: Date | string | null | undefined): string | null => (v === null || v === undefined || v === "" ? null : new Date(v).toISOString());
const SEND_STATES = ["queued", "sending", "sent", "failed"] as const;
/**
 * Deals the ERP's stage suggestions are for: those in progress only (kit 0.12.8 - a deal on hold (보류) is paused: staff
 * may still move it by hand, nothing suggests a move). Kit 0.12.9 (Q173): the same for a cancelled deal (취소) - staff may
 * move it by hand too (storage/deals.ts moveStage), and the screen labels its ERP facts as facts, not suggestions.
 */
const MOVABLE = new Set(["open"]);

export async function buildCustomers(db: Db, now: Date, opts: BuildCustomersOptions = {}): Promise<CloudCustomers> {
  const generated_at = now.toISOString();
  const delay = opts.sendDelaySeconds ?? 0;
  const channels = { telegram_send: opts.telegramSend === true, whatsapp_send: false as const, send_delay_seconds: Number.isInteger(delay) && delay > 0 ? delay : 0 };
  const erp_auto_stage = opts.erpAutoStage === true;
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
  if (!ids.length) return { schema_version: 1, generated_at, days: CUSTOMER_DAYS, window_hours: WINDOW_HOURS, channels, erp_auto_stage, customers: [], deals: [], events: [], notes: [], dispatches: [] };

  // the whole number and Telegram id are read only for customers linked to a buyer of the ERP mirror (Q91)
  const { rows: cards } = await db.query<{
    customer_id: string; name: string | null; phone: string | null; country: string | null; language: string | null; channel: string | null; quote_currency: string | null;
    created_at: Date | string | null; last_inbound_at: Date | string | null; tg_user_id: string | null; consent: string | null;
    n_in: number; n_out: number; n_echo: number; n_open: number; n_inq: number; n_disp: number;
    buyer_code: string | null; buyer_in_erp: boolean; buyer_how: CloudCustomerCard["buyer_how"]; buyer_unlinked: boolean;
    full_wa: string | null; full_phone: string | null; full_tg: string | null;
    tg_first: string | null; tg_last: string | null; tg_in: Date | string | null; wa_profile: string | null;
  }>(
    `SELECT c.customer_id, c.data->>'name' AS name, c.data->>'phone' AS phone, c.country, c.data->>'language' AS language, c.channel,
            c.data->>'quote_currency' AS quote_currency,
            t.first_name AS tg_first, t.last_name AS tg_last, t.last_inbound_at AS tg_in, w.profile_name AS wa_profile,
            coalesce(c.created_at, (SELECT min(m.sent_at) FROM crm_messages m WHERE m.customer_id = c.customer_id)) AS created_at,
            CASE WHEN lower(c.channel) = 'telegram' THEN t.last_inbound_at ELSE w.last_inbound_at END AS last_inbound_at, t.tg_user_id::text AS tg_user_id,
            (SELECT status FROM crm_consents k WHERE k.customer_id = c.customer_id AND k.purpose IN ('all', 'service') ORDER BY k.at DESC, k.id DESC LIMIT 1) AS consent,
            (SELECT count(*) FILTER (WHERE direction = 'in') FROM crm_messages m WHERE m.customer_id = c.customer_id)::int AS n_in,
            (SELECT count(*) FILTER (WHERE direction = 'out') FROM crm_messages m WHERE m.customer_id = c.customer_id)::int AS n_out,
            (SELECT count(*) FILTER (WHERE direction = 'echo') FROM crm_messages m WHERE m.customer_id = c.customer_id)::int AS n_echo,
            (SELECT count(*) FILTER (WHERE direction = 'in' AND state = 'open') FROM crm_messages m WHERE m.customer_id = c.customer_id)::int AS n_open,
            (SELECT count(*) FROM crm_inquiries q WHERE q.customer_id = c.customer_id)::int AS n_inq,
            (SELECT count(*) FROM crm_dispatches d WHERE d.data->'recipient_ids' @> jsonb_build_array(c.customer_id))::int AS n_disp,
            l.buyer_code, b.code IS NOT NULL AS buyer_in_erp, CASE WHEN l.buyer_code IS NOT NULL THEN l.how END AS buyer_how,
            coalesce(l.how = 'manual' AND l.buyer_code IS NULL, false) AS buyer_unlinked,
            CASE WHEN b.code IS NOT NULL THEN (SELECT i.value FROM crm_customer_identities i WHERE i.customer_id = c.customer_id AND i.kind = 'wa_id' ORDER BY i.last_seen DESC, i.value LIMIT 1) END AS full_wa,
            CASE WHEN b.code IS NOT NULL THEN (SELECT i.value FROM crm_customer_identities i WHERE i.customer_id = c.customer_id AND i.kind = 'phone_e164' ORDER BY i.last_seen DESC, i.value LIMIT 1) END AS full_phone,
            CASE WHEN b.code IS NOT NULL THEN coalesce(t.tg_user_id::text, (SELECT i.value FROM crm_customer_identities i WHERE i.customer_id = c.customer_id AND i.kind = 'tg_user_id' ORDER BY i.last_seen DESC, i.value LIMIT 1)) END AS full_tg
       FROM crm_customers c LEFT JOIN crm_wa_contacts w ON w.customer_id = c.customer_id
       LEFT JOIN crm_tg_contacts t ON t.customer_id = c.customer_id
       LEFT JOIN crm_buyer_links l ON l.customer_id = c.customer_id
       LEFT JOIN crm_erp_buyers b ON b.code = l.buyer_code
      WHERE c.customer_id = ANY($1::text[])`,
    [ids],
  );
  const byId = new Map(cards.map((r) => [r.customer_id, r]));
  const first = await firstContacts(db, ids);
  // kit 0.12.9: the documents of the linked buyers and those the listed deals hold (erp/docs.ts), newest first
  const buyerOf = new Map(cards.filter((r) => r.buyer_in_erp === true && r.buyer_code !== null).map((r) => [r.customer_id, r.buyer_code!]));
  const dealList = listed.filter((d) => byId.has(d.customer_id));
  const refs = await dealRefs(db);
  const refOf = new Map([...refs].map(([ref, deal]) => [deal, ref]));
  const docs = await readDocs(db, { buyers: [...new Set(buyerOf.values())], numbers: dealList.flatMap((d) => (refOf.has(d.deal_id) ? [refOf.get(d.deal_id)!] : [])) });
  const docsOfBuyer = new Map<string, ErpDoc[]>();
  for (const d of [...docs].sort(newestDocsFirst)) {
    const list = docsOfBuyer.get(d.buyer_code);
    if (list) list.push(d);
    else docsOfBuyer.set(d.buyer_code, [d]);
  }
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
      buyer_code: r.buyer_code,
      buyer_in_erp: r.buyer_in_erp === true,
      buyer_how: r.buyer_code ? r.buyer_how : null,
      buyer_unlinked: r.buyer_unlinked === true,
      phone_full: r.buyer_in_erp === true ? plusDigits(r.full_wa ?? r.full_phone) : null,
      tg_user_id: r.buyer_in_erp === true && r.full_tg && /^[1-9][0-9]{0,19}$/u.test(r.full_tg) ? r.full_tg : null,
      first_contact: first.has(r.customer_id),
      profile_name: ownProfileName({ channel: r.channel, first_name: r.tg_first, last_name: r.tg_last, tg_in: r.tg_in, profile_name: r.wa_profile }),
      erp_docs: buyerOf.has(r.customer_id) ? (docsOfBuyer.get(buyerOf.get(r.customer_id)!) ?? []).slice(0, ERP_DOCS_PER_CUSTOMER).map((d) => cloudDoc(d, docHolder(d, refs))) : [],
    }];
  });
  const listedIds = new Set(customers.map((c) => c.customer_id));
  const withDocs = withErp(dealList.filter((d) => listedIds.has(d.customer_id)), { refOf, refs, index: docIndex(docs), docsOfBuyer, buyerOf });

  const { rows: disp } = await db.query<{
    dispatch_id: string; customer_id: string; data: Record<string, unknown>; status: string; created_at: Date | string; decided_at: Date | string | null; decided_by: string | null;
    send_state: string | null; sent_at: Date | string | null; send_error: string | null; next_send_at: Date | string | null; send_attempts: number; inquiry_no: string | null;
  }>(
    `SELECT x.dispatch_id, x.customer_id, x.data, x.status, x.created_at, x.decided_at, x.decided_by, x.send_state, x.sent_at, x.send_error, x.next_send_at, x.send_attempts, i.inquiry_no FROM (
       SELECT dispatch_id, data->'recipient_ids'->>0 AS customer_id, data, status, created_at, decided_at, decided_by, send_state, sent_at, send_error, next_send_at, send_attempts,
              row_number() OVER (PARTITION BY data->'recipient_ids'->>0 ORDER BY created_at DESC, dispatch_id DESC) AS n
         FROM crm_dispatches WHERE data->'recipient_ids'->>0 = ANY($1::text[]) AND (status = 'pending_approval' OR created_at >= $2)
     ) x LEFT JOIN crm_inquiries i ON i.inquiry_id = x.data->>'inquiry_id'
     WHERE x.n <= $3 ORDER BY x.created_at DESC, x.dispatch_id DESC`,
    [[...listedIds], since, DISPATCHES_PER_CUSTOMER],
  );
  const dispatches: CloudCustomerDispatch[] = disp.map((d) => ({
    dispatch_id: d.dispatch_id,
    customer_id: d.customer_id,
    kind: d.data.kind === "draft" ? "draft" : "offer",
    inquiry_id: typeof d.data.inquiry_id === "string" ? d.data.inquiry_id : null,
    inquiry_no: typeof d.data.inquiry_id === "string" ? d.inquiry_no : null,
    status: d.status,
    created_at: iso(d.created_at),
    decided_at: iso(d.decided_at),
    decided_by: d.decided_by,
    body: String(d.data.body ?? "").slice(0, MAX_DISPATCH_BODY),
    lots: Array.isArray(d.data.lot_keys) ? d.data.lot_keys.length : 0,
    send_state: (SEND_STATES as readonly string[]).includes(d.send_state ?? "") ? (d.send_state as CloudCustomerDispatch["send_state"]) : null,
    sent_at: iso(d.sent_at),
    send_error: d.send_error ? d.send_error.slice(0, 300) : null,
    send_at: cancelWindowEnd(d),
    template: dispatchTemplate(d.data),
    web_page: dispatchWebPage(d.data),
    web_post: d.data.source === WEB_RELEASE_SOURCE,
  }));

  return {
    schema_version: 1,
    generated_at,
    days: CUSTOMER_DAYS,
    window_hours: WINDOW_HOURS,
    channels,
    erp_auto_stage,
    customers,
    deals: withDocs,
    events: await deals.listEvents(withDocs.map((d) => d.deal_id)),
    notes: await deals.listNotes([...listedIds]),
    dispatches,
  };
}

const rec = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);

/** The type a draft was made from (data.template, kit 0.12.0): type, version, Korean name, language, purpose; else null. */
export function dispatchTemplate(data: Record<string, unknown>): CloudCustomerDispatch["template"] {
  const t = rec(data.template);
  if (!t || typeof t.type_id !== "string" || typeof t.version !== "number") return null;
  return {
    type_id: t.type_id,
    version: t.version,
    name_ko: typeof t.name_ko === "string" ? t.name_ko : typeof data.subject === "string" ? data.subject : t.type_id,
    lang: typeof t.lang === "string" ? t.lang : "",
    purpose: typeof t.purpose === "string" ? t.purpose : "",
  };
}

/** The STUDIO page a draft links (data.web_page, kit 0.12.0): its live address; else null. */
export function dispatchWebPage(data: Record<string, unknown>): CloudCustomerDispatch["web_page"] {
  const p = rec(data.web_page);
  return p && typeof p.live_url === "string" ? { live_url: p.live_url } : null;
}

/** A document as customers.json lists it (CloudErpDoc); `deal` is the deal that holds it. */
export function cloudDoc(d: ErpDoc, deal: string | null): CloudErpDoc {
  return {
    key: d.key,
    kind: d.kind,
    contract_no: d.contract_no,
    pi_no: d.pi_no,
    status: d.status,
    close_kind: d.close_kind,
    date: d.date,
    cars: d.cars,
    models: [...d.models],
    amount_krw: d.amount_krw,
    received_krw: d.received_krw,
    unpaid_krw: d.unpaid_krw,
    stage: d.stage,
    stage_name: erpStageName(d.stage),
    facts: d.facts.map((f) => ({ ...f })),
    deal,
  };
}

/** A deal's document as customers.json shows it (CloudDealErp). */
export function dealErpOf(d: ErpDoc): CloudDealErp {
  return {
    kind: d.kind,
    contract_no: d.contract_no,
    pi_no: d.pi_no,
    status: d.status,
    received_krw: d.received_krw,
    unpaid_krw: d.unpaid_krw,
    paid_date: d.paid_date,
    shipped: d.shipped,
    out_date: d.out_date,
    amount_krw: d.amount_krw,
    date: d.date,
    cars: d.cars,
    models: [...d.models],
    stage: d.stage,
    stage_name: erpStageName(d.stage),
  };
}

/**
 * The deals with their ERP suggestions (Q94): `erp` when erp_ref names a document of the mirror (by its 계약번호 or, kit
 * 0.12.9, its 견적번호); `erp_candidates` (up to 5, newest first - one day's numbers as numbers, "…-10" before "…-9") for
 * a deal without one that is not cancelled - documents of its customer's buyer with a number (a 계약번호, or a 견적번호 for a
 * P/I document), not terminated, held by no deal (by either number); `erp_facts` - what the document's lines show for the
 * 계약 · 물류 stages (erp/docs.ts erpStageFacts); `stage_hint` for a deal in progress (kit 0.12.8: not on hold) - the first
 * fact above its stage (kit 0.12.6: 5 P/I · 7 입금 확인 with the received amount and last payment day · 8 정식 계약 · 9
 * 대금 완납 with the contract amount and paid day · 10 입고 · 11 선적 대기 · 12 출고 · 13 서류; the 물류 ones once the document
 * is paid in full). A terminated document suggests nothing. `add_krw` is what the stage dialog may add to the deal's
 * received amount without counting money twice: for a deal in KRW, the ERP's figure minus what the deal received already
 * (7 and 9 only; null when nothing is left). Kit 0.12.9: where the VM runs the ERP moves (erp/deal-stages.ts) an open deal
 * also moves to its document's stage by itself; the hint shows what is left - a deal staff moved back, or the moves off.
 */
function withErp(
  list: readonly Deal[],
  ctx: { refOf: ReadonlyMap<string, string>; refs: ReadonlyMap<string, string>; index: ReadonlyMap<string, ErpDoc>; docsOfBuyer: ReadonlyMap<string, ErpDoc[]>; buyerOf: ReadonlyMap<string, string> },
): CloudDeal[] {
  return list.map((d) => {
    const ref = ctx.refOf.get(d.deal_id);
    const e = ref ? (ctx.index.get(ref) ?? null) : null;
    const facts = e ? e.facts.map((f) => ({ ...f })) : [];
    let stage_hint: CloudStageHint | null = null;
    // the 물류 facts (10 - 13) are suggested once the document is paid in full (the stage table's order: 계약 then 물류) -
    // a car the ERP has in stock before the contract (입고일 first) never pushes a deal past 계약 체결 · 대금 완납
    const next = e && MOVABLE.has(d.status) ? facts.find((f) => f.stage > d.stage && (f.stage < ERP_STAGE.stock_in || e.paid)) : undefined;
    if (e && next) {
      const { figure, add } = paymentAdd(d, e, next.stage);
      stage_hint = { to: next.stage, why: STAGE_WHY[next.stage], amount_krw: figure, add_krw: add, date: next.date };
    }
    const code = ctx.buyerOf.get(d.customer_id);
    const candidates =
      !e && d.status !== "cancelled" && code
        ? (ctx.docsOfBuyer.get(code) ?? [])
            .filter((x) => docNumber(x) !== null && !x.terminated && !docHolder(x, ctx.refs))
            .slice(0, 5)
            .map((x): CloudErpCandidate => ({ no: docNumber(x)!, kind: x.kind, date: x.date, model: candidateModels(x), amount_krw: x.amount_krw }))
        : [];
    return { ...d, erp: e ? dealErpOf(e) : null, erp_candidates: candidates, erp_facts: facts, stage_hint };
  });
}

/** A candidate's cars as one line: every model of its lines not terminated, distinct, sorted, joined with " · ". */
function candidateModels(x: ErpDoc): string | null {
  const live = x.lines.filter((l) => l.close_kind !== "terminated");
  const models = [...new Set((live.length ? live : x.lines).map((l) => l.model).filter((m): m is string => !!m))].sort();
  return models.length ? models.join(" · ") : null;
}
