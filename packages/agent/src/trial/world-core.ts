/**
 * The trial world: one auction day of AUTO AUCTION ANALYSIS data as CRM v6 lots, with the
 * in-process stand-ins for X5 (lot lookup), X2 -> X3 (search) and the embedder sidecar.
 * The real clients replace these once the encoder side has its RabbitMQ consumer and X5
 * (PRD §12); the trial only reads files and never sends anything. Pure, so the trial web page
 * builds the same world in the browser; `openTrialWorld` (./world.ts) reads a folder.
 */
import { AAA_BASELINE, EncoderVersion, SearchResponse, type LotFacts, type SearchRequest, type SidecarRelease } from "@crm/contracts";
import { BLOCKS, decodeF32 } from "@crm/encoding";
import { classifyLotPrice } from "../lot-price.js";
import { lotClasses, lotCodes } from "../v6/lots.js";
import type { LotRecord, LotSource, SearchClient } from "../v6/ports.js";
import { blendScore, checkConditions, filterChecks, partialC, partialO } from "../v6/requirements.js";
import { inScope } from "../v6/targeting.js";
import { trialFacts, trialListing, trialLotPrice, type AaaDay, type TrialLot } from "./aaa-parse.js";
import { lotText, realWithStandinT, standinT, standinVector, STANDIN_FINGERPRINT, TrialEmbedder } from "./standin.js";

export type VectorSource = "v6" | "standin" | "mixed";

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

/**
 * Stand-in for AUTO AUCTION ANALYSIS search (X2 -> X3) over the day's lots: the X2 filters on year, mileage
 * and the lot's price by state (the CRM applied price, or the known hammer / transaction price when the CRM
 * does not offer the lot), `exclude_codes` against the lot's C codes (a lot without a code for the field
 * passes), the model scope before ranking (R4; unknown values are out), the R3 conditions (seats, must-have
 * options, colour, accident) with the CRM's own predicates - FAIL is dropped, PASS / UNKNOWN come back with
 * `filter_checks` - and the default hard exclusions (FR-4.2: total loss / flood / fire = grade 9, invalid
 * VIN; lots won by others, sold lots). Ranking is cos T, blended with the partial C / O scores when the
 * request has soft preferences (encoding-design §4.2). Each result carries the lot's `facts` (trialFacts).
 * Versions are the ones in the dashboard file.
 */
export class TrialSearchClient implements SearchClient {
  constructor(
    private readonly lots: readonly LotRecord[],
    private readonly versions: { codebook_version: string; encoder_version: string },
    private readonly hardExcluded: ReadonlySet<string> = new Set(),
    /** lot_key -> the lot's X3 facts (C codes, seats, options, colour, accident). */
    private readonly facts: ReadonlyMap<string, LotFacts> = new Map(),
  ) {}

  async search(req: SearchRequest): Promise<SearchResponse> {
    const q = decodeF32(req.chunks[0]!.t_block.data, 256);
    const t = BLOCKS.find((b) => b.id === "T")!;
    const f = req.filters;
    const considered = this.lots.filter((l) => l.release_id === req.release_id && l.vector && l.price);
    let noPath = 0;
    const passed = considered.filter((l) => {
      if (!l.path) {
        noPath += 1;
        return false;
      }
      const basis = classifyLotPrice(l.price!);
      if (basis.auction_result === "sold_other" || basis.auction_result === "sold" || this.hardExcluded.has(l.lot_key)) return false; // hard_exclude
      const p = l.price!;
      const applied = basis.applied_price !== null ? basis.applied_price / 10_000 : p.status === "낙찰가" ? p.hammer_manwon : p.status === "실거래가" ? p.transaction_manwon : null;
      if (f.applied_price_max_manwon != null && applied !== null && applied > f.applied_price_max_manwon) return false;
      if (f.applied_price_min_manwon != null && applied !== null && applied < f.applied_price_min_manwon) return false;
      if (f.year_min != null && l.listing.year < f.year_min) return false;
      if (f.year_max != null && l.listing.year > f.year_max) return false;
      if (f.mileage_max_km != null && l.listing.mileage_km !== null && l.listing.mileage_km > f.mileage_max_km) return false;
      const facts = this.facts.get(l.lot_key);
      const c = facts?.c;
      if (c && Object.entries(f.exclude_codes).some(([field, ex]) => (c[field] ?? []).some((code) => ex.includes(code)))) return false;
      if (f.scope && !inScope(f.scope, l.listing, lotClasses(lotCodes(c ? { c } : undefined, l.vector).codes))) return false;
      if (checkConditions(f, facts).some((x) => x.check === "fail")) return false;
      return true;
    });
    const soft = req.c_block !== null || req.o_block !== null;
    const scored = passed
      .map((l) => {
        let dot = 0;
        let nl = 0;
        let nq = 0;
        for (let i = 0; i < 256; i++) {
          const a = q[i]!;
          const b = l.vector![t.offset + i]!;
          dot += a * b;
          nq += a * a;
          nl += b * b;
        }
        const cosT = nq && nl ? dot / Math.sqrt(nq * nl) : 0;
        const facts = this.facts.get(l.lot_key);
        const cs = partialC(req.c_block, facts);
        const os = partialO(req.o_block, facts);
        return { l, cosT, cs, os, facts, s: soft ? blendScore(cosT, cs, os) : cosT };
      })
      .sort((a, b) => b.s - a.s || a.l.lot_key.localeCompare(b.l.lot_key))
      .slice(0, req.params.k);
    const cb = this.versions.codebook_version;
    const enc = this.versions.encoder_version;
    return SearchResponse.parse({
      request_id: req.request_id,
      release_id: req.release_id,
      codebook: { version: cb, layout_sha256: AAA_BASELINE.codebook.layout_sha256, space_id: AAA_BASELINE.codebook.space_id },
      encoder_version: enc,
      warnings: [],
      observed: { embedder_fingerprint_match: false, codebook_version_match: cb === AAA_BASELINE.codebook.version, encoder_version_match: enc === AAA_BASELINE.encoder_version },
      weights: { profile: req.profile, source: "prior", values: { T: 1, C: req.c_block ? 0.6 : 0, V: 0, N: 0, O: req.o_block ? 0.3 : 0, S: 0 } },
      results: scored.map(({ l, s, cosT, cs, os, facts }, i) => ({
        rank: i + 1,
        lot_key: l.lot_key,
        score: s,
        block_cos: { T: cosT, ...(cs !== null ? { C: cs } : {}), ...(os !== null ? { O: os } : {}) },
        blocks_used: ["T", ...(cs !== null ? (["C"] as const) : []), ...(os !== null ? (["O"] as const) : [])],
        path: l.path,
        ladder: "all",
        matched_chunks: ["c1"],
        listing: l.listing,
        price: l.price,
        flags: [],
        ...(facts ? { facts } : {}),
        ...(f.seats || f.options_required?.length || f.color4 || f.accident || f.exclude_codes.color4?.length
          ? { filter_checks: filterChecks(checkConditions(f, facts)) }
          : {}),
      })),
      diagnostics: { considered: considered.length, candidates: passed.length, skipped_no_path: noPath, engine: "crm-trial (in-process stand-in for X3)" },
    });
  }
}

/** The CRM view of one loaded day: release, searchable lots with trial vectors, X5 / X3 / embedder stand-ins. */
export function buildTrialWorld(day: AaaDay, meta: { dir: string; dates: string[]; ignored: string[] }): TrialWorld {
  const realCount = day.lots.filter((l) => l.vector_source === "v6").length;
  const vectorSource: VectorSource = realCount === 0 ? "standin" : realCount === day.lots.length ? "v6" : "mixed";
  const encoder = day.encoder_version && EncoderVersion.safeParse(day.encoder_version).success ? day.encoder_version : AAA_BASELINE.encoder_version;
  const release: SidecarRelease = {
    release_id: `trial-${day.date}-${vectorSource}`,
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
    embedder: new TrialEmbedder(release),
    lotSource: new TrialLotSource(recordByKey),
    search: new TrialSearchClient(
      records,
      { codebook_version: release.codebook_version, encoder_version: release.encoder_version },
      new Set(day.lots.filter((l) => l.grade === 9 || l.anomalies.includes("VIN_INVALID")).map((l) => l.lot_key)),
      new Map(day.lots.map((l) => [l.lot_key, trialFacts(l)])),
    ),
  };
}
