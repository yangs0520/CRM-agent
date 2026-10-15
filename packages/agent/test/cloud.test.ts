/**
 * The bucket bridge (cloud/bridge.ts) against a local GCS mock and PGlite: the state files the Apps Script reads
 * (shape, redaction), the requests it writes (approve / reject / relabel / state and every refusal), change-only
 * uploads, the metadata token cache and the `crm cloud-sync` command; and a Telegram customer (kit 0.9.0, receive
 * only) on every screen: the exported fields, the names masked, the draft and approval refusals, the admin screen.
 * Synthetic data only.
 */
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { AaaNormBackend } from "../src/cloud/aaa-norm.js";
import { buildCloudState, checkRequest, CloudBridge, internalPrice, parseApprovers, passLine, STATE_FILES, TESTS_PREFIX, type CloudApprovals, type CloudDone, type CloudMessages, type CloudSummary } from "../src/cloud/bridge.js";
import type { CloudCustomers } from "../src/cloud/customers.js";
import { InquiryExporter, type CloudInquiries, type CloudTestFile } from "../src/cloud/inquiries.js";
import { GcsClient, GcsError, metadataTokenProvider } from "../src/cloud/gcs.js";
import { MqBackend } from "../src/cloud/mq-backend.js";
import { AmqpSearchClient } from "../src/mq/client.js";
import { ReleaseAwareEmbedder, ReleaseTracker } from "../src/mq/release.js";
import { RoundTracker } from "../src/mq/rounds.js";
import { AgentConfig, Customer, SearchRequest, SearchResponse, type LotPrice } from "@crm/contracts";
import { FakeBroker } from "./helpers/fake-amqp.js";
import { startAdminServer } from "../src/admin/server.js";
import { customerAliases } from "../src/messages/aliases.js";
import { hitsFromExtraction, type ClaudeMessageLabeler } from "../src/messages/claude.js";
import { CrmRepository, DealRepository, MessageRepository, SettingsStore, type Db } from "../src/storage/index.js";
import { DispatchApprovals } from "../src/v6/approvals.js";
import { channelDecision } from "../src/v6/channels.js";
import { KIT_VERSION } from "../src/version.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { AAA_LIVE_DATE, putAaaDay, seedCloud, seedTelegram, seedTelegramSenders, SEED_EMAIL, SEED_KEY, SEED_PHONE, SEED_TG } from "./helpers/cloud-seed.js";
import { tgExternalId } from "../src/storage/telegram.js";
import { startGcsMock, type GcsMock } from "./helpers/gcs-mock.js";

const NOW = new Date("2026-10-11T03:00:00.000Z"); // 12:00 KST
const APPROVER = "owner@example.com";
const PHONE = SEED_PHONE;
const EMAIL = SEED_EMAIL;
const KEY = SEED_KEY;

let db: Db;
let gcs: GcsMock;

beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
  gcs = await startGcsMock();
});
afterEach(async () => gcs.close());
afterAll(async () => db?.close());

const client = (m: GcsMock = gcs) => new GcsClient({ bucket: m.bucket, apiBase: m.base, tokens: metadataTokenProvider({ url: m.tokenUrl }), retryDelaysMs: [1, 1] });
const bridge = (opts: { approvers?: string[]; now?: () => Date; heartbeatSeconds?: number; log?: (l: string) => void } = {}) =>
  new CloudBridge(db, { store: client(), approvers: opts.approvers ?? [APPROVER], now: opts.now ?? (() => NOW), heartbeatSeconds: opts.heartbeatSeconds ?? 0, log: opts.log ?? (() => {}) });

/** One customer with a message carrying a phone and an e-mail, an outgoing reply, one pending dispatch with its search and lot. */
const seed = () => seedCloud(db);

const request = (id: string, body: Record<string, unknown>) => gcs.put(`requests/${id}.json`, { schema_version: 1, id, actor: APPROVER, at: NOW.toISOString(), gs_version: "crm-0.4.0", ...body });
const done = (id: string) => gcs.json(`requests/${id}.done.json`) as { ok: boolean; error?: string; id: string } | null;

describe("state export", () => {
  it("builds the three state files: shape, counts, internal rows, and no personal data beyond the last four digits", async () => {
    const { inbound } = await seed();
    const state = await buildCloudState(db, { now: () => NOW });
    expect(state.summary).toEqual({
      schema_version: 1, generated_at: NOW.toISOString(), kit_version: KIT_VERSION,
      counts: { pending_approvals: 1, messages_today: 1, unprocessed: 2, by_category: { inquiry: 1, demand_file: 0, demand_document: 0, transfer_fund: 0, other: 0 }, inquiries_today: 1, tests: 0, deals_active: 0 },
    });
    expect(state.messages.days).toBe(14);
    // unprocessed counts every open customer message; the log holds the last 14 days, newest first
    expect(state.messages.messages.map((m) => m.direction)).toEqual(["out", "in"]);
    const m = state.messages.messages.find((x) => x.message_id === inbound)!;
    expect(m).toMatchObject({ at: "2026-10-11T01:00:00.000Z", direction: "in", source: "live", kind: "text", state: "open", customer: { customer_id: "C1", name: "Test Aziz", phone_last4: "4567", country: "UZ", lang: "ru" } });
    expect(m.labels).toEqual([{ label: "inquiry.stock", source: "rules", confidence: 0.9 }]);
    expect(m.text_redacted).toContain("[PHONE]");
    expect(m.text_redacted).toContain("[EMAIL]");
    expect(m.text_redacted).toContain("[NAME]"); // the customer's own name
    const p = state.approvals.pending[0]!;
    expect(p).toMatchObject({ dispatch_id: "D1", kind: "offer", subject: "[문의 Q1] 1대", currency: "KRW", recipients: 1, customer: { customer_id: "C1", name: "Test Aziz", phone_last4: "4567", lang: "ru", channel: "whatsapp" } });
    expect(p.body).toBe("Dear Test Aziz,\n1. Kia Sorento 2021 · 52,000 km · ₩3,850만"); // exactly what would be sent
    expect(p.inquiry_text_redacted).toBe("Sorento 2021 please, call me [PHONE] or [EMAIL]");
    expect(p.notes).toEqual(["검색 방식: 차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준"]);
    expect(p.items).toEqual([
      {
        no: 1, group: "기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T › 4WD", group_title: "기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T", sub_label: "4WD", clusters: ["내부 군 A"],
        details: "기아 쏘렌토 신형쏘렌토(MQ4) 시그니처 · 2021년식(최초등록 2021-03) · 52,000 km · 흰색 · 디젤 · 2,151cc · 자동 · 7인승",
        vis: "NA123456", offer_price: 38_500_000, currency: "KRW", internal_price: 30_800_000, internal_price_basis: "예측 낙찰가",
        house: "K Car · 1004회 · 2001", auction_date: "2026-10-12", judgment: "무사고", checks: ["seats 7"], unknown: ["미확인: 옵션 썬루프"],
      },
    ]);
    expect(state.approvals.recent_decided).toEqual([]);
    // the whole export: no full number, no e-mail, no original sentence with them
    const all = JSON.stringify(state);
    for (const s of [PHONE, PHONE.slice(1), EMAIL, "call me +998"]) expect(all, s).not.toContain(s);
  });

  it("masks numbers typed with spaced dashes or a bracketed area code in messages and inquiries", async () => {
    await seed();
    const crm = new CrmRepository(db);
    const typed = ["010 - 0000 - 4567", "(02) 0000-4567", "(415) 555-0134", "+998 (90) 000 - 45 - 67"];
    const text = `my number ${typed[0]} or ${typed[1]}, office ${typed[2]}, uz ${typed[3]}`;
    await new MessageRepository(db).insertMessage({ channel: "whatsapp", external_id: "wamid.T9", direction: "in", source: "live", customer_id: "C1", type: "text", sent_at: "2026-10-11T02:00:00Z", text });
    await crm.upsertInquiry({ inquiry_id: "Q1", customer_id: "C1", created_at: "2026-10-11T01:00:00Z", text, source: "whatsapp" });
    const state = await buildCloudState(db, { now: () => NOW });
    const m = state.messages.messages.find((x) => x.text_redacted?.startsWith("my number"))!;
    expect(m.text_redacted).toBe("my number [PHONE] or [PHONE], office [PHONE], uz [PHONE]");
    expect(state.approvals.pending[0]!.inquiry_text_redacted).toBe("my number [PHONE] or [PHONE], office [PHONE], uz [PHONE]");
    const all = JSON.stringify(state);
    for (const n of typed) {
      expect(all, n).not.toContain(n);
      expect(all, n).not.toContain(n.replace(/\D/g, "").slice(-8));
    }
  });

  it("prices the internal column by the lot's auction result", () => {
    const base = { vehicle_id: "x", make: "kia", model: "k5", year: 2020, mileage_km: 1, price: 10, currency: "KRW", start_price: 1, hammer_price: 20, reserve_price: 30, transaction_price: 40 } as const;
    const v = (auction_result: string) => ({ ...base, auction_result }) as never;
    expect(internalPrice(v("upcoming"))).toEqual({ price: 10, basis: "예측 낙찰가" });
    expect(internalPrice(v("passed"))).toEqual({ price: 30, basis: "희망가 (유찰)" });
    expect(internalPrice(v("won"))).toEqual({ price: 20, basis: "낙찰가 (자사 낙찰)" });
    expect(internalPrice(v("purchased"))).toEqual({ price: 40, basis: "매입가" });
    expect(internalPrice(v("sold_other"))).toEqual({ price: null, basis: null });
    expect(internalPrice(null)).toEqual({ price: null, basis: null });
  });
});

describe("bridge passes", () => {
  it("uploads the state files, then only what changed", async () => {
    const { inbound } = await seed();
    const b = bridge();
    const first = await b.runOnce();
    expect(first).toMatchObject({ requests: 0, uploaded: ["approvals", "messages", "inquiries", "customers", "summary"], pending_approvals: 1, messages: 2, inquiries: 1, customers: 1, deals: 0 });
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts.pending_approvals).toBe(1);
    expect((gcs.json(STATE_FILES.messages) as CloudMessages).messages).toHaveLength(2);
    expect((gcs.json(STATE_FILES.approvals) as CloudApprovals).pending).toHaveLength(1);
    expect(gcs.objects.get(STATE_FILES.summary)!.contentType).toContain("application/json");
    // nothing changed (a later time only changes generated_at): nothing written
    const later = bridge({ now: () => new Date(NOW.getTime() + 60_000) });
    expect((await later.runOnce()).uploaded).toEqual([]); // a new process compares with the bucket
    expect((await b.runOnce()).uploaded).toEqual([]);
    expect([gcs.writes(STATE_FILES.summary), gcs.writes(STATE_FILES.messages), gcs.writes(STATE_FILES.approvals), gcs.writes(STATE_FILES.inquiries), gcs.writes(STATE_FILES.customers)]).toEqual([1, 1, 1, 1, 1]);
    // a state change: messages, customers (open count) and summary (unprocessed count) change, approvals not
    await new MessageRepository(db).setState(inbound, { state: "doing", by: "kim" });
    expect((await b.runOnce()).uploaded).toEqual(["messages", "customers", "summary"]);
    expect(passLine(await b.runOnce())).toBe("cloud-sync requests=0 ok=0 rejected=0 deferred=0 uploaded=- pending_approvals=1 messages=2 inquiries=1 customers=1 deals=0 auto_moves=0");
  });

  it("rewrites summary.json on the heartbeat even when unchanged", async () => {
    await seed();
    let t = NOW.getTime();
    const b = bridge({ now: () => new Date(t), heartbeatSeconds: 600 });
    await b.runOnce();
    t += 300_000;
    expect((await b.runOnce()).uploaded).toEqual([]);
    t += 300_000;
    expect((await b.runOnce()).uploaded).toEqual(["summary"]);
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).generated_at).toBe(new Date(t).toISOString());
  });
});

describe("requests", () => {
  it("approves and rejects dispatches through the admin path: outbox message, decided_by apps-script:<account>", async () => {
    await seed();
    const crm = new CrmRepository(db);
    await crm.recordDispatch({ dispatch_id: "D2", inquiry_id: "Q1", channel: "whatsapp", created_at: "2026-10-11T01:20:00Z", subject: "s", body: "b", recipient_ids: ["C1"], lot_keys: [KEY], currency: "KRW" });
    request("reqApprove01", { kind: "DISPATCH_APPROVE", dispatch_id: "D1", note: "  ok  " });
    request("reqReject001", { kind: "DISPATCH_REJECT", dispatch_id: "D2" });
    const r = await bridge().runOnce();
    expect(r).toMatchObject({ requests: 2, ok: 2, rejected: 0, pending_approvals: 0 });
    expect(done("reqApprove01")).toEqual({ schema_version: 1, id: "reqApprove01", ok: true, at: NOW.toISOString() });
    expect(done("reqReject001")?.ok).toBe(true);
    const rows = await crm.listDispatches();
    expect(rows.map((d) => [d.dispatch_id, d.status, d.decided_by, d.decision_note])).toEqual([
      ["D1", "approved", `apps-script:${APPROVER}`, "ok"],
      ["D2", "rejected", `apps-script:${APPROVER}`, null],
    ]);
    const outbox = await db.query<{ payload: unknown; routing_key: string }>("SELECT payload, routing_key FROM crm_outbox");
    expect(outbox.rows).toEqual([{ payload: { dispatch_id: "D1" }, routing_key: "dispatch.whatsapp" }]);
    const approvals = gcs.json(STATE_FILES.approvals) as CloudApprovals;
    expect(approvals.pending).toEqual([]);
    expect(approvals.recent_decided.map((d) => [d.dispatch_id, d.status, d.decided_by])).toEqual([
      ["D1", "approved", `apps-script:${APPROVER}`],
      ["D2", "rejected", `apps-script:${APPROVER}`],
    ]);
    // deciding again is refused; the same decision whose answer was lost is answered ok
    request("reqAgain0001", { kind: "DISPATCH_REJECT", dispatch_id: "D1" });
    request("reqSame00001", { kind: "DISPATCH_APPROVE", dispatch_id: "D1" });
    request("reqNone00001", { kind: "DISPATCH_APPROVE", dispatch_id: "D-missing" });
    await bridge().runOnce();
    expect(done("reqAgain0001")).toMatchObject({ ok: false, error: "이미 승인한 발송입니다" });
    expect(done("reqSame00001")?.ok).toBe(true);
    expect(done("reqNone00001")).toMatchObject({ ok: false, error: "발송이 없습니다" });
    expect((await db.query("SELECT 1 FROM crm_outbox")).rows).toHaveLength(1);
  });

  it("refuses an approval after the recipient withdrew consent", async () => {
    await seed();
    await new MessageRepository(db).addConsent({ customer_id: "C1", channel: "whatsapp", purpose: "all", status: "revoked", method: "test", evidence: null, recorded_by: "test", at: "2026-10-11T02:00:00Z" });
    request("reqConsent01", { kind: "DISPATCH_APPROVE", dispatch_id: "D1" });
    await bridge().runOnce();
    expect(done("reqConsent01")).toMatchObject({ ok: false, error: expect.stringContaining("수신을 거부") });
    expect((await new CrmRepository(db).listDispatches())[0]!.status).toBe("pending_approval");
  });

  it("relabels a customer message (file objects kept, opt-out recorded) and sets states, audited as apps-script:<account>", async () => {
    const { inbound, outbound } = await seed();
    const messages = new MessageRepository(db);
    await messages.setLabels(inbound, [{ label: "file.photo", confidence: 0.8, source: "rules", evidence: [], objects: ["engine"] }], { source: "rules", actor: "rules" });
    request("reqLabel0001", { kind: "MESSAGE_RELABEL", message_id: inbound, labels: ["file.photo", "inquiry.price", "other.opt_out"], state: "doing", note: "from phone" });
    request("reqState0001", { kind: "MESSAGE_STATE", message_id: outbound, state: "done" });
    const r = await bridge().runOnce();
    expect(r).toMatchObject({ requests: 2, ok: 2 });
    const m = (await messages.getMessage(inbound))!;
    expect(m.labels.map((h) => [h.label, h.source, h.objects ?? null])).toEqual([
      ["file.photo", "manual", ["engine"]],
      ["inquiry.price", "manual", null],
      ["other.opt_out", "manual", null],
    ]);
    expect([m.state, m.assignee, m.label_source]).toEqual(["doing", `apps-script:${APPROVER}`, "manual"]);
    expect((await messages.labelLog(inbound)).at(-1)).toMatchObject({ actor: `apps-script:${APPROVER}`, source: "manual", new_state: "doing", note: "from phone" });
    expect((await messages.listConsents("C1")).map((c) => [c.status, c.method, c.recorded_by])).toEqual([["revoked", "staff_relabel", `apps-script:${APPROVER}`]]);
    expect((await messages.getMessage(outbound))!.state).toBe("done");
    // the exported log follows
    const exported = gcs.json(STATE_FILES.messages) as CloudMessages;
    expect(exported.messages.find((x) => x.message_id === inbound)!.labels.map((l) => l.label)).toEqual(["file.photo", "inquiry.price", "other.opt_out"]);
    // refusals of the domain checks
    request("reqLabelOut1", { kind: "MESSAGE_RELABEL", message_id: outbound, labels: ["inquiry.stock"] });
    request("reqLabelUnk1", { kind: "MESSAGE_RELABEL", message_id: inbound, labels: ["other.unknown", "inquiry.stock"] });
    request("reqLabelMis1", { kind: "MESSAGE_STATE", message_id: "M-missing", state: "done" });
    await bridge().runOnce();
    expect(done("reqLabelOut1")).toMatchObject({ ok: false, error: "고객 메시지만 분류합니다" });
    expect(done("reqLabelUnk1")).toMatchObject({ ok: false, error: "미분류는 다른 분류와 함께 고를 수 없습니다" });
    expect(done("reqLabelMis1")).toMatchObject({ ok: false, error: "메시지가 없습니다" });
  });

  it("refuses unknown accounts, bad kinds, bad ids, oversized files and broken JSON, and answers each id once", async () => {
    const { inbound } = await seed();
    request("reqActor0001", { kind: "DISPATCH_APPROVE", dispatch_id: "D1", actor: "someone@example.com" });
    request("reqKind00001", { kind: "DISPATCH_SEND", dispatch_id: "D1" });
    request("reqMismatch1", { kind: "DISPATCH_APPROVE", dispatch_id: "D1", id: "otherId0001" });
    request("bad", { kind: "DISPATCH_APPROVE", dispatch_id: "D1" });
    request("reqBig000001", { kind: "MESSAGE_STATE", message_id: inbound, state: "done", note: "x".repeat(17 * 1024) });
    gcs.put("requests/reqJson00001.json", "{not json");
    request("reqLabels001", { kind: "MESSAGE_RELABEL", message_id: inbound, labels: ["inquiry.stock", "<script>"] });
    request("reqVersion01", { kind: "MESSAGE_STATE", message_id: inbound, state: "done", schema_version: 2 });
    gcs.put("requests/sub/reqNested01.json", { schema_version: 1 });
    const r = await bridge().runOnce();
    expect(r).toMatchObject({ requests: 8, ok: 0, rejected: 8, pending_approvals: 1 });
    expect(done("reqActor0001")?.error).toBe("승인 권한이 없는 계정입니다");
    expect(done("reqKind00001")?.error).toBe("알 수 없는 요청 종류입니다");
    expect(done("reqMismatch1")?.error).toBe("요청 번호가 잘못되었습니다");
    expect(done("bad")?.error).toBe("요청 번호가 잘못되었습니다");
    expect(done("reqBig000001")?.error).toBe("요청 파일이 너무 큽니다");
    expect(done("reqJson00001")?.error).toBe("요청 형식이 잘못되었습니다");
    expect(done("reqLabels001")?.error).toBe("알 수 없는 분류가 있습니다");
    expect(done("reqVersion01")?.error).toBe("요청 형식 버전이 맞지 않습니다");
    expect(gcs.objects.has("requests/sub/reqNested01.done.json")).toBe(false);
    expect((await new MessageRepository(db).getMessage(inbound))!.state).toBe("open");
    expect((await new CrmRepository(db).listDispatches())[0]!.status).toBe("pending_approval");
    // a repeated id is not processed again, even when its file is rewritten with an allowed actor
    request("reqActor0001", { kind: "DISPATCH_APPROVE", dispatch_id: "D1" });
    expect((await bridge().runOnce()).requests).toBe(0);
    expect((await new CrmRepository(db).listDispatches())[0]!.status).toBe("pending_approval");
    expect(done("reqActor0001")?.error).toBe("승인 권한이 없는 계정입니다");
    // accounts match case-insensitively; nobody is an approver when the list is empty
    request("reqCase00001", { kind: "MESSAGE_STATE", message_id: inbound, state: "doing", actor: "Owner@Example.COM" });
    request("reqEmpty0001", { kind: "MESSAGE_STATE", message_id: inbound, state: "done" });
    await bridge({ approvers: parseApprovers(" OWNER@example.com , ") }).runOnce();
    expect(done("reqCase00001")?.ok).toBe(true);
    expect(done("reqEmpty0001")?.ok).toBe(true);
    request("reqNobody001", { kind: "MESSAGE_STATE", message_id: inbound, state: "open" });
    await bridge({ approvers: parseApprovers("") }).runOnce();
    expect(done("reqNobody001")?.error).toBe("승인 권한이 없는 계정입니다");
  });

  it("handles requests oldest first and retries an unexpected failure before answering it", async () => {
    const { inbound } = await seed();
    gcs.put("requests/reqSecond001.json", { schema_version: 1, id: "reqSecond001", kind: "MESSAGE_STATE", message_id: inbound, state: "done", actor: APPROVER }, "2026-10-11T02:00:02Z");
    gcs.put("requests/reqFirst0001.json", { schema_version: 1, id: "reqFirst0001", kind: "MESSAGE_STATE", message_id: inbound, state: "doing", actor: APPROVER }, "2026-10-11T02:00:01Z");
    await bridge().runOnce();
    const log = await new MessageRepository(db).labelLog(inbound);
    expect(log.filter((e) => e.source === "state").map((e) => e.new_state)).toEqual(["doing", "done"]);
    // a database failure: deferred twice, then answered
    const lines: string[] = [];
    const broken = new CloudBridge({ ...db, transaction: async () => { throw new TypeError("db down"); } } as Db, { store: client(), approvers: [APPROVER], now: () => NOW, log: (l) => lines.push(l) });
    request("reqBroken001", { kind: "MESSAGE_STATE", message_id: inbound, state: "open" });
    expect((await broken.runOnce()).deferred).toBe(1);
    expect((await broken.runOnce()).deferred).toBe(1);
    expect(done("reqBroken001")).toBeNull();
    expect((await broken.runOnce()).rejected).toBe(1);
    expect(done("reqBroken001")?.error).toBe("처리하지 못했습니다 — VM 로그를 확인하세요");
    expect(lines).toEqual(["cloud-sync request reqBroken001 error=TypeError attempt=1", "cloud-sync request reqBroken001 error=TypeError attempt=2", "cloud-sync request reqBroken001 error=TypeError attempt=3"]);
  });

  it("two passes at once apply each request once; an answer whose upload failed is written again, never applied again", async () => {
    const { inbound } = await seed();
    const messages = new MessageRepository(db);
    request("reqRace00001", { kind: "MESSAGE_STATE", message_id: inbound, state: "doing" });
    request("reqRace00002", { kind: "DISPATCH_APPROVE", dispatch_id: "D1" });
    // the service and `g9crm sync` at the same moment
    const [a, b] = await Promise.all([bridge().runOnce(), bridge().runOnce()]);
    expect(a.requests + b.requests).toBe(2);
    expect(a.ok + b.ok).toBe(2);
    expect((await messages.labelLog(inbound)).filter((e) => e.source === "state")).toHaveLength(1);
    expect((await db.query("SELECT 1 FROM crm_outbox")).rows).toHaveLength(1);
    expect([done("reqRace00001")?.ok, done("reqRace00002")?.ok]).toEqual([true, true]);

    // the change commits, then writing the answer fails; staff change the message on the admin screen meanwhile
    request("reqReplay001", { kind: "MESSAGE_STATE", message_id: inbound, state: "open", note: "from phone" });
    const real = client();
    let failDone = true;
    const flaky = {
      list: real.list.bind(real),
      getText: real.getText.bind(real),
      delete: real.delete.bind(real),
      putJson: async (name: string, value: unknown, opts?: { ifGenerationMatch?: number | string }) => {
        if (failDone && name.endsWith(".done.json")) throw new GcsError(`GCS put ${name}: HTTP 503`, 503);
        return real.putJson(name, value, opts);
      },
    };
    const lines: string[] = [];
    const first = new CloudBridge(db, { store: flaky, approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: (l) => lines.push(l) });
    await expect(first.runOnce()).rejects.toMatchObject({ name: "GcsError", status: 503 });
    expect((await messages.getMessage(inbound))!.state).toBe("open");
    await messages.setState(inbound, { state: "done", by: "kim" });
    failDone = false;
    const r = await first.runOnce();
    expect(r).toMatchObject({ requests: 1, ok: 1 });
    expect(done("reqReplay001")?.ok).toBe(true);
    expect((await messages.getMessage(inbound))!.state).toBe("done"); // the newer change stays
    expect((await messages.labelLog(inbound)).filter((e) => e.actor === `apps-script:${APPROVER}` && e.source === "state")).toHaveLength(2);
    // another process (a restarted service) answers it the same way
    gcs.objects.delete("requests/reqReplay001.done.json");
    expect(await bridge().runOnce()).toMatchObject({ requests: 1, ok: 1 });
    expect((await messages.getMessage(inbound))!.state).toBe("done");
    expect(lines).toEqual([]);
  });

  it("a claim left by a pass that died is taken over after 10 minutes, not before", async () => {
    const { inbound } = await seed();
    await db.query("INSERT INTO crm_cloud_requests (request_id, claimed_by, claimed_at) VALUES ('reqDead00001', 'cloud-sync:1:dead', $1)", [new Date(NOW.getTime() - 5 * 60_000).toISOString()]);
    request("reqDead00001", { kind: "MESSAGE_STATE", message_id: inbound, state: "doing" });
    expect(await bridge().runOnce()).toMatchObject({ requests: 0, deferred: 1 });
    expect(done("reqDead00001")).toBeNull();
    expect(await bridge({ now: () => new Date(NOW.getTime() + 6 * 60_000) }).runOnce()).toMatchObject({ requests: 1, ok: 1 });
    expect((await new MessageRepository(db).getMessage(inbound))!.state).toBe("doing");
  });

  it("keeps a whole note (up to 200 characters, as the domain stores it) and refuses a longer one", async () => {
    const { inbound } = await seed();
    request("reqNote00001", { kind: "DISPATCH_APPROVE", dispatch_id: "D1", note: "가".repeat(200) });
    request("reqNote00002", { kind: "MESSAGE_STATE", message_id: inbound, state: "doing", note: "x".repeat(450) });
    await bridge().runOnce();
    expect(done("reqNote00001")?.ok).toBe(true);
    expect((await new CrmRepository(db).listDispatches())[0]!.decision_note).toBe("가".repeat(200));
    expect(done("reqNote00002")).toMatchObject({ ok: false, error: "메모는 200자까지입니다" });
    expect((await new MessageRepository(db).getMessage(inbound))!.state).toBe("open");
  });

  it("checks requests like the Apps Script writes them", () => {
    const ok = { schema_version: 1, id: "abcdefgh", kind: "MESSAGE_STATE", message_id: "M-1", state: "done", actor: APPROVER };
    expect(checkRequest(ok, "abcdefgh", [APPROVER])).toEqual({ ok: true, request: { schema_version: 1, id: "abcdefgh", kind: "MESSAGE_STATE", message_id: "M-1", state: "done", actor: APPROVER } });
    expect(checkRequest({ ...ok, note: "x".repeat(201) }, "abcdefgh", [APPROVER])).toEqual({ ok: false, error: "메모는 200자까지입니다" });
    expect(checkRequest({ ...ok, note: "x".repeat(200) }, "abcdefgh", [APPROVER])).toMatchObject({ ok: true, request: { note: "x".repeat(200) } });
    expect(checkRequest({ ...ok, state: "closed" }, "abcdefgh", [APPROVER])).toEqual({ ok: false, error: "처리 상태를 고르세요" });
    expect(checkRequest({ ...ok, kind: "DISPATCH_APPROVE" }, "abcdefgh", [APPROVER])).toEqual({ ok: false, error: "발송 번호가 없습니다" });
    expect(checkRequest({ ...ok, message_id: "" }, "abcdefgh", [APPROVER])).toEqual({ ok: false, error: "메시지 번호가 없습니다" });
    expect(checkRequest([], "abcdefgh", [APPROVER])).toEqual({ ok: false, error: "요청 형식이 잘못되었습니다" });
    expect(checkRequest({ ...ok, id: "a".repeat(65) }, "a".repeat(65), [APPROVER])).toEqual({ ok: false, error: "요청 번호가 잘못되었습니다" });
  });
});

describe("문의·검색: inquiries.json and INQUIRY_TEST", () => {
  // the synthetic AAA day is published as tomorrow (AAA_LIVE_DATE): a live search judges its lots at NOW (출품 창, §3 D19)
  const AAA_DATE = AAA_LIVE_DATE;
  let aaaGcs: GcsMock;
  beforeEach(async () => {
    aaaGcs = await startGcsMock("g9-aaa-data-test");
    putAaaDay(aaaGcs, AAA_DATE);
    // never opened: a collector file, a nested copy, a file outside norm/
    aaaGcs.put("norm/sub/dashboard_2026-10-07.json", { date: "2026-10-07" });
    aaaGcs.put("출품리스트_2026-10-06.json", { plate: "00가0000" });
    aaaGcs.put("archive/2026/2026-10-06.jsonl.gz", "x");
  });
  afterEach(async () => aaaGcs.close());

  const aaaBackend = (now: () => Date = () => NOW) => new AaaNormBackend({ bucket: aaaGcs.bucket, store: client(aaaGcs), now });
  const withAaa = (aaa: AaaNormBackend | null = aaaBackend(), opts: { now?: () => Date; testTimeoutMs?: number } = {}) =>
    new CloudBridge(db, { store: client(), approvers: [APPROVER], now: opts.now ?? (() => NOW), heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa, log: () => {} }), ...(opts.testTimeoutMs ? { testTimeoutMs: opts.testTimeoutMs } : {}) });
  const testFile = (id: string) => gcs.json(`${TESTS_PREFIX}${id}.json`) as CloudTestFile | null;
  const inquiries = () => gcs.json(STATE_FILES.inquiries) as CloudInquiries;
  const crmRows = async () => {
    const n = async (t: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`)).rows[0]!.n;
    return { inquiries: await n("crm_inquiries"), searches: await n("crm_searches"), dispatches: await n("crm_dispatches"), outbox: await n("crm_outbox"), customers: await n("crm_customers"), lots: await n("crm_lots") };
  };
  const TEXT = `쏘렌토 디젤 2020년식 이상 예산 4000만원 연락 010-1234-5678 test.buyer@example.com`;

  it("runs an inquiry test against the AAA norm/ day: hits, decisions, result file, .done pointer - and writes nothing to the CRM tables", async () => {
    await seed();
    const before = await crmRows();
    request("reqTest00001", { kind: "INQUIRY_TEST", text: `  ${TEXT}  ` });
    const r = await withAaa().runOnce();
    expect(r).toMatchObject({ requests: 1, ok: 1, rejected: 0, inquiries: 2 });
    const answer = gcs.json("requests/reqTest00001.done.json") as CloudDone;
    expect(answer).toEqual({ schema_version: 1, id: "reqTest00001", ok: true, result: "state/tests/reqTest00001.json", at: NOW.toISOString() });
    const f = testFile("reqTest00001")!;
    expect(f).toMatchObject({ schema_version: 1, generated_at: NOW.toISOString(), id: "reqTest00001" });
    const t = f.inquiry;
    expect(t).toMatchObject({ id: "reqTest00001", at: NOW.toISOString(), source: "test", customer: null });
    expect(t.text_redacted).toBe("쏘렌토 디젤 2020년식 이상 예산 4000만원 연락 [PHONE] [EMAIL]");
    expect(t.input).toMatchObject({
      mode: "차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준",
      scope: "차종 sorento — 범위 밖 차량은 추천하지 않음",
      makes_models: "sorento",
      year: "2020 ~ ",
      budget: " ~ ₩4,000만 (KRW)",
      fuel_body_transmission: "diesel",
      unresolved: null,
    });
    const s = t.search;
    expect(s).toMatchObject({ backend: "aaa-norm", at: NOW.toISOString(), aaa_date: AAA_DATE, release: `trial-${AAA_DATE}-v6`, codebook: "6.0.0", hits_total: 2, picks: 1, excluded: 1, outcome: "추천 1대", error: null, x2_request: null });
    expect(s.note).toContain("시험 대역 T(문장 임베딩 아님)");
    expect(s.note).toContain("실제 AAA 검색(X2 → X3) 아님");
    expect(s.threshold).toMatch(/^T 유사도 ≥ 0\.400 · 범위 안 1위 0\.\d{3} × 0\.550 → 기준 0\.\d{3}/);
    expect(s.process[0]).toMatch(/^방식 model · 1차 사슬 V/);
    expect(s.x2_filters).toBe("적용 가격  ~ 3,520만 · 연식 2019 ~  · 주행 — · 출품 창: 예정(개시 전 · 7일 안) · 유찰(경매 종료까지) · 차 1대씩");
    const pick = s.hits.find((h) => h.picked)!;
    expect(pick).toMatchObject({
      group: "기아 쏘렌토 › MQ4 · 디젤 A/T › 구동 미상 · 7인승 · 2.2",
      details: "기아 쏘렌토 MQ4 시그니처 · 2021년식 · 45,000 km · 디젤 · 2,151cc · 자동 · 7인승",
      house: "K Car · 1004회 · 2001",
      auction_date: AAA_DATE,
      decision: "추천 1",
      offer_price: 39_880_000,
      currency: "KRW",
      internal_price: 31_900_000,
      internal_price_basis: "예측 낙찰가",
    });
    expect(pick.checks).toContain("model match sorento");
    expect(s.hits.find((h) => !h.picked)).toMatchObject({ house: "K Car · 1004회 · 2002", decision: "제외 — 낙찰 — 자사 낙찰 여부 칸 없음, 제시 안 함", offer_price: null, internal_price: null });
    // inquiries.json lists the test beside the real inquiry; the summary counts it
    const list = inquiries();
    expect(list.backend).toEqual({ kind: "aaa-norm", bucket: aaaGcs.bucket, dates: [AAA_DATE], latest: AAA_DATE, error: null });
    expect(list.inquiries.map((e) => [e.id, e.source])).toEqual([["reqTest00001", "test"], ["Q1", "whatsapp"]]);
    expect(list.inquiries[0]).toEqual(t);
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts).toMatchObject({ inquiries_today: 1, tests: 1 });
    // a dry run: no customer, inquiry, search, dispatch, outbox or lot row
    expect(await crmRows()).toEqual(before);
    // nothing personal or AAA-internal in the bucket
    const everything = [...gcs.objects.values()].map((o) => o.body.toString("utf8")).join("\n");
    for (const x of ["010-1234-5678", "1234-5678", "test.buyer@example.com", SEED_PHONE, "kcar|R1004", "KNARH81BDMT", "ext_lot_id", "vin11", "lot_key"]) expect(everything, x).not.toContain(x);
    // only norm/ day files were read from the AAA bucket
    const reads = aaaGcs.calls.filter((c) => c.startsWith("GET /storage/v1/b/g9-aaa-data-test/o/")).map((c) => decodeURIComponent(c.split("/o/")[1]!));
    expect(reads.sort()).toEqual([`norm/dashboard_${AAA_DATE}.json`, `norm/lot_norm_${AAA_DATE}_6.0.0.jsonl.gz`, `norm/nodes_${AAA_DATE}_6.0.0.jsonl.gz`]);
    expect(aaaGcs.calls.some((c) => !c.startsWith("GET "))).toBe(false);
  });

  it("takes a date, refuses a date AAA has not got, and answers bad text and dates", async () => {
    await seed();
    request("reqTestDate1", { kind: "INQUIRY_TEST", text: "Kia Sorento diesel 2021", date: AAA_DATE });
    request("reqTestDate2", { kind: "INQUIRY_TEST", text: "Kia Sorento diesel 2021", date: "2026-10-07" });
    request("reqTestBad01", { kind: "INQUIRY_TEST", text: "   " });
    request("reqTestBad02", { kind: "INQUIRY_TEST", text: "가".repeat(2001) });
    request("reqTestBad03", { kind: "INQUIRY_TEST", text: "쏘렌토", date: "2026-02-30" });
    request("reqTestBad04", { kind: "INQUIRY_TEST", text: "쏘렌토", date: "20261006" });
    request("reqTestBad05", { kind: "INQUIRY_TEST", text: "쏘렌토", actor: "someone@example.com" });
    request("reqTestBad06", { kind: "INQUIRY_TEST", text: 42 });
    const r = await withAaa().runOnce();
    expect(r).toMatchObject({ requests: 8, ok: 1, rejected: 7 });
    expect(done("reqTestDate1")).toMatchObject({ ok: true, result: "state/tests/reqTestDate1.json" });
    expect(testFile("reqTestDate1")!.inquiry.search.aaa_date).toBe(AAA_DATE);
    expect(done("reqTestDate2")?.error).toBe(`2026-10-07 의 AAA 데이터(norm/dashboard_2026-10-07.json)가 없습니다 — 있는 날짜: ${AAA_DATE}`);
    expect(done("reqTestBad01")?.error).toBe("문의 내용을 입력하세요");
    expect(done("reqTestBad02")?.error).toBe("문의는 2000자까지입니다");
    expect(done("reqTestBad03")?.error).toBe("날짜는 YYYY-MM-DD 로 적으세요");
    expect(done("reqTestBad04")?.error).toBe("날짜는 YYYY-MM-DD 로 적으세요");
    expect(done("reqTestBad05")?.error).toBe("승인 권한이 없는 계정입니다");
    expect(done("reqTestBad06")?.error).toBe("문의 내용을 입력하세요");
    expect([...gcs.objects.keys()].filter((n) => n.startsWith(TESTS_PREFIX))).toEqual(["state/tests/reqTestDate1.json"]);
    // exactly 2,000 characters (Hangul counted as one) are accepted
    expect(checkRequest({ schema_version: 1, id: "abcdefgh", kind: "INQUIRY_TEST", text: "가".repeat(2000), actor: APPROVER }, "abcdefgh", [APPROVER])).toMatchObject({ ok: true, request: { text: "가".repeat(2000) } });
    expect(checkRequest({ schema_version: 1, id: "abcdefgh", kind: "INQUIRY_TEST", text: "x", date: null, actor: APPROVER }, "abcdefgh", [APPROVER])).toEqual({ ok: true, request: { schema_version: 1, id: "abcdefgh", kind: "INQUIRY_TEST", text: "x", actor: APPROVER } });
  });

  it("keeps the last 20 tests: older result files are deleted and leave the list", async () => {
    for (let i = 1; i <= 22; i++) {
      const id = `reqTrim${String(i).padStart(5, "0")}`;
      gcs.put(`requests/${id}.json`, { schema_version: 1, id, kind: "INQUIRY_TEST", text: `쏘렌토 ${2000 + i}`, actor: APPROVER }, `2026-10-11T02:${String(i).padStart(2, "0")}:00Z`);
    }
    const b = withAaa(null);
    expect(await b.runOnce()).toMatchObject({ requests: 22, ok: 22 });
    const files = [...gcs.objects.keys()].filter((n) => n.startsWith(TESTS_PREFIX)).sort();
    expect(files).toHaveLength(20);
    expect(files).not.toContain("state/tests/reqTrim00001.json");
    expect(files).not.toContain("state/tests/reqTrim00002.json");
    expect(files).toContain("state/tests/reqTrim00022.json");
    const list = inquiries();
    expect(list.inquiries).toHaveLength(20);
    expect(list.inquiries.every((e) => e.source === "test")).toBe(true);
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts.tests).toBe(20);
    // the answer of a trimmed test still says it was answered; the typed (unredacted) request files are gone
    expect(done("reqTrim00001")).toMatchObject({ ok: true, result: "state/tests/reqTrim00001.json" });
    expect([...gcs.objects.keys()].filter((n) => n.startsWith("requests/") && !n.endsWith(".done.json"))).toEqual([]);
    // a new process reads the list from the bucket
    expect((await withAaa(null).runOnce()).uploaded).toEqual([]);
    // an answer whose upload failed is written again with its pointer, never searched again
    request("reqLost00001", { kind: "INQUIRY_TEST", text: "쏘렌토" });
    const real = client();
    const flaky = { list: real.list.bind(real), getText: real.getText.bind(real), delete: real.delete.bind(real), putJson: async (name: string, value: unknown, o?: { ifGenerationMatch?: number | string }) => {
      if (name.endsWith(".done.json")) throw new GcsError(`GCS put ${name}: HTTP 503`, 503);
      return real.putJson(name, value, o);
    } };
    await expect(new CloudBridge(db, { store: flaky, approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {} }).runOnce()).rejects.toMatchObject({ status: 503 });
    expect(gcs.objects.has("requests/reqLost00001.json")).toBe(true);
    expect(await b.runOnce()).toMatchObject({ requests: 1, ok: 1 });
    expect(done("reqLost00001")).toMatchObject({ ok: true, result: "state/tests/reqLost00001.json" });
    expect(gcs.writes("state/tests/reqLost00001.json")).toBe(1);
    expect(gcs.objects.has("requests/reqLost00001.json")).toBe(false);
  });

  it("without CRM_AAA_NORM_BUCKET: parse only, the X2 request it would send, 'AAA 연결 전 — 반환 값 없음'", async () => {
    await seed();
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: "Need 7 seater Carnival 2021, white, sunroof, no accident, 4WD. I am Aziz", source: "whatsapp", models: ["carnival"], year_min: 2021, year_max: 2021 });
    request("reqNone00001", { kind: "INQUIRY_TEST", text: "아무거나 예산 3000만원 더블캡" });
    request("reqNone00002", { kind: "INQUIRY_TEST", text: "쏘렌토", date: AAA_DATE });
    await withAaa(null).runOnce();
    expect(done("reqNone00002")?.error).toBe("AAA 데이터 버킷이 설정되지 않아 날짜를 고를 수 없습니다 — 날짜를 비우고 검색하세요");
    const t = testFile("reqNone00001")!.inquiry;
    expect(t.search).toMatchObject({ backend: "none", note: "AAA 연결 전 — 반환 값 없음 (문의 해석과 보낼 X2 요청만 보여 줍니다)", hits: [], hits_total: 0, aaa_date: null });
    expect(t.search.mode).toBe("아무거나 (anything) — 고객 데이터 없음: 문의 번호로 고정한 무작위 추천, 차종·세대별 1대씩");
    expect(t.search.x2_request).toMatchObject({ mode: "anything", anything: { basis: "random", seed: "(문의 번호)", per_group: 1 } });
    expect(JSON.stringify(t.search.x2_request)).not.toMatch(/t_block|chunks|origin|T-CLOUD|request_id/);
    expect(t.input.unchecked).toBe("double cab");
    const list = inquiries();
    expect(list.backend).toEqual({ kind: "none", bucket: null, dates: [], latest: null, error: null });
    const q2 = list.inquiries.find((e) => e.id === "Q2")!;
    expect(q2).toMatchObject({ source: "whatsapp", customer: { customer_id: "C1", name: "Test Aziz", phone_last4: "4567" }, search: { backend: "none", hits: [] } });
    expect(q2.text_redacted).toBe("Need 7 seater Carnival 2021, white, sunroof, no accident, 4WD. I am [NAME]");
    expect(q2.input).toMatchObject({ makes_models: "carnival", year: "2021 ~ 2021", unchecked: "4WD" });
    expect(q2.search.x2_filters).toBe("적용 가격  ~  · 연식 2020 ~ 2022 · 주행 — · 출품 창: 예정(개시 전 · 7일 안) · 유찰(경매 종료까지) · 차 1대씩");
    expect((q2.search.x2_request as { filters: { listing: unknown } }).filters.listing).toEqual({ states: ["upcoming", "passed"], horizon_days: 7, passed_until: "round_close", dedupe_vis: true });
    expect((q2.search.x2_request as { filters: { scope: unknown } }).filters.scope).toBeTruthy();
    // the stored search of Q1 is what AAA returned through the CRM (mq): the approval card's rows
    const q1 = list.inquiries.find((e) => e.id === "Q1")!;
    expect(q1.text_redacted).toBe("Sorento 2021 please, call me [PHONE] or [EMAIL]");
    expect(q1.search).toMatchObject({ backend: "mq", note: "AAA 검색(X2 → X3) 결과 — CRM 에 저장된 검색", at: "2026-10-11T01:10:00Z", release: "r1", picks: 1, hits_total: 1, mode: "차종 지정 (model) — 문의 문장 T, 차종 범위 안 T 유사도 기준" });
    expect(q1.search.hits).toEqual([
      {
        rank: null, group: "기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T › 4WD", clusters: ["내부 군 A"],
        details: "기아 쏘렌토 신형쏘렌토(MQ4) 시그니처 · 2021년식(최초등록 2021-03) · 52,000 km · 흰색 · 디젤 · 2,151cc · 자동 · 7인승",
        vis: "NA123456", house: "K Car · 1004회 · 2001", auction_date: "2026-10-12", state: null, score: null, checks: ["seats 7", "미확인: 옵션 썬루프"], judgment: "무사고",
        decision: "추천 1", picked: true, offer_price: null, currency: null, internal_price: 30_800_000, internal_price_basis: "예측 낙찰가",
      },
    ]);
    const all = JSON.stringify(list);
    for (const x of [SEED_PHONE, SEED_PHONE.slice(1), SEED_EMAIL, "I am Aziz", KEY]) expect(all, x).not.toContain(x);
  });

  it("searches real inquiries without a stored search on the newest AAA day, once per day and inquiry", async () => {
    await seed();
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: "쏘렌토 디젤 2020년식 이상 예산 4000만원", source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2020, budget_max: 40_000_000 });
    let t = NOW.getTime();
    const now = () => new Date(t);
    const aaa = aaaBackend(now);
    const b = withAaa(aaa, { now });
    expect((await b.runOnce()).uploaded).toContain("inquiries");
    const q2 = inquiries().inquiries.find((e) => e.id === "Q2")!;
    expect(q2.search).toMatchObject({ backend: "aaa-norm", aaa_date: AAA_DATE, picks: 1 });
    expect(q2.search.hits.length).toBeLessThanOrEqual(10);
    expect(inquiries().inquiries.find((e) => e.id === "Q1")!.search.backend).toBe("mq"); // a stored search wins
    expect(aaa.builds).toBe(1);
    // the same day: nothing searched or uploaded again, the world is reused by tests too
    t += 60_000;
    expect((await b.runOnce()).uploaded).toEqual([]);
    request("reqCache0001", { kind: "INQUIRY_TEST", text: "기아 SUV 2020" });
    request("reqCache0002", { kind: "INQUIRY_TEST", text: "팰리세이드 2021 디젤" });
    await b.runOnce();
    expect([done("reqCache0001")?.ok, done("reqCache0002")?.ok]).toEqual([true, true]);
    expect(testFile("reqCache0002")!.inquiry.search).toMatchObject({ hits_total: 0, picks: 0, outcome: "요청 차종 범위 안의 검색 결과 없음 → 영업 담당자 (FR-6.4)" });
    expect(aaa.builds).toBe(1);
    // AAA uploads the day again (new generation): rebuilt after the listing is refreshed (5 minutes), searched again
    putAaaDay(aaaGcs, AAA_DATE);
    t += 301_000;
    await b.runOnce();
    expect(aaa.builds).toBe(2);
    expect(inquiries().inquiries.find((e) => e.id === "Q2")!.search.at).toBe(new Date(t).toISOString());
  });

  it("searches over MQ first (X2 → X3, X5 for the dates) and falls back to norm/ with the reason when the worker is gone", async () => {
    await seed();
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: "쏘렌토 디젤 2020년식 이상 예산 4000만원", source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2020, budget_max: 40_000_000 });
    // the AAA side: a worker that answers X2 with the norm/ day's search; X5 = the day's lot source
    const aaa = aaaBackend();
    const w = await aaa.open();
    const rel = w.world.release.release_id;
    const broker = new FakeBroker();
    broker.serve(broker.workerQueue(rel), async (req) => ["search.text.response.v1", await w.world.search.search(SearchRequest.parse(req))]);
    const tracker = new ReleaseTracker(rel);
    const mqClient = new AmqpSearchClient({ connector: broker.connector, tracker, timeoutMs: 500, connectWaitMs: 50, log: () => {} });
    await mqClient.connect();
    const logs: string[] = [];
    const mq = new MqBackend({ client: mqClient, embedder: new ReleaseAwareEmbedder(w.world.embedder, tracker), tLabel: "시험 T", lots: w.world.lotSource, log: (l) => logs.push(l) });
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa, mq, log: (l) => logs.push(l) }) });
    request("reqMqTest001", { kind: "INQUIRY_TEST", text: TEXT });
    expect(await b.runOnce()).toMatchObject({ requests: 1, ok: 1 });
    const s = testFile("reqMqTest001")!.inquiry.search;
    expect(s).toMatchObject({ backend: "mq", release: rel, codebook: "6.0.0", aaa_date: null, hits_total: 2, picks: 1, excluded: 1, outcome: "추천 1대", error: null });
    expect(s.note).toBe(`AAA 검색(X2 → X3, MQ) — release ${rel} · T: 시험 T · X5 사용 · 내부 확인용 시험 실행, 저장 · 발송하지 않음`);
    expect(s.process[0]).toMatch(/^방식 model · 1차 사슬 V/);
    expect(s.hits.find((h) => h.picked)).toMatchObject({ house: "K Car · 1004회 · 2001", auction_date: AAA_DATE, offer_price: 39_880_000, internal_price: 31_900_000 });
    // the X2 on the wire: interactive lane, the announced (here: default) release, T chunk, no customer text
    const x2 = broker.published.find((p) => p.exchange === "aaa.search")!;
    expect(x2.routingKey).toBe(`search.text.${rel}`);
    expect(JSON.stringify(x2.body)).not.toMatch(/010-1234-5678|test\.buyer|쏘렌토 디젤/);
    let list = inquiries();
    expect(list.backend).toMatchObject({ kind: "mq", bucket: aaaGcs.bucket, mq: { state: "connected", release: rel, release_source: "default", error: null, resting_until: null, t: "시험 T", x5: true, fallback: "aaa-norm" } });
    expect(list.inquiries.find((e) => e.id === "Q2")!.search).toMatchObject({ backend: "mq", picks: 1 });
    expect(list.inquiries.find((e) => e.id === "Q1")!.search.note).toBe("AAA 검색(X2 → X3) 결과 — CRM 에 저장된 검색"); // stored search wins
    // the same day and release: Q2 is not searched again
    const sent = broker.published.length;
    await b.runOnce();
    expect(broker.published.length).toBe(sent);
    // the worker's queue is gone: the test answers from norm/ and says why; the breaker then skips MQ
    broker.bindings.set("aaa.search", []);
    request("reqMqTest002", { kind: "INQUIRY_TEST", text: TEXT });
    request("reqMqTest003", { kind: "INQUIRY_TEST", text: TEXT });
    await b.runOnce();
    const f2 = testFile("reqMqTest002")!.inquiry.search;
    expect(f2).toMatchObject({ backend: "aaa-norm", aaa_date: AAA_DATE, picks: 1 });
    expect(f2.note).toMatch(new RegExp(`^MQ 검색 실패 → 대신 표시: AAA 탐색 worker 큐가 없습니다 — release ${rel.replace(/[.]/g, "\\.")} 의 interactive 큐\\(aaa\\.search\\.${rel.replace(/[.]/g, "\\.")}\\.interactive\\)가 .* · 시험 대역 T\\(문장 임베딩 아님\\)`));
    expect(testFile("reqMqTest003")!.inquiry.search.note).toMatch(/^MQ 검색 실패 → 대신 표시: MQ 검색 잠시 쉼 \(실패 뒤 다시 시도 대기\) — 최근 실패: AAA 탐색 worker 큐가 없습니다/);
    expect(broker.published.filter((p) => p.exchange === "aaa.search")).toHaveLength(3); // test 1, Q2, test 2 - test 3 never left
    list = inquiries();
    expect(list.backend.mq).toMatchObject({ state: "connected", resting_until: expect.any(String), error: null });
    expect(logs).toContain("cloud-sync mq search error=NO_ROUTE");
    expect(logs.some((l) => l.startsWith("mq breaker open seconds=60 code=NO_ROUTE"))).toBe(true);
    // without norm/ the fallback is none, with the MQ reason as the error
    const bareLogs: string[] = [];
    const bare = new InquiryExporter({ mq, log: (l) => bareLogs.push(l) });
    const t = await bare.runTest("reqMqBare001", "쏘렌토", null, NOW, AgentConfig.parse({}));
    expect(t.search).toMatchObject({ backend: "none", error: expect.stringContaining("MQ 검색 잠시 쉼") });
    await mqClient.close();
  });

  it("출품 창 over MQ (§3 D19 — Q67 · Q68): X2 asks for it; on the auction day a lot with no result waits, a passed lot is offered at its 희망가 until 경매 종료", async () => {
    await seed();
    const aaa = aaaBackend();
    const w = await aaa.open();
    const rel = w.world.release.release_id;
    const broker = new FakeBroker();
    // the worker answers with the day's search, lot 2001's price as AAA would send it from the collector DB
    let patch2001: Partial<LotPrice> = {};
    broker.serve(broker.workerQueue(rel), async (req) => {
      const res = SearchResponse.parse(await w.world.search.search(SearchRequest.parse(req)));
      return ["search.text.response.v1", { ...res, results: res.results.map((r) => (r.lot_key === SEED_KEY ? { ...r, price: { ...r.price, ...patch2001 } } : r)) }];
    });
    // the auction day (AAA_LIVE_DATE) at 14:00 KST; X5 knows the day but no times
    let t = Date.parse(`${AAA_DATE}T05:00:00Z`);
    const tracker = new ReleaseTracker(rel);
    const rounds = new RoundTracker(() => t);
    const mqClient = new AmqpSearchClient({ connector: broker.connector, tracker, rounds, timeoutMs: 500, connectWaitMs: 50, log: () => {} });
    await mqClient.connect();
    const mq = new MqBackend({ client: mqClient, embedder: new ReleaseAwareEmbedder(w.world.embedder, tracker), tLabel: "시험 T", lots: w.world.lotSource, rounds, log: () => {} });
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => new Date(t), heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa, mq, log: () => {} }) });
    const run = async (id: string) => {
      request(id, { kind: "INQUIRY_TEST", text: TEXT });
      expect(await b.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      const s = testFile(id)!.inquiry.search;
      return { s, hit: s.hits.find((h) => h.house === "K Car · 1004회 · 2001")! };
    };
    // 1. AAA before 1.2 (no states): on its auction day without a known start the round counts as opened (Q67)
    let { s, hit } = await run("reqWindow001");
    expect(s).toMatchObject({ backend: "mq", picks: 0, outcome: expect.stringContaining("영업 담당자") });
    expect(hit).toMatchObject({ auction_date: AAA_DATE, state: "진행 중", decision: "제외 — 경매 진행 중 — 유찰되면 희망가로 다시 후보 (Q67)", offer_price: null, internal_price: null });
    const x2 = broker.published.filter((p) => p.exchange === "aaa.search").at(-1)!;
    expect((x2.body as SearchRequest).filters.listing).toEqual({ states: ["upcoming", "passed"], horizon_days: 7, passed_until: "round_close", dedupe_vis: true });
    // 2. it passed: AAA says so with its round's end (17:55) - offered at the 희망가 until then
    patch2001 = { result: "유찰", listing_state: "passed", round_state: "open", round_ends_at: `${AAA_DATE}T17:55:00+09:00`, hope_manwon: 3000 };
    ({ s, hit } = await run("reqWindow002"));
    expect(s).toMatchObject({ picks: 1 });
    expect(hit).toMatchObject({ state: "유찰 · 17:55 경매 종료", decision: "추천 1", offer_price: 37_500_000, internal_price: 30_000_000, internal_price_basis: "희망가 (유찰)" });
    // 3. after 경매 종료 it is not offered any more
    t = Date.parse(`${AAA_DATE}T08:56:00Z`); // 17:56 KST
    ({ s, hit } = await run("reqWindow003"));
    expect(hit).toMatchObject({ state: "유찰 · 경매 종료", decision: "제외 — 유찰 — 경매 종료 뒤이거나 경매일 확인 안 됨, 제시 안 함 (Q68)", offer_price: null });
    // 4. the round event decides when the X3 has no round state: AAA announced 경매 종료 at 15:30
    t = Date.parse(`${AAA_DATE}T06:40:00Z`); // 15:40 KST
    patch2001 = { result: "유찰", hope_manwon: 3000 };
    broker.control("auction.round.closed.kcar", { source: "kcar", round_code: "R1004", round_label: "1004회", auction_date: AAA_DATE, state: "closed", starts_at: null, ends_at: `${AAA_DATE}T15:30:00+09:00`, at: new Date(t).toISOString(), basis: "observed" });
    await new Promise((r) => setTimeout(r, 10));
    ({ s, hit } = await run("reqWindow004"));
    expect(hit).toMatchObject({ state: "유찰 · 경매 종료", offer_price: null });
    expect(inquiries().backend.mq!.rounds).toEqual([
      { source: "kcar", round_code: "R1004", round_label: "1004회", auction_date: AAA_DATE, state: "closed", starts_at: null, ends_at: `${AAA_DATE}T15:30:00+09:00`, basis: "observed" },
    ]);
    // the chosen-day test looks at the day as it was: no 출품 창
    request("reqWindow005", { kind: "INQUIRY_TEST", text: TEXT, date: AAA_DATE });
    await b.runOnce();
    expect(testFile("reqWindow005")!.inquiry.search).toMatchObject({ backend: "aaa-norm", picks: 1 });
    await mqClient.close();
  });

  it("a T AAA did not make (the stand-in over MQ, Q63): 0 candidates explained on the 4.1 line, and no T floor on noise cosines (Q70)", async () => {
    await seed();
    const aaa = aaaBackend();
    const w = await aaa.open();
    const rel = w.world.release.release_id;
    const broker = new FakeBroker();
    // AUTO AUCTION ANALYSIS 7.12.1 with its own lot T: the stand-in query T scores noise, and `observed` says the T is not its own
    let reply: "empty" | "foreign" | "same" = "empty";
    broker.serve(broker.workerQueue(rel), async (req) => {
      const res = SearchResponse.parse(await w.world.search.search(SearchRequest.parse(req)));
      const noise = res.results.map((r) => ({ ...r, score: 0.02, block_cos: { ...r.block_cos, T: 0.02 } }));
      if (reply === "same") return ["search.text.response.v1", { ...res, results: noise }];
      const foreign = { ...res, observed: { ...res.observed, embedder_fingerprint_match: false }, warnings: [{ code: "EMBEDDER_FINGERPRINT_DIFF", detail: "T made by another embedder — T cosine is indicative only" }] };
      if (reply === "foreign") return ["search.text.response.v1", { ...foreign, results: noise }];
      // T first, the scope after (7.12.1): none of the stage-1 lots is a Sorento of 2020 or later
      return ["search.text.response.v1", { ...foreign, results: [], diagnostics: { process: { mode: "model", chain: "V", stage1: [], stage2: [], ladder: "all", candidates: 0 }, excluded: { hard: 2, filter: 98 }, ms: 40 } }];
    });
    const tracker = new ReleaseTracker(rel);
    const mqClient = new AmqpSearchClient({ connector: broker.connector, tracker, timeoutMs: 500, connectWaitMs: 50, log: () => {} });
    await mqClient.connect();
    const mq = new MqBackend({ client: mqClient, embedder: new ReleaseAwareEmbedder(w.world.embedder, tracker), tLabel: "시험 T", lots: w.world.lotSource, log: () => {} });
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa, mq, log: () => {} }) });
    const run = async (id: string) => {
      request(id, { kind: "INQUIRY_TEST", text: TEXT });
      expect(await b.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      return testFile(id)!.inquiry.search;
    };
    // 1. no candidate: the 4.1 card says what AAA read, what it dropped and why the T found nothing in scope
    let s = await run("reqForeign001");
    expect(s).toMatchObject({ backend: "mq", hits_total: 0, picks: 0, excluded: 0, outcome: expect.stringContaining("영업 담당자") });
    expect(s.threshold).toMatch(/^기준 미적용 — 질의 T 가 AAA 출품 T 와 다른 임베더\(시험용 해시 · 임베더 사이드카 없음, Q63\)라 T 유사도에 뜻이 없음/);
    expect(s.process).toEqual([
      "방식 model · 1차 사슬 V (VIN W > D > I) · 사다리 — · 후보 0대",
      "AAA A0 필터: 1차로 읽은 출품 100대 → 하드 제외 2 · 범위·필터 제외 98 → 후보 0대",
      expect.stringMatching(/^후보 0대 이유: AAA 는 1차 후보\(노드 빔 · T 상위\)를 원장 전체에서 T 로 먼저 고르고 범위 · 연식은 그 뒤에 봄 — 시험용 해시 T로는 범위 안 출품이 우연히만 후보에 듦 \(AAA 작업 프롬프트 v2 6번/),
    ]);
    // 2. in-scope lots with noise cosines (AAA's 'scope first'): no floor on them, the price state decides
    reply = "foreign";
    s = await run("reqForeign002");
    expect(s).toMatchObject({ picks: 1 });
    expect(s.hits.find((h) => h.picked)).toMatchObject({ house: "K Car · 1004회 · 2001", offer_price: 39_880_000 });
    expect(s.hits.map((h) => h.decision)).not.toContain("검색 점수 기준 미만 — 추천 안 함");
    // 3. the same cosines from AAA's own embedder: the floor holds and nothing is offered
    reply = "same";
    s = await run("reqForeign003");
    expect(s).toMatchObject({ picks: 0 });
    expect(s.threshold).toMatch(/^T 유사도 ≥ 0\.400/);
    expect(s.hits.map((h) => h.decision)).toContain("검색 점수 기준 미만 — 추천 안 함");
    await mqClient.close();
  });

  it("reports an unreadable AAA bucket on the test and in inquiries.json, and keeps going", async () => {
    await seed();
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: "쏘렌토", source: "whatsapp", models: ["sorento"] });
    aaaGcs.failNext = [403, 403];
    request("reqDenied001", { kind: "INQUIRY_TEST", text: "쏘렌토" });
    const r = await withAaa().runOnce();
    expect(r).toMatchObject({ requests: 1, rejected: 1 });
    const why = "AAA 버킷 gs://g9-aaa-data-test/norm/ 을 읽지 못했습니다 (HTTP 403) — VM 서비스 계정에 norm/ 읽기 권한이 없습니다 (Cloud Shell 에서 AAA_NORM_BUCKET 을 붙여 bootstrap 을 다시 실행)";
    expect(done("reqDenied001")?.error).toBe(why);
    const list = inquiries();
    expect(list.backend).toMatchObject({ kind: "aaa-norm", error: why, latest: null });
    expect(list.inquiries.find((e) => e.id === "Q2")!.search).toMatchObject({ backend: "none", error: why });
    // a slow first build answers "시간 초과" instead of holding the request; the build goes on and is used later
    const real = client(aaaGcs);
    const slow = { list: async (prefix: string) => (await new Promise((r) => setTimeout(r, 300)), real.list(prefix)), getBytes: (name: string) => real.getBytes(name) };
    const aaa = new AaaNormBackend({ bucket: aaaGcs.bucket, store: slow });
    request("reqSlow00001", { kind: "INQUIRY_TEST", text: "쏘렌토" });
    const stuck = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, testTimeoutMs: 50, inquiries: new InquiryExporter({ aaa, log: () => {} }) });
    expect(await stuck.runOnce()).toMatchObject({ requests: 1, rejected: 1 });
    expect(done("reqSlow00001")?.error).toBe("시간 안에 끝나지 않았습니다 — 잠시 뒤 다시 검색하세요");
    expect(aaa.builds).toBe(1);
    expect(inquiries().inquiries.find((e) => e.id === "Q2")!.search.backend).toBe("aaa-norm");
  });
});

describe("GCS client", () => {
  it("caches the metadata token until 60 s before expiry and refreshes it after a 401", async () => {
    let t = 0;
    const tokens = metadataTokenProvider({ url: gcs.tokenUrl, now: () => t });
    const [a, b] = await Promise.all([tokens.token(), tokens.token()]);
    expect([a, b, gcs.tokenFetches]).toEqual(["tok-1", "tok-1", 1]);
    t = (3599 - 61) * 1000;
    await tokens.token();
    expect(gcs.tokenFetches).toBe(1);
    t = (3599 - 60) * 1000;
    await tokens.token();
    expect(gcs.tokenFetches).toBe(2);
    // the server rotated the token: one 401, a fresh token, the call succeeds
    const c = new GcsClient({ bucket: gcs.bucket, apiBase: gcs.base, tokens, retryDelaysMs: [1, 1] });
    gcs.token = "tok-2";
    expect(await c.getText("state/none.json")).toBeNull();
    expect(gcs.tokenFetches).toBe(3);
  });

  it("lists, reads, writes with a generation precondition, deletes, and retries 5xx", async () => {
    const c = client();
    expect(await c.list("requests/")).toEqual([]);
    expect(await c.putJson("requests/a.done.json", { ok: true }, { ifGenerationMatch: 0 })).toMatchObject({ generation: expect.any(String) });
    expect(await c.putJson("requests/a.done.json", { ok: false }, { ifGenerationMatch: 0 })).toBeNull();
    expect(JSON.parse((await c.getText("requests/a.done.json"))!)).toEqual({ ok: true });
    const listed = await c.list("requests/");
    expect(listed.map((o) => [o.name, o.size])).toEqual([["requests/a.done.json", 11]]);
    gcs.failNext = [503, 500];
    expect(await c.getText("requests/a.done.json")).toBe('{"ok":true}');
    gcs.failNext = [503, 503, 503];
    await expect(c.getText("requests/a.done.json")).rejects.toMatchObject({ name: "GcsError", status: 503, message: "GCS get requests/a.done.json: HTTP 503" });
    expect(await c.delete("requests/a.done.json")).toBe(true);
    expect(await c.delete("requests/a.done.json")).toBe(false);
    expect(() => new GcsClient({ bucket: "Bad_Bucket!", tokens: metadataTokenProvider() })).toThrow(RangeError);
    const errors = new GcsError("x", 0);
    expect(errors.status).toBe(0);
    // no token in any recorded call
    expect(gcs.calls.join("\n")).not.toContain("tok-");
  });
});

describe("crm cloud-sync", () => {
  it("runs one pass against the bucket and refuses bad options", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-cloud-"));
    const out: string[] = [];
    const err: string[] = [];
    const log = console.log;
    const error = console.error;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    console.error = (...a: unknown[]) => void err.push(a.join(" "));
    try {
      const env = { CRM_GCS_API_BASE: gcs.base, CRM_GCE_METADATA_URL: gcs.tokenUrl, CRM_CLOUD_APPROVERS: APPROVER };
      expect(await main(["--pglite", dir, "cloud-sync", "--bucket", gcs.bucket, "--once"], env)).toBe(0);
      expect(out.at(-1)).toBe("cloud-sync requests=0 ok=0 rejected=0 deferred=0 uploaded=approvals,messages,inquiries,customers,summary pending_approvals=0 messages=0 inquiries=0 customers=0 deals=0 auto_moves=0");
      expect((gcs.json(STATE_FILES.inquiries) as CloudInquiries).backend).toEqual({ kind: "none", bucket: null, dates: [], latest: null, error: null });
      expect((gcs.json(STATE_FILES.summary) as CloudSummary).kit_version).toBe(KIT_VERSION);
      expect(await main(["--pglite", dir, "cloud-sync", "--once"], {})).toBe(2);
      expect(err.join("\n")).toContain("cloud-sync needs --bucket <name> or CRM_BUCKET");
      expect(await main(["--pglite", dir, "cloud-sync", "--once", "--interval", "1"], { CRM_BUCKET: gcs.bucket })).toBe(2);
      expect(await main(["--pglite", dir, "cloud-sync", "--once"], { CRM_BUCKET: gcs.bucket, CRM_GCS_API_BASE: "http://203.0.113.1/" })).toBe(2);
      expect(err.join("\n")).toContain("CRM_GCS_API_BASE must be https");
      // the AAA bucket: a bucket name, and not the CRM bucket itself
      expect(await main(["--pglite", dir, "cloud-sync", "--once"], { ...env, CRM_BUCKET: gcs.bucket, CRM_AAA_NORM_BUCKET: "Bad Bucket" })).toBe(2);
      expect(err.join("\n")).toContain("invalid CRM_AAA_NORM_BUCKET");
      expect(await main(["--pglite", dir, "cloud-sync", "--once"], { ...env, CRM_BUCKET: gcs.bucket, CRM_AAA_NORM_BUCKET: gcs.bucket })).toBe(2);
      expect(err.join("\n")).toContain("CRM_AAA_NORM_BUCKET must be the AUTO AUCTION ANALYSIS bucket");
      // the status file for g9crm status; X5 configured, MQ not; bad MQ / X5 settings stop the command
      const statusFile = join(dir, "status.json");
      expect(await main(["--pglite", dir, "cloud-sync", "--bucket", gcs.bucket, "--once"], { ...env, CRM_MQ_STATUS_FILE: statusFile, CRM_X5_URL: "http://10.178.0.9:8095" })).toBe(0);
      expect(JSON.parse(readFileSync(statusFile, "utf8"))).toMatchObject({ schema_version: 1, mq: null, x5: { url: "http://10.178.0.9:8095", last_ok_at: null, last_error: null }, aaa_norm: null });
      expect(await main(["--pglite", dir, "cloud-sync", "--bucket", gcs.bucket, "--once"], { ...env, CRM_AMQP_URL: "amqp://crm:pw@10.0.0.1:5672/%2Fvector", CRM_AMQP_CA: "/nonexistent" })).toBe(2);
      expect(err.join("\n")).toContain("CRM_AMQP_URL 은 amqps:// 여야 합니다");
      expect(err.join("\n")).not.toContain("crm:pw");
      expect(await main(["--pglite", dir, "cloud-sync", "--bucket", gcs.bucket, "--once"], { ...env, CRM_X5_URL: "http://203.0.113.9:8095" })).toBe(2);
      expect(err.join("\n")).toContain("CRM_X5_URL 이 http 이면 VPC 안 주소");
      expect(await main(["version"], {})).toBe(0);
      expect(out.at(-1)).toBe(KIT_VERSION);
    } finally {
      console.log = log;
      console.error = error;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("keeps KIT_VERSION, the package versions and cloud/VERSION in step", () => {
    const root = join(import.meta.dirname, "../../..");
    for (const pkg of ["contracts", "encoding", "agent"]) {
      expect(JSON.parse(readFileSync(join(root, "packages", pkg, "package.json"), "utf8")).version, pkg).toBe(KIT_VERSION);
    }
    const version = join(root, "cloud", "VERSION");
    if (existsSync(version)) expect(readFileSync(version, "utf8").trim()).toBe(KIT_VERSION);
  });
});

describe("거래 · 메모 · 초안 (0.7.0: DEAL_CREATE · DEAL_STAGE · DEAL_EDIT · CUSTOMER_NOTE · MESSAGE_DRAFT, customers.json)", () => {
  const customers = () => gcs.json(STATE_FILES.customers) as CloudCustomers;
  const pass = () => bridge().runOnce();

  it("creates a deal on a customer's message, moves it with payments and documents, edits it; customers.json lists it", async () => {
    const { inbound } = await seed();
    request("dealNew00001", { kind: "DEAL_CREATE", customer_id: "C1", title: "  쏘렌토 MQ4 2.2 디젤 2021  ", currency: "USD", offer_amount: 18400, message_id: inbound, note: "문의에서 시작" });
    expect(await pass()).toMatchObject({ requests: 1, ok: 1, deals: 1 });
    expect(done("dealNew00001")?.ok).toBe(true);
    const deals = new DealRepository(db);
    const d = (await deals.getDeal("D-0001"))!;
    expect(d).toMatchObject({ deal_id: "D-0001", customer_id: "C1", title: "쏘렌토 MQ4 2.2 디젤 2021", stage: 1, status: "open", currency: "USD", offer_amount: 18400, received_amount: 0, assignee: `apps-script:${APPROVER}`, created_by: `apps-script:${APPROVER}` });
    // the evidence message is handled
    expect((await new MessageRepository(db).getMessage(inbound))!.state).toBe("done");
    let c = customers();
    expect(c.window_hours).toBe(24);
    expect(c.customers).toEqual([
      {
        customer_id: "C1", name: "Test Aziz", phone_last4: "4567", tg_last4: null, country: "UZ", lang: "ru", channel: "whatsapp", quote_currency: null, since: "2026-09-01T00:00:00.000Z", // its first message
        last_in_at: "2026-10-11T01:00:00.000Z", consent: null, counts: { in: 2, out: 1, echo: 0, open: 1, inquiries: 1, dispatches: 1 }, last_at: NOW.toISOString(),
      },
    ]);
    expect(c.deals.map((x) => [x.deal_id, x.stage, x.status])).toEqual([["D-0001", 1, "open"]]);
    expect(c.events).toEqual([expect.objectContaining({ deal_id: "D-0001", customer_id: "C1", kind: "create", to_stage: 1, message_id: inbound, note: "문의에서 시작", actor: `apps-script:${APPROVER}` })]);
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts.deals_active).toBe(1);

    // 제시 (stock), then 입금 확인 with the amount and day, then 서류 steps
    request("dealSt00001a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 3, proposal: "stock" });
    await pass();
    request("dealSt00002a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 3, proposal: "price" });
    await pass();
    request("dealSt00003a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 7, amount: 5520, paid_on: "2026-10-11", note: "계약금 30%" });
    await pass();
    expect(["dealSt00001a", "dealSt00002a", "dealSt00003a"].map((id) => done(id)?.ok)).toEqual([true, true, true]);
    let now = (await deals.getDeal("D-0001"))!;
    expect(now).toMatchObject({ stage: 7, received_amount: 5520 });
    expect(Object.keys(now.proposal).sort()).toEqual(["price", "stock"]);
    // refusals: the same stage again, a payment outside 7 / 10, going back without a reason, a bad day
    request("dealBad0001a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 7 });
    request("dealBad0002a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 8, amount: 10 });
    request("dealBad0003a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 5 });
    request("dealBad0004a", { kind: "DEAL_STAGE", deal_id: "D-9999", stage: 2 });
    request("dealBad0005a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 10, amount: 1, paid_on: "2026-02-30" });
    await pass();
    expect(done("dealBad0001a")).toMatchObject({ ok: false, error: "이미 7단계(입금 확인)입니다" });
    expect(done("dealBad0002a")).toMatchObject({ ok: false, error: "입금액은 입금 확인 · 완납 확인 단계에서만 0보다 크게 적습니다" });
    expect(done("dealBad0003a")).toMatchObject({ ok: false, error: "7단계(입금 확인)에서 5단계로 되돌리는 이유를 메모에 적으세요" });
    expect(done("dealBad0004a")).toMatchObject({ ok: false, error: "거래가 없습니다" });
    expect(done("dealBad0005a")).toMatchObject({ ok: false, error: "입금일은 YYYY-MM-DD 로 적으세요" });
    request("dealBack001a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 6, note: "입금 확인을 잘못 누름" });
    await pass();
    expect((await deals.getDeal("D-0001"))!.stage).toBe(6);
    request("dealDoc0001a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 14, doc: { kind: "deregistration", state: "requested" } });
    await pass();
    request("dealDoc0002a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 14, doc: { kind: "deregistration", state: "sent" } });
    await pass();
    now = (await deals.getDeal("D-0001"))!;
    expect(now.stage).toBe(14);
    expect(now.docs.deregistration).toEqual({ state: "sent", at: NOW.toISOString() });
    expect(now.docs.export_declaration).toBeUndefined();

    // edit: PI and status; a finished deal does not move
    request("dealEdit001a", { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { pi_no: "PI-2026-0001", pi_amount: 18400, status: "done", next_action: null } });
    await pass();
    expect(done("dealEdit001a")?.ok).toBe(true);
    expect(await deals.getDeal("D-0001")).toMatchObject({ pi_no: "PI-2026-0001", pi_amount: 18400, status: "done" });
    request("dealEdit002a", { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { status: "done" } });
    request("dealEdit003a", { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { stage: 1 } });
    request("dealMove001a", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 13, note: "x" });
    await pass();
    expect(done("dealEdit002a")).toMatchObject({ ok: false, error: "바뀐 항목이 없습니다" });
    expect(done("dealEdit003a")).toMatchObject({ ok: false, error: "바꿀 수 없는 항목입니다: stage" });
    expect(done("dealMove001a")).toMatchObject({ ok: false, error: "완료된 거래입니다 — 상태를 진행 중으로 바꾼 뒤 옮기세요" });
    c = customers();
    expect(c.deals[0]).toMatchObject({ deal_id: "D-0001", stage: 14, status: "done", received_amount: 5520 });
    expect(c.events.map((e) => [e.kind, e.from_stage, e.to_stage])).toEqual([
      ["edit", null, null], ["stage", 14, 14], ["stage", 6, 14], ["stage", 7, 6], ["stage", 3, 7], ["stage", 3, 3], ["stage", 1, 3], ["create", null, 1],
    ]);
    const pay = c.events.find((e) => e.amount !== null)!;
    expect(pay).toMatchObject({ amount: 5520, paid_on: "2026-10-11", note: "계약금 30%", data: { currency: "USD" } });
    expect(c.events[0]!.data).toEqual({ changed: { pi_no: { from: null, to: "PI-2026-0001" }, pi_amount: { from: null, to: 18400 }, status: { from: "open", to: "done" } } });
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts.deals_active).toBe(0);
  });

  it("applies a request once even when its answer was lost (deal, stage, note)", async () => {
    await seed();
    request("onceNew00001", { kind: "DEAL_CREATE", customer_id: "C1", title: "포터2 2020 · 2대" });
    request("onceNote0001", { kind: "CUSTOMER_NOTE", customer_id: "C1", note: "부산항 반입 예정" });
    await pass();
    request("onceStage001", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 4 });
    await pass();
    // the answers and claims disappear (a pass died after applying): the next pass finds the deal, event and note
    for (const id of ["onceNew00001", "onceNote0001", "onceStage001"]) gcs.objects.delete(`requests/${id}.done.json`);
    await db.query("DELETE FROM crm_cloud_requests");
    expect(await pass()).toMatchObject({ requests: 3, ok: 3 });
    const deals = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_deals");
    const events = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_deal_events");
    const notes = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_customer_notes");
    expect([deals.rows[0]!.n, events.rows[0]!.n, notes.rows[0]!.n]).toEqual([1, 2, 1]);
    expect(customers().notes).toEqual([{ id: expect.any(String), customer_id: "C1", at: NOW.toISOString(), actor: `apps-script:${APPROVER}`, text: "부산항 반입 예정" }]);
  });

  it("MESSAGE_DRAFT: a pending dispatch (kind draft) inside the 24-hour window; refused when closed or after an opt-out", async () => {
    await seed();
    request("draft0000001", { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "  PI attached. Please transfer the 30% deposit.  ", note: "계약금 안내" });
    expect(await pass()).toMatchObject({ ok: 1, pending_approvals: 2 });
    const approvals = gcs.json(STATE_FILES.approvals) as CloudApprovals;
    const p = approvals.pending.find((x) => x.dispatch_id === "draft-draft0000001")!;
    expect(p).toMatchObject({ kind: "draft", body: "PI attached. Please transfer the 30% deposit.", items: [], recipients: 1, customer: { customer_id: "C1", phone_last4: "4567" } });
    expect(p.notes).toEqual([`담당자가 CRM 화면에서 쓴 메시지 — 차량 · 사진 없음 (apps-script:${APPROVER})`]);
    expect(customers().dispatches.map((x) => [x.dispatch_id, x.kind, x.status])).toEqual([["draft-draft0000001", "draft", "pending_approval"], ["D1", "offer", "pending_approval"]]);
    // approving it enqueues it like any dispatch (nothing is sent: no sender in this version)
    request("draftOk00001", { kind: "DISPATCH_APPROVE", dispatch_id: "draft-draft0000001" });
    await pass();
    expect(done("draftOk00001")?.ok).toBe(true);
    const outbox = await db.query<{ payload: unknown }>("SELECT payload FROM crm_outbox");
    expect(outbox.rows).toEqual([{ payload: { dispatch_id: "draft-draft0000001" } }]);
    // the window closes 24 h after the customer's last live message
    const later = new Date("2026-10-12T01:00:00.000Z");
    request("draftLate001", { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "hello" });
    await bridge({ now: () => later }).runOnce();
    expect(done("draftLate001")).toMatchObject({ ok: false, error: "24시간 창이 닫혀 있습니다 — 고객이 마지막으로 보낸 때부터 24시간이 지나 자유 메시지는 보낼 수 없습니다 (승인된 템플릿만)" });
    // an opt-out after the customer's last message
    await new MessageRepository(db).addConsent({ customer_id: "C1", channel: "whatsapp", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: null, recorded_by: "test", at: "2026-10-11T02:00:00Z" });
    request("draftOut0001", { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "hello" });
    request("draftNone001", { kind: "MESSAGE_DRAFT", customer_id: "C-missing", text: "hello" });
    await pass();
    expect(done("draftOut0001")).toMatchObject({ ok: false, error: "수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다" });
    expect(done("draftNone001")).toMatchObject({ ok: false, error: "고객이 없습니다" });
    expect(customers().customers[0]!.consent).toBe("revoked");
  });

  it("a draft written before an opt-out cannot be approved", async () => {
    await seed();
    request("draftOpt0001", { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "Here is the PI." });
    await pass();
    await new MessageRepository(db).addConsent({ customer_id: "C1", channel: "whatsapp", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: null, recorded_by: "test", at: "2026-10-11T03:30:00Z" });
    request("draftOpt0002", { kind: "DISPATCH_APPROVE", dispatch_id: "draft-draftOpt0001" });
    await bridge({ now: () => new Date("2026-10-11T04:00:00.000Z") }).runOnce();
    expect(done("draftOpt0002")).toMatchObject({ ok: false, error: "받는 사람이 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요" });
  });

  it("moves deals to 탐색 and 제시 by themselves (PRD Q73), never back", async () => {
    await seed();
    const deals = new DealRepository(db);
    const crm = new CrmRepository(db);
    const at = (h: number) => new Date(Date.UTC(2026, 9, 11, h)).toISOString();
    await deals.create({ customer_id: "C1", title: "쏘렌토", by: "kim", at: at(0) }); // D-0001 at 1, before the search (01:10) and the offer
    await deals.create({ customer_id: "C1", title: "투싼", stage: 5, by: "kim", at: at(0) }); // D-0002 at 5
    expect(await deals.autoAdvance(at(2))).toEqual([{ deal_id: "D-0001", to: 2 }]);
    // the offer D1 is approved: 제시 (stock and price)
    await new DispatchApprovals(crm, () => at(3)).approve("D1", { by: "kim" });
    expect(await deals.autoAdvance(at(4))).toEqual([{ deal_id: "D-0001", to: 3 }]);
    const d1 = (await deals.getDeal("D-0001"))!;
    expect(d1).toMatchObject({ stage: 3, proposal: { stock: at(4), price: at(4) } });
    expect((await deals.getDeal("D-0002"))!.stage).toBe(5);
    expect(await deals.autoAdvance(at(5))).toEqual([]);
    const ev = await deals.listEvents(["D-0001"]);
    expect(ev.slice(0, 2).map((e) => [e.actor, e.from_stage, e.to_stage, e.note])).toEqual([["crm:auto", 2, 3, "차량 제시 발송 승인 (자동)"], ["crm:auto", 1, 2, "경매 검색 (자동)"]]);
    // a draft approved is not an offer
    await deals.create({ customer_id: "C1", title: "아반떼", by: "kim", at: at(6) });
    await crm.recordDispatch({ dispatch_id: "draft-x", inquiry_id: null, channel: "whatsapp", created_at: at(6), kind: "draft", body: "hi", recipient_ids: ["C1"], lot_keys: [] });
    await new DispatchApprovals(crm, () => at(7)).approve("draft-x", { by: "kim" });
    expect(await deals.autoAdvance(at(8))).toEqual([]);
  });

  it("checks the new request kinds before anything touches the database", () => {
    const base = { schema_version: 1, id: "chk000000001", actor: APPROVER };
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ kind: "DEAL_CREATE", title: "x" }, "고객 번호가 없습니다"],
      [{ kind: "DEAL_CREATE", customer_id: "C1", title: "  " }, "차량(거래 이름)을 입력하세요"],
      [{ kind: "DEAL_CREATE", customer_id: "C1", title: "x".repeat(121) }, "차량(거래 이름)은 120자까지입니다"],
      [{ kind: "DEAL_CREATE", customer_id: "C1", title: "x", stage: 15 }, "단계는 1 ~ 14 입니다"],
      [{ kind: "DEAL_CREATE", customer_id: "C1", title: "x", currency: "usd" }, "통화는 USD 처럼 세 글자입니다"],
      [{ kind: "DEAL_CREATE", customer_id: "C1", title: "x", offer_amount: -1 }, "제시가가 올바르지 않습니다"],
      [{ kind: "DEAL_STAGE", deal_id: "12", stage: 2 }, "거래 번호가 없습니다"],
      [{ kind: "DEAL_STAGE", deal_id: "D-0001", stage: 2.5 }, "단계는 1 ~ 14 입니다"],
      [{ kind: "DEAL_STAGE", deal_id: "D-0001", stage: 7, amount: 0 }, "입금액이 올바르지 않습니다"],
      [{ kind: "DEAL_STAGE", deal_id: "D-0001", stage: 3, proposal: "car" }, "제시 종류는 재고 · 가격입니다"],
      [{ kind: "DEAL_STAGE", deal_id: "D-0001", stage: 14, doc: { kind: "bl", state: "sent" } }, "서류는 수출신고필증 · 말소증, 요청 · 전송입니다"],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001" }, "바꿀 항목이 없습니다"],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001", fields: {} }, "바꿀 항목이 없습니다"],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001", fields: { status: "won" } }, "거래 상태를 고르세요"],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001", fields: { terms: "x".repeat(201) } }, "거래 조건은(는) 200자까지입니다"],
      [{ kind: "CUSTOMER_NOTE", customer_id: "C1" }, "메모를 입력하세요"],
      [{ kind: "MESSAGE_DRAFT", customer_id: "C1", text: " " }, "보낼 메시지를 입력하세요"],
      [{ kind: "MESSAGE_DRAFT", customer_id: "C1", text: "가".repeat(1001) }, "메시지는 1000자까지입니다"],
    ];
    for (const [r, error] of bad) expect(checkRequest({ ...base, ...r }, base.id, [APPROVER]), JSON.stringify(r)).toEqual({ ok: false, error });
    expect(checkRequest({ ...base, kind: "DEAL_STAGE", deal_id: "D-0001", stage: 7, amount: 100.5, paid_on: "2026-10-11", message_id: "m1", note: "n" }, base.id, [APPROVER])).toEqual({
      ok: true,
      request: { schema_version: 1, id: base.id, kind: "DEAL_STAGE", actor: APPROVER, note: "n", deal_id: "D-0001", stage: 7, amount: 100.5, paid_on: "2026-10-11", message_id: "m1" },
    });
  });
});

describe("Telegram customers (kit 0.9.0: receive only)", () => {
  const TG_DRAFT_REFUSAL = "Telegram 발송은 아직 꺼져 있습니다(키트 0.9.1 예정) — Telegram Web 에서 직접 답하세요";
  const TG_APPROVE_REFUSAL = "Telegram 발송은 아직 없습니다 — 반려하세요";
  const C = SEED_TG.customer_id;
  const pass = (now: () => Date = () => NOW) => bridge({ now }).runOnce();

  /** The loopback admin screen over this test's database. */
  async function adminServer(extra: { messageLabeler?: () => ClaudeMessageLabeler } = {}): Promise<{ call: (method: string, path: string, body?: string) => Promise<{ status: number; text: string }>; close: () => Promise<void>; store: SettingsStore }> {
    const store = new SettingsStore(db, "postgresql://db.internal:5432/crm");
    const server: Server = await startAdminServer(store, {
      port: 0, approvals: new DispatchApprovals(new CrmRepository(db), () => NOW.toISOString()), messages: new MessageRepository(db), now: () => NOW,
      ...(extra.messageLabeler ? { messageLabeler: extra.messageLabeler } : {}),
    });
    const { port } = server.address() as AddressInfo;
    const call = (method: string, path: string, body?: string) =>
      new Promise<{ status: number; text: string }>((resolve, reject) => {
        const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
        if (body !== undefined) Object.assign(headers, { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(Buffer.byteLength(body)) });
        const req = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
        });
        req.on("error", reject);
        req.end(body);
      });
    return { call, store, close: () => new Promise<void>((r) => server.close(() => r())) };
  }

  it("exports the Telegram customer: channel, the id's last four digits (no phone, no username), last_in_at from crm_tg_contacts, edited / deleted, Telegram names masked", async () => {
    const { inbound } = await seed();
    const tg = await seedTelegram(db);
    const state = await buildCloudState(db, { now: () => NOW });
    // messages.json: newest first; the customer object names the channel and the id tail
    const mine = state.messages.messages.filter((m) => m.channel === "telegram");
    expect(mine.map((m) => [m.message_id, m.direction, m.edited, m.deleted])).toEqual([
      [tg.inbound, "in", false, false],
      [tg.deleted, "in", false, true],
      [tg.echo, "echo", false, false],
      [tg.edited, "in", true, false],
    ]);
    const customer = { customer_id: C, name: "Rustam Testov", phone_last4: null, tg_last4: "1234", country: null, lang: "ru", channel: "telegram" };
    for (const m of mine) expect(m.customer).toEqual(customer);
    // the stored name, the first and last name and the username (with or without "@") are masked; the deleted text is kept
    const text = (id: string) => mine.find((m) => m.message_id === id)!.text_redacted;
    expect(text(tg.edited)).toBe("Hi, [NAME] [NAME] here ([HANDLE]). Camry 2020 price please?");
    expect(text(tg.echo)).toBe("We will check, [NAME].");
    expect(text(tg.inbound)).toBe("[NAME] again: is the Camry still there?");
    expect(text(tg.deleted)).toBe("wrong chat, sorry");
    // a WhatsApp message: the same shape, no Telegram fields
    expect(state.messages.messages.find((m) => m.message_id === inbound)).toMatchObject({ edited: false, deleted: false, customer: { phone_last4: "4567", tg_last4: null, channel: "whatsapp" } });
    // customers.json: the card's newest live message is the Telegram one
    const card = state.customers.customers.find((c) => c.customer_id === C)!;
    expect(card).toEqual({
      customer_id: C, name: "Rustam Testov", phone_last4: null, tg_last4: "1234", country: null, lang: "ru", channel: "telegram", quote_currency: null, since: "2026-10-11T00:30:00.000Z",
      last_in_at: "2026-10-11T02:40:00.000Z", consent: null, counts: { in: 3, out: 0, echo: 1, open: 3, inquiries: 1, dispatches: 0 }, last_at: "2026-10-11T02:40:00.000Z",
    });
    expect(state.customers.customers.find((c) => c.customer_id === "C1")).toMatchObject({ tg_last4: null, last_in_at: "2026-10-11T01:00:00.000Z" });
    // inquiries.json: source telegram, the customer with channel and tail, the text masked
    const q = state.inquiries.inquiries.find((e) => e.id === "QTG1")!;
    expect(q).toMatchObject({ source: "telegram", customer: { customer_id: C, name: "Rustam Testov", phone_last4: null, channel: "telegram", tg_last4: "1234" } });
    expect(q.text_redacted).toBe("Camry 2020 price, [NAME] [NAME] [HANDLE]");
    expect(state.inquiries.inquiries.find((e) => e.id === "Q1")!.customer).toEqual({ customer_id: "C1", name: "Test Aziz", phone_last4: "4567", channel: "whatsapp", tg_last4: null });
    // nothing in the export carries the username, the whole id, the business account or the message keys
    const all = JSON.stringify(state);
    for (const s of [SEED_TG.username, String(SEED_TG.user_id), String(SEED_TG.owner_user_id), "b:7000000001", "Camry 2019"]) expect(all, s).not.toContain(s);
  });

  it("messages.json says who sent a Telegram message - staff, the account's automatic message (away · greeting · scheduled), the bot - and a customer's own automatic reply; WhatsApp: null (TGAPI-5 · SCR-2)", async () => {
    const { inbound, outbound } = await seed();
    const waEcho = (await new MessageRepository(db).insertMessage({ channel: "whatsapp", external_id: "wamid.E1", direction: "echo", source: "live", customer_id: "C1", type: "text", sent_at: "2026-10-11T01:06:00Z", text: "ok", state: "done" }))!;
    const tg = await seedTelegram(db);
    const more = await seedTelegramSenders(db);
    const state = await buildCloudState(db, { now: () => NOW });
    const sent = (id: string) => {
      const m = state.messages.messages.find((x) => x.message_id === id)!;
      return [m.direction, m.sender];
    };
    expect({
      staff: sent(tg.echo), automatic: sent(more.auto), away: sent(more.away), bot: sent(more.bot),
      customer: sent(tg.inbound), customerAutomatic: sent(more.autoIn), location: sent(more.live),
      waIn: sent(inbound), waOut: sent(outbound), waEcho: sent(waEcho),
    }).toEqual({
      staff: ["echo", "staff"], automatic: ["echo", "auto"], away: ["echo", "auto"], bot: ["echo", "bot"],
      customer: ["in", null], customerAutomatic: ["in", "auto"], location: ["in", null],
      waIn: ["in", null], waOut: ["out", null], waEcho: ["echo", null],
    });
    // every exported message carries the field (null when the channel does not say)
    expect(state.messages.messages.filter((m) => !(m.sender === null || ["staff", "auto", "bot"].includes(m.sender)))).toEqual([]);
  });

  it("a live location that moved is not 'edited' in messages.json; an edited text still is (SCR-6)", async () => {
    await seed();
    const tg = await seedTelegram(db);
    const more = await seedTelegramSenders(db);
    const state = await buildCloudState(db, { now: () => NOW });
    const m = (id: string) => state.messages.messages.find((x) => x.message_id === id)!;
    expect(m(more.live)).toMatchObject({ kind: "location", text_redacted: null, edited: false, deleted: false });
    expect(m(tg.edited)).toMatchObject({ kind: "text", edited: true });
  });

  it("approvals.json masks the inquiry text with the inquirer's names as well as the recipient's: a Telegram inquiry broadcast to a WhatsApp customer of its cluster (SCR-3)", async () => {
    await seed();
    await seedTelegram(db);
    const crm = new CrmRepository(db);
    await crm.upsertInquiry({ inquiry_id: "QTG2", customer_id: C, created_at: "2026-10-11T02:06:00Z", text: `Hi, Rustam Testov here (${SEED_TG.username}), Camry 2020? Aziz sent me`, source: "telegram" });
    // METHOD 3 with broadcast_to_cluster (the default): a similar customer gets a plan that carries the inquirer's inquiry
    await crm.recordDispatch({ dispatch_id: "DSIM1", inquiry_id: "QTG2", channel: "whatsapp", created_at: "2026-10-11T02:50:00Z", subject: "Camry", body: "1) Toyota Camry 2020", recipient_ids: ["C1"], lot_keys: [], currency: "USD" });
    const state = await buildCloudState(db, { now: () => NOW });
    const card = state.approvals.pending.find((p) => p.dispatch_id === "DSIM1")!;
    expect(card.customer).toMatchObject({ customer_id: "C1", name: "Test Aziz", channel: "whatsapp" });
    // the inquirer's stored, first and last name and bare username, and the recipient's name
    expect(card.inquiry_text_redacted).toBe("Hi, [NAME] [NAME] here ([NAME]), Camry 2020? [NAME] sent me");
    // the recipient's own inquiry as before
    expect(state.approvals.pending.find((p) => p.dispatch_id === "D1")!.inquiry_text_redacted).toBe("Sorento 2021 please, call me [PHONE] or [EMAIL]");
    const all = JSON.stringify(state.approvals);
    for (const s of [SEED_TG.username, SEED_TG.first_name, SEED_TG.last_name]) expect(all, s).not.toContain(s);
  });

  it("MESSAGE_DRAFT for a Telegram customer is refused before the window check, without template wording; WhatsApp drafts are unchanged", async () => {
    await seed();
    await seedTelegram(db);
    // the Telegram customer wrote 20 minutes ago: no window would refuse it
    request("draftTg00001", { kind: "MESSAGE_DRAFT", customer_id: C, text: "We have the Camry." });
    request("draftWa00001", { kind: "MESSAGE_DRAFT", customer_id: "C1", text: "PI attached." });
    expect(await pass()).toMatchObject({ requests: 2, ok: 1, rejected: 1 });
    expect(done("draftTg00001")).toMatchObject({ ok: false, error: TG_DRAFT_REFUSAL });
    expect(done("draftWa00001")?.ok).toBe(true);
    // two days later both windows are closed: the Telegram answer is still the Telegram one
    request("draftTg00002", { kind: "MESSAGE_DRAFT", customer_id: C, text: "hello" });
    await pass(() => new Date("2026-10-13T03:00:00.000Z"));
    expect(done("draftTg00002")).toMatchObject({ ok: false, error: TG_DRAFT_REFUSAL });
    for (const id of ["draftTg00001", "draftTg00002"]) expect(done(id)!.error, id).not.toMatch(/템플릿|24시간/);
    const rows = await new CrmRepository(db).listDispatches();
    expect(rows.map((d) => d.dispatch_id).sort()).toEqual(["D1", "draft-draftWa00001"]);
  });

  it("a Telegram dispatch cannot be approved (DispatchApprovals, DISPATCH_APPROVE, the admin screen): refused, nothing enqueued; rejecting it works", async () => {
    await seed();
    await seedTelegram(db);
    const crm = new CrmRepository(db);
    await crm.recordDispatch({ dispatch_id: "DTG1", inquiry_id: null, channel: "telegram", created_at: "2026-10-11T02:50:00Z", kind: "draft", subject: "직접 작성", body: "We have the Camry.", recipient_ids: [C], lot_keys: [] });
    await expect(new DispatchApprovals(crm, () => NOW.toISOString()).approve("DTG1", { by: "kim" })).rejects.toMatchObject({ name: "SendUnavailableError", message: TG_APPROVE_REFUSAL });
    request("reqTgAppr001", { kind: "DISPATCH_APPROVE", dispatch_id: "DTG1" });
    await pass();
    expect(done("reqTgAppr001")).toMatchObject({ ok: false, error: TG_APPROVE_REFUSAL });
    expect((await db.query("SELECT 1 FROM crm_outbox")).rows).toHaveLength(0);
    // the approval card: the customer with the id tail, the channel; the inquiry text masked
    const card = (gcs.json(STATE_FILES.approvals) as CloudApprovals).pending.find((p) => p.dispatch_id === "DTG1")!;
    expect(card.customer).toEqual({ customer_id: C, name: "Rustam Testov", phone_last4: null, tg_last4: "1234", lang: "ru", channel: "telegram" });
    // the admin screen says so on the card and answers an approval with the refusal
    const admin = await adminServer();
    try {
      const page = (await admin.call("GET", "/approvals")).text;
      expect(page).toContain("채널 Telegram");
      expect(page).toContain("Telegram 발송은 아직 없습니다 — 반려하세요");
      expect(page).toContain(">승인 — 보내기</button>"); // the button text stays
      expect(page.match(/Telegram 발송은 아직 없습니다/g)).toHaveLength(1); // only the Telegram card
      const token = /name="csrf" value="([^"]+)"/.exec(page)![1]!;
      const res = await admin.call("POST", "/approvals/decide", new URLSearchParams({ csrf: token, dispatch_id: "DTG1", decision: "approve", by: "kim" }).toString());
      expect(res.status).toBe(400);
      expect(res.text).toContain(TG_APPROVE_REFUSAL);
      expect((await db.query("SELECT 1 FROM crm_outbox")).rows).toHaveLength(0);
      expect((await admin.call("POST", "/approvals/decide", new URLSearchParams({ csrf: token, dispatch_id: "DTG1", decision: "reject", by: "kim" }).toString())).status).toBe(303);
      expect((await crm.listDispatches()).find((d) => d.dispatch_id === "DTG1")!.status).toBe("rejected");
    } finally {
      await admin.close();
    }
    // WhatsApp approvals are unchanged
    request("reqWaAppr001", { kind: "DISPATCH_APPROVE", dispatch_id: "D1" });
    await pass();
    expect(done("reqWaAppr001")?.ok).toBe(true);
  });

  it("targeting never offers on Telegram: the channel is not registered", () => {
    const cfg = AgentConfig.parse({});
    const customer = Customer.parse({ customer_id: C, name: "Rustam Testov", channel: "telegram" });
    expect(channelDecision(customer, NOW.toISOString(), NOW.toISOString(), cfg)).toEqual({ customer_id: C, channel: "telegram", eligible: false, reason: "CHANNEL_NOT_REGISTERED" });
    expect(cfg.channels).not.toContain("telegram");
  });

  it("customerAliases: stored, WhatsApp profile and Telegram names (username without @), never a placeholder", async () => {
    await seed();
    await seedTelegram(db);
    const crm = new CrmRepository(db);
    await new MessageRepository(db).touchWindow("C1", "2026-10-11T01:00:00Z", "Aziz Profile");
    await crm.upsertCustomer({ customer_id: "CWA-unnamed", name: "WhatsApp user", channel: "whatsapp" });
    await crm.upsertCustomer({ customer_id: "CTG-unnamed", name: "Telegram …0001", channel: "telegram" });
    const names = await customerAliases(db, ["C1", C, "CWA-unnamed", "CTG-unnamed", "C-missing"]);
    expect(Object.fromEntries(names)).toEqual({ C1: ["Test Aziz", "Aziz Profile"], [C]: ["Rustam Testov", "Rustam", "Testov", SEED_TG.username] });
    expect([...(await customerAliases(db, null)).keys()].sort()).toEqual(["C1", C]);
    expect(await customerAliases(db, [])).toEqual(new Map());
  });

  it("admin screen: the Telegram row (TG …1234, no phone), the echo label, edited / deleted marks, no sending before 0.9.1; WhatsApp customers as before", async () => {
    const { inbound } = await seed();
    const tg = await seedTelegram(db);
    // the customer sent /stop on Telegram (the worker records the withdrawal with channel telegram)
    await new MessageRepository(db).addConsent({ customer_id: C, channel: "telegram", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: tg.inbound, recorded_by: "tg-worker", at: "2026-10-11T02:45:00Z" });
    const admin = await adminServer();
    try {
      const thread = (await admin.call("GET", `/messages/thread?customer=${C}&focus=${tg.edited}`)).text;
      for (const s of [
        "Telegram 자동 등록", "<b>Telegram</b><span><span class=\"mono\">TG …1234</span> <span class=\"muted\">· Business 연결</span>", "(연결: Telegram ID · Telegram 사용자 이름)",
        "<bdi>Rustam Testov</bdi> <span class=\"muted\">(Telegram 프로필에서 추출)</span>", "<b>발송</b>", "Telegram 발송은 0.9.1 부터 — Telegram Web 에서 답하세요 — 고객의 마지막 메시지 10-11 11:40 KST",
        "수신 3 · 발신 0 · 회사 Telegram 계정 1 · 미처리 3", "회사 Telegram 계정에서 보냄 (직원) · 분류 안 함", "수정됨 10-11 11:05", "삭제됨 10-11 11:21", "고치기 전 내용 1개", "Camry 2019 price please?",
        "대화 <span class=\"muted\">· Telegram · 4건</span>", "Telegram 전체 — 수신 거부 (10-11 11:45)",
      ]) expect(thread, s).toContain(s);
      // (the original texts are shown here, and only here - the username in a text included; never the whole id)
      for (const s of ["WhatsApp", "휴대폰 앱", "+998", "템플릿", "24시간 창", String(SEED_TG.user_id)]) expect(thread, s).not.toContain(s);
      // the staff reply's classification card names the company account
      expect((await admin.call("GET", `/messages/thread?focus=${tg.echo}`)).text).toContain("회사 Telegram 계정에서 보낸 메시지(직원 · 자동 · 예약 메시지 · 봇)는 분류하지 않습니다.");
      // the list: TG …1234 instead of a number, the marks, the names masked in previews
      const list = (await admin.call("GET", "/messages?state=all")).text;
      for (const s of ["ru", "TG …1234", "Telegram (직원)", "수정됨 10-11 11:05", "삭제됨 10-11 11:21", "[NAME] again: is the Camry still there?", "<option value=\"telegram\">Telegram</option>"]) expect(list, s).toContain(s);
      for (const s of [String(SEED_TG.user_id), `${SEED_TG.username} again`]) expect(list, s).not.toContain(s);
      // the WhatsApp customer's card is unchanged
      const wa = (await admin.call("GET", `/messages/thread?focus=${inbound}`)).text;
      for (const s of ["<b>WhatsApp</b>", "+998 ••• 4567", "<b>24시간 창</b>", "수신 2 · 발신 1 · 휴대폰 앱 0 · 미처리 2"]) expect(wa, s).toContain(s);
      expect(wa).not.toContain("Telegram");
    } finally {
      await admin.close();
    }
  });

  it("admin screen: who sent a Telegram echo (직원 · 자동 · 예약 메시지 · 봇), a customer's automatic reply marked, no 수정됨 on a moved live location, the shared-phone row the same on both cards, the Telegram rules (TGAPI-5 · SCR-2 · SCR-5 · SCR-6 · SCR-7)", async () => {
    await seed();
    const tg = await seedTelegram(db);
    const more = await seedTelegramSenders(db);
    // the Telegram customer shared their own contact card and its number is the WhatsApp customer's: a candidate, never a link
    await new MessageRepository(db).addMergeCandidate(C, "C1", "tg_contact_phone", tgExternalId(SEED_TG.owner_user_id, SEED_TG.user_id, 26));
    // an edit replaced the photo with a document: the worker keeps the earlier item with that version (data.edits[].media)
    const replaced = (await new MessageRepository(db).insertMessage({
      channel: "telegram", external_id: tgExternalId(SEED_TG.owner_user_id, SEED_TG.user_id, 27), direction: "in", source: "live", customer_id: C, type: "document", sent_at: "2026-10-11T02:17:00Z",
      text: "price list", media: [{ kind: "document", mime_type: "application/pdf", size: 2000, file_unique_id: "AgADnew", filename: "price_list.pdf" }] as never, state: "open",
      data: { business: true, edited_at: "2026-10-11T02:18:00Z", edits: [{ at: "2026-10-11T02:17:00.000Z", text: "price list", media: { kind: "image", mime_type: "image/jpeg", size: 1000, file_unique_id: "AgADold", stored: true } }] },
    }))!;
    /** One bubble of a thread page, by message id. */
    const bubbleOf = (html: string, id: string) => {
      const at = html.indexOf(`id="m-${id}"`);
      const next = html.indexOf('<div class="msg ', at + 1);
      return html.slice(at, next < 0 ? undefined : next);
    };
    /** A bubble's meta line in a thread page, by message id. */
    const meta = (html: string, id: string) => {
      const at = html.indexOf(`id="m-${id}"`);
      expect(at, id).toBeGreaterThan(0);
      const from = html.indexOf('<div class="meta">', at);
      return html.slice(from, html.indexOf("</div>", from));
    };
    /** A list row, by the message id its links focus. */
    const row = (html: string, id: string) => html.split("<tr").find((r) => r.includes(`focus=${id}`)) ?? "";
    const admin = await adminServer();
    try {
      const thread = (await admin.call("GET", `/messages/thread?customer=${C}&focus=${more.autoIn}`)).text;
      // the company side: staff, the account's automatic message (also under the earlier name data.away), the bot
      expect(meta(thread, tg.echo)).toContain("회사 Telegram 계정에서 보냄 (직원) · 분류 안 함");
      for (const id of [more.auto, more.away]) expect(meta(thread, id), id).toContain("회사 Telegram 계정에서 보냄 (자동 · 예약 메시지) · 분류 안 함");
      expect(meta(thread, more.bot)).toContain("회사 Telegram 계정에서 보냄 (봇) · 분류 안 함");
      expect(thread).not.toContain("부재 중");
      // the customer's own account answered by itself: marked, classified, explained on its card; not on their own messages
      expect(meta(thread, more.autoIn)).toContain('수신 · <span class="warn">자동 응답</span>');
      expect(meta(thread, tg.inbound)).not.toContain("자동 응답");
      expect(thread).toContain("고객 계정이 자동으로 보낸 메시지(부재 · 인사 · 예약 메시지)입니다 — 분류는 하지만 문의로 만들지 않고 고객 언어 판별에도 쓰지 않습니다.");
      // a live location's moves are not edits; a changed text is
      expect(meta(thread, more.live)).not.toContain("수정됨");
      expect(meta(thread, tg.edited)).toContain("수정됨 10-11 11:05");
      // the version before an attachment was replaced names the earlier attachment
      const history = bubbleOf(thread, replaced);
      expect(history).toContain('📎 문서 (<bdi>price_list.pdf</bdi>)');
      expect(history).toContain('고치기 전 내용 1개</summary><ol class="muted" style="margin:4px 0; padding-left:18px"><li><span class="muted">10-11 11:17</span> <span dir="auto">price list</span> <span class="att">📎 이미지</span> <span class="muted">(바꾸기 전 첨부)</span></li></ol>');
      expect(bubbleOf(thread, tg.edited)).not.toContain("바꾸기 전 첨부");
      expect(thread).toContain("수신 6 · 발신 0 · 회사 Telegram 계정 4 · 미처리 6");
      // the shared phone: the same sentence on both customers' cards (the stored pair has no direction)
      const phoneRow = (other: string) => `이 고객과 다른 고객(<span class="mono">${other}</span>)이 같은 전화번호로 이어집니다(Telegram 에서 공유한 연락처 카드) — 자동으로 합치지 않았습니다`;
      expect(thread).toContain(phoneRow("C1"));
      const wa = (await admin.call("GET", "/messages/thread?customer=C1")).text;
      expect(wa).toContain(phoneRow(C));
      for (const page of [thread, wa]) expect(page).not.toContain("고객 본인의 전화번호가");
      // TG_RULES: the username is never shown nor used to find the customer; the app language only when ko · ru · ar
      for (const s of [
        "@사용자 이름은 바뀔 수 있어 고객을 찾는 데 쓰지 않고 화면에도 보이지 않습니다(메시지 속 이름 가리기에만 씀)",
        "언어 = 고객 앱의 언어 설정이 한국어 · 러시아어 · 아랍어이면 그 언어, 그 밖에는 첫 문자 메시지에서 판별(/start 같은 봇 명령은 빼고)",
        "회사 계정에서 보낸 메시지(직원 · 자동 · 예약 메시지 · 봇)는 분류하지 않습니다",
      ]) expect(thread, s).toContain(s);
      expect(thread).not.toContain("표시용으로만");
      // the list: the sender per echo, the customer's automatic reply marked, no 수정됨 on the live location
      const list = (await admin.call("GET", "/messages?state=all")).text;
      expect(row(list, tg.echo)).toContain("Telegram (직원)");
      for (const id of [more.auto, more.away]) expect(row(list, id), id).toContain("Telegram (자동 · 예약 메시지)");
      expect(row(list, more.bot)).toContain("Telegram (봇)");
      expect(row(list, more.autoIn)).toContain('<div class="muted">자동 응답</div>');
      expect(row(list, more.live)).not.toContain("수정됨");
      expect(row(list, tg.edited)).toContain("수정됨 10-11 11:05");
    } finally {
      await admin.close();
    }
  });

  it("admin screen: Claude 재분류 of a Telegram message masks the Telegram names (stored, first / last name, username)", async () => {
    await seed();
    const tg = await seedTelegram(db);
    const sent: Array<{ text: string; names: readonly string[] }> = [];
    const fake: ClaudeMessageLabeler = {
      async classify(text, names) {
        sent.push({ text, names });
        return hitsFromExtraction({ labels: [{ label: "inquiry.price", confidence: 0.8, evidence: [], objects: [], parts: [], transfer: null, topic: null, opt_out_scope: null }] }, text);
      },
    };
    const admin = await adminServer({ messageLabeler: () => fake });
    try {
      const cfg = await admin.store.loadConfig();
      await admin.store.saveConfig({ ...cfg, use_llm: true, llm_api_key_sha256: `sha256:${"0".repeat(64)}` }, { keepAdminSettings: true });
      const page = (await admin.call("GET", `/messages/thread?focus=${tg.inbound}`)).text;
      const token = /name="csrf" value="([^"]+)"/.exec(page)![1]!;
      const res = await admin.call("POST", "/messages/claude", new URLSearchParams({ csrf: token, id: tg.inbound, by: "kim" }).toString());
      expect(res.status).toBe(303);
      expect(sent.map((x) => x.names)).toEqual([["Rustam Testov", "Rustam", "Testov", SEED_TG.username]]);
    } finally {
      await admin.close();
    }
  });
});
