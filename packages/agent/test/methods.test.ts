import { readFileSync } from "node:fs";
import { AgentConfig, Customer, FeedbackEvent, Inquiry, Purchase } from "@crm/contracts";
import { blockCos, blockwiseMean, presentBlocks, referenceScore, tOnly, WEIGHT_PROFILES } from "@crm/encoding";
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
  matchClusters,
  needsRecluster,
  prng,
  queryText,
  target,
  uncheckedTerms,
  type CustomerProfile,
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

  it("plans dispatches waiting for approval, per channel and quote currency", async () => {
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
    const run = async (o: Partial<Inquiry>, cfgIn: Partial<AgentConfig> = cfg) => {
      const { ctx } = await ctxFor();
      const w = worldOf(vehicles);
      return target(inquiry(o), ctx, { search: w.search, embedder: w.embedder }, NOW, cfgIn);
    };
    const modelOf = (key: string) => vehicles.find((v) => v.vehicle_id === key)!.model;

    it("resolves inquiry models to the canonical names lots get", () => {
      expect(canonicalModels(["Elantra", "Sorento MQ4", "galloper", " ", "아반떼"])).toEqual({ names: ["avante", "sorento"], unknown: ["galloper"] });
      expect(canonicalModels([])).toEqual({ names: [], unknown: [] });
    });

    it("keeps only lots of the requested model and returns fewer picks instead of padding", async () => {
      const r = await run({ text: "Tucson diesel 2019 or newer, budget 2500만원", models: ["tucson"], fuels: ["diesel"], year_min: 2019, budget_max: 25_000_000 });
      expect(r.relaxed).toBe(false);
      expect(r.lots).toHaveLength(3);
      expect(r.lots.map((l) => modelOf(l.lot_key))).toEqual(["tucson", "tucson", "tucson"]);
      for (const l of r.lots) expect(l.reasons).toContain("model match tucson");
      for (const v of vehicles.filter((x) => x.model === "sorento")) expect(r.excluded).toContainEqual({ lot_key: v.vehicle_id, reason: "CONSTRAINTS" });
      expect(r.dispatches.length).toBeGreaterThan(0);
      for (const d of r.dispatches) expect(d.lot_keys).toEqual(r.lots.map((l) => l.lot_key));
    });

    it("hands a model with no qualifying lot to sales as relaxed alternatives, never dispatched", async () => {
      const r = await run({ text: "Kia Bongo 2019 budget 2500만원", makes: ["kia"], models: ["bongo"], year_min: 2019, budget_max: 25_000_000 });
      expect(r.relaxed).toBe(true);
      expect(r.lots.length).toBeGreaterThan(0);
      expect(r.lots.length).toBeLessThanOrEqual(3);
      for (const l of r.lots) expect(l.reasons).toEqual(["relaxed: requested model not available - alternatives for sales review"]);
      expect(r.dispatches).toEqual([]);
      expect(r.queued_for_sales).toEqual([]);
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

    it("leaves the check off for a model name the alias table does not know", async () => {
      for (const models of [["galloper"], ["tucson", "galloper"]]) {
        const r = await run({ text: "Hyundai Galloper or Tucson 2019", models });
        expect(r.excluded.filter((x) => x.reason === "CONSTRAINTS")).toEqual([]);
        expect(r.lots).toHaveLength(cfg.top_vehicles);
        expect(new Set(r.lots.map((l) => modelOf(l.lot_key))).size).toBeGreaterThan(1);
        for (const l of r.lots) expect(l.reasons).toContain("model not checked: unknown model name");
        expect(r.lots.filter((l) => l.reasons.includes("model match tucson")).length).toBe(models.includes("tucson") ? 3 : 0);
      }
    });

    it("fills up to top_vehicles across models when no model is requested", async () => {
      const r = await run({ text: "2019 or newer", year_min: 2019 });
      expect(r.relaxed).toBe(false);
      expect(r.lots).toHaveLength(cfg.top_vehicles);
      expect(r.lots.flatMap((l) => l.reasons).filter((x) => /^model /.test(x))).toEqual([]);
      const wide = await run({ text: "2019 or newer", year_min: 2019 }, { top_vehicles: 15 });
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
      // no Porter lot: the relaxed alternatives for sales carry the note too
      const cab = await run({ text: "Hyundai Porter 2 double cab 4WD diesel 2019-2021", models: ["porter"], year_min: 2019, year_max: 2021 });
      expect(cab.r.relaxed).toBe(true);
      expect(cab.r.lots.length).toBeGreaterThan(0);
      for (const l of cab.r.lots) expect(l.reasons).toContain("not checked: double cab, 4WD");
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
