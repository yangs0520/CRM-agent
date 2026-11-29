/**
 * ERP documents (kit 0.12.9, owner 2026-10-26 ① "고객별 ERP 거래 단계 CRM 연동", Q171): the mirror's lines (crm_erp_contracts,
 * one per vehicle) taken together as the ERP's documents, and the deal stage each document stands at. Read-only, like the
 * mirror (Q89): nothing here writes the ERP's data.
 *
 * Grouping. A contract's lines share its 계약번호 (G9_YYMMDD-NN - the vehicles under the representative take its number, ERP
 * R-04.4); the lines of a P/I-only document (견적) share its 견적번호 (PI_YYMMDD-NN, ERP v133) or, while the ERP gives P/Is
 * no number, their representative vehicle (doc_vid). Numbers that meet on one line - a contract converted from a numbered
 * P/I keeps the 견적번호 beside its own - and a 견적 line whose representative is a contract line (a deposit made the
 * representative a contract while the rest is still quoted) make one document. A deal therefore holds a document by any of
 * its numbers, and "another deal holds it" is asked of the whole document.
 *
 * The number chain (Q171): 탐색번호 INQ_YYMMDD-NNN (the CRM's inquiry) → 견적번호 PI_YYMMDD-NN → 계약번호 G9_YYMMDD-NN. A
 * document's number is its 계약번호 when it has one, else its 견적번호, else none (the screen says "P/I (번호 전)").
 *
 * Stage facts (kit 0.12.6; dates kit 0.12.9): 5 P/I (P/I 발행일) · 7 money received (last payment day) · 8 a formal contract
 * (정식 계약일) · 9 paid in full (완납일) · 10 every car in stock (입고일) · 11 in stock, paid and not shipped · 12 shipped
 * (출고일) · 13 every car deregistered for export (말소일) or the contract closed as final. A terminated line (파기) is left
 * out while the document has others; a document whose lines are all terminated shows nothing. The document's stage is the
 * highest fact, the 물류 ones (10 - 13) only once it is paid in full (a car the ERP had in stock before the contract never
 * puts a deal past 계약).
 */
import type { Queryable } from "../storage/db.js";
import { stageName } from "../storage/deals.js";
import { CONTRACT_COLUMNS, contractUnpaid, type ContractRow } from "./buyers.js";
import type { ErpContractStatus } from "./ledger.js";

/** The ERP stages (kit 0.12.6): the deal stage each fact of a document stands for (storage/deals.ts DEAL_STAGES). */
export const ERP_STAGE = { pi: 5, received: 7, formal: 8, paid: 9, stock_in: 10, awaiting: 11, released: 12, docs: 13 } as const;
export type ErpStage = (typeof ERP_STAGE)[keyof typeof ERP_STAGE];

/** One thing a document shows for a 계약 · 물류 stage: `what` is Korean for the screen, `date` the day (null: none). */
export interface ErpStageFact {
  stage: ErpStage;
  what: string;
  date: string | null;
}

export type ErpDocKind = "pi" | "contract";

/** A document as the CRM reads it from its lines. */
export interface ErpDoc {
  /** Stable within a mirror: its 계약번호, else its 견적번호, else "vid:" + the representative vehicle. */
  key: string;
  /** contract once any line is contracted (ERP R-04.1); pi while every line is a 견적. */
  kind: ErpDocKind;
  buyer_code: string;
  contract_no: string | null;
  pi_no: string | null;
  /** Every 계약번호 and 견적번호 on its lines: a deal holds the document by any of them. */
  numbers: string[];
  /**
   * 견적 while every line is quoted; else as its contract lines (진행 before 완납 before 종결) - 진행 while a car of it is
   * still only quoted.
   */
  status: ErpContractStatus;
  /** terminated: every line 파기; final: every line closed as 완결; else null. */
  close_kind: "final" | "terminated" | null;
  lines: ContractRow[];
  /** The money and days below are over the lines not terminated (all of them when every line is). */
  received_krw: number;
  /** null: in progress without a KRW amount (USD only) - what it owes in won is not known. */
  unpaid_krw: number | null;
  amount_krw: number | null;
  paid_date: string | null;
  last_paid_date: string | null;
  shipped: boolean;
  out_date: string | null;
  contract_date: string | null;
  pi_date: string | null;
  final_date: string | null;
  /** Its day: the contract's date, a P/I document's P/I 발행일. */
  date: string | null;
  paid: boolean;
  terminated: boolean;
  /** A P/I document, or the formal contract's name ("정식 01차") once it replaced the P/I. */
  pi: boolean;
  formal: string | null;
  in_all: boolean;
  in_date: string | null;
  dereg_all: boolean;
  dereg_date: string | null;
  final: boolean;
  /** The vehicles (lines not terminated) and up to three of their model names, each cut to 40 characters. */
  cars: number;
  models: string[];
  /** The VIN tails (last 6) of the lines not terminated - matched with the VIS a deal's inquiry offered. */
  vin_tails: string[];
  facts: ErpStageFact[];
  /** The highest fact's stage (물류 only once paid in full); null without one. */
  stage: ErpStage | null;
}

export const MAX_DOC_MODELS = 3;
const MODEL_CHARS = 40;

const maxDay = (xs: ReadonlyArray<string | null | undefined>): string | null => xs.reduce<string | null>((m, x) => (x && (m === null || x > m) ? x : m), null);
const won = (n: number): string => `${Math.round(n).toLocaleString("en-US")}원`;
const numOrNull = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/** The stage name (storage/deals.ts DEAL_STAGES, "입금 확인"). */
export const erpStageName = (stage: number | null): string | null => (stage === null ? null : stageName(stage));

/** The ERP's facts for the 계약 · 물류 stages, in stage order (ErpStageFact); none for a terminated document. */
export function erpStageFacts(e: Pick<ErpDoc, "terminated" | "pi" | "formal" | "pi_no" | "pi_date" | "received_krw" | "last_paid_date" | "paid_date" | "final_date" | "paid" | "in_all" | "in_date" | "shipped" | "out_date" | "dereg_all" | "dereg_date" | "final">): ErpStageFact[] {
  if (e.terminated) return [];
  const out: ErpStageFact[] = [];
  const pi = e.pi_no ? `P/I ${e.pi_no}` : "P/I";
  if (e.pi || e.formal) out.push({ stage: ERP_STAGE.pi, what: e.pi ? pi : `${pi} → ${e.formal}`, date: e.pi_date });
  if (e.received_krw > 0) out.push({ stage: ERP_STAGE.received, what: `입금 ${won(e.received_krw)}`, date: e.last_paid_date ?? e.paid_date });
  if (e.formal) out.push({ stage: ERP_STAGE.formal, what: `정식 계약서 (${e.formal})`, date: e.final_date });
  if (e.paid) out.push({ stage: ERP_STAGE.paid, what: "완납", date: e.paid_date });
  if (e.in_all) out.push({ stage: ERP_STAGE.stock_in, what: "입고", date: e.in_date });
  if (e.in_all && e.paid && !e.shipped) out.push({ stage: ERP_STAGE.awaiting, what: "입고 · 완납 · 출고 전", date: null });
  if (e.shipped) out.push({ stage: ERP_STAGE.released, what: "출고", date: e.out_date });
  if (e.dereg_all || e.final) out.push({ stage: ERP_STAGE.docs, what: e.dereg_all ? "수출 말소" : "계약 완결 (수출 신고)", date: e.dereg_all ? e.dereg_date : null });
  return out;
}

/** A fact the document's stage may rest on: 계약 ones always, 물류 ones (10 - 13) once it is paid in full. */
export const factCounts = (e: Pick<ErpDoc, "paid">, f: ErpStageFact): boolean => f.stage < ERP_STAGE.stock_in || e.paid;

/** The highest stage the facts stand for under factCounts; null without one. */
export function docStage(e: Pick<ErpDoc, "paid">, facts: readonly ErpStageFact[]): ErpStage | null {
  let top: ErpStage | null = null;
  for (const f of facts) if (factCounts(e, f) && (top === null || f.stage > top)) top = f.stage;
  return top;
}

/** The lines of one document as the CRM reads them (see the header). */
function summarize(key: string, lines: readonly ContractRow[]): ErpDoc {
  const contracted = lines.filter((l) => l.status !== "견적");
  let status: ErpContractStatus = "견적";
  if (contracted.length) {
    status = contracted.some((l) => l.status === "진행") ? "진행" : contracted.some((l) => l.status === "완납") ? "완납" : "종결";
    // a car of it still only quoted: the document is not done
    if (status !== "진행" && contracted.length < lines.length) status = "진행";
  }
  const live = lines.filter((l) => l.close_kind !== "terminated");
  const terminated = live.length === 0;
  const basis = terminated ? [...lines] : live;
  const amounts = basis.map((l) => numOrNull(l.amount_krw));
  const unpaid = basis.map((l) => contractUnpaid({ status: l.status, amount_krw: numOrNull(l.amount_krw), received_krw: Number(l.received_krw ?? 0) }));
  const first = (pick: (l: ContractRow) => string | null): string | null => basis.map(pick).find((x): x is string => !!x) ?? lines.map(pick).find((x): x is string => !!x) ?? null;
  const numbers = [...new Set(lines.flatMap((l) => [l.contract_no, l.pi_no]).filter((x): x is string => !!x))];
  const models: string[] = [];
  for (const l of basis) {
    const m = l.model ? [...l.model].slice(0, MODEL_CHARS).join("") : null;
    if (m && !models.includes(m) && models.length < MAX_DOC_MODELS) models.push(m);
  }
  const kind: ErpDocKind = contracted.length ? "contract" : "pi";
  const contractDate = maxDay(basis.map((l) => l.contract_date));
  const piDate = maxDay(basis.map((l) => l.pi_date));
  const doc: ErpDoc = {
    key,
    kind,
    buyer_code: lines[0]!.buyer_code,
    contract_no: first((l) => l.contract_no),
    pi_no: first((l) => l.pi_no),
    numbers,
    status,
    close_kind: lines.every((l) => l.close_kind === "terminated") ? "terminated" : lines.every((l) => l.close_kind === "final") ? "final" : null,
    lines: [...lines],
    received_krw: basis.reduce((s, l) => s + Number(l.received_krw ?? 0), 0),
    // an unknown amount (USD only, in progress) counts as nothing; all unknown: null
    unpaid_krw: unpaid.some((u) => u !== null) ? unpaid.reduce<number>((s, u) => s + (u ?? 0), 0) : null,
    amount_krw: amounts.some((a) => a !== null) ? amounts.reduce<number>((s, a) => s + (a ?? 0), 0) : null,
    paid_date: status === "진행" || status === "견적" ? null : maxDay(basis.map((l) => l.paid_date)),
    last_paid_date: maxDay(basis.map((l) => l.last_paid_date)),
    shipped: basis.every((l) => l.shipped === true),
    out_date: maxDay(basis.map((l) => l.out_date)),
    contract_date: contractDate,
    pi_date: piDate,
    final_date: maxDay(basis.map((l) => l.final_date)),
    date: kind === "contract" ? contractDate : piDate,
    // paid in full: 완납, or closed as final (완결 = paid and shipped) - a 견적 line never is
    paid: basis.every((l) => l.status === "완납" || (l.status === "종결" && l.close_kind === "final")),
    terminated,
    // the document: P/I, or 정식 NN차 once the formal contract replaced it (erp/ledger.ts contractDoc)
    pi: basis.some((l) => l.doc === "P/I"),
    formal: basis.map((l) => l.doc).find((d): d is string => typeof d === "string" && d.startsWith("정식")) ?? null,
    in_all: basis.every((l) => l.in_date !== null),
    in_date: maxDay(basis.map((l) => l.in_date)),
    dereg_all: basis.every((l) => (l.dereg_date ?? null) !== null),
    dereg_date: maxDay(basis.map((l) => l.dereg_date ?? null)),
    final: basis.every((l) => l.status === "종결" && l.close_kind === "final"),
    cars: basis.length,
    models,
    vin_tails: [...new Set(live.map((l) => l.vin_tail).filter((x): x is string => !!x))],
    facts: [],
    stage: null,
  };
  doc.facts = erpStageFacts(doc);
  doc.stage = docStage(doc, doc.facts);
  return doc;
}

/**
 * The documents of these lines (any buyers, any order): each line starts in its own group - its 계약번호, else its
 * 견적번호, else its document vehicle (a 견적 line) or its own vehicle - and groups that meet on a line are one (see the
 * header). Lines keep the order given within a document.
 */
export function groupDocs(lines: readonly ContractRow[]): ErpDoc[] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const union = (a: string, b: string): void => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(rb, ra);
  };
  const own = (l: ContractRow): string => (l.contract_no ? `c:${l.contract_no}` : l.pi_no ? `p:${l.pi_no}` : `v:${l.doc_vid ?? l.erp_vid}`);
  for (const l of lines) {
    const k = own(l);
    find(k);
    // its vehicle: a 견적 line under it (doc_vid) belongs to the same document
    union(k, `v:${l.erp_vid}`);
    if (l.doc_vid) union(k, `v:${l.doc_vid}`);
    if (l.contract_no && l.pi_no) union(k, `p:${l.pi_no}`);
  }
  const groups = new Map<string, ContractRow[]>();
  for (const l of lines) {
    const r = find(own(l));
    const group = groups.get(r);
    if (group) group.push(l);
    else groups.set(r, [l]);
  }
  return [...groups.values()].map((ls) => {
    const no = ls.map((l) => l.contract_no).find((x): x is string => !!x) ?? ls.map((l) => l.pi_no).find((x): x is string => !!x) ?? null;
    const rep = ls.map((l) => l.doc_vid).find((x): x is string => !!x) ?? ls[0]!.erp_vid;
    return summarize(no ?? `vid:${rep}`, ls);
  });
}

/** A document's number in the chain: its 계약번호, else its 견적번호; null before the ERP numbers it. */
export const docNumber = (d: Pick<ErpDoc, "contract_no" | "pi_no">): string | null => d.contract_no ?? d.pi_no;

/**
 * Newest first: by its day (a P/I document's P/I 발행일), then - one day's numbers "G9_261001-9", "G9_261001-10" - the
 * longer number first so the serial sorts as a number; documents without a day or a number after the others.
 */
export function newestDocsFirst(a: ErpDoc, b: ErpDoc): number {
  if (a.date !== b.date) return a.date === null ? 1 : b.date === null ? -1 : a.date < b.date ? 1 : -1;
  const [na, nb] = [docNumber(a), docNumber(b)];
  if (na !== nb) {
    if (na === null) return 1;
    if (nb === null) return -1;
    if (na.length !== nb.length) return nb.length - na.length;
    return na < nb ? 1 : -1;
  }
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}

/**
 * The documents of these buyers and of the buyers whose lines carry one of these numbers (a deal's erp_ref may name a
 * document of a buyer its customer is no longer linked to), from the mirror as it stands.
 */
export async function readDocs(q: Queryable, by: { buyers?: readonly string[]; numbers?: readonly string[] }): Promise<ErpDoc[]> {
  const buyers = [...new Set(by.buyers ?? [])];
  const numbers = [...new Set(by.numbers ?? [])];
  if (!buyers.length && !numbers.length) return [];
  const { rows } = await q.query<ContractRow>(
    `SELECT ${CONTRACT_COLUMNS} FROM crm_erp_contracts
      WHERE buyer_code = ANY($1::text[])
         OR buyer_code IN (SELECT buyer_code FROM crm_erp_contracts WHERE contract_no = ANY($2::text[]) OR pi_no = ANY($2::text[]))
      ORDER BY erp_vid`,
    [buyers, numbers],
  );
  return groupDocs(rows);
}

/** Number → document (every 계약번호 and 견적번호 of each). */
export function docIndex(docs: readonly ErpDoc[]): Map<string, ErpDoc> {
  const out = new Map<string, ErpDoc>();
  for (const d of docs) for (const n of d.numbers) if (!out.has(n)) out.set(n, d);
  return out;
}

/** Every deal's ERP key (crm_deals.erp_ref) → the deal. */
export async function dealRefs(q: Queryable): Promise<Map<string, string>> {
  const { rows } = await q.query<{ deal_id: string; erp_ref: string }>("SELECT deal_id, erp_ref FROM crm_deals WHERE erp_ref IS NOT NULL ORDER BY deal_id");
  return new Map(rows.map((r) => [r.erp_ref, r.deal_id]));
}

/** The deal that holds the document by any of its numbers (refs: dealRefs), other than `except`; null when none. */
export function docHolder(d: Pick<ErpDoc, "numbers">, refs: ReadonlyMap<string, string>, except?: string | null): string | null {
  for (const n of d.numbers) {
    const deal = refs.get(n);
    if (deal && deal !== except) return deal;
  }
  return null;
}

/**
 * The amount a payment stage (7 입금 확인, 9 대금 완납) adds to a deal in won without counting money twice: the ERP's figure
 * (7: what it received; 9: the contract amount, else what it received) less what the deal recorded already; null for a
 * deal in another currency (or none), for the other stages and when nothing is left.
 */
export function paymentAdd(d: { currency: string | null; received_amount: number }, e: Pick<ErpDoc, "received_krw" | "amount_krw">, stage: number): { figure: number | null; add: number | null } {
  const figure = stage === ERP_STAGE.received ? e.received_krw : stage === ERP_STAGE.paid ? (e.amount_krw ?? e.received_krw) : null;
  if (d.currency !== "KRW" || figure === null) return { figure, add: null };
  const left = figure - Number(d.received_amount ?? 0);
  return { figure, add: left > 0 ? left : null };
}
