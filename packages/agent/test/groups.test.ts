/**
 * 차종·세대 > 하위군 recomputed by the CRM (AAA_SEARCH_CONTRACT §3.2): the port of AAA's node key / label and disc
 * subgroup rules, on made-up lot names (public model and generation names only).
 */
import type { GenerationScope } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import {
  catOf,
  ccLabel,
  ccOf,
  cProfileText,
  DEFAULT_DISC,
  detectDisc,
  discKey,
  discLabel,
  diversify,
  FUEL_NODE,
  diversifyTies,
  generationCheck,
  tableKnowsGeneration,
  varyingKeys,
  nkey,
  nodeKey,
  nodeLabel,
  normMaker,
  recomputeGroup,
  relabelSubgroups,
  seatsOf,
  TRANS_NODE,
  type DiscIn,
  type GroupInput,
} from "../src/v6/groups.js";
import { lotGeneration } from "../src/parser/generations.js";

const lot = (o: Partial<GroupInput>): GroupInput => ({
  maker: "기아",
  family: "쏘렌토",
  gen: "MQ4",
  trim: null,
  fuel_code: "FU_DSL",
  transmission_code: "TR_AT",
  c: { body_type: ["BT_SUV_M"], vehicle_kind: ["VK_PASS"] },
  cc: null,
  seats: null,
  ...o,
});
const disc = (o: Partial<DiscIn>) => detectDisc({ name: "", trim: "", family: "", body: "", vtype: "", cc: null, seats: null, opts: null, ...o });

describe("차종·세대 node", () => {
  it("keys the node 제조사|차종|세대|연료|변속 and labels it '차종 › 세대 · 연료 변속'", () => {
    expect(nodeKey("기아", "쏘렌토", "MQ4", "디젤", "A/T")).toBe("기아|쏘렌토|MQ4|디젤|A/T");
    expect(nodeLabel("쏘렌토", "MQ4", "디젤", "A/T")).toBe("쏘렌토 › MQ4 · 디젤 A/T");
    expect(nodeLabel("포터2", "", "디젤", "M/T")).toBe("포터2 › (세대 미상) · 디젤 M/T");
    expect(nodeLabel("포터2", null, "", "")).toBe("포터2 › (세대 미상)");
    expect(recomputeGroup(lot({ maker: "KG모빌리티(쌍용)", family: "렉스턴", gen: null })).node.key).toBe("KG모빌리티|렉스턴||디젤|A/T");
  });

  it("maps the codebook fuel and transmission codes to the collector's node parts", () => {
    expect([FUEL_NODE.FU_GAS, FUEL_NODE.FU_MHEV, FUEL_NODE.FU_HEV_D, FUEL_NODE.FU_PHEV, FUEL_NODE.FU_GAS_LPG, FUEL_NODE.FU_ETC]).toEqual(["가솔린", "가솔린", "하이브리드", "PHEV", "가솔린+LPG", ""]);
    expect([TRANS_NODE.TR_MT, TRANS_NODE.TR_DCT, TRANS_NODE.TR_RED]).toEqual(["M/T", "A/T", "A/T"]);
    expect(recomputeGroup(lot({ fuel_code: null, transmission_code: "TR_X" })).node.key).toBe("기아|쏘렌토|MQ4||");
    expect(recomputeGroup(lot({ fuel_code: "constructor" })).node.key).toBe("기아|쏘렌토|MQ4||A/T"); // own keys only
  });

  it("compares names with the collector's nkey and normalises makers", () => {
    expect(nkey(" 더 뉴 쏘렌토(MQ4) ")).toBe("더뉴쏘렌토mq4");
    expect(["르노코리아(삼성)", "쌍용", "쉐보레(GM대우)", "메르세데스-벤츠", "현대"].map(normMaker)).toEqual(["르노", "KG모빌리티", "쉐보레", "벤츠", "현대"]);
  });
});

describe("하위군 (disc subgroups)", () => {
  it("puts a lot in a category from the vehicle type, then the body code", () => {
    expect(catOf("BT_SUV_M", "", null, "")).toBe("SUV");
    expect(catOf("BT_RV", "", 9, "카니발 9인승")).toBe("RV");
    expect(catOf("BT_RV", "", 12, "스타렉스 12인승")).toBe("승합");
    expect(catOf("BT_RV", "", null, "스타렉스 밴")).toBe("승합");
    expect(catOf("BT_MID", "화물", null, "")).toBe("화물");
    expect(catOf("BT_LIGHT", "", null, "")).toBe("경차");
    expect(catOf("BT_LARGE", "", null, "")).toBe("세단");
    expect(catOf("", "", null, "")).toBe("기타");
  });

  it("tells a 경차 밴 from a 승용 by 밴 as a whole word, VAN, 2인승 or 화물 - not 어드밴스", () => {
    const light = (name: string) => disc({ name, body: "BT_LIGHT" }).vals.van;
    expect(["레이 밴", "레이 VAN", "모닝 2인승", "다마스 화물"].map(light)).toEqual(["밴", "밴", "밴", "밴"]);
    expect(["모닝 어드밴스", "레이 시그니처", "캐스퍼 밴티지"].map(light)).toEqual(["승용", "승용", "승용"]);
  });

  it("reads SUV drive, seats and cc from the name, then the info fields and the option names", () => {
    expect(disc({ name: "쏘렌토 MQ4 2.2 4WD 7인승", body: "BT_SUV_M" }).vals).toEqual({ drive: "4WD", seats: "7인승", cc: "2.2" });
    expect(disc({ name: "투싼 NX4", body: "BT_SUV_M", cc: 1598, seats: 5 }).vals).toEqual({ drive: "", seats: "5인승", cc: "1.6" });
    expect(disc({ name: "투싼 NX4 2WD", body: "BT_SUV_M" }).vals.drive).toBe("2WD");
    expect(disc({ name: "투싼 NX4", body: "BT_SUV_M", opts: ["AWD 시스템"] }).vals.drive).toBe("4WD");
    expect(disc({ name: "EV6", body: "BT_SUV_M", cc: 0, fuel: "전기" }).vals.cc).toBe("");
    expect(ccLabel(2497, 0.5)).toBe("2.5");
    expect([ccOf("1,998cc"), ccOf(null, "그랜저 3.0T"), ccOf("abc"), seatsOf(null, "스타리아 11인승"), seatsOf(60)]).toEqual([1998, 3000, null, 11, null]);
  });

  it("names 화물 cargo: 픽업 by name, cab and box words, a truck with a cab or 장축 and no box is a 카고", () => {
    const truck = (name: string, vtype = "") => disc({ name, body: "BT_TRUCK", vtype }).vals.cargo;
    expect(truck("렉스턴 스포츠 칸 프레스티지")).toBe("픽업");
    expect(truck("포터2 킹캡")).toBe("킹캡 카고");
    expect(truck("포터2 슈퍼캡 초장축")).toBe("슈퍼캡 카고");
    expect(truck("봉고3 더블캡 냉동탑")).toBe("더블캡 냉동탑");
    expect(truck("봉고3 윙바디")).toBe("윙바디");
    expect(truck("마이티")).toBe("");
    expect(truck("어떤 트럭", "픽업")).toBe("픽업");
  });

  it("keys a subgroup by every key of its category, unknown as k=, and labels it with the keys that vary in the node", () => {
    const d = disc({ name: "투싼 NX4", body: "BT_SUV_M" });
    expect(discKey(d)).toBe("drive=&seats=&cc=");
    expect(discLabel(d.vals, ["drive", "seats", "cc"])).toBe("구동 미상 · 인승 미상 · 배기량 미상");
    expect(discLabel({}, [])).toBe("단일");
    // a category the configuration gives no keys: one subgroup, labelled 단일
    const none = { ...DEFAULT_DISC, cats: { ...DEFAULT_DISC.cats, 기타: [] } };
    expect(recomputeGroup(lot({ c: null }), none).sub).toEqual({ key: "", label: "단일", values: {} });
    const groups = relabelSubgroups([
      recomputeGroup(lot({ name: "쏘렌토 MQ4 2.2 4WD 7인승" })),
      recomputeGroup(lot({ name: "쏘렌토 MQ4 2.2 2WD 7인승" })),
      recomputeGroup(lot({ name: "쏘렌토 MQ4 2.2 2WD 7인승" })),
      recomputeGroup(lot({ family: "카니발", gen: "KA4", name: "카니발 KA4 9인승", c: { body_type: ["BT_RV"] } })),
    ]);
    expect(groups.map((g) => g.sub!.label)).toEqual(["4WD", "2WD", "2WD", "9인승"]); // one subgroup in the node: every key
    expect(groups.map((g) => g.sub!.key)).toEqual(["drive=4WD&seats=7인승&cc=2.2", "drive=2WD&seats=7인승&cc=2.2", "drive=2WD&seats=7인승&cc=2.2", "seats=9인승"]);
    expect(groups[0]).toMatchObject({ clusters: [], source: "crm-recompute" });
  });

  it("labels the subgroups of a node that mixes body categories by every member's keys, never one label for two keys", () => {
    // made-up: one 승합 subgroup (seats only) and one with drive, seats and cc in the same node
    const members = [
      { key: "seats=11인승", values: { seats: "11인승" } },
      { key: "drive=&seats=12인승&cc=", values: { drive: "", seats: "12인승", cc: "" } },
    ];
    expect(varyingKeys(members)).toEqual(["seats"]);
    const a = { key: "seats=9인승", values: { seats: "9인승" } };
    const b = { key: "drive=4WD&seats=9인승&cc=2.2", values: { drive: "4WD", seats: "9인승", cc: "2.2" } };
    const keys = varyingKeys([a, b]);
    expect(keys).toEqual(["drive", "cc"]);
    expect(discLabel(a.values, keys)).not.toBe(discLabel(b.values, keys));
  });
});

describe("generation scope, C profile and diversity", () => {
  const mq4: GenerationScope = { family: "sorento", stems: ["기아|쏘렌토|신형쏘렌토(MQ4)", "기아|쏘렌토|더 뉴쏘렌토(MQ4)"], codes: ["MQ4"], years: [2020, null], term: "쏘렌토 MQ4", ambiguous: false };

  it("matches a lot's 차종·세대 stem with nkey; an unknown 세대 inside the span ±1 is unknown, outside it fails", () => {
    expect(generationCheck([mq4], "sorento", 2021, "기아|쏘렌토|더 뉴 쏘렌토 (MQ4)|디젤|A/T")).toBe("pass");
    expect(generationCheck([mq4], "sorento", 2018, "기아|쏘렌토|올 뉴 쏘렌토(UM)|디젤|A/T")).toBe("fail");
    expect(generationCheck([mq4], "sorento", 2019, "기아|쏘렌토||디젤|A/T")).toBe("unknown");
    expect(generationCheck([mq4], "sorento", 2017, "기아|쏘렌토||디젤|A/T")).toBe("fail");
    expect(generationCheck([mq4], "sorento", null, "기아|쏘렌토||디젤|A/T")).toBe("fail");
    expect(generationCheck([mq4], "carnival", 2010, "기아|카니발|올 뉴 카니발(YP)|디젤|A/T")).toBe("pass"); // its family has no generation entry
  });

  it("reads a 세대 the table does not know like 세대 미상, and a code in brackets or an ordinal as the generation", () => {
    // the table lists only the hybrid string of GN7: the plain one is unknown to it, kept for review inside the span
    const gn7: GenerationScope = { family: "grandeur", stems: ["현대|그랜저|디 올뉴그랜저 하이브리드"], codes: ["GN7"], years: [2022, null], term: "그랜저 gn7", ambiguous: false };
    expect(generationCheck([gn7], "grandeur", 2024, "현대|그랜저|디 올뉴그랜저|가솔린|A/T")).toBe("unknown");
    expect(generationCheck([gn7], "grandeur", 2019, "현대|그랜저|디 올뉴그랜저|가솔린|A/T")).toBe("fail");
    expect(generationCheck([gn7], "grandeur", 2024, "현대|그랜저|그랜저 IG|가솔린|A/T")).toBe("fail"); // a known IG string
    expect(tableKnowsGeneration("현대|그랜저|디 올뉴그랜저|가솔린|A/T", "grandeur")).toBe(false);
    // a code in brackets gives the generation, not the phase: unknown under a phase scope, pass under the whole one
    const dl3fl: GenerationScope = { family: "k5", stems: ["기아|K5|더 뉴K5(DL3)"], codes: ["DL3"], years: [2023, null], term: "더 뉴 k5", ambiguous: false };
    expect(generationCheck([dl3fl], "k5", 2024, "기아|K5|더 뉴K5 하이브리드(DL3)|하이브리드|A/T")).toBe("unknown");
    expect(lotGeneration("기아|K5|K5 하이브리드(DL3)", "k5")).toMatchObject({ code: "DL3", phase: false });
    // a generation with no 세대 strings at all: the ordinal names it
    const g70: GenerationScope = { family: "7 series", stems: [], codes: ["G70"], years: [2022, null], term: "7시리즈 g70", ambiguous: false };
    expect(generationCheck([g70], "7 series", 2023, "BMW|7시리즈|7시리즈(7세대)|가솔린|A/T")).toBe("pass");
    expect(generationCheck([g70], "7 series", 2018, "BMW|7시리즈|7시리즈(6세대)|가솔린|A/T")).toBe("fail");
  });

  it("writes the C 블록 정규화 값 like the user's 모닝 example", () => {
    const morning = { manufacturer_tier: ["MT_KOR_MASS"], vehicle_kind: ["VK_PASS"], body_type: ["BT_LIGHT"], fuel_type: ["FU_GAS"], transmission: ["TR_AT"], color4: ["CG_CHROMATIC"] };
    expect(cProfileText(morning)).toBe("제조사 티어 국산 대중 | 종별(자동차관리법 분류) 승용 | 차종(크기·형태) 경차 | 연료·동력 가솔린 | 변속기 자동(토크컨버터) | 색상군 유채색·기타");
  });

  it("round-robins over 차종·세대 nodes, up to two per node per pass, nodes in order of their first item", () => {
    const items = ["a1", "a2", "a3", "a4", "b1", "c1", "c2", "c3"];
    expect(diversify(items, (x) => x[0]!)).toEqual(["a1", "a2", "b1", "c1", "c2", "a3", "a4", "c3"]);
    expect(diversify(items, (x) => x[0]!, 1)).toEqual(["a1", "b1", "c1", "a2", "c2", "a3", "c3", "a4"]);
    expect(diversify([], (x: string) => x)).toEqual([]);
  });

  it("round-robins only within a run of equal scores, so a less similar item never moves ahead", () => {
    const items = [["A1", 1], ["A2", 1], ["A3", 1], ["B1", 0.4]] as const;
    expect(diversifyTies(items, (x) => x[1], (x) => x[0][0]!).map((x) => x[0])).toEqual(["A1", "A2", "A3", "B1"]);
    const tied = [["A1", 1], ["A2", 1], ["A3", 1], ["B1", 1], ["C1", 0.5], ["C2", 0.5], ["D1", 0.5]] as const;
    expect(diversifyTies(tied, (x) => x[1], (x) => x[0][0]!).map((x) => x[0])).toEqual(["A1", "A2", "B1", "A3", "C1", "C2", "D1"]);
  });
});
