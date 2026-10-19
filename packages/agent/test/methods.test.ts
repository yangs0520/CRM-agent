import { readFileSync } from "node:fs";
import { AgentConfig, Customer, DispatchMessage, FeedbackEvent, Inquiry, Purchase, scoreThresholdFor, TRIAL_STANDIN_FINGERPRINT, type AccidentJudgment, type ColorGroup, type SearchResult } from "@crm/contracts";
import { blockCos, blockwiseMean, C_FIELDS, decodeCCodes, presentBlocks, referenceScore, tOnly, WEIGHT_PROFILES } from "@crm/encoding";
import { describe, expect, it } from "vitest";
import {
  applyFeedback,
  blendScore,
  buildProfiles,
  buildVehicleClusters,
  canonicalModels,
  checkAccident,
  checkFloodFree,
  chooseK,
  clusterProfiles,
  CUSTOMER_BLOCK_DIM,
  customerBlock,
  detectLanguage,
  emptyState,
  encodeConditions,
  inquiryConditions,
  excludeCodes,
  fitClusters,
  gateScore,
  inScope,
  judgmentFromCoarse,
  judgmentFromPos,
  judgmentNone,
  kmeans,
  listingModel,
  lotClasses,
  lotCodes,
  cProfile,
  cProfileText,
  matchClusters,
  modelFamilies,
  modelScope,
  needsRecluster,
  partialC,
  partialO,
  prng,
  queryText,
  target,
  uncheckedTerms,
  groupInputFromDetails,
  groupPreference,
  groupPrefKeys,
  pointDetails,
  pointMileage,
  recomputeGroup,
  modeText,
  searchMode,
  specSentence,
  vehicleGroup,
  type CustomerProfile,
  type SearchClient,
  type TargetingContext,
} from "../src/v6/index.js";
import { MODEL_ALIASES } from "../src/parser/aliases.js";
import { RuleBasedInquiryParser } from "../src/parser/index.js";
import { hitScoreText, thresholdText } from "../src/trial/hits.js";
import { FIXTURE_RELEASE, fixtureDetails, fixtureFacts, fixtureLot, fixtureWorld, loadSampleVehicles, syntheticVehicle, worldOf } from "./helpers/v6-fixtures.js";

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

  it("puts KOLON lots in dispatch plans like the others (kit 0.12.4, owner 2026-10-19 '1:1 제시도 KOLON 포함'): mixed and KOLON-only picks go out at the same offer price, KOLON_ONLY is no longer given", async () => {
    const { w, ctx } = await ctxFor();
    const q = inquiry({ text: "Kia Sorento 2019", makes: ["kia"], models: ["sorento"] });
    const base = await target(q, ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
    const picks = base.lots.map((l) => l.lot_key);
    expect(picks.length).toBeGreaterThan(1);
    expect(base.dispatches.length).toBeGreaterThan(0);
    // the same search answered with the first pick (or every result) as a KOLON lot
    const kolonKey = (k: string) => `kolon|1396|ANSEONG|A|${k}`;
    const asKolon = (which: (k: string) => boolean) => ({
      search: async (req: Parameters<typeof w.search.search>[0]) => {
        const res = await w.search.search(req);
        return { ...res, results: res.results.map((r) => (which(r.lot_key) ? { ...r, lot_key: kolonKey(r.lot_key) } : r)) };
      },
    });
    const mixed = await target(q, ctx, { search: asKolon((k) => k === picks[0]), embedder: w.embedder }, NOW, cfg);
    const kolon = kolonKey(picks[0]!);
    expect(mixed.lots.map((l) => l.lot_key)).toContain(kolon);
    // the KOLON pick is priced by the same rule as before it was KOLON (its X3 price is unchanged)
    expect(mixed.lots.find((l) => l.lot_key === kolon)!.offer_price).toBe(base.lots[0]!.offer_price);
    expect(mixed.dispatches.length).toBe(base.dispatches.length);
    for (const [i, d] of mixed.dispatches.entries()) {
      expect(d.lot_keys).toHaveLength(mixed.lots.length);
      expect(d.lot_keys).toContain(kolon);
      const item = d.items.find((it) => it.lot_key === kolon)!;
      const before = base.dispatches[i]!.items.find((it) => it.lot_key === picks[0])!;
      expect(item.offer_price).not.toBeNull();
      expect([item.offer_price, item.currency]).toEqual([before.offer_price, before.currency]);
    }
    expect(mixed.queued_for_sales.map((x) => x.reason)).not.toContain("KOLON_ONLY");
    const only = await target(q, ctx, { search: asKolon(() => true), embedder: w.embedder }, NOW, cfg);
    expect(only.lots.length).toBe(base.lots.length);
    expect(only.dispatches.length).toBe(base.dispatches.length);
    for (const d of only.dispatches) {
      expect(d.lot_keys.length).toBeGreaterThan(0);
      expect(d.lot_keys.every((k) => k.startsWith("kolon|"))).toBe(true);
      expect(d.items.every((it) => typeof it.offer_price === "number" && it.offer_price > 0)).toBe(true);
    }
    expect(only.queued_for_sales.map((x) => x.reason)).not.toContain("KOLON_ONLY");
  });

  it("KOLON keeps hammer prices undisclosed (낙찰 여부만): a hammered KOLON lot without one is not offered (NO_APPLIED_PRICE) - no crash, no made-up price; won by others never", async () => {
    const { w, ctx } = await ctxFor();
    const q = inquiry({ text: "Kia Sorento 2019", makes: ["kia"], models: ["sorento"] });
    const base = await target(q, ctx, { search: w.search, embedder: w.embedder }, NOW, cfg);
    const picks = base.lots.map((l) => l.lot_key);
    expect(picks.length).toBeGreaterThan(1);
    const kolonKey = (k: string) => `kolon|1396|ANSEONG|A|${k}`;
    const undisclosed = { result: "낙찰", hammer_manwon: null, hope_manwon: null, transaction_manwon: null, transaction_kind: null, estimate_manwon: null } as const;
    // the first pick as a KOLON lot hammered with no price: G9's own win, nobody's yet, or someone else's
    const cases = [
      [{ ...undisclosed, status: "낙찰가", won_by_us: true }, "NO_APPLIED_PRICE"],
      [{ ...undisclosed, status: "거래 가격 없음", won_by_us: true }, "NO_APPLIED_PRICE"],
      [{ ...undisclosed, status: "거래 가격 없음", won_by_us: null }, "WON_BY_US_UNKNOWN"],
      [{ ...undisclosed, status: "거래 가격 없음", won_by_us: false }, "NEVER_OFFERED"],
    ] as const;
    for (const [price, reason] of cases) {
      const search = {
        search: async (req: Parameters<typeof w.search.search>[0]) => {
          const res = await w.search.search(req);
          return { ...res, results: res.results.map((r) => (r.lot_key === picks[0] ? { ...r, lot_key: kolonKey(r.lot_key), price: { ...r.price!, ...price } } : r)) };
        },
      };
      const r = await target(q, ctx, { search, embedder: w.embedder }, NOW, cfg);
      const kolon = kolonKey(picks[0]!);
      expect(r.excluded, reason).toContainEqual({ lot_key: kolon, reason });
      expect(r.lots.map((l) => l.lot_key)).not.toContain(kolon);
      expect(r.vehicles.map((v) => v.vehicle_id)).not.toContain(kolon);
      // the other picks still go out
      expect(r.lots.map((l) => l.lot_key)).toEqual(expect.arrayContaining(picks.slice(1)));
      expect(r.dispatches.length).toBeGreaterThan(0);
      for (const d of r.dispatches) {
        expect(d.lot_keys).not.toContain(kolon);
        expect(d.items.every((it) => typeof it.offer_price === "number" && it.offer_price > 0)).toBe(true);
      }
    }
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
      expect(w.search.requests[0]!.filters.scope).toEqual({ families: ["tucson"], makers: [], classes: [], generations: [], on_unknown: "exclude" });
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

    it("hands a model the parser found after its make but could not resolve to sales (models_unresolved)", async () => {
      const q = new RuleBasedInquiryParser().parse("Hyundai Galloper 2001 diesel", "C002", { now: NOW });
      expect(q).toMatchObject({ models: [], makes: ["hyundai"], models_unresolved: ["galloper"] });
      const r = await run(q);
      expect(r.scope).toMatchObject({ families: [], makers: ["hyundai"], unresolved: ["galloper"] });
      expect(r.lots).toEqual([]);
      expect(r.dispatches).toEqual([]);
      expect(r.queued_for_sales).toEqual([{ customer_id: "C002", reason: "MODEL_UNRESOLVED" }]);
      // before, the make alone was the scope and every Hyundai lot could be offered
      expect(modelScope({ ...q, models_unresolved: undefined }).unresolved).toEqual([]);
    });

    it("keeps a model-code request to its family and hands an unknown code to sales", async () => {
      // made-up BMW lots: two 5 Series, two 3 Series, one X family lot
      const bmw = [
        ...[1, 2].map((i) => syntheticVehicle(`VB50${i}`, "BMW", "5시리즈", 2019, 50_000 + i * 1_000, 20_000_000 + i * 100_000)),
        ...[1, 2].map((i) => syntheticVehicle(`VB30${i}`, "BMW", "3시리즈", 2019, 50_000 + i * 1_000, 18_000_000 + i * 100_000)),
        syntheticVehicle("VBX01", "BMW", "X시리즈", 2019, 40_000, 30_000_000),
      ];
      const open = { score_thresholds: { default: { abs: null, rel: 0 }, by_fingerprint: {} } };
      const { ctx } = await ctxFor();
      const w = worldOf(bmw);
      const parse = (t: string) => new RuleBasedInquiryParser().parse(t, "C002", { now: NOW });
      const r = await target(parse("BMW 520d 2019 diesel"), ctx, { search: w.search, embedder: w.embedder }, NOW, open);
      expect(w.search.requests[0]!.filters.scope).toEqual({ families: ["5 series"], makers: ["bmw"], classes: [], generations: [], on_unknown: "exclude" });
      expect(r.lots.map((l) => l.lot_key).sort()).toEqual(["VB501", "VB502"]);
      for (const key of ["VB301", "VB302", "VBX01"]) expect(r.excluded).toContainEqual({ lot_key: key, reason: "MODEL_SCOPE" });
      const unknown = await target(parse("BMW E39 diesel"), ctx, { search: w.search, embedder: w.embedder }, NOW, open);
      expect(unknown.scope.unresolved).toEqual(["e39"]);
      expect(unknown.lots).toEqual([]);
      expect(unknown.dispatches).toEqual([]);
      expect(unknown.excluded.length).toBeGreaterThan(0);
      expect(unknown.excluded.every((x) => x.reason === "MODEL_UNRESOLVED")).toBe(true);
      expect(unknown.queued_for_sales).toEqual([{ customer_id: "C002", reason: "MODEL_UNRESOLVED" }]);
    });

    it("covers the children of a family name only when the buyer names none of them", () => {
      const families = (t: string) => modelScope(new RuleBasedInquiryParser().parse(t, "C002", { now: NOW })).families;
      expect(families("아이오닉 2022")).toEqual(["ioniq", "ioniq 5", "ioniq 6", "ioniq 9"]);
      expect(families("아이오닉 5 2022")).toEqual(["ioniq 5"]);
      expect(families("Ioniq or Ioniq 5")).toEqual(["ioniq", "ioniq 5"]); // a child named: the family name is the Ioniq itself
      expect(families("Rexton 2020")).toEqual(["rexton"]); // the Rexton Sports is a pickup, never covered
      expect(families("렉스턴 스포츠 2020")).toEqual(["rexton sports", "rexton sports khan"]);
      expect(families("렉스턴 스포츠 칸")).toEqual(["rexton sports khan"]);
      expect(families("Jeep Cherokee")).toEqual(["cherokee"]);
      expect(families("Grand Cherokee")).toEqual(["grand cherokee"]);
      expect(families("BMW X시리즈")).toEqual(["x series", "x1", "x2", "x3", "x4", "x5", "x6", "x7"]);
      expect(families("BMW X5 2019")).toEqual(["x5"]);
      expect(families("Korando 2019")).toEqual(["korando"]);
      expect(families("Range Rover 2016")).toEqual(["range rover"]);
      expect(families("티볼리 2019")).toEqual(["tivoli", "tivoli air"]);
      expect(modelFamilies([])).toEqual([]);
    });

    it("puts a lot of a shared family in the child its generation, else its trim, names", () => {
      const lot = (maker: string, model: string, generation: string | null = null, trim: string | null = null) => ({ year: 2020, maker, model, generation, trim, fuel: null, mileage_km: null, auction_house: null, lot_no: null, auction_date: null });
      const scope = (t: string) => modelScope(new RuleBasedInquiryParser().parse(t, "C002", { now: NOW }));
      const x5 = scope("BMW X5 2019");
      expect(inScope(x5, lot("BMW", "X시리즈", "X5 (G05)"), null)).toBe(true);
      expect(inScope(x5, lot("BMW", "X시리즈", "X3 (G01)"), null)).toBe(false);
      expect(inScope(x5, lot("BMW", "X시리즈", null, "X5 xDrive30d"), null)).toBe(true);
      expect(inScope(x5, lot("BMW", "X시리즈"), null)).toBe(false); // the family alone: inside an X시리즈 scope only
      expect(inScope(scope("BMW X시리즈"), lot("BMW", "X시리즈"), null)).toBe(true);
      const grand = scope("Jeep Grand Cherokee");
      const cherokee = scope("Jeep Cherokee");
      expect([inScope(grand, lot("지프", "체로키", "그랜드 체로키 WK2"), null), inScope(cherokee, lot("지프", "체로키", "그랜드 체로키 WK2"), null)]).toEqual([true, false]);
      expect([inScope(grand, lot("지프", "체로키", "체로키 KL"), null), inScope(cherokee, lot("지프", "체로키", "체로키 KL"), null)]).toEqual([false, true]);
      const rexton = scope("쌍용 렉스턴 2020");
      const sports = scope("렉스턴 스포츠");
      for (const [generation, inRexton, inSports] of [["G4 렉스턴", true, false], ["더 뉴 렉스턴 스포츠", false, true], ["렉스턴 스포츠 칸", false, true]] as const) {
        expect(inScope(rexton, lot("KG모빌리티", "렉스턴", generation), null), generation).toBe(inRexton);
        expect(inScope(sports, lot("KG모빌리티", "렉스턴", generation), null), generation).toBe(inSports);
      }
      const ioniq = scope("아이오닉 2022");
      const ioniq5 = scope("아이오닉 5 2022");
      expect([inScope(ioniq, lot("현대", "아이오닉 5"), null), inScope(ioniq5, lot("현대", "아이오닉 5"), null), inScope(ioniq5, lot("현대", "아이오닉 6"), null)]).toEqual([true, true, false]);
      expect([inScope(ioniq, lot("현대", "아이오닉", "아이오닉 일렉트릭"), null), inScope(ioniq5, lot("현대", "아이오닉", "아이오닉 일렉트릭"), null)]).toEqual([true, false]);
      // a name the generation or trim holds that is no child of the family changes nothing
      expect(listingModel(lot("현대", "싼타페", "싼타페 더 프라임"))).toBe("santa fe");
      expect(listingModel(lot("BMW", "그란투리스모(GT)", "그란투리스모(GT) 5시리즈", "GT 320d"))).toBe("5 series gt");
      expect(listingModel(lot("KG모빌리티", "코란도", "코란도 스포츠"))).toBe("korando sports");
      expect(listingModel(lot("현대", "제네시스", "제네시스 DH"))).toBe("genesis sedan");
      // the class scope still applies next to the model ("SUV 렉스턴 스포츠": a pickup lot is no SUV)
      const suvSports = scope("SUV 렉스턴 스포츠");
      expect(suvSports.classes).toEqual(["suv"]);
      expect(inScope(suvSports, lot("KG모빌리티", "렉스턴", "렉스턴 스포츠"), lotClasses({ vehicle_kind: ["VK_TRUCK"], body_type: ["BT_TRUCK"] }))).toBe(false);
    });

    it("keeps everyday words out of the scope and finds the Genesis and Gran Turismo lots the request names", () => {
      // made-up lots in the collector's shape (generation = chassis code, trim = the badge)
      const lot = (maker: string, model: string, generation: string | null = null, trim: string | null = null) => ({ year: 2019, maker, model, generation, trim, fuel: null, mileage_km: null, auction_house: null, lot_no: null, auction_date: null });
      const scope = (t: string) => modelScope(new RuleBasedInquiryParser().parse(t, "C002", { now: NOW }));
      // amounts, terms and other languages' words never add a model
      expect(inScope(scope("Sonata, price is 300 dollars"), lot("렉서스", "IS"), null)).toBe(false);
      expect(inScope(scope("Tucson engine 1600 cc 2015 year"), lot("폭스바겐", "CC"), null)).toBe(false);
      expect(inScope(scope("Mercedes E220, not older than a 10 year old car"), lot("벤츠", "A클래스"), null)).toBe(false);
      expect(inScope(scope("Cần mua xe Tucson 2018"), lot("재규어", "XE"), null)).toBe(false);
      expect(scope("BMW 150 тыс км").families).toEqual([]);
      // a resolved model is not thrown out by a name after a sentence end; the auction house is no make
      expect(scope("Kia K5 or Hyundai. Thanks Omar")).toMatchObject({ families: ["k5"], unresolved: [] });
      expect(inScope(scope("현대글로비스 경매 쏘렌토 2019"), lot("기아", "쏘렌토"), null)).toBe(true);
      // the Hyundai-badged Genesis and the Genesis Coupe are 현대 lots; a G80 under either make is a G80
      const dh = scope("Genesis DH 2015");
      expect(dh).toMatchObject({ families: ["genesis sedan"], makers: ["genesis", "hyundai"] });
      expect(inScope(dh, lot("현대", "제네시스", "제네시스 DH"), null)).toBe(true);
      expect(inScope(dh, lot("현대", "그랜저"), null)).toBe(false);
      expect(inScope(scope("제네시스 DH 2015"), lot("현대", "제네시스", "제네시스 DH"), null)).toBe(true);
      const coupe = scope("Hyundai Genesis Coupe 2012");
      expect(coupe.families).toEqual(["genesis coupe"]);
      expect(inScope(coupe, lot("현대", "제네시스 쿠페"), ["coupe"])).toBe(true);
      expect(inScope(coupe, lot("현대", "제네시스", "제네시스 DH"), ["coupe"])).toBe(false);
      expect(inScope(scope("Hyundai G80 2019"), lot("제네시스", "G80"), null)).toBe(true);
      expect(scope("Hyundai Sonata 2019").makers).toEqual(["hyundai"]); // no Genesis model named: the make alone
      const known = new Set(MODEL_ALIASES.map(([, c]) => c));
      for (const m of ["genesis sedan", "genesis coupe", "eq900", "g70", "g80", "g90", "gv60", "gv70", "gv80"]) expect(known.has(m), m).toBe(true);
      // a Gran Turismo lot takes the GT its series code names
      const gt3 = lot("BMW", "그란투리스모(GT)", "F34", "GT 320d 럭셔리");
      const gt6 = lot("BMW", "그란투리스모(GT)", "G32", "630d xDrive M 스포츠");
      expect([listingModel(gt3), listingModel(gt6)]).toEqual(["3 series gt", "6 series gt"]);
      expect([inScope(scope("BMW 3 Series GT"), gt3, null), inScope(scope("BMW 3 Series GT"), gt6, null), inScope(scope("BMW 6 Series GT"), gt6, null)]).toEqual([true, false, true]);
      expect(inScope(scope("BMW 3 Series 2019"), gt3, null)).toBe(false);
      expect(listingModel(lot("BMW", "5시리즈", "G30", "520i 럭셔리"))).toBe("5 series");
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

    it("checks seats and 무사고 on X3 facts (unknown = 미확인) and flags cab and drive as not checked", async () => {
      // the stand-in X3 returns class codes only: seats and accident are unknown, so the lots stay, labelled
      const seats = await run({ text: "그랜드 스타렉스 15인승 2019년식", models: ["starex"], year_min: 2019, year_max: 2019 });
      expect(seats.filters.seats).toEqual({ values: [15], on_unknown: "review" });
      expect(seats.r.relaxed).toBe(false);
      expect(seats.r.lots.length).toBeGreaterThan(0);
      for (const l of seats.r.lots) expect(l.reasons).toContain("미확인: 승차인원 (15인승)");
      expect(seats.r.lots.flatMap((l) => l.reasons).filter((x) => x.startsWith("not checked"))).toEqual([]);
      // no Porter lot: nothing in scope, nothing relaxed in from other models, sales is told (FR-6.4)
      const cab = await run({ text: "Hyundai Porter 2 double cab 4WD diesel 2019-2021", models: ["porter"], year_min: 2019, year_max: 2021 });
      expect(cab.r.relaxed).toBe(false);
      expect(cab.r.lots).toEqual([]);
      expect(cab.r.queued_for_sales).toEqual([{ customer_id: "C002", reason: "NO_RESULTS" }]);
      const clean = await run({ text: "쏘렌토 무사고 2020", models: ["sorento"], year_min: 2020, year_max: 2020 });
      expect(clean.filters.accident).toEqual({ policy: "no_judgment", on_unknown: "review" }); // 무사고 = 판정 값 전무
      expect(clean.filters.buyer_preferences).toEqual(["무사고·무교환"]); // the codebook's preference name
      expect(clean.r.lots.length).toBeGreaterThan(0);
      for (const l of clean.r.lots) expect(l.reasons).toContain("미확인: 사고 (무사고 — 판정 값 전무)");
      // 외판 n판 도장 (Q32) is a key with no codebook preference; an exchange count is no key: not checked, for the approver
      const outer = await run({ text: "쏘렌토 2020 외판 2판 도장, 외판 교환 1판까지", models: ["sorento"], year_min: 2020, year_max: 2020 });
      expect(outer.filters.accident).toEqual({ policy: "paint_max", n: 2, on_unknown: "review" });
      expect(outer.filters.buyer_preferences).toEqual([]);
      expect(outer.r.lots.length).toBeGreaterThan(0);
      for (const l of outer.r.lots) expect(l.reasons).toEqual(expect.arrayContaining(["미확인: 사고 (외판 2판 도장 이하)", "not checked: 외판 교환 1판"]));
      const exchangeOnly = await run({ text: "쏘렌토 2020 외판 교환 2판", models: ["sorento"], year_min: 2020, year_max: 2020 });
      expect(exchangeOnly.filters).not.toHaveProperty("accident");
      expect(exchangeOnly.r.lots.length).toBeGreaterThan(0);
      for (const l of exchangeOnly.r.lots) expect(l.reasons).toContain("not checked: 외판 교환 2판");
      const plain = await run({ text: "Kia Sorento 2020", models: ["sorento"], year_min: 2020, year_max: 2020 });
      expect(plain.filters.buyer_preferences).toEqual([]);
      expect(plain.filters).not.toHaveProperty("accident");
      expect(plain.r.lots.flatMap((l) => l.reasons).filter((x) => x.startsWith("not checked") || x.startsWith("미확인"))).toEqual([]);
    });

    it("leaves seats and accident wording to the condition readers and keeps cab, drive, special bodies and light cars", () => {
      expect(uncheckedTerms("need 12 seater bus")).toEqual([]);
      expect(uncheckedTerms("7-seater SUV, 4x4, no accident")).toEqual(["4WD"]);
      expect(uncheckedTerms("Нужен Starex 12 мест")).toEqual([]);
      expect(uncheckedTerms("냉동탑차 1톤 파워게이트")).toEqual(["refrigerated", "box body", "power gate"]);
      expect(uncheckedTerms("15인승 어린이버스")).toEqual(["school bus"]);
      expect(uncheckedTerms("경차 모닝 사고 없는 차")).toEqual(["light car"]);
      expect(uncheckedTerms("Kia Sorento 2019 AWD, crew cab")).toEqual(["AWD", "double cab"]);
      // a year is no seat count, and contact details are blanked first
      expect(uncheckedTerms("Kia Sorento 2019 budget 2000만원, awd@mail.example")).toEqual([]);
      expect(uncheckedTerms(null)).toEqual([]);
      // no accident key counts exchanges (Q32): an exchange count is carried to the approver as not checked
      expect(uncheckedTerms("쏘렌토 외판 교환 2판까지, 도장 1판")).toEqual(["외판 교환 2판"]);
      expect(uncheckedTerms("max two panels replaced, 4x4")).toEqual(["외판 교환 2판", "4WD"]);
      expect(uncheckedTerms("외판 2판 도장, 단순교환 OK")).toEqual([]);
      // the approver sees the exchange count's own number, whatever the word order
      expect(uncheckedTerms("도장 2판 교환 1판")).toEqual(["외판 교환 1판"]);
      expect(uncheckedTerms("판금 2판 교환 1판 이하")).toEqual(["외판 교환 1판"]);
      expect(uncheckedTerms("쏘렌토 교환 외판 2판")).toEqual(["외판 교환 2판"]);
      expect(uncheckedTerms("max 2 replaced panels")).toEqual(["외판 교환 2판"]);
      // no key rules out every exchange or every 판금 on its own; the frame and 도장·판금 negations are keys
      expect(uncheckedTerms("도장 1판 이하 교환 없는 차")).toEqual(["교환 없음"]);
      expect(uncheckedTerms("판금 없는 차, no replaced panels")).toEqual(["판금 없음", "교환 없음"]);
      for (const t of ["골격 판금 없는 차", "프레임 교환 없음", "도장·판금 없는 차", "무교환"]) expect(uncheckedTerms(t), t).toEqual([]);
      // what the condition readers take instead
      expect(inquiryConditions(inquiry({ text: "7-seater SUV, 4x4, no accident" }))).toEqual({ seats: { values: [7] }, accident: { policy: "no_judgment", term: "no accident" } });
      expect(inquiryConditions(inquiry({ text: "경차 모닝 사고 없는 차" })).accident?.policy).toBe("no_judgment");
    });

    it("leaves out a requirement the customer waives and words that only contain one", async () => {
      for (const t of ["무사고 아니어도 됩니다, 봉고3 2020", "무사고 필요 없어요 포터2", "무사고차량 상관없음", "accident-free not required, Bongo 3", "we don't need accident-free"]) {
        expect(inquiryConditions(inquiry({ text: t })).accident?.policy, t).toBe("any");
        expect(encodeConditions(inquiryConditions(inquiry({ text: t }))).filters, t).toEqual({});
      }
      expect(uncheckedTerms("no need for 4WD")).toEqual([]);
      expect(inquiryConditions(inquiry({ text: "무사고 아니면 안됩니다" })).accident?.policy).toBe("no_judgment");
      expect(uncheckedTerms("친환경차 찾습니다, 니로 2021")).toEqual([]); // 환경차 holds no 경차
      expect(uncheckedTerms("구조변경차 문의")).toEqual([]); // nor does 변경차
      // 경차 glued to another word is still the light class
      for (const t of ["국산경차 추천", "중고경차 아무거나", "소형경차 있나요"]) expect(uncheckedTerms(t), t).toEqual(["light car"]);
      expect(uncheckedTerms("냉장고 수출용 봉고 2020")).toEqual([]); // a fridge as cargo
      const waived = await run({ text: "쏘렌토 2020 무사고 아니어도 됩니다", models: ["sorento"], year_min: 2020, year_max: 2020 });
      expect(waived.filters.buyer_preferences).toEqual([]);
      expect(waived.filters).not.toHaveProperty("accident");
      expect(waived.r.lots.flatMap((l) => l.reasons).filter((x) => x.startsWith("not checked") || x.startsWith("미확인"))).toEqual([]);
    });
  });

  describe("structured conditions (R3): X2 encoding and the tri-state check on X3 facts", () => {
    const sorentos = [1, 2, 3, 4, 5].map((i) => syntheticVehicle(`VS00${i}`, "kia", "sorento", 2020, 50_000 + i * 1_000, 15_000_000 + i * 100_000));
    const open = { score_thresholds: { default: { abs: null, rel: 0 }, by_fingerprint: {} } };
    // made-up 외판·골격 records: a clean KOLON detail (no marks, history known), a coarse KOLON 무사고 label, a 골격 label
    const clean = judgmentFromPos({}, { site: "kolon", special: false, flood: false, repaintAll: false });
    const coarseClean = judgmentFromCoarse(0, { site: "kolon" });
    const frame = judgmentFromCoarse(5, { site: "kolon" });
    /** The X3 values the stand-in returns for a made-up lot: detail seats and colour, the requested options, the judgment. */
    type X3Values = { seats?: number; color?: ColorGroup; options?: SearchResult["options"]; accident?: AccidentJudgment };
    const opts = (...present: string[]): SearchResult["options"] => ({ coverage: true, present, imputed: [] });
    // a clean white 7-seater with sunroof and navi, a 5-seater, one that knows nothing, a 골격 lot, a black one without sunroof
    const FACTS: Record<string, X3Values> = {
      VS001: { seats: 7, color: "CG_WHITE", options: opts("OP_SUNROOF", "OP_NAVI"), accident: clean },
      VS002: { seats: 5, color: "CG_WHITE", options: opts("OP_SUNROOF"), accident: clean },
      VS003: { accident: coarseClean },
      VS004: { seats: 7, options: opts("OP_SUNROOF"), accident: frame },
      VS005: { seats: 7, color: "CG_BLACK", options: opts("OP_NAVI"), accident: clean },
    };
    /** The stand-in X3 (which ignores the 4.2 keys) with made-up returned values and checks per lot. */
    const withFacts = (w: ReturnType<typeof worldOf>, facts: Record<string, X3Values> = FACTS, checks: Record<string, Record<string, "pass" | "unknown">> = {}): SearchClient => ({
      async search(req) {
        const res = await w.search.search(req);
        return {
          ...res,
          results: res.results.map((x) => {
            const f = facts[x.lot_key] ?? {};
            return {
              ...x,
              details: { ...x.details, ...(f.seats ? { seats: f.seats, seats_source: "spec" as const } : {}), ...(f.color ? { color: { raw: null, group4: f.color } } : {}) },
              ...(f.options ? { options: f.options } : {}),
              ...(f.accident ? { accident: f.accident } : {}),
              ...(checks[x.lot_key] ? { checks: checks[x.lot_key]! } : {}),
            };
          }),
        };
      },
    });
    const TEXT = "쏘렌토 7인승 흰색 선호, 썬루프 필수, 네비 있으면 좋고, 무사고, 침수 없는 차";

    it("sends the hard conditions as filters, colour and options as soft C / O, and switches to the search profile", async () => {
      const { ctx } = await ctxFor();
      const w = worldOf(sorentos);
      const q = new RuleBasedInquiryParser().parse(TEXT, "C002", { now: NOW });
      await target(q, ctx, { search: withFacts(w), embedder: w.embedder }, NOW, open);
      const req = w.search.requests[0]!;
      expect(req.profile).toBe("search");
      expect(req.blocks_present).toEqual(["T", "C", "O"]);
      expect(req.filters).toMatchObject({
        seats: { values: [7], on_unknown: "review" },
        options_required: [{ any_of: ["OP_SUNROOF", "OP_PANORAMA"], on_unknown: "review" }],
        accident: { policy: "no_judgment", flood_free: true, on_unknown: "review" },
        buyer_preferences: ["무사고·무교환", "침수 이력 없음"],
      });
      expect(req.filters).not.toHaveProperty("color4"); // a preferred colour is no filter
      expect(req.c_block).toEqual({ fields: { color4: ["CG_WHITE"] }, source: { color4: "흰색" }, unknown_credit: 0.5 });
      expect(req.o_block).toEqual({ groups: [{ any_of: ["OP_SUNROOF", "OP_PANORAMA"] }, { any_of: ["OP_NAVI"] }], unknown_credit: 0.5 });
      // exclusive colour and a colour exclusion
      const only = encodeConditions(inquiryConditions(inquiry({ text: "흰색만, 빨간색 말고" })));
      expect(only.filters.color4).toEqual({ any_of: ["CG_WHITE"], on_unknown: "review" });
      expect(only.exclude_color4).toEqual(["CG_CHROMATIC"]);
      // "blue only, not red" (one group): the blue wish is a filter and nothing excludes the group, whichever parser wrote it
      const blue = encodeConditions(inquiryConditions(inquiry({ text: "blue only, not red" })));
      expect(blue).toMatchObject({ filters: { color4: { any_of: ["CG_CHROMATIC"] } }, exclude_color4: [] });
      const both = encodeConditions({ colors: [{ group: "CG_CHROMATIC", need: "prefer", term: "blue" }], colors_excluded: ["CG_CHROMATIC", "CG_WHITE"] });
      expect(both.exclude_color4).toEqual(["CG_WHITE"]);
      expect(both.c_block?.fields).toEqual({ color4: ["CG_CHROMATIC"] });
      // no conditions: the request keeps its T-only shape
      const plain = encodeConditions(inquiryConditions(inquiry({ text: "Kia Sorento 2020" })));
      expect(plain).toEqual({ filters: {}, exclude_color4: [], buyer_preferences: [], c_block: null, o_block: null });
    });

    it("removes a lot that FAILs, keeps an UNKNOWN one with 미확인 reasons and says what passed", async () => {
      const { ctx } = await ctxFor();
      const w = worldOf(sorentos);
      const q = new RuleBasedInquiryParser().parse(TEXT, "C002", { now: NOW });
      const r = await target(q, ctx, { search: withFacts(w), embedder: w.embedder }, NOW, open);
      expect(new Set(r.lots.map((l) => l.lot_key))).toEqual(new Set(["VS001", "VS003"]));
      for (const key of ["VS002", "VS004", "VS005"]) expect(r.excluded).toContainEqual({ lot_key: key, reason: "REQUIREMENTS" }); // 5 seats, 골격, no sunroof in its option list
      const reasons = (key: string) => r.lots.find((l) => l.lot_key === key)!.reasons;
      expect(reasons("VS001")).toEqual(expect.arrayContaining(["seats 7", "sunroof", "accident no_judgment, no flood", "preferred colour white", "option navigation"]));
      expect(reasons("VS001").filter((x) => x.startsWith("미확인"))).toEqual([]);
      // a coarse 무사고 label says nothing about paint: 무사고 (판정 값 전무) is unknown, never passed
      expect(reasons("VS003")).toEqual(
        expect.arrayContaining(["미확인: 승차인원 (7인승)", "미확인: 옵션 썬루프", "미확인: 사고 (무사고 — 판정 값 전무), 침수 이력", "미확인(선호): 색상 흰색·진주, 내비게이션"]),
      );
      expect(r.relaxed).toBe(false);
      expect(r.dispatches.length).toBeGreaterThan(0);
      for (const d of r.dispatches) expect(d.lot_keys).not.toEqual(expect.arrayContaining(["VS002"]));
    });

    it("offers a colour miss only as a labelled relaxed alternative, never a seat or accident miss", async () => {
      const { ctx } = await ctxFor();
      const w = worldOf(sorentos);
      const facts = { VS002: FACTS.VS002!, VS004: FACTS.VS004!, VS005: FACTS.VS005! };
      const q = inquiry({ text: "쏘렌토 7인승 흰색만, 무사고", models: ["sorento"] });
      const r = await target(q, ctx, { search: withFacts(worldOf(sorentos.filter((v) => v.vehicle_id in facts)), facts), embedder: w.embedder }, NOW, open);
      expect(r.relaxed).toBe(true);
      expect(r.lots.map((l) => l.lot_key)).toEqual(["VS005"]); // black: only the colour is off
      expect(r.lots[0]!.reasons).toEqual(expect.arrayContaining(["relaxed: colour - alternatives for sales review", "colour black", "seats 7"]));
      expect(r.excluded).toContainEqual({ lot_key: "VS002", reason: "REQUIREMENTS" });
      expect(r.excluded).toContainEqual({ lot_key: "VS004", reason: "REQUIREMENTS" });
      expect(r.dispatches).toEqual([]);
      expect(r.queued_for_sales).toEqual([{ customer_id: "C002", reason: "NO_MATCH" }]);
    });

    it("takes the search side's pass when the facts cannot decide, and the colour from the X5 vector", async () => {
      const { ctx } = await ctxFor();
      const w = worldOf(sorentos.slice(0, 2));
      const vec = w.lots.find((l) => l.lot_key === "VS002")!.vector!;
      for (let i = 64; i < 136; i++) vec[i] = 0;
      vec[64 + 12 + 7] = 0.44; // body_type BT_SUV_M
      vec[64 + 64 + 1] = 0.5; // color4 CG_BLACK
      const q = inquiry({ text: "쏘렌토 9인승 흰색만", models: ["sorento"] });
      // X3 sends no C codes (no class in scope): VS002's come from the X5 vector
      const search: SearchClient = {
        async search(req) {
          const res = await withFacts(w, {}, { VS001: { seats: "pass" } }).search(req);
          return { ...res, results: res.results.map(({ c_profile: _, ...x }) => x) };
        },
      };
      const r = await target(q, ctx, { search, embedder: w.embedder, lots: w.lotSource }, NOW, open);
      expect(r.lots.map((l) => l.lot_key)).toEqual(["VS001"]);
      expect(r.lots[0]!.reasons).toEqual(expect.arrayContaining(["seats checked by X3", "미확인: 색상 (흰색·진주만)"]));
      expect(r.excluded).toContainEqual({ lot_key: "VS002", reason: "REQUIREMENTS" }); // black, read from the vector's one-hot C
    });

    it("reads an inquiry's own fields first and its text only when it has none", () => {
      expect(inquiryConditions(inquiry({ text: "쏘렌토 9인승" }))).toEqual({ seats: { values: [9] } });
      expect(inquiryConditions(inquiry({ text: "쏘렌토 9인승", accident: { policy: "any", term: "사고 무관" } }))).toEqual({ accident: { policy: "any", term: "사고 무관" } });
      expect(inquiryConditions(inquiry({ text: null }))).toEqual({});
    });

    it("applies the user's accident keys to each evidence: unknown is never passed", () => {
      // a stored inquiry with a legacy policy parses as the user's key and encodes as it (G2)
      const legacy = (policy: string, n?: number) => encodeConditions({ accident: Inquiry.parse({ inquiry_id: "Q", customer_id: "C", created_at: NOW, accident: { policy, ...(n === undefined ? {} : { n }), term: policy } }).accident }).filters.accident;
      expect(legacy("no_accident")).toEqual({ policy: "no_judgment", on_unknown: "review" });
      expect(legacy("no_paint")).toEqual({ policy: "no_judgment", on_unknown: "review" }); // v1.8 완전무사고: no exchange either
      expect(legacy("panels_max", 2)).toEqual({ policy: "paint_max", n: 2, on_unknown: "review" });
      expect(legacy("exchange_max", 1)).toBeUndefined(); // 외판 교환 n판 is no key (Q32): sent as no filter
      expect(legacy("legal_no_accident")).toEqual({ policy: "frame_clean", on_unknown: "review" });
      const painted = judgmentFromPos({ P01: ["PAINT"], "P02.L": ["PAINT"] }, { site: "kolon", special: false, flood: false });
      const kcarClean = judgmentFromPos({}, { site: "kcar" });
      const doorExchanged = judgmentFromPos({ "P03.F.L": ["REPLACED"] }, { site: "kolon" });
      const exchangedOnly = judgmentFromPos({ P01: ["REPLACED"], "P02.L": ["REPLACED"], P04: ["REPLACED"], "P14.A.L": ["PAINT"] }, { site: "kolon" });
      const roofSheet = judgmentFromPos({ P07: ["SHEET_WELD"] }, { site: "glovis" });
      const quarterReplaced = judgmentFromPos({ "P06.R": ["WELD_CUT"] }, { site: "glovis" });
      const cases: Array<[string, Parameters<typeof checkAccident>[0], AccidentJudgment | undefined, string]> = [
        ["무사고: clean KOLON detail passes", { policy: "no_judgment" }, clean, "pass"],
        ["무사고: coarse 무사고 label is unknown (paint not recorded)", { policy: "no_judgment" }, coarseClean, "unknown"],
        ["무사고: 2 painted panels fail", { policy: "no_judgment" }, painted, "fail"],
        ["무사고: K Car clean detail is unknown (no paint symbol)", { policy: "no_judgment" }, kcarClean, "unknown"],
        ["무사고: 골격 label fails", { policy: "no_judgment" }, frame, "fail"],
        ["무사고: no record is unknown", { policy: "no_judgment" }, judgmentNone(), "unknown"],
        ["무사고: no judgment at all is unknown", { policy: "no_judgment" }, undefined, "unknown"],
        ["외판 2판 도장 이하: 2 painted pass", { policy: "paint_max", n: 2 }, painted, "pass"],
        ["외판 2판 도장 미만: 2 painted fail", { policy: "paint_max", n: 2, op: "lt" }, painted, "fail"],
        ["외판 1판 도장 이하: 2 painted fail", { policy: "paint_max", n: 1 }, painted, "fail"],
        ["외판 2판 도장 이하: coarse 무사고 is unknown", { policy: "paint_max", n: 2 }, coarseClean, "unknown"],
        ["도장 이력 없음: an exchanged door passes (외판 0판 도장)", { policy: "paint_max", n: 0 }, doorExchanged, "pass"],
        ["무사고 도장 1판: an exchanged door fails", { policy: "paint_max", n: 1, strict: true }, doorExchanged, "fail"],
        ["stored v1.8 no_paint (완전무사고): an exchanged door fails", legacy("no_paint")!, doorExchanged, "fail"],
        ["외판 1판 도장 이하: 3 exchanged outer panels and a painted frame pass", { policy: "paint_max", n: 1 }, exchangedOnly, "pass"],
        ["차대·골격 사고 없음: 판금 on the roof passes (rank 2 판금 is no 골격 사고)", { policy: "frame_clean" }, roofSheet, "pass"],
        ["차대·골격 사고 있음: an exchanged quarter panel passes", { policy: "frame_accident" }, quarterReplaced, "pass"],
        ["차대·골격 사고 있음: 골격 label passes", { policy: "frame_accident" }, frame, "pass"],
        ["차대·골격 사고 없음: 골격 label fails", { policy: "frame_clean" }, frame, "fail"],
        ["차대·골격 사고 없음: clean detail passes", { policy: "frame_clean" }, clean, "pass"],
        ["any: grade 9 still fails", { policy: "any" }, judgmentFromCoarse(9, { site: "kolon" }), "fail"],
        ["무사고 + 침수: clean detail with flood unknown", { policy: "no_judgment", flood_free: true }, judgmentFromPos({}, { site: "kolon" }), "unknown"],
      ];
      for (const [name, f, j, want] of cases) expect(checkAccident(f, j), name).toBe(want);
      expect(checkFloodFree(clean)).toBe("pass");
      expect(checkFloodFree({ ...clean, flood: true })).toBe("fail");
      expect(checkFloodFree(coarseClean)).toBe("unknown");
    });

    it("judges each counted position once with its strongest class; accessories never count, ignored types are noted", () => {
      const j = judgmentFromPos(
        { P01: ["PAINT"], "P02.L": ["SHEET_WELD", "PAINT"], "P03.F.R": ["REPLACED"], P05: ["PAINT", "REPLACED"], "P06.?": ["NEED_REPAIR"], P10: ["REPLACED"], X_BUMPER_F: ["PAINT"], "P04": ["SCRATCH"] },
        { site: "kolon" },
      );
      expect(j.judged.map((x) => [x.pos, x.class])).toEqual([["P01", "PAINT"], ["P02.L", "SHEET"], ["P03.F.R", "EXCH"], ["P05", "EXCH"], ["P06.?", "SHEET"], ["P10", "EXCH"]]);
      // 외판 도장: 후드 도장, 프론트펜더 판금, 쿼터패널 판금 (the exchanged door and P05 do not count)
      expect(j).toMatchObject({ evidence: "detail", n_min: 6, n_max: 6, outer_min: 3, outer_max: 3, exch: true, frame: true });
      expect(j.judged.filter((x) => x.classes).map((x) => [x.pos, x.classes])).toEqual([["P02.L", ["SHEET", "PAINT"]], ["P05", ["EXCH", "PAINT"]]]);
      expect(j.noted).toEqual([{ pos: "P04", part: "트렁크리드", type: "SCRATCH" }]);
      expect(judgmentFromPos({}, { site: "kolon" })).toMatchObject({ n_min: 0, n_max: 0, outer_min: 0, outer_max: 0, exch: false, frame: false });
    });

    it("scores partial C / O as weighted field agreement with any-of and the unknown credit (§4.2 examples)", () => {
      const c = { fields: { fuel_type: ["FU_DSL"], color4: ["CG_WHITE"] }, unknown_credit: 0.5 };
      const lot = (fuel: string, colour: ColorGroup | null) => ({ c: { fuel_type: [fuel], ...(colour ? { color4: [colour] } : {}) } });
      expect(partialC(c, lot("FU_DSL", "CG_WHITE"))).toBeCloseTo(1, 9);
      expect(partialC(c, lot("FU_DSL", "CG_BLACK"))).toBeCloseTo(0.8, 9);
      expect(partialC(c, lot("FU_GAS", "CG_WHITE"))).toBeCloseTo(0.2, 9);
      expect(partialC(c, lot("FU_DSL", null))).toBeCloseTo(0.9, 9);
      expect(partialC({ fields: { body_type: ["BT_SUV_M", "BT_SUV_L"] }, unknown_credit: 0.5 }, { c: { body_type: ["BT_SUV_M"] } })).toBe(1); // any of, not 0.707
      const o = { groups: [{ any_of: ["OP_SUNROOF", "OP_PANORAMA"] }, { any_of: ["OP_SMART_KEY"] }, { any_of: ["OP_NAVI"] }], unknown_credit: 0.5 };
      const opts = (present: string[], imputed: string[] = []) => ({ options: { coverage: true, present, imputed } });
      expect(partialO(o, opts(["OP_SUNROOF", "OP_NAVI"]))).toBeCloseTo(0.61 / 0.7, 9); // 0.87
      expect(partialO(o, opts(["OP_PANORAMA"]))).toBeCloseTo(0.36 / 0.7, 9); // 0.51
      expect(partialO(o, {})).toBe(0.5); // no option list
      expect(partialO(o, opts([], ["OP_SUNROOF", "OP_SMART_KEY", "OP_NAVI"]))).toBe(0.5); // imputed never counts
      expect(partialC(null, {})).toBeNull();
      // search weights T 1.0, C 0.6, O 0.3 -> shares 69.0 % · 24.8 % · 6.2 %
      expect(blendScore(1, 0, 0)).toBeCloseTo(1 / 1.45, 9);
      expect(blendScore(0, 1, 0)).toBeCloseTo(0.36 / 1.45, 9);
      expect(blendScore(0.7, null, null)).toBeCloseTo(0.7, 9);
      expect(blendScore(0.7, 0.5, null)).toBeCloseTo((0.7 + 0.36 * 0.5) / 1.36, 9);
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
        // a scripted score is the hit's similarity: T and the score alike (no soft blocks)
        const results = res.results
          .map((x) => ({ ...x, score: scores[x.lot_key] ?? x.score, block_cos: { ...x.block_cos, T: scores[x.lot_key] ?? x.block_cos["T"]! } }))
          .sort((a, b) => b.score - a.score);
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
      // the c_profile X3 returns carries body_config: a 2-seat light cargo van (VK_PASS) is in the 화물 class on it
      const van = { manufacturer_tier: ["MT_KOR_MASS"], vehicle_kind: ["VK_PASS"], body_type: ["BT_LIGHT"], body_config: ["BC_VAN"], fuel_type: ["FU_GAS"] };
      expect(cProfile(van)).toEqual(van);
      expect(lotClasses(lotCodes({ c: cProfile(van) }, null).codes)).toEqual(["light", "truck"]);
      expect(cProfileText(cProfile(van))).not.toContain("BC_VAN"); // the 모닝 example's six fields only
    });

    it("keeps only the requested class, read from X3 facts or the X5 vector; an unknown class is out", async () => {
      const { ctx } = await ctxFor();
      const w = world();
      const q = inquiry({ text: "SUV 2020 diesel 찾습니다", body_types: ["suv"], year_min: 2020 });
      const r = await target(q, ctx, { search: w.search, embedder: w.embedder, lots: w.lotSource }, NOW, open);
      const req = w.search.requests[0]!;
      expect(req.filters.scope).toEqual({ families: [], makers: [], classes: ["suv"], generations: [], on_unknown: "exclude" });
      // a class-only request is searched on C values only: no T chunk, no T gate (G2 class mode)
      expect([req.mode, req.chunks.length, req.blocks_present.includes("T")]).toEqual(["class", 0, false]);
      expect(r).toMatchObject({ mode: "class", anything_basis: null, threshold: { gated: false, cut: null } });
      expect(r.scope).toMatchObject({ classes: ["suv"], class_only: true, unresolved: [] });
      // the class filter is the gate (the search side applies it); ties rotate over 차종·세대 nodes, ≤ 2 per node per pass
      const keys = r.lots.map((l) => l.lot_key);
      expect(new Set(keys)).toEqual(new Set(["VT001", "VT002", "VT003", "VT004", "VS001", "VQ001"]));
      expect(new Set(keys.slice(0, 4).filter((k) => k.startsWith("VT"))).size).toBe(2); // first pass: 2 Tucsons, then the Sorento and the QM6
      expect(keys.slice(0, 4)).toEqual(expect.arrayContaining(["VS001", "VQ001"]));
      for (const l of r.lots) expect(l.reasons).toEqual(expect.arrayContaining(["class suv", expect.stringContaining("class-only request")]));
      expect(r.excluded.filter((x) => x.reason === "BELOW_THRESHOLD")).toEqual([]);
      for (const key of ["VA001", "VA002", "VG001"]) expect(r.lots.map((l) => l.lot_key)).not.toContain(key);
      // without X5 there is no vector to read the QM6 class from: unknown, so out of scope
      const noX5 = await target(q, ctx, { search: w.search, embedder: w.embedder }, NOW, open);
      expect(noX5.excluded).toContainEqual({ lot_key: "VQ001", reason: "MODEL_SCOPE" });
      expect(noX5.lots.map((l) => l.lot_key)).not.toContain("VQ001");
    });

    it("keeps sibling Mercedes classes out of an S / C / E-class scope and puts cargo vans in a cargo-van request's scope", () => {
      const parse = (t: string) => new RuleBasedInquiryParser().parse(t, "C1", { now: NOW });
      const listing = (maker: string, model: string) => ({ year: 2021, maker, model, fuel: null, mileage_km: null, auction_house: null, lot_no: null, auction_date: null });
      const sClass = modelScope(parse("벤츠 S클래스 2021년식"));
      expect(sClass).toMatchObject({ families: ["s-class"], makers: ["mercedes"] });
      expect(inScope(sClass, listing("벤츠", "S클래스"), null)).toBe(true);
      for (const sibling of ["GLS클래스", "SLC클래스", "CLE클래스", "CLE-클래스", "GLE클래스"]) expect(inScope(sClass, listing("벤츠", sibling), null), sibling).toBe(false);
      // 스타렉스 밴 / cargo van: the cargo lots (VK_TRUCK) are in scope, the passenger 승합 lots are not
      const cargo = modelScope(parse("스타렉스 밴 3인승 2018"));
      expect(cargo.classes).toEqual(["truck"]);
      expect(inScope(cargo, listing("현대", "그랜드 스타렉스"), lotClasses({ vehicle_kind: ["VK_TRUCK"], body_type: ["BT_RV"] }))).toBe(true);
      expect(inScope(cargo, listing("현대", "그랜드 스타렉스"), lotClasses({ vehicle_kind: ["VK_VAN"], body_type: ["BT_RV"] }))).toBe(false);
      expect(modelScope(parse("Staria cargo van 3 seats")).classes).toEqual(["truck"]);
      // a free-text body type named like an Object.prototype member is unresolved, never a class
      expect(modelScope(inquiry({ body_types: ["constructor", "__proto__", "hasOwnProperty"] }))).toMatchObject({ classes: [], unresolved: ["constructor", "__proto__", "hasownproperty"] });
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
      expect(r.threshold).toEqual({ gated: true, ungated: null, fingerprint: FIXTURE_RELEASE.embedder_fingerprint, scope: "fingerprint", abs: 0.3, rel: 0.55, top: 0.8, cut: expect.closeTo(0.44, 9) });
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

    it("puts no T floor on a query T that AUTO AUCTION ANALYSIS compared with lot T of another embedder (Q70)", async () => {
      const { ctx } = await ctxFor();
      const w = world();
      // the stand-in T on the MQ path (no embedder sidecar, Q63): AAA's cosines between it and its own lot T are noise
      const scores = { VT001: 0.05, VT002: -0.02, VT003: 0.01, VT004: -0.08, VS001: 0.07 };
      const gate = { score_thresholds: { default: { abs: 0.4, rel: 0.55 }, by_fingerprint: {} } };
      const foreign: SearchClient = {
        async search(req) {
          const res = await scripted(w, scores).search(req);
          return { ...res, observed: { ...res.observed, embedder_fingerprint_match: false } };
        },
      };
      const q = inquiry({ text: "Hyundai Tucson 2020", models: ["tucson"] });
      const r = await target(q, ctx, { search: foreign, embedder: w.embedder }, NOW, gate);
      expect(r.threshold).toMatchObject({ gated: false, ungated: "embedder", cut: null, top: 0.05 });
      expect(r.excluded.filter((x) => x.reason === "BELOW_THRESHOLD")).toEqual([]);
      // the scope still decides: the Tucsons are offered, the Sorento is not
      expect(r.lots.map((l) => l.lot_key).sort()).toEqual(["VT001", "VT002", "VT003", "VT004"]);
      expect(r.excluded).toContainEqual({ lot_key: "VS001", reason: "MODEL_SCOPE" });
      expect(thresholdText(r.threshold, (n) => n.toFixed(3))).toMatch(/^기준 미적용 — 질의 T 가 AAA 출품 T 와 다른 임베더\(지문 다름\)/);
      expect(thresholdText({ ...r.threshold, fingerprint: TRIAL_STANDIN_FINGERPRINT }, (n) => n.toFixed(3))).toContain("시험용 해시 · 임베더 사이드카 없음, Q63");
      // the same scores from the same embedder: the floor holds and sales is told why
      const same = await target(q, ctx, { search: scripted(w, scores), embedder: w.embedder }, NOW, gate);
      expect(same.threshold).toMatchObject({ gated: true, ungated: null });
      expect(same.lots).toEqual([]);
      expect(same.queued_for_sales).toEqual([{ customer_id: "C002", reason: "BELOW_THRESHOLD" }]);
      // class and anything requests carry no T to gate on, whatever the embedder
      const cls = await target(inquiry({ text: "SUV 아무거나", body_types: ["suv"] }), ctx, { search: foreign, embedder: w.embedder }, NOW, gate);
      expect(cls.threshold).toMatchObject({ gated: false, ungated: "mode" });
      expect(thresholdText(cls.threshold, (n) => n.toFixed(3))).toBe("기준 없음 — 차종만 지정·아무거나 요청은 T 유사도 기준을 쓰지 않음");
    });

    it("reads the T similarity, so a colour or option wish never moves the calibrated floor", async () => {
      const { ctx } = await ctxFor();
      const w = world();
      const gate = { score_thresholds: { default: { abs: 0.4, rel: 0.55 }, by_fingerprint: {} } };
      // blended scores (soft colour blocks with no colour data) next to their T similarity
      const hits: Record<string, { score: number; T: number }> = { VT001: { score: 0.62, T: 0.6 }, VT002: { score: 0.41, T: 0.38 }, VT003: { score: 0.39, T: 0.45 }, VT004: { score: 0.5, T: 0.48 } };
      const blended: SearchClient = {
        async search(req) {
          const res = await w.search.search(req);
          const results = res.results.map((x) => (hits[x.lot_key] ? { ...x, score: hits[x.lot_key]!.score, block_cos: { ...x.block_cos, T: hits[x.lot_key]!.T, C: 0.5 } } : x)).sort((a, b) => b.score - a.score);
          return { ...res, results: results.map((x, i) => ({ ...x, rank: i + 1 })) };
        },
      };
      const q = inquiry({ text: "Hyundai Tucson 2020 흰색 선호", models: ["tucson"], colors: [{ group: "CG_WHITE", need: "prefer", term: "흰색" }] });
      const r = await target(q, ctx, { search: blended, embedder: w.embedder }, NOW, gate);
      expect(w.search.requests.at(-1)!.profile).toBe("search");
      expect(r.threshold).toMatchObject({ abs: 0.4, top: 0.6, cut: 0.4 });
      expect(r.excluded).toContainEqual({ lot_key: "VT002", reason: "BELOW_THRESHOLD" }); // score 0.41, T 0.38
      expect(r.lots.map((l) => l.lot_key)).toContain("VT003"); // score 0.39, T 0.45
      expect(gateScore({ score: 0.5, block_cos: {} })).toBe(0.5); // a reply without T: its score
      expect(hitScoreText({ score: 0.41, gate: 0.38 }, (n) => n.toFixed(3))).toBe("0.410 (T 0.380)");
      expect(hitScoreText({ score: 0.41, gate: 0.41 }, (n) => n.toFixed(3))).toBe("0.410");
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

      // consent withdrawals (crm_consents): a similar customer who opted out of offers gets no plan; the inquirer
      // who said STOP after asking goes to sales as OPTED_OUT; a STOP before the inquiry does not stop the answer
      const withdrawn = await target(q, { ...ctx, optedOut: new Map([["C911", { scope: "marketing", at: "2026-09-01T00:00:00Z" }], ["C910", { scope: "all", at: "2026-10-10T08:40:00Z" }]]) }, { search: w.search, embedder: w.embedder }, NOW, cfg);
      expect(withdrawn.dispatches.map((d) => d.recipient_ids)).toEqual([["C912"]]);
      expect(withdrawn.queued_for_sales).toEqual([{ customer_id: "C910", reason: "OPTED_OUT" }]);
      const earlier = await target(q, { ...ctx, optedOut: new Map([["C910", { scope: "all", at: "2026-10-01T00:00:00Z" }]]) }, { search: w.search, embedder: w.embedder }, NOW, cfg);
      expect(earlier.dispatches.map((d) => d.recipient_ids)).toEqual([["C910"], ["C911"], ["C912"]]);
      // every recipient's body is grouped 차종·세대 > 하위군; the plan's lot keys and X4 items follow its numbering
      for (const d of r.dispatches) {
        expect(d.body).toMatch(/\n■ .+\n {3}1\. /);
        expect(d.items.map((i) => i.lot_key)).toEqual(d.lot_keys);
        expect(DispatchMessage.safeParse({ ...d, items: d.items }).success).toBe(true);
        expect(`${d.subject}\n${d.body}`).not.toMatch(/Test Auction|2026-10-11|\blot\b/);
      }
    });

    it("groups the picks 차종·세대 > 하위군 in display order: one numbering, lot keys and X4 items in that order, cluster names never shown", async () => {
      const vs = [syntheticVehicle("VG001", "hyundai", "tucson", 2021, 40_000, 20_000_000), syntheticVehicle("VG002", "kia", "sportage", 2021, 42_000, 20_000_000), syntheticVehicle("VG003", "hyundai", "tucson", 2020, 50_000, 19_000_000), syntheticVehicle("VG004", "hyundai", "tucson", 2019, 60_000, 18_000_000)];
      const w = worldOf(vs);
      const tucson = { key: "현대|투싼|디 올 뉴 투싼|디젤|A/T", label: "투싼 › 디 올 뉴 투싼 · 디젤 A/T" };
      const sub = (drive: string) => ({ key: `drive=${drive}&seats=5인승&cc=2.0`, label: drive, values: { drive, seats: "5인승", cc: "2.0" } });
      const groups: Record<string, SearchResult["group"]> = {
        VG001: { node: tucson, sub: sub("4WD"), clusters: [{ id: 21, name: "VIP 알마티 고객군 투싼", customer_label: null }], source: "aaa" },
        VG003: { node: tucson, sub: sub("2WD"), clusters: [{ id: 22, name: "투싼 낙찰 1,500~2,000만", customer_label: "가성비 추천" }], source: "aaa" },
        VG004: { node: tucson, sub: sub("4WD"), clusters: [], source: "aaa" },
        VG002: { node: { key: "기아|스포티지|스포티지 더 볼드|디젤|A/T", label: "스포티지 › 스포티지 더 볼드 · 디젤 A/T" }, sub: null, clusters: [], source: "aaa" },
      };
      const names: Record<string, [string, string, string]> = { VG001: ["현대", "투싼", "디 올 뉴 투싼"], VG003: ["현대", "투싼", "디 올 뉴 투싼"], VG004: ["현대", "투싼", "디 올 뉴 투싼"], VG002: ["기아", "스포티지", "스포티지 더 볼드"] };
      // ranks interleave the nodes: tucson 4WD, sportage, tucson 2WD, tucson 4WD
      const scores: Record<string, number> = { VG001: 0.9, VG002: 0.85, VG003: 0.8, VG004: 0.75 };
      const search: SearchClient = {
        async search(req) {
          const res = await w.search.search(req);
          const results = res.results
            .map((x) => ({ ...x, score: scores[x.lot_key]!, block_cos: { T: scores[x.lot_key]! }, details: { ...x.details, maker: names[x.lot_key]![0], name: { family: names[x.lot_key]![1], gen: names[x.lot_key]![2], trim: null } }, group: groups[x.lot_key]! }))
            .sort((a, b) => b.score - a.score);
          return { ...res, results: results.map((x, i) => ({ ...x, rank: i + 1 })) };
        },
      };
      const people = [Customer.parse({ customer_id: "C920", name: "Delta Test Motors", channel: "whatsapp", language: "ko" })];
      const ctx: TargetingContext = { customers: new Map(people.map((c) => [c.customer_id, c])), profiles: new Map(), customerClusters: [], affinity: {}, lotBoost: {}, lastInbound: new Map([["C920", "2026-10-10T08:00:00Z"]]) };
      const q = Inquiry.parse({ inquiry_id: "QG1", customer_id: "C920", created_at: "2026-10-10T08:30:00Z", text: "투싼 스포티지 디젤", models: ["tucson", "sportage"] });
      const r = await target(q, ctx, { search, embedder: w.embedder }, NOW, cfg);
      expect(r.lots.map((l) => l.lot_key)).toEqual(["VG001", "VG002", "VG003", "VG004"]); // the CRM ranking is unchanged
      expect(r.lots[0]!.group).toMatchObject({ node_key: tucson.key, sub_label: "4WD", clusters: [{ id: 21, name: "VIP 알마티 고객군 투싼", customer_label: null }] });
      const d = r.dispatches[0]!;
      expect(d.lot_keys).toEqual(["VG001", "VG004", "VG003", "VG002"]);
      expect(d.items.map((i) => [i.lot_key, i.group.sub_label, i.group.cluster_label])).toEqual([
        ["VG001", "4WD", null],
        ["VG004", "4WD", null],
        ["VG003", "2WD", "가성비 추천"],
        ["VG002", null, null],
      ]);
      expect(d.body).toMatch(/■ 현대 투싼 › 디 올 뉴 투싼 · 디젤 A\/T\n {2}▸ 4WD\n {3}1\. 현대 투싼 디 올 뉴 투싼 · 2021년식 .*\n {3}2\. 현대 투싼 디 올 뉴 투싼 · 2019년식 .*\n {2}▸ 2WD\n {3}3\. .*가성비 추천 · 가격 .*\n■ 기아 스포티지 › 스포티지 더 볼드 · 디젤 A\/T\n {3}4\. /);
      expect(d.body).not.toMatch(/VIP 알마티|1,500~2,000만|Test Auction|2026-10-11/);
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

describe("METHOD 3 - search modes, 차종·세대 scope and seats (G2)", () => {
  const open = { score_thresholds: { default: { abs: null, rel: 0 }, by_fingerprint: {} } };
  const parse = (t: string, id = "QG1") => new RuleBasedInquiryParser().parse(t, "C002", { now: NOW, inquiry_id: id });
  const base = (o: Partial<Inquiry>) => Inquiry.parse({ inquiry_id: "QM", customer_id: "C002", created_at: "2026-10-10T08:30:00Z", ...o });
  const ctxOf = (profiles = new Map<string, CustomerProfile>()): TargetingContext => ({
    customers: new Map(customers.map((c) => [c.customer_id, c])),
    profiles,
    customerClusters: [],
    affinity: {},
    lotBoost: {},
    lastInbound: new Map(customers.map((c) => [c.customer_id, "2026-10-10T08:00:00Z"])),
  });
  /** A search client whose X3 details (and optionally groups) are replaced per lot. */
  const withDetails = (w: ReturnType<typeof worldOf>, over: Record<string, Partial<SearchResult["details"]>>, groups: Record<string, SearchResult["group"]> = {}): SearchClient => ({
    async search(req) {
      const res = await w.search.search(req);
      return {
        ...res,
        results: res.results.map((x) => {
          const details = { ...x.details, ...(over[x.lot_key] ?? {}) };
          return { ...x, details, group: Object.hasOwn(groups, x.lot_key) ? groups[x.lot_key]! : recomputeGroup(groupInputFromDetails(details, null)) };
        }),
      };
    },
  });

  it("classifies a request: spec, model, class, anything - first match wins", () => {
    expect(searchMode(parse("쏘렌토 MQ4 디젤 2021년식 흰색 2.2 오토 7인승 5만km"))).toBe("spec");
    expect(searchMode(parse("쏘렌토 디젤 2021년식 이상 5만km 이하"))).toBe("model"); // bounds, not point values
    expect(searchMode(parse("현대 아무거나"))).toBe("model"); // a maker scope
    expect(searchMode(parse("BMW E90 diesel"))).toBe("model"); // a generation code
    expect(searchMode(parse("SUV 아무거나"))).toBe("class");
    expect(searchMode(parse("경차 자동 흰색"))).toBe("class");
    expect(searchMode(parse("국산 디젤 2000만원 이하"))).toBe("class"); // C values only
    expect(searchMode(parse("아무거나 추천해주세요"))).toBe("anything");
    expect(searchMode(parse("예산 2000만원 2019년 이상 무사고"))).toBe("anything"); // no vehicle word at all
    // 아무거나 with C values but no class is the user's 아무거나 rule, not a class request
    expect(searchMode(parse("디젤 아무거나"))).toBe("anything");
    expect(searchMode(parse("국산 아무거나 추천"))).toBe("anything");
    expect(searchMode(parse("중고경차 아무거나"))).toBe("class");
    expect(searchMode(base({ spec: { maker: "기아", name: "쏘렌토", year: 2021 } }))).toBe("spec");
    expect(pointDetails(parse("쏘렌토 2021년식 8만km 디젤 오토"))).toEqual(["year", "km", "fuel", "transmission"]);
    expect([pointMileage("주행 8만km 이하"), pointMileage("under 80,000 km"), pointMileage("8만 km, 예산 3000만원 이하")]).toEqual([false, false, true]);
  });

  it("sends a spec request with the lot-form sentence, N values and soft fuel / transmission / colour, gated in scope", async () => {
    const w = worldOf([syntheticVehicle("VP001", "kia", "sorento", 2021, 50_000, 30_000_000)]);
    const r = await target(parse("쏘렌토 MQ4 디젤 2021년식 흰색 2.2 오토 7인승 5만km"), ctxOf(), { search: w.search, embedder: w.embedder }, NOW, open);
    const req = w.search.requests[0]!;
    expect(req.mode).toBe("spec");
    expect(req.spec).toEqual({ maker: "기아", name: "쏘렌토 MQ4", first_registration: null, year: 2021, km: 50_000, color4: "CG_WHITE", color_raw: "흰색", fuel: "FU_DSL", cc: 2200, transmission: "TR_AT", seats: 7 });
    expect(specSentence(req.spec!)).toBe("2021년식 기아 쏘렌토 MQ4. 디젤, 자동(토크컨버터), 배기량 2,200cc, 7인승.");
    expect(req.n_block).toEqual({ values: { year: 2021, km: 50_000, cc: 2200, seats: 7 } });
    expect(req.c_block!.fields).toEqual({ color4: ["CG_WHITE"], fuel_type: ["FU_DSL"], transmission: ["TR_AT", "TR_CVT", "TR_DCT", "TR_SAT", "TR_RED"] });
    expect(req.blocks_present).toEqual(["T", "C", "N"]);
    expect([req.profile, req.chunks.length, req.chunks[0]!.header.source]).toEqual(["search", 1, "spec"]);
    expect(req.filters.scope!.generations.map((g) => g.codes)).toEqual([["MQ4"]]);
    expect(r).toMatchObject({ mode: "spec", threshold: { gated: true } });
    // a form spec folds into the scope and filters too
    const form = await target(base({ spec: { maker: "기아", name: "쏘렌토", year: 2021, km: 60_000, fuel: "디젤", transmission: "오토" } }), ctxOf(), { search: w.search, embedder: w.embedder }, NOW, open);
    const freq = w.search.requests[1]!;
    expect(freq.filters.scope).toMatchObject({ families: ["sorento"], makers: ["kia"] });
    expect([freq.filters.year_min, freq.filters.year_max, freq.spec?.fuel, freq.spec?.transmission]).toEqual([2020, 2022, "FU_DSL", "TR_AT"]);
    expect(form.mode).toBe("spec");
  });

  it("answers a class-only request on C values: no T gate, ≤ 2 per 차종·세대 node per pass, the C 블록 정규화 값 per pick", async () => {
    const vs = [
      ...[2022, 2021, 2020].map((y, i) => syntheticVehicle(`VMO0${i + 1}`, "kia", "morning", y, 30_000, 9_000_000, "gasoline")),
      syntheticVehicle("VRA01", "kia", "ray", 2019, 30_000, 9_000_000, "gasoline"),
      syntheticVehicle("VSP01", "chevrolet", "spark", 2018, 30_000, 7_000_000, "gasoline"),
      syntheticVehicle("VTU01", "hyundai", "tucson", 2021, 30_000, 19_000_000),
    ];
    const w = worldOf(vs);
    // the user's 모닝 example: 국산 대중 | 승용 | 경차 | 가솔린 | 자동 | 유채색
    const morning = { manufacturer_tier: ["MT_KOR_MASS"], vehicle_kind: ["VK_PASS"], body_type: ["BT_LIGHT"], fuel_type: ["FU_GAS"], transmission: ["TR_AT"], color4: ["CG_CHROMATIC"] };
    w.search.facts.set("VMO01", { c: morning });
    const r = await target(parse("경차 추천 부탁드립니다"), ctxOf(), { search: w.search, embedder: w.embedder }, NOW, open);
    const req = w.search.requests[0]!;
    expect([req.mode, req.chunks.length, req.filters.scope?.classes]).toEqual(["class", 0, ["light"]]);
    expect(r.threshold).toMatchObject({ gated: false, cut: null });
    expect(r.lots.map((l) => l.lot_key)).toEqual(["VMO01", "VMO02", "VRA01", "VSP01", "VMO03"]);
    expect(r.lots[0]!.c_profile).toEqual(morning);
    expect(r.lots[0]!.reasons).toContain("C: 제조사 티어 국산 대중 | 종별(자동차관리법 분류) 승용 | 차종(크기·형태) 경차 | 연료·동력 가솔린 | 변속기 자동(토크컨버터) | 색상군 유채색·기타");
    // 국산 / 수입, fuel, transmission and the SUV size are soft C values of a class request
    await target(parse("국산 소형 SUV 디젤 자동"), ctxOf(), { search: w.search, embedder: w.embedder }, NOW, open);
    expect(w.search.requests[1]!.c_block!.fields).toEqual({
      manufacturer_tier: ["MT_KOR_MASS", "MT_KOR_PREM"],
      fuel_type: ["FU_DSL"],
      transmission: ["TR_AT", "TR_CVT", "TR_DCT", "TR_SAT", "TR_RED"],
      body_type: ["BT_SUV_S"],
    });
  });

  it("keeps the fuel and transmission named with a class soft (ranked, never a constraint) and says when a pick misses them", async () => {
    const vs = [
      syntheticVehicle("VLG01", "kia", "morning", 2022, 20_000, 9_000_000, "gasoline"),
      syntheticVehicle("VLG02", "kia", "ray", 2021, 25_000, 9_500_000, "gasoline"),
      syntheticVehicle("VLL01", "kia", "morning", 2019, 50_000, 7_000_000, "lpg"),
    ];
    const w = worldOf(vs);
    const light = (fuel: string) => ({ c: { manufacturer_tier: ["MT_KOR_MASS"], vehicle_kind: ["VK_PASS"], body_type: ["BT_LIGHT"], fuel_type: [fuel], transmission: ["TR_AT"] } });
    w.search.facts.set("VLG01", light("FU_GAS"));
    w.search.facts.set("VLG02", light("FU_GAS"));
    w.search.facts.set("VLL01", light("FU_LPG"));
    const r = await target(parse("LPG 경차"), ctxOf(), { search: w.search, embedder: w.embedder }, NOW, open);
    expect(r.mode).toBe("class");
    // the LPG lot is the most similar, the gasoline ones still come (a soft value never drops a lot), flagged
    expect(r.lots.map((l) => l.lot_key)).toEqual(["VLL01", "VLG01", "VLG02"]);
    expect(r.lots[1]!.reasons).toContain("선호 C 불일치: 연료·동력 LPG/가솔린+LPG(겸용)");
    expect(r.lots[0]!.reasons.some((x) => x.startsWith("선호 C 불일치"))).toBe(false);
    // a named transmission is a soft C value too: no X2 exclusion in class mode
    await target(parse("경차 수동"), ctxOf(), { search: w.search, embedder: w.embedder }, NOW, open);
    expect(w.search.requests[1]!.filters.exclude_codes).toEqual({});
    expect(w.search.requests[1]!.c_block!.fields.transmission).toEqual(["TR_MT"]);
  });

  it("restricts a 아무거나 pool to the fuel and 국산 / 수입 it names: X2 exclusions, the tier checked again on the C codes", async () => {
    const vs = [
      syntheticVehicle("VKD01", "kia", "sorento", 2021, 30_000, 25_000_000, "diesel"),
      syntheticVehicle("VKG01", "hyundai", "avante", 2021, 30_000, 15_000_000, "gasoline"),
      syntheticVehicle("VBD01", "bmw", "5 series", 2020, 40_000, 30_000_000, "diesel"),
    ];
    const w = worldOf(vs);
    w.search.facts.set("VKD01", { c: { manufacturer_tier: ["MT_KOR_MASS"], fuel_type: ["FU_DSL"] } });
    w.search.facts.set("VKG01", { c: { manufacturer_tier: ["MT_KOR_MASS"], fuel_type: ["FU_GAS"] } });
    w.search.facts.set("VBD01", { c: { manufacturer_tier: ["MT_EU_PREM"], fuel_type: ["FU_DSL"] } });
    // a stand-in that ignores the exclusions and returns the C codes: the CRM checks fuel and tier again
    const loose: SearchClient = { async search(q) {
      const res = await w.search.search(q);
      return { ...res, results: res.results.map((x) => ({ ...x, c_profile: w.search.facts.get(x.lot_key)!.c })) };
    } };
    const r = await target(parse("국산 디젤 아무거나", "QP-1"), ctxOf(), { search: loose, embedder: w.embedder }, NOW, open);
    const req = w.search.requests[0]!;
    expect([req.mode, req.anything?.basis]).toEqual(["anything", "random"]);
    expect(req.filters.exclude_codes.fuel_type).not.toContain("FU_DSL");
    expect(req.filters.exclude_codes.fuel_type).toContain("FU_GAS");
    expect(req.filters.exclude_codes.manufacturer_tier).toEqual(["MT_EU_PREM", "MT_EU_MASS", "MT_JP", "MT_US", "MT_EV", "MT_EXOTIC"]);
    expect(r.lots.map((l) => l.lot_key)).toEqual(["VKD01"]);
    expect(r.excluded).toEqual(expect.arrayContaining([{ lot_key: "VBD01", reason: "REQUIREMENTS" }, { lot_key: "VKG01", reason: "CONSTRAINTS" }]));
  });

  describe("아무거나", () => {
    const vs = [
      ...[1, 2, 3].map((i) => syntheticVehicle(`VMO0${i}`, "kia", "morning", 2021, 20_000 + i * 1_000, 9_000_000, "gasoline")),
      ...[1, 2, 3].map((i) => syntheticVehicle(`VTU0${i}`, "hyundai", "tucson", 2021, 40_000 + i * 1_000, 19_000_000)),
      ...[1, 2].map((i) => syntheticVehicle(`VSO0${i}`, "hyundai", "sonata", 2021, 50_000 + i * 1_000, 16_000_000, "gasoline")),
    ];
    const bought = syntheticVehicle("VMO00", "kia", "morning", 2020, 30_000, 9_000_000, "gasoline");
    /** A customer who bought a 모닝: preference vector from the lot, group preferences from the group stored with it. */
    const buyer = (w: ReturnType<typeof worldOf>) => {
      const group = vehicleGroup(recomputeGroup(groupInputFromDetails(fixtureDetails(bought), fixtureFacts(bought)?.c ?? null)));
      return buildProfiles(
        {
          customers: customers.filter((c) => c.customer_id === "C002"),
          inquiries: [],
          purchases: [Purchase.parse({ purchase_id: "P-M", customer_id: "C002", vehicle_id: "VMO00", price: 9_000_000, purchased_at: "2026-10-01T00:00:00Z", lot_key: "VMO00" })],
          feedback: [],
          lots: new Map([["VMO00", fixtureLot(bought, w.embedder)]]),
          inquiryT: new Map(),
          groups: new Map([["VMO00", group]]),
          releaseId: FIXTURE_RELEASE.release_id,
          now: NOW,
        },
        cfg,
      );
    };

    it("builds group preferences from purchases, reactions and the generations an inquiry names", () => {
      const w = worldOf(vs);
      const p = buyer(w).get("C002")!;
      expect(p.has_history).toBe(true);
      expect(p.group_prefs).toEqual({ "FAMILY:morning": 1, "NODE:kia|morning|": 1, "SUB:kia|morning||van=승용": 1 });
      expect(groupPreference(p.group_prefs, groupPrefKeys({ node_key: "kia|morning||가솔린|A/T", sub_key: null, cluster_ids: [] }, "morning"))).toBe(1);
      expect(groupPreference(p.group_prefs, groupPrefKeys({ node_key: "hyundai|tucson||디젤|A/T", sub_key: null, cluster_ids: [7] }, "tucson"))).toBeNull();
      // an inquiry naming a generation weighs its stems and family; a rejected lot weighs its groups down
      const q = Inquiry.parse({ ...parse("쏘렌토 MQ4 디젤"), customer_id: "C002", created_at: "2026-10-09T00:00:00Z" });
      const rejected = FeedbackEvent.parse({ event_id: "F1", customer_id: "C002", outcome: "rejected", lot_key: "VTU01", created_at: "2026-10-09T00:00:00Z" });
      const tucson = vehicleGroup(recomputeGroup(groupInputFromDetails(fixtureDetails(vs[3]!), null)));
      const prefs = buildProfiles(
        { customers: customers.filter((c) => c.customer_id === "C002"), inquiries: [q], purchases: [], feedback: [rejected], lots: new Map(), inquiryT: new Map(), groups: new Map([["VTU01", tucson]]), releaseId: FIXTURE_RELEASE.release_id, now: NOW },
        cfg,
      ).get("C002")!.group_prefs!;
      expect(prefs["FAMILY:sorento"]).toBe(1);
      expect(prefs["NODE:기아|쏘렌토|신형쏘렌토mq4"]).toBe(1);
      expect(prefs["NODE:hyundai|tucson|"]).toBeLessThan(0);
      // the most specific level the lot matches decides: a liked family never hides a rejected 차종·세대 (클러스터 >
      // 하위군 > 차종·세대 > 차종)
      const liked = { "FAMILY:tucson": 1, "NODE:현대|투싼|디올뉴투싼": -0.18, "CLUSTER:7": 0.5 };
      const nx4 = (clusters: number[]) => groupPrefKeys({ node_key: "현대|투싼|디올뉴투싼|디젤|A/T", sub_key: null, cluster_ids: clusters }, "tucson");
      expect(groupPreference(liked, nx4([]))).toBe(-0.18);
      expect(groupPreference(liked, nx4([7]))).toBe(0.5);
      expect(groupPreference(liked, groupPrefKeys({ node_key: "현대|투싼|올 뉴 투싼|디젤|A/T", sub_key: null, cluster_ids: [] }, "tucson"))).toBe(1);
    });

    it("case 1 (customer data): searches on the preference T, adds the group bonus, no T gate", async () => {
      const w = worldOf(vs);
      const r = await target(parse("아무거나 추천해주세요", "QA-1"), ctxOf(buyer(w)), { search: w.search, embedder: w.embedder, lots: w.lotSource }, NOW, open);
      const req = w.search.requests[0]!;
      expect([req.mode, req.anything?.basis, req.chunks.length, req.chunks[0]!.header.source]).toEqual(["anything", "preference", 1, "customer-preference"]);
      expect(r).toMatchObject({ mode: "anything", anything_basis: "preference", threshold: { gated: false } });
      // a customer who bought a 모닝 sees the 모닝 first
      expect(r.lots.slice(0, 3).map((l) => l.lot_key).sort()).toEqual(["VMO01", "VMO02", "VMO03"]);
      expect(r.lots[0]!.reasons).toEqual(expect.arrayContaining(["고객 선호(구매·문의 이력) 기반", "group preference +0.30"]));
      // group preferences alone (no preference vector) still count as customer data: AAA draws, the CRM orders the
      // draw by them - labelled as customer data, never as "고객 데이터 없음"
      const only = new Map([["C002", { ...buyer(w).get("C002")!, preference: null, has_history: false }]]);
      const g = await target(parse("아무거나", "QA-2"), ctxOf(only), { search: w.search, embedder: w.embedder }, NOW, { ...open, group_pref_lambda: 1 });
      expect([w.search.requests[1]!.anything?.basis, g.anything_basis]).toEqual(["random", "group"]);
      expect(g.lots.slice(0, 3).every((l) => l.label.includes("morning"))).toBe(true);
      expect(g.lots[0]!.reasons).toContain("고객 그룹 선호 기반(선호 벡터 없음)");
      expect(g.lots.some((l) => l.reasons.includes("무작위 추천(고객 데이터 없음)"))).toBe(false);
      expect(modeText(g)).toContain("고객 데이터 있음(그룹 선호만");
    });

    it("case 2 (no data): a draw seeded by the inquiry id, kept in AAA's order, not reranked", async () => {
      const w = worldOf(vs);
      const ctx = ctxOf();
      const order: string[][] = [];
      const capture: SearchClient = {
        async search(req) {
          const res = await w.search.search(req);
          order.push(res.results.map((x) => x.lot_key));
          return res;
        },
      };
      const a = await target(parse("아무거나 추천해주세요", "QR-1"), ctx, { search: capture, embedder: w.embedder, lots: w.lotSource }, NOW, open);
      const b = await target(parse("아무거나 추천해주세요", "QR-1"), ctx, { search: capture, embedder: w.embedder, lots: w.lotSource }, NOW, open);
      expect(w.search.requests[0]!.anything).toEqual({ basis: "random", seed: "QR-1", per_group: 1 });
      expect(w.search.requests[0]!.chunks).toEqual([]);
      expect(a.lots.map((l) => l.lot_key)).toEqual(b.lots.map((l) => l.lot_key));
      expect(a.lots.map((l) => l.lot_key)).toEqual(order[0]!.filter((k) => a.lots.some((l) => l.lot_key === k)));
      expect(a.lots.every((l) => l.reasons.includes("무작위 추천(고객 데이터 없음)") && l.profile_similarity === 0)).toBe(true);
      expect(a).toMatchObject({ anything_basis: "random", threshold: { gated: false } });
    });
  });

  it("keeps a generation scope to its 세대 stems: an unknown 세대 inside the span is 미확인, outside is out", async () => {
    const vs = [
      syntheticVehicle("VG401", "kia", "sorento", 2021, 40_000, 25_000_000),
      syntheticVehicle("VG402", "kia", "sorento", 2023, 20_000, 30_000_000),
      syntheticVehicle("VG403", "kia", "sorento", 2022, 30_000, 28_000_000),
      syntheticVehicle("VGU01", "kia", "sorento", 2019, 60_000, 18_000_000),
      syntheticVehicle("VGN01", "kia", "sorento", 2021, 45_000, 24_000_000),
      syntheticVehicle("VGN02", "kia", "sorento", 2015, 120_000, 9_000_000),
    ];
    const w = worldOf(vs);
    const kia = (gen: string | null) => ({ maker: "기아", name: { family: "쏘렌토", gen, trim: null } });
    const search = withDetails(w, { VG401: kia("신형쏘렌토(MQ4)"), VG402: kia("더 뉴쏘렌토(MQ4)"), VG403: kia("MQ4"), VGU01: kia("더 뉴쏘렌토"), VGN01: kia(null), VGN02: kia(null) });
    const r = await target(parse("쏘렌토 MQ4 디젤"), ctxOf(), { search, embedder: w.embedder }, NOW, open);
    expect(w.search.requests[0]!.filters.scope!.generations).toEqual([expect.objectContaining({ family: "sorento", codes: ["MQ4"], years: [2020, null] })]);
    expect(r.lots.map((l) => l.lot_key).sort()).toEqual(["VG401", "VG402", "VG403", "VGN01"]);
    for (const key of ["VGU01", "VGN02"]) expect(r.excluded).toContainEqual({ lot_key: key, reason: "MODEL_SCOPE" });
    expect(r.lots.find((l) => l.lot_key === "VGN01")!.reasons).toContain("미확인: 세대 (MQ4)");
    expect(r.lots.find((l) => l.lot_key === "VG401")!.reasons).toContain("generation 신형쏘렌토(MQ4)");
    // an ambiguous name without a year: the union, and the approver is told; a 세대 of just "MQ4" or none cannot
    // tell the phase (미확인), the MQ4 base phase is out
    const amb = await target(parse("더 뉴 쏘렌토 디젤"), ctxOf(), { search, embedder: w.embedder }, NOW, open);
    expect(amb.lots.map((l) => l.lot_key).sort()).toEqual(["VG402", "VG403", "VGN01", "VGU01"]);
    expect(amb.excluded).toContainEqual({ lot_key: "VG401", reason: "MODEL_SCOPE" });
    for (const key of ["VG403", "VGN01"]) expect(amb.lots.find((l) => l.lot_key === key)!.reasons, key).toContain("미확인: 세대 (UM, MQ4)");
    expect(amb.lots[0]!.reasons).toContain("세대 모호: 더 뉴 쏘렌토 (UM, MQ4) - 후보 세대 모두 포함");
    // 신형 (soft): the newest generation in scope gets the tie-break bonus, nothing is dropped
    const newer = await target(parse("신형 쏘렌토 디젤"), ctxOf(), { search, embedder: w.embedder }, NOW, open);
    expect(newer.lots.length).toBe(6);
    expect(newer.lots.filter((l) => l.reasons.includes("신형 선호 (가장 새 세대)")).map((l) => l.lot_key).sort()).toEqual(["VG401", "VG402", "VG403"]);
  });

  it("reads a 세대 the table does not know by its year, lets AAA's generation pass decide it, narrows a parent family, and hands an unknown generation to sales", async () => {
    const vs = [
      syntheticVehicle("VGN71", "hyundai", "grandeur", 2024, 20_000, 35_000_000), // a GN7 string the table does not list
      syntheticVehicle("VGN72", "hyundai", "grandeur", 2018, 70_000, 15_000_000), // the same string, a year outside the span
      syntheticVehicle("VGN73", "hyundai", "grandeur", 2021, 50_000, 22_000_000), // a known IG string
    ];
    const w = worldOf(vs);
    const hy = (gen: string) => ({ maker: "현대", name: { family: "그랜저", gen, trim: null } });
    const search = withDetails(w, { VGN71: hy("디 올뉴그랜저"), VGN72: hy("디 올뉴그랜저"), VGN73: hy("더 뉴그랜저IG") });
    const r = await target(parse("그랜저 GN7"), ctxOf(), { search, embedder: w.embedder }, NOW, open);
    expect(r.lots.map((l) => l.lot_key)).toEqual(["VGN71"]);
    expect(r.lots[0]!.reasons).toContain("미확인: 세대 (GN7)");
    for (const key of ["VGN72", "VGN73"]) expect(r.excluded).toContainEqual({ lot_key: key, reason: "MODEL_SCOPE" });
    // AAA's generation pass decides where the CRM read the year alone; a 세대 the table knows stays the CRM's
    const aaa: SearchClient = { async search(req) {
      const res = await search.search(req);
      return { ...res, results: res.results.map((x) => ({ ...x, checks: { ...x.checks, generation: "pass" as const } })) };
    } };
    const r2 = await target(parse("그랜저 GN7"), ctxOf(), { search: aaa, embedder: w.embedder }, NOW, open);
    expect(r2.lots.map((l) => l.lot_key).sort()).toEqual(["VGN71", "VGN72"]);
    expect(r2.excluded).toContainEqual({ lot_key: "VGN73", reason: "MODEL_SCOPE" });

    // "렉스턴 Q200": the generation of the Rexton Sports narrows the named Rexton family - no G4 Rexton
    const rx = worldOf([syntheticVehicle("VRX01", "kgm", "rexton", 2019, 60_000, 18_000_000), syntheticVehicle("VRX02", "kgm", "rexton", 2020, 50_000, 20_000_000)]);
    const kg = (gen: string) => ({ maker: "KG모빌리티", name: { family: "렉스턴", gen, trim: null } });
    const rxSearch = withDetails(rx, { VRX01: kg("G4 렉스턴"), VRX02: kg("렉스턴 스포츠") });
    const sports = await target(parse("렉스턴 Q200"), ctxOf(), { search: rxSearch, embedder: rx.embedder }, NOW, open);
    expect(rx.search.requests[0]!.filters.scope!.families).toEqual(["rexton sports", "rexton sports khan"]);
    expect(sports.lots.map((l) => l.lot_key)).toEqual(["VRX02"]);
    expect(sports.excluded).toContainEqual({ lot_key: "VRX01", reason: "MODEL_SCOPE" });

    // a generation the table cannot resolve: MODEL_UNRESOLVED (sales), never the whole family
    const ka5 = await target(parse("카니발 KA5"), ctxOf(), { search, embedder: w.embedder }, NOW, open);
    expect(ka5.scope.unresolved).toEqual(["카니발 ka5 (세대 미확인)"]);
    expect(ka5.queued_for_sales).toEqual([{ customer_id: "C002", reason: "MODEL_UNRESOLVED" }]);
  });

  it("reads 승차인원 from the detail seats, else the 하위군 seats value, else 미확인", async () => {
    const vs = ["VC001", "VC002", "VC003"].map((k) => syntheticVehicle(k, "kia", "carnival", 2021, 40_000, 25_000_000));
    const w = worldOf(vs);
    const sub = (seats: string) => ({ node: { key: "kia|carnival||디젤|A/T", label: "carnival › (세대 미상) · 디젤 A/T" }, sub: { key: `seats=${seats}`, label: seats || "인승 미상", values: { seats } }, clusters: [], source: "aaa" as const });
    const search = withDetails(w, { VC001: { seats: 9, seats_source: "spec" } }, { VC002: sub("9인승"), VC003: sub("") });
    const r = await target(base({ text: "카니발 9인승", models: ["carnival"], seats: { values: [9] } }), ctxOf(), { search, embedder: w.embedder }, NOW, open);
    const reasons = (k: string) => r.lots.find((l) => l.lot_key === k)!.reasons;
    expect(reasons("VC001")).toContain("seats 9");
    expect(reasons("VC002")).toContain("seats 9 (하위군)");
    expect(reasons("VC003")).toContain("미확인: 승차인원 (9인승)");
    expect(r.vehicles.find((v) => v.vehicle_id === "VC002")).toMatchObject({ seats: 9, seats_source: "subgroup" });
    // a 하위군 seat count that differs fails like a detail one
    const other = withDetails(w, {}, { VC001: sub("7인승"), VC002: sub("9인승"), VC003: sub("11인승") });
    const r2 = await target(base({ text: "카니발 9인승", models: ["carnival"], seats: { values: [9] } }), ctxOf(), { search: other, embedder: w.embedder }, NOW, open);
    expect(r2.lots.map((l) => l.lot_key)).toEqual(["VC002"]);
  });
});
