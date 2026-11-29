/**
 * 외판·골격 판정 (AAA_SEARCH_CONTRACT §4): the user's accident keys over every kind of evidence the three sites give.
 * 골격 사고 per the law (Q31) and 외판 n판 도장 (Q32), PRD §3 D15. All position records below are made up in the codebook's
 * position codes; no auction lot is used.
 */
import { AccidentFilter, AgentConfig, type AccidentJudgment } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import {
  accidentKeyKo,
  checkAccidentKey,
  checkFloodFree,
  isFrameAccident,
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
const K0: AccidentKeyFilter = { policy: "paint_max", n: 0 };
const K5: AccidentKeyFilter = { policy: "frame_accident" };
const K6: AccidentKeyFilter = { policy: "frame_clean" };

const P = "pass";
const U = "unknown";
const F = "fail";

describe("evidence -> judgment (contract §4.5)", () => {
  it("reads a complete KOLON / GLOVIS form exactly, a K Car form without paint, a masked symbol and a partial record without an upper bound", () => {
    const pos = { P01: ["PAINT"], "P03.F.L": ["PAINT"], "P02.L": ["SHEET_WELD"], "P12.F.L": ["NEED_REPAIR"] };
    for (const site of ["kolon", "glovis"]) {
      expect(judgmentFromPos(pos, { site })).toMatchObject({ evidence: "detail", n_min: 4, n_max: 4, outer_min: 3, outer_max: 3, exch: false, frame: true });
    }
    expect(judgmentFromPos({ "P02.L": ["SHEET_WELD"] }, { site: "kcar" })).toMatchObject({ evidence: "detail", n_min: 1, n_max: null, outer_min: 1, outer_max: null, exch: false, frame: false });
    expect(judgmentFromPos({ P01: ["PAINT"] }, { site: "kolon", unknownSymbol: true })).toMatchObject({ n_min: 1, n_max: null, outer_min: 1, outer_max: null, exch: null, frame: null });
    // rank 2 판금 is no 골격 사고 (Q31): a partial record cannot rule one out elsewhere
    expect(judgmentFromPos({ "P06.R": ["SHEET_WELD"] }, { site: "glovis", partial: true })).toMatchObject({ evidence: "partial", n_min: 1, n_max: null, outer_min: 1, outer_max: null, exch: null, frame: null });
    // a clean detail: 0판 on a form that records paint, no upper bound on K Car
    expect(judgmentFromPos({}, { site: "kolon" })).toMatchObject({ n_min: 0, n_max: 0, outer_min: 0, outer_max: 0, exch: false, frame: false });
    expect(judgmentFromPos({}, { site: "kcar" })).toMatchObject({ n_min: 0, n_max: null, outer_min: 0, outer_max: null, exch: false, frame: false });
    expect(judgmentFromPos({}, { site: "kolon" })).not.toHaveProperty("frame_es");
  });

  it("reads 골격 사고 per the law (Q31): 교환 on rank 2, 판금·용접 or 교환 on rank A/B/C, never 도장", () => {
    const frame = (pos: Record<string, string[]>) => judgmentFromPos(pos, { site: "kolon" }).frame;
    expect(["REPLACED", "WELD_CUT", "NEED_REPLACE"].map((t) => frame({ "P06.L": [t] }))).toEqual([true, true, true]);
    expect(["SHEET_WELD", "NEED_REPAIR", "DAMAGE", "PAINT"].map((t) => frame({ "P07": [t] }))).toEqual([false, false, false, false]);
    for (const part of ["P09", "P12.F.L", "P14.B.R", "P16"]) {
      expect(["REPLACED", "SHEET_WELD", "NEED_REPAIR", "DAMAGE", "PAINT"].map((t) => frame({ [part]: [t] })), part).toEqual([true, true, true, true, false]);
    }
    expect(frame({ P01: ["REPLACED"], "P02.L": ["SHEET_WELD"], P05: ["REPLACED"] })).toBe(false); // rank 1 never
    // the type set of a position decides, not the order the types come in
    expect(frame({ "P08.R": ["PAINT", "WELD_CUT"] })).toBe(true);
    expect([isFrameAccident("2", ["SHEET", "PAINT"]), isFrameAccident("2", ["EXCH"]), isFrameAccident("C", ["SHEET"]), isFrameAccident("A", ["PAINT"])]).toEqual([false, true, true, false]);
  });

  it("counts 외판 n판 도장 (Q32): outer positions with 도장 or 판금·용접, an exchange alone not, P05 never, once per position", () => {
    const outer = (pos: Record<string, string[]>) => judgmentFromPos(pos, { site: "kolon" });
    expect(outer({ P01: ["PAINT"], "P02.L": ["SHEET_WELD"], "P03.F.L": ["REPLACED"], P07: ["NEED_REPAIR"], "P08.R": ["DAMAGE"] })).toMatchObject({ n_min: 5, outer_min: 4, outer_max: 4 });
    expect(outer({ "P03.F.L": ["REPLACED", "PAINT"], P04: ["REPLACED", "SHEET_WELD", "PAINT"] })).toMatchObject({ n_min: 2, outer_min: 2, exch: true });
    expect(outer({ P05: ["PAINT"], "P14.A.L": ["PAINT"], P09: ["SHEET_WELD"] })).toMatchObject({ n_min: 3, outer_min: 0, outer_max: 0 });
    expect(outer({ "P06.?": ["PAINT"], "P02.L": ["NEED_PAINT"], P01: ["SCRATCH"] })).toMatchObject({ n_min: 1, outer_min: 1 }); // 도장 필요 is noted only
    const both = outer({ "P03.F.L": ["PAINT", "REPLACED"] }).judged;
    expect(both).toEqual([{ pos: "P03.F.L", part: "앞도어(좌)", rank: "1", class: "EXCH", classes: ["EXCH", "PAINT"] }]);
    expect(outer({ P01: ["PAINT"] }).judged[0]).not.toHaveProperty("classes");
  });

  it("reads coarse labels for what each site's label can say", () => {
    expect(judgmentFromCoarse(0, { site: "kolon" })).toMatchObject({ evidence: "coarse", n_min: 0, n_max: null, outer_min: 0, outer_max: null, exch: false, frame: false });
    expect(judgmentFromCoarse(0, { site: "kcar" })).toMatchObject({ exch: false, frame: null }); // the list never shows 판금
    expect(judgmentFromCoarse(0, { site: "glovis" })).toMatchObject({ exch: null, frame: null }); // the badge looks at frame exchanges only
    expect(judgmentFromCoarse(2, { site: "kcar" })).toMatchObject({ n_min: 1, exch: null, frame: null }); // 외판 교환 또는 판금: maybe 판금 only
    expect(judgmentFromCoarse(2, { site: "kolon" })).toMatchObject({ n_min: 1, exch: true, frame: null }); // KOLON's only label at 2 is 단순교환
    for (const level of [3, 4]) expect(judgmentFromCoarse(level, { site: "kolon" })).toMatchObject({ n_min: 1, exch: true, frame: null });
    for (const level of [5, 8]) expect(judgmentFromCoarse(level, { site: "kolon" })).toMatchObject({ n_min: 1, exch: null, frame: true });
    for (const level of [0, 2, 3, 5, 9]) expect(judgmentFromCoarse(level, { site: "kolon" }), String(level)).toMatchObject({ n_max: null, outer_min: 0, outer_max: null });
    expect(judgmentFromCoarse(9, { site: "kcar" })).toMatchObject({ special: true });
    expect(judgmentNone()).toMatchObject({ evidence: "none", n_min: 0, n_max: null, outer_min: 0, outer_max: null, exch: null, frame: null, special: null });
  });

  it("counts the current-state types with their class (D5) and only notes the others", () => {
    const j = judgmentFromPos({ "P02.L": ["NEED_REPLACE"], "P03.R.R": ["NEED_REPAIR"], P13: ["DAMAGE"], P01: ["NEED_PAINT", "SCRATCH"], P04: ["REFIT"] }, { site: "kolon" });
    expect(j.judged.map((x) => [x.pos, x.class])).toEqual([["P02.L", "EXCH"], ["P03.R.R", "SHEET"], ["P13", "SHEET"]]);
    expect(j.noted.map((x) => x.type)).toEqual(["NEED_PAINT", "SCRATCH", "REFIT"]);
    expect(j).toMatchObject({ n_min: 3, outer_min: 1, exch: true, frame: true });
  });

  it("counts a whole-car repaint as at least 13 판, history from the record, and flags a badge the detail refutes", () => {
    expect(judgmentFromPos({ P01: ["PAINT"] }, { site: "kolon", repaintAll: true })).toMatchObject({ n_min: 13, n_max: 13, outer_min: 13, outer_max: 13, repaint_all: true });
    expect(judgmentFromPos({}, { site: "kcar", repaintAll: true })).toMatchObject({ n_min: 13, n_max: null, outer_min: 13, outer_max: null });
    expect(judgmentFromCoarse(0, { site: "kolon", repaintAll: true })).toMatchObject({ n_min: 13, n_max: null, outer_min: 13, outer_max: null });
    expect(judgmentFromPos({}, { site: "kolon", special: false, flood: false })).toMatchObject({ special: false, flood: false });
    expect(judgmentFromPos({ "P02.R": ["PAINT"] }, { site: "glovis", badge: "사고" }).conflict).toBe(true);
    expect(judgmentFromPos({ "P12.F.R": ["REPLACED"] }, { site: "glovis", badge: "사고" })).not.toHaveProperty("conflict");
    expect(judgmentFromPos({ "P12.F.R": ["SHEET_WELD"] }, { site: "glovis", badge: "무사고" })).not.toHaveProperty("conflict"); // the badge allows a frame w
    // 사고 (주요골격 교환) against a complete record with only rank 2 판금: no 골격 사고 there, so the badge is refuted
    expect(judgmentFromPos({ "P06.L": ["SHEET_WELD"] }, { site: "glovis", badge: "사고" }).conflict).toBe(true);
    expect(judgmentFromPos({ "P06.L": ["SHEET_WELD"] }, { site: "glovis", badge: "사고", partial: true })).not.toHaveProperty("conflict");
  });

  it("labels positions for the approver", () => {
    expect(["P01", "P02.L", "P03.F.R", "P03.R.L", "P10.R", "P14.A.L", "P12.X", "P06.?", "P19"].map(positionLabel)).toEqual([
      "후드", "프론트펜더(좌)", "앞도어(우)", "뒤도어(좌)", "뒤크로스멤버", "A필러(좌)", "사이드멤버(위치 미상)", "쿼터패널(위치 미상)", "패키지트레이",
    ]);
  });
});

describe("the user's keys on each evidence (contract §4.4 × §4.5)", () => {
  // [evidence, judgment, K1 무사고, K2 외판 2판 도장 이하, K2 strict (무사고 도장 2판), K0 도장 이력 없음, K5 사고 있음, K6 사고 없음]
  const rows: Array<[string, AccidentJudgment, string, string, string, string, string, string]> = [
    ["KOLON detail, clean", judgmentFromPos({}, { site: "kolon" }), P, P, P, P, F, P],
    ["KOLON detail, 1랭크 판금 + 2 도장", judgmentFromPos({ P01: ["PAINT"], "P03.F.L": ["PAINT"], "P02.L": ["SHEET_WELD"] }, { site: "kolon" }), F, F, F, F, F, P],
    ["GLOVIS OCR, frame 판금", judgmentFromPos({ "P12.F.L": ["SHEET_WELD"] }, { site: "glovis" }), F, P, F, P, P, F],
    ["GLOVIS OCR, 도장 on a quarter panel", judgmentFromPos({ "P06.L": ["PAINT"] }, { site: "glovis" }), F, P, P, F, F, P],
    ["KOLON detail, 판금 on a quarter panel", judgmentFromPos({ "P06.L": ["SHEET_WELD"] }, { site: "kolon" }), F, P, P, F, F, P],
    ["KOLON detail, 교환 on a quarter panel", judgmentFromPos({ "P06.L": ["REPLACED"] }, { site: "kolon" }), F, P, F, P, P, F],
    ["KOLON detail, door 교환 + 도장", judgmentFromPos({ "P03.F.L": ["REPLACED", "PAINT"] }, { site: "kolon" }), F, P, F, F, F, P],
    ["KOLON detail, door 교환 only", judgmentFromPos({ "P03.F.L": ["REPLACED"] }, { site: "kolon" }), F, P, F, P, F, P],
    ["GLOVIS OCR, 도장 on a pillar and the radiator support", judgmentFromPos({ "P14.A.L": ["PAINT"], P05: ["SHEET_WELD"] }, { site: "glovis" }), F, P, P, P, F, P],
    ["KOLON detail, masked symbol", judgmentFromPos({ P01: ["PAINT"] }, { site: "kolon", unknownSymbol: true }), F, U, U, F, U, U],
    ["K Car detail, no X/W", judgmentFromPos({}, { site: "kcar" }), U, U, U, U, F, P],
    ["K Car detail, door X", judgmentFromPos({ "P03.F.L": ["REPLACED"] }, { site: "kcar" }), F, U, F, U, F, P],
    ["K Car detail, three W", judgmentFromPos({ P01: ["SHEET_WELD"], "P02.L": ["SHEET_WELD"], P04: ["SHEET_WELD"] }, { site: "kcar" }), F, F, F, F, F, P],
    ["GLOVIS opinion only, quarter 판금", judgmentFromPos({ "P06.R": ["SHEET_WELD"] }, { site: "glovis", partial: true }), F, U, U, F, U, U],
    ["KOLON 무사고", judgmentFromCoarse(0, { site: "kolon" }), U, U, U, U, F, P],
    ["KOLON 단순교환", judgmentFromCoarse(3, { site: "kolon" }), F, U, F, U, U, U],
    ["KOLON 골격", judgmentFromCoarse(5, { site: "kolon" }), F, U, F, U, P, F],
    ["K Car NONE_LISTED", judgmentFromCoarse(0, { site: "kcar" }), U, U, U, U, U, U],
    ["K Car EXCHANGE_OR_PANEL", judgmentFromCoarse(2, { site: "kcar" }), F, U, U, U, U, U],
    ["KOLON 단순교환 (grade 2)", judgmentFromCoarse(2, { site: "kolon" }), F, U, F, U, U, U],
    ["GLOVIS badge 무사고", judgmentFromCoarse(0, { site: "glovis" }), U, U, U, U, U, U],
    ["GLOVIS badge 단순교환", judgmentFromCoarse(3, { site: "glovis" }), F, U, F, U, U, U],
    ["GLOVIS badge 사고", judgmentFromCoarse(5, { site: "glovis" }), F, U, F, U, P, F],
    ["no record", judgmentNone(), U, U, U, U, U, U],
    ["special (grade 9)", judgmentFromCoarse(9, { site: "kolon" }), F, F, F, F, U, F],
    ["special on a clean detail", judgmentFromPos({}, { site: "kolon", special: true }), F, F, F, F, F, F],
  ];
  it.each(rows)("%s", (_name, j, k1, k2, k2s, k0, k5, k6) => {
    expect([K1, K2, K2S, K0, K5, K6].map((f) => checkAccidentKey(f, j))).toEqual([k1, k2, k2s, k0, k5, k6]);
  });
});

describe("key details", () => {
  const painted2 = judgmentFromPos({ P01: ["PAINT"], "P02.R": ["PAINT"] }, { site: "kolon" });

  it("reads 미만 as n-1, 0판 (도장 이력 없음) as 외판 0판 도장 (not 무사고), and rejects 0판 미만 as a filter", () => {
    expect(checkAccidentKey({ policy: "paint_max", n: 2, op: "lt" }, painted2)).toBe(F);
    expect(checkAccidentKey({ policy: "paint_max", n: 3, op: "lt" }, painted2)).toBe(P);
    const clean = judgmentFromPos({}, { site: "kolon" });
    const doorExchanged = judgmentFromPos({ "P03.F.L": ["REPLACED"] }, { site: "kolon" });
    const pillarPainted = judgmentFromPos({ "P14.A.L": ["PAINT"] }, { site: "kolon" });
    for (const j of [clean, painted2, doorExchanged, pillarPainted, judgmentFromCoarse(0, { site: "kolon" })]) {
      expect(checkAccidentKey({ policy: "paint_max", n: 1, op: "lt" }, j)).toBe(checkAccidentKey(K0, j));
    }
    // an exchange alone and 도장 off the outer panels pass 도장 이력 없음; 무사고 fails both
    expect([doorExchanged, pillarPainted].map((j) => [checkAccidentKey(K0, j), checkAccidentKey(K1, j)])).toEqual([[P, F], [P, F]]);
    expect(checkAccidentKey({ ...K0, strict: true }, doorExchanged)).toBe(F);
    expect(checkAccidentKey({ policy: "paint_max", n: 0, op: "lt" }, painted2)).toBe(P); // not a filter
    expect(AccidentFilter.safeParse({ policy: "paint_max", n: 0, op: "lt" }).success).toBe(false);
    expect(AccidentFilter.safeParse({ policy: "paint_max" }).success).toBe(false);
    expect(AccidentFilter.safeParse({ policy: "no_accident" }).success).toBe(false); // the old policy names are gone from X2
  });

  it("drops the old frame-paint switch: 도장 is never a 골격 사고, and a stored key or config still parses", () => {
    const quarterPaint = judgmentFromPos({ "P06.L": ["PAINT"] }, { site: "kolon" });
    expect([checkAccidentKey(K5, quarterPaint), checkAccidentKey(K6, quarterPaint)]).toEqual([F, P]);
    expect(AccidentFilter.parse({ policy: "frame_clean", frame_counts_paint: true })).not.toHaveProperty("frame_counts_paint");
    expect(AgentConfig.parse({ accident_frame_counts_paint: false })).not.toHaveProperty("accident_frame_counts_paint");
  });

  it("applies both keys to a count stated with 차대·골격 사고 없음 (골격 무사고 도장 2판)", () => {
    const K2F: AccidentKeyFilter = { policy: "paint_max", n: 2, frame_clean: true };
    const memberSheet = judgmentFromPos({ "P12.F.L": ["SHEET_WELD"] }, { site: "kolon" }); // 골격 사고, no outer panel
    const quarterPaint = judgmentFromPos({ "P06.L": ["PAINT"] }, { site: "kolon" });
    const quarterReplaced = judgmentFromPos({ "P06.L": ["REPLACED"] }, { site: "kolon" });
    expect([checkAccidentKey(K2, memberSheet), checkAccidentKey(K2F, memberSheet)]).toEqual([P, F]);
    expect([checkAccidentKey(K2F, painted2), checkAccidentKey(K2F, quarterPaint), checkAccidentKey(K2F, quarterReplaced)]).toEqual([P, P, F]);
    // a count the evidence settles but a frame it cannot: unknown, never passed
    expect(checkAccidentKey(K2F, judgmentFromPos({ P01: ["PAINT"] }, { site: "kolon", unknownSymbol: true }))).toBe(U);
    expect(checkAccidentKey(K2F, judgmentFromCoarse(5, { site: "kolon" }))).toBe(F);
    expect(accidentKeyKo(K2F)).toBe("외판 2판 도장 이하 · 차대·골격 사고 없음");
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
    const clean = judgmentFromPos({}, { site: "kolon" });
    expect(judgmentText(clean, "no_judgment")).toBe("판정 값 없음");
    expect(judgmentText(clean, "paint_max")).toBe("외판 0판 도장");
    expect(judgmentText(painted2, "paint_max")).toBe("외판 2판 도장: 후드 도장, 프론트펜더(우) 도장");
    const mixed = judgmentFromPos({ "P03.F.L": ["REPLACED", "PAINT"], P07: ["SHEET_WELD"], "P06.R": ["REPLACED"], P09: ["PAINT"] }, { site: "kolon" });
    expect(judgmentText(mixed, "paint_max")).toBe("외판 2판 도장: 앞도어(좌) 도장, 루프 판금·용접");
    expect(judgmentText(mixed, "no_judgment")).toBe("판정 4판: 앞도어(좌) 교환·도장, 쿼터패널(우) 교환, 루프 판금·용접, 프론트패널 도장");
    expect(judgmentText(mixed, "frame_accident")).toBe("골격 사고 쿼터패널(우) 교환");
    expect(judgmentText(judgmentFromPos({ "P02.L": ["SHEET_WELD"], "P03.F.L": ["REPLACED"] }, { site: "kcar" }), "paint_max")).toBe("외판 1판 도장 이상: 프론트펜더(좌) 판금·용접");
    expect(judgmentText(judgmentFromCoarse(3, { site: "kolon" }), "paint_max")).toBe("외판 0판 도장 이상 (목록 표기 기준)");
    expect(judgmentText(judgmentFromPos({ "P06.L": ["SHEET_WELD"], P01: ["PAINT"] }, { site: "kolon" }), "frame_accident")).toBe("골격 사고 아님 — 후드 도장, 쿼터패널(좌) 판금·용접");
    expect(judgmentText(painted2, "frame_clean")).toBe("골격 사고 아님 — 후드 도장, 프론트펜더(우) 도장");
    expect(judgmentText(clean, "frame_clean")).toBe("판정 없음");
    expect(judgmentText(judgmentFromCoarse(5, { site: "kolon" }), "frame_accident")).toBe("골격 사고 있음 (부위 미상) (목록 표기 기준)");
    expect(judgmentText(judgmentFromCoarse(0, { site: "kolon" }), "frame_clean")).toBe("판정 없음 (목록 표기 기준)");
    expect(judgmentText(judgmentFromCoarse(0, { site: "kcar" }), "frame_clean")).toBe("골격 사고 미확인 (목록 표기 기준)");
    expect(judgmentText(judgmentFromPos({ "P02.R": ["PAINT"] }, { site: "glovis", badge: "사고" }), "no_judgment")).toBe("판정 1판: 프론트펜더(우) 도장 · 판정 불일치");
    expect([K1, K2, { ...K2, op: "lt" as const }, K2S, K0, K5, K6].map(accidentKeyKo)).toEqual([
      "무사고 — 판정 값 전무", "외판 2판 도장 이하", "외판 2판 도장 미만", "무사고 외판 2판 도장 이하", "도장 이력 없음 — 외판 0판 도장", "차대·골격 사고 있음", "차대·골격 사고 없음",
    ]);
  });
});
