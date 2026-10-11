/**
 * X2 / X3 / X4 contracts of schema version 2 (AAA_SEARCH_CONTRACT §2-§3): search modes, the user's 4.2 keys as the only returned
 * vehicle information, group info, and the exported JSON schemas without the removed lot facts.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AAA_BASELINE,
  AgentConfig,
  DispatchMessage,
  GroupInfo,
  Inquiry,
  MqEnvelope,
  normalizeVis,
  SearchRequest,
  SearchResponse,
  SearchResult,
  Vehicle,
  VehicleDetails,
  VIS_RE,
} from "@crm/contracts";
import * as contracts from "@crm/contracts";
import { describe, expect, it } from "vitest";

const SCHEMAS = fileURLToPath(new URL("../../contracts/schemas/", import.meta.url));

const chunk = { chunk_id: "c1", header: { source: "inquiry", date: "2026-10-11", section: "body", vin11: null, lang: "ko", lang_src: "ko", translated: false }, tokens: 1, t_block: { dim: 256, dtype: "float32", encoding: "f32le-base64", data: "AAAA" } };
const base = {
  request_id: "r1",
  release_id: AAA_BASELINE.release_id,
  codebook: AAA_BASELINE.codebook,
  embedder: { model: "m", runtime: "r", prefix: "query: ", projection: "mrl256-l2", fingerprint: "sha256:x" },
  origin: { system: "crm-agent", customer_id: "C1", inquiry_id: "Q1", channel: "whatsapp" },
  deadline: { lane: "interactive", expires_at: "2026-10-11T00:00:00Z" },
  filters: {},
  params: {},
  return: { path: true, block_scores: true, comparables: false },
};
const details: VehicleDetails = {
  maker: "기아",
  name: { family: "쏘렌토", gen: "MQ4", trim: "시그니처" },
  first_registration: "2021-03",
  year: 2021,
  km: 52_000,
  color: { raw: "스노우 화이트 펄", group4: "CG_WHITE" },
  fuel: { code: "FU_DSL", label: "디젤" },
  cc: 2151,
  transmission: { code: "TR_AT", label: "자동" },
  seats: 7,
  seats_source: "spec",
};
const price = { status: "거래 가격 없음", result: null, won_by_us: null, hammer_manwon: null, hope_manwon: null, transaction_manwon: null, transaction_kind: null, start_price_manwon: 3000, estimate_manwon: 3100 };
const result = {
  rank: 1,
  lot_key: "kcar|R1|172|B|2001",
  score: 0.8,
  block_cos: { T: 0.8 },
  blocks_used: ["T"],
  path: { w: "w", d: "d", i: "i", c: "c", o: "o" },
  ladder: "I",
  matched_chunks: ["c1"],
  details,
  group: { node: { key: "기아|쏘렌토|MQ4|디젤|A/T", label: "쏘렌토 › MQ4 · 디젤 A/T" }, sub: { key: "drive=4WD&seats=7인승&cc=2.2", label: "4WD", values: { drive: "4WD", seats: "7인승", cc: "2.2" } }, clusters: [{ id: 3, name: "made-up" }], source: "aaa" },
  checks: {},
  price,
};

describe("X2 SearchRequest (schema version 2)", () => {
  it("accepts each search mode with its own inputs and rejects a mode without them", () => {
    const ok = (o: Record<string, unknown>) => SearchRequest.safeParse({ ...base, ...o }).success;
    expect(ok({ chunks: [chunk], blocks_present: ["T"] })).toBe(true); // mode model by default
    expect(SearchRequest.parse({ ...base, chunks: [chunk] }).mode).toBe("model");
    expect(ok({ mode: "model", chunks: [] })).toBe(false);
    expect(ok({ mode: "spec", chunks: [chunk], spec: { maker: "기아", name: "쏘렌토", year: 2021 }, n_block: { values: { year: 2021, km: 50_000 } } })).toBe(true);
    expect(ok({ mode: "spec", chunks: [], spec: { maker: "기아" } })).toBe(false);
    expect(ok({ mode: "spec", chunks: [chunk] })).toBe(false); // needs the spec
    expect(ok({ mode: "class", blocks_present: [], filters: { scope: { classes: ["light"] } } })).toBe(true);
    expect(ok({ mode: "class", chunks: [chunk] })).toBe(false); // class mode has no T
    expect(ok({ mode: "anything", anything: { basis: "preference" }, chunks: [chunk] })).toBe(true);
    expect(ok({ mode: "anything", anything: { basis: "random", seed: "Q1" } })).toBe(true);
    expect(ok({ mode: "anything", anything: { basis: "random" }, chunks: [chunk] })).toBe(false);
    expect(ok({ mode: "anything", chunks: [chunk] })).toBe(false);
    expect(ok({ mode: "nearest", chunks: [chunk] })).toBe(false);
    expect(ok({ chunks: [chunk], n_block: { values: { colour: 1 } } })).toBe(false); // raw N values of the five fields only
  });

  it("carries the 4.2 keys: generations in the scope, the user's accident keys, process_trace", () => {
    const req = SearchRequest.parse({
      ...base,
      chunks: [chunk],
      filters: {
        scope: { families: ["sorento"], generations: [{ family: "sorento", stems: ["기아|쏘렌토|더 뉴쏘렌토(MQ4)"], codes: ["MQ4"], years: [2020, null], term: "쏘렌토 MQ4" }] },
        accident: { policy: "paint_max", n: 2, op: "lt", strict: true },
        seats: { values: [7] },
      },
      return: { ...base.return, process_trace: true },
    });
    expect(req.filters.scope!.generations[0]).toEqual({ family: "sorento", stems: ["기아|쏘렌토|더 뉴쏘렌토(MQ4)"], codes: ["MQ4"], years: [2020, null], term: "쏘렌토 MQ4", ambiguous: false });
    expect(req.filters.accident).toEqual({ policy: "paint_max", n: 2, op: "lt", strict: true, on_unknown: "review" });
    expect(SearchRequest.parse({ ...base, chunks: [chunk], filters: { scope: { families: ["sorento"] } } }).filters.scope!.generations).toEqual([]);
    for (const policy of ["no_judgment", "frame_accident", "frame_clean", "any"]) expect(SearchRequest.safeParse({ ...base, chunks: [chunk], filters: { accident: { policy } } }).success, policy).toBe(true);
    for (const policy of ["no_accident", "no_paint", "legal_no_accident", "panels_max", "exchange_max"]) expect(SearchRequest.safeParse({ ...base, chunks: [chunk], filters: { accident: { policy, n: 1 } } }).success, policy).toBe(false);
    // the frame-paint switch is gone (Q31: 도장 is never a 골격 사고); an older sender's key is dropped, never refused
    expect(SearchRequest.parse({ ...base, chunks: [chunk], filters: { accident: { policy: "frame_clean", frame_counts_paint: false } } }).filters.accident).toEqual({ policy: "frame_clean", on_unknown: "review" });
    expect(AgentConfig.parse({ accident_frame_counts_paint: true })).not.toHaveProperty("accident_frame_counts_paint");
  });

  it("is schema version 2 on the wire", () => {
    const env = { message_id: "m", correlation_id: "c", type: "search.text.request.v1", content_type: "application/json", headers: { schema_version: "2", release_id: "r", embedder_fingerprint: "f", expires_at: "2026-10-11T00:00:00Z", payload_sha256: "x" } };
    expect(MqEnvelope.safeParse(env).success).toBe(true);
    expect(MqEnvelope.safeParse({ ...env, headers: { ...env.headers, schema_version: "1" } }).success).toBe(false);
  });
});

describe("X3 SearchResult: the 4.2 list, group info, lot_key and the internal price only", () => {
  it("requires the 9 details and the checks; group may be null (the CRM recomputes it)", () => {
    expect(SearchResult.safeParse(result).success).toBe(true);
    const { details: _d, ...noDetails } = result;
    const { checks: _c, ...noChecks } = result;
    expect(SearchResult.safeParse(noDetails).success).toBe(false);
    expect(SearchResult.safeParse(noChecks).success).toBe(false);
    expect(SearchResult.safeParse({ ...result, group: null }).success).toBe(true);
    expect(SearchResult.safeParse({ ...result, checks: { seats: "fail" } }).success).toBe(false); // FAIL lots never come back
    expect(SearchResult.safeParse({ ...result, details: { ...details, first_registration: "2021" } }).success).toBe(false);
    expect(Object.keys(details).sort()).toEqual(Object.keys(VehicleDetails.shape).sort());
  });

  it("keeps no listing, facts, flags or anything else a sender adds", () => {
    expect(Object.keys(SearchResult.shape)).not.toEqual(expect.arrayContaining(["listing"]));
    for (const k of ["listing", "facts", "flags", "filter_checks"]) expect(Object.keys(SearchResult.shape)).not.toContain(k);
    const parsed = SearchResult.parse({ ...result, listing: { auction_house: "K Car", lot_no: "2001", auction_date: "2026-10-11" }, facts: { grade: 2 }, flags: ["x"], vin: "KNA" });
    for (const k of ["listing", "facts", "flags", "vin"]) expect(parsed).not.toHaveProperty(k);
    expect(contracts).not.toHaveProperty("LotFacts");
    expect(contracts).not.toHaveProperty("AccidentFacts");
  });

  it("keeps only the C fields in c_profile (body_config included) and only codebook repair types in noted", () => {
    const parsed = SearchResult.parse({ ...result, c_profile: { body_type: ["BT_LIGHT"], body_config: ["BC_VAN"], hammer_band: ["3000-3500"], customer_group: ["VIP"] } });
    expect(parsed.c_profile).toEqual({ body_type: ["BT_LIGHT"], body_config: ["BC_VAN"] });
    expect(SearchResult.safeParse({ ...result, c_profile: { body_type: ["3000-3500"] } }).success).toBe(false); // codes only
    const judgment = { evidence: "detail", n_min: 0, n_max: 0, outer_min: 0, outer_max: 0, exch: false, frame: false, special: null, repaint_all: null, flood: null, judged: [] };
    expect(SearchResult.safeParse({ ...result, accident: { ...judgment, noted: [{ pos: "P01", part: "후드", type: "SCRATCH" }] } }).success).toBe(true);
    // Q31 / Q32: frame (the law) and the 외판 도장 count replace frame_es / frame_paint; a position may list every class it has
    const door = { pos: "P03.F.L", part: "앞도어(좌)", rank: "1", class: "EXCH" };
    expect(SearchResult.parse({ ...result, accident: { ...judgment, n_min: 1, n_max: 1, outer_min: 1, outer_max: 1, exch: true, judged: [{ ...door, classes: ["EXCH", "PAINT"] }] } }).accident!.judged[0]!.classes).toEqual(["EXCH", "PAINT"]);
    expect(SearchResult.safeParse({ ...result, accident: { ...judgment, judged: [{ ...door, classes: [] }] } }).success).toBe(false);
    const { outer_min: _min, frame: _frame, ...old } = judgment;
    expect(SearchResult.safeParse({ ...result, accident: { ...old, frame_es: false, frame_paint: false } }).success).toBe(false); // the old shape lacks frame and outer_min
    expect(SearchResult.safeParse({ ...result, accident: { ...judgment, noted: [{ pos: "P01", part: "후드", type: "고객 메모" }] } }).success).toBe(false);
  });

  it("names the three levels in the user's terms: node, sub with values, clusters with an optional customer label", () => {
    const g = GroupInfo.parse(result.group);
    expect(g.clusters).toEqual([{ id: 3, name: "made-up", customer_label: null }]);
    expect(GroupInfo.safeParse({ ...result.group, sub: { key: "k", label: "l", values: { colour: "x" } } }).success).toBe(false);
    expect(GroupInfo.parse({ node: result.group.node, sub: null, source: "crm-recompute" }).clusters).toEqual([]);
  });

  it("reports the stages of process 4.1 in the diagnostics next to free-form keys", () => {
    const res = SearchResponse.parse({
      request_id: "r1",
      release_id: "rel",
      codebook: AAA_BASELINE.codebook,
      encoder_version: "enc-2.1.0",
      observed: { embedder_fingerprint_match: true, codebook_version_match: true, encoder_version_match: true },
      weights: { profile: "search", source: "prior", values: { T: 1, C: 0, V: 0, N: 0, O: 0, S: 0 } },
      results: [result],
      diagnostics: { engine: "x", process: { mode: "model", chain: "G", stage1: [{ layer: "W", node: "G:기아", cos: 0.5, n: 3 }], stage2: [], ladder: "I", candidates: 3 } },
    });
    expect(res.diagnostics).toMatchObject({ engine: "x", process: { chain: "G", ladder: "I" } });
    expect(() => SearchResponse.parse({ ...res, diagnostics: { process: { mode: "model" } } })).toThrow();
  });
});

describe("X4, domain and the exported schemas", () => {
  it("sends the customer the 9 details and group labels - no auction house, lot number or date", () => {
    const item = { lot_key: result.lot_key, vis: null, details, group: { node_label: "쏘렌토 › MQ4 · 디젤 A/T", sub_label: "4WD", cluster_label: null }, offer_price: 38_500_000, currency: "KRW" };
    const msg = DispatchMessage.parse({ dispatch_id: "D1", inquiry_id: "Q1", channel: "whatsapp", recipient_ids: ["C1"], subject: "s", body: "b", items: [item] });
    expect(msg.items[0]).toEqual(item);
    expect(DispatchMessage.safeParse({ ...msg, items: [{ lot_key: "k", listing: {}, offer_price: 1, currency: "KRW" }] }).success).toBe(false);
  });

  it("keeps the new Vehicle and Inquiry fields optional, so stored records and parser goldens parse unchanged", () => {
    const v = Vehicle.parse({ vehicle_id: "V1", make: "kia", model: "sorento", year: 2021, mileage_km: 1, price: 1 });
    for (const k of ["first_registration", "seats", "generation", "group"]) expect(v).not.toHaveProperty(k);
    const q = Inquiry.parse({ inquiry_id: "Q1", customer_id: "C1", created_at: "2026-10-11T00:00:00Z" });
    for (const k of ["generations", "generation_pref", "intent", "displacement_cc", "first_registration", "spec", "tiers"]) expect(q).not.toHaveProperty(k);
    expect(Vehicle.parse({ ...v, group: { node_key: "a|b|c|d|e", node_label: "b › c", sub_key: null, sub_label: null, source: "crm-recompute" } }).group!.cluster_ids).toEqual([]);
  });

  it("exports JSON schemas without the removed lot facts", () => {
    expect(existsSync(`${SCHEMAS}LotFacts.schema.json`) || existsSync(`${SCHEMAS}AccidentFacts.schema.json`)).toBe(false);
    for (const name of ["VehicleDetails", "GroupInfo", "AccidentJudgment", "SearchMode", "SpecQuery", "GenerationScope", "ProcessTrace", "AccidentKey"]) expect(existsSync(`${SCHEMAS}${name}.schema.json`), name).toBe(true);
    const sr = JSON.parse(readFileSync(`${SCHEMAS}SearchResult.schema.json`, "utf8")) as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(sr.properties)).toEqual(expect.arrayContaining(["details", "group", "checks", "price", "lot_key"]));
    for (const k of ["listing", "facts", "flags", "filter_checks"]) expect(sr.properties).not.toHaveProperty(k);
    expect(sr.required).toEqual(expect.arrayContaining(["details", "group", "checks"]));
  });
});

describe("VIS - the vehicle identifier (PRD §3 D15, Q34)", () => {
  it("is VIN positions 10-17: 8 upper-case characters of the VIN alphabet, no I, O or Q", () => {
    for (const ok of ["NA123456", "R5123456", "12345678", "PZ000001"]) expect(VIS_RE.test(ok), ok).toBe(true);
    for (const bad of ["NA12345", "NA1234567", "na123456", "NI123456", "NO123456", "NQ123456", "12가3456", "NA-12345"]) expect(VIS_RE.test(bad), bad).toBe(false);
    // typed in: spaces and hyphens dropped, upper-cased, a whole VIN gives its positions 10-17; anything else is none
    expect(normalizeVis(" na 123-456 ")).toBe("NA123456");
    expect(normalizeVis("KNAPC81BDNA123456")).toBe("NA123456");
    for (const bad of ["12가3456", "NO123456", "", null, 12345678]) expect(normalizeVis(bad), String(bad)).toBeNull();
  });

  it("comes on every X3 result (null = no VIN) and never as a plate number or a malformed value", () => {
    expect(SearchResult.parse(result).vis).toBeNull(); // a sender that predates it: no VIN known
    expect(SearchResult.parse({ ...result, vis: "NA123456" }).vis).toBe("NA123456");
    for (const bad of ["12가3456", "na123456", "KNAPC81BDNA123456", "NO123456"]) expect(SearchResult.safeParse({ ...result, vis: bad }).success, bad).toBe(false);
    // lot_key stays the internal listing reference beside it
    expect(SearchResult.parse({ ...result, vis: "NA123456" }).lot_key).toBe(result.lot_key);
  });

  it("is optional on stored vehicles and nullable on X4 items", () => {
    const old = Vehicle.parse({ vehicle_id: "V1", make: "kia", model: "sorento", year: 2021, mileage_km: 1, price: 1 });
    expect(old).not.toHaveProperty("vis");
    expect(Vehicle.parse({ ...old, vis: null }).vis).toBeNull();
    expect(Vehicle.parse({ ...old, vis: "NA123456" }).vis).toBe("NA123456");
    expect(Vehicle.safeParse({ ...old, vis: "12가3456" }).success).toBe(false);
    const item = { lot_key: "k", details, group: { node_label: "n", sub_label: null, cluster_label: null }, offer_price: 1, currency: "KRW" };
    const msg = DispatchMessage.parse({ dispatch_id: "D1", inquiry_id: null, channel: "whatsapp", recipient_ids: ["C1"], subject: "s", body: "b", items: [item, { ...item, vis: "NA123456" }] });
    expect(msg.items.map((i) => i.vis)).toEqual([null, "NA123456"]);
  });

  it("is in the exported X3 schema with its pattern", () => {
    const sr = JSON.parse(readFileSync(`${SCHEMAS}SearchResult.schema.json`, "utf8")) as { properties: Record<string, { anyOf?: Array<{ pattern?: string }> }> };
    expect(sr.properties.vis?.anyOf?.[0]?.pattern).toBe(VIS_RE.source);
  });
});
