/**
 * The 탐색 대상 of an inquiry (kit 0.12.8 ②, v6/inquiry-target.ts): '차종·세대 | 하위군' read from the parsed inquiry, on
 * made-up inquiry texts (public model and generation names only).
 */
import { Inquiry } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import { RuleBasedInquiryParser } from "../src/parser/rules.js";
import { inquiryTarget, MAX_TARGET_CHARS, targetSnapshot } from "../src/v6/inquiry-target.js";

const parser = new RuleBasedInquiryParser();
const read = (text: string) => inquiryTarget(parser.parse(text, "C1", { now: "2026-10-25T00:00:00Z" }));
const base = { inquiry_id: "Q1", customer_id: "C1", created_at: "2026-10-25T00:00:00Z" };

describe("탐색 대상 (차종·세대 | 하위군)", () => {
  it("a named generation: the table's maker, 차종 and generation name with its code; the fuel and transmission as AAA's node label has them", () => {
    expect(read("Sorento MQ4")).toEqual({ label: "기아 쏘렌토 › 4세대 쏘렌토 (MQ4)", node: "기아 쏘렌토 › 4세대 쏘렌토 (MQ4)", sub: null });
    expect(read("4세대 쏘렌토 디젤 오토").node).toBe("기아 쏘렌토 › 4세대 쏘렌토 (MQ4) · 디젤 A/T");
    // one phase by its own name; an ambiguous name names every candidate and says so
    expect(read("쏘렌토 MQ4 더 뉴 쏘렌토").node).toBe("기아 쏘렌토 › 더 뉴 쏘렌토 (MQ4)");
    expect(read("더 뉴 쏘렌토").node).toMatch(/^기아 쏘렌토 › .+ \(UM\) \/ .+ \(MQ4\) \(세대 모호\)$/u);
    // a name that holds its code gets no second one; a generation the table cannot resolve is not 전 세대
    expect(read("그랜저 IG 하이브리드").node).toBe("현대 그랜저 › 그랜저 IG · 하이브리드");
    expect(read("1세대 카니발").node).toBe("기아 카니발 › 1세대 카니발 (세대 미확인)");
  });

  it("a model without a generation: its Korean name and 전 세대; a make, a class or nothing named", () => {
    expect(read("Sorento 2021 please").label).toBe("기아 쏘렌토 › 전 세대");
    expect(read("Sorento MQ4 or Sportage").node).toBe("기아 쏘렌토 › 4세대 쏘렌토 (MQ4) / 기아 스포티지 › 전 세대");
    expect(read("Hyundai cars under 20000 USD").node).toBe("현대 전 차종");
    expect(inquiryTarget(Inquiry.parse({ ...base, body_types: ["suv"] })).node).toBe("차급 SUV");
    expect(inquiryTarget(Inquiry.parse({ ...base, intent: "anything" })).label).toBe("차종 지정 없음");
    // a model the generation table does not hold: the alias table's Korean spelling
    expect(inquiryTarget(Inquiry.parse({ ...base, models: ["malibu"] })).node).toBe("말리부 › 전 세대");
    expect(inquiryTarget(Inquiry.parse({ ...base, models: ["palisade"] })).node).toBe("현대 팰리세이드 › 전 세대");
  });

  it("하위군: the keys the inquiry names in AAA's words - 구동, 인승, 배기량, 적재함", () => {
    expect(read("Sorento MQ4 7 seater 4WD")).toEqual({ label: "기아 쏘렌토 › 4세대 쏘렌토 (MQ4) | 4WD · 7인승", node: "기아 쏘렌토 › 4세대 쏘렌토 (MQ4)", sub: "4WD · 7인승" });
    expect(inquiryTarget(Inquiry.parse({ ...base, models: ["sorento"], displacement_cc: 2151, seats: { values: [7] } })).label).toBe("기아 쏘렌토 › 전 세대 | 7인승 · 2.2");
    expect(inquiryTarget(Inquiry.parse({ ...base, models: ["carnival"], seats: { min: 9 } })).sub).toBe("9인승 이상");
    expect(inquiryTarget(Inquiry.parse({ ...base, models: ["porter"], text: "포터 더블캡 탑차" })).sub).toBe("더블캡 탑차");
    expect(inquiryTarget(Inquiry.parse({ ...base, models: ["sorento"], text: "awd" })).sub).toBe("4WD");
    // a form's 9 details, as targeting reads them
    const spec = { maker: "기아", name: "쏘렌토", first_registration: null, year: 2021, km: null, color: null, fuel: "디젤", cc: 2151, transmission: null, seats: 7 };
    expect(inquiryTarget(Inquiry.parse({ ...base, spec })).label).toBe("기아 쏘렌토 › 전 세대 · 디젤 | 7인승 · 2.2");
  });

  it("the deal's copy is cut at 160 characters", () => {
    const long = "가".repeat(200);
    expect(Array.from(targetSnapshot(long))).toHaveLength(MAX_TARGET_CHARS);
    expect(targetSnapshot(long).endsWith("…")).toBe(true);
    expect(targetSnapshot("  기아 쏘렌토 › 전 세대 ")).toBe("기아 쏘렌토 › 전 세대");
  });
});
