/**
 * The trial world: one auction day of AUTO AUCTION ANALYSIS data as CRM v6 lots, with the
 * in-process stand-ins for X5 (lot lookup), X2 -> X3 (search) and the embedder sidecar.
 * The real clients replace these once the encoder side has its RabbitMQ consumer and X5
 * (PRD §12); the trial only reads files and never sends anything. Pure, so the trial web page
 * builds the same world in the browser; `openTrialWorld` (./world.ts) reads a folder.
 */
import {
  AAA_BASELINE,
  EncoderVersion,
  SearchResponse,
  UNKNOWN_CREDIT,
  type AccidentJudgment,
  type GroupInfo,
  type ListingFilter,
  type LotPrice,
  type ProcessTrace,
  type SearchRequest,
  type SearchResult,
  type SidecarRelease,
  type VehicleDetails,
} from "@crm/contracts";
import { BLOCKS, decodeF32, isMissingChainNode } from "@crm/encoding";
import { kstDate, listingStateOf, roundStateAt } from "../listing.js";
import { classifyLotPrice } from "../lot-price.js";
import { prng } from "../v6/clustering.js";
import { cProfile, diversifyTies, generationCheck, recomputeGroup, relabelSubgroups } from "../v6/groups.js";
import { listingModel, lotClasses, lotCodes, specSentence } from "../v6/lots.js";
import type { LotRecord, LotSource, SearchClient } from "../v6/ports.js";
import { checkConditions, filterChecks, lotSeats, partialC, partialO, weightedScore, type Check, type LotEvidence } from "../v6/requirements.js";
import { inScope, X2_DEADLINE_MS } from "../v6/targeting.js";
import { trialEvidence, trialListing, trialLotPrice, type AaaDay, type TrialLot } from "./aaa-parse.js";
import { lotText, realWithStandinT, standinT, standinVector, STANDIN_FINGERPRINT, TrialEmbedder } from "./standin.js";

export type VectorSource = "v6" | "standin" | "mixed";

/** AAA's 경매 종료 when nothing else gives it: the auction day's 18:00 KST (AAA_SEARCH_CONTRACT §8.2). */
const AAA_DEFAULT_CLOSE_KST = "18:00";

export type WindowState = "upcoming" | "in_auction" | "passed";

/**
 * Where a lot stands in the 출품 창 `w` at `now` (AAA_SEARCH_CONTRACT §8.3), as AAA judges it without its own round
 * signals - kit 0.12.10: the stand-in used to ignore `filters.listing`, so a search without a date filled its results
 * with lots already sold or closed (owner 2026-10-26 "특정 날짜 미입력시 탐색 결과 값 반환 불가"). Its state from its
 * result; its round from its auction day - open all that day (norm/ has no announced start), closed at 18:00 KST (§8.2's
 * default end); `horizon_days` from today (KST). null = outside the window (sold, cancelled, closed, unknown …).
 */
export function windowState(w: ListingFilter, price: LotPrice, auctionDate: string | null, now: string): WindowState | null {
  const state = listingStateOf(price);
  if (state !== "upcoming" && state !== "in_auction" && state !== "passed") return null;
  const round = roundStateAt(price, { now, auction_date: auctionDate, close_fallback_kst: AAA_DEFAULT_CLOSE_KST });
  if (round.state === null || round.state === "closed") return null;
  if (state === "passed") return w.states.includes("passed") ? "passed" : null;
  if (state === "in_auction" || round.state === "open") return w.states.includes("in_auction") ? "in_auction" : null;
  if (!w.states.includes("upcoming")) return null;
  if (w.horizon_days !== null && auctionDate && auctionDate > new Date(Date.parse(`${kstDate(now)}T00:00:00Z`) + w.horizon_days * 86_400_000).toISOString().slice(0, 10)) return null;
  return "upcoming";
}

/** dedupe_vis's order (AAA_SEARCH_CONTRACT §8.3): to come on the nearest day, then in auction, then passed (the latest). */
function windowBefore(a: { st: WindowState; date: string }, b: { st: WindowState; date: string }): boolean {
  const order: Readonly<Record<WindowState, number>> = { upcoming: 0, in_auction: 1, passed: 2 };
  if (order[a.st] !== order[b.st]) return order[a.st] < order[b.st];
  return a.st === "passed" ? a.date > b.date : a.date < b.date;
}

/** What the stand-in knows of a lot for the 4.2 keys: details, C codes, options, judgment and the recomputed group. */
export type TrialEvidence = LotEvidence & { details: VehicleDetails; group: GroupInfo; accident: AccidentJudgment };

export interface TrialWorld {
  dir: string;
  /** Dates with a dashboard file in `dir`, oldest first. */
  dates: string[];
  ignored: string[];
  day: AaaDay;
  release: SidecarRelease;
  vector_source: VectorSource;
  lots: TrialLot[];
  byKey: ReadonlyMap<string, TrialLot>;
  /** Searchable lots (year, maker and model known) as CRM v6 lots. */
  records: LotRecord[];
  recordByKey: ReadonlyMap<string, LotRecord>;
  /** lot_key -> the lot's 4.2 values and group (crm-recompute: the CRM never reads AAA's cluster state). */
  evidence: ReadonlyMap<string, TrialEvidence>;
  embedder: TrialEmbedder;
  lotSource: TrialLotSource;
  search: TrialSearchClient;
}

export class TrialLotSource implements LotSource {
  constructor(private readonly byKey: ReadonlyMap<string, LotRecord>) {}
  async getLots(releaseId: string, keys: readonly string[]): Promise<LotRecord[]> {
    return keys.map((k) => this.byKey.get(k)).filter((l): l is LotRecord => !!l && l.release_id === releaseId);
  }
}

/** Stage-1 beam widths (AAA_SEARCH_CONTRACT §1.2): W 4, D 12, I at least 20 (VECTORBOOK: a node beam under 20 is measurably worse). */
export const STAGE1_BEAM = { W: 4, D: 12, I: 20 } as const;
/** The C fields of an AAA C node key (vectorbook_v6_ref: tier, kind, body, fuel, transmission; colour when known). */
const C_NODE_FIELDS = ["manufacturer_tier", "vehicle_kind", "body_type", "fuel_type", "transmission", "color4"] as const;
const TRACE_STAGE2 = 20;

interface Indexed {
  rec: LotRecord;
  ev: TrialEvidence;
  /** The stand-in T of the lot (its vector's T block). */
  t: Float32Array;
  chain: "V" | "G";
  w: string;
  d: string;
  i: string;
  c_node: string;
  c_codes: Record<string, string[]>;
}

/** One mode's ranking and its process 4.1 trace. */
interface ModeRun {
  ranked: Ranked[];
  tUsed: boolean;
  trace: Pick<ProcessTrace, "stage1" | "stage2" | "ladder" | "candidates">;
}

interface Ranked {
  x: Indexed;
  s: number;
  cosT: number | null;
  cs: number | null;
  os: number | null;
  ns: number | null;
  ladder: SearchResult["ladder"];
  tcos?: Record<string, number>;
}

const fnv = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
};

function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const byKeyOrder = (a: { x: Indexed }, b: { x: Indexed }) => a.x.rec.lot_key.localeCompare(b.x.rec.lot_key);

/** Fisher-Yates with the seeded generator. */
function shuffle<T>(xs: T[], rnd: () => number): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
  return xs;
}

/**
 * Stand-in N similarity of a spec request (NOT the codebook N transforms): per given value a linear closeness
 * (year ±5, age ±60 months, km ±100,000, cc ±1,000, seats exact), the unknown credit when the lot lacks it; mean.
 */
export function standinNSimilarity(values: Readonly<Partial<Record<string, number>>>, d: VehicleDetails, refDate: string): number | null {
  const near = (a: number, b: number, scale: number) => Math.max(0, 1 - Math.abs(a - b) / scale);
  const refMonths = Number(refDate.slice(0, 4)) * 12 + Number(refDate.slice(5, 7)) - 1;
  const reg = d.first_registration?.match(/^(\d{4})-(\d{2})/);
  const age = reg ? refMonths - (Number(reg[1]) * 12 + Number(reg[2]) - 1) : d.year !== null ? refMonths - (d.year * 12 + 6) : null;
  const parts: number[] = [];
  for (const [field, v] of Object.entries(values)) {
    if (typeof v !== "number") continue;
    const lot = field === "year" ? d.year : field === "age_months" ? age : field === "km" ? d.km : field === "cc" ? d.cc : field === "seats" ? d.seats : undefined;
    if (lot === undefined) continue;
    if (lot === null) parts.push(UNKNOWN_CREDIT);
    else if (field === "seats") parts.push(v === lot ? 1 : 0);
    else parts.push(near(v, lot, field === "year" ? 5 : field === "age_months" ? 60 : field === "km" ? 100_000 : 1_000));
  }
  return parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : null;
}

/**
 * Stand-in for AUTO AUCTION ANALYSIS search (X2 -> X3) over the day's lots, emulating process 4.1 per `mode`
 * (AAA_SEARCH_CONTRACT §1). NOT the AAA search: the T block is the hashed stand-in T, so stage-1 cosines are
 * indicative only.
 *
 *   A0  hard filters before ranking: year, mileage, the lot's price by state (the CRM applied price, or the known
 *       hammer / transaction price when the CRM does not offer the lot), `exclude_codes` against the lot's C codes
 *       (a lot without a code for the field passes), the model scope (R4; unknown values are out) and its
 *       generations (세대 미상 inside the span = unknown), the 4.2 keys (seats, options, colour, accident) with the
 *       CRM's own predicates - FAIL dropped, PASS / UNKNOWN kept with `checks` - and the default hard exclusions
 *       (FR-4.2: grade 9, invalid VIN; lots won by others, sold lots)
 *   model / spec / anything (preference)
 *       stage 1: a top-down beam over W > D > I by cos(query T, node centroid) - the VIN chain from the lot's node
 *       path, or the G chain 제조사 > 제조사|차종 > 제조사|차종|세대 for VIN-less lots; ladder I -> D -> W -> all until
 *       max(kmin, k) lots; the top-k lots by T and by the final score are always merged, so the beam never hides
 *       a better lot. Stage 2: C similarity of the C nodes under the kept I nodes, O per lot. Final: the `search`
 *       weights over the blocks present (T, C, O; N in spec mode)
 *   class
 *       no T: the class filter is the gate, score = the C / O similarity (1 without soft values), ties in a
 *       round-robin over 차종·세대 nodes (≤ 2 per node per pass), newest year, lowest km, lot_key first
 *   anything (random)
 *       a draw seeded by `anything.seed`: 차종·세대 nodes shuffled, `per_group` offerable lots per node per round
 *
 * Each result carries the 9 details, the recomputed group, `c_profile` (class mode or a class in scope), the
 * requested options only, the judgment with an accident filter, and `checks`; `diagnostics.process` reports each
 * stage when `return.process_trace` asks for it. Versions are the ones in the dashboard file.
 */
export class TrialSearchClient implements SearchClient {
  private readonly index: Indexed[];
  private readonly sums = new Map<string, Float64Array>();
  private readonly labels = new Map<string, Map<string, number>>();

  constructor(
    lots: readonly LotRecord[],
    private readonly versions: { codebook_version: string; encoder_version: string },
    private readonly hardExcluded: ReadonlySet<string> = new Set(),
    /** lot_key -> the lot's details, C codes, options, judgment and group; a lot without one is not searchable. */
    evidence: ReadonlyMap<string, TrialEvidence> = new Map(),
    /** Kit 0.12.10: lot_key -> its VIS (AAA lot_norm `vis`): the results' vehicle id and the 출품 창's dedupe_vis. */
    private readonly visByKey: ReadonlyMap<string, string> = new Map(),
  ) {
    const t = BLOCKS.find((b) => b.id === "T")!;
    this.index = [];
    for (const rec of lots) {
      const ev = evidence.get(rec.lot_key);
      if (!ev) continue;
      const tv = rec.vector ? rec.vector.subarray(t.offset, t.offset + t.dim) : new Float32Array(t.dim);
      const [maker = "", family = "", gen = ""] = ev.group.node.key.split("|");
      const vChain = !!rec.path && !isMissingChainNode(rec.path.d);
      const w = vChain ? rec.path!.w : `G:${maker}`;
      const d = vChain ? rec.path!.d : `G:${maker}|${family}`;
      const i = vChain ? rec.path!.i : `G:${maker}|${family}|${gen}`;
      const codes: Record<string, string[]> = {};
      for (const f of C_NODE_FIELDS) if (ev.c?.[f]?.length) codes[f] = [...ev.c[f]!];
      const ckey = Object.entries(codes).map(([f, c]) => `${f}=${c.join("+")}`).join(";");
      const x: Indexed = { rec, ev, t: tv, chain: vChain ? "V" : "G", w, d, i, c_node: vChain ? rec.path!.c : `${i}#${ckey}`, c_codes: codes };
      this.index.push(x);
      const names: Record<string, string> = { [w]: maker, [d]: `${maker} ${family}`, [i]: ev.group.node.label.split(" · ")[0]! };
      for (const node of [w, d, i]) {
        const sum = this.sums.get(node) ?? new Float64Array(t.dim);
        for (let k = 0; k < t.dim; k++) sum[k]! += tv[k]!;
        this.sums.set(node, sum);
        const counts = this.labels.get(node) ?? new Map<string, number>();
        counts.set(names[node]!, (counts.get(names[node]!) ?? 0) + 1);
        this.labels.set(node, counts);
      }
    }
  }

  /** A node's label: its most frequent member name (the gen_hist of AAA_SEARCH_CONTRACT §1.2). */
  private label(node: string): string {
    const counts = [...(this.labels.get(node) ?? new Map<string, number>())];
    return counts.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? node;
  }

  async search(req: SearchRequest): Promise<SearchResponse> {
    const f = req.filters;
    const considered = this.index.filter((x) => x.rec.release_id === req.release_id && x.rec.vector && x.rec.price);
    let noPath = 0;
    const generations = f.scope?.generations ?? [];
    // the 출품 창 (kit 0.12.10): judged at the request's time, before anything is ranked - as AAA does in SQL (§8.3)
    const at = new Date(Date.parse(req.deadline.expires_at) - X2_DEADLINE_MS).toISOString();
    let outside = 0;
    const filtered: Array<{ x: Indexed; gen: Check; win: { st: WindowState; date: string } | null }> = [];
    for (const x of considered) {
      const l = x.rec;
      if (!l.path) {
        noPath += 1;
        continue;
      }
      const basis = classifyLotPrice(l.price!);
      if (basis.auction_result === "sold_other" || basis.auction_result === "sold" || this.hardExcluded.has(l.lot_key)) continue; // hard_exclude
      const st = f.listing ? windowState(f.listing, l.price!, l.listing.auction_date, at) : null;
      if (f.listing && !st) {
        outside += 1;
        continue;
      }
      const p = l.price!;
      const applied = basis.applied_price !== null ? basis.applied_price / 10_000 : p.status === "낙찰가" ? p.hammer_manwon : p.status === "실거래가" ? p.transaction_manwon : null;
      if (f.applied_price_max_manwon != null && applied !== null && applied > f.applied_price_max_manwon) continue;
      if (f.applied_price_min_manwon != null && applied !== null && applied < f.applied_price_min_manwon) continue;
      if (f.year_min != null && l.listing.year < f.year_min) continue;
      if (f.year_max != null && l.listing.year > f.year_max) continue;
      if (f.mileage_max_km != null && l.listing.mileage_km !== null && l.listing.mileage_km > f.mileage_max_km) continue;
      const c = x.ev.c;
      if (c && Object.entries(f.exclude_codes).some(([field, ex]) => (c[field] ?? []).some((code) => ex.includes(code)))) continue;
      if (f.scope && !inScope(f.scope, l.listing, lotClasses(lotCodes(c ? { c } : undefined, l.vector).codes))) continue;
      const gen = generations.length ? generationCheck(generations, listingModel(l.listing), l.listing.year, x.ev.group.node.key) : "pass";
      if (gen === "fail") continue;
      if (checkConditions(f, x.ev).some((k) => k.check === "fail")) continue;
      filtered.push({ x, gen, win: st ? { st, date: l.listing.auction_date ?? "" } : null });
    }
    // dedupe_vis: one lot per VIS, in the window's order; a lot without a VIS stands alone
    const byVis = new Map<string, (typeof filtered)[number]>();
    if (f.listing?.dedupe_vis) {
      for (const p of filtered) {
        const v = this.visByKey.get(p.x.rec.lot_key);
        if (!v || !p.win) continue;
        const had = byVis.get(v);
        if (!had || windowBefore(p.win, had.win!)) byVis.set(v, p);
      }
    }
    const passed = filtered.filter((p) => {
      const v = f.listing?.dedupe_vis ? this.visByKey.get(p.x.rec.lot_key) : undefined;
      return !v || byVis.get(v) === p;
    });
    // each lot's 출품 상태 in its price, as AAA puts it there since 1.2 (§8.1)
    const stateOf = new Map(passed.flatMap((p) => (p.win ? [[p.x.rec.lot_key, p.win.st] as const] : [])));
    const random = req.mode === "anything" && req.anything?.basis === "random";
    const run = req.mode === "class" ? this.classMode(req, passed) : random ? this.randomDraw(req, passed) : this.tMode(req, passed);
    const genOf = new Map(passed.map((p) => [p.x.rec.lot_key, p.gen]));
    const classInScope = req.mode === "class" || (f.scope?.classes?.length ?? 0) > 0;
    const wantedOptions = new Set([...(f.options_required ?? []), ...(req.o_block?.groups ?? [])].flatMap((g) => g.any_of));
    const nUsed = req.mode === "spec" && !!req.n_block;
    const cb = this.versions.codebook_version;
    const enc = this.versions.encoder_version;
    return SearchResponse.parse({
      request_id: req.request_id,
      release_id: req.release_id,
      codebook: { version: cb, layout_sha256: AAA_BASELINE.codebook.layout_sha256, space_id: AAA_BASELINE.codebook.space_id },
      encoder_version: enc,
      warnings: [],
      // every lot T of the trial world is the stand-in T: a query T from the same stand-in compares (the T gate holds), any
      // other T does not (Q70)
      observed: { embedder_fingerprint_match: req.embedder.fingerprint === STANDIN_FINGERPRINT, codebook_version_match: cb === AAA_BASELINE.codebook.version, encoder_version_match: enc === AAA_BASELINE.encoder_version },
      weights: {
        profile: req.profile,
        source: "prior",
        values: { T: run.tUsed ? 1 : 0, C: req.c_block && !random ? 0.6 : 0, V: 0, N: nUsed ? 0.5 : 0, O: req.o_block && !random ? 0.3 : 0, S: 0 },
      },
      results: run.ranked.map((r, i): SearchResult => {
        const ev = r.x.ev;
        const gen = genOf.get(r.x.rec.lot_key) ?? "pass";
        // 승차인원 (AAA_SEARCH_CONTRACT §2.4): the detail seats, else the 하위군 seats value, with its source
        const seats = lotSeats(ev);
        const details = ev.details.seats === null && seats.seats !== null ? { ...ev.details, seats: seats.seats, seats_source: seats.source } : ev.details;
        return {
          rank: i + 1,
          lot_key: r.x.rec.lot_key,
          // kit 0.12.10: AAA's lot_norm VIS (null for KOLON - no VIN - and files before enc-2.3.0); never from node keys
          vis: this.visByKey.get(r.x.rec.lot_key) ?? null,
          score: r.s,
          block_cos: { ...(r.cosT !== null ? { T: r.cosT } : {}), ...(r.cs !== null ? { C: r.cs } : {}), ...(r.os !== null ? { O: r.os } : {}), ...(r.ns !== null ? { N: r.ns } : {}) },
          blocks_used: [...(r.cosT !== null ? (["T"] as const) : []), ...(r.cs !== null ? (["C"] as const) : []), ...(r.os !== null ? (["O"] as const) : []), ...(r.ns !== null ? (["N"] as const) : [])],
          path: r.x.rec.path!,
          ladder: r.ladder,
          matched_chunks: req.chunks.slice(0, 1).map((ch) => ch.chunk_id),
          ...(r.tcos ? { t_centroid_cos: r.tcos } : {}),
          details,
          group: ev.group,
          ...(classInScope ? { c_profile: cProfile(ev.c) } : {}),
          ...(wantedOptions.size
            ? {
                options: ev.options
                  ? { coverage: ev.options.coverage, present: ev.options.present.filter((o) => wantedOptions.has(o)), imputed: ev.options.imputed.filter((o) => wantedOptions.has(o)) }
                  : { coverage: false, present: [], imputed: [] },
              }
            : {}),
          ...(f.accident ? { accident: ev.accident } : {}),
          checks: {
            ...(f.scope ? { scope: "pass" as const } : {}),
            ...(generations.length ? { generation: gen === "unknown" ? ("unknown" as const) : ("pass" as const) } : {}),
            ...filterChecks(checkConditions(f, ev)),
          },
          price: stateOf.has(r.x.rec.lot_key) ? { ...r.x.rec.price!, listing_state: stateOf.get(r.x.rec.lot_key)! } : r.x.rec.price!,
        };
      }),
      diagnostics: {
        considered: considered.length,
        candidates: passed.length,
        skipped_no_path: noPath,
        ...(f.listing ? { listing_outside: outside, listing_same_vis: filtered.length - passed.length } : {}),
        engine: "crm-trial (in-process stand-in for X3)",
        ...(req.return.process_trace
          ? {
              process: {
                mode: req.mode,
                chain: chainOf(passed.map((p) => p.x)),
                ...run.trace,
                ...(req.mode === "spec" && req.spec ? { spec: { sentence: specSentence(req.spec), n: { ...(req.n_block?.values ?? {}) } } } : {}),
                ...(random ? { seed: req.anything?.seed ?? req.origin.inquiry_id } : {}),
              } satisfies ProcessTrace,
            }
          : {}),
      },
    });
  }

  /** Model, spec and anything (preference): stage 1 beam + ladder by T, stage 2 C, final weighted score. */
  private tMode(req: SearchRequest, passed: ReadonlyArray<{ x: Indexed }>): ModeRun {
    const q = decodeF32(req.chunks[0]!.t_block.data, 256);
    const cosMemo = new Map<string, number>();
    const cos = (node: string) => {
      let c = cosMemo.get(node);
      if (c === undefined) {
        c = cosine(q, this.sums.get(node)!);
        cosMemo.set(node, c);
      }
      return c;
    };
    const lots = passed.map((p) => p.x);
    const top = (nodes: Iterable<string>, beam: number): Set<string> => new Set([...new Set(nodes)].sort((a, b) => cos(b) - cos(a) || a.localeCompare(b)).slice(0, beam));
    const keptW = top(lots.map((x) => x.w), STAGE1_BEAM.W);
    const keptD = top(lots.filter((x) => keptW.has(x.w)).map((x) => x.d), STAGE1_BEAM.D);
    const keptI = top(lots.filter((x) => keptD.has(x.d)).map((x) => x.i), Math.max(STAGE1_BEAM.I, req.params.beam_b));
    const need = Math.max(req.params.kmin, req.params.k);
    const under = { I: lots.filter((x) => keptI.has(x.i)), D: lots.filter((x) => keptD.has(x.d)), W: lots.filter((x) => keptW.has(x.w)), all: lots };
    const ladder: SearchResult["ladder"] = under.I.length >= need ? "I" : under.D.length >= need ? "D" : under.W.length >= need ? "W" : "all";
    const soft = req.c_block !== null || req.o_block !== null || (req.mode === "spec" && !!req.n_block);
    const refDate = req.deadline.expires_at.slice(0, 10);
    const scored = lots.map((x): Ranked => {
      const cosT = cosine(q, x.t);
      const cs = partialC(req.c_block, x.ev);
      const os = partialO(req.o_block, x.ev);
      const ns = req.mode === "spec" && req.n_block ? standinNSimilarity(req.n_block.values, x.ev.details, refDate) : null;
      const at: SearchResult["ladder"] = keptI.has(x.i) ? "I" : keptD.has(x.d) ? "D" : keptW.has(x.w) ? "W" : "all";
      return { x, cosT, cs, os, ns, s: soft ? weightedScore({ T: cosT, C: cs, O: os, N: ns })! : cosT, ladder: at, tcos: { w: cos(x.w), d: cos(x.d), i: cos(x.i) } };
    });
    const k = req.params.k;
    const inLadder = new Set(under[ladder].map((x) => x.rec.lot_key));
    const bestT = [...scored].sort((a, b) => b.cosT! - a.cosT! || byKeyOrder(a, b)).slice(0, k);
    const bestS = [...scored].sort((a, b) => b.s - a.s || byKeyOrder(a, b)).slice(0, k);
    const merged = new Set([...inLadder, ...bestT.map((r) => r.x.rec.lot_key), ...bestS.map((r) => r.x.rec.lot_key)]);
    const cands = scored.filter((r) => merged.has(r.x.rec.lot_key));
    const ranked = [...cands].sort((a, b) => b.s - a.s || byKeyOrder(a, b)).slice(0, k);
    const stage1 = (["W", "D", "I"] as const).flatMap((layer) =>
      [...(layer === "W" ? keptW : layer === "D" ? keptD : keptI)].map((node) => ({
        layer,
        node,
        label: this.label(node),
        cos: cos(node),
        n: lots.filter((x) => (layer === "W" ? x.w : layer === "D" ? x.d : x.i) === node).length,
      })),
    );
    return { ranked, tUsed: true, trace: { stage1, stage2: this.stage2(req, cands.map((r) => r.x)), ladder, candidates: cands.length } };
  }

  /** Class only: no T; C / O similarity, ties diversified over 차종·세대 nodes. */
  private classMode(req: SearchRequest, passed: ReadonlyArray<{ x: Indexed }>): ModeRun {
    const nullsLast = (a: number | null, b: number | null, desc: boolean) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : desc ? b - a : a - b);
    const scored = passed
      .map(({ x }): Ranked => {
        const cs = partialC(req.c_block, x.ev);
        const os = partialO(req.o_block, x.ev);
        return { x, cosT: null, cs, os, ns: null, s: weightedScore({ C: cs, O: os }) ?? 1, ladder: "all" };
      })
      .sort((a, b) => b.s - a.s || nullsLast(a.x.ev.details.year, b.x.ev.details.year, true) || nullsLast(a.x.ev.details.km, b.x.ev.details.km, false) || byKeyOrder(a, b));
    const ranked = diversifyTies(scored, (r) => r.s, (r) => r.x.ev.group.node.key, 2);
    const picked = ranked.slice(0, req.params.k);
    return { ranked: picked, tUsed: false, trace: { stage1: nodeGroups(picked, scored), stage2: this.stage2(req, scored.map((r) => r.x)), ladder: "all", candidates: scored.length } };
  }

  /** 아무거나 without customer data: a seeded draw, stratified by 차종·세대 node. */
  private randomDraw(req: SearchRequest, passed: ReadonlyArray<{ x: Indexed }>): ModeRun {
    const rnd = prng(fnv(req.anything?.seed ?? req.origin.inquiry_id));
    const per = req.anything?.per_group ?? 1;
    const pool = passed.map((p) => p.x).filter((x) => classifyLotPrice(x.rec.price!).applied_price !== null);
    const nodes = new Map<string, Indexed[]>();
    for (const x of [...pool].sort((a, b) => a.rec.lot_key.localeCompare(b.rec.lot_key))) nodes.set(x.ev.group.node.key, [...(nodes.get(x.ev.group.node.key) ?? []), x]);
    const order = shuffle([...nodes.keys()].sort(), rnd);
    for (const key of order) shuffle(nodes.get(key)!, rnd);
    const drawn: Indexed[] = [];
    for (let round = 0; drawn.length < Math.min(req.params.k, pool.length); round++) {
      for (const key of order) drawn.push(...nodes.get(key)!.slice(round * per, (round + 1) * per));
    }
    const k = Math.min(req.params.k, drawn.length);
    const ranked = drawn.slice(0, k).map((x, i): Ranked => ({ x, cosT: null, cs: null, os: null, ns: null, s: (k - i) / k, ladder: "all" }));
    return { ranked, tUsed: false, trace: { stage1: nodeGroups(ranked, pool.map((x) => ({ x }))), stage2: [], ladder: "all", candidates: pool.length } };
  }

  /** Stage 2: the C nodes of the candidates with their C similarity (s_C null without a C request), best first. */
  private stage2(req: SearchRequest, xs: readonly Indexed[]): ProcessTrace["stage2"] {
    const nodes = new Map<string, { codes: Record<string, string[]>; n: number }>();
    for (const x of xs) {
      const e = nodes.get(x.c_node);
      if (e) e.n += 1;
      else nodes.set(x.c_node, { codes: x.c_codes, n: 1 });
    }
    return [...nodes]
      .map(([c_node, e]) => ({ c_node, codes: e.codes, s_c: partialC(req.c_block, { c: e.codes }), n: e.n }))
      .sort((a, b) => (b.s_c ?? -1) - (a.s_c ?? -1) || b.n - a.n || a.c_node.localeCompare(b.c_node))
      .slice(0, TRACE_STAGE2);
  }
}

const chainOf = (xs: readonly Indexed[]): ProcessTrace["chain"] => {
  const v = xs.some((x) => x.chain === "V");
  const g = xs.some((x) => x.chain === "G");
  return v && g ? "mixed" : g ? "G" : "V";
};

/** Stage 1 of the modes without T: the 차종·세대 nodes of the picks in pick order, with their candidate counts. */
function nodeGroups(picked: readonly Ranked[], all: ReadonlyArray<{ x: Indexed }>): ProcessTrace["stage1"] {
  const counts = new Map<string, number>();
  for (const { x } of all) counts.set(x.ev.group.node.key, (counts.get(x.ev.group.node.key) ?? 0) + 1);
  const seen = new Map<string, string>();
  for (const r of picked) if (!seen.has(r.x.ev.group.node.key)) seen.set(r.x.ev.group.node.key, r.x.ev.group.node.label);
  return [...seen].map(([node, label]) => ({ layer: "I" as const, node, label, cos: null, n: counts.get(node) ?? 0 }));
}

/**
 * The CRM view of one loaded day: release, searchable lots with trial vectors, X5 / X3 / embedder stand-ins. `tag` names
 * the release instead of the day (kit 0.12.8: several days merged - trial-live-<first>_<last>-<vectors>).
 */
export function buildTrialWorld(day: AaaDay, meta: { dir: string; dates: string[]; ignored: string[]; tag?: string }): TrialWorld {
  const realCount = day.lots.filter((l) => l.vector_source === "v6").length;
  const vectorSource: VectorSource = realCount === 0 ? "standin" : realCount === day.lots.length ? "v6" : "mixed";
  const encoder = day.encoder_version && EncoderVersion.safeParse(day.encoder_version).success ? day.encoder_version : AAA_BASELINE.encoder_version;
  const release: SidecarRelease = {
    release_id: `trial-${meta.tag ?? day.date}-${vectorSource}`,
    embedder_fingerprint: STANDIN_FINGERPRINT,
    space_id: AAA_BASELINE.codebook.space_id,
    codebook_version: day.codebook_version ?? AAA_BASELINE.codebook.version,
    encoder_version: encoder,
  };
  const records: LotRecord[] = [];
  for (const l of day.lots) {
    const listing = trialListing(l);
    if (!listing) continue;
    const t = standinT(lotText(l));
    const real = day.real.get(l.lot_key);
    records.push({
      lot_key: l.lot_key,
      release_id: release.release_id,
      vector: real ? realWithStandinT(real.o176, real.lot400, t) : standinVector(l, t),
      path: l.nodes,
      price: trialLotPrice(l),
      listing,
    });
  }
  const recordByKey = new Map(records.map((r) => [r.lot_key, r]));
  const evidence = trialEvidenceMap(day.lots);
  return {
    dir: meta.dir,
    dates: meta.dates,
    ignored: meta.ignored,
    day,
    release,
    vector_source: vectorSource,
    lots: day.lots,
    byKey: new Map(day.lots.map((l) => [l.lot_key, l])),
    records,
    recordByKey,
    evidence,
    embedder: new TrialEmbedder(release),
    lotSource: new TrialLotSource(recordByKey),
    search: new TrialSearchClient(
      records,
      { codebook_version: release.codebook_version, encoder_version: release.encoder_version },
      new Set(day.lots.filter((l) => l.grade === 9 || l.anomalies.includes("VIN_INVALID")).map((l) => l.lot_key)),
      evidence,
      day.vis ?? new Map(),
    ),
  };
}

/**
 * The 4.2 values of every lot of a day with its group recomputed from its own fields (AAA_SEARCH_CONTRACT §3.2): the
 * 하위군 labels name only the keys that vary inside each 차종·세대 node over the whole day. Clusters stay empty -
 * they live in AAA's database, and the CRM never reads the collector's state file.
 */
export function trialEvidenceMap(lots: readonly TrialLot[]): Map<string, TrialEvidence> {
  const rows: Array<{ key: string; ev: NonNullable<ReturnType<typeof trialEvidence>>; group: GroupInfo }> = [];
  for (const l of lots) {
    const ev = trialEvidence(l);
    if (!ev) continue;
    const group = recomputeGroup({
      maker: ev.details.maker,
      family: ev.details.name.family,
      gen: ev.details.name.gen,
      trim: ev.details.name.trim,
      name: l.name,
      fuel_code: l.fuel_code,
      fuel_label: l.fuel_label,
      transmission_code: ev.details.transmission.code,
      c: l.c,
      cc: l.cc,
      seats: l.seats,
      options: l.options.map((o) => o.label),
    });
    rows.push({ key: l.lot_key, ev, group });
  }
  const labelled = relabelSubgroups(rows.map((r) => r.group));
  return new Map(rows.map((r, i) => [r.key, { ...r.ev, group: labelled[i]! }]));
}
