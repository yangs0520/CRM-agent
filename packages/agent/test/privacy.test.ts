import { AgentConfig, DispatchMessage, normalizeVis, Vehicle, type VehicleDetails } from "@crm/contracts";
import { describe, expect, it } from "vitest";
import { dispatchItems, groupPicks, renderMessage, type MessagePick } from "../src/message.js";
import { blankPii, redactPii } from "../src/privacy.js";
import type { PickGroup } from "../src/v6/groups.js";

const redact = (t: string) => redactPii(t).text;

describe("redaction of CIS phone numbers (PRD FR-2.1)", () => {
  it("redacts Kazakh / Russian numbers after a Cyrillic or Latin label, brackets included", () => {
    expect(redact("тел. 8 (701) 123-45-67")).toBe("тел: [PHONE]");
    expect(redact("Tel 8 (701) 123-45-67")).toBe("Tel: [PHONE]");
    expect(redact("ТЕЛЕФОН: 8 701 123 45 67, Sorento")).toBe("ТЕЛЕФОН: [PHONE], Sorento");
    expect(redact("Звоните 8 701 123 45 67")).toBe("Звоните: [PHONE]");
    expect(redact("звоните 8 701 123 45 67")).not.toMatch(/\d/);
    expect(redact("вотсап +7 (701) 123-45-67")).toBe("вотсап: [PHONE]");
    expect(redact("WA 87011234567")).toBe("WA [PHONE]"); // no "wa" label (a Swahili word); the CIS shape still catches it
    expect(redactPii("моб. 8 701 123 45 67").counts).toEqual({ phone: 1 });
  });

  it("redacts trunk 7 / 8 numbers without a label", () => {
    expect(redact("8 (701) 234-56-78")).toBe("[PHONE]");
    expect(redact("Call me 8 701 234 5678, need BMW X5 2020")).toBe("Call me [PHONE], need BMW X5 2020");
    expect(redact("my number 87012345678")).toBe("my number [PHONE]");
    expect(redact("номер 8 701 234 56 78")).toBe("номер [PHONE]");
    expect(redact("номер 7-701-234-56-78")).toBe("номер [PHONE]");
  });

  it("redacts 9-digit Uzbek and Kyrgyz local numbers only after a label", () => {
    expect(redact("тел 90 123 45 67")).toBe("тел: [PHONE]");
    expect(redact("whatsapp 0555 123 456")).toBe("whatsapp: [PHONE]");
    expect(redact("Sorento 90 123 45 67")).toBe("Sorento 90 123 45 67");
  });

  it("keeps a model year written after a labelled number", () => {
    expect(redact("연락처 010-1234-5678 2020년식 쏘렌토")).toBe("연락처: [PHONE] 2020년식 쏘렌토");
    expect(redact("tel 010-1234-5678 2019 Sorento")).toBe("tel: [PHONE] 2019 Sorento");
    expect(redact("тел 8 701 123 45 67 2018 г.")).toBe("тел: [PHONE] 2018 г.");
    expect(redact("tel 010-1234-2015 로 연락 주세요")).toBe("tel: [PHONE] 로 연락 주세요"); // a hyphenated group is the number's own
    expect(redact("WhatsApp +82 10 1234 5678 2019 Sorento")).toBe("WhatsApp: [PHONE] 2019 Sorento");
  });

  it("redacts every group a complete number needs, even one that reads like a year", () => {
    expect(redact("연락처 010 5678 2019 박영희 투싼")).toBe("연락처: [PHONE] 박영희 투싼");
    expect(redact("WhatsApp +82 10 5678 2018 Lee, need Tucson")).toBe("WhatsApp: [PHONE] Lee, need Tucson");
    expect(redact("tel +7 702 444 2016 Oleg")).toBe("tel: [PHONE] Oleg");
    expect(redact("тел 8 701 555 20 14 Иван")).toBe("тел: [PHONE] Иван");
  });

  it("does not read the Swahili word 'wa' as a phone label", () => {
    expect(redact("Natafuta Hyundai Tucson mwaka wa 2016 tafadhali")).toBe("Natafuta Hyundai Tucson mwaka wa 2016 tafadhali");
    expect(redact("Need 2 Bongo, wa 2018 model")).toBe("Need 2 Bongo, wa 2018 model");
  });

  it("leaves prices, mileage and dates alone", () => {
    for (const t of [
      "Porter 2019, 150 000 km, budget 8 500 000 KZT",
      "08.2019 registration",
      "budget 7 800 000 руб, пробег 78 000 км",
      "Sorento 2017 or 2018, 7 seats, 8 units",
    ]) expect(redactPii(t)).toEqual({ text: t, counts: {} });
  });
});

describe("redaction of messenger contacts", () => {
  it("redacts @handles, profile links and handles after a messenger label", () => {
    expect(redact("write me on telegram @ivan_petrov77")).toBe("write me on telegram [HANDLE]");
    expect(redact("my viber/telegram: @IvanP.")).toBe("my viber/telegram: [HANDLE].");
    expect(redact("insta: ivan.petrov.uz, Sorento 2019")).toBe("insta: [HANDLE], Sorento 2019");
    expect(redact("Telegram ivan_p77 please")).toBe("Telegram: [HANDLE] please");
    expect(redact("Инстаграм: zelda.cars")).toBe("Инстаграм: [HANDLE]");
    expect(redact("see t.me/testbuyer_77 or https://www.instagram.com/test.buyer/ and wa.me/15550100001")).toBe("see [HANDLE] or [HANDLE] and [HANDLE]");
    expect(redactPii("tiktok.com/@testbuyer").counts).toEqual({ handle: 1 });
  });

  it("kit 0.12.9: KakaoTalk IDs, open chat and channel links, and numbers after 카톡 (they went to Claude unmasked before)", () => {
    expect(redact("my kakao id: kimdealer77")).toBe("my kakao id: [HANDLE]");
    expect(redact("카톡 아이디 kimdealer77 로 연락주세요")).toBe("카톡 아이디: [HANDLE] 로 연락주세요");
    expect(redact("kakaotalk: kim_dealer")).toBe("kakaotalk: [HANDLE]");
    expect(redact("KakaoTalk ID kim.dealer")).toBe("KakaoTalk ID: [HANDLE]");
    expect(redact("카카오톡:kimdealer")).toBe("카카오톡: [HANDLE]");
    expect(redact("join open.kakao.com/o/sAbC12de or https://pf.kakao.com/_xYzAb")).toBe("join [HANDLE] or [HANDLE]");
    expect(redact("카톡 010 1234 5678")).toBe("카톡: [PHONE]");
    expect(redactPii("Telegram ID ivan_p77").counts).toEqual({ handle: 1 });
    // the words alone are not contacts
    for (const t of ["kakao is fine for me", "카톡으로 사진 주세요", "KakaoTalk photos please"]) expect(redactPii(t), t).toEqual({ text: t, counts: {} });
  });

  it("leaves e-mail to the e-mail rule, labelled numbers to the phone rule, and ordinary words alone", () => {
    expect(redact("mail zelda@example.com")).toBe("mail [EMAIL]");
    expect(redact("PHONE: +971 50 123 4567, Telegram 79161234567")).toBe("PHONE: [PHONE], Telegram: [PHONE]");
    for (const t of ["telegram is fine for me", "Grandeur IG 2018, TG lux.2010", "price @ 15000 USD", "@ 2500만원", "Instagram photos please"]) expect(redactPii(t), t).toEqual({ text: t, counts: {} });
  });
});

describe("redaction of stock numbers (재고번호 = VIS, Q34)", () => {
  it("redacts a VIS after a label in any case, and a bare upper-case VIS of the Korean shape", () => {
    expect(redact("재고번호 PA123456 가격 알려주세요")).toBe("재고번호: [STOCK] 가격 알려주세요");
    expect(redact("재고번호는 pa123456 맞나요")).toBe("재고번호는: [STOCK] 맞나요");
    expect(redact("price for stock no. PA123456?")).toBe("price for stock no.: [STOCK]?");
    expect(redact("Stock #R5123456 and VIS: nb654321")).toBe("Stock #: [STOCK] and VIS: [STOCK]");
    expect(redact("PA123456 still available?")).toBe("[STOCK] still available?");
    expect(redactPii("2번 R5123456").counts).toEqual({ stock_no: 1 });
  });

  it("redacts every form normalizeVis takes as the VIS: any case, a space or hyphen after the first two characters", () => {
    expect(redact("재고번호 TU-123456 아직 있나요")).toBe("재고번호: [STOCK] 아직 있나요");
    expect(redact("stock no TU 123456 price?")).toBe("stock no: [STOCK] price?");
    expect(redact("stock no PA-123456")).toBe("stock no: [STOCK]");
    expect(redact("재고번호 51234567")).toBe("재고번호: [STOCK]"); // an all-digit VIS after a label
    for (const vis of ["tu123456", "Pa123456", "PA-123456", "pa-123456", "PA 123456"]) {
      expect(normalizeVis(vis), vis).not.toBeNull();
      expect(redactPii(`${vis} still available? price?`), vis).toEqual({ text: "[STOCK] still available? price?", counts: { stock_no: 1 } });
    }
    // unlabelled and split, or all digits, it would take mileage and prices: those stay
    for (const t of ["max km 150000", "MAX KM 150000", "mileage km150000", "KM150000 max", "AT 120000 KM", "budget 15000000 KRW", "51234567 available?"]) expect(redact(t), t).toBe(t);
  });

  it("leaves mileage, prices, years, plates to their own rule and a whole VIN to the VIN rule", () => {
    for (const t of ["120000km 이하", "150000KM", "2500만원 2019년식", "Sorento 2020 diesel", "budget 25000000", "GV80 2021"]) expect(redact(t), t).toBe(t);
    expect(redact("VIN KNAPC81BDNA123456")).toBe("VIN KNAPC81BDNA******");
    expect(redact("12가3456")).toBe("[PLATE]");
  });
});

describe("blankPii", () => {
  it("blanks e-mail addresses and unlabelled phone numbers with spaces of the same length", () => {
    const t = "Kia EV6 2022, ivan2019@mail.ru, +82 10 2023 4567, 8 (701) 123-45-67, 010-2015-7788";
    const out = blankPii(t);
    expect(out).toHaveLength(t.length);
    expect(out.replace(/ +/g, " ")).toBe("Kia EV6 2022, , , , ");
  });

  it("leaves labelled bare numbers, card-like year runs and following years alone", () => {
    expect(blankPii("whatsapp 7701234567")).toBe("whatsapp 7701234567");
    expect(blankPii("Sorento 2019 2020 2021 2022")).toBe("Sorento 2019 2020 2021 2022");
    expect(blankPii("연락처 010-1234-5678 2020년식")).toBe(`연락처 ${" ".repeat(13)} 2020년식`);
  });
});

describe("customer text and X4 items (G3, PRD §3 D14)", () => {
  // made-up lots of one 차종·세대 node with AAA clusters: auto names can hold a customer-group name or a hammer band
  const details = (trim: string, km: number): VehicleDetails => ({
    maker: "기아",
    name: { family: "쏘렌토", gen: "신형쏘렌토(MQ4)", trim },
    first_registration: "2021-03",
    year: 2021,
    km,
    color: { raw: "흰색", group4: "CG_WHITE" },
    fuel: { code: "FU_DSL", label: "디젤" },
    cc: 2151,
    transmission: { code: "TR_AT", label: "오토" },
    seats: 7,
    seats_source: "spec",
  });
  const group = (sub: string, clusters: PickGroup["clusters"]): PickGroup => ({
    node_key: "기아|쏘렌토|신형쏘렌토(MQ4)|디젤|A/T",
    node_label: "쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T",
    sub_key: `drive=${sub}&seats=7인승&cc=2.2`,
    sub_label: sub,
    clusters,
    source: "aaa",
  });
  const vehicle = (id: string, price: number) =>
    Vehicle.parse({ vehicle_id: id, lot_key: id, make: "kia", model: "sorento", year: 2021, mileage_km: 52_000, price, fuel: "diesel", auction_house: "K Car", lot_no: "2001", auction_date: "2026-10-12", hammer_price: 31_000_000, start_price: 29_000_000 });
  const vehicles = new Map([vehicle("kcar|R1004|172|B|2001", 30_800_000), vehicle("kcar|R1004|172|B|2002", 27_000_000)].map((v) => [v.vehicle_id, v] as const));
  const picks: MessagePick[] = [
    { vehicle_id: "kcar|R1004|172|B|2001", details: details("시그니처", 52_000), group: group("4WD", [{ id: 11, name: "알마티 VIP 고객군 선호 쏘렌토", customer_label: null }, { id: 12, name: "쏘렌토 낙찰 3,000~3,500만", customer_label: "7인승 가족형" }]) },
    { vehicle_id: "kcar|R1004|172|B|2002", details: details("노블레스", 61_000), group: group("2WD", [{ id: 13, name: "VIP-Almaty 재구매 고객", customer_label: null }]) },
  ];
  const cfg = AgentConfig.parse({});
  const internal = ["알마티 VIP 고객군", "VIP-Almaty", "낙찰 3,000~3,500만", "3,000~3,500", "K Car", "2001", "2002", "R1004", "2026-10-12", "₩3,100만", "₩2,900만"];

  it("never shows a cluster name, the auction house, lot number, date or an internal price in a body or an X4 item", () => {
    for (const language of ["ko", "en"]) {
      for (const inquiry of [{ inquiry_id: "Q9" }, null]) {
        const { subject, body } = renderMessage(inquiry, { name: "Test Buyer", language }, picks, vehicles, cfg, { currency: "USD" });
        for (const x of internal) expect(`${subject}\n${body}`, `${language} ${x}`).not.toContain(x);
        expect(body).toContain("7인승 가족형"); // an owner-set customer label may show
      }
    }
    const items = dispatchItems(groupPicks(picks, vehicles), cfg, { currency: "USD" });
    const msg = DispatchMessage.parse({ dispatch_id: "D1", inquiry_id: "Q9", channel: "whatsapp", recipient_ids: ["C1"], subject: "s", body: "b", items });
    // lot_key is the internal join key of the item (photos, replies), never printed by an adapter
    expect(msg.items.map((i) => i.lot_key)).toEqual(picks.map((p) => p.vehicle_id));
    const json = JSON.stringify(msg.items.map(({ lot_key: _key, ...shown }) => shown));
    for (const x of internal.filter((t) => !/^\d{4}$/.test(t))) expect(json, x).not.toContain(x);
    expect(json).not.toMatch(/auction_house|lot_no|auction_date|hammer|start_price/);
    expect(msg.items.map((i) => [i.group.node_label, i.group.sub_label, i.group.cluster_label, i.currency])).toEqual([
      ["쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T", "4WD", "7인승 가족형", "USD"],
      ["쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T", "2WD", null, "USD"],
    ]);
  });

  it("prints the VIS as 재고번호 on G9's own stock only - never on an auction lot before purchase (Q34)", () => {
    const stock = (id: string, auction_result: Vehicle["auction_result"], vis: string | null) => [id, Vehicle.parse({ ...vehicles.get(id)!, auction_result, vis })] as const;
    const own = new Map([stock("kcar|R1004|172|B|2001", "purchased", "PA000001"), stock("kcar|R1004|172|B|2002", "upcoming", "PA000002")]);
    const ko = renderMessage({ inquiry_id: "Q9" }, { name: "Test Buyer", language: "ko" }, picks, own, cfg).body;
    expect(ko).toMatch(/1\. 기아 쏘렌토 [^\n]* · 7인승 · 재고번호 PA000001 · 7인승 가족형 · 가격 /);
    expect(ko).not.toContain("PA000002");
    const en = renderMessage({ inquiry_id: "Q9" }, { name: "Test Buyer", language: "en" }, picks, own, cfg).body;
    expect(en).toContain("stock no. PA000001");
    expect(en).not.toContain("PA000002");
    expect(dispatchItems(groupPicks(picks, own), cfg).map((i) => i.vis)).toEqual(["PA000001", null]);
    // won at auction: own stock too; passed (유찰) and a car without a VIN show none
    for (const [result, vis, shown] of [["won", "PA000001", true], ["passed", "PA000001", false], ["purchased", null, false]] as const) {
      const one = new Map([stock("kcar|R1004|172|B|2001", result, vis), stock("kcar|R1004|172|B|2002", "upcoming", null)]);
      const body = renderMessage(null, { name: "Test Buyer", language: "ko" }, picks, one, cfg).body;
      expect(body.includes("재고번호"), `${result} ${vis}`).toBe(shown);
      expect(dispatchItems(groupPicks(picks, one), cfg)[0]!.vis).toBe(shown ? vis : null);
    }
  });

  it("prints the 9 details and the offer price per car, grouped under the 차종·세대 and 하위군", () => {
    const { body } = renderMessage({ inquiry_id: "Q9" }, { name: "Test Buyer", language: "ko" }, picks, vehicles, cfg);
    expect(body).toContain(
      "■ 기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T\n  ▸ 4WD\n   1. 기아 쏘렌토 신형쏘렌토(MQ4) 시그니처 · 2021년식(최초등록 2021-03) · 52,000 km · 흰색 · 디젤 · 2,151cc · 자동 · 7인승 · 7인승 가족형 · 가격 ₩3,850만\n  ▸ 2WD\n   2. 기아 쏘렌토 신형쏘렌토(MQ4) 노블레스 · 2021년식(최초등록 2021-03) · 61,000 km",
    );
    const en = renderMessage({ inquiry_id: "Q9" }, { name: "Test Buyer", language: "en" }, picks, vehicles, cfg).body;
    expect(en).toContain("■ Kia Sorento MQ4 · Diesel A/T\n  ▸ 4WD\n   1. Kia Sorento MQ4 · 2021 (first registered 2021-03) · 52,000 km · white · diesel · 2,151 cc · automatic · 7 seats · 7인승 가족형 · price ₩3,850만");
  });

  it("prints a 하위군 line once per label, sends an X4 sub label only when the body prints it, and never two equal English headers", () => {
    // two subgroup keys with one label (a node mixing body categories): one line
    const twin = (id: string, key: string): MessagePick => ({ vehicle_id: id, details: details("시그니처", 52_000), group: { ...group("4WD", []), sub_key: key, sub_label: "9인승" } });
    const mixed = [twin("kcar|R1004|172|B|2001", "seats=9인승"), twin("kcar|R1004|172|B|2002", "drive=&seats=9인승&cc=")];
    const ko = renderMessage({ inquiry_id: "Q9" }, { name: "Test Buyer", language: "ko" }, mixed, vehicles, cfg).body;
    expect(ko.match(/▸ 9인승/g) ?? []).toHaveLength(0); // one 하위군 among the picks: no line at all
    const groups = groupPicks(mixed, vehicles);
    expect(groups[0]!.subs).toHaveLength(1);
    // a 하위군 the body does not print (one subgroup, or 단일) is no X4 label either
    expect(dispatchItems(groups, cfg).map((i) => i.group.sub_label)).toEqual([null, null]);
    expect(dispatchItems(groupPicks(picks, vehicles), cfg).map((i) => i.group.sub_label)).toEqual(["4WD", "2WD"]);
    // two phases of one generation (신형 / 더 뉴카니발, both KA4): the English headers name the facelift
    const carnival = (id: string, gen: string): MessagePick => ({
      vehicle_id: id,
      details: { ...details("노블레스", 40_000), name: { family: "카니발", gen, trim: null } },
      group: { node_key: `기아|카니발|${gen}|디젤|A/T`, node_label: `카니발 › ${gen} · 디젤 A/T`, sub_key: null, sub_label: null, clusters: [], source: "crm-recompute" },
    });
    const two = [carnival("kcar|R1004|172|B|2001", "신형 카니발(KA4)"), carnival("kcar|R1004|172|B|2002", "더 뉴카니발(KA4)")];
    const vans = new Map([...vehicles].map(([id, v]) => [id, { ...v, model: "carnival" }] as const));
    const en = renderMessage({ inquiry_id: "Q9" }, { name: "Test Buyer", language: "en" }, two, vans, cfg).body;
    const headers = en.split("\n").filter((l) => l.startsWith("■ "));
    expect(headers).toEqual(["■ Kia Carnival KA4 · Diesel A/T", "■ Kia Carnival KA4 facelift · Diesel A/T"]);
    // one phase alone keeps the plain code
    expect(renderMessage({ inquiry_id: "Q9" }, { name: "Test Buyer", language: "en" }, two.slice(1), vans, cfg).body).toContain("■ Kia Carnival KA4 · Diesel A/T");
  });
});
