import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { main } from "../src/cli.js";
import { redactForLabeling } from "../src/messages/dataset.js";
import { MessageRepository, migrate, openPglite, type Db } from "../src/storage/index.js";
import { metaJson, textEnvelope } from "./helpers/wa.js";

// synthetic chats only: invented names, +1555010xxxx numbers
const chat = (customer: string, lines: Array<[string, "c" | "g", string]>) =>
  lines.map(([time, who, text]) => `${time} - ${who === "c" ? customer : "G9 Sales"}: ${text}`).join("\n");

const EXPORT = [
  "12/01/2026, 09:14 - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them. Tap to learn more.",
  chat("Test Exporter", [
    ["12/01/2026, 09:15", "c", "Hello, do you have Kia Sorento 2019 diesel?\nbudget 15000 USD"],
    ["12/01/2026, 09:20", "g", "Hi, lot 3 is a good one"],
    ["12/01/2026, 09:21", "c", "<Media omitted>"],
    ["12/01/2026, 09:22", "c", "This is Exporter, my number +1 555 010 0131 or 15550100131, mail test.exporter@example.com"],
    ["12/01/2026, 09:23", "c", "This message was deleted"],
    ["13/01/2026, 10:00", "c", "광고 수신거부"],
  ]),
].join("\n");

let dir: string;
let out: string[];
let spies: MockInstance[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "crm-messages-"));
  out = [];
  spies = [vi.spyOn(console, "log").mockImplementation((s: unknown) => void out.push(String(s))), vi.spyOn(console, "error").mockImplementation((s: unknown) => void out.push(String(s)))];
});
afterEach(() => {
  for (const s of spies) s.mockRestore();
  rmSync(dir, { recursive: true, force: true });
});

const cli = (...args: string[]) => main(["--pglite", join(dir, "db"), ...args], {});
const lastJson = () => JSON.parse(out.at(-1)!) as Record<string, unknown>;
const withDb = async <T>(fn: (db: Db) => Promise<T>): Promise<T> => {
  const db = await openPglite(join(dir, "db"));
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
};
const file = (name: string, text: string) => {
  const p = join(dir, name);
  writeFileSync(p, text);
  return p;
};

describe("crm messages", () => {
  it("imports a chat export once: history only - no inquiry, no window, opt-out kept - and re-imports nothing twice", { timeout: 90_000 }, async () => {
    const f = file("chat.txt", EXPORT);
    expect(await cli("messages", "import-export", "--file", f, "--me", "G9 Sales", "--customer-phone", "+1 555 010 0130")).toBe(0);
    const first = lastJson();
    expect(first).toMatchObject({ customer_created: true, lines: 7, inserted: 5, duplicates: 0, inbound: 4, outbound: 1, skipped_system: 1, skipped_deleted: 1, consents: 1 });
    expect(await cli("messages", "import-export", "--file", f, "--me", "G9 Sales", "--customer-phone", "+15550100130")).toBe(0);
    expect(lastJson()).toMatchObject({ customer_id: first.customer_id, customer_created: false, inserted: 0, duplicates: 5 });

    await withDb(async (db) => {
      const n = async (t: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`)).rows[0]!.n;
      expect([await n("crm_inquiries"), await n("crm_outbox"), await n("crm_wa_contacts")]).toEqual([0, 0, 0]);
      const repo = new MessageRepository(db);
      const log = await repo.listMessages({ customer_id: first.customer_id as string });
      expect(new Set(log.map((m) => `${m.source}/${m.state}/${m.draft}`))).toEqual(new Set(["import/done/false"]));
      expect(log.map((m) => m.direction).sort()).toEqual(["echo", "in", "in", "in", "in"]);
      const ask = log.find((m) => m.text?.startsWith("Hello"))!;
      expect(ask.sent_at).toBe("2026-01-12T00:15:00.000Z");
      expect(ask.labels.map((h) => h.label)).toEqual(["inquiry.stock"]);
      expect(log.find((m) => m.type === "unknown")!.media).toEqual([{ kind: "unknown", filename: null, omitted: true }]);
      expect(await repo.listConsents(first.customer_id as string)).toEqual([expect.objectContaining({ purpose: "marketing", status: "revoked", recorded_by: "chat-import" })]);
      const { rows } = await db.query<{ data: { name: string; phone: string } }>("SELECT data FROM crm_customers");
      expect(rows.map((r) => [r.data.name, r.data.phone])).toEqual([["Test Exporter", "+15550100130"]]);
    });
    // the console got counts and ids only
    expect(out.join("\n")).not.toMatch(/Test Exporter|Sorento|5550100130|example\.com/);

    // a number as the participant's name is the customer's number; nothing to file without --me or a number
    const unsaved = file("unsaved.txt", chat("+1 555-010-0132", [["14/01/2026, 08:00", "c", "Hello"], ["14/01/2026, 08:01", "g", "Hi"]]));
    expect(await cli("messages", "import-export", "--file", unsaved, "--me", "G9 Sales")).toBe(0);
    expect(lastJson()).toMatchObject({ customer_created: true, inserted: 2 });
    expect(await cli("messages", "import-export", "--file", f, "--me", "G9 Sales")).toBe(2);
    expect(out.at(-1)).toMatch(/--customer-phone/);
    expect(await cli("messages", "import-export", "--file", f, "--me", "Someone Else", "--customer-phone", "+15550100130")).toBe(2);
    expect(await cli("messages", "import-export", "--file", f)).toBe(2);
    expect(await cli("messages", "bogus")).toBe(2);
  });

  it("exports unlabelled messages PII-redacted, imports labels with an audit trail and trains a model", { timeout: 90_000 }, async () => {
    expect(await cli("messages", "import-export", "--file", file("chat.txt", EXPORT), "--me", "G9 Sales", "--customer-phone", "+15550100131")).toBe(0);
    const jsonl = join(dir, "label.jsonl");
    expect(await cli("messages", "export-for-labeling", "--out", jsonl)).toBe(0);
    // the omitted-media line has no text to label
    expect(lastJson()).toMatchObject({ written: 3 });
    const text = readFileSync(jsonl, "utf8");
    for (const s of ["15550100131", "555 010 0131", "0131", "@", "example.com", "Exporter"]) expect(text).not.toContain(s);
    const rows = text.trim().split("\n").map((l) => JSON.parse(l) as { id: string; text: string; type: string; direction: string; lang: string | null; suggested: string[] });
    expect(Object.keys(rows[0]!).sort()).toEqual(["direction", "id", "lang", "suggested", "text", "type"]);
    const contactLine = rows.find((r) => r.text.includes("[PHONE]"))!;
    expect(contactLine.text).toBe("This is [NAME], my number [PHONE] or [PHONE], mail [EMAIL]");
    expect(rows.every((r) => r.direction === "in")).toBe(true);

    // labels back from a Claude session: unknown labels and unknown ids change nothing
    const labels = file(
      "labels.jsonl",
      [
        JSON.stringify({ id: rows[0]!.id, labels: ["inquiry.stock", { label: "inquiry.price", topic: "vehicle" }] }),
        JSON.stringify({ id: contactLine.id, labels: ["other.unknown"] }),
        JSON.stringify({ id: rows[1]!.id, labels: ["not.a.label"] }),
        JSON.stringify({ id: "M-0000000000000000", labels: ["other.thanks"] }),
        "not json",
      ].join("\n"),
    );
    expect(await cli("messages", "import-labels", "--file", labels, "--source", "claude-session", "--by", "labelling session 1")).toBe(1);
    expect(lastJson()).toEqual({ lines: 5, applied: 2, unchanged: 0, unknown_id: 1, invalid: 2 });
    expect(await cli("messages", "import-labels", "--file", labels, "--source", "robot")).toBe(2);
    await withDb(async (db) => {
      const repo = new MessageRepository(db);
      const m = (await repo.getMessage(rows[0]!.id))!;
      expect(m.label_source).toBe("claude-session");
      expect(m.labels.map((h) => [h.label, h.source, h.confidence])).toEqual([["inquiry.stock", "claude-session", 1], ["inquiry.price", "claude-session", 1]]);
      expect((await repo.labelLog(m.message_id)).map((e) => [e.actor, e.source, e.old_labels, e.new_labels])).toEqual([
        ["classifier", "rules", null, ["inquiry.stock"]],
        ["labelling session 1", "claude-session", ["inquiry.stock"], ["inquiry.stock", "inquiry.price"]],
      ]);
    });
    // labelled messages are not exported again
    expect(await cli("messages", "export-for-labeling", "--out", jsonl)).toBe(0);
    expect(lastJson()).toMatchObject({ written: 1 });

    // too few labelled messages: no model
    expect(await cli("messages", "train")).toBe(1);
    expect(out.at(-1)).toMatch(/not enough|enough labelled/);

    // three more customers writing Swahili, labelled manually, then a model and --apply
    const sw: Array<[string, string[]]> = [
      ["+15550100141", ["Tafadhali tuma picha za gari", "Bei gani kwa gari hii?", "picha tafadhali"]],
      ["+15550100142", ["Naomba picha za ndani", "Bei ya mwisho ni gani", "tuma picha"]],
      ["+15550100143", ["Tuma picha zaidi tafadhali", "Naomba bei tafadhali", "bei gani"]],
    ];
    for (const [i, [phone, texts]] of sw.entries()) {
      const lines: Array<[string, "c" | "g", string]> = texts.map((t, k) => [`15/01/2026, 0${k}:00`, "c", t]);
      const f = file(`sw${i}.txt`, chat(`Mteja ${i}`, [...lines, ["15/01/2026, 09:00", "g", "Sawa"]]));
      expect(await cli("messages", "import-export", "--file", f, "--me", "G9 Sales", "--customer-phone", phone)).toBe(0);
    }
    expect(await cli("messages", "export-for-labeling", "--out", jsonl)).toBe(0);
    const swRows = readFileSync(jsonl, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { id: string; text: string }).filter((r) => /picha|bei/i.test(r.text));
    expect(swRows).toHaveLength(9);
    const manual = file("manual.jsonl", swRows.map((r) => JSON.stringify({ id: r.id, labels: [/picha/i.test(r.text) ? "file.photo" : "inquiry.price"] })).join("\n"));
    expect(await cli("messages", "import-labels", "--file", manual, "--source", "manual")).toBe(0);
    expect(await cli("messages", "train", "--apply")).toBe(0);
    const trained = lastJson();
    expect(trained).toMatchObject({ version: 1, labels: { "file.photo": 5, "inquiry.price": 5 } });
    expect(JSON.stringify(trained)).not.toMatch(/picha|tafadhali/);
    await withDb(async (db) => {
      const { rows: models } = await db.query<{ version: string; examples: number }>("SELECT version::text AS version, examples FROM crm_classifier_models");
      expect(models).toEqual([{ version: "1", examples: 11 }]);
    });
  });
});

describe("crm wa-worker / wa-webhook", () => {
  it("runs the worker once over the inbox and refuses a sender or a webhook without its secrets", { timeout: 90_000 }, async () => {
    await withDb(async (db) => {
      await migrate(db);
      await new MessageRepository(db).insertInbox(metaJson(textEnvelope({ id: "wamid.CLI1", from: "15550100151", name: "Test Cli", body: "Kia Morning 2018?", at: new Date(Date.now() - 600_000).toISOString() })));
    });
    expect(await main(["--pglite", join(dir, "db"), "wa-worker", "--once"], {})).toBe(0);
    expect(lastJson()).toMatchObject({ inbox_rows: 1, messages: 1, customers_created: 1, inquiries: 1, failed_rows: 0, purged: 0 });
    expect(out.join("\n")).not.toMatch(/15550100151|Test Cli|Morning/);
    expect(await main(["--pglite", join(dir, "db"), "wa-worker", "--once"], { WA_SEND_ENABLED: "true" })).toBe(2);
    expect(out.at(-1)).toMatch(/WA_SEND_ENABLED/);
    expect(await main(["--pglite", join(dir, "db"), "wa-worker", "--interval", "0"], {})).toBe(2);
    expect(await main(["--pglite", join(dir, "db"), "wa-webhook"], { WA_APP_SECRET: "test-app-secret-0001-not-real" })).toBe(2);
    expect(out.at(-1)).toMatch(/WA_WEBHOOK_VERIFY_TOKEN is not set/);
    expect(out.join("\n")).not.toContain("test-app-secret-0001-not-real");
  });
});

describe("labelling redaction", () => {
  it("removes phone shapes, long digit runs, e-mail and the customer's name words; keeps prices and years", () => {
    expect(redactForLabeling("Zelda here: +998 00 000 01 01, 998000000101, zelda@example.com. Kia 2019 for 15,000 USD", ["Zelda Q."])).toBe(
      "[NAME] here: [PHONE], [PHONE], [EMAIL]. Kia 2019 for 15,000 USD",
    );
    // numbers typed with spaced dashes or a bracketed area code (several separators between digits)
    for (const n of ["010 - 0000 - 4567", "(02) 0000-4567", "(415) 555-0134", "+998 (90) 000 - 01 - 01", "010 . 0000 . 4567", "8 (700) 000-00-00"]) {
      expect(redactForLabeling(`my number ${n} ok`), n).toBe("my number [PHONE] ok");
    }
    // years, ranges, prices and line-separated list items stay
    expect(redactForLabeling("Sorento 2019 - 2021, 15 000 000 KRW, 52,000 km")).toBe("Sorento 2019 - 2021, 15 000 000 KRW, 52,000 km");
    expect(redactForLabeling("1) 2019\n2) 2020\n3) 2021")).toBe("1) 2019\n2) 2020\n3) 2021");
  });

  it("finds name words with the endings and prefixes their script attaches, and messenger handles", () => {
    expect(redactForLabeling("안녕하세요 김철수입니다. 쏘렌토 사진 보내주세요", ["김철수"])).toBe("안녕하세요 [NAME]입니다. 쏘렌토 사진 보내주세요");
    expect(redactForLabeling("김철수예요, 연락 주세요", ["김철수"])).toBe("[NAME]예요, 연락 주세요");
    expect(redactForLabeling("Это Иван. Передайте Ивану фото, Марию тоже спросите", ["Иван Петров", "Мария"])).toBe("Это [NAME]. Передайте [NAME] фото, [NAME] тоже спросите");
    expect(redactForLabeling("مرحبا أنا محمد وأخي ومحمد", ["محمد"])).toBe("مرحبا أنا [NAME] وأخي و[NAME]");
    expect(redactForLabeling("Petrov's car", ["Ivan Petrov"])).toBe("[NAME]'s car");
    expect(redactForLabeling("telegram @zelda_q77, insta: zelda.q.cars", [])).toBe("telegram [HANDLE], insta: [HANDLE]");
    // a name word never matches inside another word's start
    expect(redactForLabeling("Ivanhoe Motors, 이김철수", ["Ivan", "김철수"])).toBe("Ivanhoe Motors, 이김철수");
  });
});
