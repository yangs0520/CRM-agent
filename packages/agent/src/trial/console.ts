/**
 * Trial console logic (시험 콘솔): METHOD 1-4, the Vector Book and the VECTOR GRAPH over one
 * auction day of AUTO AUCTION ANALYSIS data, for the screens in ./server.ts.
 *
 * Nothing here sends anything: METHOD 3 runs as a dry run (no dispatch, no outbox, no stored
 * search) and message previews use the customer id instead of the customer's name. Every
 * write goes to the trial's own PGlite database.
 */
import { randomBytes } from "node:crypto";
import { AgentConfig, Outcome, QUOTE_CURRENCIES, type AuctionResult, type Customer, type Inquiry, type ProcessTrace, type QuoteCurrency, type SearchRequest, type Vehicle } from "@crm/contracts";
import { referenceScore, WEIGHT_PROFILES } from "@crm/encoding";
import { offerPriceForLot, type NotOfferedReason } from "../lot-price.js";
import { renderMessage } from "../message.js";
import { quoteCurrency } from "../pricing.js";
import { RuleBasedInquiryParser } from "../parser/rules.js";
import type { CRMAgent } from "../v6/agent.js";
import { lotToVehicle } from "../v6/lots.js";
import { messagePicks, type TargetingResult } from "../v6/targeting.js";
import { NothingToVectorizeError, type BookCallResult, type CallMode, type QSource } from "../v6/vectorbook.js";
import { trialLotPrice, type TrialIssueCode, type TrialLot } from "./aaa-files.js";
import { searchHitRows, type SearchHitRow } from "./hits.js";
import type { TrialWorld } from "./world.js";

export const REASON_LABELS: Readonly<Record<NotOfferedReason, string>> = {
  WON_BY_US_UNKNOWN: "낙찰 — 자사 낙찰 여부 칸 없음, 제시 안 함",
  TRANSACTION_KIND_UNKNOWN: "실거래가 종류 없음, 제시 안 함",
  NO_APPLIED_PRICE: "적용 가격 없음 (예측 시세·희망가 없음)",
  CANCELLED: "취소",
  NEVER_OFFERED: "타인 낙찰·판매 완료, 제시 안 함",
  RESULT_UNKNOWN: "경매 결과 미확인, 제시 안 함",
  // kit 0.12.9 (Q168): no longer given - a lot in progress is offered at its 예측 낙찰가; the label reads a search stored before
  IN_AUCTION: "경매 진행 중 — 0.12.8 까지 제시 안 함(Q67) · 0.12.9 부터 제시(Q168)",
  PASSED_CLOSED: "유찰 — 경매 종료 뒤이거나 경매일 확인 안 됨, 제시 안 함 (Q68)",
};

/** 적용 가격 by lot state (PRD §3 D4). */
export const BASIS_LABELS: Readonly<Record<AuctionResult, string>> = {
  upcoming: "예측 낙찰가",
  passed: "희망가",
  won: "낙찰가",
  purchased: "매입가",
  sold_other: "—",
  sold: "—",
};

export const RESULT_FILTERS = ["경매 전", "낙찰", "유찰", "취소", "미확인"] as const;

export interface LotDecision {
  offer_price: number | null;
  applied_price: number | null;
  auction_result: AuctionResult | null;
  reason: NotOfferedReason | null;
  /** Searchable by METHOD 3 (year, maker and model known). */
  searchable: boolean;
}

export interface LotFilter {
  site?: string;
  result?: string;
  /** "offer" or a NotOfferedReason. */
  decision?: string;
  maker?: string;
  q?: string;
  page?: number;
}

export interface Overview {
  total: number;
  searchable: number;
  by_site: Array<[string, number]>;
  by_result: Array<[string, number]>;
  offerable: number;
  by_reason: Array<[NotOfferedReason, number]>;
  by_issue: Array<[TrialIssueCode, number]>;
  missing_chain: number;
  real_vectors: number;
  markup: number;
}

/** Where a recipient's message would go (preview only - the trial sends nothing). */
export interface RecipientRoute {
  customer_id: string;
  channel: string | null;
  /** Quote currency of the planned message. */
  currency: QuoteCurrency | null;
  /** null = planned, waiting for approval in the CRM; otherwise why it goes to the sales queue. */
  queued: string | null;
}

export interface InquiryRun {
  inquiry: Inquiry;
  result: TargetingResult;
  routes: RecipientRoute[];
  /** Quote currency of the inquirer: the customer's choice, else the inquiry's USD / EUR, else KRW. */
  currency: QuoteCurrency;
  preview: { subject: string; body: string } | null;
  vehicles: ReadonlyMap<string, Vehicle>;
  /** X2 filters sent with the search. */
  filters: SearchRequest["filters"];
  /** Every X3 hit in search order with the CRM's decision - visible even when nothing can be offered. */
  hits: SearchHitRow[];
  /** The stages of process 4.1 as the stand-in reports them (mode, chain, stage-1 nodes, stage-2 C nodes, ladder). */
  process: ProcessTrace | null;
}

export const PAGE_SIZE = 100;
export const MAX_INQUIRY_CHARS = 2000;

const resultKey = (l: TrialLot): string => l.result ?? "경매 전";

export class TrialConsole {
  private readonly parser = new RuleBasedInquiryParser();

  constructor(
    readonly world: TrialWorld,
    readonly agent: CRMAgent,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  config(): Promise<AgentConfig> {
    return this.agent.config();
  }

  /** Offer decision of every lot under the current markup (the 설정 page changes it live). */
  async decisions(): Promise<Map<string, LotDecision>> {
    const cfg = await this.config();
    const out = new Map<string, LotDecision>();
    for (const l of this.world.lots) {
      const o = offerPriceForLot(trialLotPrice(l), cfg);
      out.set(l.lot_key, { offer_price: o.offer_price, applied_price: o.applied_price, auction_result: o.auction_result, reason: o.reason, searchable: this.world.recordByKey.has(l.lot_key) });
    }
    return out;
  }

  async overview(): Promise<Overview> {
    const d = await this.decisions();
    const count = <K extends string>(keys: K[]): Array<[K, number]> => {
      const m = new Map<K, number>();
      for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
      return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    };
    const lots = this.world.lots;
    return {
      total: lots.length,
      searchable: this.world.records.length,
      by_site: count(lots.map((l) => l.site)),
      by_result: count(lots.map(resultKey)),
      offerable: [...d.values()].filter((x) => x.offer_price !== null).length,
      by_reason: count([...d.values()].map((x) => x.reason).filter((r): r is NotOfferedReason => r !== null)),
      by_issue: count(this.world.day.issues.map((i) => i.code)),
      missing_chain: lots.filter((l) => l.missing_chain).length,
      real_vectors: lots.filter((l) => l.vector_source === "v6").length,
      markup: (await this.config()).offer_markup,
    };
  }

  /** Server-side filter + page of the lot table. */
  async lots(f: LotFilter): Promise<{ rows: Array<{ lot: TrialLot; decision: LotDecision }>; total: number; page: number; pages: number; makers: string[]; sites: string[] }> {
    const d = await this.decisions();
    const q = (f.q ?? "").trim().toLowerCase();
    const rows = this.world.lots
      .filter((l) => !f.site || l.site === f.site)
      .filter((l) => !f.result || resultKey(l) === f.result)
      .filter((l) => !f.maker || l.maker === f.maker)
      .filter((l) => {
        if (!f.decision) return true;
        const x = d.get(l.lot_key)!;
        return f.decision === "offer" ? x.offer_price !== null : x.reason === f.decision;
      })
      .filter((l) => !q || [l.name, l.maker, l.family, l.trim, l.venue, l.lot_key, l.round, l.entry_no].some((s) => (s ?? "").toLowerCase().includes(q)))
      .map((lot) => ({ lot, decision: d.get(lot.lot_key)! }));
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    const page = Math.min(Math.max(1, Math.floor(f.page ?? 1)), pages);
    const makers = [...new Set(this.world.lots.map((l) => l.maker).filter((m): m is string => !!m))].sort((a, b) => a.localeCompare(b, "ko"));
    const sites = [...new Set(this.world.lots.map((l) => l.site))].sort();
    return { rows: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: rows.length, page, pages, makers, sites };
  }

  /** The 10 most similar lots of the day (VECTORBOOK `value` weights over the trial vectors). */
  similar(lotKey: string, k = 10): Array<{ lot: TrialLot; score: number }> {
    const me = this.world.recordByKey.get(lotKey);
    if (!me?.vector) return [];
    return this.world.records
      .filter((r) => r.lot_key !== lotKey && r.vector)
      .map((r) => ({ lot: this.world.byKey.get(r.lot_key)!, score: referenceScore(me.vector!, r.vector!, WEIGHT_PROFILES.value) }))
      .sort((a, b) => b.score - a.score || a.lot.lot_key.localeCompare(b.lot.lot_key))
      .slice(0, k);
  }

  /** Block norms of a lot's trial vector (which blocks are present and how strongly). */
  blockNorms(lotKey: string): Array<{ block: string; norm: number }> {
    const v = this.world.recordByKey.get(lotKey)?.vector;
    if (!v) return [];
    const spans: Array<[string, number, number]> = [["V", 0, 64], ["C", 64, 136], ["O", 136, 176], ["T", 176, 432], ["N", 432, 448], ["S", 448, 576]];
    return spans.map(([block, a, b]) => {
      let s = 0;
      for (let i = a; i < b; i++) s += (v[i] ?? 0) ** 2;
      return { block, norm: Math.sqrt(s) };
    });
  }

  // ---------------------------------------------------------------- customers (no contact fields leave here)

  async customers(): Promise<Array<{ customer: Pick<Customer, "customer_id" | "country" | "language" | "channel" | "tier" | "quote_currency">; inquiries: number; cluster_id: number | null }>> {
    const [customers, inquiries, state] = await Promise.all([this.agent.repo.listCustomers(), this.agent.repo.listAllInquiries(), this.agent.state()]);
    const n = new Map<string, number>();
    for (const q of inquiries) n.set(q.customer_id, (n.get(q.customer_id) ?? 0) + 1);
    return customers.map((c) => ({
      customer: { customer_id: c.customer_id, country: c.country, language: c.language, channel: c.channel, tier: c.tier, quote_currency: c.quote_currency },
      inquiries: n.get(c.customer_id) ?? 0,
      cluster_id: state.profiles[c.customer_id]?.cluster_id ?? null,
    }));
  }

  /** A trial customer without personal data (the id doubles as the name). */
  async addTestCustomer(input: { country: string; language: string; channel: string; tier: string; quote_currency?: string }): Promise<string> {
    const id = `T-${randomBytes(3).toString("hex").toUpperCase()}`;
    const clean = (s: string, max: number) => s.trim().slice(0, max) || null;
    await this.agent.repo.upsertCustomer({
      customer_id: id,
      name: id,
      country: clean(input.country, 2)?.toUpperCase() ?? null,
      language: clean(input.language, 8)?.toLowerCase() ?? "en",
      channel: clean(input.channel, 24)?.toLowerCase() ?? "whatsapp",
      tier: clean(input.tier, 24),
      quote_currency: (QUOTE_CURRENCIES as readonly string[]).includes(input.quote_currency ?? "") ? (input.quote_currency as QuoteCurrency) : null,
      created_at: this.now(),
    });
    return id;
  }

  // ---------------------------------------------------------------- METHOD 3 (dry run)

  /**
   * METHOD 3 as a dry run. With `save`, the inquiry is stored as the customer's history in the
   * trial database (METHOD 1 profiles are built from stored inquiries); nothing is ever sent.
   */
  async runInquiry(customerId: string, text: string, opts: { save?: boolean } = {}): Promise<InquiryRun> {
    const customer = await this.agent.repo.getCustomer(customerId);
    if (!customer) throw new TrialInputError("고객을 고르세요 (고객·매칭 화면에서 시험 고객을 추가할 수 있습니다)");
    const body = text.trim();
    if (!body) throw new TrialInputError("문의 내용을 입력하세요");
    if ([...body].length > MAX_INQUIRY_CHARS) throw new TrialInputError(`문의는 ${MAX_INQUIRY_CHARS}자까지입니다`);
    const now = this.now();
    // a k / m amount without a currency is read in the customer's quote currency, never in won
    const parsed = this.parser.parse(body, customerId, { now, currency: customer.quote_currency ?? "KRW" });
    const inquiry = opts.save ? await this.agent.repo.upsertInquiry({ ...parsed, status: "processed" }) : parsed;
    const result = await this.agent.target(inquiry, { dryRun: true });
    const cfg = await this.config();
    const customers = new Map((await this.agent.repo.listCustomers()).map((c) => [c.customer_id, c]));
    const routes: RecipientRoute[] = [
      ...result.dispatches.flatMap((d) => d.recipient_ids.map((id) => ({ customer_id: id, channel: d.channel, currency: d.currency, queued: null }))),
      ...result.queued_for_sales.map((q) => ({ customer_id: q.customer_id, channel: customers.get(q.customer_id)?.channel ?? null, currency: null, queued: q.reason })),
    ];
    const vehicles = new Map(result.vehicles.map((v) => [v.vehicle_id, v]));
    const currency = quoteCurrency(customer, inquiry);
    const preview = result.lots.length ? renderMessage(inquiry, { name: customerId, language: customer.language }, messagePicks(result.lots), vehicles, cfg, { currency }) : null;
    // the in-process X3 stand-in is deterministic: the request target() sent gives the hits it judged, and with the
    // process trace asked for, the stages of process 4.1 (the trace changes no result)
    const request = result.request;
    const response = await this.world.search.search({ ...request, return: { ...request.return, process_trace: true } });
    return { inquiry, result, routes, currency, preview, vehicles, filters: request.filters, hits: searchHitRows(response.results, result), process: response.diagnostics.process ?? null };
  }

  // ---------------------------------------------------------------- METHOD 1 / 2 / 4

  async profile() {
    return this.agent.profile();
  }

  /** Vehicle clusters over the whole day (not only lots the CRM has seen), then METHOD 2. */
  async analyzeAndMatch() {
    const clusters = await this.agent.analyze({ include: this.world.records.map((r) => r.lot_key) });
    const match = await this.agent.match();
    return { clusters, match };
  }

  async feedback(input: { customer_id: string; lot_key: string; outcome: string; note: string }) {
    if (!(await this.agent.repo.getCustomer(input.customer_id))) throw new TrialInputError("고객을 고르세요");
    if (!this.world.byKey.has(input.lot_key)) throw new TrialInputError("이 날짜의 출품이 아닙니다");
    const outcome = Outcome.safeParse(input.outcome);
    if (!outcome.success) throw new TrialInputError("반응 종류가 올바르지 않습니다");
    return this.agent.feedback({
      event_id: `F-${randomBytes(4).toString("hex")}`,
      customer_id: input.customer_id,
      outcome: outcome.data,
      lot_key: input.lot_key,
      vehicle_id: input.lot_key,
      note: input.note.trim().slice(0, 200) || null,
      created_at: this.now(),
    });
  }

  // ---------------------------------------------------------------- Vector Book

  async bookCall(input: { customer_id: string; source: string; text: string; mode: string }): Promise<{ result: BookCallResult; rebuilt: string[] }> {
    const customer = await this.agent.repo.getCustomer(input.customer_id);
    if (!customer) throw new TrialInputError("고객을 고르세요");
    const source = (["inquiry", "text", "profile"] as const).find((s) => s === input.source);
    const mode = (["auto", "group", "cluster"] as const).find((m) => m === input.mode) ?? "auto";
    if (!source) throw new TrialInputError("입력 종류가 올바르지 않습니다");
    const text = input.text.trim();
    if ([...text].length > MAX_INQUIRY_CHARS) throw new TrialInputError(`입력은 ${MAX_INQUIRY_CHARS}자까지입니다`);
    if (source !== "profile" && !text) throw new TrialInputError("문의 또는 문장을 입력하세요");
    const state = await this.agent.state();
    if (!state.vehicle_clusters.length) throw new TrialInputError("차량 군집이 없습니다 — 고객·매칭 화면에서 [차량 군집·매칭]을 먼저 실행하세요");
    const call: { source: QSource; customer_id: string; inquiry?: Inquiry; text?: string } = { source, customer_id: input.customer_id };
    if (source === "inquiry") call.inquiry = this.parser.parse(text, input.customer_id, { now: this.now(), currency: customer.quote_currency ?? "KRW" });
    if (source === "text") call.text = text; // the Vector Book redacts it before embedding
    try {
      return await this.agent.bookCall(call, { mode: mode as CallMode });
    } catch (err) {
      if (err instanceof NothingToVectorizeError) throw new TrialInputError("이 고객의 선호 벡터가 없습니다 — 고객·매칭에서 [프로파일링]을 먼저 실행하거나, '문의' 또는 '문장'으로 호출하세요");
      throw err;
    }
  }
}

/** Input the screen should show back to the operator (400), not a server error. */
export class TrialInputError extends Error {
  override name = "TrialInputError";
}

/** Vehicle view of a trial lot for the lot page (what METHOD 3 would carry). */
export function trialVehicle(world: TrialWorld, lotKey: string): Vehicle | null {
  const r = world.recordByKey.get(lotKey);
  return r ? lotToVehicle(r) : null;
}
