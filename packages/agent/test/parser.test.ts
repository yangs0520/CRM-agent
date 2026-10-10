import { describe, expect, it, vi } from "vitest";
import {
  AccountPinError,
  ANTHROPIC_API_BASE,
  ClaudeInquiryParser,
  InquiryParser,
  InquiryParseError,
  keyFingerprint,
  pinnedClient,
  type MessagesParseClient,
} from "../src/parser/index.js";

const KEY = "sk-ant-test-company-key";
const PIN = keyFingerprint(KEY);
const quiet = { info: () => {}, warn: () => {} };
const extraction = {
  makes: ["Kia"], models: ["Sorento"], year_min: 2019, year_max: null, budget_min: null, budget_max: 25_000_000,
  currency: "krw", mileage_max_km: 100_000, fuels: ["Diesel"], transmissions: [], body_types: ["SUV"], quantity: null, destination_country: "KZ",
};

function fakeClient(response: object): MessagesParseClient & { calls: Array<Record<string, unknown>> } {
  const calls: Array<Record<string, unknown>> = [];
  return { calls, beta: { messages: { parse: async (params) => (calls.push(params), response as never) } } };
}

describe("Claude parser", () => {
  it("uses structured output, server-side fallback and normalises the result", async () => {
    const client = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
    const q = await new ClaudeInquiryParser({ client, logger: quiet }).parse("기아 쏘렌토 디젤", "C1", { inquiry_id: "Q1", now: "2026-10-09T10:00:00Z" });
    expect(q).toMatchObject({ source: "llm", makes: ["kia"], models: ["sorento"], fuels: ["diesel"], body_types: ["suv"], currency: "KRW", quantity: 1, mileage_max: 100_000 });
    const params = client.calls[0]!;
    expect(params.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(params.fallbacks).toBe("default");
    expect(params.model).toBe("claude-opus-5-5");
    const out = params.output_config as { effort: string; format: { type: string; schema: { properties: object } } };
    expect(out.effort).toBe("low");
    expect(out.format.type).toBe("json_schema");
    expect(Object.keys(out.format.schema.properties)).toContain("mileage_max_km");
  });

  it("sends only the redacted copy and keeps the original text on the inquiry", async () => {
    const client = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
    const text = "Sorento 2대, tel 010-1234-5678, john@example.com\nName: John Smith";
    const q = await new ClaudeInquiryParser({ client, logger: quiet }).parse(text, "C1");
    const sent = JSON.stringify(client.calls[0]!.messages);
    expect(sent).not.toContain("010-1234-5678");
    expect(sent).not.toContain("john@example.com");
    expect(sent).not.toContain("John Smith");
    expect(sent).toContain("[PHONE]");
    expect(q.text).toBe(text);
  });

  it("raises on refusal and the facade falls back to rules", async () => {
    const client = fakeClient({ stop_reason: "refusal", stop_details: { category: "general_harms" }, parsed_output: null });
    await expect(new ClaudeInquiryParser({ client, logger: quiet }).parse("x", "C1")).rejects.toThrow(InquiryParseError);
    const warn = vi.fn();
    const q = await new InquiryParser({ useLlm: true, client, logger: { info: () => {}, warn } }).parse("Kia Sorento 2019 diesel 2000만원", "C1");
    expect(q.source).toBe("rules");
    expect(q.budget_max).toBe(20_000_000);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("facade prefers Claude when available", async () => {
    const client = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
    const q = await new InquiryParser({ useLlm: true, client, logger: quiet }).parse("anything", "C1");
    expect(q.source).toBe("llm");
  });
});

describe("account pin", () => {
  it("formats the fingerprint as sha256:<hex>", () => {
    expect(PIN).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("refuses without a pin, without a key or with another key", () => {
    expect(() => pinnedClient(null, { env: { ANTHROPIC_API_KEY: KEY } })).toThrow(AccountPinError);
    expect(() => pinnedClient(PIN, { env: {} })).toThrow(/not set/);
    expect(() => pinnedClient(PIN, { env: { ANTHROPIC_API_KEY: "sk-ant-other" } })).toThrow(/not the pinned/);
    expect(() => pinnedClient(PIN.toUpperCase().replace("SHA256:", ""), { env: { ANTHROPIC_API_KEY: KEY } })).not.toThrow();
  });

  it("refuses other credentials and endpoints", () => {
    expect(() => pinnedClient(PIN, { env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_AUTH_TOKEN: "tok" } })).toThrow(/AUTH_TOKEN/);
    expect(() => pinnedClient(PIN, { env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: "https://proxy.example" } })).toThrow(/BASE_URL/);
    expect(() => pinnedClient(PIN, { env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: `${ANTHROPIC_API_BASE}/` } })).not.toThrow();
  });

  it("binds the key and the Anthropic endpoint on the wire", async () => {
    const seen: Array<{ url: string; headers: Headers }> = [];
    const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers) });
      return new Response(JSON.stringify({ error: { type: "authentication_error", message: "stub" } }), { status: 401, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const client = pinnedClient(PIN, { env: { ANTHROPIC_API_KEY: KEY }, fetch: fetchStub });
    await expect(client.messages.create({ model: "claude-opus-5-5", max_tokens: 8, messages: [{ role: "user", content: "hi" }] })).rejects.toThrow();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]!.url.startsWith(`${ANTHROPIC_API_BASE}/v1/messages`)).toBe(true);
    expect(seen[0]!.headers.get("x-api-key")).toBe(KEY);
    expect(seen[0]!.headers.get("authorization")).toBeNull();
  });

  it("facade stays on rules when the account is not pinned", async () => {
    const warn = vi.fn();
    const parser = new InquiryParser({ useLlm: true, apiKeySha256: null, logger: { info: () => {}, warn } });
    expect(parser.llm).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    expect((await parser.parse("Sorento 2019", "C1")).source).toBe("rules");
  });
});
