import { readFileSync } from "node:fs";
import { AgentConfig, Customer, FeedbackEvent, Inquiry, Purchase, scoreThresholdFor, TRIAL_STANDIN_FINGERPRINT } from "@crm/contracts";
import { blockCos, blockwiseMean, C_FIELDS, decodeCCodes, presentBlocks, referenceScore, tOnly, WEIGHT_PROFILES } from "@crm/encoding";
import { describe, expect, it } from "vitest";
import {
  applyFeedback,
  buildProfiles,
  buildVehicleClusters,
  canonicalModels,
  chooseK,
  clusterProfiles,
  CUSTOMER_BLOCK_DIM,
  customerBlock,
  detectLanguage,
  emptyState,
  excludeCodes,
  fitClusters,
  kmeans,
  lotClasses,
  lotCodes,
  matchClusters,
  modelScope,
  needsRecluster,
  prng,
  queryText,
  target,
  uncheckedTerms,
  type CustomerProfile,
  type SearchClient,
  type TargetingContext,
} from "../src/v6/index.js";
import { RuleBasedInquiryParser } from "../src/parser/index.js";
import { FIXTURE_RELEASE, fixtureLot, fixtureWorld, loadSampleVehicles, syntheticVehicle, worldOf } from "./helpers/v6-fixtures.js";

const NOW = "2026-10-10T09:00:00Z";
const sample = <T>(file: string, parse: (x: unknown) => T): T[] => {
  const text = readFileSync(new URL(`../../../data/sample/${file}`, import.meta.url), "utf8");
  const rows = file.endsWith(".jsonl") ? text.split("\n").filter(Boolean).map((l) => JSON.parse(l)) : (JSON.parse(text) as unknown[]);
  return rows.map(parse);
};
const customers = sample("customers.json", (x) => Customer.parse(x));
const inquiries = sample("inquiries.json", (x) => Inquiry.parse(x));
const purchases = sample("purchases.json", (x) => Purchase.parse(x));
const feedback = sample("feedback.jsonl", (x) => FeedbackEvent.parse(x));
const cfg = AgentConfig.parse({});

async function profilesFor() {
  const w = fixtureWorld();
  const ts = await w.embedder.embedQueries(inquiries.map(queryText));
  const profiles = buildProfiles(
    { customers, inquiries, purchases, feedback, lots: new Map(w.lots.map((l) => [l.lot_key, l])), inquiryT: new Map(inquiries.map((q, i) => [q.inquiry_id, ts[i]!])), releaseId: FIXTURE_RELEASE.release_id, now: NOW },
    cfg,
  );
  return { w, profiles };
}

describe("spherical k-means", () => {
  const blob = (cx: number, cy: number, n: number, rand: () => number) => Array.from({ length: n }, () => Float64Array.from([cx + (rand() - 0.5) * 0.1, cy + (rand() - 0.5) * 0.1, 0.05]));
  it("is reproducible with a seed and separates clear groups", () => {
    const r = prng(7);
    const rows = [...blob(1, 0, 10, r), ...blob(0, 1, 10, r), ...blob(-1, 0, 10, r)];
    const a = kmeans(rows, 3, { seed: 1 });
    const b = kmeans(rows, 3, { seed: 1 });
    expect(a.labels).toEqual(b.labels);
    expect(new Set(a.labels.slice(0, 10)).size).toBe(1);
    expect(new Set([a.labels[0], a.labels[10], a.labels[20]]).size).toBe(3);
    expect(chooseK(rows, 2, 6, { seed: 1 }).k).toBe(3);
    expect(fitClusters(rows, null, { seed: 1 }).silhouette).toBeGreaterThan(0.8);
  });
});

describe("block-wise mean (v6 layout)", () => {
  it("keeps blocks apart and leaves absent blocks absent", () => {
    const lot = fixtureLot(loadSampleVehicles()[0]!).vector!;
    const q = tOnly(Float32Array.from({ length: 256 }, (_, i) => (i === 3 ? 1 : 0)));
    const m = blockwiseMean([lot, q], [1, 1]);
    expect(presentBlocks(m)).toEqual(["V", "C", "O", "T", "N"]);
    expect(blockCos(m, lot, "V")).toBeCloseTo(1, 6); // only the lot has V
    expect(blockCos(m, q, "T")).toBeGreaterThan(0); // T mixes both
  });
});

describe("METHOD 1 - profiling on v6 inputs", () => {
  it("builds release-tagged preferences from inquiry T, purchased and reacted lots", async () => {
    const { profiles } = await profilesFor();
    expect(profiles.size).toBe(customers.length);
    const c1 = profiles.get("C001")!;
    expect(c1.release_id).toBe("vr-6.0.0-e1");
    expect(c1.has_history).toBe(true);
    expect(c1.n_inputs).toBeGreaterThan(1);
    expect(presentBlocks(c1.preference!)).toContain("T");
    expect(presentBlocks(c1.preference!)).toContain("V"); // from purchased lots
    expect(c1.block).toHaveLength(CUSTOMER_BLOCK_DIM);
    expect(c1.top_makes.length).toBeGreaterThan(0);
  });

  it("keeps the cb1 customer block size when the parser learns new destinations", () => {
    expect(CUSTOMER_BLOCK_DIM).toBe(28 + 5 + 5 + 4 + 4); // country · channel · language · tier · budget band and RFM
    const block = (country: string) => customerBlock({ country, channel: null, language: null, tier: null, avg_budget: null, recency_score: 0, frequency_score: 0, monetary_score: 0 }).slice(0, 28);
    expect(block("SA")).toEqual(block("other")); // a destination added after cb1 is "other"
    expect(block("KZ")).not.toEqual(block("other"));
  });

  it("clusters customers on weighted preference ⊕ customer block", async () => {
    const { profiles } = await profilesFor();
    const { clusters } = clusterProfiles(profiles, cfg);
    expect(clusters.length).toBeGreaterThanOrEqual(2);
    const members = clusters.flatMap((c) => c.member_ids);
    expect(new Set(members).size).toBe(members.length);
    expect(members.length).toBe([...profiles.values()].filter((p) => p.has_history).length);
    for (const c of clusters) {
      expect(c.label).toMatch(/value|entry/);
      expect(c.centroid).toHaveLength(576);
      for (const id of c.member_ids) expect(profiles.get(id)!.cluster_id).toBe(c.cluster_id);
    }
  });
});

describe("vehicle clusters = v6 D nodes and METHOD 2", () => {
  it("groups lots by D node with stable ids and matches customer clusters to them", async () => {
    const { w, profiles } = await profilesFor();
    const vcs = buildVehicleClusters(w.lots, cfg);
    expect(vcs.every((v) => v.node_id.startsWith("D:"))).toBe(true);
    const tucson = vcs.find((v) => v.node_id === "D:hyundai/tucson")!;
    expect(tucson.label).toBe("hyundai tucson");
    expect(tucson.summary.size).toBe(6);
    expect(tucson.summary.offerable).toBe(6);
    const { clusters } = clusterProfiles(profiles, cfg);
    const plain = matchClusters(clusters, vcs, {}, NOW, cfg);
    const cc = clusters[0]!.cluster_id;
    const worst = plain.top_nodes[cc]!.at(-1)!;
    const learned = matchClusters(clusters, vcs, { [`${cc}:${worst}`]: 1 }, NOW, { affinity_lambda: 5 });
    expect(learned.top_nodes[cc]![0]).toBe(worst);
  });
});

describe("METHOD 3 - targeting through X2/X3", () => {
  async function ctxFor(over: Partial<TargetingContext> = {}) {
    const { w, profiles } = await profilesFor();
    const { clusters } = clusterProfiles(profiles, cfg);
    const ctx: TargetingContext = {
      customers: new Map(customers.map((c) => [c.customer_id, c])),
      profiles,
      customerClusters: clusters,
      affinity: {},
      lotBoost: {},
      lastInbound: new Map(customers.map((c) => [c.customer_id, "2026-10-10T08:00:00Z"])),
      ...over,
    };
    return { w, ctx, profiles };
  }
  const inquiry = (o: Partial<Inquiry>) => Inquiry.parse({ inquiry_id: "QX", customer_id: "C002", created_at: "2026-10-10T08:30:00Z", ...o });

  it("sends T with applied-price filters, checks the offer price and dispatches per channel", async () => {
    const { w, ctx } = await ctxFor();
    const q = inquiry({ text: "Kia Sportage diesel 2018 이상 budget 2500만원", makes: ["kia"], models: ["sportage"], fuels: ["diesel"], year_min: 2018, budget_max: 25_000_000 });
    const r = await target(q, ctx, { search: w.search, embedder: w.embedder, lots: w.lotSource }, NOW, cfg);
    const req = w.search.requests[0]!;
    expect(req.release_id).toBe("vr-6.0.0-e1");
    expect(req.profile).toBe("buyer_text");
    expect(req.blocks_present).toEqual(["T"]);
    expect(req.filters.applied_price_max_manwon).toBeCloseTo((25_000_000 * 1.1) / 1.25 / 10_000, 6);
    expect(req.filters.year_min).toBe(2017);
    expect(r.lots.length).toBeGreaterThan(0);
    for (const l of r.lots) {
      expect(l.offer_price).toBeLessThanOrEqual(25_000_000 * 1.1);
      expect(l.label).toMatch(/kia/);
    }
    expect(r.warnings).toEqual([]);
    expect(r.dispatches).toHaveLength(1);
    expect(r.dispatches[0]!.channel).toBe("whatsapp");
    expect(r.dispatches[0]!.recipient_ids[0]).toBe("C002");
    expect(r.dispatches[0]!.body).not.toMatch(/hammer|start price|낙찰가|시작가/);
    // e-mail customers have no registered channel adapter (Q20.2) -> sales queue
    expect(r.queued_for_sales.every((x) => x.reason === "CHANNEL_NOT_REGISTERED" || x.reason === "OUTSIDE_WINDOW")).toBe(true);
  });

  it("plans dispatches waiting for approval, per recipient and quote currency", async () => {
    const { w, ctx } = await ctxFor();
    const usd = await target(inquiry({ text: "Kia Sorento 2019 budget $30000", makes: ["kia"], models: ["sorento"], budget_max: 30_000, currency: "USD" }), ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
    expect(usd.dispatches.length).toBeGreaterThan(0);
    expect(usd.dispatches.every((d) => d.status === "pending_approval")).toBe(true);
    const own = usd.dispatches.find((d) => d.recipient_ids.includes("C002"))!;
    expect(own.currency).toBe("USD");
    expect(own.body).toMatch(/price \$[\d,]+0 \(₩[\d,]+만\)/); // USD rounded up to 10, KRW base beside it
    const krw = await target(inquiry({ text: "Kia Sorento 2019", makes: ["kia"], models: ["sorento"] }), ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
    expect(krw.dispatches.find((d) => d.recipient_ids.includes("C002"))!.currency).toBe("KRW");
    expect(krw.dispatches.flatMap((d) => d.body.match(/\$/g) ?? [])).toEqual([]);
  });

  it("queues customers outside the 24h window and hands other languages to sales", async () => {
    const { w, ctx } = await ctxFor({ lastInbound: new Map([["C002", "2026-10-01T00:00:00Z"]]) });
    // an inquiry from 2026-10-08 targeted on 10-10: its customer last wrote more than 24 h ago
    const r = await target(inquiry({ text: "Kia Sportage 2019", makes: ["kia"], created_at: "2026-10-08T00:00:00Z" }), ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
    expect(r.dispatches).toEqual([]);
    expect(r.queued_for_sales).toContainEqual({ customer_id: "C002", reason: "OUTSIDE_WINDOW" });
    // the inquiry itself is an inbound message: a fresh one opens the window even when stored ones are old
    const fresh = await target(inquiry({ text: "Kia Sportage 2019", makes: ["kia"] }), ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
    expect(fresh.queued_for_sales).not.toContainEqual({ customer_id: "C002", reason: "OUTSIDE_WINDOW" });
    expect(fresh.dispatches.flatMap((d) => d.recipient_ids)).toContain("C002");
    expect(detectLanguage("Нужен Sorento дизель 2019+")).toBe("ru");
    expect(detectLanguage("Kia 2019-2021 ٢٥٠٠만원 150٬000 km")).not.toBe("ar"); // digits are not language
    const ru = await target(inquiry({ text: "Нужен Sportage дизель 2019, бюджет $15000" }), ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
    expect(ru.handoff).toBe("LANGUAGE");
    expect(ru.dispatches).toEqual([]);
  });

  it("warns on a different encoder version and never offers hammered lots without the own-win flag", async () => {
    const { w, ctx } = await ctxFor();
    w.search.encoderVersion = "enc-2.2.0";
    const hammered = w.lots.find((l) => l.listing.maker === "kia" && l.listing.model === "sportage")!;
    hammered.price = { ...hammered.price!, status: "낙찰가", result: "낙찰", won_by_us: null, hammer_manwon: 1500 };
    const r = await target(inquiry({ text: "kia sportage", makes: ["kia"], models: ["sportage"] }), ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
    expect(r.warnings.map((x) => x.code)).toContain("ENCODER_VERSION_DIFF");
    expect(r.excluded).toContainEqual({ lot_key: hammered.lot_key, reason: "WON_BY_US_UNKNOWN" });
    expect(r.lots.map((l) => l.lot_key)).not.toContain(hammered.lot_key);
  });

  it("reranks with the customer preference, learned affinity and feedback boosts", async () => {
    const { w, ctx } = await ctxFor();
    const q = inquiry({ text: "SUV diesel", fuels: ["diesel"] });
    const base = await target(q, ctx, { search: w.search, embedder: w.embedder, lots: w.lotSource }, NOW, cfg);
    const last = base.lots.at(-1)!;
    const boosted = await target(q, { ...ctx, lotBoost: { [last.lot_key]: 0.5 } }, { search: w.search, embedder: w.embedder, lots: w.lotSource }, NOW, cfg);
    expect(boosted.lots[0]!.lot_key).toBe(last.lot_key);
    expect(boosted.lots[0]!.reasons.join(" ")).toMatch(/feedback boost \+0\.50/);
    expect(base.lots.some((l) => l.profile_similarity !== 0)).toBe(true);
  });

  describe("requested model as a hard constraint", () => {
    // made-up lots: 3 Tucson and 10 Sorento inside a 2500만원 budget, 2 Avante, no Bongo
    const vehicles = [
      ...[1, 2, 3].map((i) => syntheticVehicle(`VT00${i}`, "hyundai", "tucson", 2020, 60_000 + i * 1_000, 16_000_000 + i * 100_000)),
      ...Array.from({ length: 10 }, (_, i) => syntheticVehicle(`VS0${String(i).padStart(2, "0")}`, "kia", "sorento", 2020, 50_000 + i * 1_000, 15_000_000 + i * 100_000)),
      ...[1, 2].map((i) => syntheticVehicle(`VA00${i}`, "hyundai", "avante", 2019, 40_000, 11_000_000 + i * 100_000, "gasoline")),
    ];
    const runAll = async (o: Partial<Inquiry>, cfgIn: Partial<AgentConfig> = cfg) => {
      const { ctx } = await ctxFor();
      const w = worldOf(vehicles);
      return { r: await target(inquiry(o), ctx, { search: w.search, embedder: w.embedder }, NOW, cfgIn), w };
    };
    const run = async (o: Partial<Inquiry>, cfgIn: Partial<AgentConfig> = cfg) => (await runAll(o, cfgIn)).r;
    const modelOf = (key: string) => vehicles.find((v) => v.vehicle_id === key)!.model;

    it("resolves inquiry models to the canonical names lots get", () => {
      expect(canonicalModels(["Elantra", "Sorento MQ4", "galloper", " ", "아반떼"])).toEqual({ names: ["avante", "sorento"], unknown: ["galloper"] });
      expect(canonicalModels([])).toEqual({ names: [], unknown: [] });
    });

    it("keeps only lots of the requested model and returns fewer picks instead of padding", async () => {
      const { r, w } = await runAll({ text: "Tucson diesel 2019 or newer, budget 2500만원", models: ["tucson"], fuels: ["diesel"], year_min: 2019, budget_max: 25_000_000 });
      expect(w.search.requests[0]!.filters.scope).toEqual({ families: ["tucson"], makers: [], classes: [], on_unknown: "exclude" });
      expect(r.relaxed).toBe(false);
      expect(r.lots).toHaveLength(3);
      expect(r.lots.map((l) => modelOf(l.lot_key))).toEqual(["tucson", "tucson", "tucson"]);
      for (const l of r.lots) expect(l.reasons).toContain("model match tucson");
      // the stand-in search ignores filters.scope: the CRM's own check keeps the other models out
      for (const v of vehicles.filter((x) => x.model === "sorento")) expect(r.excluded).toContainEqual({ lot_key: v.vehicle_id, reason: "MODEL_SCOPE" });
      expect(r.dispatches.length).toBeGreaterThan(0);
      for (const d of r.dispatches) expect(d.lot_keys).toEqual(r.lots.map((l) => l.lot_key));
    });

    it("never offers another model: nothing in scope means no picks, nothing relaxed in, and sales is told (R4, FR-6.4)", async () => {
      const r = await run({ text: "Kia Bongo 2019 budget 2500만원", makes: ["kia"], models: ["bongo"], year_min: 2019, budget_max: 25_000_000 });
      expect(r.relaxed).toBe(false);
      expect(r.lots).toEqual([]);
      expect(r.dispatches).toEqual([]);
      expect(r.queued_for_sales).toEqual([{ customer_id: "C002", reason: "NO_RESULTS" }]);
      expect(r.excluded.length).toBeGreaterThan(0);
      expect(new Set(r.excluded.map((x) => x.reason))).toEqual(new Set(["MODEL_SCOPE"]));
      expect(r.threshold.top).toBeNull();
    });

    it("matches export names from the structured parser on the canonical name", async () => {
      const r = await run({ text: "Hyundai Elantra 2019", models: ["Elantra"] });
      expect(r.relaxed).toBe(false);
      expect(r.lots.map((l) => modelOf(l.lot_key))).toEqual(["avante", "avante"]);
      for (const l of r.lots) expect(l.reasons).toContain("model match avante");
    });

    it("never turns a sender's name into a requested model", async () => {
      for (const sign of ["", " Regards, Pedro Torres", " Thanks, Ray", " Best regards, Grace"]) {
        const q = new RuleBasedInquiryParser().parse(`Hyundai SUV 2020 diesel wanted, budget 2500만원.${sign}`, "C002", { now: NOW });
        expect(q.models, sign).toEqual([]);
        const r = await run(q);
        expect(r.relaxed, sign).toBe(false);
        expect(r.lots.map((l) => modelOf(l.lot_key)), sign).toEqual(["tucson", "tucson", "tucson"]);
        expect(r.dispatches.length, sign).toBeGreaterThan(0);
      }
    });

    it("hands a model name no alias resolves to sales as MODEL_UNRESOLVED: no picks, no dispatch", async () => {
      for (const models of [["galloper"], ["tucson", "galloper"]]) {
        const r = await run({ text: "Hyundai Galloper or Tucson 2019", models });
        expect(r.scope.unresolved, models.join()).toEqual(["galloper"]);
        expect(r.lots).toEqual([]);
        expect(r.relaxed).toBe(false);
        expect(r.dispatches).toEqual([]);
        expect(r.queued_for_sales).toEqual([{ customer_id: "C002", reason: "MODEL_UNRESOLVED" }]);
        expect(r.excluded.length).toBeGreaterThan(0);
        expect(r.excluded.every((x) => x.reason === "MODEL_UNRESOLVED")).toBe(true);
      }
      // makes and body types the alias tables do not know are unresolved too, never dropped
      expect(modelScope(inquiry({ makes: ["Haval", "Hyundai"], body_types: ["wagon", "SUV"] }))).toMatchObject({ makers: ["hyundai"], classes: ["suv"], unresolved: ["haval", "wagon"] });
    });

    it("fills up to top_vehicles across models when no model is requested", async () => {
      // the score gate is open here (it has tests of its own): this is about the missing scope
      const open = { score_thresholds: { default: { abs: null, rel: 0 }, by_fingerprint: {} } };
      const r = await run({ text: "2019 or newer", year_min: 2019 }, open);
      expect(r.relaxed).toBe(false);
      expect(r.scope).toMatchObject({ families: [], makers: [], classes: [], unresolved: [] });
      expect(r.lots).toHaveLength(cfg.top_vehicles);
      expect(r.lots.flatMap((l) => l.reasons).filter((x) => /^model /.test(x))).toEqual([]);
      const wide = await run({ text: "2019 or newer", year_min: 2019 }, { top_vehicles: 15, ...open });
      expect(wide.lots).toHaveLength(15);
      expect(new Set(wide.lots.map((l) => modelOf(l.lot_key)))).toEqual(new Set(["tucson", "sorento", "avante"]));
    });
  });

  describe("requirements the X3 Listing cannot show", () => {
    // made-up lots: 3 Tucson, 3 Sorento, 2 Starex; no Porter
    const vehicles = [
      ...[1, 2, 3].map((i) => syntheticVehicle(`VT00${i}`, "hyundai", "tucson", 2020, 60_000 + i * 1_000, 16_000_000 + i * 100_000)),
      ...[1, 2, 3].map((i) => syntheticVehicle(`VS00${i}`, "kia", "sorento", 2020, 50_000 + i * 1_000, 15_000_000 + i * 100_000)),
      ...[1, 2].map((i) => syntheticVehicle(`VR00${i}`, "hyundai", "starex", 2019, 90_000, 14_000_000 + i * 100_000)),
    ];
    const run = async (o: Partial<Inquiry>) => {
      const { ctx } = await ctxFor();
      const w = worldOf(vehicles);
      const r = await target(inquiry(o), ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
      return { r, filters: w.search.requests[0]!.filters };
    };
    const TRANS_NOTE = "transmission filtered by X2, not checked by the CRM";

    it("sends one requested transmission as X2 exclude_codes and says the CRM does not check it", async () => {
      const manual = await run({ text: "Hyundai Tucson manual 2020", models: ["tucson"], transmissions: ["manual"] });
      expect(manual.filters.exclude_codes.transmission).toContain("TR_AT");
      expect(manual.filters.exclude_codes.transmission).not.toContain("TR_MT");
      expect(manual.r.lots.length).toBeGreaterThan(0);
      for (const l of manual.r.lots) expect(l.reasons).toContain(TRANS_NOTE);
      const auto = await run({ text: "Hyundai Tucson automatic 2020", models: ["tucson"], transmissions: ["auto"] });
      expect(auto.filters.exclude_codes).toEqual({ transmission: ["TR_MT"] });
      expect(excludeCodes(inquiry({ transmissions: ["Automatic"] }))).toEqual({ transmission: ["TR_MT"] });
      for (const transmissions of [["auto", "manual"], []]) {
        const any = await run({ text: "Hyundai Tucson 2020", models: ["tucson"], transmissions });
        expect(any.filters.exclude_codes).toEqual({});
        expect(any.r.lots.flatMap((l) => l.reasons)).not.toContain(TRANS_NOTE);
      }
    });

    it("flags seats, cab, drive and 무사고 on every pick and sends 무사고 as a buyer preference", async () => {
      const seats = await run({ text: "그랜드 스타렉스 15인승 2019년식", models: ["starex"], year_min: 2019, year_max: 2019 });
      expect(seats.r.relaxed).toBe(false);
      expect(seats.r.lots.length).toBeGreaterThan(0);
      for (const l of seats.r.lots) expect(l.reasons).toContain("not checked: 15 seats");
      // no Porter lot: nothing in scope, nothing relaxed in from other models, sales is told (FR-6.4)
      const cab = await run({ text: "Hyundai Porter 2 double cab 4WD diesel 2019-2021", models: ["porter"], year_min: 2019, year_max: 2021 });
      expect(cab.r.relaxed).toBe(false);
      expect(cab.r.lots).toEqual([]);
      expect(cab.r.queued_for_sales).toEqual([{ customer_id: "C002", reason: "NO_RESULTS" }]);
      const clean = await run({ text: "쏘렌토 무사고 2020", models: ["sorento"], year_min: 2020, year_max: 2020 });
      expect(clean.filters.buyer_preferences).toEqual(["사고 이력 없음"]);
      expect(clean.r.lots.length).toBeGreaterThan(0);
      for (const l of clean.r.lots) expect(l.reasons).toContain("not checked: accident-free");
      const plain = await run({ text: "Kia Sorento 2020", models: ["sorento"], year_min: 2020, year_max: 2020 });
      expect(plain.filters.buyer_preferences).toEqual([]);
      expect(plain.r.lots.flatMap((l) => l.reasons).filter((x) => x.startsWith("not checked"))).toEqual([]);
    });

    it("reads seat counts, special bodies, light cars and accident-free wording", () => {
      expect(uncheckedTerms("need 12 seater bus")).toEqual(["12 seats"]);
      expect(uncheckedTerms("7-seater SUV, 4x4, no accident")).toEqual(["7 seats", "4WD", "accident-free"]);
      expect(uncheckedTerms("Нужен Starex 12 мест")).toEqual(["12 seats"]);
      expect(uncheckedTerms("냉동탑차 1톤 파워게이트")).toEqual(["refrigerated", "box body", "power gate"]);
      expect(uncheckedTerms("15인승 어린이버스")).toEqual(["15 seats", "school bus"]);
      expect(uncheckedTerms("경차 모닝 사고 없는 차")).toEqual(["light car", "accident-free"]);
      expect(uncheckedTerms("Kia Sorento 2019 AWD, crew cab")).toEqual(["AWD", "double cab"]);
      // a year is no seat count, and contact details are blanked first
      expect(uncheckedTerms("Kia Sorento 2019 budget 2000만원, awd@mail.example")).toEqual([]);
      expect(uncheckedTerms(null)).toEqual([]);
    });

    it("leaves out a requirement the customer waives and words that only contain one", async () => {
      for (const t of ["무사고 아니어도 됩니다, 봉고3 2020", "무사고 필요 없어요 포터2", "무사고차량 상관없음", "accident-free not required, Bongo 3", "we don't need accident-free", "no need for 4WD"]) {
        expect(uncheckedTerms(t), t).toEqual([]);
      }
      expect(uncheckedTerms("무사고 아니면 안됩니다")).toEqual(["accident-free"]);
      expect(uncheckedTerms("친환경차 찾습니다, 니로 2021")).toEqual([]); // 환경차 holds no 경차
      expect(uncheckedTerms("냉장고 수출용 봉고 2020")).toEqual([]); // a fridge as cargo
      const waived = await run({ text: "쏘렌토 2020 무사고 아니어도 됩니다", models: ["sorento"], year_min: 2020, year_max: 2020 });
      expect(waived.filters.buyer_preferences).toEqual([]);
      expect(waived.r.lots.flatMap((l) => l.reasons).filter((x) => x.startsWith("not checked"))).toEqual([]);
    });
  });

  describe("model scope (R4), search-score threshold (R5)", () => {
    const tucsons = [1, 2, 3, 4].map((i) => syntheticVehicle(`VT00${i}`, "hyundai", "tucson", 2020, 60_000 + i * 1_000, 16_000_000 + i * 100_000));
    const others = [
      syntheticVehicle("VS001", "kia", "sorento", 2020, 50_000, 15_000_000),
      ...[1, 2].map((i) => syntheticVehicle(`VA00${i}`, "hyundai", "avante", 2020, 40_000, 11_000_000 + i * 100_000, "gasoline")),
      syntheticVehicle("VG001", "hyundai", "galloper", 2020, 90_000, 9_000_000), // no class codes anywhere: unknown class
      syntheticVehicle("VQ001", "renault", "qm6", 2020, 70_000, 14_000_000), // class only from its X5 vector
    ];
    const open = { score_thresholds: { default: { abs: null, rel: 0 }, by_fingerprint: {} } };
    /** One-hot C block of a v6 lot vector: manufacturer tier, vehicle kind and body type (encoder values). */
    const oneHotC = (vec: Float32Array, kind: string, body: string) => {
      for (let i = 64; i < 136; i++) vec[i] = 0;
      vec[64] = 0.53;
      vec[64 + 8 + ["VK_PASS", "VK_VAN", "VK_TRUCK", "VK_SPECIAL"].indexOf(kind)] = 0.35;
      vec[64 + 12 + C_FIELDS.find((f) => f.field === "body_type")!.codes.indexOf(body)] = 0.44;
    };
    /** The stand-in search with the given search scores (rank follows the score), optionally ignoring the X2 year filter. */
    const scripted = (w: ReturnType<typeof worldOf>, scores: Record<string, number> = {}, opts: { ignoreYear?: boolean } = {}): SearchClient => ({
      async search(req) {
        const res = await w.search.search(opts.ignoreYear ? { ...req, filters: { ...req.filters, year_min: null, year_max: null } } : req);
        const results = res.results.map((x) => ({ ...x, score: scores[x.lot_key] ?? x.score })).sort((a, b) => b.score - a.score);
        return { ...res, results: results.map((x, i) => ({ ...x, rank: i + 1 })) };
      },
    });
    const world = () => {
      const w = worldOf([...tucsons, ...others]);
      oneHotC(w.lots.find((l) => l.lot_key === "VQ001")!.vector!, "VK_PASS", "BT_SUV_M");
      return w;
    };

    it("decodes the class codes of a v6 vector and never reads a hashed C block as codes", () => {
      const vec = new Float32Array(576);
      oneHotC(vec, "VK_PASS", "BT_SUV_M");
      expect(decodeCCodes(vec)).toEqual({ manufacturer_tier: ["MT_KOR_MASS"], vehicle_kind: ["VK_PASS"], body_type: ["BT_SUV_M"] });
      vec[64 + 46] = 0.2; // body_config is the one multi-valued field
      vec[64 + 49] = 0.2;
      expect(decodeCCodes(vec)!.body_config).toEqual(["BC_VAN", "BC_LONG"]);
      const two = Float32Array.from(vec);
      two[64 + 12] = 0.44; // a second body type: not a code block
      expect(decodeCCodes(two)).toBeNull();
      const signed = Float32Array.from(vec);
      signed[64 + 30] = -0.1; // hashed blocks carry signs
      expect(decodeCCodes(signed)).toBeNull();
      expect(decodeCCodes(null)).toBeNull();
      // classes from the codes (encoding-design §7.2); a lot can be in two
      expect(lotClasses({ vehicle_kind: ["VK_PASS"], body_type: ["BT_SUV_M"] })).toEqual(["suv"]);
      expect(lotClasses({ body_type: ["BT_LIGHT"], body_config: ["BC_VAN"] })).toEqual(["light", "truck"]);
      expect(lotClasses({ vehicle_kind: ["VK_VAN"], body_type: ["BT_RV"] })).toEqual(["van"]);
      expect(lotClasses({ vehicle_kind: ["VK_TRUCK"], body_type: ["BT_RV"] })).toEqual(["truck"]);
      expect(lotClasses({ body_type: ["BT_SPORT"] })).toEqual(["coupe"]);
      expect(lotClasses({ fuel_type: ["FU_DSL"] })).toBeNull();
      expect(lotClasses(null)).toBeNull();
      // X3 facts win over the vector; neither = unknown
      expect(lotCodes({ c: { body_type: ["BT_MID"] } }, vec)).toEqual({ codes: { body_type: ["BT_MID"] }, source: "facts" });
      expect(lotCodes(undefined, vec).source).toBe("vector");
      expect(lotCodes({}, new Float32Array(576))).toEqual({ codes: null, source: null });
    });

    it("keeps only the requested class, read from X3 facts or the X5 vector; an unknown class is out", async () => {
      const { ctx } = await ctxFor();
      const w = world();
      const q = inquiry({ text: "SUV 2020 diesel 찾습니다", body_types: ["suv"], year_min: 2020 });
      const r = await target(q, ctx, { search: w.search, embedder: w.embedder, lots: w.lotSource }, NOW, open);
      expect(w.search.requests[0]!.filters.scope).toEqual({ families: [], makers: [], classes: ["suv"], on_unknown: "exclude" });
      expect(r.scope).toMatchObject({ classes: ["suv"], class_only: true, unresolved: [] });
      expect(new Set(r.lots.map((l) => l.lot_key))).toEqual(new Set(["VT001", "VT002", "VT003", "VT004", "VS001", "VQ001"]));
      for (const l of r.lots) expect(l.reasons).toEqual(expect.arrayContaining(["class suv", "class-only request"]));
      for (const key of ["VA001", "VA002", "VG001"]) expect(r.excluded).toContainEqual({ lot_key: key, reason: "MODEL_SCOPE" });
      // without X5 there is no vector to read the QM6 class from: unknown, so out of scope
      const noX5 = await target(q, ctx, { search: w.search, embedder: w.embedder }, NOW, open);
      expect(noX5.excluded).toContainEqual({ lot_key: "VQ001", reason: "MODEL_SCOPE" });
      expect(noX5.lots.map((l) => l.lot_key)).not.toContain("VQ001");
    });

    it("reads 경차 in the text as the light class and sends a model outside its class to sales", async () => {
      expect(modelScope(inquiry({ text: "경차 모닝 2020 찾아요", models: ["morning"] })).classes).toEqual(["light"]);
      expect(modelScope(inquiry({ text: "경차 아니어도 됩니다, 모닝 2020", models: ["morning"] })).classes).toEqual([]);
      expect(modelScope(inquiry({ text: "친환경차 니로 2021", models: ["niro"] })).classes).toEqual([]);
      expect(modelScope(inquiry({ text: "hatchback", body_types: ["hatchback"] })).classes).toEqual(["sedan"]); // no hatchback code: the passenger-car size class
      const { ctx } = await ctxFor();
      const w = world();
      // "SUV 아반떼": the Avante lots are sedans - no lot is in both, nothing is widened to fill it
      const r = await target(inquiry({ text: "SUV 아반떼 2020", models: ["avante"], body_types: ["suv"] }), ctx, { search: w.search, embedder: w.embedder }, NOW, open);
      expect(r.lots).toEqual([]);
      expect(r.queued_for_sales).toEqual([{ customer_id: "C002", reason: "NO_RESULTS" }]);
      expect(r.excluded.every((x) => x.reason === "MODEL_SCOPE")).toBe(true);
    });

    it("keeps a lot only at or above abs and rel × the top in-scope search score", async () => {
      const { ctx } = await ctxFor();
      const w = world();
      // the out-of-scope Sorento scores best; it must not raise the relative floor of the Tucson request
      const scores = { VT001: 0.8, VT002: 0.5, VT003: 0.45, VT004: 0.2, VS001: 0.95 };
      const gate = { score_thresholds: { default: { abs: null, rel: 0.55 }, by_fingerprint: { [FIXTURE_RELEASE.embedder_fingerprint]: { abs: 0.3, rel: 0.55 } } } };
      const q = inquiry({ text: "Hyundai Tucson 2020", models: ["tucson"] });
      const r = await target(q, ctx, { search: scripted(w, scores), embedder: w.embedder }, NOW, gate);
      expect(r.threshold).toEqual({ fingerprint: FIXTURE_RELEASE.embedder_fingerprint, scope: "fingerprint", abs: 0.3, rel: 0.55, top: 0.8, cut: expect.closeTo(0.44, 9) });
      expect(r.lots.map((l) => l.lot_key)).toEqual(["VT001", "VT002", "VT003"]);
      expect(r.excluded).toContainEqual({ lot_key: "VT004", reason: "BELOW_THRESHOLD" });
      expect(r.excluded).toContainEqual({ lot_key: "VS001", reason: "MODEL_SCOPE" });
      for (const d of r.dispatches) expect(d.lot_keys).not.toContain("VT004");
      // another fingerprint has no row: the default applies (abs not calibrated, rel 0.55)
      const dflt = await target(q, ctx, { search: scripted(w, scores), embedder: w.embedder }, NOW, cfg);
      expect(dflt.threshold).toMatchObject({ scope: "default", abs: null, rel: 0.55, top: 0.8 });
      expect(dflt.lots.map((l) => l.lot_key)).toEqual(["VT001", "VT002", "VT003"]);
      // an absolute floor over the best hit leaves nothing: no dispatch, sales is told why
      const high = { score_thresholds: { default: { abs: 0.9, rel: 0.55 }, by_fingerprint: {} } };
      const none = await target(q, ctx, { search: scripted(w, scores), embedder: w.embedder }, NOW, high);
      expect(none.lots).toEqual([]);
      expect(none.dispatches).toEqual([]);
      expect(none.queued_for_sales).toEqual([{ customer_id: "C002", reason: "BELOW_THRESHOLD" }]);
      expect(none.excluded.filter((x) => x.reason === "BELOW_THRESHOLD").map((x) => x.lot_key).sort()).toEqual(["VT001", "VT002", "VT003", "VT004"]);
    });

    it("widens only year, mileage and price for relaxed alternatives, inside the scope and above the threshold", async () => {
      const { ctx } = await ctxFor();
      const porters = [
        syntheticVehicle("VP001", "hyundai", "porter", 2017, 120_000, 12_000_000),
        syntheticVehicle("VP002", "hyundai", "porter", 2017, 125_000, 12_100_000),
        syntheticVehicle("VP003", "hyundai", "porter", 2015, 130_000, 11_000_000),
        syntheticVehicle("VB001", "kia", "bongo", 2020, 60_000, 15_000_000),
      ];
      const w = worldOf(porters);
      // a search side that does not apply the year filter returns the 2017 and 2015 Porters
      const scores = { VP001: 0.9, VP002: 0.3, VP003: 0.88, VB001: 0.95 };
      const q = inquiry({ text: "Hyundai Porter 2 double cab 4WD diesel 2019-2021", models: ["porter"], year_min: 2019, year_max: 2021 });
      const r = await target(q, ctx, { search: scripted(w, scores, { ignoreYear: true }), embedder: w.embedder }, NOW, cfg);
      expect(r.relaxed).toBe(true);
      expect(r.lots.map((l) => l.lot_key)).toEqual(["VP001"]); // 2017 is within ±2; 2015 is not; VP002 is below 0.55 × 0.9
      expect(r.lots[0]!.reasons).toEqual(expect.arrayContaining(["relaxed: year / mileage / price tolerance widened - alternatives for sales review", "year 2017 relaxed (±2)", "model match porter", "not checked: double cab, 4WD"]));
      expect(r.excluded).toContainEqual({ lot_key: "VP002", reason: "BELOW_THRESHOLD" });
      expect(r.excluded).toContainEqual({ lot_key: "VP003", reason: "CONSTRAINTS" });
      expect(r.excluded).toContainEqual({ lot_key: "VB001", reason: "MODEL_SCOPE" });
      expect(r.dispatches).toEqual([]);
      expect(r.queued_for_sales).toEqual([{ customer_id: "C002", reason: "NO_MATCH" }]);
      // only with dispatch_relaxed do they go to approval, still without the other model
      const sent = await target(q, ctx, { search: scripted(w, scores, { ignoreYear: true }), embedder: w.embedder }, NOW, { dispatch_relaxed: true });
      expect(sent.dispatches.length).toBeGreaterThan(0);
      for (const d of sent.dispatches) expect(d.lot_keys).toEqual(["VP001"]);
    });

    it("keeps the trial stand-in gate in step with the stand-in fingerprint", async () => {
      const { STANDIN_FINGERPRINT } = await import("../src/trial/standin.js");
      expect(TRIAL_STANDIN_FINGERPRINT).toBe(STANDIN_FINGERPRINT);
      expect(scoreThresholdFor(AgentConfig.parse({}), STANDIN_FINGERPRINT)).toEqual({ abs: 0.4, rel: 0.55, scope: "fingerprint" });
      expect(scoreThresholdFor(AgentConfig.parse({}), "sha256:production")).toEqual({ abs: null, rel: 0.55, scope: "default" });
      // the default is a fresh object per parse (a saved change never leaks into another config)
      const a = AgentConfig.parse({});
      a.score_thresholds.default.rel = 0.9;
      expect(AgentConfig.parse({}).score_thresholds.default.rel).toBe(0.55);
    });
  });

  describe("per-recipient messages (whatsapp-design §11 F1)", () => {
    it("renders each recipient's plan for that recipient: no other customer's name or inquiry id in a body", async () => {
      const w = worldOf([1, 2, 3].map((i) => syntheticVehicle(`VT00${i}`, "hyundai", "tucson", 2020, 60_000 + i * 1_000, 16_000_000 + i * 100_000)));
      const text = "Hyundai Tucson diesel 2020";
      const [t] = await w.embedder.embedQueries([text]);
      const people = [
        Customer.parse({ customer_id: "C910", name: "Alpha Test Motors", channel: "whatsapp", language: "en" }),
        Customer.parse({ customer_id: "C911", name: "브라보 테스트 상사", channel: "whatsapp", language: "ko" }),
        Customer.parse({ customer_id: "C912", name: "Charlie Test Cars", channel: "whatsapp", language: "en", quote_currency: "USD" }),
      ];
      const profile = (id: string) => ({ customer_id: id, release_id: FIXTURE_RELEASE.release_id, preference: tOnly(t!), cluster_id: 0 }) as unknown as CustomerProfile;
      const ctx: TargetingContext = {
        customers: new Map(people.map((c) => [c.customer_id, c])),
        profiles: new Map(people.map((c) => [c.customer_id, profile(c.customer_id)])),
        customerClusters: [{ cluster_id: 0, member_ids: people.map((c) => c.customer_id) } as unknown as TargetingContext["customerClusters"][number]],
        affinity: {},
        lotBoost: {},
        lastInbound: new Map(people.map((c) => [c.customer_id, "2026-10-10T08:00:00Z"])),
      };
      const q = Inquiry.parse({ inquiry_id: "QF1", customer_id: "C910", created_at: "2026-10-10T08:30:00Z", text, models: ["tucson"] });
      const r = await target(q, ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
      expect(r.dispatches.map((d) => d.recipient_ids)).toEqual([["C910"], ["C911"], ["C912"]]);
      const plan = (id: string) => r.dispatches.find((d) => d.recipient_ids[0] === id)!;
      expect(plan("C910").subject).toContain("QF1");
      expect(plan("C910").body).toMatch(/^Dear Alpha Test Motors,/);
      expect(plan("C911").body).toMatch(/^브라보 테스트 상사 님, 안녕하세요\./); // the recipient's own language
      expect(plan("C912").body).toMatch(/^Dear Charlie Test Cars,/);
      expect(plan("C912").currency).toBe("USD");
      expect(plan("C912").body).toMatch(/price \$[\d,]+0 \(₩[\d,]+만\)/);
      for (const d of r.dispatches) {
        const me = d.recipient_ids[0]!;
        const text = `${d.subject}\n${d.body}`;
        for (const other of people.filter((c) => c.customer_id !== me)) expect(text, `${me} plan`).not.toContain(other.name);
        if (me !== "C910") expect(text, `${me} plan`).not.toContain("QF1");
        expect(d.inquiry_id).toBe("QF1"); // internal link only, never in the body
        expect(d.lot_keys).toEqual(r.lots.map((l) => l.lot_key));
      }
    });
  });
});

describe("METHOD 4 - feedback", () => {
  it("moves the preference, learns affinity and boosts per lot", async () => {
    const { w, profiles } = await profilesFor();
    const { clusters } = clusterProfiles(profiles, cfg);
    const state = emptyState();
    state.release_id = FIXTURE_RELEASE.release_id;
    state.customer_clusters = clusters;
    state.profiles = Object.fromEntries([...profiles.values()].map(({ preference: _p, ...m }) => [m.customer_id, m]));
    const p: CustomerProfile = profiles.get("C003")!;
    const lot = w.lots.find((l) => l.listing.model === "palisade") ?? w.lots[0]!;
    const before = referenceScore(lot.vector!, p.preference!, WEIGHT_PROFILES.search);
    const e = FeedbackEvent.parse({ event_id: "E1", customer_id: "C003", outcome: "purchased", lot_key: lot.lot_key, created_at: NOW });
    const { changes, preference } = applyFeedback(e, state, p.preference, lot, cfg);
    expect(referenceScore(lot.vector!, preference!, WEIGHT_PROFILES.search)).toBeGreaterThan(before);
    expect(changes.affinity!.key).toBe(`${p.cluster_id}:${lot.path!.d}`);
    expect(changes.affinity!.to).toBeCloseTo(0.3, 6);
    expect(changes.lot_boost!.to).toBeCloseTo(0.15, 6);
    expect(state.counters.feedback_since_profiling).toBe(1);
    const reject = FeedbackEvent.parse({ event_id: "E2", customer_id: "C003", outcome: "rejected", lot_key: lot.lot_key, created_at: NOW });
    expect(applyFeedback(reject, state, preference, lot, cfg).changes.lot_boost!.to).toBeLessThan(0.15);
  });

  it("asks for re-profiling when the encoder release changes", () => {
    const state = emptyState();
    state.release_id = "vr-6.0.0-e1";
    state.customer_clusters = [{ cluster_id: 0 } as never];
    state.vehicle_clusters = [{ node_id: "D:x" } as never];
    expect(needsRecluster(state, "vr-6.0.0-e1").needed).toBe(false);
    const r = needsRecluster(state, "vr-6.0.0-e2");
    expect(r.needed).toBe(true);
    expect(r.reasons[0]).toMatch(/release changed/);
  });
});

describe("customer quotes in KRW, USD or EUR (PRD Q24)", () => {
  it("converts the KRW offer price and rounds it up to 10", async () => {
    const { quoteCurrency, quotePrice } = await import("../src/pricing.js");
    const cfg = AgentConfig.parse({});
    expect(quotePrice(39_880_000, "KRW", cfg)).toBe(39_880_000);
    expect(quotePrice(39_880_000, "USD", cfg)).toBe(29_550); // 29,540.7 -> 29,550
    expect(quotePrice(39_880_000, "EUR", cfg)).toBe(26_950); // 26,945.9 -> 26,950
    expect(() => quotePrice(1, "GBP", cfg)).toThrow(/no FX rate/);
    expect(quoteCurrency({ quote_currency: "EUR" }, { currency: "USD" })).toBe("EUR");
    expect(quoteCurrency({ quote_currency: null }, { currency: "usd" })).toBe("USD");
    expect(quoteCurrency({ quote_currency: null }, { currency: "JPY" })).toBe("KRW");
    expect(quoteCurrency(null, null)).toBe("KRW");
  });
});
