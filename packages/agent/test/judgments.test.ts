/**
 * 외판·골격 판정 (AAA_SEARCH_CONTRACT §4): the user's accident keys over every kind of evidence the three sites give.
 * All position records below are made up in the codebook's position codes; no auction lot is used.
 */
import { AccidentFilter, type AccidentJudgment } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import {
  accidentKeyKo,
  checkAccidentKey,
  checkFloodFree,
  frameFlag,
  judgmentFromCoarse,
  judgmentFromPos,
  judgmentNone,
  judgmentText,
  positionLabel,
  type AccidentKeyFilter,
} from "../src/v6/judgments.js";

const K1: AccidentKeyFilter = { policy: "no_judgment" };
const K2: AccidentKeyFilter = { policy: "paint_max", n: 2 };
const K2S: AccidentKeyFilter = { policy: "paint_max", n: 2, strict: true };
const K5: AccidentKeyFilter = { policy: "frame_accident" };
const K6: AccidentKeyFilter = { policy: "frame_clean" };
const legal = (f: AccidentKeyFilter): AccidentKeyFilter => ({ ...f, frame_counts_paint: false });

const P = "pass";
const U = "unknown";
const F = "fail";

describe("evidence -> judgment (contract §4.5)", () => {
  it("reads a complete KOLON / GLOVIS form exactly, a K Car form without paint, a masked symbol and a partial record without an upper bound", () => {
    const pos = { P01: ["PAINT"], "P03.F.L": ["PAINT"], "P02.L": ["SHEET_WELD"], "P12.F.L": ["NEED_REPAIR"] };
    for (const site of ["kolon", "glovis"]) {
      expect(judgmentFromPos(pos, { site })).toMatchObject({ evidence: "detail", n_min: 4, n_max: 4, exch: false, frame_es: true, frame_paint: false });
    }
    expect(judgmentFromPos({ "P02.L": ["SHEET_WELD"] }, { site: "kcar" })).toMatchObject({ evidence: "detail", n_min: 1, n_max: null, exch: false, frame_es: false, frame_paint: null });
    expect(judgmentFromPos({ P01: ["PAINT"] }, { site: "kolon", unknownSymbol: true })).toMatchObject({ n_min: 1, n_max: null, exch: null, frame_es: null, frame_paint: null });
    expect(judgmentFromPos({ "P06.R": ["SHEET_WELD"] }, { site: "glovis", partial: true })).toMatchObject({ evidence: "partial", n_min: 1, n_max: null, exch: null, frame_es: true, frame_paint: null });
    // a clean detail: 0판 on a form that records paint, no upper bound on K Car
    expect(judgmentFromPos({}, { site: "kolon" })).toMatchObject({ n_min: 0, n_max: 0, exch: false, frame_es: false, frame_paint: false });
    expect(judgmentFromPos({}, { site: "kcar" })).toMatchObject({ n_min: 0, n_max: null, exch: false, frame_es: false, frame_paint: null });
  });

  it("reads coarse labels for what each site's label can say", () => {
    expect(judgmentFromCoarse(0, { site: "kolon" })).toMatchObject({ evidence: "coarse", n_min: 0, n_max: null, exch: false, frame_es: false, frame_paint: null });
    expect(judgmentFromCoarse(0, { site: "kcar" })).toMatchObject({ exch: false, frame_es: null }); // the list never shows 판금
    expect(judgmentFromCoarse(0, { site: "glovis" })).toMatchObject({ exch: null, frame_es: null }); // the badge looks at frame exchanges only
    for (const level of [2, 3]) expect(judgmentFromCoarse(level, { site: "kolon" })).toMatchObject({ n_min: 1, exch: true, frame_es: null });
    expect(judgmentFromCoarse(5, { site: "kolon" })).toMatchObject({ n_min: 1, exch: null, frame_es: true });
    expect(judgmentFromCoarse(9, { site: "kcar" })).toMatchObject({ special: true });
    expect(judgmentNone()).toMatchObject({ evidence: "none", n_min: 0, n_max: null, exch: null, frame_es: null, frame_paint: null, special: null });
  });

  it("counts the current-state types with their class (D5) and only notes the others", () => {
    const j = judgmentFromPos({ "P02.L": ["NEED_REPLACE"], "P03.R.R": ["NEED_REPAIR"], P13: ["DAMAGE"], P01: ["NEED_PAINT", "SCRATCH"], P04: ["REFIT"] }, { site: "kolon" });
    expect(j.judged.map((x) => [x.pos, x.class])).toEqual([["P02.L", "EXCH"], ["P03.R.R", "SHEET"], ["P13", "SHEET"]]);
    expect(j.noted.map((x) => x.type)).toEqual(["NEED_PAINT", "SCRATCH", "REFIT"]);
    expect(j).toMatchObject({ n_min: 3, exch: true, frame_es: true });
  });

  it("counts a whole-car repaint as at least 13 판, history from the record, and flags a badge the detail refutes", () => {
    expect(judgmentFromPos({ P01: ["PAINT"] }, { site: "kolon", repaintAll: true })).toMatchObject({ n_min: 13, n_max: 13, repaint_all: true });
    expect(judgmentFromCoarse(0, { site: "kolon", repaintAll: true })).toMatchObject({ n_min: 13, n_max: null });
    expect(judgmentFromPos({}, { site: "kolon", special: false, flood: false })).toMatchObject({ special: false, flood: false });
    expect(judgmentFromPos({ "P02.R": ["PAINT"] }, { site: "glovis", badge: "사고" }).conflict).toBe(true);
    expect(judgmentFromPos({ "P12.F.R": ["REPLACED"] }, { site: "glovis", badge: "사고" })).not.toHaveProperty("conflict");
    expect(judgmentFromPos({ "P12.F.R": ["SHEET_WELD"] }, { site: "glovis", badge: "무사고" })).not.toHaveProperty("conflict"); // the badge allows a frame w
  });

  it("labels positions for the approver", () => {
    expect(["P01", "P02.L", "P03.F.R", "P03.R.L", "P10.R", "P14.A.L", "P12.X", "P06.?", "P19"].map(positionLabel)).toEqual([
      "후드", "프론트펜더(좌)", "앞도어(우)", "뒤도어(좌)", "뒤크로스멤버", "A필러(좌)", "사이드멤버(위치 미상)", "쿼터패널(위치 미상)", "패키지트레이",
    ]);
  });
});

describe("the user's keys on each evidence (contract §4.4 × §4.5)", () => {
  // [evidence, judgment, K1 무사고, K2 도장 2판 이하, K2 strict (무사고 도장 2판), K5 사고 있음, K6 사고 없음, K5 / K6 when paint is no frame judgment]
  const rows: Array<[string, AccidentJudgment, string, string, string, string, string, string, string]> = [
    ["KOLON detail, clean", judgmentFromPos({}, { site: "kolon" }), P, P, P, F, P, F, P],
    ["KOLON detail, 1랭크 판금 + 2 도장", judgmentFromPos({ P01: ["PAINT"], "P03.F.L": ["PAINT"], "P02.L": ["SHEET_WELD"] }, { site: "kolon" }), F, F, F, F, P, F, P],
    ["GLOVIS OCR, frame 판금", judgmentFromPos({ "P12.F.L": ["SHEET_WELD"] }, { site: "glovis" }), F, P, F, P, F, P, F],
    ["GLOVIS OCR, 도장 on a quarter panel", judgmentFromPos({ "P06.L": ["PAINT"] }, { site: "glovis" }), F, P, P, P, F, F, P],
    ["KOLON detail, masked symbol", judgmentFromPos({ P01: ["PAINT"] }, { site: "kolon", unknownSymbol: true }), F, U, U, U, U, U, U],
    ["K Car detail, no X/W", judgmentFromPos({}, { site: "kcar" }), U, U, U, U, U, F, P],
    ["K Car detail, door X", judgmentFromPos({ "P03.F.L": ["REPLACED"] }, { site: "kcar" }), F, U, F, U, U, F, P],
    ["GLOVIS opinion only, quarter 판금", judgmentFromPos({ "P06.R": ["SHEET_WELD"] }, { site: "glovis", partial: true }), F, U, F, P, F, P, F],
    ["KOLON 무사고", judgmentFromCoarse(0, { site: "kolon" }), U, U, U, U, U, F, P],
    ["KOLON 단순교환", judgmentFromCoarse(3, { site: "kolon" }), F, U, F, U, U, U, U],
    ["KOLON 골격판금", judgmentFromCoarse(5, { site: "kolon" }), F, U, F, P, F, P, F],
    ["K Car NONE_LISTED", judgmentFromCoarse(0, { site: "kcar" }), U, U, U, U, U, U, U],
    ["K Car EXCHANGE_OR_PANEL", judgmentFromCoarse(2, { site: "kcar" }), F, U, F, U, U, U, U],
    ["GLOVIS badge 무사고", judgmentFromCoarse(0, { site: "glovis" }), U, U, U, U, U, U, U],
    ["GLOVIS badge 단순교환", judgmentFromCoarse(3, { site: "glovis" }), F, U, F, U, U, U, U],
    ["GLOVIS badge 사고", judgmentFromCoarse(5, { site: "glovis" }), F, U, F, P, F, P, F],
    ["no record", judgmentNone(), U, U, U, U, U, U, U],
    ["special (grade 9)", judgmentFromCoarse(9, { site: "kolon" }), F, F, F, U, F, U, F],
    ["special on a clean detail", judgmentFromPos({}, { site: "kolon", special: true }), F, F, F, F, F, F, F],
  ];
  it.each(rows)("%s", (_name, j, k1, k2, k2s, k5, k6, k5legal, k6legal) => {
    expect([K1, K2, K2S, K5, K6, legal(K5), legal(K6)].map((f) => checkAccidentKey(f, j))).toEqual([k1, k2, k2s, k5, k6, k5legal, k6legal]);
  });
});

describe("key details", () => {
  const painted2 = judgmentFromPos({ P01: ["PAINT"], "P02.R": ["PAINT"] }, { site: "kolon" });

  it("reads 미만 as n-1, 0판 (도장 이력 없음) as 무사고, and rejects 0판 미만 as a filter", () => {
    expect(checkAccidentKey({ policy: "paint_max", n: 2, op: "lt" }, painted2)).toBe(F);
    expect(checkAccidentKey({ policy: "paint_max", n: 3, op: "lt" }, painted2)).toBe(P);
    const clean = judgmentFromPos({}, { site: "kolon" });
    for (const j of [clean, painted2, judgmentFromCoarse(0, { site: "kolon" })]) {
      expect(checkAccidentKey({ policy: "paint_max", n: 0 }, j)).toBe(checkAccidentKey(K1, j));
      expect(checkAccidentKey({ policy: "paint_max", n: 1, op: "lt" }, j)).toBe(checkAccidentKey(K1, j));
    }
    expect(checkAccidentKey({ policy: "paint_max", n: 0, op: "lt" }, painted2)).toBe(P); // not a filter
    expect(AccidentFilter.safeParse({ policy: "paint_max", n: 0, op: "lt" }).success).toBe(false);
    expect(AccidentFilter.safeParse({ policy: "paint_max" }).success).toBe(false);
    expect(AccidentFilter.safeParse({ policy: "no_accident" }).success).toBe(false); // the old policy names are gone from X2
  });

  it("switches 도장 on a frame position between a 골격 판정 (default) and none", () => {
    const quarterPaint = judgmentFromPos({ "P06.L": ["PAINT"] }, { site: "kolon" });
    expect([frameFlag(quarterPaint), frameFlag(quarterPaint, false)]).toEqual([true, false]);
    expect(checkAccidentKey(K6, quarterPaint)).toBe(F);
    expect(checkAccidentKey(legal(K6), quarterPaint)).toBe(P);
  });

  it("applies both keys to a count stated with 차대·골격 사고 없음 (골격 무사고 도장 2판)", () => {
    const K2F: AccidentKeyFilter = { policy: "paint_max", n: 2, frame_clean: true };
    const memberSheet = judgmentFromPos({ "P12.F.L": ["SHEET_WELD"] }, { site: "kolon" }); // 1 판정, on the frame
    const quarterPaint = judgmentFromPos({ "P06.L": ["PAINT"] }, { site: "kolon" });
    expect([checkAccidentKey(K2, memberSheet), checkAccidentKey(K2F, memberSheet)]).toEqual([P, F]);
    expect([checkAccidentKey(K2F, painted2), checkAccidentKey(K2F, quarterPaint), checkAccidentKey(legal(K2F), quarterPaint)]).toEqual([P, F, P]);
    // a count the evidence settles but a frame it cannot: unknown, never passed
    expect(checkAccidentKey(K2F, judgmentFromPos({ P01: ["PAINT"] }, { site: "kolon", unknownSymbol: true }))).toBe(U);
    expect(checkAccidentKey(K2F, judgmentFromCoarse(5, { site: "kolon" }))).toBe(F);
    expect(accidentKeyKo(K2F)).toBe("도장 2판 이하 · 차대·골격 사고 없음");
    expect(AccidentFilter.parse({ policy: "paint_max", n: 2, frame_clean: true })).toMatchObject({ frame_clean: true });
  });

  it("keeps any and the flood preference apart from the keys", () => {
    expect(checkAccidentKey({ policy: "any" }, judgmentNone())).toBe(P);
    expect(checkAccidentKey({ policy: "any" }, judgmentFromCoarse(9, { site: "kolon" }))).toBe(F);
    expect(checkAccidentKey(K1, undefined)).toBe(U);
    expect(checkFloodFree(judgmentFromPos({}, { site: "kolon", flood: false }))).toBe(P);
    expect(checkFloodFree(judgmentFromPos({}, { site: "kolon", flood: true }))).toBe(F);
    expect(checkFloodFree(judgmentFromCoarse(9, { site: "kolon" }))).toBe(F);
    expect(checkFloodFree(judgmentNone())).toBe(U);
  });

  it("returns the value of the key in the user's words, never the grade or site letters", () => {
    expect(judgmentText(judgmentFromPos({}, { site: "kolon" }), "no_judgment")).toBe("판정 값 없음");
    expect(judgmentText(judgmentFromPos({}, { site: "kolon" }), "paint_max")).toBe("0판");
    expect(judgmentText(painted2, "paint_max")).toBe("판정 2판: 후드 도장, 프론트펜더(우) 도장");
    expect(judgmentText(judgmentFromCoarse(3, { site: "kolon" }), "paint_max")).toBe("판정 1판 이상 (목록 표기 기준)");
    expect(judgmentText(judgmentFromPos({ "P06.L": ["SHEET_WELD"], P01: ["PAINT"] }, { site: "kolon" }), "frame_accident")).toBe("골격 판정 쿼터패널(좌) 판금·용접");
    expect(judgmentText(painted2, "frame_clean")).toBe("1랭크 판정만: 후드 도장, 프론트펜더(우) 도장");
    expect(judgmentText(judgmentFromPos({}, { site: "kolon" }), "frame_clean")).toBe("판정 없음");
    expect(judgmentText(judgmentFromCoarse(5, { site: "kolon" }), "frame_accident")).toBe("골격 판정 있음 (부위 미상) (목록 표기 기준)");
    expect(judgmentText(judgmentFromCoarse(0, { site: "kolon" }), "frame_clean")).toBe("골격 판정 미확인 (목록 표기 기준)");
    expect(judgmentText(judgmentFromPos({ "P02.R": ["PAINT"] }, { site: "glovis", badge: "사고" }), "no_judgment")).toBe("판정 1판: 프론트펜더(우) 도장 · 판정 불일치");
    expect([K1, K2, { ...K2, op: "lt" as const }, K2S, { policy: "paint_max" as const, n: 0 }, K5, K6].map(accidentKeyKo)).toEqual([
      "무사고 — 판정 값 전무", "도장 2판 이하", "도장 2판 미만", "무사고 도장 2판 이하", "도장 이력 없음 — 0판", "차대·골격 사고 있음", "차대·골격 사고 없음",
    ]);
  });
});
