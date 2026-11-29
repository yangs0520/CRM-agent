/**
 * CRMAgent - METHOD 1-4 on v6 inputs over PostgreSQL (PRD §3 R6, Q23).
 *
 *   profile()  METHOD 1  customer preferences (release-tagged) + customer clusters
 *   analyze()  vehicle clusters = v6 D nodes of the lots the CRM knows
 *   match()    METHOD 2  customer clusters × D nodes
 *   target()   METHOD 3  inquiry -> X2/X3 -> picks -> dispatch plans waiting for approval
 *   approveDispatch() / rejectDispatch()  a person's decision; approval enqueues the outbox message (PRD Q24)
 *   feedback() METHOD 4  outcome -> preference, affinity, lot boost
 *   report()   METHOD 4  metrics and re-profiling triggers
 *   runCycle() re-profile when due, target new inquiries, report
 *   buildBook() / bookCall() / bookEvidence()  주요 메서드 1·2 (Vector Book)
 *   graph()    VECTOR GRAPH of METHOD 1-4 (one release)
 */
import { AgentConfig, FeedbackEvent, type FeedbackEventInput, type Inquiry } from "@crm/contracts";
import { isMissingChainNode, type EmbedderClient } from "@crm/encoding";
import { buildVectorGraph } from "../graph/builder.js";
import type { VectorGraph } from "../graph/store.js";
import { CrmRepository, type DispatchRow } from "../storage/repository.js";
import { DispatchApprovals, type Decider } from "./approvals.js";
import type { Db } from "../storage/db.js";
import { SettingsStore } from "../storage/settings.js";
import { CUSTOMER_BLOCK_VERSION } from "./customer-block.js";
import { applyFeedback, feedbackReport, needsRecluster, type FeedbackChanges, type FeedbackReport } from "./feedback.js";
import { matchClusters, type MatchReport } from "./matching.js";
import type { LotRecord, LotSource, SearchClient } from "./ports.js";
import { buildProfiles, clusterProfiles, lotKeyOf, type CustomerCluster, type CustomerProfile } from "./profiling.js";
import { bump, emptyState, stateFromJson, stateToJson, type AgentState, type ProfileMeta } from "./state.js";
import { queryText, target, type TargetingResult } from "./targeting.js";
import { buildVehicleClusters, type VehicleCluster } from "./vehicle-clusters.js";
import { bookFromJson, bookStaleness, bookToJson, buildBook, callBook, evidence, toQBlock, type BookCallResult, type CallMode, type Evidence, type QSource, type VectorBook } from "./vectorbook.js";

const STATE_KEY = "agent_state";
const BOOK_KEY = "vector_book";

export interface CRMAgentDeps {
  db: Db;
  lots: LotSource;
  search: SearchClient;
  embedder: EmbedderClient;
  now?: () => string;
}

export interface CycleReport {
  reprofiled: boolean;
  reasons: string[];
  targeted: Array<{ inquiry_id: string; lots: number; dispatches: number; queued: number; relaxed: boolean }>;
  /** Inquiries whose targeting threw: they stay "new" and are tried again next cycle; the error class only. */
  failed: Array<{ inquiry_id: string; error: string }>;
  report: FeedbackReport;
}

export class CRMAgent {
  readonly repo: CrmRepository;
  readonly settings: SettingsStore;
  private readonly now: () => string;
  private embedCache = new Map<string, Float32Array>();

  constructor(private readonly deps: CRMAgentDeps) {
    this.repo = new CrmRepository(deps.db);
    this.settings = new SettingsStore(deps.db, "crm");
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  /** Config as stored now - the admin screen's markup applies from the next run. */
  config(): Promise<AgentConfig> {
    return this.settings.loadConfig();
  }

  async state(): Promise<AgentState> {
    return stateFromJson(await this.repo.getState(STATE_KEY));
  }

  private saveState(s: AgentState): Promise<void> {
    return this.repo.putState(STATE_KEY, stateToJson(s));
  }

  async releaseId(): Promise<string> {
    return (await this.deps.embedder.release()).release_id;
  }

  private async embed(texts: string[]): Promise<Float32Array[]> {
    const missing = [...new Set(texts.filter((t) => !this.embedCache.has(t)))];
    if (missing.length) {
      const vecs = await this.deps.embedder.embedQueries(missing);
      missing.forEach((t, i) => this.embedCache.set(t, vecs[i]!));
    }
    return texts.map((t) => this.embedCache.get(t)!);
  }

  private async lotsByKey(releaseId: string, keys: Iterable<string>): Promise<Map<string, LotRecord>> {
    const unique = [...new Set(keys)];
    const out = new Map<string, LotRecord>();
    for (let i = 0; i < unique.length; i += 500) {
      for (const lot of await this.deps.lots.getLots(releaseId, unique.slice(i, i + 500))) out.set(lot.lot_key, lot);
    }
    return out;
  }

  /** METHOD 1: preferences in the active release's space, customer blocks, customer clusters. */
  async profile(): Promise<{ profiles: number; clusters: CustomerCluster[]; silhouette: number | null }> {
    const cfg = await this.config();
    const now = this.now();
    const releaseId = await this.releaseId();
    const [customers, inquiries, purchases, feedback, known] = await Promise.all([this.repo.listCustomers(), this.repo.listAllInquiries(), this.repo.listPurchases(), this.repo.listAllFeedback(), this.repo.listLots()]);
    const lotKeys = [...purchases, ...feedback].map(lotKeyOf).filter((k): k is string => k !== null);
    const lots = await this.lotsByKey(releaseId, lotKeys);
    const withText = inquiries.map((q) => ({ q, text: queryText(q) })).filter((x) => x.text);
    const ts = await this.embed(withText.map((x) => x.text));
    const inquiryT = new Map(withText.map((x, i) => [x.q.inquiry_id, ts[i]!]));
    // the AAA group stored with each lot from its X3 result: the group preferences of the buyers and reactors
    const groups = new Map(known.flatMap((v) => (v.group ? [[v.lot_key ?? v.vehicle_id, v.group] as const] : [])));
    const profiles = buildProfiles({ customers, inquiries, purchases, feedback, lots, inquiryT, groups, releaseId, now }, cfg);
    const { clusters, silhouette } = clusterProfiles(profiles, cfg);
    for (const p of profiles.values()) {
      if (p.preference) await this.repo.putCustomerVector({ customer_id: p.customer_id, release_id: releaseId, kind: "preference", vector: Array.from(p.preference), n_inputs: p.n_inputs });
      await this.repo.putCustomerBlock(p.customer_id, CUSTOMER_BLOCK_VERSION, p.block);
    }
    const state = await this.state();
    state.release_id = releaseId;
    state.profiles = Object.fromEntries([...profiles.values()].map(({ preference: _p, ...meta }) => [meta.customer_id, meta]));
    state.customer_clusters = clusters;
    state.silhouette = silhouette;
    state.profiled_at = now;
    state.counters.feedback_since_profiling = 0;
    await this.saveState(state);
    return { profiles: profiles.size, clusters, silhouette };
  }

  /**
   * Vehicle clusters = D nodes of the lots the CRM has seen (X3 results, purchases, feedback),
   * plus `include` (e.g. the trial console's whole auction day).
   */
  async analyze(opts: { include?: readonly string[] } = {}): Promise<VehicleCluster[]> {
    const cfg = await this.config();
    const releaseId = await this.releaseId();
    const [known, purchases, feedback] = await Promise.all([this.repo.listLots(), this.repo.listPurchases(), this.repo.listAllFeedback()]);
    const keys = [...known.map((v) => v.lot_key ?? null), ...purchases.map(lotKeyOf), ...feedback.map(lotKeyOf), ...(opts.include ?? [])].filter((k): k is string => k !== null);
    const lots = await this.lotsByKey(releaseId, keys);
    const clusters = buildVehicleClusters([...lots.values()], cfg);
    const state = await this.state();
    state.vehicle_clusters = clusters;
    state.analyzed_at = this.now();
    state.counters.new_lots_since_analysis = 0;
    await this.saveState(state);
    return clusters;
  }

  /** METHOD 2. */
  async match(): Promise<MatchReport> {
    const cfg = await this.config();
    const state = await this.state();
    state.match = matchClusters(state.customer_clusters, state.vehicle_clusters, state.affinity, this.now(), cfg);
    await this.saveState(state);
    return state.match;
  }

  private async profilesWithVectors(state: AgentState, releaseId: string): Promise<Map<string, CustomerProfile>> {
    const vectors = new Map((await this.repo.listCustomerVectors(releaseId)).map((v) => [v.customer_id, Float64Array.from(v.vector)]));
    const usable = state.release_id === releaseId; // never mix releases (§3 R4)
    return new Map(Object.values(state.profiles).map((m: ProfileMeta) => [m.customer_id, { ...m, preference: usable ? vectors.get(m.customer_id) ?? null : null }]));
  }

  /**
   * METHOD 3 for one inquiry; stores the result and the dispatch plans, which wait for a
   * person's approval (nothing is enqueued here, PRD Q24). `dryRun` (trial console) returns
   * the same result and writes nothing.
   */
  async target(inquiryOrId: Inquiry | string, opts: { dryRun?: boolean } = {}): Promise<TargetingResult> {
    const cfg = await this.config();
    const inquiry = typeof inquiryOrId === "string" ? await this.repo.getInquiry(inquiryOrId) : inquiryOrId;
    if (!inquiry) throw new Error(`inquiry ${String(inquiryOrId)} not found`);
    const releaseId = await this.releaseId();
    const state = await this.state();
    const customers = new Map((await this.repo.listCustomers()).map((c) => [c.customer_id, c]));
    const result = await target(
      inquiry,
      {
        customers,
        profiles: await this.profilesWithVectors(state, releaseId),
        customerClusters: state.release_id === releaseId ? state.customer_clusters : [],
        affinity: state.affinity,
        lotBoost: state.lot_boost,
        lastInbound: await this.repo.lastInbound(),
        optedOut: await this.repo.consentWithdrawals(),
      },
      { search: this.deps.search, embedder: this.deps.embedder, lots: this.deps.lots },
      this.now(),
      cfg,
    );
    if (opts.dryRun) return result;
    const knownBefore = new Set((await this.repo.listLots()).map((v) => v.vehicle_id));
    await this.deps.db.transaction(async (tx) => {
      for (const v of result.vehicles) await this.repo.upsertLot(v, tx);
      await this.repo.saveSearch(result, tx);
    });
    for (const d of result.dispatches) await this.repo.recordDispatch({ ...d });
    bump(state, "new_lots_since_analysis", result.vehicles.filter((v) => !knownBefore.has(v.vehicle_id)).length);
    bump(state, "searches");
    await this.saveState(state);
    return result;
  }

  /** Dispatch plans waiting for a person's approval, oldest first. */
  pendingDispatches(): Promise<DispatchRow[]> {
    return new DispatchApprovals(this.repo, this.now).pending();
  }

  /**
   * A person approves a dispatch (PRD Q24): auction-lot information and photos may then go out.
   * The approval and the claim-check outbox message (dispatch_id only) commit together.
   */
  approveDispatch(dispatchId: string, who: Decider): Promise<void> {
    return new DispatchApprovals(this.repo, this.now).approve(dispatchId, who);
  }

  rejectDispatch(dispatchId: string, who: Decider): Promise<void> {
    return new DispatchApprovals(this.repo, this.now).reject(dispatchId, who);
  }

  /** METHOD 4: store the outcome and apply it. */
  async feedback(input: FeedbackEventInput): Promise<FeedbackChanges> {
    const cfg = await this.config();
    const event = FeedbackEvent.parse(input);
    await this.repo.addFeedback(event);
    const releaseId = await this.releaseId();
    const state = await this.state();
    const key = lotKeyOf(event);
    const lot = key ? (await this.lotsByKey(releaseId, [key])).get(key) ?? null : null;
    const current = state.release_id === releaseId ? await this.repo.getCustomerVector(event.customer_id, releaseId) : null;
    const { changes, preference } = applyFeedback(event, state, current ? Float64Array.from(current.vector) : null, lot, cfg);
    if (preference) {
      await this.repo.putCustomerVector({ customer_id: event.customer_id, release_id: releaseId, kind: "preference", vector: Array.from(preference), n_inputs: (current?.n_inputs ?? 0) + 1 });
    }
    if (event.outcome === "purchased" && key) await this.repo.setLotStatus(key, "sold");
    await this.saveState(state);
    return changes;
  }

  /** METHOD 4 report. */
  async report(): Promise<FeedbackReport> {
    const cfg = await this.config();
    const state = await this.state();
    const [events, dispatches, lots] = await Promise.all([this.repo.listAllFeedback(), this.repo.listDispatches(), this.repo.listLots()]);
    const lotNode = new Map(lots.filter((v) => v.node_ids?.d && !isMissingChainNode(v.node_ids.d)).map((v) => [v.vehicle_id, v.node_ids!.d!]));
    for (const c of state.vehicle_clusters) for (const k of c.member_lot_keys) lotNode.set(k, c.node_id);
    // only approved dispatches went out; pending and rejected plans say nothing about precision - nor (kit 0.12.11) a
    // Telegram send cancelled before it went ([보내기 취소])
    const cancelled = await this.repo.cancelledDispatchIds();
    const plans = dispatches
      .filter((d) => d.status === "approved" && !cancelled.has(d.dispatch_id))
      .map((d) => ({ recipient_ids: (d.recipient_ids as string[]) ?? [], lot_keys: (d.lot_keys as string[]) ?? [] }));
    return feedbackReport(events, state, plans, lotNode, await this.releaseId(), this.now(), cfg);
  }

  // ------------------------------------------------------------ Vector Book (주요 메서드 1·2)
  async book(): Promise<VectorBook | null> {
    return bookFromJson(await this.repo.getState(BOOK_KEY));
  }

  /** 주요 메서드 1: register the D-node clusters and their lots as K / L blocks with evidence. */
  async buildBook(): Promise<VectorBook> {
    const cfg = await this.config();
    const release = await this.deps.embedder.release();
    const state = await this.state();
    const lots = await this.lotsByKey(release.release_id, state.vehicle_clusters.flatMap((c) => c.member_lot_keys));
    const book = buildBook(state.vehicle_clusters, [...lots.values()], release, state.analyzed_at, this.now(), cfg);
    await this.repo.putState(BOOK_KEY, bookToJson(book));
    return book;
  }

  async bookStaleness(): Promise<string[]> {
    const book = await this.book();
    if (!book) return ["no vector book yet"];
    const state = await this.state();
    return bookStaleness(book, { release_id: await this.releaseId(), analyzed_at: state.analyzed_at, lot_keys: state.vehicle_clusters.flatMap((c) => c.member_lot_keys) });
  }

  /** 주요 메서드 2: CRM input -> Q block -> similarity block group or cluster call. Rebuilds a stale book first. */
  async bookCall(input: { source: QSource; customer_id: string; inquiry?: Inquiry; text?: string }, opts: { mode?: CallMode; top?: number } = {}): Promise<{ result: BookCallResult; rebuilt: string[] }> {
    const cfg = await this.config();
    const stale = await this.bookStaleness();
    const book = stale.length ? await this.buildBook() : (await this.book())!;
    const releaseId = book.release_id;
    const state = await this.state();
    const profile = (await this.profilesWithVectors(state, releaseId)).get(input.customer_id) ?? null;
    const q = await toQBlock(book, { ...input, profile }, this.deps.embedder, this.now(), cfg);
    const live = new Map((await this.repo.listLots()).map((v) => [v.vehicle_id, v]));
    const result = callBook(book, q, { ...opts, live, affinity: state.affinity, customerClusterId: profile?.cluster_id ?? null }, this.now(), cfg);
    await this.repo.putState(BOOK_KEY, bookToJson(book)); // keeps the Q block
    return { result, rebuilt: stale };
  }

  /** 근거 데이터 호출, with the live status of the lots. */
  async bookEvidence(blockId: string): Promise<Evidence> {
    const book = await this.book();
    if (!book) throw new Error("no vector book yet - build it first");
    return evidence(book, blockId, new Map((await this.repo.listLots()).map((v) => [v.vehicle_id, v])));
  }

  /** VECTOR GRAPH of everything the CRM knows, in the active release. */
  async graph(opts: { knn?: number } = {}): Promise<VectorGraph> {
    const cfg = await this.config();
    const release = await this.deps.embedder.release();
    const state = await this.state();
    const [customers, inquiries, purchases, feedback, vehicles, searches, dispatches] = await Promise.all([
      this.repo.listCustomers(),
      this.repo.listAllInquiries(),
      this.repo.listPurchases(),
      this.repo.listAllFeedback(),
      this.repo.listLots(),
      this.repo.listSearches(),
      this.repo.listDispatches(),
    ]);
    const keys = [...vehicles.map((v) => v.lot_key ?? v.vehicle_id), ...state.vehicle_clusters.flatMap((c) => c.member_lot_keys)];
    const lots = await this.lotsByKey(release.release_id, keys);
    return buildVectorGraph(
      {
        release,
        state,
        customers,
        profiles: await this.profilesWithVectors(state, release.release_id),
        lots: [...lots.values()],
        vehicles,
        inquiries,
        purchases,
        feedback,
        searches: searches as unknown as TargetingResult[],
        dispatches: dispatches as unknown as Parameters<typeof buildVectorGraph>[0]["dispatches"],
        knn: opts.knn,
        now: this.now(),
      },
      cfg,
    );
  }

  /** Re-profile / re-analyse / re-match when due, then target every new inquiry. */
  async runCycle(): Promise<CycleReport> {
    const state = await this.state();
    const { needed, reasons } = needsRecluster(state, await this.releaseId(), await this.config());
    if (needed) {
      await this.profile();
      await this.analyze();
      await this.match();
    }
    const targeted: CycleReport["targeted"] = [];
    const failed: CycleReport["failed"] = [];
    for (const q of (await this.repo.listAllInquiries()).filter((x) => x.status === "new")) {
      // one inquiry that cannot be targeted never holds back the others
      let r: TargetingResult;
      try {
        r = await this.target(q);
      } catch (err) {
        failed.push({ inquiry_id: q.inquiry_id, error: (err as Error).name || "Error" });
        continue;
      }
      await this.repo.setInquiryStatus(q.inquiry_id, "processed");
      targeted.push({ inquiry_id: q.inquiry_id, lots: r.lots.length, dispatches: r.dispatches.length, queued: r.queued_for_sales.length, relaxed: r.relaxed });
    }
    if (needed || targeted.length) {
      // lots seen while targeting join the D-node clusters
      await this.analyze();
      await this.match();
    }
    return { reprofiled: needed, reasons, targeted, failed, report: await this.report() };
  }
}

export { emptyState };
