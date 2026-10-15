import { describe, expect, it, vi } from "vitest";
import { AccidentPolicy, Inquiry } from "@crm/contracts";
import { GENERATION_TABLE } from "../src/parser/generation-table.js";
import { encodeConditions } from "../src/v6/requirements.js";
import { queryText } from "../src/v6/targeting.js";
import { BODY_ALIASES, FUEL_ALIASES, LOT_FAMILIES, LOT_MAKE_ALIASES, MAKE_ALIASES, MODEL_ALIASES, MODEL_TREE, TRANS_ALIASES } from "../src/parser/aliases.js";
import {
  AccountPinError,
  ANTHROPIC_API_BASE,
  ClaudeInquiryParser,
  InquiryParser,
  InquiryParseError,
  keyFingerprint,
  matchAliases,
  pinnedClient,
  RuleBasedInquiryParser,
  type MessagesParseClient,
} from "../src/parser/index.js";
import { redactForLabeling } from "../src/messages/dataset.js";
import { maskNameWords, nameWordsToMask } from "../src/privacy.js";

const KEY = "sk-ant-test-company-key";
const PIN = keyFingerprint(KEY);
const quiet = { info: () => {}, warn: () => {} };
const extraction = {
  makes: ["Kia"], models: ["Sorento"], year_min: 2019, year_max: null, budget_min: null, budget_max: 25_000_000,
  currency: "krw", mileage_max_km: 100_000, fuels: ["Diesel"], transmissions: [], body_types: ["SUV"], quantity: null, destination_country: "KZ",
  colors: null, colors_excluded: null, options: null, seats: null, accident: null,
  generations: null, generation_pref: null, intent: null, tiers: null, displacement_cc: null, first_registration: null,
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

  it("masks the customer's own names and username (ParseOptions.names) before sending, keeps years and amounts, and the inquiry keeps the original", async () => {
    const client = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
    const info = vi.fn();
    const text = "Hi, Rustam Testov here (rustam_test01), need Camry 2018 2019 2020, budget 150 000 000 won. Рустаму позвоните, 김철수입니다";
    const q = await new ClaudeInquiryParser({ client, logger: { info, warn: () => {} } }).parse(text, "C1", { names: ["Rustam Testov", "rustam_test01", "Рустам", "김철수"] });
    const sent = (client.calls[0]!.messages as Array<{ content: string }>)[0]!.content;
    expect(sent).toBe("Hi, [NAME] [NAME] here ([NAME]), need Camry 2018 2019 2020, budget 150 000 000 won. [NAME] позвоните, [NAME]입니다");
    expect(q.text).toBe(text);
    // counts only in the log, never a name
    expect(info).toHaveBeenCalledWith('redacted personal data before Claude parsing: {"customer_name":5}');
    // without names (as before): only the patterns
    const bare = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
    await new ClaudeInquiryParser({ client: bare, logger: quiet }).parse(text, "C1");
    expect((bare.calls[0]!.messages as Array<{ content: string }>)[0]!.content).toBe(text);
    // the rule parser ignores them (it runs in the CRM)
    expect(new RuleBasedInquiryParser().parse("Kia Ray 2020", "C1", { names: ["Ray"] }).models).toEqual(["ray"]);
  });

  it("masks names as the screens and exports do (redactForLabeling), only without its long-digit rule - car words in names stay in both", async () => {
    const names = ["Test Buyer", "test_buyer_77", "Иван", "محمد", "김철수"];
    // what the parser really sends, against the screens' and the export's copy: one rule, so they cannot drift
    const sent = async (t: string, n: readonly string[]) => {
      const client = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
      await new ClaudeInquiryParser({ client, logger: quiet }).parse(t, "C1", { names: n });
      return (client.calls[0]!.messages as Array<{ content: string }>)[0]!.content;
    };
    const cases: Array<[string, readonly string[]]> = [
      ...[
        "Hello, Test Buyer here, @handle and test_buyer_77, mail test@example.com",
        "Ивану нужен Sorento, Ивана нет дома",
        "ومحمد يريد سيارة بمحمد",
        "김철수입니다. 쏘렌토 2019 있나요? 철수",
        "Name: John Smith, tel 010-1234-5678",
      ].map((t): [string, readonly string[]] => [t, names]),
      ["Ray Kim here: need Kia Ray 2019, kim@example.com", ["Ray Kim", "ray_kim_77"]],
      ["Kia Motors Tashkent: need 5 Kia Sorento", ["Kia Motors Tashkent"]],
      ["Land Rover Center wants a Land Rover Discovery", ["Land Rover Center"]],
      ["Киа Моторс: нужна Киа Соренто", ["Киа Моторс"]],
      ["Khan wants a Rexton Sports Khan", ["Imran Khan"]],
    ];
    for (const [t, n] of cases) expect(await sent(t, n), t).toBe(redactForLabeling(t, n));
    expect(await sent("Ray Kim here: need Kia Ray 2019", ["Ray Kim"])).toBe("Ray [NAME] here: need Kia Ray 2019");
    // the one difference: long digit runs are years and amounts here, not phone numbers
    expect(await sent("Sorento 2018 2019 2020", names)).toBe("Sorento 2018 2019 2020");
    expect(redactForLabeling("Sorento 2018 2019 2020", names)).toBe("Sorento [PHONE]");
    expect(maskNameWords("x", [])).toEqual({ text: "x", masked: 0 });
  });

  it("never masks a word of the customer's name that names a car (make, model or alias the parser knows) - Claude still reads what they ask for", async () => {
    // "Ray Kim" writing about a Kia Ray, an account named after a make, a two-word make, a Cyrillic make; any case
    expect(nameWordsToMask(["Ray Kim", "ray_kim_77"])).toEqual(["ray_kim_77", "Kim"]);
    expect(nameWordsToMask(["Kia Motors Tashkent"])).toEqual(["Tashkent", "Motors"]);
    expect(nameWordsToMask(["Land Rover Center", "GRACE LEE"])).toEqual(["Center", "LEE"]);
    expect(nameWordsToMask(["Киа Моторс"])).toEqual(["Моторс"]);
    // a word that is only part of a longer name stays masked: Khan alone names no car (the Rexton Sports Khan does)
    expect(nameWordsToMask(["Imran Khan", "Rover"])).toEqual(["Imran", "Rover", "Khan"]);
    expect(maskNameWords("Need Kia Ray 2019", ["Ray Kim"])).toEqual({ text: "Need Kia Ray 2019", masked: 0 });
    expect(maskNameWords("need 5 kia sorento, kia motors here", ["Kia Motors Tashkent"])).toEqual({ text: "need 5 kia sorento, kia [NAME] here", masked: 1 });
    // through the parser: Claude gets the car words, the other name words are masked; the inquiry keeps the original
    const cases: Array<[string, string[], string]> = [
      ["Need Kia Ray 2019, budget 9000 USD. Kim", ["Ray Kim"], "Need Kia Ray 2019, budget 9000 USD. [NAME]"],
      ["Need 5 Kia Sorento and Kia K5 2020", ["Kia Motors Tashkent"], "Need 5 Kia Sorento and Kia K5 2020"],
      ["Hello from Kia Motors Tashkent: need 5 Kia Sorento", ["Kia Motors Tashkent"], "Hello from Kia [NAME] [NAME]: need 5 Kia Sorento"],
    ];
    for (const [text, names, expected] of cases) {
      const client = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
      const q = await new ClaudeInquiryParser({ client, logger: quiet }).parse(text, "C1", { names });
      expect((client.calls[0]!.messages as Array<{ content: string }>)[0]!.content, text).toBe(expected);
      expect(q.text).toBe(text);
    }
  });

  it("never sends a stock number (VIS) a customer quotes back (Q34)", async () => {
    const client = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
    const text = "재고번호 PA123456 쏘렌토 가격? also stock no. pb654321 and R5123456";
    const q = await new ClaudeInquiryParser({ client, logger: quiet }).parse(text, "C1");
    const sent = JSON.stringify(client.calls[0]!);
    for (const vis of ["PA123456", "pb654321", "PB654321", "R5123456"]) expect(sent, vis).not.toContain(vis);
    expect(sent).toContain("[STOCK]");
    expect(q.text).toBe(text);
  });

  it("never sends it in lower case or split by a space or hyphen either (the forms normalizeVis takes)", async () => {
    for (const text of ["tu123456 still available? price?", "재고번호 TU-123456 아직 있나요", "stock no TU 123456 price?", "TU-123456 쏘렌토 가격?"]) {
      const client = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
      await new ClaudeInquiryParser({ client, logger: quiet }).parse(text, "C1");
      const sent = JSON.stringify(client.calls[0]!);
      expect(sent, text).not.toMatch(/tu[\s-]?123456/iu);
      expect(sent, text).toContain("[STOCK]");
      const inquiry = Inquiry.parse({ inquiry_id: "Q", customer_id: "C1", created_at: "2026-10-11T09:00:00Z", text });
      expect(queryText(inquiry), text).not.toMatch(/tu[\s-]?123456/iu); // the embedded query text T of the X2 chunk
    }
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

  it("maps the R3 conditions to codes, drops out-of-range values and leaves unstated ones absent", async () => {
    const stated = {
      ...extraction,
      colors: [{ group: "CG_WHITE", need: "must", term: "흰색" }, { group: "CG_WHITE", need: "must", term: "화이트" }],
      colors_excluded: ["CG_CHROMATIC"],
      options: [{ option: "sunroof", need: "must", term: "썬루프" }, { option: "navigation", need: "prefer", term: "네비" }],
      seats: { values: [7, 99], min: 1, max: null },
      accident: { policy: "paint_max", n: 2, op: null, strict: null, frame_clean: null, flood_free: true, term: "도장 2판" },
    };
    const parse = async (out: object) => new ClaudeInquiryParser({ client: fakeClient({ stop_reason: "end_turn", parsed_output: out }), logger: quiet }).parse("x", "C1");
    expect(await parse(stated)).toMatchObject({
      colors: [{ group: "CG_WHITE", need: "must", term: "흰색" }],
      colors_excluded: ["CG_CHROMATIC"],
      options: [{ any_of: ["OP_SUNROOF", "OP_PANORAMA"], need: "must", term: "썬루프" }, { any_of: ["OP_NAVI"], need: "prefer", term: "네비" }],
      seats: { values: [7] },
      accident: { policy: "paint_max", n: 2, flood_free: true, term: "도장 2판" },
    });
    // a counted key without a usable count is dropped ("0판 미만" too); an uncounted one drops n, op and strict
    expect((await parse({ ...stated, accident: { policy: "paint_max", n: 40, op: null, strict: null, frame_clean: null, flood_free: null, term: "x" } })).accident).toBeUndefined();
    expect((await parse({ ...stated, accident: { policy: "paint_max", n: 0, op: "lt", strict: null, frame_clean: null, flood_free: null, term: "0판 미만" } })).accident).toBeUndefined();
    expect((await parse({ ...stated, accident: { policy: "no_judgment", n: 3, op: "lt", strict: true, frame_clean: null, flood_free: false, term: "무사고" } })).accident).toEqual({ policy: "no_judgment", term: "무사고" });
    expect((await parse({ ...stated, accident: { policy: "paint_max", n: 2, op: "lt", strict: true, frame_clean: null, flood_free: null, term: "무사고 도장 2판 미만" } })).accident).toEqual({
      policy: "paint_max",
      n: 2,
      op: "lt",
      strict: true,
      term: "무사고 도장 2판 미만",
    });
    // 골격 무사고 도장 2판: the count keeps frame_clean; an uncounted key drops it
    expect((await parse({ ...stated, accident: { policy: "paint_max", n: 2, op: null, strict: null, frame_clean: true, flood_free: null, term: "골격 무사고 도장 2판" } })).accident).toEqual({
      policy: "paint_max",
      n: 2,
      frame_clean: true,
      term: "골격 무사고 도장 2판",
    });
    expect((await parse({ ...stated, accident: { policy: "frame_clean", n: null, op: null, strict: null, frame_clean: true, flood_free: null, term: "골격 무사고" } })).accident).toEqual({
      policy: "frame_clean",
      term: "골격 무사고",
    });
    // the old policy names are no schema value any more
    await expect(parse({ ...stated, accident: { policy: "no_accident", n: null, op: null, strict: null, frame_clean: null, flood_free: null, term: "무사고" } })).rejects.toThrow();
    const none = await parse(extraction);
    for (const k of ["colors", "colors_excluded", "options", "seats", "accident", "generations", "generation_pref", "intent", "tiers", "displacement_cc", "first_registration"]) {
      expect(none, k).not.toHaveProperty(k);
    }
    const client = fakeClient({ stop_reason: "end_turn", parsed_output: extraction });
    await new ClaudeInquiryParser({ client, logger: quiet }).parse("x", "C1");
    const out = client.calls[0]!.output_config as { format: { schema: { properties: object } } };
    expect(Object.keys(out.format.schema.properties)).toEqual(expect.arrayContaining(["colors", "colors_excluded", "options", "seats", "accident"]));
  });

  it("resolves generations from the generation table, never from the model, and maps the other hierarchy keys", async () => {
    const parse = async (text: string, out: object) => new ClaudeInquiryParser({ client: fakeClient({ stop_reason: "end_turn", parsed_output: out }), logger: quiet }).parse(text, "C1");
    // the text names the generation: the table resolves it (stems are the collector's 세대 strings)
    const q = await parse("쏘렌토 MQ4 디젤", { ...extraction, generations: ["MQ4"], generation_pref: "newer", tiers: ["domestic", "domestic"], displacement_cc: 2200, first_registration: "2021-03" });
    expect(q.generations).toEqual([expect.objectContaining({ family: "sorento", codes: ["MQ4"], ambiguous: false })]);
    expect(q.generations![0]!.stems).toContain("기아|쏘렌토|신형쏘렌토(MQ4)");
    expect(q).toMatchObject({ generation_pref: "newer", tiers: ["domestic"], displacement_cc: 2200, first_registration: "2021-03" });
    // a code the model copied but the text spells otherwise is read next to the models it extracted
    expect((await parse("sorento fourth generation", { ...extraction, generations: ["MQ4"] })).generations?.[0]?.codes).toEqual(["MQ4"]);
    // an unknown term resolves nothing; out-of-range values are dropped; 아무거나 needs no make or model
    const odd = await parse("x", { ...extraction, generations: ["ZZ9"], displacement_cc: 90, first_registration: "2021-13", intent: "anything" });
    for (const k of ["generations", "displacement_cc", "first_registration", "intent"]) expect(odd, k).not.toHaveProperty(k);
    expect((await parse("아무거나", { ...extraction, makes: [], models: [], intent: "anything" })).intent).toBe("anything");
    // a code the text names as another family's generation is no model of the extraction ("7시리즈 G70" is no Genesis G70);
    // a generation word the table cannot resolve is listed
    const bmw = await parse("7시리즈 G70 2023", { ...extraction, models: ["7 Series", "G70"] });
    expect(bmw).toMatchObject({ models: ["7 series"], generations: [expect.objectContaining({ family: "7 series", codes: ["G70"] })] });
    expect((await parse("카니발 KA5", { ...extraction, models: ["carnival"] })).generations_unresolved).toEqual(["카니발 ka5"]);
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

describe("rule parser number tables (PRD §3 D8)", () => {
  const p = new RuleBasedInquiryParser();
  const parse = (t: string, currency?: string) => p.parse(t, "C1", { inquiry_id: "Q1", now: "2026-10-09T10:00:00Z", currency });

  it("never reads a money amount as a model year", () => {
    expect(parse("Kia Sorento 2019 diesel 2000만원")).toMatchObject({ year_min: 2019, year_max: 2019, budget_max: 20_000_000 });
    expect(parse("쏘렌토 2000만원")).toMatchObject({ year_min: null, year_max: null, budget_max: 20_000_000 });
    expect(parse("budget 2019만원 sorento 2018년식 이상")).toMatchObject({ year_min: 2018, year_max: null, budget_max: 20_190_000 });
    // a panel count's 이하 / 까지 is the count's, never the year's
    expect(parse("그랜저 2019년식, 도장 2판 이하")).toMatchObject({ year_min: 2019, year_max: 2019 });
    expect(parse("외판 교환 2판까지 OK, 2021년식")).toMatchObject({ year_min: 2021, year_max: 2021 });
    expect(parse("2018년식 이하, 외판 1판 도장")).toMatchObject({ year_min: null, year_max: 2018 });
    expect(parse("$2,000 budget, 2020 model")).toMatchObject({ year_min: 2020, year_max: 2020, budget_max: 2000, currency: "USD" });
  });

  it("reads both bounds of an amount range in the money table", () => {
    expect(parse("예산 2000-3000만원")).toMatchObject({ year_min: null, budget_min: 20_000_000, budget_max: 30_000_000 });
    expect(parse("예산 2000~3000만원 2019년식")).toMatchObject({ year_min: 2019, budget_min: 20_000_000, budget_max: 30_000_000 });
    expect(parse("budget $10,000-15,000")).toMatchObject({ budget_min: 10_000, budget_max: 15_000, currency: "USD" });
    expect(parse("budget $10,000 - 2019 model")).toMatchObject({ budget_max: 10_000, year_min: 2019 }); // descending: not a range
    expect(parse("2017-2020 1500만원")).toMatchObject({ year_min: 2017, year_max: 2020, budget_max: 15_000_000 });
  });

  it("keeps both bounds when each carries a currency or words follow the range", () => {
    expect(parse("budget $8,000 to $12,000, Aqaba")).toMatchObject({ budget_min: 8000, budget_max: 12_000, currency: "USD" });
    expect(parse("budget USD 8000 to USD 10000")).toMatchObject({ budget_min: 8000, budget_max: 10_000, currency: "USD" });
    expect(parse("budget $10,000-15,000, Sonata 2018")).toMatchObject({ budget_min: 10_000, budget_max: 15_000, year_min: 2018, year_max: 2018 });
    expect(parse("budget $8,000 to 12,000, Elantra")).toMatchObject({ budget_min: 8000, budget_max: 12_000 });
    expect(parse("$10,000-15,000 km")).toMatchObject({ budget_min: null, budget_max: 10_000, mileage_max: 15_000 }); // a unit ends the range
    expect(parse("예산 1500만원 - 2019년식")).toMatchObject({ budget_min: null, budget_max: 15_000_000, year_min: 2019 }); // a year, not a bound
    expect(parse("예산 1500만원 - 2019 model")).toMatchObject({ budget_min: null, budget_max: 15_000_000, year_min: 2019 });
  });

  it("never reads a mileage or a quantity as a model year", () => {
    expect(parse("Sorento 2019, 2000 km only")).toMatchObject({ year_min: 2019, year_max: 2019, mileage_max: 2000 });
    expect(parse("tucson 2020 3대")).toMatchObject({ year_min: 2020, year_max: 2020, quantity: 3 });
  });

  it("reads a number after a mileage cue as mileage, never as money", () => {
    expect(parse("주행 3만 이하 예산 1800만원")).toMatchObject({ mileage_max: 30_000, budget_min: null, budget_max: 18_000_000 });
    expect(parse("주행 5만 미만")).toMatchObject({ mileage_max: 50_000, budget_min: null, budget_max: null });
    expect(parse("주행거리 8만 미만 1500만원")).toMatchObject({ mileage_max: 80_000, budget_max: 15_000_000 });
    expect(parse("주행 5만 1500만원")).toMatchObject({ mileage_max: 50_000, budget_max: 15_000_000 });
    expect(parse("주행 30000 이하").mileage_max).toBe(30_000);
    expect(parse("Elantra 2017-2019, mileage under 100k, budget $8k")).toMatchObject({
      year_min: 2017, year_max: 2019, mileage_max: 100_000, budget_min: null, budget_max: 8000, currency: "USD",
    });
    expect(parse("odometer 85,000 2018 K5")).toMatchObject({ mileage_max: 85_000, year_min: 2018 });
  });

  it("reads miles, км and тыс as mileage units", () => {
    expect(parse("Elantra 2019 under 100k miles")).toMatchObject({ mileage_max: 160_934, budget_min: null, budget_max: null });
    expect(parse("mileage under 120,000 km, budget 8k", "USD")).toMatchObject({ mileage_max: 120_000, budget_max: 8000, currency: "USD" });
    expect(parse("пробег до 150000 км").mileage_max).toBe(150_000);
    expect(parse("100 тыс км").mileage_max).toBe(100_000);
    expect(parse("Sonata 2019 midsize").mileage_max).toBeNull(); // "mi" only as a word
  });

  it("does not read the Spanish / Italian word 'mi' as miles", () => {
    expect(parse("Necesito un Hyundai Santa Fe 2020 mi presupuesto es 18000 USD")).toMatchObject({
      year_min: 2020, year_max: 2020, mileage_max: null, budget_max: 18_000, currency: "USD",
    });
    expect(parse("Busco 3 Kia Sorento 2017 mi empresa está en Perú")).toMatchObject({ year_min: 2017, mileage_max: null });
  });

  it("keeps amounts, years and small numbers after a mileage cue out of the mileage", () => {
    expect(parse("주행 1500만원")).toMatchObject({ mileage_max: null, budget_max: 15_000_000 });
    expect(parse("low mileage 2019 Sorento")).toMatchObject({ mileage_max: null, year_min: 2019, year_max: 2019 });
    expect(parse("low mileage 2.0 diesel Sonata").mileage_max).toBeNull();
    expect(parse("Sorento 2019 run 2대")).toMatchObject({ mileage_max: null, quantity: 2 });
    expect(parse("4wd driven 2019").mileage_max).toBeNull();
    // over 1,000,000 km it is a 만 amount written without 원
    expect(parse("투싼 주행 적은 차 2200만 이하")).toMatchObject({ mileage_max: null, budget_max: 22_000_000 });
    expect(parse("주행거리 짧은 스타리아 3500만 정도")).toMatchObject({ mileage_max: null, budget_max: 35_000_000 });
    expect(parse("주행 30만 이하")).toMatchObject({ mileage_max: 300_000, budget_max: null });
  });

  it("does not read 원하다 after a number as the currency 원", () => {
    for (const t of ["아이오닉5 원합니다", "아이오닉 5 원해요", "GV80 3.0 원합니다", "K5 원할때"]) expect(parse(t).budget_max, t).toBeNull();
    expect(parse("EV6 원합니다 2022년식")).toMatchObject({ budget_max: null, year_min: 2022, year_max: 2022 });
    expect(parse("G80 원합니다 예산 4000만원")).toMatchObject({ budget_min: null, budget_max: 40_000_000 });
    expect(parse("주행 5만 원합니다")).toMatchObject({ mileage_max: 50_000, budget_max: null });
    expect(parse("50k won").budget_max).toBeNull(); // a won amount under 100,000 is no car budget
    expect(parse("5만원").budget_max).toBe(50_000);
  });

  it("keeps 원 glued to a number or followed by other words", () => {
    expect(parse("예산3000만원").budget_max).toBe(30_000_000);
    expect(parse("15000000원이하").budget_max).toBe(15_000_000);
    expect(parse("2천만원한도").budget_max).toBe(20_000_000);
  });

  it("uses the position of the year itself for the 이상 / 이하 words", () => {
    expect(parse("2000만원 이하, 2018년식 이상")).toMatchObject({ year_min: 2018, year_max: null, budget_max: 20_000_000 });
  });

  it("reads 이상 for the amount only after it: before the amount it belongs to a trim or a year", () => {
    expect(parse("쏘렌토 하이브리드 22년 이후 시그니처 이상 3천 초반")).toMatchObject({ year_min: 2022, budget_min: null, budget_max: 30_000_000 });
    expect(parse("K5 노블레스 이상 2500만원")).toMatchObject({ budget_min: null, budget_max: 25_000_000 });
    expect(parse("2021년식 이상 3000만원 쏘렌토")).toMatchObject({ year_min: 2021, budget_min: null, budget_max: 30_000_000 });
    expect(parse("쏘렌토 3000만원 초반, 2021년식 이상")).toMatchObject({ year_min: 2021, budget_min: null, budget_max: 30_000_000 });
    expect(parse("2020년식 3000만원 이상")).toMatchObject({ budget_min: 30_000_000, budget_max: null });
  });

  it("leaves a qualifier after an amount or a distance to that number, not to the year", () => {
    expect(parse("K5 2020년식 2000만원 이하")).toMatchObject({ year_min: 2020, year_max: 2020, budget_max: 20_000_000 });
    expect(parse("2000만원 이하 2020년식 K5")).toMatchObject({ year_min: 2020, year_max: 2020 });
    expect(parse("카니발 2022년식 10만km 이하")).toMatchObject({ year_min: 2022, year_max: 2022, mileage_max: 100_000 });
    expect(parse("쏘렌토 2019년식 주행 3만 이하")).toMatchObject({ year_min: 2019, year_max: 2019, mileage_max: 30_000 });
    expect(parse("2020년식 3000만원 이상")).toMatchObject({ year_min: 2020, year_max: 2020, budget_min: 30_000_000 });
    expect(parse("2020년식 이상 2000만원 이하")).toMatchObject({ year_min: 2020, year_max: null, budget_max: 20_000_000 });
  });

  it("reads onwards as a lower year bound and 'from' before a word as no bound", () => {
    expect(parse("Kia Picanto 2018 onwards, we buy from Korea for $5,000")).toMatchObject({
      year_min: 2018, year_max: null, budget_min: null, budget_max: 5000, currency: "USD",
    });
    expect(parse("Sportage 2020 from your auto auction")).toMatchObject({ year_min: 2020, year_max: 2020 });
    expect(parse("Hello from Lagos, Elantra 2017")).toMatchObject({ year_min: 2017, year_max: 2017 });
    expect(parse("Picanto 2019 upwards")).toMatchObject({ year_min: 2019, year_max: null });
    // before a number, a sign or a currency word it is still a lower bound
    expect(parse("Sorento from 2018")).toMatchObject({ year_min: 2018, year_max: null });
    expect(parse("Sonata from $5,000")).toMatchObject({ budget_min: 5000, budget_max: null });
    expect(parse("Sonata from USD 5000")).toMatchObject({ budget_min: 5000, budget_max: null });
  });

  it("reads dealer two-digit years, never a vehicle age", () => {
    expect(parse("그랜저IG LPG 19~21년식")).toMatchObject({ year_min: 2019, year_max: 2021 });
    expect(parse("2019~21년식 그랜저")).toMatchObject({ year_min: 2019, year_max: 2021 });
    expect(parse("쏘렌토 19년~21년")).toMatchObject({ year_min: 2019, year_max: 2021 });
    expect(parse("22년식 투싼")).toMatchObject({ year_min: 2022, year_max: 2022 });
    expect(parse("투싼 21년형")).toMatchObject({ year_min: 2021, year_max: 2021 });
    expect(parse("21년 이후 쏘렌토")).toMatchObject({ year_min: 2021, year_max: null });
    expect(parse("'21 쏘렌토")).toMatchObject({ year_min: 2021, year_max: 2021 });
    expect(parse("Sorento \u201921")).toMatchObject({ year_min: 2021, year_max: 2021 });
    expect(parse("99년식 포터")).toMatchObject({ year_min: 1999, year_max: 1999 });
    // 20yy up to next year's model year, else 19yy (1928 is outside 1990-2035)
    expect(parse("27년식 팰리세이드")).toMatchObject({ year_min: 2027, year_max: 2027 });
    expect(parse("28년식 팰리세이드")).toMatchObject({ year_min: null, year_max: null });
    expect(p.parse("28년식 팰리세이드", "C1", { now: "2027-03-01T00:00:00Z" })).toMatchObject({ year_min: 2028, year_max: 2028 });
    for (const t of ["차령 10년 이하", "5년 이내", "차령 10년 이상", "10~15년 된 차", "10년~15년 된 차", "15년 이상 된 차", "1,21년식"]) {
      expect(parse(t), t).toMatchObject({ year_min: null, year_max: null });
    }
    expect(parse("１５００만원 쏘렌토 ２０１９년식 이상")).toMatchObject({ year_min: null, year_max: null }); // golden: no read inside a full-width year
  });

  it("never reads the sender's years in business as a model year", () => {
    for (const t of [
      "봉고3 찾습니다. 저희는 12년 이상 거래한 수출 업체입니다",
      "중고차 수출 16년 이상 해온 회사입니다, 싼타페 찾아요",
      "19년부터 수출하고 있습니다, 포터2",
      "10~15년 거래한 업체, 봉고3",
      "20년 이상 운영 중",
    ]) {
      expect(parse(t), t).toMatchObject({ year_min: null, year_max: null });
    }
    expect(parse("19년부터 나온 포터2")).toMatchObject({ year_min: 2019, year_max: null });
  });

  it("never reads a year or a qualifier out of an e-mail address or a phone number", () => {
    expect(parse("아이오닉5 찾습니다. 연락처 010-2015-7788")).toMatchObject({ year_min: null, year_max: null });
    expect(parse("Tucson 2021, WhatsApp +82 10 2023 4567")).toMatchObject({ year_min: 2021, year_max: 2021 });
    expect(parse("Hyundai Tucson 2019, contact +20 10 2013 4455")).toMatchObject({ year_min: 2019, year_max: 2019 });
    expect(parse("Need Kia EV6 2022, email ivan2019@mail.ru")).toMatchObject({ year_min: 2022, year_max: 2022 });
    expect(parse("whatsapp +7 701 234 5678 Sorento 2019")).toMatchObject({ year_min: 2019, year_max: 2019 }); // "+" is no "or newer"
    expect(parse("Sorento 2018, call 8 701 234 2019")).toMatchObject({ year_min: 2018, year_max: 2018 });
    expect(parse("연락처 010-1234-5678 2020년식 쏘렌토")).toMatchObject({ year_min: 2020, year_max: 2020 });
    expect(parse("Sorento 2019 2020 2021 2022")).toMatchObject({ year_min: 2019, year_max: 2022 });
    const text = "Sorento 2019, ivan@mail.ru";
    expect(parse(text).text).toBe(text);
  });

  it("filters digit-group separators so mileage is never read as 0", () => {
    expect(parse("Sorento 150\u066c000 km").mileage_max).toBe(150_000); // Arabic thousands separator
    expect(parse("Sorento 150\uff0c000km").mileage_max).toBe(150_000); // full-width comma
    expect(parse("Sorento 120'000 km").mileage_max).toBe(120_000);
    expect(parse("Sorento 150\u00a0000 km").mileage_max).toBe(150_000); // no-break space
    expect(parse("Sorento \u0661\u0665\u0660\u066c\u0660\u0660\u0660 km").mileage_max).toBe(150_000); // Arabic-Indic digits
    expect(parse("예산 1\u066b5억").budget_max).toBe(150_000_000); // Arabic decimal separator
  });

  it("reads dot- and space-grouped thousands next to a currency or a distance unit", () => {
    expect(parse("Palisade 2020-2022 mileage less than 100.000 km, budget 25k USD")).toMatchObject({
      year_min: 2020, year_max: 2022, mileage_max: 100_000, budget_max: 25_000, currency: "USD",
    });
    expect(parse("below USD 8.500")).toMatchObject({ budget_max: 8500, currency: "USD" });
    expect(parse("Tucson 2019 budget 12.000 USD")).toMatchObject({ year_min: 2019, budget_max: 12_000, currency: "USD" });
    expect(parse("budget $7 000")).toMatchObject({ budget_max: 7000, currency: "USD" });
    expect(parse("Porter 2 2019 diesel, budget $7 000")).toMatchObject({ year_min: 2019, budget_max: 7000 });
    expect(parse("budget 9 500 usd")).toMatchObject({ budget_max: 9500, currency: "USD" });
    expect(parse("Porter 2 150 000 km").mileage_max).toBe(150_000); // a single leading digit stays apart
    expect(parse("K5 300 000 km").mileage_max).toBe(300_000);
    expect(parse("пробег до 150 000 км").mileage_max).toBe(150_000);
  });

  it("keeps decimals before a multiplier and numbers without a unit apart", () => {
    expect(parse("budget USD 8.5k")).toMatchObject({ budget_max: 8500, currency: "USD" });
    expect(parse("1.5 million won").budget_max).toBe(1_500_000);
    expect(parse("Sonata 2018 1.500 million won").budget_max).toBe(1_500_000);
    expect(parse("Sonata 2.0 2019")).toMatchObject({ year_min: 2019, year_max: 2019, budget_max: null, mileage_max: null });
    expect(parse("Sorento 2019 300만원")).toMatchObject({ year_min: 2019, budget_max: 3_000_000 });
    expect(parse("Sorento 2019 120 000 km 2 units")).toMatchObject({ year_min: 2019, mileage_max: 120_000, quantity: 2 });
  });

  it("reads euros, a trailing $ and dollar words", () => {
    expect(parse("Sonata or K5 LPG 2020-2022, under 10,000 EUR")).toMatchObject({ year_min: 2020, year_max: 2022, budget_max: 10_000, currency: "EUR" });
    expect(parse("Tucson 2020 €9k")).toMatchObject({ budget_max: 9000, currency: "EUR" });
    expect(parse("budget 12000 euros")).toMatchObject({ budget_max: 12_000, currency: "EUR" });
    expect(parse("Sportage up to 25,000$")).toMatchObject({ budget_max: 25_000, currency: "USD" });
    expect(parse("Elantra 15k$")).toMatchObject({ budget_max: 15_000, currency: "USD" });
    expect(parse("budget 7000$")).toMatchObject({ budget_max: 7000, currency: "USD" });
    expect(parse("Портер 7000 долларов")).toMatchObject({ budget_max: 7000, currency: "USD" });
    expect(parse("бюджет 7000 у.е.")).toMatchObject({ budget_max: 7000, currency: "USD" });
    expect(parse("Sonata 7000$ 2019")).toMatchObject({ budget_max: 7000, currency: "USD", year_min: 2019, year_max: 2019 }); // a glued $ stays a suffix
    // the second $ opens 12,000; 10,000 is left without a currency
    expect(parse("10,000 $12,000")).toMatchObject({ budget_min: null, budget_max: 12_000, currency: "USD" });
  });

  it("does not read Europe or a Euro emission standard as euros", () => {
    expect(parse("ship to Europe 2019")).toMatchObject({ year_min: 2019, year_max: 2019, budget_min: null, budget_max: null });
    expect(parse("County 2015 Euro 5")).toMatchObject({ year_min: 2015, year_max: 2015, budget_max: null });
    expect(parse("Porter 2 Euro 5 2019")).toMatchObject({ year_min: 2019, budget_max: null });
    expect(parse("County 2016 euro-4, budget 20000 euro")).toMatchObject({ year_min: 2016, budget_max: 20_000, currency: "EUR" });
  });

  it("never reads a k / m amount without a currency as won", () => {
    expect(parse("Sonata 2019 budget 8k")).toMatchObject({ year_min: 2019, budget_min: null, budget_max: null, currency: "KRW" });
    expect(parse("Tucson 2019-2021, budget 12k", "KRW")).toMatchObject({ budget_max: null });
    expect(parse("budget 15 million")).toMatchObject({ budget_max: null });
    // the customer's quote currency, when it is not KRW
    expect(parse("Hyundai Staria 2022, budget 15k", "USD")).toMatchObject({ budget_max: 15_000, currency: "USD" });
    expect(parse("Sorento 2019 budget 9k", "EUR")).toMatchObject({ budget_max: 9000, currency: "EUR" });
    // 만 / 억 / 원 stay won whatever the customer quotes in
    expect(parse("예산 4000만", "EUR")).toMatchObject({ budget_max: 40_000_000, currency: "KRW" });
    expect(parse("budget 25 million won", "USD")).toMatchObject({ budget_max: 25_000_000, currency: "KRW" });
  });

  it("gives a k amount the currency of its range, and drops it beside an amount that names one", () => {
    expect(parse("budget $10k-15k")).toMatchObject({ budget_min: 10_000, budget_max: 15_000, currency: "USD" });
    expect(parse("budget 10k to 12k usd")).toMatchObject({ budget_min: 10_000, budget_max: 12_000, currency: "USD" });
    expect(parse("budget 8k-9k €")).toMatchObject({ budget_min: 8000, budget_max: 9000, currency: "EUR" });
    expect(parse("under 100k, budget $8,000", "EUR")).toMatchObject({ budget_min: null, budget_max: 8000, currency: "USD" });
  });

  it("drops a quote-currency default that is no plausible car price", () => {
    expect(parse("budget 25 million", "USD")).toMatchObject({ budget_max: null, currency: "USD" }); // ₩33.75bn
    expect(parse("budget 1.5m", "EUR").budget_max).toBeNull();
    expect(parse("budget 0.5k", "USD").budget_max).toBeNull(); // ₩675,000
    expect(parse("budget 15k", "JPY").budget_max).toBeNull(); // no rough rate: cannot check
    expect(parse("Euro 6 truck $5").budget_max).toBeNull(); // a dollar or euro amount under 100 is no budget
  });

  it("reads 천 / 백 shorthand, 억 compounds and a number after 예산 / 가격 as won", () => {
    expect(parse("쏘렌토 3천 이하")).toMatchObject({ budget_min: null, budget_max: 30_000_000, currency: "KRW" });
    expect(parse("쏘렌토 3천 초반")).toMatchObject({ budget_min: null, budget_max: 30_000_000 });
    expect(parse("쏘렌토 2천5백 이하")).toMatchObject({ budget_max: 25_000_000 });
    expect(parse("투싼 2천 5백만원")).toMatchObject({ budget_max: 25_000_000 });
    expect(parse("GV80 1억2천 이하")).toMatchObject({ budget_min: null, budget_max: 120_000_000 });
    expect(parse("G90 예산 1억 5000만원")).toMatchObject({ budget_min: null, budget_max: 150_000_000 });
    expect(parse("쏘렌토 2천~3천")).toMatchObject({ budget_min: 20_000_000, budget_max: 30_000_000 });
    expect(parse("예산 2500")).toMatchObject({ budget_max: 25_000_000, currency: "KRW" });
    expect(parse("가격 2500 이하")).toMatchObject({ budget_max: 25_000_000 });
    expect(parse("예산 1500-2000")).toMatchObject({ budget_min: 15_000_000, budget_max: 20_000_000 });
    expect(parse("예산 2000만 이하")).toMatchObject({ year_min: null, budget_max: 20_000_000 }); // 2000만 is money
    expect(parse("쏘렌토 2019만 찾아요")).toMatchObject({ year_min: 2019, year_max: 2019, budget_max: null }); // 만 = only
  });

  it("leaves 천 before a currency, a distance or cc, and English budget numbers alone", () => {
    expect(parse("3천달러 이하")).toMatchObject({ budget_max: 3000, currency: "USD" });
    expect(parse("3천원").budget_max).toBeNull();
    expect(parse("포터 2천cc 디젤").budget_max).toBeNull();
    expect(parse("주행 3천 이하 예산 2천5백")).toMatchObject({ mileage_max: 3000, budget_max: 25_000_000 });
    expect(parse("budget 9500").budget_max).toBeNull();
    expect(parse("예산 2019년식 쏘렌토")).toMatchObject({ budget_max: null, year_min: 2019 });
  });

  it("reads 만원대 / 천만원대 as a band up to its last non-zero digit", () => {
    expect(parse("팰리세이드 4천만원대")).toMatchObject({ budget_min: null, budget_max: 49_999_999, currency: "KRW" });
    expect(parse("1500만원대 쏘렌토")).toMatchObject({ budget_min: null, budget_max: 15_999_999 });
    expect(parse("2000만원대 SUV")).toMatchObject({ budget_min: null, budget_max: 29_999_999 });
    expect(parse("1500만원 2대")).toMatchObject({ budget_max: 15_000_000, quantity: 2 }); // a quantity, not a band
  });

  it("does not read a number from the middle of another one, and drops zero values", () => {
    expect(parse("Sorento 150\u00b7000 km").mileage_max).toBeNull(); // unknown separator: nothing rather than 0
    expect(parse("Sorento 150\u00b7000원").budget_max).toBeNull();
    expect(parse("Sorento 150\u00b7001 km").mileage_max).toBeNull();
    expect(parse("Sorento 150\u066c0001 km").mileage_max).toBeNull(); // not a valid digit group
    expect(parse("Sorento 2019\u00a0300만원")).toMatchObject({ year_min: 2019, budget_max: 3_000_000 }); // two numbers, not 2,019,300

    expect(parse("Sorento 0 km, 0원").mileage_max).toBeNull();
    expect(parse("Sorento 0원").budget_max).toBeNull();
  });
});

describe("rule parser aliases", () => {
  const p = new RuleBasedInquiryParser();
  const parse = (t: string) => p.parse(t, "C1", { inquiry_id: "Q1", now: "2026-10-09T10:00:00Z" });

  it("maps every canonical name to itself, so lots and inquiries meet on the same name", () => {
    const tables = { MODEL_ALIASES, MAKE_ALIASES, LOT_MAKE_ALIASES, FUEL_ALIASES, BODY_ALIASES, TRANS_ALIASES };
    for (const [name, table] of Object.entries(tables)) {
      for (const canon of new Set(table.map(([, c]) => c))) expect(matchAliases(canon, table), `${name} ${canon}`).toEqual([canon]);
    }
  });

  describe("alias stop phrases", () => {
    it("blanks everyday words that contain a model alias", () => {
      expect(parse("쏘렌토 MQ4 그레이 2021년 이상").models).toEqual(["sorento"]);
      expect(parse("K5 디스플레이 옵션").models).toEqual(["k5"]);
      expect(parse("굿모닝 사장님 쏘렌토").models).toEqual(["sorento"]);
      expect(parse("Good morning, need Tucson 2019").models).toEqual(["tucson"]);
      expect(parse("Good morning, need Kia Morning 2018").models).toEqual(["morning"]);
      expect(parse("Need Tucson 2019, reply by Monday morning").models).toEqual(["tucson"]);
      expect(parse("By God's grace we need Sorento").models).toEqual(["sorento"]);
    });

    it("keeps the model names themselves, particles included", () => {
      expect(parse("그레이스 승합").models).toEqual(["grace"]);
      expect(parse("모닝이나 레이도").models).toEqual(["morning", "ray"]);
    });

    it("reads Ray, Grace and Torres in Latin script only after their make or before a year, never as a name", () => {
      for (const t of [
        "Looking for Kia SUV 2021 petrol, budget $18,000. Regards, Pedro Torres",
        "Looking for Kia SUV 2021 petrol, budget $18,000. Thanks, Ray",
        "Looking for Kia SUV 2021 petrol, budget $18,000. Best regards, Grace",
      ]) {
        expect(parse(t).models, t).toEqual([]);
      }
      expect(parse("Need Kia Ray 2019").models).toEqual(["ray"]);
      expect(parse("Ray 2019, budget $5000").models).toEqual(["ray"]);
      expect(parse("Hyundai Grace van").models).toEqual(["grace"]);
      expect(parse("KGM Torres 2023").models).toEqual(["torres"]);
      expect(parse("SsangYong Torres diesel").models).toEqual(["torres"]);
      expect(parse("Torres EVX").models).toEqual(["torres"]);
      expect(parse("쌍용 토레스 2023").models).toEqual(["torres"]);
    });

    it("blanks 자동차 and 'auto auction' for the transmission table only", () => {
      expect(parse("중고자동차 포터 2019 수출").transmissions).toEqual([]);
      expect(parse("화물자동차 수동").transmissions).toEqual(["manual"]);
      expect(parse("Sportage 2020 from your auto auction").transmissions).toEqual([]);
      expect(parse("현대 투싼 가솔린 오토 2020년 이하").transmissions).toEqual(["auto"]);
      // company and auction names
      expect(parse("Need Kia Bongo 3 2020 diesel. Regards, Omar Auto Trading LLC").transmissions).toEqual([]);
      expect(parse("롯데오토옥션 봉고3 2020 구해요").transmissions).toEqual([]);
      expect(parse("오토벨에 나온 포터2 2021 찾습니다").transmissions).toEqual([]);
      expect(parse("Tucson auto 2019, Kim Auto Export Co.").transmissions).toEqual(["auto"]);
      expect(parse("전기자동차 아이오닉").fuels).toEqual(["electric"]);
    });
  });

  it("reads a transmission the customer only tolerates as no requirement", () => {
    expect(parse("Porter II or Bongo, manual is ok").transmissions).toEqual([]);
    expect(parse("Porter II or Bongo, manual is ok").models).toEqual(["porter", "bongo"]);
    expect(parse("auto or manual is fine").transmissions).toEqual([]);
    expect(parse("manual transmission is also acceptable").transmissions).toEqual([]);
    expect(parse("수동 변속기도 괜찮아요").transmissions).toEqual([]);
    expect(parse("포터 스틱도 됨").transmissions).toEqual([]);
    // the golden "Porter 2 or Bongo truck manual, …" and a tolerated other field keep the requirement
    expect(parse("Porter 2 or Bongo truck manual, 2015 or older").transmissions).toEqual(["manual"]);
    expect(parse("수동 디젤 2018년도 괜찮아요").transmissions).toEqual(["manual"]);
    expect(parse("need automatic. diesel is ok").transmissions).toEqual(["auto"]);
  });

  it("reads Korean variants, export names, typos and commercial names", () => {
    expect(parse("산타페 TM 디젤").models).toEqual(["santa fe"]);
    expect(parse("그랜져 IG").models).toEqual(["grandeur"]);
    expect(parse("Hyundai Azera 2019").models).toEqual(["grandeur"]);
    expect(parse("Sorrento 2016").models).toEqual(["sorento"]);
    expect(parse("Hyundai H-1 12 seater").models).toEqual(["starex"]);
    expect(parse("H1 2017").models).toEqual(["starex"]);
    expect(parse("Kia K3000 truck").models).toEqual(["bongo"]);
    expect(parse("Kia Optima or Cerato").models).toEqual(["k5", "k3"]);
    expect(parse("Porter2 2019").models).toEqual(["porter"]);
    expect(parse("Need Ioniq5 2022").models).toEqual(["ioniq 5"]);
    expect(parse("현대 카운티").models).toEqual(["county"]);
    expect(parse("need ev6 or ioniq electric 2022+ budget usd 25000").models).toEqual(["ev6", "ioniq"]);
  });

  it("reads import, KGM and Jeep families, each Mercedes class on its own", () => {
    expect(parse("폭스바겐 티구안").models).toEqual(["tiguan"]);
    expect(parse("BMW 5시리즈").models).toEqual(["5 series"]);
    expect(parse("BMW 5 series").models).toEqual(["5 series"]);
    expect(parse("Mercedes E-Class").models).toEqual(["e-class"]);
    expect(parse("E클래스").models).toEqual(["e-class"]);
    expect(parse("벤츠 GLE클래스 또는 CLS클래스").models).toEqual(["gle-class", "cls-class"]);
    // a short class never matches inside a longer one, listed or not
    expect(parse("벤츠 GLS클래스").models).toEqual(["gls-class"]);
    expect(parse("벤츠 SLC클래스, CLE클래스 또는 GLB-클래스").models).toEqual(["slc-class", "cle-class", "glb-class"]);
    expect(parse("벤츠 S클래스 2021").models).toEqual(["s-class"]);
    expect(parse("Mercedes A-Class or V class").models).toEqual(["a-class", "v-class"]);
    expect(parse("Looking for a class of reliable sedans like Sonata").models).toEqual(["sonata"]);
    expect(parse("BMW X5시리즈").models).toEqual(["x5"]); // the X5 of the X시리즈, never the 5시리즈
    expect(parse("Grand Santa Fe").models).toEqual(["maxcruz"]);
    expect(parse("Jeep Grand Cherokee or Wrangler").models).toEqual(["grand cherokee", "wrangler"]);
  });

  it("reads a cargo van as the 화물 class it is on the lot codes; 승합 / minivan / plain van stay van", () => {
    expect(parse("스타렉스 밴 3인승").body_types).toEqual(["truck"]);
    expect(parse("Staria cargo van 3 seats").body_types).toEqual(["truck"]);
    expect(parse("Grand Starex panel van 2018").body_types).toEqual(["truck"]);
    expect(parse("Нужен грузовой фургон Старекс").body_types).toEqual(["truck"]);
    expect(parse("스타리아 승합 11인승").body_types).toEqual(["van"]);
    expect(parse("카니발 미니밴").body_types).toEqual(["van"]);
    expect(parse("Carnival or Starex diesel van").body_types).toEqual(["van"]);
  });

  it("reads HEV / PHEV / 하브, hydrogen and LPe fuels", () => {
    expect(parse("쏘렌토 HEV").fuels).toEqual(["hybrid"]);
    expect(parse("PHEV SUV").fuels).toEqual(["hybrid"]);
    expect(parse("그랜저 하브")).toMatchObject({ models: ["grandeur"], fuels: ["hybrid"] });
    expect(parse("수소차 넥쏘").fuels).toEqual(["hydrogen"]);
    expect(parse("수소문 부탁드립니다 쏘렌토").fuels).toEqual([]); // 수소문 = asking around
    expect(parse("QM6 LPe 2021").fuels).toEqual(["lpg"]);
  });

  it("reads Cyrillic makes, models, fuels and transmissions", () => {
    expect(parse("Портер 2 2019 года, дизель")).toMatchObject({ models: ["porter"], fuels: ["diesel"] });
    expect(parse("Бонго 3 механика")).toMatchObject({ models: ["bongo"], transmissions: ["manual"] });
    expect(parse("Хендай Портер")).toMatchObject({ makes: ["hyundai"], models: ["porter"] });
    expect(parse("Нужен Портера 2019 года, турбодизель")).toMatchObject({ models: ["porter"], fuels: ["diesel"] }); // endings stay
    // never inside another word: экспортер, Транспортер
    expect(parse("Мы экспортер из Алматы, нужен Kia Sportage 2020").models).toEqual(["sportage"]);
    expect(parse("Ищем Транспортер 2017").models).toEqual([]);
  });

  it("reads Gulf, African and Latin American destinations and their ports", () => {
    expect(parse("shipping to Dammam Saudi Arabia").destination_country).toBe("SA");
    expect(parse("CIF Mombasa").destination_country).toBe("KE");
    expect(parse("Hello from Lagos Nigeria").destination_country).toBe("NG");
    expect(parse("Алматы, Sorento").destination_country).toBe("KZ");
    expect(parse("a woman driver").destination_country).toBeNull(); // ASCII word boundary: not Oman
    // Tema and Lagos only as ports: Spanish "tema" is a topic, Los Lagos a region of Chile
    expect(parse("CIF Tema, Hyundai Tucson 2019").destination_country).toBe("GH");
    expect(parse("Chad writing from Lagos, need a Corolla").destination_country).toBe("NG");
    expect(parse("Sobre el tema del flete, Kia Sorento 2018").destination_country).toBeNull();
    expect(parse("Need Sportage 2020, our yard is in Osorno, Los Lagos, Chile").destination_country).toBe("CL");
  });
});

describe("rule parser model names, codes and unresolved names (R4)", () => {
  const p = new RuleBasedInquiryParser();
  const parse = (t: string) => p.parse(t, "C1", { inquiry_id: "Q1", now: "2026-10-09T10:00:00Z" });
  const models = (t: string) => parse(t).models;

  it("reads a sample spelling of every model family added for the auction lots", () => {
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      // Hyundai, Genesis, Kia
      ["캐스퍼 2023 경차", ["casper"]], ["Hyundai Casper 2022", ["casper"]], ["넥쏘 수소차", ["nexo"]], ["에쿠스 리무진", ["equus"]], ["Ioniq 6 2023", ["ioniq 6"]], ["아이오닉9", ["ioniq 9"]],
      ["Genesis EQ900 2018", ["eq900"]], ["GV60 2023", ["gv60"]], ["제네시스 DH 2015", ["genesis sedan"]], ["Hyundai Genesis 2014", ["genesis sedan"]],
      ["기아 스팅어 2019", ["stinger"]], ["Kia Stonic", ["stonic"]], ["쏘울 2017", ["soul"]], ["Kia Rondo 7 seats", ["carens"]], ["포르테 2011", ["forte td"]], ["Kia Forte 2019", ["k3"]],
      ["EV9 2024", ["ev9"]], ["Kia Sedona 2016", ["carnival"]], ["Kia Borrego", ["mohave"]], ["Kia K-5 2018", ["k5"]],
      // KGM
      ["렉스턴 스포츠 2020", ["rexton sports"]], ["Rexton Sports Khan 2021", ["rexton sports khan"]], ["코란도 스포츠 4WD", ["korando sports"]], ["코란도 투리스모 11인승", ["korando turismo"]],
      ["티볼리 에어", ["tivoli air"]], ["액티언 스포츠", ["actyon sports"]], ["무쏘", ["musso"]], ["카이런 2010", ["kyron"]], ["체어맨 W", ["chairman"]], ["로디우스", ["rodius"]],
      // Renault, Chevrolet, Daewoo
      ["QM3 2018", ["qm3"]], ["Renault Captur", ["qm3"]], ["SM5 LPG", ["sm5"]], ["Renault Arkana", ["xm3"]], ["Koleos 2019", ["qm6"]], ["Talisman 2017", ["sm6"]],
      ["캡티바 디젤", ["captiva"]], ["크루즈 2015", ["cruze"]], ["임팔라", ["impala"]], ["이쿼녹스", ["equinox"]], ["Chevrolet Orlando 2015", ["orlando"]], ["콜로라도 픽업", ["colorado"]],
      ["익스프레스밴", ["express van"]], ["라보 트럭", ["labo"]], ["다마스 밴", ["damas"]], ["Daewoo Matiz", ["matiz"]],
      // BMW
      ["BMW 3시리즈", ["3 series"]], ["BMW 1 series", ["1 series"]], ["BMW X시리즈", ["x series"]], ["BMW M4 Competition", ["m4"]], ["BMW i3 2019", ["i3"]], ["BMW Z4", ["z4"]],
      ["그란투리스모 5시리즈", ["5 series gt"]], ["BMW 5 Series GT", ["5 series gt"]],
      // Mercedes
      ["Benz GLE 2020", ["gle-class"]], ["Mercedes CLA", ["cla-class"]], ["벤츠 GLK클래스", ["glk-class"]], ["Mercedes GLS 450", ["gls-class"]], ["Benz ML 2012", ["ml-class"]],
      // Audi, Lexus
      ["Audi A4 2018", ["a4"]], ["아우디 Q7", ["q7"]], ["Audi S6", ["s6"]], ["Audi RS6", ["rs6"]], ["Audi Q4 e-tron", ["q4 e-tron"]], ["아우디 e-트론", ["e-tron"]], ["Audi A1 2019", ["a1"]],
      ["Audi Q3 2020", ["q3"]], ["Lexus NX 2020", ["nx"]], ["렉서스 LS 500h", ["ls"]],
      // Toyota, Honda, Nissan, Mitsubishi
      ["캠리 하이브리드", ["camry"]], ["RAV4 2019", ["rav4"]], ["라브4", ["rav4"]], ["Toyota Sienna 2018", ["sienna"]], ["Toyota Avalon", ["avalon"]], ["프리우스", ["prius"]],
      ["Corolla 2015", ["corolla"]], ["랜드크루저", ["land cruiser"]], ["Prado 2016", ["land cruiser prado"]], ["Hilux double cab", ["hilux"]], ["Alphard", ["alphard"]],
      ["Honda Accord 2017", ["accord"]], ["CR-V 2018", ["cr-v"]], ["오딧세이", ["odyssey"]], ["쥬크", ["juke"]], ["Nissan Altima", ["altima"]], ["Qashqai", ["qashqai"]], ["X-Trail", ["x-trail"]],
      ["Mitsubishi L200", ["l200"]], ["Triton 2018", ["l200"]], ["Pajero 2012", ["pajero"]], ["Pajero Sport 2017", ["pajero sport"]], ["Outlander PHEV", ["outlander"]],
      // Volkswagen, Volvo, Land Rover, Porsche, MINI
      ["VW Golf 7", ["golf"]], ["제타 2017", ["jetta"]], ["Passat 2016", ["passat"]], ["Volkswagen CC 2014", ["cc"]], ["아테온", ["arteon"]], ["Touareg", ["touareg"]], ["폭스바겐 폴로", ["polo"]],
      ["XC60 2019", ["xc60"]], ["Volvo S90", ["s90"]], ["V90 Cross Country", ["v90"]],
      ["Range Rover Evoque", ["range rover evoque"]], ["레인지로버 스포츠", ["range rover sport"]], ["Velar 2019", ["range rover velar"]], ["Range Rover 2016", ["range rover"]],
      ["Discovery Sport 2018", ["discovery sport"]], ["Land Rover Discovery 5", ["discovery"]], ["프리랜더2", ["freelander"]], ["Land Rover Defender 110", ["defender"]],
      ["Cayenne 2017", ["cayenne"]], ["파나메라", ["panamera"]], ["Macan", ["macan"]], ["Porsche 911 Carrera", ["911"]], ["Mini Cooper S", ["cooper"]], ["쿠퍼 컨버터블", ["cooper convertible"]], ["컨트리맨", ["countryman"]],
      // Ford, Lincoln, Cadillac, Jaguar, Peugeot, Citroën, Hummer, Polestar, Fiat, Maserati, Tesla
      ["Mustang 2018", ["mustang"]], ["Ford Ranger 2019", ["ranger"]], ["MKX", ["mkx"]], ["Lincoln Aviator 2020", ["aviator"]], ["XT5", ["xt5"]], ["Escalade", ["escalade"]],
      ["Jaguar XF", ["xf"]], ["F-Pace", ["f-pace"]], ["Peugeot 3008", ["3008"]], ["Citroen C4 Picasso", ["c4"]], ["Hummer H3", ["h3"]], ["폴스타 2", ["polestar 2"]],
      ["Fiat 500", ["500"]], ["르반떼", ["levante"]], ["Tesla Model Y", ["model y"]], ["테슬라 모델3", ["model 3"]],
    ];
    for (const [t, m] of cases) expect(models(t), t).toEqual(m);
    // the makes some of them need are makes too
    expect(parse("Mitsubishi Pajero").makes).toEqual(["mitsubishi"]);
    expect(parse("Citroen C4 Picasso").makes).toEqual(["citroen"]);
  });

  it("reads model codes as their family, never an amount, a distance or another make's chassis code", () => {
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["BMW 520d 2018", ["5 series"]], ["118d", ["1 series"]], ["320i M Sport", ["3 series"]], ["530e plug-in", ["5 series"]], ["740Li", ["7 series"]], ["M340i", ["3 series"]],
      ["BMW 520 2017", ["5 series"]], ["X5 xDrive30d", ["x5"]], ["X3 20d 2019", ["x3"]],
      ["Mercedes C200", ["c-class"]], ["E220d 2019", ["e-class"]], ["S-350 diesel", ["s-class"]], ["GLC300 4matic", ["glc-class"]], ["GLE 450", ["gle-class"]], ["ML350", ["ml-class"]],
      ["Benz E 300", ["e-class"]], ["Mercedes C63", ["c-class"]], ["Mercedes E 220d", ["e-class"]], ["E 220d 2019", ["e-class"]], ["Benz S 350d", ["s-class"]],
      ["Lexus ES300h", ["es"]], ["RX350 2016", ["rx"]], ["CT200h", ["ct"]], ["NX 300h", ["nx"]],
    ];
    for (const [t, m] of cases) expect(models(t), t).toEqual(m);
    // amounts, distances, counts and BMW chassis codes are no model codes
    for (const t of ["BMW 750만원", "BMW 300 km", "c200km", "BMW E90 2008", "BMW G30", "need 100 units"]) expect(models(t), t).toEqual([]);
  });

  it("reads names that are also everyday words or personal names only in context", () => {
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["A1 condition Sorento", ["sorento"]], ["delivery in Q3 2025, Sorento", ["sorento"]], ["payment by LC at sight, Sorento", ["sorento"]], ["golf bag must fit, Carnival", ["carnival"]],
      ["2000 cc diesel Sorento", ["sorento"]], ["Porter 5 m3 box", ["porter"]], ["Sorento x5 units", ["sorento"]], ["Sorento any model 3 units", ["sorento"]], ["Thanks, John Cooper", []],
      ["Regards, Ms. Sienna Park", []], ["of its own accord, Sorento", ["sorento"]], ["es posible? Sorento", ["sorento"]], ["is it ok? Tucson", ["tucson"]],
      ["크루즈 컨트롤 있는 쏘렌토", ["sorento"]], ["콜라보 에디션 K5", ["k5"]], ["골프백 들어가는 SUV", []], ["Hyundai Genesis G80", ["g80"]], ["A4 size documents, Tucson", ["tucson"]],
      // in context: after the make, a list of its names or numbers between
      ["Lexus ES 300h or RX 350", ["es", "rx"]], ["BMW X5, X6 and X3", ["x5", "x6", "x3"]], ["Tesla Model 3", ["model 3"]], ["Mini Cooper S 2018", ["cooper"]],
    ];
    for (const [t, m] of cases) expect(models(t), t).toEqual(m);
  });

  it("reads the children of a shared family on their own", () => {
    expect(models("아이오닉 2022")).toEqual(["ioniq"]);
    expect(models("아이오닉 5, 아이오닉 6")).toEqual(["ioniq 5", "ioniq 6"]);
    expect(models("Rexton 2020")).toEqual(["rexton"]);
    expect(models("렉스턴 스포츠 칸 2021")).toEqual(["rexton sports khan"]);
    expect(models("Jeep Cherokee or Grand Cherokee")).toEqual(["cherokee", "grand cherokee"]);
    // every child and family of the tree, and every lot-only family, is a model name the table knows
    const known = new Set(MODEL_ALIASES.map(([, c]) => c));
    for (const [child, { family }] of Object.entries(MODEL_TREE)) expect([known.has(child), known.has(family)], child).toEqual([true, true]);
    for (const model of Object.values(LOT_FAMILIES)) expect(known.has(model), model).toBe(true);
  });

  it("names a model it cannot resolve after a make, set only when found", () => {
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["현대 갤로퍼 2001년식", ["갤로퍼"]], ["Hyundai Galloper 2001", ["galloper"]], ["현대갤로퍼 구해요", ["갤로퍼"]], ["현대자동차 갤로퍼", ["갤로퍼"]], ["BMW E39 2002", ["e39"]],
      ["Toyota Hiace 2015", ["hiace"]], ["Mitsubishi Delica", ["delica"]], ["Mercedes Benz Sprinter van", ["sprinter"]], ["Хендай Солярис 2015", ["солярис"]],
      ["Hyundai Ray", ["ray"]], // the Ray is a Kia
    ];
    for (const [t, names] of cases) expect(parse(t).models_unresolved, t).toEqual(names);
    // a model resolved in the same two words keeps the inquiry resolved; nothing found = no field
    expect(parse("BMW F10 520d")).toMatchObject({ models: ["5 series"] });
    expect("models_unresolved" in parse("BMW F10 520d")).toBe(false);
    expect("models_unresolved" in parse("기아 스팅어 2019")).toBe(false);
    // a generation code the table resolves alone names its family's generation, not an unknown model (G2)
    expect(parse("BMW E90 2008")).toMatchObject({ models: [], generations: [expect.objectContaining({ family: "3 series", codes: ["E90"] })] });
    expect("models_unresolved" in parse("BMW E90 2008")).toBe(false);
  });

  it("never names a year, a price, a mileage, a fuel, a body, a colour, a count or a stop word as an unresolved model", () => {
    for (const t of [
      "BMW 2019 under 20000", "Hyundai 4WD diesel", "Kia LPG 15k", "Benz white 7 seats", "Toyota hybrid", "현대 디젤 자동", "Kia please send list", "toyota for export",
      "Hyundai Or Kia SUV", "현대 차량 수출", "기아 아무거나 SUV", "현대나 기아", "현대차 구합니다", "Kia Sorento x5", "Hyundai x5 units", "Kia 2WD 1.6T", "Hyundai 12 seater",
      "Hyundai Q3 delivery", "Hyundai A1 condition", "Kia New model", "Hyundai Motors Korea", "BMW Diesel Automatic", "벤츠 흰색 7인승", "기아 2019년식 3천만원", "Hyundai 1st owner",
      "현대 쪽으로", "기아 위주로 부탁", "현대 말고 기아", "Dear Hyundai Team", "Hyundai Sonata GLS", "BMW 750만원", "Toyota From Japan, CIF Mombasa",
    ]) {
      expect(parse(t).models_unresolved, t).toBeUndefined();
    }
  });
});

describe("rule parser model scope review fixes (R4)", () => {
  const p = new RuleBasedInquiryParser();
  const parse = (t: string) => p.parse(t, "C1", { inquiry_id: "Q1", now: "2026-10-09T10:00:00Z" });
  const models = (t: string) => parse(t).models;

  it("reads long runs of context names or codes without their make in linear time", () => {
    // each of these took seconds to minutes before (2^n ways to split the run); 2000 characters of them now parse at once
    for (const unit of ["x5 ", "q3 ", "208 ", "모델3 ", "모델3", "e 300 ", "c200 or ", "a1 b2 c3 ", "5gt "]) {
      const t = unit.repeat(Math.ceil(2000 / unit.length)).slice(0, 2000);
      const start = performance.now();
      parse(t);
      expect(performance.now() - start, unit).toBeLessThan(2000);
    }
    // the chain still reads a list after the make
    expect(models("Lexus ES 300h or RX 350")).toEqual(["es", "rx"]);
    expect(models("BMW X5, X6 and X3")).toEqual(["x5", "x6", "x3"]);
    expect(models("테슬라 모델3 또는 모델Y")).toEqual(["model 3", "model y"]);
  });

  it("reads a spaced or two-digit Mercedes code only after the make and a chain of its classes and codes", () => {
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["Mercedes E220, not older than a 10 year old car", ["e-class"]], ["Mercedes GLE, a 30 percent deposit", ["gle-class"]],
      ["Mercedes Sprinter, entrega a 60 dias", []], ["Je cherche Mercedes Classe E qui a 50 000 km", []], ["Mercedes, a 10 year old car", []],
      ["Benz E 300 or C 250", ["e-class", "c-class"]], ["Mercedes C200 or E 300", ["c-class", "e-class"]], ["벤츠 2019년식 E 300", ["e-class"]], ["Mercedes-Benz E 220d", ["e-class"]],
    ];
    for (const [t, m] of cases) expect(models(t), t).toEqual(m);
  });

  it("never reads an amount, a distance or a term as a Lexus name, the VW CC or a BMW series", () => {
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["Sonata, price is 300 dollars", ["sonata"]], ["Hyundai Tucson, mileage is 100,000 km", ["tucson"]], ["el kilometraje es 150.000 km, Tucson", ["tucson"]],
      ["Payment by LC 100% at sight, Kia Sorento", ["sorento"]], ["Tucson engine 1600 cc 2015 year", ["tucson"]],
      ["BMW 150 тыс км", []], ["Busco BMW 150 mil km", []], ["BMW 200 thousand km", []], ["BMW 300 ألف كم", []], ["BMW 120 days payment", []],
      // still read
      ["Lexus ES 300h", ["es"]], ["RX 350, 2018", ["rx"]], ["Lexus RX 350.", ["rx"]], ["Volkswagen CC 2014", ["cc"]], ["VW CC 2.0 TDI 2014", ["cc"]], ["BMW 520 2017", ["5 series"]],
    ];
    for (const [t, m] of cases) expect(models(t), t).toEqual(m);
  });

  it("reads model names that are everyday words elsewhere only in context", () => {
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["Cần mua xe 7 chỗ", []], ["Cần mua xe Tucson 2018", ["tucson"]], ["Livraison à Damas, Syrie. Tucson 2016", ["tucson"]],
      ["괜찮은 차 몇 대 골라보고 연락 주세요", []], ["오토크루즈 있는 쏘나타", ["sonata"]], ["크루즈 옵션 있는 SUV", []], ["어댑티브 크루즈 있는 쏘렌토", ["sorento"]],
      ["저는 프리랜서 딜러입니다. 쏘렌토 구합니다", ["sorento"]], ["Stinger 3.3 GT 2019", ["stinger"]], ["Kia K3 1.6 GT 2020", ["k3"]], ["Kia 3 gt line", []],
      // in context
      ["Jaguar XE 2018", ["xe"]], ["재규어 XF 2017", ["xf"]], ["Daewoo Damas 2012", ["damas"]], ["Chevrolet Matiz 2010", ["matiz"]], ["다마스 밴", ["damas"]], ["라보 트럭", ["labo"]],
      ["크루즈 2015", ["cruze"]], ["BMW 5GT 2018", ["5 series gt"]], ["BMW 3 GT 320d", ["3 series gt", "3 series"]],
    ];
    for (const [t, m] of cases) expect(models(t), t).toEqual(m);
    expect(parse("오토크루즈 있는 쏘나타").transmissions).toEqual([]); // cruise control, no automatic gearbox
  });

  it("ends a make's phrase at punctuation or a line break, so a name or a form label after it is no model", () => {
    for (const t of [
      "Kia K5 or Hyundai. Thanks Omar", "Looking for a Hyundai. Regards, Ahmed", "Hyundai, thanks Ahmed", "Brand: Hyundai\nFuel: Diesel\nYear: 2019", "Make: Kia\nQuantity: 2",
      "Hyundai Glovis auction: Sonata 2019 please", "현대글로비스 경매 쏘렌토 2019", "Hyundai/Kia 2018",
    ]) {
      expect(parse(t).models_unresolved, t).toBeUndefined();
    }
    // a form's model label, a comma or colon right after the make, quotes and brackets keep the phrase
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["Make: Toyota\nModel: Hiace\nYear: 2015", ["hiace"]], ["Brand: Mitsubishi, Model - Delica", ["delica"]], ["Toyota, Hiace 2015", ["hiace"]], ["Toyota: Hiace", ["hiace"]],
      ['Hyundai "Galloper" 2001', ["galloper"]], ["Hyundai (Galloper) 2001", ["galloper"]],
    ];
    for (const [t, names] of cases) expect(parse(t).models_unresolved, t).toEqual(names);
  });

  it("never names a particle, a verb, a trim prefix, a unit, a body or a place as an unresolved model", () => {
    for (const t of [
      // Korean particles, informal verbs, trim prefixes, bodies, Hyundai group companies
      "쌍용으로 알아봐 주세요", "폭스바겐이랑 아우디 견적", "닛산이나 도요타 SUV", "현대에서는 뭐 있어요", "현대 SUV 있어?", "기아 구해줘", "현대 더뉴 그랜드 스타렉스", "현대 냉동탑 2017년식",
      "기아 윙바디 2016년식", "현대 캠핑카 2018년식", "현대적인 디자인 쏘나타",
      // units glued to a number
      "Kia 9000usd", "Need Kia 2cars. Model: Sorento 2019", "Kia 7pax", "Hyundai 40ft container", "Hyundai 40hc", "Kia 30days",
      // English, Spanish, French and Russian words, places
      "Hyundai Bus 2015", "Hyundai Mini Bus 2015", "KIA FOR SALE? I want Sorento 2019", "Hyundai Backup Camera", "Hyundai Taxi LPG 2018", "BMW Individual 2017",
      "Busco Hyundai Usado 2015", "Toyota Camioneta 4x4 diesel", "Hyundai Furgon 2016", "Kia Occasion 2017", "Хендай Седан 2015", "Kia Минивэн 2018",
      "Hyundai or Kia, Lagos port, under 9000 USD", "Hyundai Accra 2018", "Хендай во Владивосток",
    ]) {
      expect(parse(t).models_unresolved, t).toBeUndefined();
    }
    // real names still are, Korean ones ending like a verb or particle included; a sub-brand stays for sales
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["현대 포니 2세대", ["포니"]], ["현대 투스카니 2008", ["투스카니"]], ["Lexus HS250h", ["hs250h"]], ["Hyundai Grand i10", ["i10"]], ["Mercedes AMG 2019", ["amg"]],
    ];
    for (const [t, names] of cases) expect(parse(t).models_unresolved, t).toEqual(names);
  });

  it("reads no make in the Hyundai group's other companies or in 현대 = modern", () => {
    expect(parse("현대글로비스 경매 쏘렌토 2019")).toMatchObject({ makes: [], models: ["sorento"] });
    expect(parse("Hyundai Glovis auction: Kia Sonata 2019 please")).toMatchObject({ makes: ["kia"], models: ["sonata"] });
    expect(parse("현대캐피탈 할부 가능한 차")).toMatchObject({ makes: [] });
    expect(parse("현대적인 디자인 쏘나타")).toMatchObject({ makes: [], models: ["sonata"] });
    for (const t of ["현대캐피탈 할부 가능한 차", "Hyundai Card payment, Kia Sorento"]) expect(parse(t).models_unresolved, t).toBeUndefined();
    expect(parse("현대 투싼, 현대캐피탈 할부")).toMatchObject({ makes: ["hyundai"], models: ["tucson"] });
    for (const t of ["현대화물차 2018", "Hyundai heavy truck 2015", "현대 해상 운송 가능한 차"]) expect(parse(t).makes, t).toEqual(["hyundai"]);
  });

  it("reads the Genesis Coupe as its own model", () => {
    expect(models("Hyundai Genesis Coupe 2012")).toEqual(["genesis coupe"]);
    expect(models("제네시스 쿠페 2013")).toEqual(["genesis coupe"]);
    expect(models("Hyundai Genesis 2014")).toEqual(["genesis sedan"]);
  });
});

describe("rule parser conditions (R3: colour, options, seats, accident)", () => {
  const p = new RuleBasedInquiryParser();
  const parse = (t: string) => p.parse(t, "C1", { inquiry_id: "Q1", now: "2026-10-09T10:00:00Z" });
  const groups = (t: string) => (parse(t).colors ?? []).map((c) => c.group);

  it("reads colour groups from the text itself, not from the model-blanked copy", () => {
    expect(parse("쏘렌토 MQ4 그레이 2021년 이상")).toMatchObject({ models: ["sorento"], colors: [{ group: "CG_GRAYSILVER", need: "prefer", term: "그레이" }] });
    expect(parse("그레이스 승합").colors).toBeUndefined(); // the Hyundai Grace, not grey
    expect(groups("하얀 그랜저, silver or gray K5")).toEqual(["CG_WHITE", "CG_GRAYSILVER"]);
    expect(groups("Нужен белый Sorento или чёрная K5")).toEqual(["CG_WHITE", "CG_BLACK"]);
  });

  it("lets a hue beat its pearl finish; a finish alone is white", () => {
    expect(groups("오로라블랙펄 그랜저")).toEqual(["CG_BLACK"]);
    expect(groups("블랙 펄 K8")).toEqual(["CG_BLACK"]);
    expect(groups("스노우화이트펄 쏘렌토")).toEqual(["CG_WHITE"]);
    expect(groups("펄 블루 아반떼")).toEqual(["CG_CHROMATIC"]);
    expect(groups("크림슨레드 스포티지")).toEqual(["CG_CHROMATIC"]); // not white through 크림
    expect(groups("진주색 K5")).toEqual(["CG_WHITE"]);
    expect(groups("pearl Sonata")).toEqual(["CG_WHITE"]);
    expect(groups("black pearl Grandeur")).toEqual(["CG_BLACK"]);
  });

  it("never reads a single-syllable hue, 자주 or a colour inside another word", () => {
    for (const t of [
      "주행 적은 차 2500만 이하, 회사 차량, 금액 맞춰주세요, 청소 필요 없음, 백만 km 아님, 자주 연락 주세요",
      "블랙박스 있는 차, 블루투스, 블루링크, 블루핸즈, 레드캡, 그린카, 블랙에디션",
      "black box and bluetooth, blue link, Chevrolet Silverado, green card holder",
      "같은색으로 2대, 짙은색 선호 안함, 밝은색",
      "reduced price, redeem, Goldman, oranges",
      "серийный номер, серия",
    ]) {
      expect(parse(t).colors, t).toBeUndefined();
      expect(parse(t).colors_excluded, t).toBeUndefined();
    }
  });

  it("makes a colour a filter with 만 / only, excludes one with 말고 / no / кроме, and keeps an OR-list", () => {
    expect(parse("흰색만 원합니다 쏘렌토").colors).toEqual([{ group: "CG_WHITE", need: "must", term: "흰색" }]);
    expect(parse("white only Sonata").colors).toEqual([{ group: "CG_WHITE", need: "must", term: "white" }]);
    expect(parse("Tucson, only black").colors).toEqual([{ group: "CG_BLACK", need: "must", term: "black" }]);
    expect(parse("흰색이나 검정색만").colors).toEqual([
      { group: "CG_WHITE", need: "must", term: "흰색" },
      { group: "CG_BLACK", need: "must", term: "검정색" },
    ]);
    expect(parse("흰색 또는 검정 선호").colors?.map((c) => c.need)).toEqual(["prefer", "prefer"]);
    expect(parse("흰색 말고 검정이나 회색")).toMatchObject({ colors_excluded: ["CG_WHITE"], colors: [{ group: "CG_BLACK" }, { group: "CG_GRAYSILVER" }] });
    expect(parse("no red cars please, Tucson")).toMatchObject({ colors_excluded: ["CG_CHROMATIC"] });
    expect(parse("no red cars please, Tucson").colors).toBeUndefined();
    expect(parse("Sorento любого цвета кроме белого").colors_excluded).toEqual(["CG_WHITE"]);
    // a wanted and an excluded hue of one group: the wish stays, the group is not excluded
    for (const [t, need] of [["blue only, not red", "must"], ["파란색 원해요, 빨간색 말고", "prefer"], ["Хочу синий, кроме красного", "prefer"], ["흰색 말고 펄 화이트", "prefer"]] as const) {
      const q = parse(t);
      expect(q.colors?.map((c) => [c.group, c.need]), t).toEqual([[t.startsWith("흰") ? "CG_WHITE" : "CG_CHROMATIC", need]]);
      expect(q.colors_excluded, t).toBeUndefined();
    }
  });

  it("reads options with their codebook codes; panorama is never also a plain sunroof", () => {
    expect(parse("쏘렌토 썬루프").options).toEqual([{ any_of: ["OP_SUNROOF", "OP_PANORAMA"], need: "prefer", term: "썬루프" }]);
    expect(parse("파노라마 썬루프 쏘렌토").options).toEqual([{ any_of: ["OP_PANORAMA"], need: "prefer", term: "파노라마 썬루프" }]);
    expect(parse("Tucson with panoramic roof, keyless go, sat nav").options?.map((o) => o.any_of)).toEqual([["OP_PANORAMA"], ["OP_SMART_KEY"], ["OP_NAVI"]]);
    expect(parse("Sorento navy blue").options).toBeUndefined(); // navy is no nav
    expect(parse("Sorento navy blue").colors?.map((c) => c.group)).toEqual(["CG_CHROMATIC"]);
    expect(parse("Нужен Sorento с панорамой и навигацией").options?.map((o) => o.any_of)).toEqual([["OP_PANORAMA"], ["OP_NAVI"]]);
  });

  it("reads must / prefer / dropped need words for options", () => {
    expect(parse("썬루프 필수, 네비 있으면 좋고").options?.map((o) => [o.any_of[0], o.need])).toEqual([["OP_SUNROOF", "must"], ["OP_NAVI", "prefer"]]);
    expect(parse("스마트키, 네비 필수").options?.map((o) => o.need)).toEqual(["must", "must"]);
    expect(parse("스마트키 꼭 있어야 함").options?.[0]?.need).toBe("must");
    expect(parse("must have sunroof").options?.[0]?.need).toBe("must");
    expect(parse("need sunroof and navigation").options?.map((o) => o.need)).toEqual(["must", "must"]);
    expect(parse("Need Sorento 2019 with sunroof").options?.[0]?.need).toBe("prefer"); // "need" is about the car
    expect(parse("люк обязательно").options?.[0]?.need).toBe("must");
    expect(parse("sunroof or panorama must").options).toEqual([{ any_of: ["OP_SUNROOF", "OP_PANORAMA"], need: "must", term: "sunroof / panorama" }]);
    for (const t of ["썬루프 없어도 됩니다", "네비 상관없어요", "no need for sunroof", "sunroof not necessary", "люк не обязательно"]) expect(parse(t).options, t).toBeUndefined();
  });

  it("reads seat counts in Korean, English and Russian, never heated or leather seats", () => {
    expect(parse("카니발 9인승").seats).toEqual({ values: [9] });
    expect(parse("7~9인승").seats).toEqual({ values: [7, 8, 9] });
    expect(parse("7 또는 9인승").seats).toEqual({ values: [7, 9] });
    expect(parse("7인승 또는 9인승 카니발").seats).toEqual({ values: [7, 9] });
    expect(parse("스타렉스 12인승 이상").seats).toEqual({ min: 12 });
    expect(parse("승차정원 15명 버스").seats).toEqual({ values: [15] });
    expect(parse("7-seater SUV").seats).toEqual({ values: [7] });
    expect(parse("Hyundai H-1 12 seater").seats).toEqual({ values: [12] });
    expect(parse("seven seater Sorento").seats).toEqual({ values: [7] });
    expect(parse("at least 7 seats").seats).toEqual({ min: 7 });
    expect(parse("7+ seater").seats).toEqual({ min: 7 });
    expect(parse("up to 9 passengers").seats).toEqual({ max: 9 });
    expect(parse("Starex 12 мест").seats).toEqual({ values: [12] });
    expect(parse("Нужен 7-ми местный Sorento").seats).toEqual({ values: [7] });
    for (const t of ["heated seats, leather seats, 3rd row seats", "2 seats row", "seat covers", "2 места в контейнере", "1인승", "99 seats", "7인승 아니어도 됩니다", "Sorento 2019 budget 2000만원"]) {
      expect(parse(t).seats, t).toBeUndefined();
    }
  });

  it("reads 무사고 / 도장 n판 / 외판 n판 / 완전무사고 / 단순교환 / any, never 판매", () => {
    const acc = (t: string) => parse(t).accident;
    expect(acc("무사고 쏘렌토")).toEqual({ policy: "no_judgment", term: "무사고" });
    expect(acc("accident free Tucson")).toEqual({ policy: "no_judgment", term: "accident free" });
    expect(acc("Нужен небитый Sorento")?.policy).toBe("no_judgment");
    expect(acc("도장 2판 이하")).toEqual({ policy: "paint_max", n: 2, term: "도장 2판" });
    expect(acc("1판 도색 쏘렌토")).toMatchObject({ policy: "paint_max", n: 1 });
    expect(acc("max 2 painted panels")).toMatchObject({ policy: "paint_max", n: 2 });
    expect(acc("외판 2판 이하")).toEqual({ policy: "paint_max", n: 2, term: "외판 2판" }); // 외판 n판 = 외판 n판 도장 (Q32)
    expect(acc("무사고 외판 1판")).toEqual({ policy: "paint_max", n: 1, strict: true, term: "무사고 외판 1판" }); // the trade phrase 무사고 도장 n판
    expect(acc("완전무사고 그랜저")).toEqual({ policy: "no_judgment", term: "완전무사고" }); // 무사고 with no paint either: 판정 값 전무
    expect(acc("original paint only")).toMatchObject({ policy: "paint_max", n: 0 });
    expect(acc("단순교환 OK")).toMatchObject({ policy: "frame_clean" });
    expect(acc("골격 무사고")).toMatchObject({ policy: "frame_clean" });
    expect(acc("외판 교환 1판까지")).toBeUndefined(); // no key counts exchanges (Q32): the approver sees it as not checked
    expect(acc("사고 무관")).toMatchObject({ policy: "any" });
    expect(acc("외판 3판매 차량 구합니다")).toBeUndefined(); // 판매 is a sale
  });

  it("lets an explicit allowance win, otherwise the strictest phrase; flood words add flood_free", () => {
    const acc = (t: string) => parse(t).accident;
    expect(acc("무사고 아니어도 됩니다")).toEqual({ policy: "any", term: "무사고" });
    expect(acc("accident-free not required")).toMatchObject({ policy: "any" });
    expect(acc("무사고 아니면 안됩니다")).toMatchObject({ policy: "no_judgment" });
    expect(acc("무사고, 단순교환 OK")).toMatchObject({ policy: "frame_clean" });
    expect(acc("무사고 또는 단순교환 차량도 괜찮아요")).toMatchObject({ policy: "frame_clean" });
    expect(acc("무사고, 단순교환 차량")).toMatchObject({ policy: "no_judgment" }); // no allowance word: the strictest
    expect(acc("무사고 도장 1판, 외판 2판")).toMatchObject({ policy: "paint_max", n: 1, strict: true });
    expect(acc("no accident, max 2 painted panels")).toMatchObject({ policy: "paint_max", n: 2, strict: true });
    expect(acc("침수 없는 차")).toEqual({ policy: "any", flood_free: true, term: "침수 없는" });
    expect(acc("accident free, no flood")).toEqual({ policy: "no_judgment", flood_free: true, term: "accident free · no flood" });
    expect(acc("쏘렌토 침수차 제외")).toEqual({ policy: "any", flood_free: true, term: "침수차 제외" });
    expect(acc("침수차는 안됩니다")).toMatchObject({ policy: "any", flood_free: true });
    expect(acc("무사고, 침수차량 불가")).toMatchObject({ policy: "no_judgment", flood_free: true });
    expect(acc("침수 이력 있어도 됩니다")).toBeUndefined();
    expect(acc("사고 상관없음")).toMatchObject({ policy: "any" }); // never 사고 없음
  });

  it("sets the condition fields only when the text names them", () => {
    const q = parse("Kia Sorento 2019 diesel 2000만원");
    for (const k of ["colors", "colors_excluded", "options", "seats", "accident", "generations", "generation_pref", "intent", "tiers", "displacement_cc", "first_registration"]) {
      expect(q, k).not.toHaveProperty(k);
    }
  });
});

describe("rule parser: the user's 외판·골격 판정 keys (G2, AAA_SEARCH_CONTRACT §4.4)", () => {
  const acc = (t: string) => new RuleBasedInquiryParser().parse(t, "C1", { now: "2026-10-09T10:00:00Z" }).accident;

  it("reads 무사고, 완무 / 도장 이력 없음, 도장 n판 이하 / 이내 / 미만, 무사고 도장 n판 and the frame keys", () => {
    expect(acc("무사고 차량만")).toMatchObject({ policy: "no_judgment" });
    for (const t of ["완무", "완전무사고"]) expect(acc(t), t).toEqual({ policy: "no_judgment", term: t });
    for (const t of ["무도장", "도장 이력 없음", "도장 없는 차", "no paintwork"]) expect(acc(t), t).toMatchObject({ policy: "paint_max", n: 0 }); // 외판 0판 도장
    expect(acc("도장 2판 이하")).toEqual({ policy: "paint_max", n: 2, term: "도장 2판" });
    expect(acc("도장 2판 이내")).toEqual({ policy: "paint_max", n: 2, term: "도장 2판" });
    expect(acc("도장 2판 미만")).toEqual({ policy: "paint_max", n: 2, op: "lt", term: "도장 2판 미만" }); // = 1판 이하
    expect(acc("2판 미만 도장")).toMatchObject({ policy: "paint_max", n: 2, op: "lt" });
    expect(acc("less than 3 painted panels")).toMatchObject({ policy: "paint_max", n: 3, op: "lt" });
    expect(acc("도장 0판 미만")).toBeUndefined(); // not a filter: the text stays for the approver
    expect(acc("무사고 도장 2판")).toEqual({ policy: "paint_max", n: 2, strict: true, term: "무사고 도장 2판" });
    expect(acc("무사고에 도장 2판 미만까지")).toMatchObject({ policy: "paint_max", n: 2, op: "lt", strict: true });
    // 차대·골격 사고 있음 / 없음
    for (const t of ["골격 사고 있는 차", "차대 사고 있음", "프레임 손상 있는 차량", "사고차(골격)", "frame-damaged SUV"]) expect(acc(t), t).toMatchObject({ policy: "frame_accident" });
    for (const t of ["차대 사고 없음", "골격 무사고", "프레임 무사고", "차대 무사고", "골격 손상 없는 차", "법정 무사고", "no frame damage"]) expect(acc(t), t).toMatchObject({ policy: "frame_clean" });
    expect(acc("골격 사고 있어도 됩니다")).toBeUndefined(); // an allowance, not a request for frame damage
  });

  it("reads a frame-damage phrase the buyer rules out as 차대·골격 사고 없음, and a count with a frame-clean phrase as both keys", () => {
    for (const t of ["쏘렌토 골격 사고 있는 차 제외", "카니발 프레임 손상 있는 차량은 안됩니다", "골격 사고 있는 차는 빼주세요", "Sorento, no frame damaged cars", "frame-damaged cars not acceptable"])
      expect(acc(t), t).toMatchObject({ policy: "frame_clean" });
    expect(acc("골격 사고 있는 차 찾아요")).toMatchObject({ policy: "frame_accident" });
    expect(acc("쏘렌토 골격 무사고 도장 2판")).toEqual({ policy: "paint_max", n: 2, frame_clean: true, term: "골격 무사고 도장 2판" });
    expect(acc("도장 2판 이하 프레임 무사고")).toMatchObject({ policy: "paint_max", n: 2, frame_clean: true });
    expect(acc("no frame damage, max 2 painted panels")).toMatchObject({ policy: "paint_max", n: 2, frame_clean: true });
    expect(acc("골격 사고 있는 차 제외, 도장 2판 미만")).toMatchObject({ policy: "paint_max", n: 2, op: "lt", frame_clean: true });
    expect(encodeConditions({ accident: acc("골격 무사고 도장 2판")! })).toMatchObject({
      filters: { accident: { policy: "paint_max", n: 2, frame_clean: true } },
      buyer_preferences: ["법정 무사고(단순수리 포함)"],
    });
    // 외판 0판 도장 does not rule out a 골격 사고 (Q32): the flag stays; 완무 (판정 값 전무) needs none
    expect(acc("골격 무사고 무도장")).toEqual({ policy: "paint_max", n: 0, frame_clean: true, term: "골격 무사고 무도장" });
    expect(acc("골격 무사고 완무")).toEqual({ policy: "no_judgment", term: "완무" });
    // 단순교환 OK is 차대·골격 사고 없음 (Q31) and fits a 외판 n판 도장 count (Q32): the allowance keeps the count, never strict
    expect(acc("단순교환 OK, 도장 2판")).toEqual({ policy: "paint_max", n: 2, frame_clean: true, term: "단순교환 ok 도장 2판" });
    expect(acc("외판 1판 도장 이하 단순교환 가능")).toEqual({ policy: "paint_max", n: 1, frame_clean: true, term: "단순교환 가능 외판 1판 도장" });
    expect(acc("단순교환 OK, 무사고 도장 1판")).toEqual({ policy: "paint_max", n: 1, frame_clean: true, term: "단순교환 ok 도장 1판" });
    expect(encodeConditions({ accident: acc("외판 1판 도장 이하 단순교환 가능")! }).filters.accident).toMatchObject({ policy: "paint_max", n: 1, frame_clean: true });
    expect(acc("사고 무관, 도장 1판")).toMatchObject({ policy: "any" }); // 사고 무관 still wins over a count
    // the negations of the Q31 frame repairs are 차대·골격 사고 없음 like "골격 사고 없는"; their positive forms ask for it
    for (const t of ["골격 판금 없는 차", "골격 수리 없는 차", "프레임 용접 없는", "차대 교환 없음", "frame damage free", "no structural repairs"])
      expect(acc(t), t).toMatchObject({ policy: "frame_clean" });
    expect(acc("골격 교환 있는 차")).toMatchObject({ policy: "frame_accident" });
    expect(acc("외판 2판 골격 판금 없는 차")).toEqual({ policy: "paint_max", n: 2, frame_clean: true, term: "골격 판금 없는 외판 2판" });
    expect(acc("frame damage free, no more than 1 painted panel")).toMatchObject({ policy: "paint_max", n: 1, frame_clean: true });
    // 도장·판금 없는 = 외판 0판 도장 (the count is 도장 and 판금); 교환 / 판금 없는 alone is no key (uncheckedTerms)
    for (const t of ["도장·판금 없는 차", "판금 도장 없는 차"]) expect(acc(t), t).toMatchObject({ policy: "paint_max", n: 0 });
    expect(acc("판금 없는 차")).toBeUndefined();
    expect(acc("도장 1판 이하 교환 없는 차")).toEqual({ policy: "paint_max", n: 1, term: "도장 1판" });
  });

  it("reads 외판 n판 (도장) as the outer paint count, an exchange count as no key, and keeps the allowance rule", () => {
    // Q32: 외판 n판 도장 = outer positions with 도장 or 판금·용접, one exact key however it is worded
    for (const t of ["외판 2판", "외판 2판 도장", "도장 외판 2판", "외판 도장 2판", "2판 도장", "판금 2판", "up to 2 outer panels", "2 painted panels", "2 крашеных элемента"])
      expect(acc(t), t).toMatchObject({ policy: "paint_max", n: 2 });
    expect(acc("외판 2판 도장 미만")).toMatchObject({ policy: "paint_max", n: 2, op: "lt" });
    expect(acc("무사고 외판 2판 도장")).toMatchObject({ policy: "paint_max", n: 2, strict: true });
    // 외판 교환 n판: no key counts exchanges; the span is never read as 외판 n판, and other phrases still are
    for (const t of ["외판 교환 1판", "교환 2판까지 OK", "2판 교환", "2 panels replaced", "교환 외판 2판", "쏘렌토 교환 외판 2판", "max 2 replaced panels"])
      expect(acc(t), t).toBeUndefined();
    expect(acc("무사고, 외판 교환 1판")).toEqual({ policy: "no_judgment", term: "무사고" });
    expect(acc("외판 교환 2판, 도장 1판")).toEqual({ policy: "paint_max", n: 1, term: "도장 1판" });
    // a paint count followed by an exchange count: each keeps its own number
    expect(acc("도장 2판 교환 1판")).toEqual({ policy: "paint_max", n: 2, term: "도장 2판" });
    expect(acc("판금 2판 교환 1판 이하")).toEqual({ policy: "paint_max", n: 2, term: "판금 2판" });
    expect(acc("외판 도장 2판 교환 1판")).toMatchObject({ policy: "paint_max", n: 2 });
    expect(acc("도장 12판 교환 1판")).toMatchObject({ policy: "paint_max", n: 12 });
    expect(acc("단순교환 OK")).toMatchObject({ policy: "frame_clean" });
    expect(acc("사고 무관")).toMatchObject({ policy: "any" });
    expect(acc("사고차도 괜찮아요, 무사고면 더 좋고")).toMatchObject({ policy: "any" }); // an allowance wins
    expect(acc("무사고, 차대 사고 없음")).toMatchObject({ policy: "no_judgment" }); // the strictest
    expect(acc("침수차 제외, 골격 무사고")).toMatchObject({ policy: "frame_clean", flood_free: true });
  });

  it("reads stored legacy policies as their key", () => {
    const legacy = (accident: object) => Inquiry.parse({ inquiry_id: "Q", customer_id: "C", created_at: "2026-10-09T10:00:00Z", accident }).accident;
    expect(legacy({ policy: "no_accident", term: "무사고" })).toEqual({ policy: "no_judgment", term: "무사고" });
    // v1.8 no_paint (완전무사고 / 무도장) ruled out exchanges too: 무사고 (판정 값 전무), not 외판 0판 도장, which lets one pass
    expect(legacy({ policy: "no_paint", term: "완전무사고" })).toEqual({ policy: "no_judgment", term: "완전무사고" });
    expect(legacy({ policy: "no_paint", term: "무도장", flood_free: true })).toEqual({ policy: "no_judgment", term: "무도장", flood_free: true });
    expect(AccidentPolicy.parse("no_paint")).toBe("no_judgment");
    expect(legacy({ policy: "panels_max", n: 2, term: "외판 2판" })).toEqual({ policy: "paint_max", n: 2, term: "외판 2판" });
    expect(legacy({ policy: "exchange_max", n: 1, term: "외판 교환 1판" })).toEqual({ policy: "any", term: "외판 교환 1판" }); // no key (Q32)
    expect(AccidentPolicy.parse("exchange_max")).toBe("any");
    expect(legacy({ policy: "legal_no_accident", term: "단순교환 OK" })).toEqual({ policy: "frame_clean", term: "단순교환 OK" });
    expect(AccidentPolicy.parse("no_accident")).toBe("no_judgment");
    expect(() => AccidentPolicy.parse("frame")).toThrow();
  });
});

describe("rule parser: 차종·세대 and the other hierarchy keys (G2, AAA_SEARCH_CONTRACT §2.2)", () => {
  const parse = (t: string) => new RuleBasedInquiryParser().parse(t, "C1", { now: "2026-10-09T10:00:00Z" });
  const gens = (t: string) => (parse(t).generations ?? []).map((g) => `${g.family}:${g.codes.join("+")}${g.ambiguous ? "?" : ""}`);

  it("reads a generation code next to its family, a distinctive code alone, never a two-letter code alone", () => {
    expect(gens("쏘렌토 MQ4 디젤")).toEqual(["sorento:MQ4"]);
    expect(parse("쏘렌토 MQ4").generations![0]).toEqual({
      family: "sorento",
      stems: ["기아|쏘렌토|신형쏘렌토(MQ4)", "기아|쏘렌토|신형쏘렌토 하이브리드(MQ4)", "기아|쏘렌토|더 뉴쏘렌토(MQ4)", "기아|쏘렌토|더 뉴쏘렌토 하이브리드(MQ4)"],
      codes: ["MQ4"],
      years: [2020, null],
      term: "mq4",
      ambiguous: false,
    });
    expect(gens("그랜저IG LPG")).toEqual(["grandeur:IG"]);
    expect(gens("IG 그랜저 2018")).toEqual(["grandeur:IG"]);
    expect(gens("BMW 5시리즈 G30 520d")).toEqual(["5 series:G30"]);
    expect(gens("E클래스 W213")).toEqual(["e-class:W213"]);
    expect(gens("MQ4 2021년식")).toEqual(["sorento:MQ4"]); // ≥ 3 characters with a digit, unique in the table
    expect(parse("MQ4 2021년식").models).toEqual([]); // the family comes with the generation, not as a parsed model
    expect(gens("IG 2019")).toEqual([]); // IG = Instagram
    expect(gens("싼타페 가격 DM 주세요")).toEqual([]); // DM = a direct message, not next to the family
    expect(gens("Grandeur ig")).toEqual([]); // a spaced two-letter code must be upper case
    expect(gens("Genesis G80 or GV80 2019+")).toEqual([]); // model names, not codes
  });

  it("reads a code that is a model name only next to its family, drops that model, and never reads a code alone under another maker", () => {
    // G70 is the 7 Series code here, not the Genesis G70
    expect(gens("7시리즈 G70")).toEqual(["7 series:G70"]);
    expect(parse("7시리즈 G70").models).toEqual(["7 series"]);
    expect(parse("제네시스 G70 2021").models).toEqual(["g70"]);
    expect(gens("제네시스 G70 2021")).toEqual([]);
    // named twice: the second G70 is the Genesis model
    expect(parse("7시리즈 G70 또는 제네시스 G70").models).toEqual(["7 series", "g70"]);
    // a code alone under another maker stays an unresolved name, not the Santa Fe MX5
    expect(gens("마쯔다 MX5")).toEqual([]);
    expect(parse("마쯔다 MX5").models_unresolved).toEqual(["mx5"]);
    expect(gens("기아 MQ4")).toEqual(["sorento:MQ4"]);
  });

  it("lists a generation word the table cannot resolve instead of widening to the whole family", () => {
    expect(parse("1세대 카니발").generations_unresolved).toEqual(["1세대 카니발"]);
    expect(parse("기아 카니발 KA5 9인승")).toMatchObject({ generations_unresolved: ["카니발 ka5"], models: ["carnival"] });
    expect(parse("기아 카니발 KA5 9인승").models_unresolved).toBeUndefined();
    // a trim or engine figure in another style is no generation word
    for (const t of ["그랜저 HG300", "모하비 v6", "카니발 KA4", "쏘렌토 4세대", "G80 3.3T"]) expect(parse(t).generations_unresolved, t).toBeUndefined();
  });

  it("reads ordinals, generation and facelift names, and resolves an ambiguous name by the year or not at all", () => {
    expect(gens("4세대 쏘렌토")).toEqual(["sorento:MQ4"]);
    expect(gens("쏘렌토 4세대 2021")).toEqual(["sorento:MQ4"]);
    expect(gens("5시리즈(7세대)")).toEqual(["5 series:G30"]);
    expect(gens("BMW X5 4세대")).toEqual(["x5:G05"]);
    // a facelift name narrows to that phase only
    const edge = parse("쏘나타 디 엣지").generations![0]!;
    expect(edge).toMatchObject({ family: "sonata", codes: ["DN8"], stems: ["현대|쏘나타|쏘나타 디 엣지"], years: [2023, null], ambiguous: false });
    expect(parse("싼타페 더 프라임").generations![0]!.stems).toEqual(["현대|싼타페|싼타페 더 프라임"]);
    // a generation's own name names the whole generation
    expect(parse("그랜드 스타렉스 12인승").generations![0]!.stems).toEqual(["현대|스타렉스|그랜드스타렉스", "현대|스타렉스|더 뉴그랜드스타렉스"]);
    // 더 뉴 쏘렌토: UM facelift up to 2020, MQ4 facelift from 2023, both without a year (approver told)
    expect(parse("더 뉴 쏘렌토 2018년식").generations).toEqual([expect.objectContaining({ codes: ["UM"], stems: ["기아|쏘렌토|더 뉴쏘렌토"], ambiguous: false })]);
    expect(parse("더 뉴 쏘렌토 2024년식").generations).toEqual([expect.objectContaining({ codes: ["MQ4"], stems: ["기아|쏘렌토|더 뉴쏘렌토(MQ4)", "기아|쏘렌토|더 뉴쏘렌토 하이브리드(MQ4)"], ambiguous: false })]);
    const both = parse("더 뉴 쏘렌토").generations!;
    expect(both).toEqual([expect.objectContaining({ codes: ["UM", "MQ4"], ambiguous: true, years: [2017, null] })]);
    expect(gens("더뉴 K5 2014")).toEqual(["k5:TF"]);
    expect(gens("올 뉴 모닝")).toEqual(["morning:TA+JA?"]);
    // a code and an ambiguous name together: the facelift of that generation
    expect(parse("MQ4 더 뉴 쏘렌토").generations).toEqual([expect.objectContaining({ codes: ["MQ4"], stems: ["기아|쏘렌토|더 뉴쏘렌토(MQ4)", "기아|쏘렌토|더 뉴쏘렌토 하이브리드(MQ4)"], ambiguous: false })]);
    // line names and plain English are no generation names
    for (const t of ["포터2 무사고", "봉고3 냉동탑", "the new Sorento 2021", "Sorento"]) expect(gens(t), t).toEqual([]);
  });

  it("reads 신형 / 구형 as a soft preference, 아무거나, 국산 / 수입, 배기량 and 최초등록", () => {
    expect(parse("신형 쏘렌토 디젤")).toMatchObject({ generation_pref: "newer" });
    expect(parse("신형 쏘렌토 디젤").generations).toBeUndefined(); // relative: never a scope
    expect(parse("구형 그랜저")).toMatchObject({ generation_pref: "older" });
    expect(parse("아무거나 추천해주세요 예산 2000만원")).toMatchObject({ intent: "anything" });
    expect(parse("SUV 아무거나")).toMatchObject({ intent: "anything", body_types: ["suv"] });
    expect(parse("현대 아무거나").intent).toBeUndefined(); // a maker is named
    expect(parse("쏘렌토 추천 부탁드립니다").intent).toBeUndefined();
    expect(parse("국산 SUV 디젤")).toMatchObject({ tiers: ["domestic"], body_types: ["suv"], fuels: ["diesel"] });
    expect(parse("수입차 아무거나")).toMatchObject({ tiers: ["import"] });
    for (const t of ["수입 승합 찾아요", "수입 화물차", "수입 경차", "수입 쿠페"]) expect(parse(t).tiers, t).toEqual(["import"]);
    expect(parse("수입 문의드립니다 쏘렌토").tiers).toBeUndefined(); // 수입 alone is the verb
    expect(parse("2.2 디젤 쏘렌토")).toMatchObject({ displacement_cc: 2200 });
    expect(parse("Sorento 2,199cc")).toMatchObject({ displacement_cc: 2199 });
    expect(parse("2.0T 가솔린")).toMatchObject({ displacement_cc: 2000 });
    for (const t of ["1.5억 이하", "usd 8.5k", "3.5톤 트럭", "2.5천만원", "1.2 million won"]) expect(parse(t).displacement_cc, t).toBeUndefined();
    expect(parse("최초등록 2021년 3월 쏘렌토")).toMatchObject({ first_registration: "2021-03", year_min: 2021 });
    expect(parse("first registration 2020-11, Tucson")).toMatchObject({ first_registration: "2020-11" });
  });

  it("keeps the generation table to public names and approximate years: no counts", () => {
    const allowed = new Set(["maker", "family", "family_en", "names", "short", "generations", "code", "alt", "ordinal", "families", "name_ko", "name_en", "years", "phases", "id", "ko", "en", "lot"]);
    const walk = (v: unknown, key: string): void => {
      if (Array.isArray(v)) return v.forEach((x) => walk(x, key));
      if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) {
          expect(allowed.has(k), k).toBe(true);
          walk(x, k);
        }
        return;
      }
      if (typeof v === "number") expect(["years", "ordinal"], `${key}=${v}`).toContain(key);
    };
    walk(GENERATION_TABLE, "");
    expect(GENERATION_TABLE).toHaveLength(41);
    expect(GENERATION_TABLE.reduce((n, f) => n + f.generations.length, 0)).toBe(102);
    // every family a generation belongs to is a model name the alias table knows
    const known = new Set(MODEL_ALIASES.map(([, c]) => c));
    for (const f of GENERATION_TABLE) for (const g of f.generations) for (const c of [...g.families, ...f.names]) expect(known.has(c), `${f.family} ${g.code} ${c}`).toBe(true);
  });
});
