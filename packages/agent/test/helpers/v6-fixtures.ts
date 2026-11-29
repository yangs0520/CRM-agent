/**
 * TEST DOUBLES for the v6 inputs (PRD Q23: tests run on fake data until the encoder
 * side has its RabbitMQ consumer and X5). None of this is the VECTORBOOK v6 encoder:
 * vectors are hashed features in the v6 block layout so METHOD 1-4 can be exercised
 * end to end on the sample workspace.
 */
import { readFileSync } from "node:fs";
import { AAA_BASELINE, LotPrice, SearchResponse, Vehicle, type SearchRequest, type SidecarRelease, type VehicleDetails } from "@crm/contracts";
import { BLOCKS, decodeF32, type EmbedderClient } from "@crm/encoding";
import { listingStateOf } from "../../src/listing.js";
import { classifyLotPrice } from "../../src/lot-price.js";
import { BODY_ALIASES, FUEL_ALIASES, MAKE_ALIASES, MODEL_ALIASES, TRANS_ALIASES } from "../../src/parser/aliases.js";
import { matchAliases } from "../../src/parser/rules.js";
import { prng } from "../../src/v6/clustering.js";
import { cProfile, groupInputFromDetails, recomputeGroup } from "../../src/v6/groups.js";
import { lotClasses, lotCodes } from "../../src/v6/lots.js";
import { partialC } from "../../src/v6/requirements.js";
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

/** C codes of a fixture vehicle for its class; none when neither the body nor the model tells it. */
export function fixtureFacts(v: Vehicle): { c: Record<string, string[]> } | undefined {
  const kind = MODEL_KIND[v.model] && (v.body_type === "hatchback" || !v.body_type) ? MODEL_KIND[v.model] : v.body_type;
  const codes = kind ? FIXTURE_CODES[kind] : undefined;
  return codes ? { c: structuredClone(codes) } : undefined;
}

const FUEL_CODE: Readonly<Record<string, string>> = { diesel: "FU_DSL", gasoline: "FU_GAS", lpg: "FU_LPG", hybrid: "FU_HEV_G", electric: "FU_EV", hydrogen: "FU_FCEV" };
const TRANS_CODE: Readonly<Record<string, string>> = { auto: "TR_AT", manual: "TR_MT" };

/**
 * The 9 X3 vehicle details of a fixture vehicle (made up like the rest): fuel and transmission as codebook codes,
 * the colour name only (no colour group, so colour checks stay unknown), seats unknown.
 */
export function fixtureDetails(v: Vehicle): VehicleDetails {
  return {
    maker: v.make,
    name: { family: v.model, gen: null, trim: null },
    first_registration: null,
    year: v.year,
    km: v.mileage_km,
    color: { raw: v.color, group4: null },
    fuel: { code: v.fuel ? FUEL_CODE[v.fuel] ?? v.fuel : null, label: v.fuel },
    cc: v.displacement_cc ? Math.round(v.displacement_cc) : null,
    transmission: { code: v.transmission ? TRANS_CODE[v.transmission] ?? null : null, label: v.transmission },
    seats: null,
    seats_source: null,
  };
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
 * default hard exclusions (lots won by others, sold lots); without a T chunk the class mode ranks by the soft C
 * score inside the class filter and a random draw by a generator seeded with `anything.seed`. It ignores `filters.scope` and the
 * 4.2 keys, like a search side that does not know them yet (`checks` stays empty), so the CRM's
 * own checks are what the tests see. Results carry the 9 details, a recomputed group, and the
 * class codes as `c_profile` when the request has a class in scope.
 */
export class InMemorySearchClient implements SearchClient {
  requests: SearchRequest[] = [];
  encoderVersion: string = AAA_BASELINE.encoder_version;
  /** lot_key -> the VIS (VIN 10-17) the results carry; a lot without one comes back with vis null (no VIN). */
  vis = new Map<string, string>();
  /**
   * AAA_SEARCH_CONTRACT §8 (1.2): a search over the 출품 창 gets each lot's `listing_state` in its price (true, the AAA
   * the CRM is built for); false = a collector before §8, which ignores the window and leaves the state out (kit 0.12.10).
   */
  listingStates = true;
  constructor(
    public lots: LotRecord[],
    public facts: Map<string, { c: Record<string, string[]> }> = new Map(),
    public details: Map<string, VehicleDetails> = new Map(),
  ) {}

  async search(req: SearchRequest): Promise<SearchResponse> {
    this.requests.push(req);
    const q = req.chunks[0] ? decodeF32(req.chunks[0].t_block.data, 256) : null;
    const t = BLOCKS.find((b) => b.id === "T")!;
    const f = req.filters;
    const random = req.mode === "anything" && req.anything?.basis === "random";
    const rnd = prng(fnv(req.anything?.seed ?? req.origin.inquiry_id));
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
        // class mode: the class filter is the gate, so the search side applies it (on the fixture C codes)
        if (req.mode === "class" && f.scope?.classes.length && !(lotClasses(lotCodes(this.facts.get(l.lot_key), l.vector).codes) ?? []).some((k) => f.scope!.classes.includes(k))) return false;
        return true;
      })
      .map((l) => {
        // class mode: the soft C score (1 without soft values); a random draw: a seeded order; else cos T
        if (!q) return { l, s: random ? rnd() : partialC(req.c_block, { c: this.facts.get(l.lot_key)?.c ?? null }) ?? 1 };
        let dot = 0;
        for (let i = 0; i < 256; i++) dot += q[i]! * l.vector![t.offset + i]!;
        return { l, s: dot };
      })
      .sort((a, b) => b.s - a.s || a.l.lot_key.localeCompare(b.l.lot_key))
      .slice(0, req.params.k);
    return SearchResponse.parse({
      request_id: req.request_id,
      release_id: req.release_id,
      codebook: AAA_BASELINE.codebook,
      encoder_version: this.encoderVersion,
      warnings: [],
      observed: { embedder_fingerprint_match: true, codebook_version_match: true, encoder_version_match: this.encoderVersion === AAA_BASELINE.encoder_version },
      weights: { profile: "buyer_text", source: "prior", values: { T: 1, C: 0, V: 0, N: 0, O: 0, S: 0 } },
      results: scored.map(({ l, s }, i) => {
        const details = this.details.get(l.lot_key) ?? listingDetails(l.listing);
        const c = this.facts.get(l.lot_key)?.c ?? null;
        return {
          rank: i + 1,
          lot_key: l.lot_key,
          vis: this.vis.get(l.lot_key) ?? null,
          score: s,
          block_cos: q ? { T: s } : random ? {} : { C: s },
          blocks_used: q ? ["T"] : random ? [] : ["C"],
          path: l.path,
          ladder: "all",
          matched_chunks: ["c1"],
          details,
          group: recomputeGroup(groupInputFromDetails(details, c)),
          ...(c && (req.mode === "class" || f.scope?.classes?.length) ? { c_profile: cProfile(c) } : {}),
          checks: {},
          price: f.listing && this.listingStates ? { ...l.price!, listing_state: l.price!.listing_state ?? listingStateOf(l.price!) } : l.price,
        };
      }),
      diagnostics: { candidates: scored.length },
    });
  }
}

/** Details of a lot that has only an X5 listing (fixture lots made outside worldOf). */
function listingDetails(l: LotRecord["listing"]): VehicleDetails {
  return {
    maker: l.maker,
    name: { family: l.model, gen: l.generation ?? null, trim: l.trim ?? null },
    first_registration: null,
    year: l.year,
    km: l.mileage_km,
    color: { raw: null, group4: null },
    fuel: { code: l.fuel ? FUEL_CODE[l.fuel] ?? l.fuel : null, label: l.fuel },
    cc: null,
    transmission: { code: null, label: null },
    seats: null,
    seats_source: null,
  };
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
  const details = new Map(vehicles.map((v) => [v.vehicle_id, fixtureDetails(v)] as const));
  return { vehicles, lots, embedder, lotSource: new InMemoryLotSource(lots), search: new InMemorySearchClient(lots, facts, details) };
}
