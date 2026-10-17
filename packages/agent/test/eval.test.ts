import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { VehicleDetails } from "@crm/contracts";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { main } from "../src/cli.js";
import { EvalIntent, gradedLot, intentScope, lotInScope, parseEvalSet, silverGrade, type GradedLot } from "../src/eval/grades.js";
import { runEvalSearch, type EvalReport } from "../src/eval/harness.js";
import {
  bootstrapCI,
  chooseThreshold,
  dcgAtK,
  gateOutcome,
  jaccardAtK,
  kendallTauB,
  meanEstimate,
  ndcgAtK,
  passesGate,
  precisionAtK,
  qualifyingThresholds,
  ratioEstimate,
  recallAtK,
  reciprocalRank,
  rocAuc,
  thresholdSweep,
  wilsonInterval,
  type GateInquiry,
} from "../src/eval/metrics.js";
import { formatEvalReport } from "../src/eval/report.js";
import { openTrialWorld, type TrialWorld } from "../src/trial/world.js";
import { judgmentFromCoarse, judgmentFromPos } from "../src/v6/judgments.js";
import { lotClasses, lotCodes } from "../src/v6/lots.js";
import type { LotEvidence } from "../src/v6/requirements.js";
import { inScope } from "../src/v6/targeting.js";

const FIXTURES = fileURLToPath(new URL("./fixtures/aaa", import.meta.url));

describe("eval metrics - hand-computed cases", () => {
  it("nDCG@k uses gains 2^g - 1, a log2(i + 1) discount and the judged pool as ideal", () => {
    // DCG@4 of [3,2,0,1] = 7 + 3/log2 3 + 0 + 1/log2 5; IDCG over the pool [3,3,2,1]
    expect(dcgAtK([3, 2, 0, 1], 4)).toBeCloseTo(9.323466, 5);
    expect(ndcgAtK([3, 2, 0, 1], [1, 3, 2, 3, 0], 4)).toBeCloseTo(0.698534, 5);
    expect(ndcgAtK([3, 2, 0, 1], [1, 3, 2, 3, 0], 2)).toBeCloseTo(0.778941, 5);
    expect(ndcgAtK([3, 3], [3, 3], 10)).toBe(1);
    expect(ndcgAtK([0, 0], [0, 0, 0], 10)).toBeNull(); // nothing to find: left out of the mean
  });

  it("recall is capped by min(k, |R|); MRR and recall are undefined without relevant lots", () => {
    const r = new Set(["a", "b", "c"]);
    expect(recallAtK(["a", "x"], r, 2)).toBe(0.5);
    expect(recallAtK(["x", "a", "b", "c"], r, 10)).toBe(1);
    expect(recallAtK(["a"], new Set(), 10)).toBeNull();
    expect(reciprocalRank([0, 1, 2, 3], 2)).toBeCloseTo(1 / 3, 10);
    expect(reciprocalRank([0, 1], 2)).toBe(0);
    expect(reciprocalRank([3], 0)).toBeNull();
  });

  it("P@k divides by k even when fewer results came back", () => {
    expect(precisionAtK([3, 0, 2], 5)).toBe(0.4);
    expect(precisionAtK([], 10)).toBe(0);
  });

  it("Jaccard@k and Kendall tau-b compare two top-k lists; missing keys tie at rank k + 1", () => {
    expect(jaccardAtK(["a", "b", "c"], ["b", "c", "d"], 3)).toBe(0.5);
    expect(jaccardAtK([], [], 10)).toBeNull();
    expect(kendallTauB(["a", "b", "c"], ["a", "b", "c"], 3)).toBe(1);
    expect(kendallTauB(["a", "b", "c"], ["c", "b", "a"], 3)).toBe(-1);
    expect(kendallTauB(["a", "b", "c"], ["b", "a", "d"], 3)).toBeCloseTo(1 / 3, 10);
    expect(kendallTauB(["a", "b", "c"], ["a", "b"], 3)).toBe(1);
    expect(kendallTauB(["a", "b"], ["c", "d"], 2)).toBeCloseTo(-0.8, 10);
    expect(kendallTauB(["a"], ["a"], 3)).toBeNull();
  });

  it("ROC-AUC counts ties as half; Wilson matches the closed form", () => {
    expect(rocAuc([0.9, 0.8], [0.7, 0.85])).toBe(0.75);
    expect(rocAuc([0.5], [0.5])).toBe(0.5);
    expect(rocAuc([], [0.1])).toBeNull();
    const [lo, hi] = wilsonInterval(90, 100)!;
    expect(lo).toBeCloseTo(0.825634, 5);
    expect(hi).toBeCloseTo(0.944771, 5);
    expect(wilsonInterval(0, 10)![0]).toBe(0);
    expect(wilsonInterval(0, 0)).toBeNull();
  });

  it("the bootstrap resamples inquiries with a fixed seed", () => {
    const constant = meanEstimate([0.5, 0.5, 0.5, null], { resamples: 200 });
    expect(constant).toEqual({ value: 0.5, ci: [0.5, 0.5], n: 3 });
    const values = [0.1, 0.4, 0.9, 0.6, 0.3, 0.8, 0.2, 0.7];
    const a = meanEstimate(values, { resamples: 500, seed: 7 });
    expect(meanEstimate(values, { resamples: 500, seed: 7 })).toEqual(a);
    expect(a.ci![0]).toBeLessThan(a.value!);
    expect(a.ci![1]).toBeGreaterThan(a.value!);
    expect(meanEstimate([], { resamples: 10 })).toEqual({ value: null, ci: null, n: 0 });
    expect(bootstrapCI([1, 2], (s) => s.length, { resamples: 0 }).ci).toBeNull();
    // a rate is Σ num / Σ den over the resampled inquiries, not a mean of per-inquiry rates
    expect(ratioEstimate([{ num: 1, den: 1 }, { num: 0, den: 3 }], { resamples: 0 }).value).toBe(0.25);
    expect(ratioEstimate([{ num: 0, den: 0 }], { resamples: 0 }).value).toBeNull();
  });
});

describe("eval metrics - search-score threshold", () => {
  // q1: a strong match with a weak tail; q2: nothing relevant in the round (only junk); q3: a long request whose
  // right lots score low; one uncertain hit that never counts as a false positive
  const inquiries: GateInquiry[] = [
    { top: 0.8, hits: [{ score: 0.8, positive: true, uncertain: false }, { score: 0.6, positive: true, uncertain: false }, { score: 0.3, positive: false, uncertain: false }] },
    { top: 0.35, hits: [{ score: 0.35, positive: false, uncertain: false }, { score: 0.2, positive: false, uncertain: false }] },
    { top: 0.45, hits: [{ score: 0.45, positive: true, uncertain: false }, { score: 0.42, positive: false, uncertain: true }] },
  ];

  it("keeps a hit at or above abs and rel × the top in-scope score, nothing without one", () => {
    expect(passesGate(0.4, 0.8, 0.4, 0.5)).toBe(true);
    expect(passesGate(0.39, 0.8, 0.4, 0)).toBe(false);
    expect(passesGate(0.41, 0.9, null, 0.5)).toBe(false); // 0.41 < 0.45
    expect(passesGate(0.9, null, null, 0)).toBe(false);
  });

  it("measures precision, recall, false-recommend and false-empty", () => {
    const o = gateOutcome(inquiries, 0.4, 0.55);
    // kept: q1 0.8, 0.6 (0.3 < 0.44); q2 none (0.35 < 0.4); q3 0.45, 0.42 (uncertain)
    expect(o).toMatchObject({ kept: 4, tp: 3, fp: 0, positives: 3, precision: 1, recall: 1, false_recommend: 0, false_empty: 0 });
    // the relative floor alone always keeps the top hit of a request without inventory
    const rel = gateOutcome(inquiries, null, 0.55);
    expect(rel.false_recommend).toBe(1);
    expect(rel.precision).toBeCloseTo(3 / 5, 10);
    // an absolute floor alone drops the long request
    const abs = gateOutcome(inquiries, 0.5, 0);
    expect(abs.false_empty).toBe(0.5);
    expect(abs.recall).toBeCloseTo(2 / 3, 10);
  });

  it("chooses the largest recall under the target on the monotone envelope", () => {
    const sweep = thresholdSweep(inquiries, { abs: [null, 0.3, 0.36, 0.4, 0.5, 0.7], rel: [0, 0.55] });
    expect(sweep).toHaveLength(12);
    const pick = chooseThreshold(sweep, { min_precision: 0.95, max_false_recommend: 0 })!;
    expect(pick.recall).toBe(1);
    expect(pick.precision).toBe(1);
    expect(pick.false_recommend).toBe(0);
    expect(pick.abs).toBe(0.4); // the highest abs among the equal points
    // a point below the target at a stricter abs breaks the envelope for every looser abs of that rel
    const broken: GateInquiry[] = [{ top: 0.9, hits: [{ score: 0.9, positive: false, uncertain: false }, { score: 0.5, positive: true, uncertain: false }, { score: 0.4, positive: true, uncertain: false }] }];
    expect(qualifyingThresholds(thresholdSweep(broken, { abs: [0.3, 0.6], rel: [0] }), { min_precision: 0.5 })).toEqual([]);
    expect(chooseThreshold([], {})).toBeNull();
  });
});

describe("silver grades (methodology §4.2)", () => {
  const tol = { year_tolerance: 1, mileage_tolerance: 0.15, budget_tolerance: 0.1 };
  const evidence = (o: Partial<LotEvidence> = {}): LotEvidence => ({ c: { body_type: ["BT_SUV_M"], transmission: ["TR_AT"] }, ...o });
  const DETAILS: VehicleDetails = {
    maker: "기아",
    name: { family: "쏘렌토", gen: null, trim: null },
    first_registration: null,
    year: 2021,
    km: 45_000,
    color: { raw: null, group4: null },
    fuel: { code: "FU_DSL", label: "디젤" },
    cc: 2151,
    transmission: { code: "TR_AT", label: "자동" },
    seats: 7,
    seats_source: "spec",
  };
  const lot = (o: Partial<VehicleDetails> = {}, extra: Partial<Pick<GradedLot, "evidence" | "classes" | "offer_price">> = {}): GradedLot => {
    const x = { evidence: evidence(), classes: ["suv"] as GradedLot["classes"], offer_price: 29_000_000 as number | null, ...extra };
    return gradedLot({ ...DETAILS, ...o }, x.evidence, x.classes, x.offer_price);
  };
  const named = (maker: string, family: string): Partial<VehicleDetails> => ({ maker, name: { family, gen: null, trim: null } });
  const intent = (o: Record<string, unknown>) => EvalIntent.parse({ models: ["쏘렌토"], year_min: 2021, km_max: 50_000, fuels: ["디젤"], budget_max_krw: 30_000_000, ...o });

  it("grades 3 inside every tolerance, 2 with one soft field in the doubled band, 1 with two", () => {
    expect(silverGrade(intent({}), lot(), tol)).toEqual({ grade: 3, in_scope: true, depends_on_unknown: false, unknown: [] });
    expect(silverGrade(intent({}), lot({ year: 2020, km: 57_000 }), tol).grade).toBe(3); // year −1, km +14 %
    expect(silverGrade(intent({}), lot({ year: 2019 }), tol).grade).toBe(2); // year off by 2
    expect(silverGrade(intent({}), lot({ km: 61_000 }), tol).grade).toBe(2); // km +22 %
    expect(silverGrade(intent({}), lot({}, { offer_price: 34_000_000 }), tol).grade).toBe(2); // budget +13 %
    expect(silverGrade(intent({}), lot({}, { offer_price: 37_000_000 }), tol).grade).toBe(1); // +23 %: beyond twice the tolerance
    expect(silverGrade(intent({}), lot({ year: 2019, km: 61_000 }), tol).grade).toBe(1);
    expect(silverGrade(intent({}), lot({ year: 2016 }), tol).grade).toBe(1); // in scope, far off: internal only
  });

  it("a hard field that fails gives 1; another model 0, a declared substitute 1", () => {
    expect(silverGrade(intent({}), lot({ fuel: { code: "FU_GAS", label: "가솔린" } }), tol).grade).toBe(1);
    expect(silverGrade(intent({ transmission: "manual" }), lot(), tol).grade).toBe(1);
    expect(silverGrade(intent({ seats: { values: [5] } }), lot(), tol).grade).toBe(1);
    expect(silverGrade(intent({}), lot(named("현대", "싼타페")), tol)).toMatchObject({ grade: 0, in_scope: false });
    expect(silverGrade(intent({ substitutes: ["싼타페"] }), lot(named("현대", "싼타페")), tol).grade).toBe(1);
    // a class scope reads the lot's classes; an unknown class is out of scope
    const suv = EvalIntent.parse({ classes: ["suv"] });
    expect(silverGrade(suv, lot(), tol).grade).toBe(3);
    expect(silverGrade(suv, lot({}, { classes: null }), tol).grade).toBe(0);
  });

  it("uses the scope rule of METHOD 3 (targeting inScope) on names computed once per lot", async () => {
    const world = await openTrialWorld(FIXTURES);
    const scopes = [
      { models: ["쏘렌토"] },
      { models: ["sorento", "Grandeur"] },
      { makes: ["현대"] },
      { makes: ["KG모빌리티"], classes: ["truck"] },
      { classes: ["suv", "van"] },
      { classes: ["sedan"] },
      { models: ["5시리즈"], makes: ["BMW"] },
    ].map((x) => intentScope(EvalIntent.parse(x)));
    let checked = 0;
    for (const r of world.records) {
      const ev = world.evidence.get(r.lot_key)!;
      const classes = lotClasses(lotCodes(ev.c ? { c: ev.c } : undefined, r.vector).codes);
      const g = gradedLot(ev.details, ev, classes, null);
      for (const scope of scopes) {
        expect(lotInScope(scope, g)).toBe(inScope(scope, r.listing, classes));
        checked += 1;
      }
    }
    expect(checked).toBe(world.records.length * scopes.length);
    expect(world.records.some((r) => lotInScope(scopes[0]!, gradedLot(world.evidence.get(r.lot_key)!.details, undefined, null, null)))).toBe(true);
  });

  it("reads an unknown field as met and says when the grade depends on it", () => {
    const g = silverGrade(intent({ seats: { min: 7 }, options: [["OP_SUNROOF", "OP_PANORAMA"]] }), lot({ seats: null, seats_source: null }), tol);
    expect(g).toEqual({ grade: 3, in_scope: true, depends_on_unknown: true, unknown: ["seats", "options"] });
    const price = silverGrade(intent({}), lot({}, { offer_price: null }), tol);
    expect(price).toMatchObject({ grade: 3, depends_on_unknown: true, unknown: ["price"] });
    // without a budget the price is not asked, so a lot that cannot be priced is not uncertain
    expect(silverGrade(intent({ budget_max_krw: null }), lot({}, { offer_price: null }), tol).depends_on_unknown).toBe(false);
    // 무사고 is the CRM predicate (판정 값 전무): a clean detail passes, a coarse KOLON 무사고 label says nothing about
    // paint (unknown, read as met), 단순교환 fails
    const noAccident = intent({ accident: { policy: "no_accident" } });
    expect(silverGrade(noAccident, lot({}, { evidence: evidence({ accident: judgmentFromPos({}, { site: "kolon" }) }) }), tol)).toMatchObject({ grade: 3, depends_on_unknown: false });
    expect(silverGrade(noAccident, lot({}, { evidence: evidence({ accident: judgmentFromCoarse(0, { site: "kolon" }) }) }), tol)).toMatchObject({ grade: 3, depends_on_unknown: true, unknown: ["accident"] });
    expect(silverGrade(noAccident, lot({}, { evidence: evidence({ accident: judgmentFromCoarse(3, { site: "kolon" }) }) }), tol).grade).toBe(1);
  });
});

describe("eval sets (JSONL)", () => {
  it("parses gold and silver lines and names the line and field of every error, never the text", () => {
    const text = [
      JSON.stringify({ id: "a", text: "Kia Sorento 2021", intent: { models: ["sorento"] } }),
      "",
      "// a comment",
      JSON.stringify({ id: "b", text: "그랜저 2019", grades: { "lot-1": 3 } }),
      JSON.stringify({ id: "c", text: "Call +15550100777 about the Carnival" }),
      "{not json",
      JSON.stringify({ id: "a", text: "duplicate", intent: {} }),
      JSON.stringify({ id: "d", text: "x", intent: { modles: ["typo"] } }),
      JSON.stringify({ id: "e", text: "x", grades: { k: 4 } }),
    ].join("\n");
    const { lines, errors } = parseEvalSet(text);
    expect(lines.map((l) => l.id)).toEqual(["a", "b"]);
    expect(lines[0]!.intent!.year_min).toBeNull();
    expect(errors.map((e) => e.line)).toEqual([5, 6, 7, 8, 9]);
    expect(errors[0]!.message).toMatch(/needs intent .* or grades/);
    expect(errors[1]!.message).toBe("not a JSON object");
    expect(errors[2]!.message).toBe("duplicate id");
    expect(errors[3]!.message).toMatch(/unknown field modles/);
    expect(errors[4]!.message).toMatch(/^grades\.k:/);
    expect(JSON.stringify(errors)).not.toContain("15550100777");
  });
});

describe("crm eval-search over the trial world (synthetic fixtures)", () => {
  let world: TrialWorld;
  let report: EvalReport;
  const set = [
    { id: "ko-sorento", text: "쏘렌토 2021년식 이상", lang: "ko", segment: "domestic", intent: { models: ["쏘렌토"], year_min: 2021 }, pair: "sorento", variant: "base" },
    { id: "en-sorento", text: "Kia Sorento 2021 or newer", lang: "en", segment: "export", intent: { models: ["sorento"], year_min: 2021 }, pair: "sorento", variant: "ko-en" },
    { id: "ko-k5", text: "K5 2021 3000만원 이하", lang: "ko", segment: "domestic", intent: { models: ["K5"], year_min: 2021, year_max: 2021, budget_max_krw: 30_000_000 } },
    { id: "ko-suv", text: "SUV 아무거나", lang: "ko", segment: "generic", intent: { classes: ["suv"] } },
    { id: "en-porter", text: "Hyundai Porter 2 truck", lang: "en", segment: "commercial", intent: { models: ["포터2"], classes: ["truck"] } },
    // the parse disagrees with the labeller (the customer meant a Sonata): every pick is a wrong model
    { id: "ko-mismatch", text: "그랜저 2019", lang: "ko", segment: "domestic", intent: { models: ["쏘나타"] } },
    { id: "gold-grandeur", text: "그랜저 2019", lang: "ko", segment: "domestic", grades: { "glovis|1136|1100||0101": 3, "glovis|1136|1100||0102": 2, "glovis|1136|1100||0103": 2, "no-such-lot": 3 } },
    { id: "ko-morning", text: "모닝 2019 휘발유", lang: "ko", segment: "domestic", intent: { models: ["모닝"], fuels: ["gasoline"] } },
  ];

  beforeAll(async () => {
    world = await openTrialWorld(FIXTURES);
    const { lines, errors } = parseEvalSet(set.map((l) => JSON.stringify(l)).join("\n"));
    expect(errors).toEqual([]);
    report = await runEvalSearch(world, lines, { bootstrap: { resamples: 300, seed: 3 } });
  });

  it("runs the trial parser, scope, threshold and stand-in search, and grades by gold or silver rules", () => {
    expect(report.world).toMatchObject({ release_id: world.release.release_id, standin: true, date: "2026-10-06" });
    expect(report.set).toEqual({ inquiries: 8, gold: 1, silver: 7, gold_silver: 0, pairs: 1 });
    // the trial stand-in has its own row of score_thresholds
    expect(report.config.gate).toEqual({ abs: 0.4, rel: 0.55, scope: "fingerprint" });
    const row = (id: string) => report.per_inquiry.find((r) => r.id === id)!;
    expect(row("ko-sorento")).toMatchObject({ request_type: "model_named", mode: "silver", hits: 3, relevant: 3, recall_x3: 1, mrr: 1, picks: 2, wrong_picks: 0, empty_reason: null });
    expect(row("gold-grandeur")).toMatchObject({ mode: "gold", relevant: 3, wrong_picks: null, inexact_picks: 2 });
    expect(report.coverage.missing_judged_keys).toBe(1);
  });

  it("counts wrong-model picks against the gold intent (gate 0) and empty results by FR-6.4 reason", () => {
    const mismatch = report.per_inquiry.find((r) => r.id === "ko-mismatch")!;
    expect(mismatch.wrong_picks).toBe(mismatch.picks);
    expect(mismatch.picks).toBeGreaterThan(0);
    expect(report.picks.wrong_model_rate.value).toBeCloseTo(mismatch.picks / report.per_inquiry.filter((r) => r.wrong_picks !== null).reduce((s, r) => s + r.picks, 0), 10);
    // a class-only request is searched on C values with no T gate (G2 class mode): it gets picks, all in the class
    const suv = report.per_inquiry.find((r) => r.id === "ko-suv")!;
    expect(suv).toMatchObject({ request_type: "class_only", search_mode: "class", empty_reason: null, wrong_picks: 0 });
    expect(suv.picks).toBeGreaterThan(0);
    expect(suv.relevant).toBeGreaterThan(0);
    expect(report.picks.empty_rate.n).toBe(8);
  });

  it("reports the configured gate, a suggestion from the sweep, paired consistency and strata", () => {
    const g = report.threshold.configured;
    expect(g.abs).toBe(0.4);
    expect(g.precision).not.toBeNull();
    expect(g.precision_wilson).not.toBeNull();
    if (report.threshold.suggested) expect(report.threshold.suggested.precision!).toBeGreaterThanOrEqual(0.95);
    expect(report.consistency).toEqual([expect.objectContaining({ variant: "ko-en", pairs: 1, jaccard_mean: 1, top1_family_same: 1 })]);
    const types = report.strata.filter((s) => s.by === "request_type").map((s) => s.value);
    expect(types).toEqual(["class_only", "model_named"]);
    // strata by search mode; the ungated class request stays out of the gate's population
    expect(report.strata.filter((s) => s.by === "search_mode").map((s) => [s.value, s.n])).toEqual([["class", 1], ["model", 7]]);
    expect(report.strata.find((s) => s.by === "search_mode" && s.value === "class")).toMatchObject({ gate_precision: null, gate_recall: null });
    expect(report.strata.every((s) => s.insufficient)).toBe(true);
  });

  it("is reproducible and carries no lot key and no inquiry text", () => {
    const text = formatEvalReport(report);
    const json = JSON.stringify(report);
    for (const l of world.lots) {
      expect(text).not.toContain(l.lot_key);
      expect(json).not.toContain(l.lot_key);
    }
    for (const l of set) expect(json).not.toContain(l.text);
    expect(text).toMatch(/시험 T\(stand-in\)/);
    expect(text).toMatch(/내부 매입 검토용/);
    expect(text).toMatch(/nDCG@10/);
  });

  it("runs from the command line: text, --json, and refuses a bad set with its line numbers", { timeout: 60_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-eval-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const good = join(dir, "set.jsonl");
    writeFileSync(good, set.map((l) => JSON.stringify(l)).join("\n"));
    const bad = join(dir, "bad.jsonl");
    writeFileSync(bad, [JSON.stringify(set[0]), JSON.stringify({ id: "x", text: "no labels" })].join("\n"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await main(["eval-search", "--data", FIXTURES, "--set", good, "--bootstrap", "50"])).toBe(0);
      expect(String(log.mock.calls.at(-1)![0])).toMatch(/^eval-search · trial-2026-10-06/);
      expect(await main(["eval-search", "--data", FIXTURES, "--set", good, "--bootstrap", "0", "--json"])).toBe(0);
      const parsed = JSON.parse(String(log.mock.calls.at(-1)![0])) as EvalReport;
      expect(parsed.format).toBe("crm-eval-search");
      expect(parsed.retrieval.ndcg.ci).toBeNull();
      expect(await main(["eval-search", "--data", FIXTURES, "--set", bad])).toBe(2);
      expect(err.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/bad\.jsonl:2: .*needs intent/);
      expect(await main(["eval-search", "--data", FIXTURES])).toBe(2);
      expect(await main(["eval-search", "--data", FIXTURES, "--set", good, "--bootstrap", "many"])).toBe(2);
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  });
});
