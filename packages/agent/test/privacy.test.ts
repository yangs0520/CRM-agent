import { describe, expect, it } from "vitest";
import { blankPii, redactPii } from "../src/privacy.js";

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

  it("leaves e-mail to the e-mail rule, labelled numbers to the phone rule, and ordinary words alone", () => {
    expect(redact("mail zelda@example.com")).toBe("mail [EMAIL]");
    expect(redact("PHONE: +971 50 123 4567, Telegram 79161234567")).toBe("PHONE: [PHONE], Telegram: [PHONE]");
    for (const t of ["telegram is fine for me", "Grandeur IG 2018, TG lux.2010", "price @ 15000 USD", "@ 2500만원", "Instagram photos please"]) expect(redactPii(t), t).toEqual({ text: t, counts: {} });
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
