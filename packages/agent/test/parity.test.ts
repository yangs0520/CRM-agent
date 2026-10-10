/**
 * Expected outputs of the deterministic modules (PRD AC-22). The files in ./golden
 * were exported from the Python reference implementation on 2026-10-10 and are owned
 * by the TypeScript implementation since PRD v1.4 (Q21 - TypeScript is the standard);
 * see ./golden/README.md for the changes made since.
 */
import { readFileSync } from "node:fs";
import { AgentConfig, Inquiry, Vehicle } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import { checkConstraints } from "../src/constraints.js";
import { renderMessage } from "../src/message.js";
import { fmtKm, fmtMoney } from "../src/money.js";
import { RuleBasedInquiryParser } from "../src/parser/rules.js";
import { appliedPrice, offerPrice } from "../src/pricing.js";
import { redactPii } from "../src/privacy.js";
import { pyTitle } from "../src/pycase.js";

const golden = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./golden/${name}`, import.meta.url), "utf8")) as T;

describe("redaction parity", () => {
  const cases = golden<Array<{ input: string; text: string; counts: Record<string, number> }>>("redaction.json");
  it.each(cases.map((c) => [c.input, c] as const))("%j", (_input, c) => {
    expect(redactPii(c.input)).toEqual({ text: c.text, counts: c.counts });
  });
});

describe("rule parser parity", () => {
  const cases = golden<Array<{ input: string; inquiry: Record<string, unknown> }>>("parser.json");
  const parser = new RuleBasedInquiryParser();
  it.each(cases.map((c) => [c.input, c] as const))("%j", (_input, c) => {
    const { inquiry_id, created_at, ...rest } = parser.parse(c.input, "C1", { inquiry_id: "Q1", now: "2026-10-09T10:00:00Z" });
    expect(inquiry_id).toBe("Q1");
    expect(created_at).toBe("2026-10-09T10:00:00Z");
    expect(rest).toEqual(c.inquiry);
  });
});

describe("offer price parity", () => {
  const cases = golden<Array<{ vehicle: unknown; markup?: number; applied_price?: number | null; offer_price: number | null }>>("offer_price.json");
  it.each(cases.map((c, i) => [i, c] as const))("case %i", (_i, c) => {
    const v = Vehicle.parse(c.vehicle);
    const cfg = AgentConfig.parse(c.markup === undefined ? {} : { offer_markup: c.markup });
    if (c.applied_price !== undefined) expect(appliedPrice(v)).toBe(c.applied_price);
    expect(offerPrice(v, cfg)).toBe(c.offer_price);
  });
});

describe("money formatting parity", () => {
  const cases = golden<Array<{ amount: number; KRW: string; USD: string; EUR: string; km: string }>>("money.json");
  it.each(cases.map((c) => [c.amount, c] as const))("%d", (_a, c) => {
    expect([fmtMoney(c.amount, "KRW"), fmtMoney(c.amount, "USD"), fmtMoney(c.amount, "EUR"), fmtKm(c.amount)]).toEqual([c.KRW, c.USD, c.EUR, c.km]);
  });
});

describe("constraint parity", () => {
  const { config, cases } = golden<{ config: unknown; cases: Array<{ inquiry: unknown; vehicle: unknown; reasons: string[] | null }> }>("constraints.json");
  const cfg = AgentConfig.parse(config);
  it.each(cases.map((c, i) => [i, c] as const))("case %i", (_i, c) => {
    expect(checkConstraints(Inquiry.parse(c.inquiry), Vehicle.parse(c.vehicle), cfg)).toEqual(c.reasons);
  });
});

describe("str.title() parity", () => {
  const cases = golden<Array<{ input: string; title: string }>>("title.json");
  it.each(cases.map((c) => [c.input, c] as const))("%j", (_input, c) => {
    expect(pyTitle(c.input)).toBe(c.title);
  });
});

describe("customer message parity", () => {
  const { vehicles, cases } = golden<{ vehicles: unknown[]; cases: Array<{ language: string; picks: string[]; subject: string; body: string }> }>("message.json");
  const byId = new Map(vehicles.map((v) => Vehicle.parse(v)).map((v) => [v.vehicle_id, v] as const));
  const cfg = AgentConfig.parse({});
  it.each(cases.map((c) => [c.language, c] as const))("language %j", (_l, c) => {
    const out = renderMessage({ inquiry_id: "Q7" }, { name: "Almaty Motors", language: c.language }, c.picks.map((vehicle_id) => ({ vehicle_id })), byId, cfg);
    expect(out).toEqual({ subject: c.subject, body: c.body });
  });

  it("never shows internal prices (AC-9)", () => {
    const body = cases.map((c) => c.body).join("\n");
    for (const v of byId.values()) {
      for (const internal of [v.hammer_price, v.start_price, v.reserve_price, v.transaction_price]) {
        if (internal) expect(body).not.toContain(`₩${Math.round(internal / 10_000).toLocaleString("en-US")}만`);
      }
    }
  });
});
