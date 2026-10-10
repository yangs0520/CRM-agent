/**
 * TEST DOUBLES for the v6 inputs (PRD Q23: tests run on fake data until the encoder
 * side has its RabbitMQ consumer and X5). None of this is the VECTORBOOK v6 encoder:
 * vectors are hashed features in the v6 block layout so METHOD 1-4 can be exercised
 * end to end on the sample workspace.
 */
import { readFileSync } from "node:fs";
import { AAA_BASELINE, LotPrice, SearchResponse, Vehicle, type SearchRequest, type SidecarRelease } from "@crm/contracts";
import { BLOCKS, decodeF32, type EmbedderClient } from "@crm/encoding";
import { classifyLotPrice } from "../../src/lot-price.js";
import { BODY_ALIASES, FUEL_ALIASES, MAKE_ALIASES, MODEL_ALIASES, TRANS_ALIASES } from "../../src/parser/aliases.js";
import { matchAliases } from "../../src/parser/rules.js";
import type { LotRecord, LotSource, SearchClient } from "../../src/v6/ports.js";

export const FIXTURE_RELEASE: SidecarRelease = {
  release_id: AAA_BASELINE.release_id,
  embedder_fingerprint: "sha256:fixture-embedder",
  space_id: AAA_BASELINE.codebook.space_id,
  codebook_version: AAA_BASELINE.codebook.version,
  encoder_version: AAA_BASELINE.encoder_version,
};

const fnv = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
};

/** Hash tokens into `dim` signed buckets, L2-normalised. */
function hashed(tokens: readonly string[], dim: number): Float64Array {
  const v = new Float64Array(dim);
  for (const t of tokens) {
    const h = fnv(t);
    v[h % dim] = (v[h % dim] ?? 0) + ((h >>> 16) & 1 ? 1 : -1);
  }
  let n = 0;
  for (const x of v) n += x * x;
  if (n) for (let i = 0; i < dim; i++) v[i] = v[i]! / Math.sqrt(n);
  return v;
}

/** Canonical tokens (Korean and English aliases fold together) plus remaining words. */
function tokens(text: string): string[] {
  const low = text.toLowerCase();
  const canon = [MAKE_ALIASES, MODEL_ALIASES, FUEL_ALIASES, BODY_ALIASES, TRANS_ALIASES].flatMap((a) => matchAliases(low, a));
  const words = low.match(/[a-z][a-z0-9]+|\d{4}/g) ?? [];
  return [...canon, ...words];
}

export class FakeEmbedder implements EmbedderClient {
  calls = 0;
  constructor(public releaseInfo: SidecarRelease = FIXTURE_RELEASE) {}
  async embedQueries(texts: readonly string[]): Promise<Float32Array[]> {
    this.calls += 1;
    return texts.map((t) => Float32Array.from(hashed(tokens(t), 256)));
  }
  /** Document side (lot sentences) - same hashing, no "query: " prefix. */
  embedDocument(text: string): Float64Array {
    return hashed(tokens(text), 256);
  }
  async release(): Promise<SidecarRelease> {
    return this.releaseInfo;
  }
}

function put(vec: Float32Array, block: string, values: ArrayLike<number>): void {
  const spec = BLOCKS.find((b) => b.id === block)!;
  for (let i = 0; i < spec.dim; i++) vec[spec.offset + i] = values[i] ?? 0;
}

export function loadSampleVehicles(): Vehicle[] {
  const raw = JSON.parse(readFileSync(new URL("../../../../data/sample/vehicles.json", import.meta.url), "utf8")) as unknown[];
  return raw.map((v) => Vehicle.parse(v));
}

/** X3 price fields for a sample vehicle, by its lot state. */
export function fixturePrice(v: Vehicle): LotPrice {
  const manwon = (krw: number | null) => (krw === null ? null : Math.round(krw / 10_000));
  const base = { result: null, won_by_us: null, hammer_manwon: null, hope_manwon: null, transaction_manwon: null, transaction_kind: null, start_price_manwon: manwon(v.start_price), estimate_manwon: manwon(v.price) };
  switch (v.auction_result) {
    case "won":
      return LotPrice.parse({ ...base, status: "낙찰가", result: "낙찰", won_by_us: true, hammer_manwon: manwon(v.hammer_price) });
    case "sold_other":
      return LotPrice.parse({ ...base, status: "낙찰가", result: "낙찰", won_by_us: false, hammer_manwon: manwon(v.hammer_price) });
    case "passed":
      return LotPrice.parse({ ...base, status: "거래 가격 없음", result: "유찰", hope_manwon: manwon(v.reserve_price) });
    case "purchased":
      return LotPrice.parse({ ...base, status: "실거래가", transaction_manwon: manwon(v.transaction_price), transaction_kind: "매입" });
    case "sold":
      return LotPrice.parse({ ...base, status: "실거래가", transaction_manwon: manwon(v.transaction_price), transaction_kind: "판매" });
    default:
      return LotPrice.parse({ ...base, status: "거래 가격 없음", result: "출품 예정" });
  }
}

/** A sample vehicle as a v6-shaped lot (lot_key = vehicle_id so purchases and feedback resolve). */
export function fixtureLot(v: Vehicle, embedder = new FakeEmbedder(), releaseId = FIXTURE_RELEASE.release_id): LotRecord {
  const vec = new Float32Array(576);
  put(vec, "V", hashed([`make:${v.make}`, `model:${v.make}/${v.model}`, `model:${v.make}/${v.model}`], 64));
  put(vec, "C", hashed([`body:${v.body_type}`, `fuel:${v.fuel}`, `tr:${v.transmission}`, `drive:${v.drive}`], 72));
  put(vec, "O", hashed([`color:${v.color}`, `grade:${v.grade}`], 40));
  put(vec, "T", embedder.embedDocument(`${v.year} ${v.make} ${v.model} ${v.fuel ?? ""} ${v.body_type ?? ""} ${v.transmission ?? ""}`));
  put(vec, "N", [(v.year - 2010) / 15, v.mileage_km / 300_000, v.price / 50_000_000, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.1]);
  const yb = Math.floor(v.year / 3) * 3;
  const d = `D:${v.make}/${v.model}`;
  return {
    lot_key: v.vehicle_id,
    release_id: releaseId,
    vector: vec,
    path: { w: `W:${v.make}`, d, i: `${d}/${yb}`, c: `${d}/${yb}/${v.fuel}`, o: `O:${v.vehicle_id}` },
    price: fixturePrice(v),
    listing: { year: v.year, maker: v.make, model: v.model, fuel: v.fuel, mileage_km: v.mileage_km, auction_house: v.auction_house, lot_no: v.lot_no, auction_date: v.auction_date },
  };
}

/** Class C codes of the fixture models (made up like the rest; body_type wins when the vehicle has one). */
const FIXTURE_CODES: Readonly<Record<string, Record<string, string[]>>> = {
  suv: { vehicle_kind: ["VK_PASS"], body_type: ["BT_SUV_M"] },
  sedan: { vehicle_kind: ["VK_PASS"], body_type: ["BT_MID"] },
  light: { vehicle_kind: ["VK_PASS"], body_type: ["BT_LIGHT"] },
  hatchback: { vehicle_kind: ["VK_PASS"], body_type: ["BT_SUB"] },
  truck: { vehicle_kind: ["VK_TRUCK"], body_type: ["BT_TRUCK"] },
  van: { vehicle_kind: ["VK_VAN"], body_type: ["BT_RV"] },
};
const MODEL_KIND: Readonly<Record<string, string>> = {
  tucson: "suv", sportage: "suv", sorento: "suv", "santa fe": "suv", palisade: "suv", mohave: "suv", kona: "suv", niro: "suv",
  avante: "sedan", sonata: "sedan", k5: "sedan", k3: "sedan", grandeur: "sedan",
  morning: "light", ray: "light", spark: "light",
  porter: "truck", bongo: "truck", starex: "van", carnival: "van", staria: "van",
};

/** X3 `facts` of a fixture vehicle: C codes for its class; none when neither the body nor the model tells it. */
export function fixtureFacts(v: Vehicle): { c: Record<string, string[]> } | undefined {
  const kind = MODEL_KIND[v.model] && (v.body_type === "hatchback" || !v.body_type) ? MODEL_KIND[v.model] : v.body_type;
  const codes = kind ? FIXTURE_CODES[kind] : undefined;
  return codes ? { c: structuredClone(codes) } : undefined;
}

export class InMemoryLotSource implements LotSource {
  constructor(public lots: LotRecord[]) {}
  async getLots(releaseId: string, keys: readonly string[]): Promise<LotRecord[]> {
    const want = new Set(keys);
    return this.lots.filter((l) => l.release_id === releaseId && want.has(l.lot_key));
  }
}

/**
 * Stand-in for AUTO AUCTION ANALYSIS search (X2 -> X3): T-only (buyer_text) cosine over
 * the fixture lots, X2 filters on the applied price (만원), year and mileage, and the
 * default hard exclusions (lots won by others, sold lots). It ignores `filters.scope`, like
 * a search side that does not know the filter yet, so the CRM's own scope check is what
 * the tests see; results carry `facts.c` when the fixture has codes for the lot.
 */
export class InMemorySearchClient implements SearchClient {
  requests: SearchRequest[] = [];
  encoderVersion: string = AAA_BASELINE.encoder_version;
  constructor(
    public lots: LotRecord[],
    public facts: Map<string, { c: Record<string, string[]> }> = new Map(),
  ) {}

  async search(req: SearchRequest): Promise<SearchResponse> {
    this.requests.push(req);
    const q = decodeF32(req.chunks[0]!.t_block.data, 256);
    const t = BLOCKS.find((b) => b.id === "T")!;
    const f = req.filters;
    const scored = this.lots
      .filter((l) => l.release_id === req.release_id && l.vector && l.price)
      .filter((l) => {
        const basis = classifyLotPrice(l.price!);
        if (basis.auction_result === "sold_other" || basis.auction_result === "sold") return false; // hard_exclude
        const applied = basis.applied_price === null ? null : basis.applied_price / 10_000;
        if (f.applied_price_max_manwon != null && applied !== null && applied > f.applied_price_max_manwon) return false;
        if (f.applied_price_min_manwon != null && applied !== null && applied < f.applied_price_min_manwon) return false;
        if (f.year_min != null && l.listing.year < f.year_min) return false;
        if (f.year_max != null && l.listing.year > f.year_max) return false;
        if (f.mileage_max_km != null && (l.listing.mileage_km ?? 0) > f.mileage_max_km) return false;
        return true;
      })
      .map((l) => {
        let dot = 0;
        for (let i = 0; i < 256; i++) dot += q[i]! * l.vector![t.offset + i]!;
        return { l, s: dot };
      })
      .sort((a, b) => b.s - a.s)
      .slice(0, req.params.k);
    return SearchResponse.parse({
      request_id: req.request_id,
      release_id: req.release_id,
      codebook: AAA_BASELINE.codebook,
      encoder_version: this.encoderVersion,
      warnings: [],
      observed: { embedder_fingerprint_match: true, codebook_version_match: true, encoder_version_match: this.encoderVersion === AAA_BASELINE.encoder_version },
      weights: { profile: "buyer_text", source: "prior", values: { T: 1, C: 0, V: 0, N: 0, O: 0, S: 0 } },
      results: scored.map(({ l, s }, i) => ({
        rank: i + 1,
        lot_key: l.lot_key,
        score: s,
        block_cos: { T: s },
        blocks_used: ["T"],
        path: l.path,
        ladder: "all",
        matched_chunks: ["c1"],
        listing: l.listing,
        price: l.price,
        flags: [],
        ...(this.facts.has(l.lot_key) ? { facts: this.facts.get(l.lot_key) } : {}),
      })),
      diagnostics: { candidates: scored.length },
    });
  }
}

/** A made-up upcoming lot for tests (KRW estimate; everything else defaults). */
export function syntheticVehicle(vehicle_id: string, make: string, model: string, year: number, mileage_km: number, price: number, fuel: string | null = "diesel"): Vehicle {
  return Vehicle.parse({ vehicle_id, make, model, year, mileage_km, price, fuel, transmission: "auto", auction_house: "Test Auction", lot_no: vehicle_id.slice(1), auction_date: "2026-10-11" });
}

/**
 * Made-up lots the X2/X3 stand-in returns on top of the sample workspace. METHOD 3 keeps only lots of the
 * requested model, and the sample has no qualifying Santa Fe or Sorento for the new inquiry Q0066 (diesel,
 * 2018 or newer, under 100,000 km, 2500만원) - this one gives the full cycle its dispatch plan.
 */
export const EXTRA_LOT_VEHICLES: readonly Vehicle[] = [syntheticVehicle("VX001", "hyundai", "santa fe", 2019, 88_000, 19_600_000)];

export function fixtureWorld(): { vehicles: Vehicle[]; lots: LotRecord[]; embedder: FakeEmbedder; lotSource: InMemoryLotSource; search: InMemorySearchClient } {
  return worldOf([...loadSampleVehicles(), ...EXTRA_LOT_VEHICLES]);
}

/** The v6 stand-ins (X2/X3 search, X5 lookup, embedder) over the given vehicles. */
export function worldOf(vehicles: Vehicle[]): { vehicles: Vehicle[]; lots: LotRecord[]; embedder: FakeEmbedder; lotSource: InMemoryLotSource; search: InMemorySearchClient } {
  const embedder = new FakeEmbedder();
  const lots = vehicles.map((v) => fixtureLot(v, embedder));
  const facts = new Map(vehicles.flatMap((v) => (fixtureFacts(v) ? [[v.vehicle_id, fixtureFacts(v)!] as const] : [])));
  return { vehicles, lots, embedder, lotSource: new InMemoryLotSource(lots), search: new InMemorySearchClient(lots, facts) };
}
