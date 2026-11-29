import { describe, expect, it } from "vitest";
import { normalizeChatName, parseChatExport, phoneFromName } from "../src/whatsapp/chat-export.js";

// synthetic chats only: invented names, +1555010xxxx numbers
const LRM = "\u{200E}";
const NNBSP = "\u{202F}";
const lines = (...l: string[]) => l.join("\n");

describe("WhatsApp chat export - Android", () => {
  const file = lines(
    "12/01/2024, 09:14 - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them. Tap to learn more.",
    "12/01/2024, 09:15 - Aziz T.: Hello, need Porter 2",
    "2019-2020, manual",
    "",
    "budget 9000 USD",
    "13/01/2024, 11:02 - G9 Sales: Hi Aziz, lot 3 is a good one",
    "13/01/2024, 11:05 - Aziz T.: <Media omitted>",
    "14/01/2024, 18:30 - Aziz T.: IMG-20240114-WA0003.jpg (file attached)",
    "TT copy",
    "14/01/2024, 18:31 - Aziz T.: This message was deleted",
    "14/01/2024, 18:32 - Aziz T.: price ok? <This message was edited>",
  );
  const r = parseChatExport(file, { me: "g9 sales" });

  it("reads headers, multi-line messages and direction by --me", () => {
    expect(r.date_order).toBe("dmy");
    expect(r.participants).toEqual(["Aziz T.", "G9 Sales"]);
    expect(r.me).toBe("G9 Sales");
    expect(r.customer).toEqual({ name: "Aziz T.", phone: null });
    expect(r.warnings).toEqual([]);
    expect(r.messages[1]).toEqual({
      line: 2,
      sent_at: "2024-01-12T09:15:00+09:00",
      sender: "Aziz T.",
      direction: "in",
      text: "Hello, need Porter 2\n2019-2020, manual\n\nbudget 9000 USD",
      media: null,
      system: false,
      deleted: false,
      edited: false,
    });
    expect(r.messages[2]).toMatchObject({ line: 6, sender: "G9 Sales", direction: "out" });
  });

  it("marks system lines, media, deleted and edited messages", () => {
    expect(r.messages[0]).toMatchObject({ system: true, sender: null, direction: null });
    expect(r.messages[3]).toMatchObject({ text: "", media: { kind: "unknown", filename: null, omitted: true } });
    expect(r.messages[4]).toMatchObject({ text: "TT copy", media: { kind: "image", filename: "IMG-20240114-WA0003.jpg", omitted: false } });
    expect(r.messages[5]).toMatchObject({ text: "", deleted: true });
    expect(r.messages[6]).toMatchObject({ text: "price ok?", edited: true });
  });

  it("reads 12-hour US exports with the narrow no-break space and an unsaved number as the customer", () => {
    const us = lines(`1/13/24, 3:12${NNBSP}PM - +1 555-010-0001: Do you have Tucson?`, `1/13/24, 12:05${NNBSP}AM - G9: yes`);
    const u = parseChatExport(us, { me: "G9", utcOffset: "-05:00" });
    expect(u.date_order).toBe("mdy");
    expect(u.customer).toEqual({ name: "+1 555-010-0001", phone: "+15550100001" });
    expect(u.messages.map((m) => m.sent_at)).toEqual(["2024-01-13T15:12:00-05:00", "2024-01-13T00:05:00-05:00"]);
  });

  it("reads Russian and Korean exports with their media placeholders", () => {
    const ru = parseChatExport(lines("05.01.2024, 15:12 - Иван П.: Здравствуйте", "05.01.2024, 15:13 - Иван П.: <Без медиафайлов>", "05.01.2024, 15:20 - G9: Добрый день"), { me: "G9" });
    expect(ru.messages.map((m) => [m.sent_at, m.direction, m.text, m.media?.kind ?? null])).toEqual([
      ["2024-01-05T15:12:00+09:00", "in", "Здравствуйте", null],
      ["2024-01-05T15:13:00+09:00", "in", "", "unknown"],
      ["2024-01-05T15:20:00+09:00", "out", "Добрый день", null],
    ]);
    const ko = parseChatExport(lines("2024. 1. 5. 오전 12:05 - 김민수 : 안녕하세요", "2024. 1. 5. 오후 12:30 - 김민수 : <미디어 없음>", "2024. 1. 5. 오후 3:12 - G9 : 네, 확인했습니다"), { me: "G9" });
    expect(ko.date_order).toBe("ymd");
    expect(ko.messages.map((m) => [m.sent_at, m.sender, m.direction, m.text])).toEqual([
      ["2024-01-05T00:05:00+09:00", "김민수", "in", "안녕하세요"],
      ["2024-01-05T12:30:00+09:00", "김민수", "in", ""],
      ["2024-01-05T15:12:00+09:00", "G9", "out", "네, 확인했습니다"],
    ]);
    expect(ko.messages[1]!.media).toEqual({ kind: "unknown", filename: null, omitted: true });
  });

  it("reads the long Korean date, French 'à', Spanish 'p. m.' and Arabic-Indic digits", () => {
    expect(parseChatExport("2024년 1월 5일 오후 3:12, 이름 : 내용", { me: "G9" }).messages[0]).toMatchObject({ sent_at: "2024-01-05T15:12:00+09:00", sender: "이름", text: "내용" });
    expect(parseChatExport("05/01/2024 à 15:12 - Fatima B.: Bonjour", {}).messages[0]).toMatchObject({ sent_at: "2024-01-05T15:12:00+09:00", sender: "Fatima B." });
    expect(parseChatExport("13/1/24, 3:12 p. m. - Carlos R.: Hola", {}).messages[0]).toMatchObject({ sent_at: "2024-01-13T15:12:00+09:00" });
    expect(parseChatExport("١٣/١/٢٠٢٤، ٣:١٢ م - Mohammed A.: مرحبا".replace("،", ","), {}).messages[0]).toMatchObject({ sent_at: "2024-01-13T15:12:00+09:00", text: "مرحبا" });
  });
});

describe("WhatsApp chat export - iOS", () => {
  const file = lines(
    `[05.01.24, 15:12:33] Ivan P.: ${LRM}Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.`,
    `${LRM}[05.01.24, 15:13:01] Ivan P.: Пришлите видео двигателя`,
    `[05.01.24, 15:14:10] G9: ${LRM}<attached: 00000012-PHOTO-2024-01-05-15-14-10.jpg>`,
    `[05.01.24, 15:15:00] Ivan P.: ${LRM}receipt.pdf • ${LRM}1 page ${LRM}<attached: 00000013-receipt.pdf>`,
    `[06.01.24, 09:00:00] Ivan P.: ${LRM}Missed voice call`,
    `[06.01.24, 09:01:00] Ivan P.: Video call tomorrow?`,
    `[06.01.24, 09:02:00] Ivan P.: ${LRM}image omitted`,
    `[06.01.24, 09:03:00] Ivan P.: ${LRM}видео отсутствует`,
  );
  const r = parseChatExport(file, { me: "G9" });

  it("strips direction marks, drops the chat name from system lines and keeps a call event apart from a call question", () => {
    expect(r.messages.map((m) => [m.sender, m.system, m.text])).toEqual([
      [null, true, "Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them."],
      ["Ivan P.", false, "Пришлите видео двигателя"],
      ["G9", false, ""],
      ["Ivan P.", false, ""],
      [null, true, "Missed voice call"],
      ["Ivan P.", false, "Video call tomorrow?"],
      ["Ivan P.", false, ""],
      ["Ivan P.", false, ""],
    ]);
    expect(r.messages[0]!.sent_at).toBe("2024-01-05T15:12:33+09:00");
    expect(r.participants).toEqual(["Ivan P.", "G9"]);
  });

  it("reads attached and omitted media", () => {
    expect(r.messages[2]!.media).toEqual({ kind: "image", filename: "00000012-PHOTO-2024-01-05-15-14-10.jpg", omitted: false });
    expect(r.messages[3]!.media).toEqual({ kind: "document", filename: "00000013-receipt.pdf", omitted: false });
    expect(r.messages[6]!.media).toEqual({ kind: "image", filename: null, omitted: true });
    expect(r.messages[7]!.media).toEqual({ kind: "video", filename: null, omitted: true });
  });

  it("reads 12-hour iOS exports", () => {
    const x = parseChatExport(lines(`[1/5/24, 3:12:33${NNBSP}PM] Kwame O.: Hi`, `[1/5/24, 3:13:00${NNBSP}PM] G9: Hello`), { me: "G9" });
    expect(x.messages.map((m) => m.sent_at)).toEqual(["2024-01-05T15:12:33+09:00", "2024-01-05T15:13:00+09:00"]);
    expect(x.date_order).toBe("mdy"); // no zero padding, 12-hour clock: the US default
    expect(x.warnings).toEqual([{ code: "AMBIGUOUS_DATE_ORDER" }]);
  });
});

describe("WhatsApp chat export - day / month order per file", () => {
  it("a component above 12 decides", () => {
    expect(parseChatExport(lines("05/01/24, 10:00 - A: x", "13/01/24, 10:00 - A: y"), {}).date_order).toBe("dmy");
    expect(parseChatExport(lines("01/05/24, 10:00 - A: x", "01/13/24, 10:00 - A: y"), {}).date_order).toBe("mdy");
  });

  it("otherwise the order whose timestamps run forward", () => {
    const r = parseChatExport(lines("11/04/24, 10:00 - A: one", "12/04/24, 10:00 - A: two", "01/05/24, 10:00 - A: three"), {});
    expect(r.date_order).toBe("dmy");
    expect(r.messages.map((m) => m.sent_at.slice(0, 10))).toEqual(["2024-04-11", "2024-04-12", "2024-05-01"]);
    expect(r.warnings.map((w) => w.code)).not.toContain("AMBIGUOUS_DATE_ORDER");
  });

  it("otherwise dots mean day.month, and the default is day/month with a warning", () => {
    expect(parseChatExport("03.04.24, 10:00 - A: x", {})).toMatchObject({ date_order: "dmy", warnings: [{ code: "AMBIGUOUS_DATE_ORDER" }, { code: "ME_NOT_SET" }] });
    expect(parseChatExport("03/04/2024, 10:00 - A: x", {}).date_order).toBe("dmy");
    expect(parseChatExport("03/04/2024, 10:00 - A: x", { dateOrder: "mdy" }).messages[0]!.sent_at).toBe("2024-03-04T10:00:00+09:00");
    expect(parseChatExport("05/05/2024, 10:00 - A: x", {}).warnings.map((w) => w.code)).toEqual(["ME_NOT_SET"]); // same either way
  });

  it("an impossible header is text of the message above it", () => {
    const r = parseChatExport(lines("05/01/2024, 10:00 - A: plan:", "31/02/2024, 10:00 - meeting"), { me: "A" });
    expect(r.messages).toHaveLength(1);
    expect(r.messages[0]!.text).toBe("plan:\n31/02/2024, 10:00 - meeting");
    expect(r.warnings).toEqual([{ code: "INVALID_TIMESTAMP", count: 1 }]);
  });
});

describe("WhatsApp chat export - participants and warnings", () => {
  it("names compare without marks, '~', case or extra spaces", () => {
    expect(normalizeChatName(`${LRM}~ G9  Sales`)).toBe("g9 sales");
    const r = parseChatExport(lines(`05/01/2024, 10:00 - ~${NNBSP}Aziz T.: hi`, "05/01/2024, 10:01 - G9 Sales: hello"), { me: " g9 sales " });
    expect(r.messages.map((m) => m.direction)).toEqual(["in", "out"]);
  });

  it("phone numbers in names", () => {
    expect(phoneFromName("+1 555-010-0001")).toBe("+15550100001");
    expect(phoneFromName("(555) 010-0002")).toBe("5550100002");
    expect(phoneFromName("Aziz T.")).toBeNull();
    expect(phoneFromName("2024")).toBeNull();
  });

  it("without a matching --me no direction is guessed", () => {
    const r = parseChatExport(lines("13/01/2024, 10:00 - A: x", "13/01/2024, 10:01 - B: y"), { me: "Someone else" });
    expect(r.messages.map((m) => m.direction)).toEqual([null, null]);
    expect(r.me).toBeNull();
    expect(r.warnings.map((w) => w.code)).toEqual(["ME_NOT_FOUND", "GROUP_CHAT"]);
    expect(r.customer).toBeNull();
  });

  it("a group chat has no single customer", () => {
    const r = parseChatExport(lines("13/01/2024, 10:00 - A: x", "13/01/2024, 10:01 - B: y", "13/01/2024, 10:02 - G9: z"), { me: "G9" });
    expect(r.customer).toBeNull();
    expect(r.warnings).toEqual([{ code: "GROUP_CHAT", count: 2 }]);
  });

  it("skips a preamble, a BOM and CRLF; reports an empty file", () => {
    const r = parseChatExport("\u{FEFF}exported by someone\r\n13/01/2024, 10:00 - A: x\r\nsecond line\r\n", { me: "A" });
    expect(r.messages.map((m) => m.text)).toEqual(["x\nsecond line"]);
    expect(r.warnings).toEqual([{ code: "PREAMBLE_SKIPPED", count: 1 }]);
    expect(parseChatExport("", { me: "A" }).warnings.map((w) => w.code)).toEqual(["NO_MESSAGES", "ME_NOT_FOUND"]);
  });

  it("warnings never carry message text", () => {
    const r = parseChatExport(lines("secret preamble +15550100009", "05/01/2024, 10:00 - A: x", "31/02/2024, 10:00 - hidden"), { me: "nobody" });
    expect(JSON.stringify(r.warnings)).not.toMatch(/secret|hidden|555/u);
  });

  it("refuses an invalid UTC offset", () => {
    expect(() => parseChatExport("05/01/2024, 10:00 - A: x", { utcOffset: "KST" })).toThrow(/invalid UTC offset/);
    expect(parseChatExport("05/01/2024, 10:00 - A: x", { utcOffset: "Z" }).messages[0]!.sent_at).toBe("2024-01-05T10:00:00+00:00");
  });
});
