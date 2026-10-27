/**
 * The bucket bridge (cloud/bridge.ts) against a local GCS mock and PGlite: the state files the Apps Script reads
 * (shape, redaction), the requests it writes (approve / reject / relabel / state and every refusal), change-only
 * uploads, the metadata token cache and the `crm cloud-sync` command; and a Telegram customer (kit 0.9.0, receive
 * only) on every screen: the exported fields, the names masked, the draft and approval refusals, the admin screen.
 * Kit 0.10.0: buyers.json (the ERP mirror, written directly into the crm_erp_* tables), the whole numbers only for
 * linked customers (Q91), the buyer requests, Telegram drafts and approvals with TG_SEND_ENABLED on and off, the ERP
 * sync's force flag and the deal suggestions (Q94). Synthetic data only.
 */
import { mkdtempSync, readdirSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { AaaNormBackend } from "../src/cloud/aaa-norm.js";
import {
  auctionNote, AUTO_SEARCH_PER_PASS, AUTO_SEARCH_WITHDRAWN, autoSearchFromEnv, autoSearchId, buildCloudState, checkRequest, CloudBridge, DEAL_NEEDS_INQUIRY, INQUIRY_SEARCH_NO_MQ, internalPrice, MARK_INQUIRY_MISSING, MARK_INQUIRY_OTHER, markNotFound, parseApprovers, passLine, PI_FROM_ERP, REQUEST_KINDS, STAGE_TABLE_OLD, STATE_FILES, testFileName, TESTS_PREFIX,
  type CloudApprovals, type CloudBridgeOptions, type CloudDone, type CloudMessages, type CloudSummary, type ErpSyncLike,
} from "../src/cloud/bridge.js";
import { buildCustomers, type CloudCustomers } from "../src/cloud/customers.js";
import { buildBuyers, MAX_BUYERS, MAX_CONTRACTS, TG_STALE_ERROR, type CloudBuyers } from "../src/cloud/buyers.js";
import { relinkBuyers, TG_CONTACT_DECIDED_ELSEWHERE } from "../src/buyers/link.js";
import { missingEchoLine, TG_STATUS_STALE_MS, writeTgAccountStatus } from "../src/telegram/user/status.js";
import type { TgUserApi } from "../src/telegram/user/api.js";
import { TgSender } from "../src/telegram/user/sender.js";
import { fallbackNote, InquiryExporter, type CloudInquiries, type CloudInquiry, type CloudTestFile } from "../src/cloud/inquiries.js";
import { NO_LISTING_WINDOW_EMPTY_TEXT, NO_LISTING_WINDOW_TEXT } from "../src/cloud/mq-backend.js";
import { GcsClient, GcsError, metadataTokenProvider } from "../src/cloud/gcs.js";
import { MqBackend } from "../src/cloud/mq-backend.js";
import { AmqpSearchClient } from "../src/mq/client.js";
import { ReleaseAwareEmbedder, ReleaseTracker } from "../src/mq/release.js";
import { RoundTracker } from "../src/mq/rounds.js";
import { AgentConfig, Customer, SearchRequest, SearchResponse, type LotPrice } from "@crm/contracts";
import { FakeBroker } from "./helpers/fake-amqp.js";
import { startAdminServer } from "../src/admin/server.js";
import { customerAliases } from "../src/messages/aliases.js";
import { buyerNameFor } from "../src/messages/templates.js";
import { hitsFromExtraction, type ClaudeMessageLabeler } from "../src/messages/claude.js";
import { QUEUE_LABELS } from "../src/trial/hits.js";
import { RuleBasedInquiryParser } from "../src/parser/rules.js";
import { CrmRepository, DealRepository, MessageRepository, SettingsStore, type Db } from "../src/storage/index.js";
import { BUYER_WITHDRAWN, DispatchApprovals, SEND_CANCEL_TOO_LATE, SEND_CANCELLED, telegramSendFromEnv } from "../src/v6/approvals.js";
import { createHash } from "node:crypto";
import { SEND_NOW_DIFFERS, SEND_NOW_HELD, SEND_NOW_KINDS_ONLY, SEND_NOW_NOTE, SEND_NOW_PROPOSAL, SEND_NOW_WEB_ONLY, SEND_NOW_WHATSAPP, sendNowHeld, SHOWN_SHA_MISSING } from "../src/cloud/bridge.js";
import { WebUserRepository, WEB_APPROVAL_REFUSED } from "../src/storage/web-users.js";
import { channelDecision } from "../src/v6/channels.js";
import { KIT_VERSION } from "../src/version.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { AAA_DATE as AAA_FIXTURE_DATE, AAA_FIXTURE_DIR, AAA_LIVE_DATE, putAaaDay, seedCloud, seedTelegram, seedTelegramMedia, seedTelegramSenders, SEED_EMAIL, SEED_KEY, SEED_PHONE, SEED_TG } from "./helpers/cloud-seed.js";
import type { ThumbList, ThumbSource } from "../src/x5/thumbs.js";
import { gunzipSync, gzipSync } from "node:zlib";
import { TelegramRepository, tgExternalId } from "../src/storage/telegram.js";
import { ThumbJobRepository } from "../src/storage/photo-thumbs.js";
import { AdhocSearchRepository } from "../src/storage/adhoc-searches.js";
import { THUMBS_OFF } from "../src/cloud/thumbs.js";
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
      counts: {
        pending_approvals: 1, messages_today: 1, unprocessed: 2, by_category: { inquiry: 1, demand_file: 0, demand_document: 0, transfer_fund: 0, other: 0 }, inquiries_today: 1, tests: 0, deals_active: 0,
        deals_by_status: { open: 0, hold: 0, done: 0, cancelled: 0 }, // kit 0.12.8
        // kit 0.12.6: the two messages of the last 48 hours wait for Claude's stage reading
        stages: { claude: 0, manual: 0, corrected: 0, today: 0, pending: 2, failed: 0 },
      },
      // kit 0.12.11: no Telegram on this VM yet (no worker file read here)
      telegram_receive: {
        worker: "none", worker_at: null, bot_ok: null, business_mode: null, webhook: null, webhook_error_at: null, api_error: null,
        connections: { allowed: 0, pending: 0, disabled: 0, allowed_off: 0 }, held: 0, held_days: null, parked: 0, last_update_at: null, media_failed: 0, missed_chats: null,
      },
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
        auction_note: null, // the auction is tomorrow (kit 0.12.9: a note only on the auction day or after it with no result)
      },
    ]);
    expect(state.approvals.recent_decided).toEqual([]);
    // the whole export: no full number, no e-mail, no original sentence with them
    const all = JSON.stringify(state);
    for (const s of [PHONE, PHONE.slice(1), EMAIL, "call me +998"]) expect(all, s).not.toContain(s);
  });

  it("summary.json telegram_receive (kit 0.12.11, owner 2026-10-26 ② \"고객 메세지 수신 불가\"): the tg-worker's file and the database - states, counts and times only, never the bot's username, the webhook's URL, Telegram's error text or a customer; unchanged while nothing changes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-tg-receive-"));
    try {
      const file = join(dir, "status.json");
      const receive = async () => (await buildCloudState(db, { now: () => NOW, tgStatusFile: file })).summary.telegram_receive!;
      const NONE = {
        worker: "none", worker_at: null, bot_ok: null, business_mode: null, webhook: null, webhook_error_at: null, api_error: null,
        connections: { allowed: 0, pending: 0, disabled: 0, allowed_off: 0 }, held: 0, held_days: null, parked: 0, last_update_at: null, media_failed: 0, missed_chats: null,
      };
      // no file (no bot token yet, or the worker is starting)
      expect(await receive()).toEqual(NONE);
      // the company account allowed (its connection on); a stranger waiting with two held updates; an allowed account's
      // connection switched off; one update the worker gave up on; a customer's photo it could not fetch
      const tg = new TelegramRepository(db);
      const { inbound } = await seedTelegram(db);
      await tg.upsertConnection({ connection_id: "test-conn-mine", owner_user_id: SEED_TG.owner_user_id, is_enabled: true });
      await tg.upsertConnection({ connection_id: "test-conn-old", owner_user_id: SEED_TG.owner_user_id, is_enabled: false });
      await tg.upsertConnection({ connection_id: "test-conn-stranger", owner_user_id: 7000000002, is_enabled: true });
      await tg.setOwner(SEED_TG.owner_user_id, "allowed", "test");
      await db.query(
        `INSERT INTO crm_tg_inbox (update_id, raw, received_at, held_connection, held_at, parked_at) VALUES
           (1, 'x', '2026-10-11T02:41:00Z', 'test-conn-stranger', '2026-10-11T02:41:00Z', NULL), (2, 'x', '2026-10-11T02:42:00Z', 'test-conn-stranger', '2026-10-11T02:42:00Z', NULL),
           (3, 'x', '2026-10-11T02:43:00Z', NULL, NULL, '2026-10-11T02:50:00Z')`,
      );
      await db.query("INSERT INTO crm_tg_media (message_id, idx, file_id, file_unique_id, kind, status) VALUES ($1, 0, 'test-file-id-a-not-real', 'test-uniq-a', 'photo', 'failed')", [inbound]);
      // the account's session counted two customer chats the bot never delivered
      await writeTgAccountStatus(db, {
        connected: true, account: { first_name: "G9 Test", username: null, user_id_last4: "0001" }, business: { state: "allowed", others_last4: [] }, missed_chats: 2, missed_checked_at: NOW.toISOString(),
        contacts_synced_at: null, contacts: null, send_enabled: false, sent_today: 0, queued: 0, failed_24h: 0, stopped_until: null, error: null, at: NOW.toISOString(),
      });
      const worker = (over: Record<string, unknown> = {}) =>
        writeFileSync(file, JSON.stringify({
          at: NOW.toISOString(),
          bot: { username: "g9_example_bot", business: true },
          webhook: { set: true, ours: true, pending: 4, last_error_at: "2026-10-11T02:45:00.000Z", last_error: "Wrong response from the webhook: 502 Bad Gateway https://relay-test.example.run.app/x", error_kind: null },
          connections: { allowed: 9, pending: 9, denied: 9, disabled: 9, allowed_off: 9, can_reply: 0, extra_rights: 0 },
          inbox: { pending: 9, held: 9, parked: 9 }, media: { pending: 9, failed: 9, too_large: 9 }, last_update_at: "2020-01-01T00:00:00.000Z", held_days: 7,
          ...over,
        }));
      worker();
      const r = await receive();
      // the counts from the database (not the file's), Telegram's facts and the worker's TG_HELD_DAYS from the file; the
      // company account's old connection is off next to one that is on: no allowed account without a connection on
      expect(r).toEqual({
        worker: "ok", worker_at: null, bot_ok: true, business_mode: true, webhook: "ok", webhook_error_at: "2026-10-11T02:45:00.000Z", api_error: null,
        connections: { allowed: 1, pending: 1, disabled: 1, allowed_off: 0 }, held: 2, held_days: 7, parked: 1, last_update_at: "2026-10-11T02:43:00.000Z", media_failed: 1, missed_chats: 2,
      });
      const text = JSON.stringify(r);
      for (const x of ["g9_example_bot", "relay-test", "502", "Bad Gateway", String(SEED_TG.owner_user_id), String(SEED_TG.user_id), "7000000002", "test-conn", "test-uniq"]) expect(text, x).not.toContain(x);
      // the worker wrote its file again a minute later: nothing in the block changed
      worker({ at: new Date(NOW.getTime() - 60_000).toISOString() });
      expect(await receive()).toEqual(r);
      // and so the bridge does not upload summary.json again for it
      const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, tgStatusFile: file });
      expect((await b.runOnce()).uploaded).toContain("summary");
      expect((gcs.json(STATE_FILES.summary) as CloudSummary).telegram_receive).toEqual(r);
      worker();
      expect((await b.runOnce()).uploaded).not.toContain("summary");
      // another program's webhook; none registered; a token Telegram refuses (before any getMe answer)
      worker({ webhook: { set: true, ours: false, pending: 0, last_error_at: null, last_error: null, error_kind: null } });
      expect(await receive()).toMatchObject({ webhook: "other", webhook_error_at: null });
      worker({ webhook: { set: false, ours: false, pending: 0, last_error_at: null, last_error: null, error_kind: "NETWORK" } });
      expect(await receive()).toMatchObject({ webhook: "none", api_error: "NETWORK", bot_ok: true });
      worker({ bot: null, webhook: { set: null, ours: null, pending: null, last_error_at: null, last_error: null, error_kind: "AUTH" } });
      expect(await receive()).toMatchObject({ bot_ok: false, business_mode: null, webhook: null, api_error: "AUTH" });
      worker({ bot: { username: "g9_example_bot", business: false }, webhook: { set: true, ours: true, pending: 0, error_kind: "bad kind\u001b" } });
      expect(await receive()).toMatchObject({ business_mode: false, api_error: null });
      // the worker stopped 11 minutes ago: when, and nothing of its stale facts; a file that is not JSON: none
      const stopped = new Date(NOW.getTime() - 11 * 60_000).toISOString();
      worker({ at: stopped });
      expect(await receive()).toMatchObject({ worker: "stale", worker_at: stopped, bot_ok: null, business_mode: null, webhook: null, webhook_error_at: null });
      writeFileSync(file, "{not json");
      expect(await receive()).toMatchObject({ worker: "none", worker_at: null, held: 2, held_days: null });
      // (review) the company account switched its connection off: the allowed account has none on - and a worker file of
      // another shape gives no TG_HELD_DAYS
      worker({ held_days: "7" });
      await tg.upsertConnection({ connection_id: "test-conn-mine", owner_user_id: SEED_TG.owner_user_id, is_enabled: false });
      expect(await receive()).toMatchObject({ connections: { allowed: 0, pending: 1, disabled: 2, allowed_off: 1 }, held_days: null });
      // the session's count only while its row is fresh
      await db.query(`UPDATE crm_tg_account_status SET data = data || '{"at": "${new Date(NOW.getTime() - TG_STATUS_STALE_MS).toISOString()}"}'::jsonb`);
      expect((await receive()).missed_chats).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
    expect(first).toMatchObject({ requests: 0, uploaded: ["approvals", "messages", "inquiries", "customers", "buyers", "templates", "web_pages", "photo_info", "photo_picks", "marks", "summary"], pending_approvals: 1, messages: 2, inquiries: 1, customers: 1, deals: 0, buyers: 0 });
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts.pending_approvals).toBe(1);
    expect((gcs.json(STATE_FILES.messages) as CloudMessages).messages).toHaveLength(2);
    expect((gcs.json(STATE_FILES.approvals) as CloudApprovals).pending).toHaveLength(1);
    expect(gcs.objects.get(STATE_FILES.summary)!.contentType).toContain("application/json");
    // nothing changed (a later time only changes generated_at): nothing written
    const later = bridge({ now: () => new Date(NOW.getTime() + 60_000) });
    expect((await later.runOnce()).uploaded).toEqual([]); // a new process compares with the bucket
    expect((await b.runOnce()).uploaded).toEqual([]);
    expect([gcs.writes(STATE_FILES.summary), gcs.writes(STATE_FILES.messages), gcs.writes(STATE_FILES.approvals), gcs.writes(STATE_FILES.inquiries), gcs.writes(STATE_FILES.customers), gcs.writes(STATE_FILES.buyers)]).toEqual([1, 1, 1, 1, 1, 1]);
    // a state change: messages, customers (open count) and summary (unprocessed count) change, approvals not
    await new MessageRepository(db).setState(inbound, { state: "doing", by: "kim" });
    expect((await b.runOnce()).uploaded).toEqual(["messages", "customers", "summary"]);
    expect(passLine(await b.runOnce())).toBe("cloud-sync requests=0 ok=0 rejected=0 deferred=0 uploaded=- pending_approvals=1 messages=2 inquiries=1 customers=1 deals=0 auto_moves=0 buyers=0");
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

  it("MESSAGE_STAGE (kit 0.12.6): staff's stage of a conversation message, kept as the training label next to Claude's reading - never a deal move; messages.json and summary.json follow", async () => {
    const { inbound, outbound } = await seed();
    await db.query("INSERT INTO crm_message_stages (message_id, claude_stage, claude_confidence, claude_evidence, claude_model, claude_via, claude_at) VALUES ($1, 1, 0.7, '[]', 'claude-opus-5-5', 'live', $2)", [inbound, NOW.toISOString()]);
    request("reqMsgStage1", { kind: "MESSAGE_STAGE", message_id: inbound, stage: 3 });
    request("reqMsgStage2", { kind: "MESSAGE_STAGE", message_id: outbound, stage: 0 });
    request("reqMsgStage3", { kind: "MESSAGE_STAGE", message_id: "M-missing", stage: 2 });
    request("reqMsgStage4", { kind: "MESSAGE_STAGE", message_id: inbound, stage: 14 });
    await bridge().runOnce();
    const answers = (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, done(id) === null ? "(none)" : done(id)!.ok ? "ok" : done(id)!.error]));
    expect(answers(["reqMsgStage1", "reqMsgStage2", "reqMsgStage3", "reqMsgStage4"])).toEqual({
      reqMsgStage1: "ok",
      reqMsgStage2: "ok",
      reqMsgStage3: "메시지가 없습니다",
      reqMsgStage4: "메시지 단계는 0(해당 없음) ~ 13 입니다",
    });
    const rows = await db.query<{ message_id: string; claude_stage: number | null; manual_stage: number; manual_by: string; manual_request: string }>(
      "SELECT message_id, claude_stage, manual_stage, manual_by, manual_request FROM crm_message_stages ORDER BY manual_request",
    );
    expect(rows.rows).toEqual([
      { message_id: inbound, claude_stage: 1, manual_stage: 3, manual_by: `apps-script:${APPROVER}`, manual_request: "reqMsgStage1" },
      { message_id: outbound, claude_stage: null, manual_stage: 0, manual_by: `apps-script:${APPROVER}`, manual_request: "reqMsgStage2" },
    ]);
    const exported = (gcs.json(STATE_FILES.messages) as CloudMessages).messages;
    expect(exported.find((m) => m.message_id === inbound)!.stage).toEqual({ no: 3, by: "staff", claude_no: 1, conf: 0.7, why: [] });
    expect(exported.find((m) => m.message_id === outbound)!.stage).toEqual({ no: 0, by: "staff", claude_no: null, conf: null, why: [] });
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts.stages).toEqual({ claude: 1, manual: 2, corrected: 1, today: 1, pending: 0, failed: 0 });
    expect((await db.query("SELECT 1 FROM crm_deals")).rows).toEqual([]);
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
    // the buyer relink (a transaction too) fails once and waits for its next interval
    expect(lines).toEqual([
      "cloud-sync request reqBroken001 error=TypeError attempt=1", "cloud-sync relink error=TypeError",
      "cloud-sync request reqBroken001 error=TypeError attempt=2", "cloud-sync request reqBroken001 error=TypeError attempt=3",
    ]);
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

  it("runs an inquiry test against the AAA norm/ days from today (kit 0.12.8 - no date: 진행 중 · 예정 전체): hits, decisions, result file, .done pointer - and writes nothing to the CRM tables", async () => {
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
    // kit 0.12.10: the 출품 창 before ranking (AAA_SEARCH_CONTRACT §8.3) - the day's sold 쏘렌토 never comes back as a hit
    expect(s).toMatchObject({ backend: "aaa-norm", at: NOW.toISOString(), aaa_date: null, aaa_scope: "진행 중 · 예정 전체 (10-12)", release: `trial-live-${AAA_DATE}_${AAA_DATE}-v6`, codebook: "6.0.0", hits_total: 1, picks: 1, excluded: 0, outcome: "추천 1대", error: null, x2_request: null });
    expect(s.note).toContain("시험 대역 T(문장 임베딩 아님)");
    expect(s.note).toContain("실제 AAA 검색(X2 → X3) 아님");
    expect(s.threshold).toMatch(/^T 유사도 ≥ 0\.400 · 범위 안 1위 0\.\d{3} × 0\.550 → 기준 0\.\d{3}/);
    expect(s.process[0]).toMatch(/^방식 model · 1차 사슬 V/);
    expect(s.x2_filters).toBe("적용 가격  ~ 3,520만 · 연식 2019 ~  · 주행 — · 출품 창: 진행 중 · 예정(출품 확정 전체) · 회차 마감 전 유찰 · 차 1대씩");
    // kit 0.12.8 (owner ⑥): each hit's photo reference - no X5 on this VM, so not asked
    expect(s.hits.map((h) => h.photos)).toEqual(s.hits.map(() => ({ count: null, kept: 0, extracted: 0, state: "off", at: NOW.toISOString() })));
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
    expect(s.hits.some((h) => h.house === "K Car · 1004회 · 2002")).toBe(false);
    // inquiries.json lists the test beside the real inquiry; the summary counts it
    const list = inquiries();
    expect(list.backend).toEqual({ kind: "aaa-norm", bucket: aaaGcs.bucket, dates: [AAA_DATE], latest: AAA_DATE, scope: "진행 중 · 예정 전체 (10-12)", error: null });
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

  it("lists the last 20 tests; the result files stay for the history (kit 0.12.6: 200, 90 days) and each test is in it", async () => {
    for (let i = 1; i <= 22; i++) {
      const id = `reqTrim${String(i).padStart(5, "0")}`;
      gcs.put(`requests/${id}.json`, { schema_version: 1, id, kind: "INQUIRY_TEST", text: `쏘렌토 ${2000 + i}`, actor: APPROVER }, `2026-10-11T02:${String(i).padStart(2, "0")}:00Z`);
    }
    const b = withAaa(null);
    expect(await b.runOnce()).toMatchObject({ requests: 22, ok: 22 });
    const files = [...gcs.objects.keys()].filter((n) => n.startsWith(TESTS_PREFIX)).sort();
    expect(files).toHaveLength(22);
    const list = inquiries();
    expect(list.inquiries).toHaveLength(20);
    expect(list.inquiries.map((e) => e.id)).not.toContain("reqTrim00001");
    // the history: all 22, newest first, who ran each (the screen's account), the redacted text and the counts
    expect(list.adhoc_days).toBe(90);
    expect(list.adhoc).toHaveLength(22);
    expect(list.adhoc[0]).toMatchObject({ search_id: "reqTrim00022", actor: `apps-script:${APPROVER}`, text_redacted: "쏘렌토 2022", backend: "none", error: null });
    expect(list.inquiries.every((e) => e.source === "test")).toBe(true);
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts.tests).toBe(20);
    // the answer still says it was answered; the typed (unredacted) request files are gone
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

  it("kit 0.12.6 review #6: a test run again (a pass that died after the save) answers from its history row - the result file written again from it, a refusal repeated - and never searches again", async () => {
    await seed();
    const bodies: Record<string, Record<string, unknown>> = {
      reqAgain0001: { kind: "INQUIRY_TEST", text: TEXT },
      reqAgain0002: { kind: "INQUIRY_TEST", text: "쏘렌토", date: "2026-10-07" }, // AAA has no such day: refused, kept in the history
    };
    for (const [id, body] of Object.entries(bodies)) request(id, body);
    expect(await withAaa().runOnce()).toMatchObject({ requests: 2, ok: 1, rejected: 1 });
    const first = testFile("reqAgain0001")!;
    const refusal = done("reqAgain0002")!.error!;
    expect(refusal).toMatch(/^2026-10-07 의 AAA 데이터/u);
    // the pass died after the history row was saved, before the claim was finished and the answer written: the claims
    // are taken over after 10 minutes, the request files are still there (the result file even lost)
    for (const [id, body] of Object.entries(bodies)) {
      gcs.objects.delete(`requests/${id}.done.json`);
      request(id, body);
    }
    gcs.objects.delete(testFileName("reqAgain0001"));
    await db.query("UPDATE crm_cloud_requests SET finished_at = NULL, ok = NULL, error = NULL, claimed_at = $1", [new Date(NOW.getTime() - 11 * 60_000).toISOString()]);
    // without the AAA bucket a new search would find nothing (and refuse a date for another reason)
    expect(await withAaa(null).runOnce()).toMatchObject({ requests: 2, ok: 1, rejected: 1 });
    expect(done("reqAgain0001")).toMatchObject({ ok: true, result: testFileName("reqAgain0001") });
    expect(testFile("reqAgain0001")!.inquiry).toEqual(first.inquiry);
    expect(done("reqAgain0002")).toMatchObject({ ok: false, error: refusal });
    const rows = await db.query<{ search_id: string; backend: string; hits_total: number }>("SELECT search_id, backend, hits_total FROM crm_adhoc_searches ORDER BY search_id");
    expect(rows.rows).toEqual([{ search_id: "reqAgain0001", backend: "aaa-norm", hits_total: 1 }, { search_id: "reqAgain0002", backend: "none", hits_total: 0 }]);
  });

  it("kit 0.12.6 review #6: the clean-up after a test is saved is best effort - a failing bucket is logged (its error class) and the test answered; an old search's file goes before its row", async () => {
    // a search older than the history's 90 days, with its result file
    const history = new AdhocSearchRepository(db);
    const old = { at: new Date(NOW.getTime() - 91 * 86_400_000).toISOString(), actor: "apps-script:x", text_redacted: "x", aaa_date: null, backend: "none", hits_total: 0, picks: 0, error: null, result: null, lots: [] };
    await history.save({ search_id: "reqOld000001", ...old });
    gcs.put(testFileName("reqOld000001"), { schema_version: 1, id: "reqOld000001" });
    const real = client();
    const fail = { delete: 0, list: 0 };
    const flaky = {
      list: async (prefix: string) => {
        if (prefix === TESTS_PREFIX && fail.list > 0 && fail.list--) throw new GcsError(`GCS list ${prefix}: HTTP 503`, 503);
        return real.list(prefix);
      },
      getText: real.getText.bind(real),
      putJson: real.putJson.bind(real),
      delete: async (name: string) => {
        if (name === testFileName("reqOld000001") && fail.delete > 0 && fail.delete--) throw new GcsError(`GCS delete ${name}: HTTP 503`, 503);
        return real.delete(name);
      },
    };
    const logs: string[] = [];
    const b = new CloudBridge(db, { store: flaky, approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: (l) => logs.push(l), inquiries: new InquiryExporter({ aaa: null, log: () => {} }) });
    // 1. the old file cannot be deleted: its row stays for the next prune
    fail.delete = 1;
    request("reqClean0001", { kind: "INQUIRY_TEST", text: "쏘렌토" });
    expect(await b.runOnce()).toMatchObject({ requests: 1, ok: 1, deferred: 0 });
    expect(done("reqClean0001")).toMatchObject({ ok: true, result: testFileName("reqClean0001") });
    expect(logs).toContain("cloud-sync tests cleanup error=GcsError");
    expect(gcs.objects.has(testFileName("reqOld000001"))).toBe(true);
    expect((await db.query("SELECT search_id FROM crm_adhoc_searches ORDER BY search_id")).rows.map((r) => (r as { search_id: string }).search_id)).toEqual(["reqClean0001", "reqOld000001"]);
    // 2. the next test's prune deletes the file, then the row; the file list failing is logged, the test answered
    logs.length = 0;
    fail.list = 1;
    request("reqClean0002", { kind: "INQUIRY_TEST", text: "쏘렌토" });
    expect(await b.runOnce()).toMatchObject({ requests: 1, ok: 1, deferred: 0 });
    expect(done("reqClean0002")).toMatchObject({ ok: true, result: testFileName("reqClean0002") });
    expect(logs.filter((l) => l.includes("cleanup"))).toEqual(["cloud-sync tests cleanup error=GcsError"]);
    expect(gcs.objects.has(testFileName("reqOld000001"))).toBe(false);
    expect((await db.query("SELECT search_id FROM crm_adhoc_searches ORDER BY search_id")).rows.map((r) => (r as { search_id: string }).search_id)).toEqual(["reqClean0001", "reqClean0002"]);
    expect(inquiries().adhoc.map((a) => a.search_id)).toEqual(["reqClean0002", "reqClean0001"]);
  });

  it("KOLON picks read like any other since kit 0.12.4 (추천 N대); a search stored by 0.12.3 with KOLON_ONLY still reads - what it was and that a new search sends", async () => {
    await seed();
    const crm = new CrmRepository(db);
    const KOLON = "kolon|1396|ANSEONG|A|1004";
    for (const id of ["QK", "QK2"]) await crm.upsertInquiry({ inquiry_id: id, customer_id: "C1", created_at: "2026-10-11T03:00:00Z", text: "Carnival 2021", source: "whatsapp" });
    // METHOD 3 as kit 0.12.3 stored it: the KOLON pick in lots, the customer to sales with KOLON_ONLY, no dispatch
    await crm.saveSearch({
      search_id: "SK", inquiry_id: "QK", customer_id: "C1", release_id: "r1", created_at: "2026-10-11T03:01:00Z", mode: "model", anything_basis: null, request: {},
      lots: [{ lot_key: KOLON, vis: null, reasons: [] }], excluded: [], relaxed: false, queued_for_sales: [{ customer_id: "C1", reason: "KOLON_ONLY" }],
    } as never);
    // and as 0.12.4 stores it: the KOLON pick goes out (a dispatch plan), nobody to sales
    await crm.saveSearch({
      search_id: "SK2", inquiry_id: "QK2", customer_id: "C1", release_id: "r1", created_at: "2026-10-11T03:02:00Z", mode: "model", anything_basis: null, request: {},
      lots: [{ lot_key: KOLON, vis: null, reasons: [] }], excluded: [], relaxed: false, queued_for_sales: [],
    } as never);
    await withAaa(null).runOnce();
    const list = inquiries();
    const qk = list.inquiries.find((e) => e.id === "QK")!;
    expect(qk.search).toMatchObject({ backend: "mq", picks: 1, outcome: `${QUEUE_LABELS.KOLON_ONLY} — 추천 1대는 내부 확인용` });
    expect(qk.search.outcome).toContain("키트 0.12.3 까지");
    expect(qk.search.outcome).toContain("0.12.4 부터 KOLON 도 1:1 제시에 들어감");
    expect(qk.search.outcome).not.toContain("약관");
    expect(qk.search.hits).toMatchObject([{ house: expect.stringMatching(/^KOLON/), picked: true }]);
    const qk2 = list.inquiries.find((e) => e.id === "QK2")!;
    expect(qk2.search).toMatchObject({ picks: 1, outcome: "추천 1대" });
    expect(qk2.search.hits).toMatchObject([{ house: expect.stringMatching(/^KOLON/), picked: true }]);
    // a K Car pick reads 추천 N대 as before
    expect(list.inquiries.find((e) => e.id === "Q1")!.search.outcome).toBe("추천 1대");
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
    expect(list.backend).toEqual({ kind: "none", bucket: null, dates: [], latest: null, scope: null, error: null });
    const q2 = list.inquiries.find((e) => e.id === "Q2")!;
    expect(q2).toMatchObject({ source: "whatsapp", customer: { customer_id: "C1", name: "Test Aziz", phone_last4: "4567" }, search: { backend: "none", hits: [] } });
    expect(q2.text_redacted).toBe("Need 7 seater Carnival 2021, white, sunroof, no accident, 4WD. I am [NAME]");
    expect(q2.input).toMatchObject({ makes_models: "carnival", year: "2021 ~ 2021", unchecked: "4WD" });
    expect(q2.search.x2_filters).toBe("적용 가격  ~  · 연식 2020 ~ 2022 · 주행 — · 출품 창: 진행 중 · 예정(출품 확정 전체) · 회차 마감 전 유찰 · 차 1대씩");
    // kit 0.12.9 (Q169): no day limit - horizon_days null on the request it would send
    expect((q2.search.x2_request as { filters: { listing: unknown } }).filters.listing).toEqual({ states: ["upcoming", "in_auction", "passed"], horizon_days: null, passed_until: "round_close", dedupe_vis: true });
    // the window it would ask for, from the inquiry's day (kit 0.12.8; open-ended since 0.12.9)
    expect(q2.search.aaa_scope).toBe("진행 중 · 예정 전체 (10-11 ~)");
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
        photos: null, // stored before kit 0.12.8: no photo reference kept with it
      },
    ]);
    const all = JSON.stringify(list);
    for (const x of [SEED_PHONE, SEED_PHONE.slice(1), SEED_EMAIL, "I am Aziz", KEY]) expect(all, x).not.toContain(x);
  });

  it("searches real inquiries without a stored search on the AAA days from today (kit 0.12.8), once per hour and inquiry - no photo reference (a dry run)", async () => {
    await seed();
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: "쏘렌토 디젤 2020년식 이상 예산 4000만원", source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2020, budget_max: 40_000_000 });
    let t = NOW.getTime();
    const now = () => new Date(t);
    const aaa = aaaBackend(now);
    const b = withAaa(aaa, { now });
    expect((await b.runOnce()).uploaded).toContain("inquiries");
    const q2 = inquiries().inquiries.find((e) => e.id === "Q2")!;
    expect(q2.search).toMatchObject({ backend: "aaa-norm", aaa_date: null, aaa_scope: "진행 중 · 예정 전체 (10-12)", picks: 1 });
    expect(q2.search.hits.length).toBeLessThanOrEqual(10);
    expect(q2.search.hits.every((h) => h.photos === null)).toBe(true);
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
    expect(s).toMatchObject({ backend: "mq", release: rel, codebook: "6.0.0", aaa_date: null, aaa_scope: "진행 중 · 예정 전체 (10-11 ~)", hits_total: 1, picks: 1, excluded: 0, outcome: "추천 1대", error: null });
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
    expect(f2).toMatchObject({ backend: "aaa-norm", aaa_date: null, aaa_scope: "진행 중 · 예정 전체 (10-12)", picks: 1 });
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
    const t = (await bare.runTest("reqMqBare001", "쏘렌토", null, NOW, AgentConfig.parse({}))).inquiry;
    expect(t.search).toMatchObject({ backend: "none", error: expect.stringContaining("MQ 검색 잠시 쉼") });
    await mqClient.close();
  });

  it("the inquiry flow in the chat (kit 0.12.6): INQUIRY_SEARCH stores AAA's search (탐색 - the deal at 인쿼리 moves by itself), PROPOSAL_DRAFT offers chosen picks for approval (제시), SEARCH_THUMBS makes a customer-less view job of a search's cars - of a stored search, a live dry run and an ad-hoc search", async () => {
    await seed();
    const crm = new CrmRepository(db);
    await crm.upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: "쏘렌토 디젤 2020년식 이상 예산 4000만원", source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2020, budget_max: 40_000_000 });
    const deals = new DealRepository(db);
    await deals.create({ customer_id: "C1", title: "쏘렌토", by: "kim", at: "2026-10-11T01:30:00.000Z" }); // D-0001 at 인쿼리
    const aaa = aaaBackend();
    const w = await aaa.open();
    const rel = w.world.release.release_id;
    const broker = new FakeBroker();
    // the synthetic day has no VIN: the worker's answer carries a VIS per result, as AAA's X3 does - and (kit 0.12.10:
    // the day's sold 쏘렌토 is outside the 출품 창) a passed 2002 with no 희망가, a hit the CRM excludes (적용 가격 없음)
    broker.serve(broker.workerQueue(rel), async (req) => {
      const r = await w.world.search.search(SearchRequest.parse(req));
      const twin = r.results[0] ? [{ ...r.results[0], rank: r.results.length + 1, lot_key: "kcar|R1004|172|B|2002", price: { ...r.results[0].price, status: "거래 가격 없음" as const, result: "유찰", listing_state: "passed" as const, hope_manwon: null, estimate_manwon: null, hammer_manwon: null } }] : [];
      return ["search.text.response.v1", { ...r, results: [...r.results, ...twin].map((x, i) => ({ ...x, vis: `TV${100_000 + i}` })) }];
    });
    const tracker = new ReleaseTracker(rel);
    const mqClient = new AmqpSearchClient({ connector: broker.connector, tracker, timeoutMs: 500, connectWaitMs: 50, log: () => {} });
    await mqClient.connect();
    const logs: string[] = [];
    const mq = new MqBackend({ client: mqClient, embedder: new ReleaseAwareEmbedder(w.world.embedder, tracker), tLabel: "시험 T", lots: w.world.lotSource, log: () => {} });
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: (l) => logs.push(l), thumbs: { available: true }, inquiries: new InquiryExporter({ mq, log: () => {} }) });
    const answers = (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, done(id) === null ? "(none)" : done(id)!.ok ? "ok" : done(id)!.error]));
    // before any search: the live dry run shows the hits (step 1), nothing to offer yet
    await b.runOnce();
    const q2 = () => inquiries().inquiries.find((e) => e.id === "Q2")!;
    expect(q2()).toMatchObject({ step: 1, offers: [], search: { backend: "mq", stored: false, picks: 1 } });
    const picked = q2().search.hits.find((h) => h.picked)!.vis!;
    const other = q2().search.hits.find((h) => !h.picked)!.vis!;
    request("flowProp0001", { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q2", vis: [picked] });
    // the live dry run's cars have photos too (lots held in memory) - its lot, not an older round of the same car stored
    // in crm_lots (relisted after 유찰: another lot key); Q1's car (NA123456, in crm_lots) is no car of this search (review #2)
    const OLD_KEY = "kcar|R0990|172|B|2001";
    await crm.upsertLot({ vehicle_id: OLD_KEY, lot_key: OLD_KEY, make: "kia", model: "sorento", year: 2021, mileage_km: 45_000, price: 30_000_000, auction_result: "passed", auction_house: "K Car", lot_no: "2001", auction_date: "2026-10-04", vis: picked });
    request("flowThumb001", { kind: "SEARCH_THUMBS", inquiry_id: "Q2", vis: [picked, "NA123456", "ZZZZ0000"] });
    request("flowSrch0001", { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q2" });
    request("flowSrch0002", { kind: "INQUIRY_SEARCH", customer_id: "C9", inquiry_id: "Q2" });
    request("flowSrch0003", { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q-none" });
    await b.runOnce();
    expect(answers(["flowProp0001", "flowThumb001", "flowSrch0001", "flowSrch0002", "flowSrch0003"])).toEqual({
      flowProp0001: "저장한 검색이 없습니다 — 먼저 [탐색]으로 검색을 저장하세요",
      flowThumb001: "ok",
      flowSrch0001: "ok",
      flowSrch0002: "다른 고객의 문의입니다",
      flowSrch0003: "문의가 없습니다",
    });
    // the view job: no customer, the lot from the search, the one car the search names
    const job = await new ThumbJobRepository(db).get(String((gcs.json("requests/flowThumb001.done.json") as { result: string }).result).replace(/^state\/thumbs\/|\.json$/gu, ""));
    expect(job).toMatchObject({ purpose: "view", customer_id: null, dispatch_id: null, vis: [picked], requested_by: `apps-script:${APPROVER}` });
    expect(Object.keys(job!.view_lots!)).toEqual([picked]);
    // the stored search: id from the request, by the person, its lots stored, no dispatch plan kept
    const stored = await db.query<{ search_id: string; data: Record<string, unknown> }>("SELECT search_id, data FROM crm_searches WHERE inquiry_id = 'Q2'");
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]!.search_id).toMatch(/^S-[0-9a-f]{24}$/u);
    expect(stored.rows[0]!.data).toMatchObject({ searched_by: `apps-script:${APPROVER}`, dispatches: [], inquiry_id: "Q2", customer_id: "C1" });
    expect(logs.some((l) => /^cloud-sync inquiry search=[0-9a-f]{12} backend=mq picks=1 excluded=1$/u.test(l))).toBe(true);
    // the live run's lot is the one the search stored now (the same AAA answer), never the older round
    const liveKey = (stored.rows[0]!.data.lots as Array<{ lot_key: string; vis: string }>).find((l) => l.vis === picked)!.lot_key;
    expect([job!.view_lots![picked], liveKey === OLD_KEY]).toEqual([liveKey, false]);
    // review #4: an answered SEARCH_THUMBS whose done file was lost is answered again with its state file - its own job,
    // or (a request that reused a job) the job it reused - never a bare ok; no job is made for it
    const thumbAnswer = (gcs.json("requests/flowThumb001.done.json") as CloudDone).result!;
    request("flowThumb01b", { kind: "SEARCH_THUMBS", inquiry_id: "Q2", vis: [picked] });
    await b.runOnce();
    expect((gcs.json("requests/flowThumb01b.done.json") as CloudDone).result).toBe(thumbAnswer);
    gcs.objects.delete("requests/flowThumb001.done.json");
    gcs.objects.delete("requests/flowThumb01b.done.json");
    await b.runOnce();
    expect([gcs.json("requests/flowThumb001.done.json"), gcs.json("requests/flowThumb01b.done.json")]).toEqual([
      { schema_version: 1, id: "flowThumb001", ok: true, result: thumbAnswer, at: NOW.toISOString() },
      { schema_version: 1, id: "flowThumb01b", ok: true, result: thumbAnswer, at: NOW.toISOString() },
    ]);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_thumb_jobs")).rows[0]).toEqual({ n: 1 });
    await b.runOnce(); // the automatic stages run at the start of a pass (PRD Q73)
    expect(q2()).toMatchObject({ step: 2, offers: [], search: { stored: true, picks: 1, note: "AAA 검색(X2 → X3) 결과 — CRM 에 저장된 검색" } });
    expect((await deals.getDeal("D-0001"))!.stage).toBe(2);
    // 제시: the chosen pick for approval, not an excluded hit
    request("flowProp0002", { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q2", vis: [picked], note: "고객 요청 디젤" });
    request("flowProp0003", { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q2", vis: [other] });
    await b.runOnce();
    expect(answers(["flowProp0002", "flowProp0003"])).toEqual({ flowProp0002: "ok", flowProp0003: `저장한 검색의 추천 차량이 아닙니다 (VIS ${other})` });
    const offer = (await crm.getDispatch("offer-flowProp0002"))!;
    expect(offer).toMatchObject({ status: "pending_approval", kind: "offer", inquiry_id: "Q2", recipient_ids: ["C1"], drafted_by: `apps-script:${APPROVER}`, proposed_from: stored.rows[0]!.search_id, note: "고객 요청 디젤" });
    expect(offer.lot_keys).toHaveLength(1);
    // rendered as target renders the inquirer's own offer: their name, the chosen car numbered, its offer price
    expect(String(offer.body)).toMatch(/^Dear Test Aziz,[\s\S]*found 1 matching vehicles[\s\S]*1\. Kia Sorento MQ4 · 2021/u);
    expect((gcs.json(STATE_FILES.approvals) as CloudApprovals).pending.map((p) => p.dispatch_id)).toContain("offer-flowProp0002");
    expect(q2()).toMatchObject({ step: 3, offers: [{ dispatch_id: "offer-flowProp0002", status: "pending_approval", cars: 1, vis: [picked], send_state: null }] });
    expect((gcs.json(STATE_FILES.customers) as CloudCustomers).dispatches.find((d) => d.dispatch_id === "offer-flowProp0002")).toMatchObject({ kind: "offer", inquiry_id: "Q2", lots: 1 });
    // review screen1: a rejected offer presented nothing - the inquiry is back at 2 탐색, the offer kept in its list
    request("flowRej00001", { kind: "DISPATCH_REJECT", dispatch_id: "offer-flowProp0002", note: "가격 다시" });
    await b.runOnce();
    expect(done("flowRej00001")?.ok).toBe(true);
    expect(q2()).toMatchObject({ step: 2, offers: [{ dispatch_id: "offer-flowProp0002", status: "rejected", cars: 1, vis: [picked] }] });
    expect((await deals.getDeal("D-0001"))!.stage).toBe(2);
    // the stored search's cars for photos; an ad-hoc search's too (its lots kept in the database, never in a file)
    request("flowThumb002", { kind: "SEARCH_THUMBS", inquiry_id: "Q2", vis: [other] });
    request("flowTest0001", { kind: "INQUIRY_TEST", text: "쏘렌토 디젤 2020년식 이상 예산 4000만원" });
    await b.runOnce();
    request("flowThumb003", { kind: "SEARCH_THUMBS", search_id: "flowTest0001", vis: [picked] });
    request("flowThumb004", { kind: "SEARCH_THUMBS", search_id: "flowTestNone", vis: [picked] });
    await b.runOnce();
    expect(answers(["flowThumb002", "flowTest0001", "flowThumb003", "flowThumb004"])).toEqual({ flowThumb002: "ok", flowTest0001: "ok", flowThumb003: "ok", flowThumb004: `검색 결과에서 찾지 못한 차량입니다 (VIS ${picked})` });
    const history = inquiries().adhoc;
    expect(history[0]).toMatchObject({ search_id: "flowTest0001", backend: "mq", picks: 1, error: null });
    expect(JSON.stringify(inquiries())).not.toMatch(/lot_key|view_lots/u);
    // MQ resting after a failure and no norm/ on this VM: [탐색] is refused with why
    broker.bindings.set("aaa.search", []);
    request("flowTest0002", { kind: "INQUIRY_TEST", text: "쏘렌토" });
    await b.runOnce();
    request("flowSrch0004", { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q2" });
    await b.runOnce();
    expect(done("flowSrch0004")?.error).toMatch(/^지금 AAA 검색을 할 수 없습니다 — MQ 검색 잠시 쉼/u);
    // neither MQ nor norm/: nothing to search with
    const bare = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ log: () => {} }) });
    request("flowSrch0006", { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q2" });
    await bare.runOnce();
    expect(done("flowSrch0006")?.error).toBe(INQUIRY_SEARCH_NO_MQ);
    // kit 0.12.10: without MQ the norm/ 대신 경로 (PRD §3 D18 · FR-3.11) is searched and stored, and says so
    const noMq = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa, log: () => {} }) });
    request("flowSrch0005", { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q2" });
    request("flowThumb005", { kind: "SEARCH_THUMBS", inquiry_id: "Q2", vis: [picked] });
    await noMq.runOnce();
    expect(answers(["flowSrch0005", "flowThumb005"])).toEqual({ flowSrch0005: "ok", flowThumb005: THUMBS_OFF });
    const norm = await db.query<{ data: Record<string, unknown> }>("SELECT data FROM crm_searches WHERE inquiry_id = 'Q2' ORDER BY created_at DESC, search_id DESC");
    expect(norm.rows).toHaveLength(2);
    expect(norm.rows[0]!.data).toMatchObject({ backend: "aaa-norm", backend_note: expect.stringMatching(/^AAA norm\/ 자료로 찾아 저장한 검색 — 진행 중 · 예정 전체 \(10-12\) · AAA 예측 시세 · 순위는 시험 대역 T\(참고\)$/u) });
    expect(inquiries().inquiries.find((e) => e.id === "Q2")!.search).toMatchObject({ backend: "aaa-norm", stored: true, note: expect.stringMatching(/^AAA norm\/ 자료로 찾아 저장한 검색/u) });
    await mqClient.close();
  });

  it("kit 0.12.6 review parity2: a stored pick whose lot a later search stored with a corrected VIN shows the lot's VIS - the one PROPOSAL_DRAFT and SEARCH_THUMBS take; the pick's old VIS is no car of the search", async () => {
    await seed();
    const crm = new CrmRepository(db);
    // another search stored Q1's picked lot again with AAA's corrected VIN (upsertLot keeps the newest vehicle record);
    // Q1's stored search still names the pick's old VIS
    await crm.upsertLot({ ...(await crm.getLot(KEY))!, vis: "NB654321" });
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, thumbs: { available: true } });
    await b.runOnce();
    expect(inquiries().inquiries.find((e) => e.id === "Q1")!.search.hits.map((h) => [h.vis, h.picked])).toEqual([["NB654321", true]]);
    const ids = ["visProp00001", "visProp00002", "visThumb0001", "visThumb0002"] as const;
    request(ids[0], { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1", vis: ["NB654321"] });
    request(ids[1], { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1", vis: ["NA123456"] });
    request(ids[2], { kind: "SEARCH_THUMBS", inquiry_id: "Q1", vis: ["NB654321"] });
    request(ids[3], { kind: "SEARCH_THUMBS", inquiry_id: "Q1", vis: ["NA123456"] });
    await b.runOnce();
    expect(Object.fromEntries(ids.map((id) => [id, done(id)?.ok ? "ok" : done(id)?.error]))).toEqual({
      visProp00001: "ok",
      visProp00002: "저장한 검색의 추천 차량이 아닙니다 (VIS NA123456)",
      visThumb0001: "ok",
      visThumb0002: markNotFound(["NA123456"]),
    });
    expect((await crm.getDispatch("offer-visProp00001"))!.lot_keys).toEqual([KEY]);
    const job = await new ThumbJobRepository(db).get(String((gcs.json("requests/visThumb0001.done.json") as CloudDone).result).replace(/^state\/thumbs\/|\.json$/gu, ""));
    expect(job).toMatchObject({ purpose: "view", customer_id: null, vis: ["NB654321"], view_lots: { NB654321: KEY } });
  });

  it("the flow requests are checked before anything touches the database", () => {
    const base = { schema_version: 1, id: "flowChk00001", actor: APPROVER };
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ kind: "INQUIRY_SEARCH", inquiry_id: "Q1" }, "고객 번호가 없습니다"],
      [{ kind: "INQUIRY_SEARCH", customer_id: "C1" }, "문의 번호가 없습니다"],
      [{ kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q 1" }, "문의 번호가 잘못되었습니다"],
      [{ kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1" }, "제시할 차량(VIS)을 하나 이상 고르세요"],
      [{ kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1", vis: Array.from({ length: 21 }, (_, i) => `ABCD${String(1000 + i)}`) }, "제시는 한 번에 20대까지입니다"],
      [{ kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1", vis: ["ABCD1234", "abcd1234"] }, "같은 VIS 가 두 번 있습니다"],
      [{ kind: "SEARCH_THUMBS", vis: ["ABCD1234"] }, "문의 번호 또는 임의 검색 번호 중 하나가 필요합니다"],
      [{ kind: "SEARCH_THUMBS", inquiry_id: "Q1", search_id: "abcdefgh", vis: ["ABCD1234"] }, "문의 번호 또는 임의 검색 번호 중 하나가 필요합니다"],
      [{ kind: "SEARCH_THUMBS", search_id: "short", vis: ["ABCD1234"] }, "임의 검색 번호가 잘못되었습니다"],
      [{ kind: "SEARCH_THUMBS", inquiry_id: "Q1", vis: Array.from({ length: 11 }, (_, i) => `ABCD${String(1000 + i)}`) }, "썸네일은 한 번에 10대까지입니다"],
      [{ kind: "SEARCH_THUMBS", inquiry_id: "Q1", vis: ["ABCDO123"] }, "VIS 는 VIN 10 ~ 17번째 8자리입니다 (영문 대문자 · 숫자, I · O · Q 없음)"],
    ];
    for (const [r, error] of bad) expect([r, checkRequest({ ...base, ...r }, "flowChk00001", [APPROVER])]).toEqual([r, { ok: false, error }]);
    expect(checkRequest({ ...base, kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1", vis: [" abcd1234 "] }, "flowChk00001", [APPROVER])).toEqual({ ok: true, request: { schema_version: 1, id: "flowChk00001", kind: "PROPOSAL_DRAFT", actor: APPROVER, customer_id: "C1", inquiry_id: "Q1", vis: ["ABCD1234"] } });
    expect(checkRequest({ ...base, kind: "SEARCH_THUMBS", search_id: "abcdefgh", vis: ["ABCD1234"] }, "flowChk00001", [APPROVER])).toEqual({ ok: true, request: { schema_version: 1, id: "flowChk00001", kind: "SEARCH_THUMBS", actor: APPROVER, search_id: "abcdefgh", vis: ["ABCD1234"] } });
  });

  it("출품 창 over MQ (§3 D19 — Q168 · Q68 · Q169): X2 asks for it with no day limit; on the auction day a lot with no result is offered at its 예측 낙찰가 (진행 중 - kit 0.12.9), a passed lot at its 희망가 until 경매 종료", async () => {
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
    // 1. AAA before 1.2 (no states): on its auction day without a known start the round counts as opened - 진행 중, and
    // since kit 0.12.9 (Q168, Q67 reversed) offered at its 예측 낙찰가 × 가산 비율 like a lot still to come
    let { s, hit } = await run("reqWindow001");
    expect(s).toMatchObject({ backend: "mq", picks: 1, outcome: "추천 1대" });
    expect(hit).toMatchObject({ auction_date: AAA_DATE, state: "진행 중", decision: "추천 1", offer_price: 39_880_000, internal_price: 31_900_000, internal_price_basis: "예측 낙찰가" });
    const x2 = broker.published.filter((p) => p.exchange === "aaa.search").at(-1)!;
    // kit 0.12.8 (owner ①): in progress asked for too; kit 0.12.9 (Q169): no day limit
    expect((x2.body as SearchRequest).filters.listing).toEqual({ states: ["upcoming", "in_auction", "passed"], horizon_days: null, passed_until: "round_close", dedupe_vis: true });
    // AAA's own word (1.2): in progress with its round open - offered the same
    patch2001 = { listing_state: "in_auction", round_state: "open" };
    ({ s, hit } = await run("reqWindow01b"));
    expect(hit).toMatchObject({ state: "진행 중", decision: "추천 1", offer_price: 39_880_000 });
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
    patch2001 = { result: "유찰", listing_state: "passed", hope_manwon: 3000 };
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

  it("kit 0.12.10 review: the fallback note names norm/ only when norm/ answered", () => {
    expect(fallbackNote(NO_LISTING_WINDOW_TEXT, "N", "aaa-norm")).toBe(`날짜 없는 탐색은 시험 대역(norm/)으로: ${NO_LISTING_WINDOW_TEXT} · N`);
    expect(fallbackNote(NO_LISTING_WINDOW_TEXT, "N", "none")).toBe(`날짜 없는 탐색은 반환 값 없음(norm/ 대신 경로 없음): ${NO_LISTING_WINDOW_TEXT} · N`);
    expect(fallbackNote("시간 초과", "N", "aaa-norm")).toBe("MQ 검색 실패 → 대신 표시: 시간 초과 · N");
    // kit 0.12.12: an empty answer before any answer with 출품 상태 is a 출품 창 reason too, not an MQ failure
    expect(fallbackNote(NO_LISTING_WINDOW_EMPTY_TEXT, "N", "aaa-norm")).toBe(`날짜 없는 탐색은 시험 대역(norm/)으로: ${NO_LISTING_WINDOW_EMPTY_TEXT} · N`);
  });

  it("kit 0.12.10 (owner 2026-10-26 '특정 날짜 미입력시 탐색 결과 값 반환 불가'): an AAA before §8 - its answer without 출품 상태 - is not used for a search without a date: norm/ answers for the KST hour and says why, [탐색] stores the norm/ search; the next hour asks AAA again - kit 0.12.12: its empty answer goes to norm/ too until an answer with 출품 상태 is seen, then an empty answer is an answer", async () => {
    await seed();
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: TEXT, source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2020, budget_max: 40_000_000 });
    let t = NOW.getTime();
    const aaa = aaaBackend(() => new Date(t));
    const w = await aaa.open();
    const rel = w.world.release.release_id;
    const broker = new FakeBroker();
    let reply: "no-window" | "empty" | "window" = "no-window";
    // the collector before AAA_SEARCH_CONTRACT §8: no 출품 상태 in its answer (it ignores the window, sends no 예측 시세)
    broker.serve(broker.workerQueue(rel), async (req) => {
      const r = await w.world.search.search(SearchRequest.parse(req));
      if (reply === "window") return ["search.text.response.v1", r];
      return ["search.text.response.v1", { ...r, results: reply === "empty" ? [] : r.results.map(({ price: { listing_state: _state, ...price }, ...x }) => ({ ...x, price })) }];
    });
    const tracker = new ReleaseTracker(rel);
    const mqClient = new AmqpSearchClient({ connector: broker.connector, tracker, timeoutMs: 500, connectWaitMs: 50, log: () => {} });
    await mqClient.connect();
    const logs: string[] = [];
    const mq = new MqBackend({ client: mqClient, embedder: new ReleaseAwareEmbedder(w.world.embedder, tracker), tLabel: "시험 T", lots: w.world.lotSource, emptyFallback: true, now: () => t, log: (l) => logs.push(l) });
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => new Date(t), heartbeatSeconds: 0, log: (l) => logs.push(l), inquiries: new InquiryExporter({ aaa, mq, log: (l) => logs.push(l) }) });
    const x2s = () => broker.published.filter((p) => p.exchange === "aaa.search").length;
    request("noWin00001", { kind: "INQUIRY_TEST", text: TEXT });
    await b.runOnce();
    const s = testFile("noWin00001")!.inquiry.search;
    expect(s).toMatchObject({ backend: "aaa-norm", picks: 1, aaa_scope: "진행 중 · 예정 전체 (10-12)" });
    expect(s.note).toMatch(/^날짜 없는 탐색은 시험 대역\(norm\/\)으로: AAA 검색이 아직 출품 창을 지원하지 않습니다 \(출품 상태 · 예측 시세 없음 — AAA_SEARCH_CONTRACT §8\) · 시험 대역 T/u);
    expect(x2s()).toBe(1); // the test asked AAA once; the dry run of Q2 then skipped MQ
    expect(logs).toContain("mq search no-listing-window results=1");
    // for the rest of the KST hour (12:00 → 13:00 KST): no X2 - the next test, the dry run and [탐색] answer from norm/
    expect(inquiries().backend.mq).toMatchObject({ no_window_until: "2026-10-11T04:00:00.000Z", resting_until: null });
    expect(inquiries().inquiries.find((e) => e.id === "Q2")!.search).toMatchObject({ backend: "aaa-norm", stored: false, picks: 1 });
    t += 30 * 60_000;
    request("noWin00002", { kind: "INQUIRY_TEST", text: TEXT });
    request("noWinSrch01", { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q2" });
    await b.runOnce();
    expect(x2s()).toBe(1);
    expect(testFile("noWin00002")!.inquiry.search).toMatchObject({ backend: "aaa-norm", picks: 1 });
    expect(done("noWinSrch01")?.ok).toBe(true);
    const stored = (await db.query<{ data: Record<string, unknown> }>("SELECT data FROM crm_searches WHERE inquiry_id = 'Q2'")).rows;
    expect(stored).toHaveLength(1);
    expect(stored[0]!.data).toMatchObject({ backend: "aaa-norm", backend_note: expect.stringContaining("AAA 검색 대신: AAA 검색이 아직 출품 창을 지원하지 않습니다") });
    expect(logs.some((l) => /^cloud-sync inquiry search=[0-9a-f]{12} backend=aaa-norm picks=1 excluded=0$/u.test(l))).toBe(true);
    expect(inquiries().inquiries.find((e) => e.id === "Q2")!.search).toMatchObject({ backend: "aaa-norm", stored: true, picks: 1 });
    // the next KST hour: AAA is asked again. Kit 0.12.12 (owner 2026-10-27 "여전히 날짜 미입력 조회시 조회 안됨"): its
    // empty answer - the hash T found nothing in scope - is not the answer while no answer has carried 출품 상태: norm/
    // searches, says why, and MQ rests until the next hour like after an answer without 출품 상태
    t = Date.parse("2026-10-11T04:00:01Z");
    reply = "empty";
    request("noWin00003", { kind: "INQUIRY_TEST", text: TEXT });
    await b.runOnce();
    expect(x2s()).toBe(2);
    const e = testFile("noWin00003")!.inquiry.search;
    expect(e).toMatchObject({ backend: "aaa-norm", picks: 1 });
    expect(e.note).toMatch(/^날짜 없는 탐색은 시험 대역\(norm\/\)으로: AAA 검색이 0대를 답했습니다 — 출품 창\(AAA_SEARCH_CONTRACT §8\)을 지원하는 답을 아직 받지 못해 norm\/ 에서 다시 찾음 · 시험 대역 T/u);
    expect(logs).toContain("mq search empty-before-window results=0");
    expect(inquiries().backend.mq).toMatchObject({ no_window_until: "2026-10-11T05:00:00.000Z" });
    // [탐색] in that hour: norm/, the same reason
    request("noWinSrch02", { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q2" });
    await b.runOnce();
    expect(x2s()).toBe(2);
    expect(done("noWinSrch02")?.ok).toBe(true);
    // the next hour: a collector with §8 (출품 상태 in its answer) is used, and from then on its empty answer is an answer
    t = Date.parse("2026-10-11T05:00:01Z");
    reply = "window";
    request("noWin00004", { kind: "INQUIRY_TEST", text: TEXT });
    await b.runOnce();
    expect(testFile("noWin00004")!.inquiry.search).toMatchObject({ backend: "mq", picks: 1 });
    reply = "empty";
    request("noWin00005", { kind: "INQUIRY_TEST", text: TEXT });
    await b.runOnce();
    expect(testFile("noWin00005")!.inquiry.search).toMatchObject({ backend: "mq", hits_total: 0 });
    expect(inquiries().backend.mq).toMatchObject({ no_window_until: null });
    // an answer without 출품 상태 again (AAA rolled back): its later empty answers go to norm/ again
    t = Date.parse("2026-10-11T06:00:01Z");
    reply = "no-window";
    request("noWin00006", { kind: "INQUIRY_TEST", text: TEXT });
    await b.runOnce();
    expect(testFile("noWin00006")!.inquiry.search).toMatchObject({ backend: "aaa-norm" });
    t = Date.parse("2026-10-11T07:00:01Z");
    reply = "empty";
    request("noWin00007", { kind: "INQUIRY_TEST", text: TEXT });
    await b.runOnce();
    expect(testFile("noWin00007")!.inquiry.search).toMatchObject({ backend: "aaa-norm" });
    await mqClient.close();
  });

  it("kit 0.12.10 (owner 2026-10-26 '차량 사진 참조 값 확인 불가'): AAA's lot_norm VIS reaches the norm/ hits - the rows show it, [사진 보기] (SEARCH_THUMBS) finds the cars of the search, [차량 제시] offers them; VIN 1-11 never leaves the VM", async () => {
    await seed();
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: TEXT, source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2020, budget_max: 40_000_000 });
    // AAA enc-2.3.0: lot_norm rows carry the VIS (VIN 10-17)
    const name = `norm/lot_norm_${AAA_DATE}_6.0.0.jsonl.gz`;
    const rows = gunzipSync(aaaGcs.objects.get(name)!.body).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    const VIS = "MT100001";
    aaaGcs.putBytes(name, gzipSync(Buffer.from(rows.map((r) => JSON.stringify(r.lot_key === SEED_KEY ? { ...r, vis: VIS } : r)).join("\n"), "utf8")), "application/gzip");
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, thumbs: { available: true }, inquiries: new InquiryExporter({ aaa: aaaBackend(), log: () => {} }) });
    request("visTest0001", { kind: "INQUIRY_TEST", text: TEXT });
    request("visSrch0001", { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q2" });
    await b.runOnce();
    const test = testFile("visTest0001")!.inquiry.search;
    expect(test).toMatchObject({ backend: "aaa-norm", picks: 1 });
    expect(test.hits.find((h) => h.picked)).toMatchObject({ house: "K Car · 1004회 · 2001", vis: VIS });
    expect(done("visSrch0001")?.ok).toBe(true);
    const q2 = inquiries().inquiries.find((e) => e.id === "Q2")!.search;
    expect(q2).toMatchObject({ backend: "aaa-norm", stored: true, picks: 1 });
    expect(q2.hits.find((h) => h.picked)).toMatchObject({ vis: VIS, offer_price: 39_880_000 });
    // the photos of the cars of the test and of the stored search; the stored search's pick offered for approval
    request("visThumb001", { kind: "SEARCH_THUMBS", search_id: "visTest0001", vis: [VIS] });
    request("visThumb002", { kind: "SEARCH_THUMBS", inquiry_id: "Q2", vis: [VIS] });
    request("visProp0001", { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q2", vis: [VIS] });
    await b.runOnce();
    expect([done("visThumb001")?.ok, done("visThumb002")?.ok, done("visProp0001")?.ok]).toEqual([true, true, true]);
    expect(await new CrmRepository(db).getDispatch("offer-visProp0001")).toMatchObject({ status: "pending_approval" });
    // VIN 1-11 stays on the VM (the VIS with it would be the whole VIN)
    const everything = [...gcs.objects.values()].map((o) => o.body.toString("utf8")).join("\n");
    expect(everything).not.toContain("KNARH81BDMT");
    expect(everything).toContain(VIS);
  });

  describe("kit 0.12.10 ③ (owner 2026-10-26 '고객 인쿼리 입력시 > AAA 함수 호출: 고객+조건식 입력 > 조건 부합 차량 데이터 탐색 > 결과 값 > 차량 제시 추천 > 제시 차량 중 선택 > 마킹 > 마킹 추적'): a new inquiry searched by itself", () => {
    const VIS = "MT100001";
    /** AAA enc-2.3.0's lot_norm VIS on the seeded Sorento (the pick of TEXT) - a person can offer and track it. */
    const withVis = () => {
      const name = `norm/lot_norm_${AAA_DATE}_6.0.0.jsonl.gz`;
      const rows = gunzipSync(aaaGcs.objects.get(name)!.body).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
      aaaGcs.putBytes(name, gzipSync(Buffer.from(rows.map((r) => JSON.stringify(r.lot_key === SEED_KEY ? { ...r, vis: VIS } : r)).join("\n"), "utf8")), "application/gzip");
    };
    const inq = (id: string, created_at: string, customer_id = "C1") =>
      new CrmRepository(db).upsertInquiry({ inquiry_id: id, customer_id, created_at, text: TEXT, source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2020, budget_max: 40_000_000 });
    const autoRow = async (id: string) =>
      (await db.query<{ state: string; search_id: string | null; backend: string | null; picks: number | null; reason: string | null; attempts: number; next_at: Date | null }>(
        "SELECT state, search_id, backend, picks, reason, attempts, next_at FROM crm_auto_searches WHERE inquiry_id = $1", [id])).rows[0] ?? null;
    const stored = async () =>
      (await db.query<{ inquiry_id: string; search_id: string; by: string }>("SELECT inquiry_id, search_id, data->>'searched_by' AS by FROM crm_searches WHERE inquiry_id <> 'Q1' ORDER BY inquiry_id")).rows;

    it("stores each new inquiry's search as crm:auto (the norm/ 대신 경로 - no MQ), newest first, 2 a pass, once; inquiries.json shows it as the inquiry's search with its recommendations, the others waiting; a deal made from the inquiry afterwards moves to 탐색, a person's [차량 제시] of a recommendation approved moves it to 제시 - a deal of another inquiry of the customer stays", async () => {
      await seed();
      withVis();
      await inq("Q2", "2026-10-11T02:00:00Z");
      await inq("Q3", "2026-10-11T02:10:00Z");
      await inq("Q4", "2026-10-11T02:20:00Z");
      await inq("QOLD", "2026-10-07T00:00:00Z"); // more than 3 days ago: not searched by itself
      const deals = new DealRepository(db);
      await deals.create({ customer_id: "C1", title: "옛 문의", inquiry_id: "QOLD", by: "kim", at: "2026-10-11T02:50:00Z" }); // D-0001
      let now = NOW;
      const lines: string[] = [];
      const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => now, heartbeatSeconds: 0, log: (l) => lines.push(l), autoSearch: true,
        inquiries: new InquiryExporter({ aaa: aaaBackend(() => now), log: () => {} }) });
      // pass 1: the two newest (Q4, Q3); Q2 waits
      expect(AUTO_SEARCH_PER_PASS).toBe(2);
      expect((await b.runOnce()).auto_searches).toBe(2);
      expect(await stored()).toEqual([{ inquiry_id: "Q3", search_id: autoSearchId("Q3"), by: "crm:auto" }, { inquiry_id: "Q4", search_id: autoSearchId("Q4"), by: "crm:auto" }]);
      expect(await autoRow("Q4")).toMatchObject({ state: "stored", search_id: autoSearchId("Q4"), backend: "aaa-norm", picks: 1, reason: null, attempts: 1, next_at: null });
      const autoLines = lines.filter((l) => l.startsWith("cloud-sync auto search"));
      expect(autoLines).toHaveLength(2);
      for (const l of autoLines) expect(l).toMatch(/^cloud-sync auto search=[0-9a-f]{12} backend=aaa-norm picks=1 excluded=\d+$/);
      let f = inquiries();
      const of = (id: string) => f.inquiries.find((e) => e.id === id)!;
      expect(f.auto_search).toBe(true);
      expect(of("Q4")).toMatchObject({ step: 2, auto_search: null, search: { stored: true, auto: true, backend: "aaa-norm", picks: 1 } });
      expect(of("Q4").search.hits.find((h) => h.picked)).toMatchObject({ vis: VIS, offer_price: 39_880_000 });
      expect(of("Q2")).toMatchObject({ step: 1, auto_search: { state: "waiting", at: null, attempts: 0, next_at: null, reason: null }, search: { stored: false } });
      expect(of("QOLD").auto_search).toBeNull();
      expect(of("Q1")).toMatchObject({ auto_search: null, search: { stored: true, auto: false } });
      // the deal of the old inquiry stays at 1: the searches are of other inquiries of the customer
      expect((await deals.getDeal("D-0001"))!.stage).toBe(1);
      // pass 2: Q2; then nothing more - each inquiry once
      now = new Date(NOW.getTime() + 60_000);
      expect((await b.runOnce()).auto_searches).toBe(1);
      expect((await b.runOnce()).auto_searches).toBe(0);
      expect((await stored()).map((r) => r.inquiry_id)).toEqual(["Q2", "Q3", "Q4"]);
      f = inquiries();
      expect(of("Q2")).toMatchObject({ step: 2, auto_search: null, search: { stored: true, auto: true } });
      // a deal made from Q2 after its search: 탐색 on the next pass (actor crm:auto)
      await deals.create({ customer_id: "C1", title: "쏘렌토", inquiry_id: "Q2", by: "kim", at: new Date(now.getTime() + 1000).toISOString() }); // D-0002
      now = new Date(now.getTime() + 60_000);
      await b.runOnce();
      expect(await deals.getDeal("D-0002")).toMatchObject({ stage: 2 });
      expect((await deals.listEvents(["D-0002"]))[0]).toMatchObject({ actor: "crm:auto", from_stage: 1, to_stage: 2, note: "경매 검색 (자동)" });
      expect((await deals.getDeal("D-0001"))!.stage).toBe(1);
      // the person picks the recommendation of the automatic search and offers it - waiting for approval; approved: 제시
      request("autoProp0001", { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q2", vis: [VIS] });
      await b.runOnce();
      expect(done("autoProp0001")?.ok).toBe(true);
      expect(await new CrmRepository(db).getDispatch("offer-autoProp0001")).toMatchObject({ status: "pending_approval", inquiry_id: "Q2", proposed_from: autoSearchId("Q2") });
      request("autoAppr0001", { kind: "DISPATCH_APPROVE", dispatch_id: "offer-autoProp0001" });
      now = new Date(now.getTime() + 60_000);
      await b.runOnce();
      expect(done("autoAppr0001")?.ok).toBe(true);
      expect(await deals.getDeal("D-0002")).toMatchObject({ stage: 3 });
      expect((await deals.getDeal("D-0001"))!.stage).toBe(1);
      f = inquiries();
      expect(of("Q2")).toMatchObject({ step: 3, offers: [{ dispatch_id: "offer-autoProp0001", status: "approved", vis: [VIS] }] });
      // VIN 1-11 stays on the VM
      expect([...gcs.objects.values()].map((o) => o.body.toString("utf8")).join("\n")).not.toContain("KNARH81BDMT");
    });

    it("a failed automatic search is tried again 10 minutes later, 3 times in all - inquiries.json says when, then to use [탐색]; a customer who withdrew consent is skipped; switched off (CRM_AUTO_SEARCH=off) or with no AAA search at all nothing is searched and inquiries.json says nothing of it", async () => {
      await seed();
      await inq("Q2", "2026-10-11T02:00:00Z");
      await new CrmRepository(db).upsertCustomer({ customer_id: "C2", name: "Other Buyer", channel: "whatsapp", phone: "+998900000002", country: "UZ", language: "ru" });
      await new MessageRepository(db).addConsent({ customer_id: "C2", channel: "whatsapp", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: null, recorded_by: "test", at: "2026-10-11T01:00:00Z" });
      await inq("Q5", "2026-10-11T02:05:00Z", "C2");
      // an inquiry whose stored row no longer reads (Inquiry.parse throws): it fails like a search, and holds no one up
      await inq("Q6", "2026-10-11T01:30:00Z");
      await db.query(`UPDATE crm_inquiries SET data = '{"broken":true}'::jsonb WHERE inquiry_id = 'Q6'`);
      // an AAA bucket without a day from today: the norm/ 대신 경로 cannot search
      const empty = await startGcsMock("g9-aaa-empty-test");
      try {
        let now = NOW;
        const lines: string[] = [];
        const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => now, heartbeatSeconds: 0, log: (l) => lines.push(l), autoSearch: true,
          inquiries: new InquiryExporter({ aaa: new AaaNormBackend({ bucket: empty.bucket, store: client(empty), now: () => now }), log: () => {} }) });
        const at = (min: number) => { now = new Date(NOW.getTime() + min * 60_000); return b.runOnce(); };
        expect((await at(0)).auto_searches).toBe(0);
        expect(await autoRow("Q5")).toMatchObject({ state: "skipped", reason: AUTO_SEARCH_WITHDRAWN, attempts: 1, next_at: null });
        const first = await autoRow("Q2");
        expect(first).toMatchObject({ state: "failed", attempts: 1, search_id: null, backend: null, picks: null });
        expect(first!.reason).toBe(`AAA 버킷 gs://${empty.bucket}/norm/ 에 dashboard_<날짜>.json 이 없습니다`);
        expect(new Date(first!.next_at!).toISOString()).toBe(new Date(NOW.getTime() + 10 * 60_000).toISOString());
        expect(lines.filter((l) => l.startsWith("cloud-sync auto search"))).toEqual(["cloud-sync auto search failed attempts=1 error=Refused"]);
        let q2 = (gcs.json(STATE_FILES.inquiries) as CloudInquiries).inquiries.find((e) => e.id === "Q2")!;
        expect(q2.auto_search).toMatchObject({ state: "failed", attempts: 1, next_at: new Date(NOW.getTime() + 10 * 60_000).toISOString() });
        expect((gcs.json(STATE_FILES.inquiries) as CloudInquiries).inquiries.find((e) => e.id === "Q5")!.auto_search).toMatchObject({ state: "skipped", reason: AUTO_SEARCH_WITHDRAWN });
        // not before its time; then again - three tries in all
        await at(5);
        expect((await autoRow("Q2"))!.attempts).toBe(1);
        expect(await autoRow("Q6")).toMatchObject({ state: "failed", attempts: 1, reason: "VM 오류 (ZodError) — VM 로그를 확인하세요" });
        await at(10);
        expect((await autoRow("Q2"))!.attempts).toBe(2);
        await at(20);
        expect(await autoRow("Q2")).toMatchObject({ state: "failed", attempts: 3, next_at: null });
        await at(40);
        expect((await autoRow("Q2"))!.attempts).toBe(3);
        expect(await autoRow("Q6")).toMatchObject({ state: "failed", attempts: 3, next_at: null });
        await at(60);
        expect((await autoRow("Q6"))!.attempts).toBe(3);
        q2 = (gcs.json(STATE_FILES.inquiries) as CloudInquiries).inquiries.find((e) => e.id === "Q2")!;
        expect(q2.auto_search).toMatchObject({ state: "failed", attempts: 3, next_at: null });
        expect(await db.query("SELECT 1 FROM crm_searches WHERE inquiry_id = 'Q2'").then((r) => r.rows.length)).toBe(0);
      } finally {
        await empty.close();
      }
      // switched off: nothing is searched, inquiries.json says nothing of it
      await db.query("DELETE FROM crm_auto_searches");
      const off = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, autoSearch: false, inquiries: new InquiryExporter({ aaa: aaaBackend(), log: () => {} }) });
      expect((await off.runOnce()).auto_searches).toBe(0);
      expect(await autoRow("Q2")).toBeNull();
      let f = gcs.json(STATE_FILES.inquiries) as CloudInquiries;
      expect(f.auto_search).toBe(false);
      expect(f.inquiries.find((e) => e.id === "Q2")!.auto_search).toBeNull();
      // no AAA search on this VM at all (no MQ, no norm/): nothing tried, nothing said
      const none = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, autoSearch: true, inquiries: new InquiryExporter({ log: () => {} }) });
      expect((await none.runOnce()).auto_searches).toBe(0);
      expect(await autoRow("Q2")).toBeNull();
      f = gcs.json(STATE_FILES.inquiries) as CloudInquiries;
      expect(f.auto_search).toBe(false);
      expect(f.inquiries.find((e) => e.id === "Q2")!.auto_search).toBeNull();
      // review: a failure of the step itself (before any inquiry is recorded) is logged, and the pass goes on to its files
      const broke: string[] = [];
      const failing = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: (l) => broke.push(l), autoSearch: true, inquiries: new InquiryExporter({ aaa: aaaBackend(), log: () => {} }) });
      (failing as unknown as { autoSearch: () => Promise<void> }).autoSearch = async () => { throw new TypeError("x"); };
      gcs.objects.delete(STATE_FILES.inquiries);
      expect(await failing.runOnce()).toMatchObject({ auto_searches: 0 });
      expect(broke).toContain("cloud-sync auto search error=TypeError");
      expect(gcs.json(STATE_FILES.inquiries)).not.toBeNull();
      // the switch: on unless it reads off; one stored search per inquiry
      expect([autoSearchFromEnv({}), autoSearchFromEnv({ CRM_AUTO_SEARCH: "on" }), autoSearchFromEnv({ CRM_AUTO_SEARCH: " OFF " }), autoSearchFromEnv({ CRM_AUTO_SEARCH: "off" })]).toEqual([true, true, false, false]);
      expect(autoSearchId("Q2")).toMatch(/^S-[0-9a-f]{24}$/);
      expect(autoSearchId("Q2")).toBe(autoSearchId("Q2"));
      expect(autoSearchId("Q2")).not.toBe(autoSearchId("Q3"));
    });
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
    const mq = new MqBackend({ client: mqClient, embedder: new ReleaseAwareEmbedder(w.world.embedder, tracker), tLabel: "시험 T", lots: w.world.lotSource, emptyFallback: true, log: () => {} });
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa, mq, log: () => {} }) });
    const run = async (id: string) => {
      request(id, { kind: "INQUIRY_TEST", text: TEXT });
      expect(await b.runOnce()).toMatchObject({ requests: 1, ok: 1 });
      return testFile(id)!.inquiry.search;
    };
    // 0. this collector has §8 (출품 상태 in its answers - kit 0.12.12: until one is seen, an empty answer goes to norm/)
    reply = "foreign";
    expect(await run("reqForeign000")).toMatchObject({ backend: "mq", picks: 1 });
    reply = "empty";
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
    expect(list.backend).toMatchObject({ kind: "aaa-norm", error: why, latest: null, scope: null });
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

describe("kit 0.12.8: a search without a date (owner ① 진행 중 · 예정 전체) and the hits' photo reference (owner ⑥)", () => {
  // NOW is 2026-10-11 12:00 KST: a past day, today, D+1, D+3 and D+5 - each day under its own rounds, except D+5, which
  // lists D+1's lots again (the same lot keys)
  const PAST = "2026-10-06";
  const TODAY = "2026-10-11";
  const D1 = "2026-10-12";
  const D3 = "2026-10-14";
  const D5 = "2026-10-16";
  let aaaGcs: GcsMock;
  /** The synthetic day at `date`, its rounds renamed (K Car R<k>, 오토벨 and KOLON <n>) - a copy of putAaaDay's moving. */
  const putDay = (date: string, k: string, n: string) => {
    const move = (t: string) =>
      t.replaceAll(AAA_FIXTURE_DATE, date).replaceAll(AAA_FIXTURE_DATE.replaceAll("-", ""), date.replaceAll("-", "")).replaceAll("kcar|R1004|", `kcar|R${k}|`).replaceAll("glovis|1136|", `glovis|${n}|`).replaceAll("kolon|1396|", `kolon|${n}|`);
    for (const f of readdirSync(AAA_FIXTURE_DIR).sort()) {
      const raw = readFileSync(`${AAA_FIXTURE_DIR}${f}`);
      const gz = !f.endsWith(".json");
      aaaGcs.putBytes(`norm/${move(f)}`, gz ? gzipSync(Buffer.from(move(gunzipSync(raw).toString("utf8")), "utf8")) : Buffer.from(move(raw.toString("utf8")), "utf8"), gz ? "application/gzip" : "application/json");
    }
  };
  beforeEach(async () => {
    aaaGcs = await startGcsMock("g9-aaa-live-test");
    putDay(PAST, "0906", "906");
    putDay(TODAY, "3004", "3004");
    putDay(D1, "1004", "1136");
    putDay(D3, "5004", "5004");
    putDay(D5, "1004", "1136");
  });
  afterEach(async () => aaaGcs.close());

  const TEXT = "쏘렌토 디젤 2020년식 이상 예산 4000만원";
  const aaaBackend = () => new AaaNormBackend({ bucket: aaaGcs.bucket, store: client(aaaGcs), now: () => NOW });
  const withAaa = (aaa: AaaNormBackend, thumbs: ThumbSource | null = null) =>
    new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa, thumbs, log: () => {} }) });
  const testFile = (id: string) => gcs.json(`${TESTS_PREFIX}${id}.json`) as CloudTestFile | null;
  const inquiries = () => gcs.json(STATE_FILES.inquiries) as CloudInquiries;
  const reads = () => aaaGcs.calls.filter((c) => c.startsWith(`GET /storage/v1/b/${aaaGcs.bucket}/o/`)).map((c) => decodeURIComponent(c.split("/o/")[1]!));
  /** A collector's X5 thumbs as a stand-in: answers by lot key, every call recorded (a lot key never leaves the VM). */
  const fakeThumbs = (answers: Record<string, ThumbList>, fallback: ThumbList = { ok: true, seqs: [], photos: 0, where: null, kept: 0, extracted: 0 }) => {
    const calls: string[] = [];
    const source: ThumbSource = {
      list: async (lotKey) => (calls.push(lotKey), answers[lotKey] ?? fallback),
      photo: async () => ({ ok: false, kind: "bad" }),
    };
    return { source, calls };
  };

  it("reads every norm/ day from today on (no past day, no day limit - Q169), one world judged now: today's lot 진행 중 offered at its 예측 낙찰가 (kit 0.12.9 - Q168), the days to come offered, a lot listed on two days once (the nearest); a chosen day stays that day as it was", async () => {
    await seed();
    request("reqLive00001", { kind: "INQUIRY_TEST", text: TEXT });
    request("reqLive00002", { kind: "INQUIRY_TEST", text: TEXT, date: D3 });
    expect(await withAaa(aaaBackend()).runOnce()).toMatchObject({ requests: 2, ok: 2 });
    const s = testFile("reqLive00001")!.inquiry.search;
    expect(s).toMatchObject({ backend: "aaa-norm", aaa_date: null, aaa_scope: "진행 중 · 예정 전체 (10-11 ~ 10-16)", release: `trial-live-${TODAY}_${D5}-v6`, error: null });
    expect(s.note).toContain(`AAA ${TODAY} ~ ${D5} (4일) 정규화 파일로 VM 이 만든 검색`);
    expect(s.x2_filters).toContain("출품 창: 진행 중 · 예정(출품 확정 전체) · 회차 마감 전 유찰 · 차 1대씩");
    const row = (house: string) => s.hits.filter((h) => h.house === house);
    // today's round (opened - no start known on the auction day): 진행 중, offered at the 예측 낙찰가 (until 0.12.8 not, Q67)
    expect(row("K Car · 3004회 · 2001")).toMatchObject([{ auction_date: TODAY, state: "진행 중", picked: true, offer_price: 39_880_000, internal_price: 31_900_000, internal_price_basis: "예측 낙찰가" }]);
    expect(row("K Car · 3004회 · 2001")[0]!.decision).toMatch(/^추천 \d+$/u);
    // the days to come: offered at the 예측 낙찰가
    expect(row("K Car · 1004회 · 2001")).toMatchObject([{ auction_date: D1, state: "예정 D-1", picked: true, offer_price: 39_880_000 }]);
    expect(row("K Car · 5004회 · 2001")).toMatchObject([{ auction_date: D3, state: "예정 D-3", picked: true, offer_price: 39_880_000 }]);
    // D+5 lists D+1's lots again: a lot to come kept once, on the nearest day; a sold one never (the 출품 창 before
    // ranking, kit 0.12.10 - AAA_SEARCH_CONTRACT §8.3)
    expect(s.hits.filter((h) => h.house === "K Car · 1004회 · 2002")).toEqual([]);
    expect(s.hits.some((h) => h.auction_date === PAST || h.house?.includes("0906회"))).toBe(false);
    // the past day's files were never read; the chosen day read its own
    expect(reads().filter((n) => n.includes(PAST))).toEqual([]);
    for (const d of [TODAY, D1, D3, D5]) expect(reads(), d).toContain(`norm/dashboard_${d}.json`);
    const chosen = testFile("reqLive00002")!.inquiry.search;
    expect(chosen).toMatchObject({ backend: "aaa-norm", aaa_date: D3, aaa_scope: null, release: `trial-${D3}-v6` });
    expect(chosen.x2_filters).not.toContain("출품 창");
    expect(chosen.hits.find((h) => h.house === "K Car · 5004회 · 2001")).toMatchObject({ auction_date: D3, state: "예정" });
    expect(chosen.hits.some((h) => h.auction_date !== D3)).toBe(false);
    // inquiries.json: the scope instead of the newest day
    expect(inquiries().backend).toEqual({ kind: "aaa-norm", bucket: aaaGcs.bucket, dates: [PAST, TODAY, D1, D3, D5], latest: D5, scope: "진행 중 · 예정 전체 (10-11 ~ 10-16)", error: null });
    // the history keeps no AAA day for the live scope
    expect(inquiries().adhoc.find((a) => a.search_id === "reqLive00001")).toMatchObject({ aaa_date: null, backend: "aaa-norm" });
    expect(inquiries().adhoc.find((a) => a.search_id === "reqLive00002")).toMatchObject({ aaa_date: D3, backend: "aaa-norm" });
  });

  it("kit 0.12.9 (Q169): every day from today is read, however far ahead (no day limit); with no day from today a search without a date is refused with the days there are", async () => {
    const aaa = aaaBackend();
    expect((await aaa.openLive(NOW)).days).toEqual([TODAY, D1, D3, D5]);
    expect((await aaa.openLive(new Date("2026-10-11T16:00:00Z"))).days).toEqual([D1, D3, D5]); // 01:00 KST on the 12th
    const late = new AaaNormBackend({ bucket: aaaGcs.bucket, store: client(aaaGcs), now: () => NOW });
    await expect(late.openLive(new Date("2026-10-20T03:00:00Z"))).rejects.toThrow(
      `AAA norm/ 에 오늘(2026-10-20) 이후 날짜가 없습니다 — 경매 진행 중 · 예정 출품을 찾지 못함 · 있는 날짜: ${[PAST, TODAY, D1, D3, D5].join(", ")} (날짜를 고르면 그날 그대로 검색)`,
    );
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => new Date("2026-10-20T03:00:00Z"), heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa: late, log: () => {} }) });
    request("reqLive00003", { kind: "INQUIRY_TEST", text: TEXT });
    expect(await b.runOnce()).toMatchObject({ requests: 1, rejected: 1 });
    expect(done("reqLive00003")?.error).toMatch(/^AAA norm\/ 에 오늘\(2026-10-20\) 이후 날짜가 없습니다/u);
    // a day 51 days ahead (0.12.8 stopped at today + 30): read with the others, its lots in the world
    const FAR = "2026-12-01";
    putDay(FAR, "7004", "7004");
    const far = await aaa.openLive(NOW, { fresh: true });
    expect(far.days).toEqual([TODAY, D1, D3, D5, FAR]);
    expect(far.scope).toBe("진행 중 · 예정 전체 (10-11 ~ 12-01)");
    expect(far.world.byKey.get("kcar|R7004|172|B|2001")?.auction_date).toBe(FAR);
  });

  it("a day that cannot be read leaves the others searchable (named in the warnings, the world not kept); days that left the window are parsed anew", async () => {
    aaaGcs.putBytes(`norm/dashboard_${D3}.json`, Buffer.from("{not json", "utf8"), "application/json");
    const aaa = aaaBackend();
    const w = await aaa.openLive(NOW);
    expect(w.days).toEqual([TODAY, D1, D5]);
    expect(w.scope).toBe("진행 중 · 예정 전체 (10-11 ~ 10-16)");
    expect(w.world.day.warnings.some((x) => x.startsWith(`${D3}: 읽지 못함 — dashboard_${D3}.json`))).toBe(true);
    // not kept: the next search tries that day again (the days read stay parsed)
    const builds = aaa.builds;
    await aaa.openLive(NOW);
    expect(aaa.builds).toBe(builds + 1);
    // every day unreadable: refused, naming the first
    for (const d of [TODAY, D1, D5]) aaaGcs.putBytes(`norm/dashboard_${d}.json`, Buffer.from("{not json", "utf8"), "application/json");
    await expect(aaaBackend().openLive(NOW)).rejects.toThrow(`AAA norm/ 의 오늘(${TODAY}) 이후 날짜를 하나도 읽지 못했습니다 — ${TODAY}: 읽지 못함`);
  });

  it("the parsed days before today are let go when the live scope moves on (a chosen past day reads its files again)", async () => {
    const aaa = aaaBackend();
    const dashReads = (d: string) => reads().filter((n) => n.startsWith(`norm/dashboard_${d}.json`)).length;
    await aaa.openLive(NOW);
    await aaa.open(TODAY);
    expect(dashReads(TODAY)).toBe(1); // the chosen day used the parsed day of the live scope
    await aaa.openLive(new Date("2026-10-12T03:00:00Z")); // the next day: today's day left the window (and the older live world gave way)
    await aaa.open(TODAY);
    expect(dashReads(TODAY)).toBe(1); // its world is still kept
    await aaa.open(D3);
    await aaa.open(D5);
    await aaa.open(TODAY); // pushed out of the kept worlds and no longer parsed: read again
    expect(dashReads(TODAY)).toBe(2);
  });

  it("임의 검색: each shown hit's photo reference from X5 by its lot key (ok · pending · unknown_lot · error · none; expired on a past day; a collector before v7.12.18: unsupported, asked once) - counts and state only, kept in the result and the history", async () => {
    await seed();
    const { source, calls } = fakeThumbs({
      "kcar|R1004|172|B|2001": { ok: true, seqs: [1, 2, 3, 9], photos: 12, where: "thumbs", kept: 3, extracted: 1 },
      "kcar|R3004|172|B|2001": { ok: true, seqs: [], photos: 8, where: null, kept: 0, extracted: 0 },
      "kcar|R5004|172|B|2001": { ok: false, kind: "unknown_lot" },
      "kcar|R0906|172|B|2001": { ok: true, seqs: [], photos: 5, where: null, kept: 0, extracted: 0 },
    });
    request("reqPhoto0001", { kind: "INQUIRY_TEST", text: TEXT });
    request("reqPhoto0002", { kind: "INQUIRY_TEST", text: TEXT, date: PAST });
    request("reqPhoto0003", { kind: "INQUIRY_TEST", text: "카니발 2021" });
    expect(await withAaa(aaaBackend(), source).runOnce()).toMatchObject({ requests: 3, ok: 3 });
    const at = NOW.toISOString();
    const hits = testFile("reqPhoto0001")!.inquiry.search.hits;
    const photo = (house: string) => hits.find((h) => h.house === house)!.photos;
    expect(photo("K Car · 1004회 · 2001")).toEqual({ count: 12, kept: 3, extracted: 1, state: "ok", at });
    expect(photo("K Car · 3004회 · 2001")).toEqual({ count: 8, kept: 0, extracted: 0, state: "pending", at }); // today: kept around the auction
    expect(photo("K Car · 5004회 · 2001")).toEqual({ count: null, kept: 0, extracted: 0, state: "unknown_lot", at });
    // (the day's sold lots are not hits any more - the 출품 창 before ranking, kit 0.12.10; X5's busy → error: search-scope.test)
    expect(hits.filter((h) => h.photos?.state === "none").length).toBe(hits.length - 3);
    // the past day (chosen): listed photos, none kept or extracted, the thumbs deleted at D+2
    expect(testFile("reqPhoto0002")!.inquiry.search.hits.find((h) => h.house === "K Car · 0906회 · 2001")!.photos).toEqual({ count: 5, kept: 0, extracted: 0, state: "expired", at });
    // one question per shown hit (VIN-less KOLON lots too: the lot key is enough), by lot key - never written anywhere
    const kolon = testFile("reqPhoto0003")!.inquiry.search.hits;
    expect(kolon.some((h) => h.house?.startsWith("KOLON") && h.vis === null && h.photos?.state === "none")).toBe(true);
    expect(calls.length).toBe(hits.length + testFile("reqPhoto0002")!.inquiry.search.hits.length + kolon.length);
    expect(calls.some((k) => k.startsWith("kolon|"))).toBe(true);
    const history = await new AdhocSearchRepository(db).get("reqPhoto0001");
    expect((history!.result as CloudInquiry).search.hits.map((h) => h.photos)).toEqual(hits.map((h) => h.photos));
    const everything = [...gcs.objects.values()].map((o) => o.body.toString("utf8")).join("\n");
    for (const x of ["kcar|R", "kolon|", "glovis|", "lot_key", "seqs"]) expect(everything, x).not.toContain(x);
    // the hourly dry runs of real inquiries never ask X5
    const before = calls.length;
    await withAaa(aaaBackend(), source).runOnce();
    expect(calls.length).toBe(before);
    expect(inquiries().inquiries.find((e) => e.id === "Q1")!.search.hits.every((h) => h.photos === null)).toBe(true);
    // a collector before v7.12.18 (no /x5/thumbs - an answer about the collector, not a lot): asked once, every hit 'unsupported'
    const old = fakeThumbs({}, { ok: false, kind: "not_supported" });
    request("reqPhoto0004", { kind: "INQUIRY_TEST", text: TEXT });
    await withAaa(aaaBackend(), old.source).runOnce();
    const oldHits = testFile("reqPhoto0004")!.inquiry.search.hits;
    expect(oldHits.length).toBeGreaterThanOrEqual(3);
    expect(oldHits.map((h) => h.photos?.state)).toEqual(oldHits.map(() => "unsupported"));
    expect(old.calls.length).toBe(1);
  });

  it("[탐색] (INQUIRY_SEARCH) keeps the photo reference of the rows it shows with the stored search; inquiries.json shows it without asking X5 again", async () => {
    await seed();
    await new CrmRepository(db).upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: "2026-10-11T02:00:00Z", text: TEXT, source: "whatsapp", models: ["sorento"], fuels: ["diesel"], year_min: 2020, budget_max: 40_000_000 });
    const aaa = aaaBackend();
    const w = await aaa.open(D1);
    const rel = w.world.release.release_id;
    const broker = new FakeBroker();
    broker.serve(broker.workerQueue(rel), async (req) => ["search.text.response.v1", await w.world.search.search(SearchRequest.parse(req))]);
    const tracker = new ReleaseTracker(rel);
    const mqClient = new AmqpSearchClient({ connector: broker.connector, tracker, timeoutMs: 500, connectWaitMs: 50, log: () => {} });
    await mqClient.connect();
    const mq = new MqBackend({ client: mqClient, embedder: new ReleaseAwareEmbedder(w.world.embedder, tracker), tLabel: "시험 T", lots: w.world.lotSource, log: () => {} });
    const { source, calls } = fakeThumbs({ "kcar|R1004|172|B|2001": { ok: true, seqs: [1, 2], photos: 2, where: "thumbs", kept: 2, extracted: 0 }, "kcar|R1004|172|B|2002": { ok: false, kind: "network" } });
    const b = new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, inquiries: new InquiryExporter({ aaa, mq, thumbs: source, log: () => {} }) });
    await b.runOnce();
    expect(calls).toEqual([]); // the dry run of Q2 asks nothing
    // the X2 of the live dry run: the whole window (kit 0.12.8), no day limit (kit 0.12.9 - Q169)
    expect((broker.published.filter((p) => p.exchange === "aaa.search").at(-1)!.body as SearchRequest).filters.listing).toMatchObject({ states: ["upcoming", "in_auction", "passed"], horizon_days: null });
    request("photoSrch001", { kind: "INQUIRY_SEARCH", customer_id: "C1", inquiry_id: "Q2" });
    await b.runOnce();
    expect(done("photoSrch001")?.ok).toBe(true);
    // the sold 2002 is no hit any more (the 출품 창 before ranking, kit 0.12.10)
    expect(calls.sort()).toEqual(["kcar|R1004|172|B|2001"]);
    const stored = (await db.query<{ data: Record<string, unknown> }>("SELECT data FROM crm_searches WHERE inquiry_id = 'Q2'")).rows[0]!.data;
    expect(Object.keys(stored.hit_photos as object).sort()).toEqual(["kcar|R1004|172|B|2001"]);
    const q2 = inquiries().inquiries.find((e) => e.id === "Q2")!.search;
    expect(q2).toMatchObject({ stored: true, aaa_scope: "진행 중 · 예정 전체 (10-11 ~)" });
    expect(q2.hits.map((h) => [h.house, h.photos?.state, h.photos?.count])).toEqual([["K Car · 1004회 · 2001", "ok", 2]]);
    // read back from the stored search: X5 is not asked again
    await b.runOnce();
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(inquiries())).not.toMatch(/kcar\|R|hit_photos|lot_key/u);
    await mqClient.close();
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
      expect(out.at(-1)).toBe("cloud-sync requests=0 ok=0 rejected=0 deferred=0 uploaded=approvals,messages,inquiries,customers,buyers,templates,web_pages,photo_info,photo_picks,marks,summary pending_approvals=0 messages=0 inquiries=0 customers=0 deals=0 auto_moves=0 buyers=0");
      // no ERP_DRIVE_FOLDER, no TG_SEND_ENABLED: no ERP, no Telegram sending
      expect((gcs.json(STATE_FILES.buyers) as CloudBuyers).erp.configured).toBe(false);
      // the cancel window of a Telegram approval: CRM_SEND_DELAY_SECONDS unset = 30 (kit 0.12.11 review - the screen's texts)
      expect((gcs.json(STATE_FILES.customers) as CloudCustomers).channels).toEqual({ telegram_send: false, whatsapp_send: false, send_delay_seconds: 30 });
      // TG_SEND_ENABLED=true reaches the screen files; anything but true / false / 1 / 0 stops the command
      expect(await main(["--pglite", dir, "cloud-sync", "--bucket", gcs.bucket, "--once"], { ...env, TG_SEND_ENABLED: "true" })).toBe(0);
      expect((gcs.json(STATE_FILES.customers) as CloudCustomers).channels).toEqual({ telegram_send: true, whatsapp_send: false, send_delay_seconds: 30 });
      expect((gcs.json(STATE_FILES.buyers) as CloudBuyers).telegram.send_enabled).toBe(true);
      expect(await main(["--pglite", dir, "cloud-sync", "--bucket", gcs.bucket, "--once"], { ...env, TG_SEND_ENABLED: "yes" })).toBe(2);
      expect(err.join("\n")).toContain("TG_SEND_ENABLED must be true or false");
      expect((gcs.json(STATE_FILES.inquiries) as CloudInquiries).backend).toEqual({ kind: "none", bucket: null, dates: [], latest: null, scope: null, error: null });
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
    request("dealNew00001", { kind: "DEAL_CREATE", stages: 13, customer_id: "C1", inquiry_id: "Q1", title: "  쏘렌토 MQ4 2.2 디젤 2021  ", currency: "USD", offer_amount: 18400, message_id: inbound, note: "문의에서 시작" });
    expect(await pass()).toMatchObject({ requests: 1, ok: 1, deals: 1 });
    expect(done("dealNew00001")?.ok).toBe(true);
    const deals = new DealRepository(db);
    const d = (await deals.getDeal("D-0001"))!;
    // kit 0.12.10: Q1 was searched (S1) before the deal was made - the deal is at 탐색 by the end of the pass
    expect(d).toMatchObject({ deal_id: "D-0001", customer_id: "C1", title: "쏘렌토 MQ4 2.2 디젤 2021", stage: 2, status: "open", currency: "USD", offer_amount: 18400, received_amount: 0, assignee: `apps-script:${APPROVER}`, created_by: `apps-script:${APPROVER}` });
    // the evidence message is handled
    expect((await new MessageRepository(db).getMessage(inbound))!.state).toBe("done");
    let c = customers();
    expect(c.window_hours).toBe(24);
    expect(c.customers).toEqual([
      {
        customer_id: "C1", name: "Test Aziz", phone_last4: "4567", tg_last4: null, country: "UZ", lang: "ru", channel: "whatsapp", quote_currency: null, since: "2026-09-01T00:00:00.000Z", // its first message
        last_in_at: "2026-10-11T01:00:00.000Z", consent: null, counts: { in: 2, out: 1, echo: 0, open: 1, inquiries: 1, dispatches: 1 }, last_at: NOW.toISOString(),
        buyer_code: null, buyer_in_erp: false, buyer_how: null, buyer_unlinked: false, phone_full: null, tg_user_id: null, // not linked to an ERP buyer: last four digits only (Q91)
        first_contact: false, // kit 0.12.0: messages exchanged already
        profile_name: null, // kit 0.12.0: no WhatsApp profile name recorded ({{buyer_name}} has no name of the customer's own)
        erp_docs: [], // kit 0.12.9: not linked to an ERP buyer - no ERP documents
      },
    ]);
    expect(c.deals.map((x) => [x.deal_id, x.stage, x.status])).toEqual([["D-0001", 2, "open"]]);
    expect(c.events).toEqual([
      expect.objectContaining({ deal_id: "D-0001", kind: "stage", from_stage: 1, to_stage: 2, note: "경매 검색 (자동)", actor: "crm:auto" }),
      expect.objectContaining({ deal_id: "D-0001", customer_id: "C1", kind: "create", to_stage: 1, message_id: inbound, note: "문의에서 시작", actor: `apps-script:${APPROVER}` }),
    ]);
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts).toMatchObject({ deals_active: 1, deals_by_status: { open: 1, hold: 0, done: 0, cancelled: 0 } });

    // 제시 (stock), then 입금 확인 with the amount and day, then 서류 steps
    request("dealSt00001a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 3, proposal: "stock" });
    await pass();
    request("dealSt00002a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 3, proposal: "price" });
    await pass();
    request("dealSt00003a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 7, amount: 5520, paid_on: "2026-10-11", note: "계약금 30%" });
    await pass();
    expect(["dealSt00001a", "dealSt00002a", "dealSt00003a"].map((id) => done(id)?.ok)).toEqual([true, true, true]);
    let now = (await deals.getDeal("D-0001"))!;
    expect(now).toMatchObject({ stage: 7, received_amount: 5520 });
    expect(Object.keys(now.proposal).sort()).toEqual(["price", "stock"]);
    // refusals: the same stage again, a payment outside 7 / 9, going back without a reason, a bad day
    request("dealBad0001a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 7 });
    request("dealBad0002a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 8, amount: 10 });
    request("dealBad0003a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 5 });
    request("dealBad0004a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-9999", stage: 2 });
    request("dealBad0005a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 9, amount: 1, paid_on: "2026-02-30" });
    await pass();
    expect(done("dealBad0001a")).toMatchObject({ ok: false, error: "이미 7단계(입금 확인)입니다" });
    expect(done("dealBad0002a")).toMatchObject({ ok: false, error: "입금액은 입금 확인 · 대금 완납 단계에서만 0보다 크게 적습니다" });
    expect(done("dealBad0003a")).toMatchObject({ ok: false, error: "7단계(입금 확인)에서 5단계로 되돌리는 이유를 메모에 적으세요" });
    expect(done("dealBad0004a")).toMatchObject({ ok: false, error: "거래가 없습니다" });
    expect(done("dealBad0005a")).toMatchObject({ ok: false, error: "입금일은 YYYY-MM-DD 로 적으세요" });
    request("dealBack001a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 6, note: "입금 확인을 잘못 누름" });
    await pass();
    expect((await deals.getDeal("D-0001"))!.stage).toBe(6);
    request("dealDoc0001a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 13, doc: { kind: "deregistration", state: "requested" } });
    await pass();
    request("dealDoc0002a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 13, doc: { kind: "deregistration", state: "sent" } });
    await pass();
    now = (await deals.getDeal("D-0001"))!;
    expect(now.stage).toBe(13);
    expect(now.docs.deregistration).toEqual({ state: "sent", at: NOW.toISOString() });
    expect(now.docs.export_declaration).toBeUndefined();

    // edit: terms and status (kit 0.12.9: the 견적 - PI number and amount - comes from the ERP, an edit of it is refused
    // and changes nothing); a finished deal does not move
    request("dealEditPi01", { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { pi_no: "PI-2026-0001", status: "done" } });
    request("dealEditPi02", { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { status: "done", pi_amount: 18400 } });
    await pass();
    expect(done("dealEditPi01")).toMatchObject({ ok: false, error: PI_FROM_ERP });
    expect(done("dealEditPi02")).toMatchObject({ ok: false, error: PI_FROM_ERP });
    expect(PI_FROM_ERP).toBe("견적 번호 · 금액은 ERP 에서 옵니다");
    expect(await deals.getDeal("D-0001")).toMatchObject({ pi_no: null, pi_amount: null, status: "open" });
    request("dealEdit001a", { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { terms: "FOB 인천", status: "done", next_action: null } });
    await pass();
    expect(done("dealEdit001a")?.ok).toBe(true);
    expect(await deals.getDeal("D-0001")).toMatchObject({ terms: "FOB 인천", pi_no: null, pi_amount: null, status: "done" });
    request("dealEdit002a", { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { status: "done" } });
    request("dealEdit003a", { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { stage: 1 } });
    request("dealMove001a", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 12, note: "x" });
    await pass();
    expect(done("dealEdit002a")).toMatchObject({ ok: false, error: "바뀐 항목이 없습니다" });
    expect(done("dealEdit003a")).toMatchObject({ ok: false, error: "바꿀 수 없는 항목입니다: stage" });
    expect(done("dealMove001a")).toMatchObject({ ok: false, error: "완료된 거래입니다 — 상태를 진행으로 바꾼 뒤 옮기세요" });
    c = customers();
    expect(c.deals[0]).toMatchObject({ deal_id: "D-0001", stage: 13, status: "done", received_amount: 5520 });
    expect(c.events.map((e) => [e.kind, e.from_stage, e.to_stage])).toEqual([
      ["edit", null, null], ["stage", 13, 13], ["stage", 6, 13], ["stage", 7, 6], ["stage", 3, 7], ["stage", 3, 3], ["stage", 2, 3], ["stage", 1, 2], ["create", null, 1],
    ]);
    const pay = c.events.find((e) => e.amount !== null)!;
    expect(pay).toMatchObject({ amount: 5520, paid_on: "2026-10-11", note: "계약금 30%", data: { currency: "USD" } });
    expect(c.events[0]!.data).toEqual({ changed: { terms: { from: null, to: "FOB 인천" }, status: { from: "open", to: "done" } } });
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts).toMatchObject({ deals_active: 0, deals_by_status: { open: 0, hold: 0, done: 1, cancelled: 0 } });
  });

  it("summary.json counts the deals per class of all time (kit 0.12.8 — 진행 · 보류 · 완료 · 취소); customers.json keeps the 완료 · 취소 of 90 days", async () => {
    await seed();
    const deals = new DealRepository(db);
    const at = NOW.toISOString(), old = new Date(NOW.getTime() - 120 * 86_400_000).toISOString();
    for (const title of ["진행", "보류", "완료", "취소", "오래전 완료"]) await deals.create({ customer_id: "C1", title, by: "kim", at: old });
    await deals.edit({ deal_id: "D-0002", changes: { status: "hold" }, by: "kim", at });
    await deals.edit({ deal_id: "D-0003", changes: { status: "done" }, by: "kim", at });
    await deals.edit({ deal_id: "D-0004", changes: { status: "cancelled" }, by: "kim", at });
    await deals.edit({ deal_id: "D-0005", changes: { status: "done" }, by: "kim", at: old }); // finished 120 days ago
    await pass();
    expect((gcs.json(STATE_FILES.summary) as CloudSummary).counts).toMatchObject({ deals_active: 2, deals_by_status: { open: 1, hold: 1, done: 2, cancelled: 1 } });
    // the screen's file: every deal in progress or on hold (D-0001 last changed 120 days ago too), the finished ones of 90 days
    expect(customers().deals.map((d) => [d.deal_id, d.status]).sort()).toEqual([["D-0001", "open"], ["D-0002", "hold"], ["D-0003", "done"], ["D-0004", "cancelled"]]);
  });

  it("applies a request once even when its answer was lost (deal, stage, note)", async () => {
    await seed();
    request("onceNew00001", { kind: "DEAL_CREATE", stages: 13, customer_id: "C1", inquiry_id: "Q1", title: "포터2 2020 · 2대" });
    request("onceNote0001", { kind: "CUSTOMER_NOTE", customer_id: "C1", note: "부산항 반입 예정" });
    await pass();
    request("onceStage001", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 4 });
    await pass();
    // the answers and claims disappear (a pass died after applying): the next pass finds the deal, event and note
    for (const id of ["onceNew00001", "onceNote0001", "onceStage001"]) gcs.objects.delete(`requests/${id}.done.json`);
    await db.query("DELETE FROM crm_cloud_requests");
    expect(await pass()).toMatchObject({ requests: 3, ok: 3 });
    const deals = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_deals");
    const events = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_deal_events");
    const notes = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_customer_notes");
    // the create, the move to 탐색 by itself (Q1 searched before the deal - kit 0.12.10) and the move to 4: once each
    expect([deals.rows[0]!.n, events.rows[0]!.n, notes.rows[0]!.n]).toEqual([1, 3, 1]);
    expect(customers().notes).toEqual([{ id: expect.any(String), customer_id: "C1", at: NOW.toISOString(), actor: `apps-script:${APPROVER}`, text: "부산항 반입 예정" }]);
  });

  it("kit 0.12.8 ② · 0.12.9: DEAL_CREATE from an inquiry - the deal keeps it, its 탐색번호 and 탐색 대상, the create event too; an unknown inquiry or another customer's is refused, so is one without an inquiry (새 거래는 문의에서만); the state files carry INQ_YYMMDD-NNN", async () => {
    const { inbound } = await seed();
    const crm = new CrmRepository(db);
    // Q1 (10-11 10:00 KST) is INQ_261011-001; a parsed inquiry of C1 later that day is 002, another customer's 003
    const parsed = new RuleBasedInquiryParser().parse("Sorento MQ4 diesel 7 seater 4WD", "C1", { now: "2026-10-11T02:30:00.000Z", inquiry_id: "Q-mq4" });
    await crm.upsertInquiry({ ...parsed, source: "whatsapp" });
    await crm.upsertCustomer({ customer_id: "C2", name: "Other Buyer", channel: "whatsapp", phone: "+77010000002" });
    await crm.upsertInquiry({ inquiry_id: "Q-c2", customer_id: "C2", created_at: "2026-10-11T02:40:00Z", text: "Carnival", source: "whatsapp" });
    await db.query("UPDATE crm_messages SET inquiry_id = 'Q-mq4' WHERE message_id = $1", [inbound]);
    const TARGET = "기아 쏘렌토 › 4세대 쏘렌토 (MQ4) · 디젤 | 4WD · 7인승";
    request("dealInq0001a", { kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "쏘렌토 MQ4", inquiry_id: "Q-mq4", message_id: inbound });
    request("dealInq0002a", { kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x", inquiry_id: "Q-none" });
    request("dealInq0003a", { kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x", inquiry_id: "Q-c2" });
    request("dealInq0004a", { kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x", inquiry_id: "-bad" });
    // kit 0.12.9 (owner: 새 거래는 문의에서만): a request with no inquiry (a 0.12.8 screen's 문의 없이) makes no deal
    request("dealInq0005a", { kind: "DEAL_CREATE", stages: 13, customer_id: "C2", title: "카니발" });
    request("dealInq0006a", { kind: "DEAL_CREATE", stages: 13, customer_id: "C2", title: "카니발", inquiry_id: "" });
    request("dealInq0007a", { kind: "DEAL_CREATE", stages: 13, customer_id: "C2", title: "카니발", inquiry_id: null });
    await pass();
    expect(done("dealInq0001a")?.ok).toBe(true);
    expect(done("dealInq0002a")).toMatchObject({ ok: false, error: MARK_INQUIRY_MISSING });
    expect(done("dealInq0003a")).toMatchObject({ ok: false, error: MARK_INQUIRY_OTHER });
    expect(done("dealInq0004a")).toMatchObject({ ok: false, error: "문의 번호가 올바르지 않습니다" });
    for (const id of ["dealInq0005a", "dealInq0006a", "dealInq0007a"]) expect(done(id), id).toMatchObject({ ok: false, error: DEAL_NEEDS_INQUIRY });
    expect(DEAL_NEEDS_INQUIRY).toBe("문의(탐색번호)를 골라야 거래를 만들 수 있습니다");
    const deals = new DealRepository(db);
    expect(await deals.getDeal("D-0001")).toMatchObject({ customer_id: "C1", stage: 1, inquiry_id: "Q-mq4", inquiry_no: "INQ_261011-002", target: TARGET });
    expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_deals")).rows[0]!.n).toBe(1);
    const c = customers();
    expect(c.deals.find((d) => d.deal_id === "D-0001")).toMatchObject({ inquiry_id: "Q-mq4", inquiry_no: "INQ_261011-002", target: TARGET });
    expect(c.events.find((e) => e.deal_id === "D-0001")!.data).toEqual({ title: "쏘렌토 MQ4", inquiry_id: "Q-mq4", inquiry_no: "INQ_261011-002", target: TARGET });
    expect(c.events.map((e) => e.deal_id)).toEqual(["D-0001"]);
    expect(c.dispatches.find((d) => d.dispatch_id === "D1")).toMatchObject({ inquiry_id: "Q1", inquiry_no: "INQ_261011-001" });
    expect((gcs.json(STATE_FILES.messages) as CloudMessages).messages.find((m) => m.message_id === inbound)).toMatchObject({ inquiry_id: "Q-mq4", inquiry_no: "INQ_261011-002" });
    const inq = (gcs.json(STATE_FILES.inquiries) as CloudInquiries).inquiries;
    expect(inq.map((e) => [e.id, e.no])).toEqual([["Q-c2", "INQ_261011-003"], ["Q-mq4", "INQ_261011-002"], ["Q1", "INQ_261011-001"]]);
    expect(inq.find((e) => e.id === "Q-mq4")).toMatchObject({ target: { label: TARGET, node: "기아 쏘렌토 › 4세대 쏘렌토 (MQ4) · 디젤", sub: "4WD · 7인승" }, target_aaa: null });
    // Q1 has a stored search: what AAA returned for it (its first pick's group) beside the parse
    expect(inq.find((e) => e.id === "Q1")!.target_aaa).toBe("기아 쏘렌토 › 신형쏘렌토(MQ4) · 디젤 A/T › 4WD");
    // the number is the screen's: no customer text carries it
    const pending = (gcs.json(STATE_FILES.approvals) as CloudApprovals).pending;
    expect(JSON.stringify(pending.map((p) => p.body))).not.toMatch(/INQ[_-]/u);
  });

  it("kit 0.12.6 review #3: DEAL_STAGE · DEAL_CREATE carry the 13-stage marker (stages: 13) - a 0.12.5 screen's request (14-stage numbers), one it left in the bucket or a wrong marker is refused and changes nothing", async () => {
    await seed();
    const deals = new DealRepository(db);
    // D-0001 at 11 선적 대기 (0.12.5's 12 before migration 019): the old screen calls it 계약 완료 and its [다음 단계] sends 12 -
    // 선적 대기 there, 출고 here; its new deal at 13 (출고 there) would be 서류 here
    await deals.create({ customer_id: "C1", title: "쏘렌토", stage: 11, by: "kim", at: "2026-10-11T01:30:00.000Z" });
    const count = async () => {
      const n = async (t: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`)).rows[0]!.n;
      return { deals: await n("crm_deals"), events: await n("crm_deal_events"), cloud_requests: await n("crm_cloud_requests") };
    };
    const before = await count();
    const old: Array<[string, Record<string, unknown>]> = [
      ["oldStage0001", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 12, gs_version: "crm-0.12.5" }],
      ["oldStage0002", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 12, stages: 14 }],
      ["oldStage0003", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 12, stages: "13" }],
      ["oldStage0004", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 14 }],
      ["oldCreate001", { kind: "DEAL_CREATE", customer_id: "C1", title: "포터2", stage: 13 }],
      ["oldCreate002", { kind: "DEAL_CREATE", customer_id: "C1", title: "포터2" }],
    ];
    for (const [id, body] of old) request(id, body);
    expect(await pass()).toMatchObject({ requests: 6, ok: 0, rejected: 6 });
    for (const [id] of old) expect(done(id), id).toMatchObject({ ok: false, error: STAGE_TABLE_OLD });
    expect(STAGE_TABLE_OLD).toBe("화면이 옛 판(14단계)입니다 — 새로 고침하세요 (Apps Script crm-0.12.6)");
    expect((await deals.getDeal("D-0001"))!.stage).toBe(11);
    expect(await count()).toEqual({ ...before, cloud_requests: before.cloud_requests + old.length });
    // the same move from the 13-stage screen; the other deal requests carry no marker
    request("newStage0001", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 12 });
    request("newEdit00001", { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { next_action: "선적 서류" } });
    expect(await pass()).toMatchObject({ requests: 2, ok: 2 });
    expect(await deals.getDeal("D-0001")).toMatchObject({ stage: 12, next_action: "선적 서류" });
    const base = { schema_version: 1, id: "chkStages001", actor: APPROVER };
    expect(checkRequest({ ...base, kind: "DEAL_CREATE", stages: 13, customer_id: "C1", inquiry_id: "Q1", title: "x" }, base.id, [APPROVER])).toEqual({ ok: true, request: { ...base, kind: "DEAL_CREATE", stages: 13, customer_id: "C1", inquiry_id: "Q1", title: "x" } });
    expect(checkRequest({ ...base, kind: "CUSTOMER_NOTE", stages: 13, customer_id: "C1", note: "n" }, base.id, [APPROVER])).toEqual({ ok: true, request: { ...base, kind: "CUSTOMER_NOTE", customer_id: "C1", note: "n" } });
  });

  it("kit 0.12.6 review #3: an old screen's deal request applied before the upgrade whose claim was never finished is answered as applied - nothing applied twice; one never applied is still refused", async () => {
    await seed();
    const bodies: Record<string, Record<string, unknown>> = {
      upgCreate001: { kind: "DEAL_CREATE", customer_id: "C1", inquiry_id: "Q1", title: "포터2" },
      upgStage0001: { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 4 },
    };
    // stands in for the 0.12.5 bridge's apply (no marker then): the rows commit, the pass stops before the answer
    request("upgCreate001", { ...bodies.upgCreate001, stages: 13 });
    await pass();
    request("upgStage0001", { ...bodies.upgStage0001, stages: 13 });
    await pass();
    request("upgNever0001", { kind: "DEAL_STAGE", deal_id: "D-0001", stage: 5 });
    await db.query("INSERT INTO crm_cloud_requests (request_id, claimed_by, claimed_at) VALUES ('upgNever0001', 'cloud-sync:1:dead', $1)", [NOW.toISOString()]);
    for (const [id, body] of Object.entries(bodies)) {
      gcs.objects.delete(`requests/${id}.done.json`);
      request(id, body);
    }
    await db.query("UPDATE crm_cloud_requests SET finished_at = NULL, ok = NULL, error = NULL, claimed_at = $1", [new Date(NOW.getTime() - 11 * 60_000).toISOString()]);
    expect(await pass()).toMatchObject({ requests: 3, ok: 2, rejected: 1 });
    expect(done("upgCreate001")).toMatchObject({ ok: true });
    expect(done("upgStage0001")).toMatchObject({ ok: true });
    expect(done("upgNever0001")).toMatchObject({ ok: false, error: STAGE_TABLE_OLD });
    const c = customers();
    expect(c.deals.map((d) => [d.deal_id, d.stage])).toEqual([["D-0001", 4]]);
    // kit 0.12.10: the deal of Q1 (searched before it was made) went to 탐색 by itself in the first pass
    expect(c.events.map((e) => [e.kind, e.from_stage, e.to_stage])).toEqual([["stage", 2, 4], ["stage", 1, 2], ["create", null, 1]]);
  });

  it("kit 0.12.9: a 0.12.8 screen's deal without an inquiry and its edit of the 견적, applied by the bridge before the upgrade and never answered, are answered as applied; never applied, they are refused", async () => {
    await seed();
    const deals = new DealRepository(db);
    const by = `apps-script:${APPROVER}`, at = NOW.toISOString();
    const bodies: Record<string, Record<string, unknown>> = {
      upg129Create: { kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "포터2" },
      upg129PiEdit: { kind: "DEAL_EDIT", deal_id: "D-0001", fields: { pi_no: "PI-7", pi_amount: 12500 } },
    };
    // stands in for the 0.12.8 bridge's apply: the rows commit with the request ids, the pass stops before the answer
    await deals.create({ customer_id: "C1", title: "포터2", by, at, request_id: "upg129Create" });
    await deals.edit({ deal_id: "D-0001", changes: { pi_no: "PI-7", pi_amount: 12500 }, by, at, request_id: "upg129PiEdit" });
    for (const id of Object.keys(bodies)) await db.query("INSERT INTO crm_cloud_requests (request_id, claimed_by, claimed_at) VALUES ($1, 'cloud-sync:1:dead', $2)", [id, new Date(NOW.getTime() - 11 * 60_000).toISOString()]);
    for (const [id, body] of Object.entries(bodies)) request(id, body);
    // the same requests never applied
    request("upg129Never1", bodies.upg129Create!);
    request("upg129Never2", bodies.upg129PiEdit!);
    expect(await pass()).toMatchObject({ requests: 4, ok: 2, rejected: 2 });
    expect(done("upg129Create")).toMatchObject({ ok: true });
    expect(done("upg129PiEdit")).toMatchObject({ ok: true });
    expect(done("upg129Never1")).toMatchObject({ ok: false, error: DEAL_NEEDS_INQUIRY });
    expect(done("upg129Never2")).toMatchObject({ ok: false, error: PI_FROM_ERP });
    const c = customers();
    expect(c.deals.map((d) => [d.deal_id, d.pi_no, d.pi_amount])).toEqual([["D-0001", "PI-7", 12500]]);
    expect(c.events.map((e) => e.kind)).toEqual(["edit", "create"]);
  });

  it("kit 0.12.9 (Q173): a deal on hold or cancelled moves by hand only - staff move it (its status stays), nothing moves it by itself; a finished one does not move", async () => {
    await seed();
    const deals = new DealRepository(db);
    const at = (h: number) => new Date(Date.UTC(2026, 9, 11, h)).toISOString();
    for (const title of ["보류", "취소", "완료"]) await deals.create({ customer_id: "C1", title, by: "kim", at: at(0) }); // all at 1, before the search (01:10) and the offer
    await deals.edit({ deal_id: "D-0001", changes: { status: "hold" }, by: "kim", at: at(0) });
    await deals.edit({ deal_id: "D-0002", changes: { status: "cancelled" }, by: "kim", at: at(0) });
    await deals.edit({ deal_id: "D-0003", changes: { status: "done" }, by: "kim", at: at(0) });
    // the stored search (01:10) and the approved offer would move a deal in progress to 탐색 · 제시: these stay at 1
    await new DispatchApprovals(new CrmRepository(db), () => at(2)).approve("D1", { by: "kim" });
    expect(await deals.autoAdvance(at(3))).toEqual([]);
    request("handHold0001", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 2 });
    request("handCanc0001", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0002", stage: 4, note: "다시 문의 — 계약 요청" });
    request("handCanc0002", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0002", stage: 7, amount: 1000, paid_on: "2026-10-11" });
    request("handDone0001", { kind: "DEAL_STAGE", stages: 13, deal_id: "D-0003", stage: 2 });
    await pass();
    expect(["handHold0001", "handCanc0001", "handCanc0002"].map((id) => done(id)?.ok)).toEqual([true, true, true]);
    expect(done("handDone0001")).toMatchObject({ ok: false, error: "완료된 거래입니다 — 상태를 진행으로 바꾼 뒤 옮기세요" });
    expect(await deals.getDeal("D-0001")).toMatchObject({ stage: 2, status: "hold" });
    expect(await deals.getDeal("D-0002")).toMatchObject({ stage: 7, status: "cancelled", received_amount: 1000 });
    expect(await deals.getDeal("D-0003")).toMatchObject({ stage: 1, status: "done" });
    const ev = (await deals.listEvents(["D-0002"])).filter((e) => e.kind === "stage");
    expect(ev.map((e) => [e.actor, e.from_stage, e.to_stage])).toEqual([[`apps-script:${APPROVER}`, 4, 7], [`apps-script:${APPROVER}`, 1, 4]]);
    // still nothing by itself afterwards
    expect(await deals.autoAdvance(at(4))).toEqual([]);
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

  it("kit 0.12.11: a Telegram offer moves its deal to 제시 once its cancel window is over - one cancelled before it went ([보내기 취소]) never", async () => {
    await seed();
    await seedTelegram(db);
    const deals = new DealRepository(db);
    const crm = new CrmRepository(db);
    const C = SEED_TG.customer_id;
    const at = (h: number, s = 0) => new Date(Date.UTC(2026, 9, 11, h, 0, s)).toISOString();
    await deals.create({ customer_id: C, title: "쏘렌토", by: "kim", at: at(0) });
    const offer = (id: string) =>
      crm.recordDispatch({ dispatch_id: id, inquiry_id: null, channel: "telegram", created_at: at(1), subject: "[문의] 1대", body: "1. Kia Sorento", recipient_ids: [C], lot_keys: [SEED_KEY], currency: "KRW" });
    await offer("D-tg-cancel");
    await offer("D-tg-window");
    const approvals = new DispatchApprovals(crm, () => at(3), { telegramSend: true, sendDelaySeconds: 30 });
    await approvals.approve("D-tg-cancel", { by: "kim" });
    expect(await approvals.cancel("D-tg-cancel", { by: "kim" })).toBe("cancelled");
    expect(await deals.autoAdvance(at(3, 40))).toEqual([]);
    expect(await crm.cancelledDispatchIds()).toEqual(new Set(["D-tg-cancel"]));
    await approvals.approve("D-tg-window", { by: "kim" });
    // inside the window it may still be cancelled: the deal waits
    expect(await deals.autoAdvance(at(3, 10))).toEqual([]);
    expect(await deals.autoAdvance(at(3, 31))).toEqual([{ deal_id: "D-0001", to: 3 }]);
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

  it("kit 0.12.10: a deal made from an inquiry moves on its own inquiry's searches and offers only - a search stored before the deal was made counts, unless staff moved it back since; another inquiry's search or offer leaves it; a deal without an inquiry and an offer for no inquiry of the customer count as before", async () => {
    await seed(); // Q1 with its search S1 (01:10) and the offer D1 for Q1 (waiting)
    const deals = new DealRepository(db);
    const crm = new CrmRepository(db);
    const at = (h: number, m = 0) => new Date(Date.UTC(2026, 9, 11, h, m)).toISOString();
    const search = (id: string, inquiry: string, t: string) =>
      crm.saveSearch({ search_id: id, inquiry_id: inquiry, customer_id: "C1", release_id: "r1", created_at: t, mode: "model", anything_basis: null, request: {}, lots: [] } as never);
    const offer = async (id: string, inquiry: string | null, t: string) => {
      await crm.recordDispatch({ dispatch_id: id, inquiry_id: inquiry, channel: "whatsapp", created_at: t, kind: "offer", body: "1. Kia Sorento", recipient_ids: ["C1"], lot_keys: [KEY] } as never);
      await new DispatchApprovals(crm, () => t).approve(id, { by: "kim" });
    };
    await crm.upsertInquiry({ inquiry_id: "Q2", customer_id: "C1", created_at: at(1, 30), text: "Tucson 2022", source: "whatsapp" });
    await deals.create({ customer_id: "C1", title: "쏘렌토", inquiry_id: "Q1", by: "kim", at: at(2) }); // D-0001: Q1 searched before it was made
    await deals.create({ customer_id: "C1", title: "투싼", inquiry_id: "Q2", by: "kim", at: at(2) }); // D-0002: Q2 not searched
    await deals.create({ customer_id: "C1", title: "옛 거래", by: "kim", at: at(2) }); // D-0003: no inquiry (before kit 0.12.9)
    expect(await deals.autoAdvance(at(2, 5))).toEqual([{ deal_id: "D-0001", to: 2 }]);
    // Q1 searched again: the deal without an inquiry moves (a search of its customer after it); Q2's does not
    await search("S1b", "Q1", at(3));
    expect(await deals.autoAdvance(at(3, 5))).toEqual([{ deal_id: "D-0003", to: 2 }]);
    // an offer for Q1 approved: Q1's deal and the deal without an inquiry to 제시; Q2's stays
    await offer("offer-q1", "Q1", at(4));
    expect(await deals.autoAdvance(at(4, 5))).toEqual([{ deal_id: "D-0001", to: 3 }, { deal_id: "D-0003", to: 3 }]);
    expect((await deals.getDeal("D-0002"))!.stage).toBe(1);
    // Q2's own search moves its deal; moved back by staff, only a search after that moves it again
    await search("S2", "Q2", at(5));
    expect(await deals.autoAdvance(at(5, 5))).toEqual([{ deal_id: "D-0002", to: 2 }]);
    await deals.moveStage({ deal_id: "D-0002", stage: 1, note: "고객이 조건을 바꿈", by: "kim", at: at(6) });
    expect(await deals.autoAdvance(at(6, 5))).toEqual([]);
    await search("S2b", "Q2", at(7));
    expect(await deals.autoAdvance(at(7, 5))).toEqual([{ deal_id: "D-0002", to: 2 }]);
    // the seeded offer of Q1 approved now: still Q1's; an offer for no inquiry counts for every deal below 제시
    await new DispatchApprovals(crm, () => at(8)).approve("D1", { by: "kim" });
    expect(await deals.autoAdvance(at(8, 5))).toEqual([]);
    await offer("offer-free", null, at(9));
    expect(await deals.autoAdvance(at(9, 5))).toEqual([{ deal_id: "D-0002", to: 3 }]);
    // a group offer from another customer's inquiry counts too (as before)
    await deals.create({ customer_id: "C1", title: "투싼 2", inquiry_id: "Q2", by: "kim", at: at(10) });
    await crm.upsertCustomer({ customer_id: "C2", name: "Other Buyer", channel: "whatsapp", phone: "+998900000002", country: "UZ", language: "ru" });
    await crm.upsertInquiry({ inquiry_id: "QC2", customer_id: "C2", created_at: at(10), text: "Sorento", source: "whatsapp" });
    await offer("offer-group", "QC2", at(11));
    expect(await deals.autoAdvance(at(11, 5))).toEqual([{ deal_id: "D-0004", to: 3 }]);
  });

  it("checks the new request kinds before anything touches the database", () => {
    const base = { schema_version: 1, id: "chk000000001", actor: APPROVER };
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ kind: "DEAL_CREATE", stages: 13, title: "x" }, "고객 번호가 없습니다"],
      [{ kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "  " }, "차량(거래 이름)을 입력하세요"],
      [{ kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x".repeat(121) }, "차량(거래 이름)은 120자까지입니다"],
      [{ kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x", stage: 14 }, "단계는 1 ~ 13 입니다"],
      [{ kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x", currency: "usd" }, "통화는 USD 처럼 세 글자입니다"],
      [{ kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x", offer_amount: -1 }, "제시가가 올바르지 않습니다"],
      // kit 0.12.9: a deal starts from an inquiry; the 견적 comes from the ERP
      [{ kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x" }, DEAL_NEEDS_INQUIRY],
      [{ kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x", inquiry_id: "" }, DEAL_NEEDS_INQUIRY],
      [{ kind: "DEAL_CREATE", stages: 13, customer_id: "C1", title: "x", inquiry_id: "q 1" }, "문의 번호가 올바르지 않습니다"],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001", fields: { pi_no: "PI-1" } }, PI_FROM_ERP],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001", fields: { status: "hold", pi_amount: null } }, PI_FROM_ERP],
      [{ kind: "DEAL_STAGE", stages: 13, deal_id: "12", stage: 2 }, "거래 번호가 없습니다"],
      [{ kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 2.5 }, "단계는 1 ~ 13 입니다"],
      [{ kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 7, amount: 0 }, "입금액이 올바르지 않습니다"],
      [{ kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 3, proposal: "car" }, "제시 종류는 재고 · 가격입니다"],
      [{ kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 13, doc: { kind: "bl", state: "sent" } }, "서류는 수출신고필증 · 말소증, 요청 · 전송입니다"],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001" }, "바꿀 항목이 없습니다"],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001", fields: {} }, "바꿀 항목이 없습니다"],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001", fields: { status: "won" } }, "거래 상태를 고르세요"],
      [{ kind: "DEAL_EDIT", deal_id: "D-0001", fields: { terms: "x".repeat(201) } }, "거래 조건은(는) 200자까지입니다"],
      [{ kind: "CUSTOMER_NOTE", customer_id: "C1" }, "메모를 입력하세요"],
      [{ kind: "MESSAGE_DRAFT", customer_id: "C1", text: " " }, "보낼 메시지를 입력하세요"],
      [{ kind: "MESSAGE_DRAFT", customer_id: "C1", text: "가".repeat(1001) }, "메시지는 1000자까지입니다"],
    ];
    for (const [r, error] of bad) expect(checkRequest({ ...base, ...r }, base.id, [APPROVER]), JSON.stringify(r)).toEqual({ ok: false, error });
    expect(checkRequest({ ...base, kind: "DEAL_STAGE", stages: 13, deal_id: "D-0001", stage: 7, amount: 100.5, paid_on: "2026-10-11", message_id: "m1", note: "n" }, base.id, [APPROVER])).toEqual({
      ok: true,
      request: { schema_version: 1, id: base.id, kind: "DEAL_STAGE", actor: APPROVER, note: "n", stages: 13, deal_id: "D-0001", stage: 7, amount: 100.5, paid_on: "2026-10-11", message_id: "m1" },
    });
  });
});

describe("Telegram customers (kit 0.9.0 receive; 0.10.0: sending refused while TG_SEND_ENABLED is false, the default)", () => {
  const TG_DRAFT_REFUSAL = "Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on";
  const TG_APPROVE_REFUSAL = TG_DRAFT_REFUSAL;
  const C = SEED_TG.customer_id;
  const pass = (now: () => Date = () => NOW) => bridge({ now }).runOnce();

  /** The loopback admin screen over this test's database. */
  async function adminServer(extra: { messageLabeler?: () => ClaudeMessageLabeler; telegramSend?: boolean } = {}): Promise<{ call: (method: string, path: string, body?: string) => Promise<{ status: number; text: string }>; close: () => Promise<void>; store: SettingsStore }> {
    const store = new SettingsStore(db, "postgresql://db.internal:5432/crm");
    const server: Server = await startAdminServer(store, {
      port: 0, approvals: new DispatchApprovals(new CrmRepository(db), () => NOW.toISOString(), { telegramSend: extra.telegramSend === true }), messages: new MessageRepository(db), now: () => NOW,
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
      buyer_code: null, buyer_in_erp: false, buyer_how: null, buyer_unlinked: false, phone_full: null, tg_user_id: null, first_contact: false,
      profile_name: "Rustam Testov", // kit 0.12.0: the customer's own Telegram first and last name (they have written)
      erp_docs: [],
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

  it("kit 0.12.11 ② messages.json media: each attachment's kind, type, size, redacted file name, where the file is and whether a screen copy can be shown - never a file id, Meta media id, hash or object name; a caption stays the text", async () => {
    const { inbound } = await seed();
    await seedTelegram(db);
    const media = await seedTelegramMedia(db);
    // a WhatsApp image keeps Meta's media id and hash only (nothing downloaded): metadata, no state, no copy
    const wa = (await new MessageRepository(db).insertMessage({
      channel: "whatsapp", external_id: "wamid.IMG1", direction: "in", source: "live", customer_id: "C1", type: "image", sent_at: "2026-10-11T01:30:00Z", text: null,
      media: [{ kind: "image", id: "meta-media-id-0001", mime_type: "image/jpeg", sha256: "cd".repeat(32) }],
    }))!;
    const state = await buildCloudState(db, { now: () => NOW });
    const m = (id: string) => state.messages.messages.find((x) => x.message_id === id)!;
    expect(m(media.photo)).toMatchObject({ kind: "image", text_redacted: "engine bay, as asked", media: [{ idx: 0, kind: "image", mime_type: "image/jpeg", size: 1_288_490, filename_redacted: null, state: "stored", preview: true }] });
    expect(m(media.pending).media).toEqual([{ idx: 0, kind: "image", mime_type: "image/jpeg", size: 180_000, filename_redacted: null, state: "pending", preview: false, preview_small: false }]);
    // the file name with the customer's names masked, as a text is
    expect(m(media.scan).media).toEqual([{ idx: 0, kind: "document", mime_type: "image/png", size: 2_400_000, filename_redacted: "[NAME] [NAME] passport.png", state: "stored", preview: true, preview_small: true }]);
    expect(m(media.big).media).toEqual([{ idx: 0, kind: "document", mime_type: "application/pdf", size: 25_000_000, filename_redacted: "price_list.pdf", state: "too_large", preview: false, preview_small: false }]);
    expect(m(media.echo)).toMatchObject({ direction: "echo", media: [{ kind: "image", state: "skipped", preview: false }] });
    expect(m(wa).media).toEqual([{ idx: 0, kind: "image", mime_type: "image/jpeg", size: null, filename_redacted: null, state: null, preview: false, preview_small: false }]);
    // a message without attachments: null
    expect(m(inbound).media).toBeNull();
    expect(state.messages.messages.every((x) => x.media === null || (Array.isArray(x.media) && x.media.length > 0))).toBe(true);
    const all = JSON.stringify(state.messages);
    for (const s of ["AgADseed", "not-real", "meta-media-id", "ab".repeat(32), "cd".repeat(32), "media/telegram", "previews/", `${SEED_TG.last_name} passport`, "sha256", "file_unique_id", "object_name"]) expect(all, s).not.toContain(s);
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

  it("a Telegram dispatch cannot be approved while sending is off (DispatchApprovals, DISPATCH_APPROVE, the admin screen): refused, nothing enqueued; rejecting it works", async () => {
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
      expect(page).toContain("Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on — 켜기 전에는 승인할 수 없습니다(반려는 됩니다)");
      expect(page).toContain(">승인 — 보내기</button>"); // the button text stays
      expect(page.match(/Telegram 발송이 꺼져 있습니다/g)).toHaveLength(1); // only the Telegram card
      expect(page).not.toContain("0.9.2");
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

  /** The company account's session as the tg-user sender uses it (no GramJS): every send goes out with the next message id. */
  const fakeAccount = (sent: Array<{ userId: string; text: string }>): TgUserApi => {
    let id = 700;
    return {
      me: async () => ({ user_id: String(SEED_TG.owner_user_id), first_name: "G9 Test", last_name: null, username: null, phone_last4: "0001" }),
      contacts: async () => [],
      resolveUser: async () => "-1234567890123",
      sendText: async (userId, _hash, text) => (sent.push({ userId, text }), String(id++)),
      logout: async () => {},
      close: async () => {},
    };
  };

  it("PROPOSAL_DRAFT (kit 0.12.10): a Telegram customer is offered as MESSAGE_DRAFT reaches one - refused with its words while sending is off; on, channel telegram (no adapter list, no 24-hour window), approved into the tg-user send queue and sent into the conversation", async () => {
    await seed();
    await seedTelegram(db);
    const crm = new CrmRepository(db);
    // a stored search of the Telegram customer's inquiry QTG1 with seedCloud's car (VIS NA123456) as its pick
    const s1 = (await crm.listSearches("Q1"))[0]!;
    await crm.saveSearch({ ...s1, search_id: "STG1", inquiry_id: "QTG1", customer_id: C, created_at: "2026-10-11T02:50:00Z" } as never);
    const tgBridge = (telegramSend: boolean) => new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, telegramSend });
    // what refused it before: the settings' channel list has no Telegram adapter (and the 24-hour window is WhatsApp's)
    const cfg = await new SettingsStore(db, "cloud-sync").loadConfig();
    expect(channelDecision((await crm.getCustomer(C))!, (await crm.lastInbound()).get(C), NOW.toISOString(), cfg)).toMatchObject({ eligible: false, reason: "CHANNEL_NOT_REGISTERED" });
    // sending off: MESSAGE_DRAFT's refusal, nothing made
    request("tgProp000001", { kind: "PROPOSAL_DRAFT", customer_id: C, inquiry_id: "QTG1", vis: ["NA123456"] });
    await tgBridge(false).runOnce();
    expect(done("tgProp000001")).toMatchObject({ ok: false, error: TG_DRAFT_REFUSAL });
    expect(await crm.getDispatch("offer-tgProp000001")).toBeNull();
    // on: the offer waits for approval on channel telegram, rendered for the customer
    request("tgProp000002", { kind: "PROPOSAL_DRAFT", customer_id: C, inquiry_id: "QTG1", vis: ["NA123456"], note: "Telegram 으로" });
    await tgBridge(true).runOnce();
    expect(done("tgProp000002")?.ok).toBe(true);
    const offer = (await crm.getDispatch("offer-tgProp000002"))!;
    expect(offer).toMatchObject({ status: "pending_approval", kind: "offer", channel: "telegram", inquiry_id: "QTG1", recipient_ids: [C], lot_keys: [KEY], drafted_by: `apps-script:${APPROVER}`, proposed_from: "STG1", note: "Telegram 으로" });
    expect(String(offer.body)).toMatch(/^Dear Rustam Testov,[\s\S]*1\. Kia Sorento/u);
    expect((await db.query("SELECT channel FROM crm_dispatches WHERE dispatch_id = 'offer-tgProp000002'")).rows).toEqual([{ channel: "telegram" }]);
    expect((gcs.json(STATE_FILES.approvals) as CloudApprovals).pending.find((p) => p.dispatch_id === "offer-tgProp000002")).toMatchObject({ kind: "offer", customer: { customer_id: C, tg_last4: "1234", channel: "telegram" } });
    // approved: the tg-user send queue (as any Telegram dispatch) and the outbox message on dispatch.telegram
    request("tgPropAppr01", { kind: "DISPATCH_APPROVE", dispatch_id: "offer-tgProp000002" });
    await tgBridge(true).runOnce();
    expect(done("tgPropAppr01")?.ok).toBe(true);
    expect((await db.query("SELECT status, channel, send_state, send_attempts FROM crm_dispatches WHERE dispatch_id = 'offer-tgProp000002'")).rows).toEqual([
      { status: "approved", channel: "telegram", send_state: "queued", send_attempts: 0 },
    ]);
    expect((await db.query("SELECT routing_key, payload FROM crm_outbox")).rows).toEqual([{ routing_key: "dispatch.telegram", payload: { dispatch_id: "offer-tgProp000002" } }]);
    // the sender takes it: the exact body to the customer's Telegram id, then the message in their conversation (kit 0.12.10)
    const sent: Array<{ userId: string; text: string }> = [];
    const r = await new TgSender(db, fakeAccount(sent), { minGapSeconds: 0, dailyMax: 10, now: () => NOW, log: () => {}, sleep: async () => {} }).run(String(SEED_TG.owner_user_id));
    expect(r).toMatchObject({ sent: 1, failed: 0 });
    expect(sent).toEqual([{ userId: String(SEED_TG.user_id), text: String(offer.body) }]);
    const st = await buildCloudState(db, { now: () => NOW, telegramSend: true });
    expect(st.messages.messages.filter((m) => m.dispatch_id === "offer-tgProp000002").map((m) => [m.direction, m.origin, m.at, m.customer?.customer_id])).toEqual([["echo", "crm", NOW.toISOString(), C]]);
    expect(st.approvals.recent_decided.find((d) => d.dispatch_id === "offer-tgProp000002")).toMatchObject({ status: "approved", send_state: "sent", sent_at: NOW.toISOString(), customer: { customer_id: C, channel: "telegram" } });
  });

  it("PROPOSAL_DRAFT (kit 0.12.10 review): a buyer is one person - an offer to a Telegram customer whose ERP buyer opted out on another channel is refused like a draft; one made before the opt-out is refused at approval, and one approved before it is not sent", async () => {
    await seed();
    await seedTelegram(db);
    const crm = new CrmRepository(db);
    const s1 = (await crm.listSearches("Q1"))[0]!;
    await crm.saveSearch({ ...s1, search_id: "STG1", inquiry_id: "QTG1", customer_id: C, created_at: "2026-10-11T02:50:00Z" } as never);
    // the Telegram card and the WhatsApp card are one ERP buyer
    for (const id of [C, "C1"]) await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ($1, 'UZ.TESTBUYER', 'manual', 'kim')", [id]);
    const tgBridge = () => new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, telegramSend: true });
    const optOut = (at: string) => new MessageRepository(db).addConsent({ customer_id: "C1", channel: "whatsapp", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: null, recorded_by: "test", at });
    // made before the opt-out: kept with the buyer's code; the WhatsApp card opts out; the approval refuses it
    request("byProp000001", { kind: "PROPOSAL_DRAFT", customer_id: C, inquiry_id: "QTG1", vis: ["NA123456"] });
    await tgBridge().runOnce();
    expect(done("byProp000001")?.ok).toBe(true);
    expect(await crm.getDispatch("offer-byProp000001")).toMatchObject({ status: "pending_approval", buyer_code: "UZ.TESTBUYER" });
    // approved first (a second offer), then the opt-out: the sender does not send it
    request("byProp000002", { kind: "PROPOSAL_DRAFT", customer_id: C, inquiry_id: "QTG1", vis: ["NA123456"] });
    await tgBridge().runOnce();
    request("byAppr000002", { kind: "DISPATCH_APPROVE", dispatch_id: "offer-byProp000002" });
    await tgBridge().runOnce();
    expect(done("byAppr000002")?.ok).toBe(true);
    await optOut("2026-10-11T02:59:00Z");
    request("byAppr000001", { kind: "DISPATCH_APPROVE", dispatch_id: "offer-byProp000001" });
    await tgBridge().runOnce();
    expect(done("byAppr000001")).toMatchObject({ ok: false, error: "이 바이어(다른 채널의 고객)가 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요" });
    const sent: Array<{ userId: string; text: string }> = [];
    const r = await new TgSender(db, fakeAccount(sent), { minGapSeconds: 0, dailyMax: 10, now: () => NOW, log: () => {}, sleep: async () => {} }).run(String(SEED_TG.owner_user_id));
    expect(r).toMatchObject({ sent: 0, failed: 1 });
    expect(sent).toEqual([]);
    // a new offer now: refused with draft()'s words, nothing made
    request("byProp000003", { kind: "PROPOSAL_DRAFT", customer_id: C, inquiry_id: "QTG1", vis: ["NA123456"] });
    await tgBridge().runOnce();
    expect(done("byProp000003")).toMatchObject({ ok: false, error: BUYER_WITHDRAWN });
    expect(await crm.getDispatch("offer-byProp000003")).toBeNull();
  });

  it("approvals.json 최근 결정 (kit 0.12.10): each decision with its recipient - id, stored name, the dispatch's channel - and an approved Telegram message's send state; no text, no lot", async () => {
    await seed();
    await seedTelegram(db);
    const crm = new CrmRepository(db);
    const approvals = new DispatchApprovals(crm, () => "2026-10-11T02:55:00.000Z", { telegramSend: true });
    for (const [id, body] of [["DTG-sent", "We have the Camry."], ["DTG-fail", "Second message"], ["DTG-wait", "Third message"]] as const) {
      await crm.recordDispatch({ dispatch_id: id, inquiry_id: null, channel: "telegram", created_at: "2026-10-11T02:50:00Z", kind: "draft", subject: "직접 작성", body, recipient_ids: [C], lot_keys: [] });
      await approvals.approve(id, { by: "kim" });
    }
    await approvals.approve("D1", { by: "lee" }); // seedCloud's WhatsApp offer: no send state
    await db.query("UPDATE crm_dispatches SET send_state = 'sent', sent_at = '2026-10-11T02:56:00Z', sent_message_id = '7000000001:501' WHERE dispatch_id = 'DTG-sent'");
    await db.query("UPDATE crm_dispatches SET send_state = 'failed', send_error = $2 WHERE dispatch_id = $1", ["DTG-fail", "받는 사람의 개인정보 설정 · 차단으로 보낼 수 없습니다(USER_PRIVACY_RESTRICTED)"]);
    // a decision about someone who is no customer (a recipient id the CRM never stored): no recipient
    await crm.recordDispatch({ dispatch_id: "D-nobody", inquiry_id: null, channel: "whatsapp", created_at: "2026-10-11T02:30:00Z", subject: "s", body: "b", recipient_ids: ["C-missing"], lot_keys: [] });
    await crm.decideDispatch("D-nobody", "rejected", { by: "kim", at: "2026-10-11T02:40:00Z", note: null });
    const st = await buildCloudState(db, { now: () => NOW });
    const decided = (id: string, status: string, by: string, at: string) => ({ dispatch_id: id, status, decided_by: by, decided_at: at });
    const tg = { customer_id: C, name: "Rustam Testov", channel: "telegram" };
    expect(st.approvals.recent_decided).toEqual([
      { ...decided("D1", "approved", "lee", "2026-10-11T02:55:00.000Z"), customer: { customer_id: "C1", name: "Test Aziz", channel: "whatsapp" }, send_state: null, sent_at: null, send_error: null, send_at: null },
      { ...decided("DTG-fail", "approved", "kim", "2026-10-11T02:55:00.000Z"), customer: tg, send_state: "failed", sent_at: null, send_error: "받는 사람의 개인정보 설정 · 차단으로 보낼 수 없습니다(USER_PRIVACY_RESTRICTED)", send_at: null },
      { ...decided("DTG-sent", "approved", "kim", "2026-10-11T02:55:00.000Z"), customer: tg, send_state: "sent", sent_at: "2026-10-11T02:56:00.000Z", send_error: null, send_at: null },
      // kit 0.12.11: a queued one says when the sender may take it (the approval + the cancel window - 0 s here)
      { ...decided("DTG-wait", "approved", "kim", "2026-10-11T02:55:00.000Z"), customer: tg, send_state: "queued", sent_at: null, send_error: null, send_at: "2026-10-11T02:55:00.000Z" },
      { ...decided("D-nobody", "rejected", "kim", "2026-10-11T02:40:00.000Z"), customer: null, send_state: null, sent_at: null, send_error: null, send_at: null },
    ]);
    // nothing of the messages or the cars
    const text = JSON.stringify(st.approvals.recent_decided);
    for (const s of ["We have the Camry", "Second message", "Third message", KEY, "NA123456", "Sorento", "7000000001:501"]) expect(text, s).not.toContain(s);
  });

  it("buyers.json telegram.checks (kit 0.12.10): the sending account not the allowed, connected one - while the service's status is fresh - and the sends the bot never delivered back; [] when nothing is wrong", async () => {
    await seed();
    await seedTelegram(db);
    expect((await buildBuyers(db, NOW)).telegram.checks).toEqual([]);
    const status = (business: { state: string; others_last4: string[] }) =>
      writeTgAccountStatus(db, {
        connected: true, account: { first_name: "G9 Test", username: null, user_id_last4: "0001" }, business: business as never, contacts_synced_at: null, contacts: null,
        send_enabled: true, sent_today: 1, queued: 0, failed_24h: 0, stopped_until: null, error: null, at: NOW.toISOString(),
      });
    await status({ state: "other", others_last4: ["0002"] });
    // a send the sender logged 30 minutes ago, never delivered back by the bot
    await new MessageRepository(db).insertMessage({
      channel: "telegram", external_id: tgExternalId(SEED_TG.owner_user_id, SEED_TG.user_id, 90), direction: "echo", source: "live", customer_id: C, type: "text",
      sent_at: new Date(NOW.getTime() - 30 * 60_000).toISOString(), text: "We have the Camry.", state: "done", dispatch_id: "DTG-x", data: { dispatch_id: "DTG-x", origin: "crm", logged_by: "tg-user" },
    });
    const account = "발송 계정(MTProto …0001)이 Business 봇을 연결한 허용 계정(…0002)이 아닙니다 — 앱에서 쓴 메시지 · 고객 답장이 들어오지 않습니다(같은 계정에 봇을 연결하거나 그 계정으로 sudo g9crm cred set tg-user)";
    const missing = missingEchoLine(1);
    expect(missing).toBe("Business 봇이 보낸 메시지를 받지 못함 1건(최근 24시간) — 앱에서 쓴 메시지 · 고객 답장도 들어오지 않을 수 있음 · 봇 연결 확인");
    expect((await buildBuyers(db, NOW)).telegram.checks).toEqual([account, missing]);
    // the service stopped writing: its word on the connection goes (the error says it stopped); the count stays
    expect((await buildBuyers(db, new Date(NOW.getTime() + TG_STATUS_STALE_MS + 1000))).telegram).toMatchObject({ connected: null, error: TG_STALE_ERROR, checks: [missing] });
    // delivered back, the account the connected one: nothing to say
    await db.query(`UPDATE crm_messages SET data = data || jsonb_build_object('bot_echo_at', $1::text) WHERE dispatch_id = 'DTG-x'`, [NOW.toISOString()]);
    await status({ state: "allowed", others_last4: [] });
    expect((await buildBuyers(db, NOW)).telegram.checks).toEqual([]);
    // the export carries no message, customer or whole id
    await status({ state: "other", others_last4: ["0002"] });
    const all = JSON.stringify((await buildCloudState(db, { now: () => NOW })).buyers.telegram);
    for (const s of ["We have the Camry", C, String(SEED_TG.owner_user_id), String(SEED_TG.user_id)]) expect(all, s).not.toContain(s);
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

  it("admin screen: the Telegram row (TG …1234, no phone), the echo label, edited / deleted marks, the 발송 row follows TG_SEND_ENABLED; WhatsApp customers as before", async () => {
    const { inbound } = await seed();
    const tg = await seedTelegram(db);
    // the customer sent /stop on Telegram (the worker records the withdrawal with channel telegram)
    await new MessageRepository(db).addConsent({ customer_id: C, channel: "telegram", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: tg.inbound, recorded_by: "tg-worker", at: "2026-10-11T02:45:00Z" });
    const admin = await adminServer();
    try {
      const thread = (await admin.call("GET", `/messages/thread?customer=${C}&focus=${tg.edited}`)).text;
      for (const s of [
        "Telegram 자동 등록", "<b>Telegram</b><span><span class=\"mono\">TG …1234</span> <span class=\"muted\">· Business 연결</span>", "(연결: Telegram ID · Telegram 사용자 이름)",
        "<bdi>Rustam Testov</bdi> <span class=\"muted\">(Telegram 프로필에서 추출)</span>", "<b>발송</b>", "Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on — 그 전에는 Telegram Web 에서 답하세요 — 고객의 마지막 메시지 10-11 11:40 KST",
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
      expect(thread).not.toContain("0.9.2");
    } finally {
      await admin.close();
    }
    // TG_SEND_ENABLED=true: approved drafts go out from the company account, no 24-hour window
    const on = await adminServer({ telegramSend: true });
    try {
      const thread = (await on.call("GET", `/messages/thread?customer=${C}&focus=${tg.edited}`)).text;
      expect(thread).toContain("켜짐 — 승인한 초안을 회사 Telegram 계정으로 보냄(24시간 제한 없음) — 고객의 마지막 메시지 10-11 11:40 KST");
      expect(thread).not.toContain("Telegram 발송이 꺼져 있습니다");
    } finally {
      await on.close();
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
        "발송: VM 에서 sudo g9crm tg send on 이면 담당자가 승인한 초안을 회사 Telegram 계정(VM 의 로그인 세션)으로 보냅니다 — 꺼져 있으면 Telegram Web 에서 답하세요.",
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

describe("바이어 (kit 0.10.0: buyers.json, buyer links, the buyer requests, Telegram sending, deal suggestions)", () => {
  const KZ = "KZ.TEST BUYER";
  const AE = "AE.EXAMPLE TRADING";
  const OTHER = "KZ.OTHER BUYER";
  const LEGACY = "TEST-LEGACY-01";
  const TG_SEND_REFUSED = "Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on";
  /** 09:30 KST on 10-11: stock days run to 2026-10-11. */
  const IMPORTED_AT = "2026-10-11T00:30:00.000Z";
  const C = SEED_TG.customer_id;
  const KZC = "CWA-kz0001";
  const customers = () => gcs.json(STATE_FILES.customers) as CloudCustomers;
  const buyers = () => gcs.json(STATE_FILES.buyers) as CloudBuyers;
  const buyerOf = (code: string) => buyers().buyers.find((b) => b.code === code)!;
  const card = (id: string) => customers().customers.find((c) => c.customer_id === id);
  const makeBridge = (o: Partial<CloudBridgeOptions> = {}) => new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, ...o });
  const pass = (o: Partial<CloudBridgeOptions> = {}) => makeBridge(o).runOnce();
  const on = { telegramSend: true } as const;
  const answers = (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, done(id) === null ? "(none)" : done(id)!.ok ? "ok" : done(id)!.error]));

  type Line = {
    no?: string | null; date: string | null; model: string; year: number; vin?: string | null; amount: number | null; usd?: number | null; received: number; lastPaid?: string | null;
    status: "견적" | "진행" | "완납" | "종결"; close?: "final" | "terminated" | null; paid?: string | null; in?: string | null; out?: string | null; shipped?: boolean; doc?: string | null;
    /** kit 0.12.9: the document's P/I 발행일 · 정식 계약일 · 견적번호, a 견적 line's document vehicle */
    pi?: string | null; final?: string | null; piNo?: string | null; docVid?: string | null;
  };
  async function contract(importId: string, vid: string, buyer: string, k: Line): Promise<void> {
    await db.query(
      `INSERT INTO crm_erp_contracts (erp_vid, buyer_code, contract_no, contract_date, model, year, vin_tail, amount_krw, amount_usd, received_krw, last_paid_date,
         status, close_kind, paid_date, in_date, out_date, shipped, doc, import_id, pi_date, final_date, pi_no, doc_vid)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
      [vid, buyer, k.no ?? null, k.date, k.model, k.year, k.vin ?? null, k.amount, k.usd ?? null, k.received, k.lastPaid ?? null, k.status, k.close ?? null, k.paid ?? null, k.in ?? null, k.out ?? null, k.shipped ?? false, k.doc ?? null, importId,
        k.pi ?? null, k.final ?? null, k.piNo ?? null, k.docVid ?? null],
    );
  }

  /** The mirror of one day-close ledger: four buyers (standard codes and a legacy one) and six contract lines. */
  async function seedErp(): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO crm_erp_imports (source, file_id, file_name, close_date, md5, imported_at, status, buyers, contracts)
       VALUES ('drive', 'file-test-0001', '재고관리대장_원장_마감_20261010.json', '2026-10-10', '0123456789abcdef0123456789abcdef', $1, 'ok', 4, 6) RETURNING import_id::text AS id`,
      [IMPORTED_AT],
    );
    const id = rows[0]!.id;
    const buyer = (b: { code: string; iso: string | null; name: string; phone?: string; messenger?: string; email?: string; phones?: string[]; aliases?: string[]; legacy?: boolean }) =>
      db.query("INSERT INTO crm_erp_buyers (code, iso, name, phone, messenger, email, phones, aliases, legacy, import_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)", [
        b.code, b.iso, b.name, b.phone ?? null, b.messenger ?? null, b.email ?? null, b.phones ?? [], JSON.stringify(b.aliases ?? []), b.legacy ?? false, id,
      ]);
    await buyer({ code: KZ, iso: "KZ", name: "TEST BUYER", phone: "+7 700 000 0001", messenger: "Telegram @kz_test_buyer", email: "kz.test@example.com", phones: ["77000000001"], aliases: ["KZ.TEST BUYR"] });
    await buyer({ code: AE, iso: "AE", name: "EXAMPLE TRADING", phone: "+971 50 000 0001", phones: ["971500000001"] });
    await buyer({ code: OTHER, iso: "KZ", name: "OTHER BUYER", phones: ["77000000003"] });
    await buyer({ code: LEGACY, iso: null, name: LEGACY, legacy: true });
    await contract(id, "V1", KZ, { no: "G9_20261001-1", date: "2026-10-01", model: "Kia Sorento", year: 2021, vin: "A12345", amount: 30_000_000, received: 10_000_000, lastPaid: "2026-10-03", status: "진행", in: "2026-08-28", doc: "P/I", pi: "2026-09-28" });
    await contract(id, "V2", KZ, { no: "G9_20260915-2", date: "2026-09-15", model: "Hyundai Porter 2", year: 2020, vin: "B23456", amount: 20_000_000, received: 20_000_000, lastPaid: "2026-10-08", status: "완납", paid: "2026-10-08", in: "2026-08-01", out: "2026-10-09", shipped: true, doc: "정식 01차", pi: "2026-09-10", final: "2026-09-15" });
    await contract(id, "V3", KZ, { no: "G9_20260801-1", date: "2026-08-01", model: "Kia Morning", year: 2019, vin: "C34567", amount: 15_000_000, received: 1_000_000, lastPaid: "2026-08-02", status: "종결", close: "terminated", in: "2026-07-20" });
    await contract(id, "V4", KZ, { date: "2026-10-05", model: "Hyundai Avante", year: 2022, vin: "D45678", amount: 12_000_000, received: 0, status: "진행", in: "2026-08-01" });
    await contract(id, "V5", AE, { no: "G9_20261009-1", date: "2026-10-09", model: "Toyota Camry", year: 2020, vin: "E56789", amount: 25_000_000, usd: 18000.5, received: 0, status: "진행", in: "2026-10-01" });
    await contract(id, "V6", OTHER, { no: "G9_20261008-1", date: "2026-10-08", model: "Kia K5", year: 2021, amount: 18_000_000, received: 18_000_000, lastPaid: "2026-10-09", status: "완납", paid: "2026-10-09", in: "2026-09-20" });
    return id;
  }

  /** A WhatsApp customer whose number is the Kazakh buyer's; its message today names the buyer. */
  async function kzCustomer(): Promise<string> {
    const messages = new MessageRepository(db);
    await new CrmRepository(db).upsertCustomer({ customer_id: KZC, name: "Kazakh Test", channel: "whatsapp", phone: "+77000000001", country: "KZ", language: "ru", created_at: "2026-10-01T00:00:00Z" });
    await messages.linkIdentity("wa_id", "77000000001", KZC, "2026-10-01T00:00:00Z");
    const id = (await messages.insertMessage({ channel: "whatsapp", external_id: "wamid.KZ1", direction: "in", source: "live", customer_id: KZC, type: "text", sent_at: "2026-10-11T01:30:00Z", text: "Hi, TEST BUYER here, need Sorento 2021 to Almaty" }))!;
    await messages.touchWindow(KZC, "2026-10-11T01:30:00Z", null);
    return id;
  }

  /** The company account's contacts: one with the Kazakh buyer's number, one whose name is the Emirati buyer's (a candidate). */
  async function tgContacts(): Promise<void> {
    const add = (id: string, phone: string, first: string, last: string, username: string | null) =>
      db.query("INSERT INTO crm_tg_account_contacts (user_id, access_hash, phone_e164, first_name, last_name, username, seen_at) VALUES ($1, '-1234567890123', $2, $3, $4, $5, $6)", [id, phone, first, last, username, "2026-10-11T01:00:00Z"]);
    await add("7000000001", "77000000001", "Kazakh", "Contact", "kz_contact01");
    await add("7000000002", "971500000002", "Example", "Trading", null);
  }

  /** A Telegram customer with a message today (identity tg_user_id, profile, last_inbound_at). */
  async function tgCustomer(id: string, userId: string, name: string): Promise<void> {
    const messages = new MessageRepository(db);
    const tg = new TelegramRepository(db);
    await new CrmRepository(db).upsertCustomer({ customer_id: id, name, channel: "telegram", created_at: "2026-10-05T00:00:00Z" });
    await messages.linkIdentity("tg_user_id", userId, id, "2026-10-05T00:00:00Z");
    await tg.upsertTgContact({ customer_id: id, tg_user_id: userId, first_name: name });
    await messages.insertMessage({ channel: "telegram", external_id: tgExternalId(SEED_TG.owner_user_id, userId, 1), direction: "in", source: "live", customer_id: id, type: "text", sent_at: "2026-10-11T02:30:00Z", text: "Hello" });
    await tg.touchTgInbound(id, "2026-10-11T02:30:00Z");
  }

  it("buyers.json: every ERP buyer - Korean country, links, its Telegram contact, contracts newest first with stock bands for unshipped ones, ledger totals - the candidates, the ERP and Telegram lines", async () => {
    await seedErp();
    await kzCustomer();
    await tgContacts();
    await db.query("INSERT INTO crm_tg_account_status (id, data) VALUES (1, $1)", [
      JSON.stringify({ connected: true, account: { first_name: "G9 Test", username: "g9_test_account", user_id_last4: "0001" }, contacts_synced_at: "2026-10-11T01:00:00Z", error: null, sent_today: 0, at: "2026-10-11T02:59:30.000Z" }),
    ]);
    expect(await pass(on)).toMatchObject({ buyers: 4, uploaded: ["approvals", "messages", "inquiries", "customers", "buyers", "templates", "web_pages", "photo_info", "photo_picks", "marks", "summary"] });
    const b = buyers();
    expect(b.schema_version).toBe(1);
    // a ledger imported before, no ERP folder on this VM (no [지금 불러오기])
    expect(b.erp).toEqual({ configured: true, folder: false, file_name: "재고관리대장_원장_마감_20261010.json", close_date: "2026-10-10", imported_at: IMPORTED_AT, status: "ok", error: null, buyers: 4, contracts: 6, age_bands: { watch: 30, long: 40, bad: 60 } });
    expect(b.telegram).toEqual({ send_enabled: true, connected: true, account: { first_name: "G9 Test", username: "g9_test_account", user_id_last4: "0001" }, contacts_synced_at: "2026-10-11T01:00:00.000Z", error: null, checks: [] });
    expect(b.buyers.map((x) => [x.code, x.country])).toEqual([[AE, "UAE"], [OTHER, "카자흐스탄"], [KZ, "카자흐스탄"], [LEGACY, null]]);
    expect(buyerOf(KZ)).toEqual({
      code: KZ, iso: "KZ", country: "카자흐스탄", name: "TEST BUYER", text_name: "TEST BUYER", phone: "+7 700 000 0001", messenger: "Telegram @kz_test_buyer", email: "kz.test@example.com",
      aliases: ["KZ.TEST BUYR"], legacy: false,
      customers: [{ customer_id: KZC, channel: "whatsapp", how: "phone" }],
      whatsapp: "+77000000001",
      telegram: { user_id: "7000000001", username: "kz_contact01", phone: "+77000000001", customer_id: null, first_contact: true, lang: null },
      contracts: [
        // kit 0.12.9: each line with the ERP stage of its document (the highest fact; 물류 once paid in full) and its P/I 발행일
        { vid: "V4", no: null, date: "2026-10-05", model: "Hyundai Avante", year: 2022, vin_tail: "D45678", amount_krw: 12_000_000, amount_usd: null, received_krw: 0, unpaid_krw: 12_000_000, status: "진행", close_kind: null, paid_date: null, last_paid_date: null, in_date: "2026-08-01", out_date: null, shipped: false, stock_days: 71, band: "bad", doc: null, stage: null, stage_name: null },
        { vid: "V1", no: "G9_20261001-1", date: "2026-10-01", model: "Kia Sorento", year: 2021, vin_tail: "A12345", amount_krw: 30_000_000, amount_usd: null, received_krw: 10_000_000, unpaid_krw: 20_000_000, status: "진행", close_kind: null, paid_date: null, last_paid_date: "2026-10-03", in_date: "2026-08-28", out_date: null, shipped: false, stock_days: 44, band: "long", doc: "P/I", pi_date: "2026-09-28", stage: 7, stage_name: "입금 확인" },
        { vid: "V2", no: "G9_20260915-2", date: "2026-09-15", model: "Hyundai Porter 2", year: 2020, vin_tail: "B23456", amount_krw: 20_000_000, amount_usd: null, received_krw: 20_000_000, unpaid_krw: 0, status: "완납", close_kind: null, paid_date: "2026-10-08", last_paid_date: "2026-10-08", in_date: "2026-08-01", out_date: "2026-10-09", shipped: true, stock_days: null, band: null, doc: "정식 01차", pi_date: "2026-09-10", stage: 12, stage_name: "출고" },
        { vid: "V3", no: "G9_20260801-1", date: "2026-08-01", model: "Kia Morning", year: 2019, vin_tail: "C34567", amount_krw: 15_000_000, amount_usd: null, received_krw: 1_000_000, unpaid_krw: 0, status: "종결", close_kind: "terminated", paid_date: null, last_paid_date: "2026-08-02", in_date: "2026-07-20", out_date: null, shipped: false, stock_days: null, band: null, doc: null, stage: null, stage_name: null },
      ],
      // the terminated contract counts as closed and stays out of the amounts; the worst unshipped stock decides the band
      totals: { contracts: 4, open: 2, paid: 1, closed: 1, quotes: 0, billed_krw: 62_000_000, received_krw: 30_000_000, unpaid_krw: 32_000_000, last_contract_date: "2026-10-05", last_paid_date: "2026-10-08", max_stock_days: 71, band: "bad" },
    });
    expect(buyerOf(AE)).toMatchObject({
      iso: "AE", country: "UAE", customers: [], whatsapp: "+971500000001", telegram: null, aliases: [], legacy: false,
      contracts: [{ vid: "V5", no: "G9_20261009-1", amount_krw: 25_000_000, amount_usd: 18000.5, unpaid_krw: 25_000_000, stock_days: 10, band: "normal", doc: null }],
      totals: { contracts: 1, open: 1, paid: 0, closed: 0, quotes: 0, billed_krw: 25_000_000, received_krw: 0, unpaid_krw: 25_000_000, last_contract_date: "2026-10-09", last_paid_date: null, max_stock_days: 10, band: "normal" },
    });
    // paid in full but not shipped: still in stock
    expect(buyerOf(OTHER).contracts[0]).toMatchObject({ status: "완납", unpaid_krw: 0, shipped: false, stock_days: 21, band: "normal" });
    expect(buyerOf(LEGACY)).toEqual({
      code: LEGACY, iso: null, country: null, name: LEGACY, text_name: LEGACY, phone: null, messenger: null, email: null, aliases: [], legacy: true, customers: [], whatsapp: null, telegram: null, contracts: [],
      totals: { contracts: 0, open: 0, paid: 0, closed: 0, quotes: 0, billed_krw: 0, received_krw: 0, unpaid_krw: 0, last_contract_date: null, last_paid_date: null, max_stock_days: null, band: null },
    });
    // a candidate nobody confirmed: its number as a hint only (Q91); the user id is the request key
    expect(b.candidates).toEqual([{ tg_user_id: "7000000002", name: "Example Trading", phone_hint: "+971 … 0002", username: null, buyer_code: AE, score: 1 }]);
    expect(JSON.stringify(b)).not.toContain("971500000002");
    // a newer import that failed: the mirror (and its ledger) stays, the line says why
    await db.query("INSERT INTO crm_erp_imports (source, file_name, status, error, imported_at) VALUES ('drive', '재고관리대장_원장_마감_20261011.json', 'failed', '원장 JSON 을 읽지 못했습니다', '2026-10-11T02:00:00Z')");
    await pass(on);
    expect(buyers().erp).toMatchObject({ file_name: "재고관리대장_원장_마감_20261010.json", close_date: "2026-10-10", imported_at: IMPORTED_AT, status: "failed", error: "원장 JSON 을 읽지 못했습니다", buyers: 4, contracts: 6 });
    expect(buyerOf(KZ).contracts).toHaveLength(4);
  });

  it("keeps buyers.json within 2,000 buyers and 20,000 contracts: linked buyers first, then the newest by contract date; totals over all contracts; says so in erp.error", async () => {
    await seedErp();
    expect([MAX_BUYERS, MAX_CONTRACTS]).toEqual([2000, 20_000]);
    const cut = await buildBuyers(db, NOW, { maxBuyers: 2 });
    expect(cut.buyers.map((b) => b.code)).toEqual([AE, OTHER]);
    expect(cut.erp.error).toBe("화면에는 최근 바이어 2명(전체 4명) · 계약 2건(전체 6건)만 보냅니다");
    const few = await buildBuyers(db, NOW, { maxContracts: 3 });
    expect(few.buyers.map((b) => [b.code, b.contracts.map((c) => c.vid)])).toEqual([[AE, ["V5"]], [OTHER, ["V6"]], [KZ, ["V4"]], [LEGACY, []]]);
    expect(few.erp.error).toBe("화면에는 최근 계약 3건(전체 6건)만 보냅니다");
    const full = await buildBuyers(db, NOW);
    expect(full.erp.error).toBeNull();
    // the totals are the buyer's whole ledger, whatever the guard leaves out of its lines
    for (const b of few.buyers) expect(b.totals, b.code).toEqual(full.buyers.find((x) => x.code === b.code)!.totals);
    expect(few.buyers.find((b) => b.code === KZ)!.totals).toEqual({
      contracts: 4, open: 2, paid: 1, closed: 1, quotes: 0, billed_krw: 62_000_000, received_krw: 30_000_000, unpaid_krw: 32_000_000, last_contract_date: "2026-10-05", last_paid_date: "2026-10-08", max_stock_days: 71, band: "bad",
    });
    // buyers linked to a CRM customer come first - the guard never cuts them (here the oldest, and one without contracts)
    await kzCustomer();
    await relinkBuyers(db, NOW); // KZC by its number
    expect((await buildBuyers(db, NOW, { maxBuyers: 2 })).buyers.map((b) => b.code)).toEqual([AE, KZ]);
    await new CrmRepository(db).upsertCustomer({ customer_id: "CWA-legacy01", name: "Legacy Test", channel: "whatsapp", created_at: "2026-10-01T00:00:00Z" });
    await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ('CWA-legacy01', $1, 'manual', 'kim')", [LEGACY]);
    const linked = await buildBuyers(db, NOW, { maxBuyers: 2 });
    expect(linked.buyers.map((b) => b.code)).toEqual([KZ, LEGACY]);
    expect(linked.buyers.find((b) => b.code === KZ)!.totals).toEqual(full.buyers.find((b) => b.code === KZ)!.totals);
  });

  it("Q91: the whole number and Telegram user id only on the cards of customers linked to an ERP buyer; the last four digits everywhere else; the buyer's name masked", async () => {
    await seed();
    await seedTelegram(db);
    await seedErp();
    const kzMessage = await kzCustomer();
    await pass();
    expect(card(KZC)).toMatchObject({ phone_last4: "0001", buyer_code: KZ, buyer_how: "phone", phone_full: "+77000000001", tg_user_id: null });
    expect(card("C1")).toMatchObject({ phone_last4: "4567", buyer_code: null, buyer_how: null, phone_full: null, tg_user_id: null });
    expect(card(C)).toMatchObject({ tg_last4: "1234", buyer_code: null, buyer_how: null, phone_full: null, tg_user_id: null });
    // the linked buyer's name is one of the customer's names to mask; a destination stays readable
    expect((gcs.json(STATE_FILES.messages) as CloudMessages).messages.find((m) => m.message_id === kzMessage)!.text_redacted).toBe("Hi, [NAME] [NAME] here, need Sorento 2021 to Almaty");
    request("q91Link00001", { kind: "BUYER_LINK", customer_id: C, buyer_code: AE });
    await pass();
    expect(done("q91Link00001")?.ok).toBe(true);
    expect(card(C)).toMatchObject({ buyer_code: AE, buyer_how: "manual", phone_full: null, tg_user_id: String(SEED_TG.user_id) });
    const others = JSON.stringify([gcs.json(STATE_FILES.messages), gcs.json(STATE_FILES.approvals), gcs.json(STATE_FILES.inquiries), gcs.json(STATE_FILES.summary)]);
    for (const s of [String(SEED_TG.user_id), "77000000001", PHONE.slice(1)]) expect(others, s).not.toContain(s);
    expect(JSON.stringify(customers())).not.toContain(PHONE.slice(1)); // C1 is linked to no buyer
    request("q91Unlink001", { kind: "BUYER_UNLINK", customer_id: C });
    await pass();
    expect(card(C)).toMatchObject({ buyer_code: null, buyer_how: null, phone_full: null, tg_user_id: null });
    expect(JSON.stringify(customers())).not.toContain(String(SEED_TG.user_id));
    expect(buyerOf(AE).customers).toEqual([]);
    expect(buyerOf(KZ).customers).toEqual([{ customer_id: KZC, channel: "whatsapp", how: "phone" }]);
  });

  it("BUYER_LINK · BUYER_UNLINK · TG_CONTACT_LINK · TG_CONTACT_DISMISS: manual links, a person's decision on a contact (its customer linked at once), every refusal", async () => {
    await seedTelegram(db);
    await seedErp();
    await kzCustomer();
    await tgContacts();
    await tgCustomer("CTG-test0002", "7000000002", "Example Trading");
    const ids = ["bLink0000001", "bLink0000002", "bLink0000003", "bLink0000004", "bLink0000005", "bLink0000006", "tgLink000001", "tgLink000002", "tgLink000003", "tgDism000001", "tgDism000002"];
    request(ids[0]!, { kind: "BUYER_LINK", customer_id: C, buyer_code: AE });
    request(ids[1]!, { kind: "BUYER_LINK", customer_id: C, buyer_code: "AE.NOBODY" });
    request(ids[2]!, { kind: "BUYER_LINK", customer_id: "C-missing", buyer_code: AE });
    request(ids[3]!, { kind: "BUYER_LINK", customer_id: C, buyer_code: "AE.BAD\u0007CODE" });
    request(ids[4]!, { kind: "BUYER_LINK", customer_id: C });
    request(ids[5]!, { kind: "BUYER_UNLINK" });
    request(ids[6]!, { kind: "TG_CONTACT_LINK", tg_user_id: "7000000002", buyer_code: AE });
    request(ids[7]!, { kind: "TG_CONTACT_LINK", tg_user_id: "7000009999", buyer_code: AE });
    request(ids[8]!, { kind: "TG_CONTACT_LINK", tg_user_id: "abc", buyer_code: AE });
    request(ids[9]!, { kind: "TG_CONTACT_DISMISS", tg_user_id: 7000000001 });
    request(ids[10]!, { kind: "TG_CONTACT_DISMISS", tg_user_id: "7000009999" });
    expect(await pass()).toMatchObject({ requests: 11, ok: 3, rejected: 8 });
    expect(answers(ids)).toEqual({
      bLink0000001: "ok", bLink0000002: "ERP 바이어가 없습니다", bLink0000003: "고객이 없습니다", bLink0000004: "바이어 코드는 1 ~ 80자입니다 (제어 문자 없이)",
      bLink0000005: "바이어 코드가 없습니다", bLink0000006: "고객 번호가 없습니다",
      tgLink000001: "ok", tgLink000002: "Telegram 연락처가 없습니다", tgLink000003: "Telegram 사용자 ID 가 없습니다", tgDism000001: "ok", tgDism000002: "Telegram 연락처가 없습니다",
    });
    expect((await db.query("SELECT user_id, buyer_code, match FROM crm_tg_account_contacts ORDER BY user_id")).rows).toEqual([
      { user_id: "7000000001", buyer_code: null, match: "dismissed" },
      { user_id: "7000000002", buyer_code: AE, match: "manual" },
    ]);
    expect(card(C)).toMatchObject({ buyer_code: AE, buyer_how: "manual" });
    expect(card("CTG-test0002")).toMatchObject({ buyer_code: AE, buyer_how: "tg_contact", tg_user_id: "7000000002" });
    expect(buyers().candidates).toEqual([]);
    expect(buyerOf(AE)).toMatchObject({
      customers: [{ customer_id: C, channel: "telegram", how: "manual" }, { customer_id: "CTG-test0002", channel: "telegram", how: "tg_contact" }],
      telegram: { user_id: "7000000002", username: null, phone: "+971500000002", customer_id: "CTG-test0002" },
    });
    expect(buyerOf(KZ)).toMatchObject({ telegram: null, customers: [{ customer_id: KZC, channel: "whatsapp", how: "phone" }] });
    // an unlink is a manual row without a buyer: the relink leaves it so
    request("bUnlink00001", { kind: "BUYER_UNLINK", customer_id: KZC });
    await pass();
    expect(done("bUnlink00001")?.ok).toBe(true);
    expect(card(KZC)).toMatchObject({ buyer_code: null, buyer_how: null, phone_full: null });
    await relinkBuyers(db, NOW);
    expect((await db.query("SELECT buyer_code, how, by FROM crm_buyer_links WHERE customer_id = $1", [KZC])).rows).toEqual([{ buyer_code: null, how: "manual", by: `apps-script:${APPROVER}` }]);
  });

  it("BUYER_TG_DRAFT and Telegram drafts / approvals: refused while sending is off; on, the buyer's Telegram customer is made from its contact and approval queues the message", async () => {
    await seed();
    await seedTelegram(db);
    await seedErp();
    await tgContacts();
    // off (the default): refused before anything is made
    request("tgOff0000001", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "Hello from G9" });
    await pass();
    expect(done("tgOff0000001")).toMatchObject({ ok: false, error: TG_SEND_REFUSED });
    expect((await db.query("SELECT 1 FROM crm_customers WHERE channel = 'telegram'")).rows).toHaveLength(1);
    expect(customers().channels).toEqual({ telegram_send: false, whatsapp_send: false, send_delay_seconds: 0 });
    expect(buyers().telegram.send_enabled).toBe(false);
    // on: the customer is made from the matched contact and linked; the draft waits for approval like any other
    request("tgDraft00001", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "  Hello from G9  ", note: "첫 연락" });
    request("tgDraft00002", { kind: "BUYER_TG_DRAFT", buyer_code: LEGACY, text: "Hello" });
    request("tgDraft00003", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: " " });
    await pass(on);
    expect(answers(["tgDraft00001", "tgDraft00002", "tgDraft00003"])).toEqual({
      tgDraft00001: "ok",
      tgDraft00002: "이 바이어와 이어진 Telegram 연락처가 없습니다 — Telegram 연락처를 바이어에 연결하거나 [Telegram 에서 열기]로 대화를 시작하세요",
      tgDraft00003: "보낼 메시지를 입력하세요",
    });
    const made = (await new MessageRepository(db).findIdentity("tg_user_id", "7000000001"))!;
    expect(made).toMatch(/^CTG-[0-9a-f]{10}$/);
    expect(customers().channels).toEqual({ telegram_send: true, whatsapp_send: false, send_delay_seconds: 0 });
    expect(card(made)).toMatchObject({ name: "Kazakh Contact", channel: "telegram", phone_last4: null, tg_last4: "0001", buyer_code: KZ, buyer_how: "tg_contact", phone_full: null, tg_user_id: "7000000001" });
    // made by the draft: no message either way yet - a first contact (kit 0.12.0)
    expect(buyerOf(KZ).telegram).toEqual({ user_id: "7000000001", username: "kz_contact01", phone: "+77000000001", customer_id: made, first_contact: true, lang: "en" });
    const pending = (gcs.json(STATE_FILES.approvals) as CloudApprovals).pending.find((p) => p.dispatch_id === "draft-tgDraft00001")!;
    expect(pending).toMatchObject({ kind: "draft", body: "Hello from G9", customer: { customer_id: made, tg_last4: "0001", channel: "telegram" } });
    expect((await new CrmRepository(db).listDispatches()).find((d) => d.dispatch_id === "draft-tgDraft00001")).toMatchObject({ channel: "telegram", kind: "draft", status: "pending_approval", buyer_code: KZ, recipient_ids: [made], note: "첫 연락" });
    // a second message to the buyer goes to the same customer
    request("tgDraft00004", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "Second message" });
    await pass(on);
    expect((await new CrmRepository(db).listDispatches()).find((d) => d.dispatch_id === "draft-tgDraft00004")!.recipient_ids).toEqual([made]);
    expect((await db.query("SELECT 1 FROM crm_customers WHERE channel = 'telegram'")).rows).toHaveLength(2);
    // approval puts it in the tg-user send queue (and enqueues the outbox message as every approval does)
    request("tgAppr000001", { kind: "DISPATCH_APPROVE", dispatch_id: "draft-tgDraft00001" });
    await pass(on);
    expect(done("tgAppr000001")?.ok).toBe(true);
    const { rows: queued } = await db.query<{ status: string; send_state: string | null; next_send_at: Date | string | null; send_attempts: number }>(
      "SELECT status, send_state, next_send_at, send_attempts FROM crm_dispatches WHERE dispatch_id = 'draft-tgDraft00001'",
    );
    expect(queued[0]).toMatchObject({ status: "approved", send_state: "queued", send_attempts: 0 });
    expect(new Date(queued[0]!.next_send_at!).toISOString()).toBe(NOW.toISOString());
    expect((await db.query("SELECT routing_key, payload FROM crm_outbox")).rows).toEqual([{ routing_key: "dispatch.telegram", payload: { dispatch_id: "draft-tgDraft00001" } }]);
    expect(customers().dispatches.find((x) => x.dispatch_id === "draft-tgDraft00001")).toMatchObject({ status: "approved", send_state: "queued", sent_at: null, send_error: null });
    // the sender's states as the screen gets them; other dispatches have none
    await db.query("UPDATE crm_dispatches SET send_state = 'sent', sent_at = '2026-10-11T03:00:05Z', sent_message_id = '501' WHERE dispatch_id = 'draft-tgDraft00001'");
    await db.query(
      `UPDATE crm_dispatches SET status = 'approved', decided_by = 'kim', decided_at = '2026-10-11T03:00:00Z', send_state = 'failed', send_error = '받는 사람이 메시지를 받지 않도록 설정했습니다'
        WHERE dispatch_id = 'draft-tgDraft00004'`,
    );
    // the sent message comes back through the Business bot as the account's own message: the CRM's (origin crm)
    const echo = (await new MessageRepository(db).insertMessage({
      channel: "telegram", external_id: tgExternalId(SEED_TG.owner_user_id, 7000000001, 501), direction: "echo", source: "live", customer_id: made, type: "text", sent_at: "2026-10-11T03:00:06Z",
      text: "Hello from G9", state: "done", data: { business: true, origin: "crm", dispatch_id: "draft-tgDraft00001" },
    }))!;
    await pass(on);
    expect(customers().dispatches.filter((x) => x.customer_id === made).map((x) => [x.dispatch_id, x.send_state, x.sent_at, x.send_error])).toEqual([
      ["draft-tgDraft00004", "failed", null, "받는 사람이 메시지를 받지 않도록 설정했습니다"],
      ["draft-tgDraft00001", "sent", "2026-10-11T03:00:05.000Z", null],
    ]);
    expect(customers().dispatches.find((x) => x.dispatch_id === "D1")).toMatchObject({ send_state: null, sent_at: null, send_error: null });
    const msgs = (gcs.json(STATE_FILES.messages) as CloudMessages).messages;
    expect(msgs.find((m) => m.message_id === echo)).toMatchObject({ direction: "echo", sender: "staff", origin: "crm" });
    expect(msgs.filter((m) => m.message_id !== echo).map((m) => m.origin)).toEqual(msgs.filter((m) => m.message_id !== echo).map(() => null));
    // MESSAGE_DRAFT to a Telegram customer: no 24-hour window (two days after their last message) - never after an opt-out
    const later = () => new Date("2026-10-13T03:00:00.000Z");
    request("tgMsgDraft01", { kind: "MESSAGE_DRAFT", customer_id: C, text: "Still interested?" });
    await pass({ ...on, now: later });
    expect(done("tgMsgDraft01")?.ok).toBe(true);
    expect((await new CrmRepository(db).listDispatches()).find((x) => x.dispatch_id === "draft-tgMsgDraft01")).toMatchObject({ channel: "telegram", status: "pending_approval" });
    await new MessageRepository(db).addConsent({ customer_id: C, channel: "telegram", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: null, recorded_by: "test", at: "2026-10-11T02:50:00Z" });
    await new MessageRepository(db).addConsent({ customer_id: made, channel: "telegram", purpose: "all", status: "revoked", method: "verbal_logged", evidence: null, recorded_by: "test", at: "2026-10-11T02:00:00Z" });
    request("tgMsgDraft02", { kind: "MESSAGE_DRAFT", customer_id: C, text: "Hello?" });
    request("tgMsgDraft03", { kind: "MESSAGE_DRAFT", customer_id: made, text: "Hello?" }); // never wrote since: still refused
    await pass({ ...on, now: later });
    expect(answers(["tgMsgDraft02", "tgMsgDraft03"])).toEqual({ tgMsgDraft02: "수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다", tgMsgDraft03: "수신을 거부한 고객입니다 — 메시지를 보낼 수 없습니다" });
  });

  it("buyers.json names the customer a BUYER_TG_DRAFT goes to: a linked Telegram customer before a matched contact that is not a customer yet", async () => {
    await seedTelegram(db);
    await seedErp();
    await tgContacts(); // 7000000001 matches KZ by phone - no customer of its own yet
    await tgCustomer("CTG-test0009", "7000000009", "Second Account");
    request("bLinkKz00001", { kind: "BUYER_LINK", customer_id: "CTG-test0009", buyer_code: KZ });
    await pass(on);
    expect(done("bLinkKz00001")?.ok).toBe(true);
    expect(buyerOf(KZ).telegram).toEqual({ user_id: "7000000009", username: null, phone: null, customer_id: "CTG-test0009", first_contact: false, lang: "en" });
    request("tgDraftKz001", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "Hello again" });
    await pass(on);
    expect(done("tgDraftKz001")?.ok).toBe(true);
    expect((await new CrmRepository(db).listDispatches()).find((d) => d.dispatch_id === "draft-tgDraftKz001")!.recipient_ids).toEqual(["CTG-test0009"]);
    expect(await new MessageRepository(db).findIdentity("tg_user_id", "7000000001")).toBeNull(); // nothing made for the contact
  });

  it("kit 0.12.0 review (SCREEN-1): a customer made from the company account's contact - customers.json profile_name is the customer's own Telegram name once they write ({{buyer_name}} as the VM takes it), never the name staff saved", async () => {
    await seedTelegram(db);
    await seedErp();
    await tgContacts();
    // the contact as staff saved it in the address book: the customer made from it is stored under that name
    await db.query("UPDATE crm_tg_account_contacts SET first_name = 'Ivan', last_name = 'SAVED BY STAFF' WHERE user_id = '7000000001'");
    await pass(on); // matches the contact to the buyer by its number
    request("tgSaved00001", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "Hello from G9" });
    await pass(on);
    expect(done("tgSaved00001")).toMatchObject({ ok: true });
    const made = (await new MessageRepository(db).findIdentity("tg_user_id", "7000000001"))!;
    expect(card(made)).toMatchObject({ name: "Ivan SAVED BY STAFF", profile_name: null, first_contact: true });
    // the customer writes from their own profile (the worker stores the name they set)
    const tg = new TelegramRepository(db);
    await tg.upsertTgContact({ customer_id: made, tg_user_id: "7000000001", username: "kz_contact01", first_name: "Ivan", last_name: "Petrov" });
    await new MessageRepository(db).insertMessage({ channel: "telegram", external_id: tgExternalId(SEED_TG.owner_user_id, "7000000001", 7), direction: "in", source: "live", customer_id: made, type: "text", sent_at: "2026-10-11T02:40:00Z", text: "Hi" });
    await tg.touchTgInbound(made, "2026-10-11T02:40:00Z");
    // unlinked by a person: no ERP buyer name - {{buyer_name}} is the customer's own name, and the screen's preview gets the same
    request("tgSaved00002", { kind: "BUYER_UNLINK", customer_id: made });
    await pass(on);
    expect(card(made)).toMatchObject({ name: "Ivan SAVED BY STAFF", buyer_code: null, profile_name: "Ivan Petrov", first_contact: false });
    expect(await buyerNameFor(db, made, null)).toEqual({ name: "Ivan Petrov", source: "profile" });
  });

  it("kit 0.12.0 review (SCREEN-2): buyers.json carries the [최초 연락] mark and language of the buyer's Telegram customer - also one quiet for more than 14 days that customers.json leaves out", async () => {
    await seedTelegram(db);
    await seedErp();
    const messages = new MessageRepository(db);
    const tg = new TelegramRepository(db);
    // a Telegram customer who last wrote 20 days ago, in Korean, linked to the buyer by a person
    await new CrmRepository(db).upsertCustomer({ customer_id: "CTG-quiet001", name: "Quiet Contact", channel: "telegram", language: "ko", created_at: "2026-09-01T00:00:00Z" });
    await messages.linkIdentity("tg_user_id", "7000000008", "CTG-quiet001", "2026-09-01T00:00:00Z");
    await tg.upsertTgContact({ customer_id: "CTG-quiet001", tg_user_id: "7000000008", first_name: "Quiet", last_name: "Contact" });
    await messages.insertMessage({ channel: "telegram", external_id: tgExternalId(SEED_TG.owner_user_id, "7000000008", 1), direction: "in", source: "live", customer_id: "CTG-quiet001", type: "text", sent_at: "2026-09-21T02:00:00Z", text: "Hello" });
    await tg.touchTgInbound("CTG-quiet001", "2026-09-21T02:00:00Z");
    request("bLinkQuiet01", { kind: "BUYER_LINK", customer_id: "CTG-quiet001", buyer_code: KZ });
    await pass(on);
    expect(done("bLinkQuiet01")?.ok).toBe(true);
    expect(card("CTG-quiet001")).toBeUndefined(); // quiet: not in customers.json
    expect(buyerOf(KZ).telegram).toEqual({ user_id: "7000000008", username: null, phone: null, customer_id: "CTG-quiet001", first_contact: false, lang: "ko" });
  });

  it("admin screen with TG_SEND_ENABLED: the Telegram card says it goes from the company account, and approving queues it; WhatsApp approvals get no send state", async () => {
    await seed();
    await seedTelegram(db);
    const crm = new CrmRepository(db);
    await crm.recordDispatch({ dispatch_id: "DTG2", inquiry_id: null, channel: "telegram", created_at: "2026-10-11T02:50:00Z", kind: "draft", subject: "직접 작성", body: "We have the Camry.", recipient_ids: [C], lot_keys: [] });
    const approvals = new DispatchApprovals(crm, () => NOW.toISOString(), { telegramSend: true });
    expect(approvals.telegramSend).toBe(true);
    const server: Server = await startAdminServer(new SettingsStore(db, "postgresql://db.internal:5432/crm"), { port: 0, approvals, messages: new MessageRepository(db), now: () => NOW });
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
    try {
      const page = (await call("GET", "/approvals")).text;
      expect(page).toContain("승인하면 회사 Telegram 계정에서 이 내용 그대로 보냅니다 (Telegram 발송기가 차례로 보냄)");
      expect(page).not.toContain("Telegram 발송이 꺼져 있습니다");
      const token = /name="csrf" value="([^"]+)"/.exec(page)![1]!;
      const res = await call("POST", "/approvals/decide", new URLSearchParams({ csrf: token, dispatch_id: "DTG2", decision: "approve", by: "kim" }).toString());
      expect(res.status).toBe(303);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
    expect((await db.query("SELECT status, send_state, decided_by FROM crm_dispatches WHERE dispatch_id = 'DTG2'")).rows).toEqual([{ status: "approved", send_state: "queued", decided_by: "kim" }]);
    await expect(approvals.approve("DTG2", { by: "lee" })).rejects.toMatchObject({ name: "DispatchStateError" });
    await approvals.approve("D1", { by: "lee" });
    expect((await db.query("SELECT status, send_state FROM crm_dispatches WHERE dispatch_id = 'D1'")).rows).toEqual([{ status: "approved", send_state: null }]);
  });

  it("ERP_SYNC: refused without ERP_DRIVE_FOLDER; with it this pass's ERP tick imports now - otherwise the tick runs unforced, and its failure never stops the pass", async () => {
    request("erpSync00001", { kind: "ERP_SYNC" });
    await pass();
    expect(done("erpSync00001")).toMatchObject({ ok: false, error: "ERP 원장 폴더가 설정되어 있지 않습니다 — VM 에서 sudo g9crm erp drive <폴더 URL 또는 ID>" });
    expect(buyers().erp).toMatchObject({ configured: false, folder: false, file_name: null, status: null, error: null, buyers: 0, contracts: 0 });
    const ticks: boolean[] = [];
    const lines: string[] = [];
    let fail = false;
    const erp: ErpSyncLike = {
      tick: async (_now, o) => {
        ticks.push(o?.force === true);
        if (fail) throw new RangeError("drive down");
        return o?.force ? { status: "unchanged", file_name: "재고관리대장_원장_마감_20261010.json", buyers: 4, contracts: 6, error: null } : null;
      },
    };
    const b = makeBridge({ erp, log: (l) => lines.push(l) });
    await b.runOnce();
    // the folder is set on this VM: [지금 불러오기] works (erp.folder), even before a first import
    expect(buyers().erp).toMatchObject({ configured: true, folder: true, file_name: null });
    request("erpSync00002", { kind: "ERP_SYNC" });
    await b.runOnce();
    expect(done("erpSync00002")?.ok).toBe(true);
    await b.runOnce();
    fail = true;
    expect((await b.runOnce()).uploaded).toEqual([]);
    expect(ticks).toEqual([false, true, false, false]);
    expect(lines).toEqual(["cloud-sync erp status=unchanged buyers=4 contracts=6", "cloud-sync erp error=RangeError"]);
  });

  it("DEAL_ERP_LINK and the deal suggestions (Q94, kit 0.12.6): the ERP contract on the deal, candidates of the customer's buyer, the ERP's stage facts and hints 7 · 9 · 10 · 12 · 13 - nothing moves by itself", async () => {
    await seed();
    await seedErp();
    await kzCustomer();
    const deals = new DealRepository(db);
    const at = "2026-10-11T02:00:00.000Z";
    await deals.create({ customer_id: KZC, title: "쏘렌토 2021", stage: 5, by: "kim", at }); // D-0001 at 5 (견적 전송)
    await deals.create({ customer_id: KZC, title: "포터2 2020", stage: 8, by: "kim", at }); // D-0002 at 8
    await deals.create({ customer_id: "C1", title: "아반떼", by: "kim", at }); // D-0003: its customer is no buyer's
    await pass();
    const deal = (id: string) => customers().deals.find((d) => d.deal_id === id)!;
    // contracts of the buyer with a number, not terminated, held by no deal - newest first (V3 terminated, V4 without a number)
    const offered = [
      { no: "G9_20261001-1", kind: "contract", date: "2026-10-01", model: "Kia Sorento", amount_krw: 30_000_000 },
      { no: "G9_20260915-2", kind: "contract", date: "2026-09-15", model: "Hyundai Porter 2", amount_krw: 20_000_000 },
    ];
    expect(deal("D-0001")).toMatchObject({ erp: null, erp_candidates: offered, erp_facts: [], stage_hint: null });
    expect(deal("D-0003")).toMatchObject({ erp: null, erp_candidates: [], erp_facts: [], stage_hint: null });
    const ids = ["dErp00000001", "dErp00000002", "dErp00000003", "dErp00000004", "dErp00000005", "dErp00000006", "dErp00000007", "dErp00000008", "dErp00000009"];
    request(ids[0]!, { kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: "G9_20261001-1" });
    request(ids[1]!, { kind: "DEAL_ERP_LINK", deal_id: "D-0002", contract_no: "G9_20261001-1" }); // D-0001 holds it now
    request(ids[2]!, { kind: "DEAL_ERP_LINK", deal_id: "D-0002", contract_no: "G9_20261009-1" }); // the Emirati buyer's
    request(ids[3]!, { kind: "DEAL_ERP_LINK", deal_id: "D-0002", contract_no: "G9_29990101-1" });
    request(ids[4]!, { kind: "DEAL_ERP_LINK", deal_id: "D-0003", contract_no: "G9_20261001-1" });
    request(ids[5]!, { kind: "DEAL_ERP_LINK", deal_id: "D-0999", contract_no: "G9_20261001-1" });
    request(ids[6]!, { kind: "DEAL_ERP_LINK", deal_id: "D-0002" });
    request(ids[7]!, { kind: "DEAL_ERP_LINK", deal_id: "12", contract_no: "G9_20261001-1" });
    request(ids[8]!, { kind: "DEAL_ERP_LINK", deal_id: "D-0002", contract_no: "G9_20260915-2" });
    await pass();
    expect(answers(ids)).toEqual({
      dErp00000001: "ok",
      // kit 0.12.9 (Q171): the other deal by its title, never its D-number
      dErp00000002: "ERP 참조 G9_20261001-1: 이미 다른 거래 '쏘렌토 2021' 에 연결되어 있습니다",
      dErp00000003: "이 거래 고객의 바이어 계약이 아닙니다",
      dErp00000004: "ERP 계약이 없습니다 (ERP 마감 원장에 그 계약서 번호가 없습니다)",
      dErp00000005: "이 거래의 고객은 ERP 바이어에 연결되어 있지 않습니다 — 먼저 [바이어 연결]",
      dErp00000006: "거래가 없습니다",
      dErp00000007: "ERP 계약서 번호가 없습니다",
      dErp00000008: "거래 번호가 없습니다",
      dErp00000009: "ok",
    });
    expect(deal("D-0001")).toMatchObject({
      erp: {
        kind: "contract", contract_no: "G9_20261001-1", pi_no: null, status: "진행", received_krw: 10_000_000, unpaid_krw: 20_000_000, paid_date: null, shipped: false, out_date: null,
        amount_krw: 30_000_000, date: "2026-10-01", cars: 1, models: ["Kia Sorento"], stage: 7, stage_name: "입금 확인", // kit 0.12.9: the document's ERP stage
      },
      erp_candidates: [],
      // what the ERP shows: a P/I (kit 0.12.9: its P/I 발행일), money received, the car in stock (in stock before the contract: 입고 is no hint before 완납)
      erp_facts: [
        { stage: 5, what: "P/I", date: "2026-09-28" },
        { stage: 7, what: "입금 10,000,000원", date: "2026-10-03" },
        { stage: 10, what: "입고", date: "2026-08-28" },
      ],
      // a deal without a currency: the ERP's won figure is shown, never added by the stage dialog (add_krw null)
      stage_hint: { to: 7, why: "입금 확인", amount_krw: 10_000_000, add_krw: null, date: "2026-10-03" },
    });
    expect(deal("D-0002")).toMatchObject({
      erp: { kind: "contract", contract_no: "G9_20260915-2", status: "완납", received_krw: 20_000_000, unpaid_krw: 0, paid_date: "2026-10-08", shipped: true, out_date: "2026-10-09", stage: 12, stage_name: "출고" },
      // kit 0.12.9: the P/I it came from dated by its P/I 발행일, the formal contract by its 정식 계약일
      erp_facts: [
        { stage: 5, what: "P/I → 정식 01차", date: "2026-09-10" },
        { stage: 7, what: "입금 20,000,000원", date: "2026-10-08" },
        { stage: 8, what: "정식 계약서 (정식 01차)", date: "2026-09-15" },
        { stage: 9, what: "완납", date: "2026-10-08" },
        { stage: 10, what: "입고", date: "2026-08-01" },
        { stage: 12, what: "출고", date: "2026-10-09" },
      ],
      stage_hint: { to: 9, why: "대금 완납", amount_krw: 20_000_000, add_krw: null, date: "2026-10-08" },
    });
    // the link is a deal event by the approver (deal log, ERP feed); no deal moved
    expect(customers().events.find((e) => e.deal_id === "D-0001" && e.kind === "edit")).toMatchObject({ actor: `apps-script:${APPROVER}`, data: { changed: { erp_ref: { from: null, to: "G9_20261001-1" } } } });
    expect([(await deals.getDeal("D-0001"))!.stage, (await deals.getDeal("D-0002"))!.stage]).toEqual([5, 8]);
    // staff confirm: the next hint follows the deal - 물류 once paid in full
    await deals.moveStage({ deal_id: "D-0002", stage: 9, amount: 20_000_000, paid_on: "2026-10-08", by: "kim", at });
    await deals.moveStage({ deal_id: "D-0001", stage: 7, amount: 10_000_000, paid_on: "2026-10-03", by: "kim", at });
    await pass();
    expect(deal("D-0002").stage_hint).toEqual({ to: 10, why: "입고", amount_krw: null, add_krw: null, date: "2026-08-01" });
    expect(deal("D-0001").stage_hint).toBeNull(); // not paid in full: its car in stock suggests nothing yet
    // kit 0.12.8: a deal on hold (보류) is paused - no suggestion until it is back in progress (staff may still move it)
    await deals.edit({ deal_id: "D-0002", changes: { status: "hold" }, by: "kim", at });
    await pass();
    expect(deal("D-0002")).toMatchObject({ status: "hold", erp: { contract_no: "G9_20260915-2" }, stage_hint: null });
    await deals.edit({ deal_id: "D-0002", changes: { status: "open" }, by: "kim", at });
    await pass();
    expect(deal("D-0002").stage_hint).toEqual({ to: 10, why: "입고", amount_krw: null, add_krw: null, date: "2026-08-01" });
    await deals.moveStage({ deal_id: "D-0002", stage: 10, by: "kim", at });
    await pass();
    expect(deal("D-0002").stage_hint).toEqual({ to: 12, why: "출고", amount_krw: null, add_krw: null, date: "2026-10-09" });
    await deals.moveStage({ deal_id: "D-0002", stage: 12, by: "kim", at });
    await pass();
    expect(deal("D-0002").stage_hint).toBeNull();
    // the ERP's 말소일 (erp-feed 0.2 dereg_date): 13 서류
    await db.query("UPDATE crm_erp_contracts SET dereg_date = '2026-10-20' WHERE erp_vid = 'V2'");
    await pass();
    expect(deal("D-0002").erp_facts.at(-1)).toEqual({ stage: 13, what: "수출 말소", date: "2026-10-20" });
    expect(deal("D-0002").stage_hint).toEqual({ to: 13, why: "서류", amount_krw: null, add_krw: null, date: "2026-10-20" });
    await deals.moveStage({ deal_id: "D-0002", stage: 13, by: "kim", at });
    await pass();
    expect(deal("D-0002").stage_hint).toBeNull();
    // a terminated contract suggests no stage; a cancelled deal gets no candidates
    await deals.create({ customer_id: KZC, title: "모닝", stage: 2, by: "kim", at }); // D-0004
    await deals.create({ customer_id: KZC, title: "취소한 문의", by: "kim", at }); // D-0005
    await deals.edit({ deal_id: "D-0005", changes: { status: "cancelled" }, by: "kim", at });
    request("dErp00000010", { kind: "DEAL_ERP_LINK", deal_id: "D-0004", contract_no: "G9_20260801-1" });
    await pass();
    expect(done("dErp00000010")?.ok).toBe(true);
    expect(deal("D-0004")).toMatchObject({ erp: { contract_no: "G9_20260801-1", status: "종결", received_krw: 1_000_000, unpaid_krw: 0, paid_date: null }, erp_candidates: [], erp_facts: [], stage_hint: null });
    expect(deal("D-0005")).toMatchObject({ erp: null, erp_candidates: [], stage_hint: null });
    expect((await deals.getDeal("D-0004"))!.stage).toBe(2);
  });

  it("a USD-only contract in progress owes an unknown amount: unpaid_krw null on its line and on a deal's ERP contract, left out of the totals", async () => {
    const id = await seedErp();
    await contract(id, "V7", AE, { no: "G9_20261010-1", date: "2026-10-10", model: "Kia Carnival", year: 2022, amount: null, usd: 21000, received: 0, status: "진행", in: "2026-10-05" });
    const ae = (await buildBuyers(db, NOW)).buyers.find((x) => x.code === AE)!;
    expect(ae.contracts.map((c) => [c.vid, c.amount_krw, c.amount_usd, c.unpaid_krw])).toEqual([["V7", null, 21000, null], ["V5", 25_000_000, 18000.5, 25_000_000]]);
    expect(ae.totals).toMatchObject({ contracts: 2, open: 2, billed_krw: 25_000_000, received_krw: 0, unpaid_krw: 25_000_000 });
    // a deal on it: no won amount owed that anyone knows
    await new CrmRepository(db).upsertCustomer({ customer_id: "CWA-ae0001", name: "Emirati Test", channel: "whatsapp", created_at: "2026-10-01T00:00:00Z" });
    await new MessageRepository(db).linkIdentity("wa_id", "971500000001", "CWA-ae0001", "2026-10-01T00:00:00Z");
    await relinkBuyers(db, NOW);
    await new DealRepository(db).create({ customer_id: "CWA-ae0001", title: "카니발", by: "kim", at: "2026-10-11T02:00:00.000Z" }); // D-0001
    await db.query("UPDATE crm_deals SET erp_ref = 'G9_20261010-1' WHERE deal_id = 'D-0001'");
    expect((await buildCustomers(db, NOW)).deals.find((d) => d.deal_id === "D-0001")!.erp).toEqual({
      kind: "contract", contract_no: "G9_20261010-1", pi_no: null, status: "진행", received_krw: 0, unpaid_krw: null, paid_date: null, shipped: false, out_date: null,
      amount_krw: null, date: "2026-10-10", cars: 1, models: ["Kia Carnival"], stage: null, stage_name: null,
    });
  });

  it("one day's contract numbers sort as numbers (…-10 before …-9): the buyer's lines and a deal's ERP candidates", async () => {
    const id = await seedErp();
    await contract(id, "V8", OTHER, { no: "G9_20261008-9", date: "2026-10-08", model: "Kia K8", year: 2022, amount: 30_000_000, received: 0, status: "진행", in: "2026-09-25" });
    await contract(id, "V9", OTHER, { no: "G9_20261008-10", date: "2026-10-08", model: "Kia K3", year: 2022, amount: 15_000_000, received: 0, status: "진행", in: "2026-09-25" });
    expect((await buildBuyers(db, NOW)).buyers.find((x) => x.code === OTHER)!.contracts.map((c) => c.no)).toEqual(["G9_20261008-10", "G9_20261008-9", "G9_20261008-1"]);
    await new CrmRepository(db).upsertCustomer({ customer_id: "CWA-other01", name: "Other Test", channel: "whatsapp", created_at: "2026-10-01T00:00:00Z" });
    await new MessageRepository(db).linkIdentity("wa_id", "77000000003", "CWA-other01", "2026-10-01T00:00:00Z");
    await relinkBuyers(db, NOW);
    await new DealRepository(db).create({ customer_id: "CWA-other01", title: "K 시리즈", by: "kim", at: "2026-10-11T02:00:00.000Z" }); // D-0001
    expect((await buildCustomers(db, NOW)).deals.find((d) => d.deal_id === "D-0001")!.erp_candidates.map((x) => x.no)).toEqual(["G9_20261008-10", "G9_20261008-9", "G9_20261008-1"]);
  });

  it("a person's decision about a customer wins in buyers.json: its contact is no longer the buyer's Telegram once the customer is linked to another buyer or unlinked, and a draft to the buyer is refused", async () => {
    await seedTelegram(db);
    await seedErp();
    await tgContacts(); // 7000000001 has the Kazakh buyer's number
    await tgCustomer("CTG-cust0001", "7000000001", "Kazakh Contact");
    await pass(on);
    expect(buyerOf(KZ).telegram).toEqual({ user_id: "7000000001", username: "kz_contact01", phone: "+77000000001", customer_id: "CTG-cust0001", first_contact: false, lang: "en" });
    expect(card("CTG-cust0001")).toMatchObject({ buyer_code: KZ, buyer_how: "tg_contact", tg_user_id: "7000000001" });
    // staff: this person is the other Kazakh buyer's - the contact matched by number no longer reaches the first buyer
    request("decide000001", { kind: "BUYER_LINK", customer_id: "CTG-cust0001", buyer_code: OTHER });
    await pass(on);
    request("decide000002", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "Hello" });
    await pass(on);
    expect(answers(["decide000001", "decide000002"])).toEqual({ decide000001: "ok", decide000002: TG_CONTACT_DECIDED_ELSEWHERE });
    expect(buyerOf(KZ).telegram).toBeNull();
    expect(buyerOf(OTHER).telegram).toEqual({ user_id: "7000000001", username: null, phone: null, customer_id: "CTG-cust0001", first_contact: false, lang: "en" });
    // unlinked by a person: nobody's Telegram
    request("decide000003", { kind: "BUYER_UNLINK", customer_id: "CTG-cust0001" });
    await pass(on);
    expect([buyerOf(KZ).telegram, buyerOf(OTHER).telegram]).toEqual([null, null]);
    expect((await new CrmRepository(db).listDispatches()).filter((d) => d.channel === "telegram" && d.kind === "draft")).toEqual([]);
  });

  it("customers.json shows a person's decisions as they are: an unlink (buyer_unlinked) and a link to a code the ERP dropped (buyer_in_erp false, no whole numbers)", async () => {
    await seedTelegram(db);
    await seedErp();
    await tgContacts();
    await tgCustomer("CTG-cust0001", "7000000001", "Kazakh Contact");
    await pass(on);
    expect(card("CTG-cust0001")).toMatchObject({ buyer_code: KZ, buyer_in_erp: true, buyer_how: "tg_contact", buyer_unlinked: false, tg_user_id: "7000000001" });
    request("cards0000001", { kind: "BUYER_UNLINK", customer_id: "CTG-cust0001" });
    await pass(on);
    expect(card("CTG-cust0001")).toMatchObject({ buyer_code: null, buyer_in_erp: false, buyer_how: null, buyer_unlinked: true, phone_full: null, tg_user_id: null });
    // linked by hand to a buyer the ERP then drops (no buyer lists the code as an alias): shown as it is, no whole numbers
    request("cards0000002", { kind: "BUYER_LINK", customer_id: "CTG-cust0001", buyer_code: OTHER });
    await pass(on);
    expect(card("CTG-cust0001")).toMatchObject({ buyer_code: OTHER, buyer_in_erp: true, buyer_how: "manual", buyer_unlinked: false, tg_user_id: "7000000001" });
    await db.query("DELETE FROM crm_erp_contracts WHERE buyer_code = $1", [OTHER]);
    await db.query("DELETE FROM crm_erp_buyers WHERE code = $1", [OTHER]);
    await relinkBuyers(db, NOW);
    await pass(on);
    expect(card("CTG-cust0001")).toMatchObject({ buyer_code: OTHER, buyer_in_erp: false, buyer_how: "manual", buyer_unlinked: false, phone_full: null, tg_user_id: null, tg_last4: "0001" });
    expect(buyers().buyers.map((b) => b.code)).not.toContain(OTHER);
    expect(JSON.stringify(customers())).not.toContain("7000000001");
  });

  it("stage hints: add_krw - what the stage dialog may add to a KRW deal's received amount without counting money twice; the ERP figure stays in amount_krw", async () => {
    await seedErp();
    await kzCustomer();
    const deals = new DealRepository(db);
    const at = "2026-10-11T02:00:00.000Z";
    await deals.create({ customer_id: KZC, title: "쏘렌토 2021", currency: "KRW", by: "kim", at }); // D-0001 at 1
    await deals.create({ customer_id: KZC, title: "포터2 2020", currency: "USD", stage: 8, by: "kim", at }); // D-0002 at 8
    await pass();
    request("hint00000001", { kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: "G9_20261001-1" });
    request("hint00000002", { kind: "DEAL_ERP_LINK", deal_id: "D-0002", contract_no: "G9_20260915-2" });
    await pass();
    expect(answers(["hint00000001", "hint00000002"])).toEqual({ hint00000001: "ok", hint00000002: "ok" });
    const deal = (dealId: string) => customers().deals.find((d) => d.deal_id === dealId)!;
    // one stage at a time: the P/I first (no money in it) - dated by its P/I 발행일 (kit 0.12.9)
    expect(deal("D-0001").stage_hint).toEqual({ to: 5, why: "견적 전송", amount_krw: null, add_krw: null, date: "2026-09-28" });
    expect(deal("D-0002").stage_hint).toEqual({ to: 9, why: "대금 완납", amount_krw: 20_000_000, add_krw: null, date: "2026-10-08" }); // a USD deal: shown, never added
    await deals.moveStage({ deal_id: "D-0001", stage: 5, by: "kim", at });
    await pass();
    expect(deal("D-0001").stage_hint).toEqual({ to: 7, why: "입금 확인", amount_krw: 10_000_000, add_krw: 10_000_000, date: "2026-10-03" });
    // staff take the payment; the ERP then has the contract paid in full: only what the deal has not received yet
    await deals.moveStage({ deal_id: "D-0001", stage: 7, amount: 10_000_000, paid_on: "2026-10-03", by: "kim", at });
    await db.query("UPDATE crm_erp_contracts SET received_krw = 30000000, status = '완납', paid_date = '2026-10-10', last_paid_date = '2026-10-10' WHERE erp_vid = 'V1'");
    await pass();
    expect(deal("D-0001").stage_hint).toEqual({ to: 9, why: "대금 완납", amount_krw: 30_000_000, add_krw: 20_000_000, date: "2026-10-10" });
    await deals.moveStage({ deal_id: "D-0001", stage: 9, amount: deal("D-0001").stage_hint!.add_krw!, paid_on: "2026-10-10", by: "kim", at });
    expect((await deals.getDeal("D-0001"))!.received_amount).toBe(30_000_000);
    await pass();
    // paid in full: the 물류 stages - in stock, then 선적 대기 (in stock, paid, not shipped - the ERP has no day for it)
    expect(deal("D-0001").stage_hint).toEqual({ to: 10, why: "입고", amount_krw: null, add_krw: null, date: "2026-08-28" });
    await deals.moveStage({ deal_id: "D-0001", stage: 10, by: "kim", at });
    await pass();
    expect(deal("D-0001").stage_hint).toEqual({ to: 11, why: "선적 대기", amount_krw: null, add_krw: null, date: null });
    await deals.moveStage({ deal_id: "D-0001", stage: 11, by: "kim", at });
    await pass();
    expect(deal("D-0001").stage_hint).toBeNull(); // not shipped yet
  });

  it("a terminated vehicle of a contract never holds back 대금 완납 or 출고 of the rest: paid and shipped over the lines not terminated", async () => {
    const id = await seedErp();
    await kzCustomer();
    // one contract of two vehicles: one sold, paid and shipped; the other terminated (파기)
    await contract(id, "VA", KZ, { no: "G9_20261002-1", date: "2026-10-02", model: "Kia Ray", year: 2021, amount: 10_000_000, received: 10_000_000, lastPaid: "2026-10-08", status: "완납", paid: "2026-10-08", in: "2026-09-01", out: "2026-10-09", shipped: true });
    await contract(id, "VB", KZ, { no: "G9_20261002-1", date: "2026-10-02", model: "Kia Morning", year: 2020, amount: 8_000_000, received: 0, status: "종결", close: "terminated", in: "2026-09-01" });
    const deals = new DealRepository(db);
    const at = "2026-10-11T02:00:00.000Z";
    await deals.create({ customer_id: KZC, title: "레이 · 모닝", stage: 7, by: "kim", at }); // D-0001
    await pass();
    request("hint00000003", { kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: "G9_20261002-1" });
    await pass();
    expect(done("hint00000003")?.ok).toBe(true);
    const deal = () => customers().deals.find((d) => d.deal_id === "D-0001")!;
    expect(deal().erp).toEqual({
      kind: "contract", contract_no: "G9_20261002-1", pi_no: null, status: "완납", received_krw: 10_000_000, unpaid_krw: 0, paid_date: "2026-10-08", shipped: true, out_date: "2026-10-09",
      amount_krw: 10_000_000, date: "2026-10-02", cars: 1, models: ["Kia Ray"], stage: 12, stage_name: "출고",
    });
    expect(deal().stage_hint).toEqual({ to: 9, why: "대금 완납", amount_krw: 10_000_000, add_krw: null, date: "2026-10-08" });
    await deals.moveStage({ deal_id: "D-0001", stage: 9, by: "kim", at });
    await pass();
    expect(deal().stage_hint).toEqual({ to: 10, why: "입고", amount_krw: null, add_krw: null, date: "2026-09-01" });
    await deals.moveStage({ deal_id: "D-0001", stage: 10, by: "kim", at });
    await pass();
    expect(deal().stage_hint).toEqual({ to: 12, why: "출고", amount_krw: null, add_krw: null, date: "2026-10-09" });
  });

  it("kit 0.12.9 ① ERP 거래 단계: a linked customer's ERP documents (erp_docs - 계약 · 견적 with the ERP stage and the deal holding one), P/I candidates with a 견적번호, DEAL_ERP_LINK by 견적번호; with erpAutoStage the pass follows the 계약번호 and moves open deals (crm:erp)", async () => {
    const id = await seedErp();
    await kzCustomer();
    await relinkBuyers(db, NOW); // KZC by its number
    // a P/I-only document of two cars (견적번호 PI_261010-01) and one the ERP gave no number yet (v132)
    await contract(id, "P1", KZ, { date: null, model: "Kia K8", year: 2023, vin: "F67890", amount: 35_000_000, received: 0, status: "견적", doc: "P/I", pi: "2026-10-10", piNo: "PI_261010-01", docVid: "P1" });
    await contract(id, "P2", KZ, { date: null, model: "Kia Ray", year: 2022, vin: "G78901", amount: 9_000_000, received: 0, status: "견적", doc: "P/I", pi: "2026-10-10", piNo: "PI_261010-01", docVid: "P1" });
    await contract(id, "P3", KZ, { date: null, model: "Kia Morning", year: 2021, vin: "H89012", amount: 8_000_000, received: 0, status: "견적", doc: "P/I", pi: "2026-10-09", docVid: "P3" });
    const deals = new DealRepository(db);
    const at = "2026-10-11T02:00:00.000Z";
    await deals.create({ customer_id: KZC, title: "K8 · 레이", by: "kim", at }); // D-0001
    await deals.create({ customer_id: KZC, title: "다른 거래", by: "kim", at }); // D-0002
    await pass();
    const deal = (dealId: string) => customers().deals.find((d) => d.deal_id === dealId)!;
    // the moves are off on a bridge without erpAutoStage (the service turns them on): the screen is told
    expect(customers().erp_auto_stage).toBe(false);
    const docs = () => card(KZC)!.erp_docs.map((d) => [d.key, d.kind, d.contract_no, d.pi_no, d.status, d.date, d.cars, d.models, d.stage, d.stage_name, d.deal]);
    expect(docs()).toEqual([
      ["PI_261010-01", "pi", null, "PI_261010-01", "견적", "2026-10-10", 2, ["Kia K8", "Kia Ray"], 5, "견적 전송", null],
      ["vid:P3", "pi", null, null, "견적", "2026-10-09", 1, ["Kia Morning"], 5, "견적 전송", null],
      ["vid:V4", "contract", null, null, "진행", "2026-10-05", 1, ["Hyundai Avante"], null, null, null],
      ["G9_20261001-1", "contract", "G9_20261001-1", null, "진행", "2026-10-01", 1, ["Kia Sorento"], 7, "입금 확인", null],
      ["G9_20260915-2", "contract", "G9_20260915-2", null, "완납", "2026-09-15", 1, ["Hyundai Porter 2"], 12, "출고", null],
      ["G9_20260801-1", "contract", "G9_20260801-1", null, "종결", "2026-08-01", 1, ["Kia Morning"], null, null, null],
    ]);
    expect(card(KZC)!.erp_docs[0]).toMatchObject({ close_kind: null, amount_krw: 44_000_000, received_krw: 0, unpaid_krw: 0, facts: [{ stage: 5, what: "P/I PI_261010-01", date: "2026-10-10" }] });
    expect(card(KZC)!.erp_docs[5]).toMatchObject({ close_kind: "terminated", facts: [] });
    // customers not linked to a buyer list none
    expect(card("C1")?.erp_docs ?? []).toEqual([]);
    // buyers.json: the 견적 lines among the contracts by their P/I 발행일, counted apart; each line with its document's stage
    const kz = buyerOf(KZ);
    expect(kz.contracts.map((c) => [c.vid, c.no, c.status, c.pi_no ?? null, c.pi_date ?? null, c.stage, c.stock_days])).toEqual([
      ["P2", null, "견적", "PI_261010-01", "2026-10-10", 5, null],
      ["P1", null, "견적", "PI_261010-01", "2026-10-10", 5, null],
      ["P3", null, "견적", null, "2026-10-09", 5, null],
      ["V4", null, "진행", null, null, null, 71],
      ["V1", "G9_20261001-1", "진행", null, "2026-09-28", 7, 44],
      ["V2", "G9_20260915-2", "완납", null, "2026-09-10", 12, null],
      ["V3", "G9_20260801-1", "종결", null, null, null, null],
    ]);
    expect(kz.totals).toMatchObject({ contracts: 4, quotes: 3, billed_krw: 62_000_000, received_krw: 30_000_000, unpaid_krw: 32_000_000, max_stock_days: 71 });
    // the candidates: documents with a number - a P/I by its 견적번호 (kind pi) - newest first
    expect(deal("D-0001").erp_candidates).toEqual([
      { no: "PI_261010-01", kind: "pi", date: "2026-10-10", model: "Kia K8 · Kia Ray", amount_krw: 44_000_000 },
      { no: "G9_20261001-1", kind: "contract", date: "2026-10-01", model: "Kia Sorento", amount_krw: 30_000_000 },
      { no: "G9_20260915-2", kind: "contract", date: "2026-09-15", model: "Hyundai Porter 2", amount_krw: 20_000_000 },
    ]);
    request("pi0000000001", { kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: "PI_261010-01" });
    request("pi0000000002", { kind: "DEAL_ERP_LINK", deal_id: "D-0002", contract_no: "PI_299999-01" });
    request("pi0000000003", { kind: "DEAL_ERP_LINK", deal_id: "D-0002", contract_no: "PI_261010-01" });
    await pass();
    expect(answers(["pi0000000001", "pi0000000002", "pi0000000003"])).toEqual({
      pi0000000001: "ok",
      pi0000000002: "ERP 견적이 없습니다 (ERP 마감 원장에 그 견적번호가 없습니다)",
      pi0000000003: "ERP 참조 PI_261010-01: 이미 다른 거래 'K8 · 레이' 에 연결되어 있습니다", // named by its title - no deal number on the screen (Q171)
    });
    expect(deal("D-0001").erp).toEqual({
      kind: "pi", contract_no: null, pi_no: "PI_261010-01", status: "견적", received_krw: 0, unpaid_krw: 0, paid_date: null, shipped: false, out_date: null,
      amount_krw: 44_000_000, date: "2026-10-10", cars: 2, models: ["Kia K8", "Kia Ray"], stage: 5, stage_name: "견적 전송",
    });
    // nothing moves by itself here: the hint shows the P/I with its P/I 발행일
    expect(deal("D-0001")).toMatchObject({ stage: 1, stage_hint: { to: 5, why: "견적 전송", amount_krw: null, add_krw: null, date: "2026-10-10" } });
    expect(card(KZC)!.erp_docs[0]).toMatchObject({ key: "PI_261010-01", deal: "D-0001" });
    expect(deal("D-0002").erp_candidates.map((x) => x.no)).toEqual(["G9_20261001-1", "G9_20260915-2"]);
    // the ERP converts the P/I (deposit or 정식): its cars get a 계약번호 and keep the 견적번호
    await db.query(
      `UPDATE crm_erp_contracts SET status = '진행', contract_no = 'G9_20261012-1', contract_date = '2026-10-12', doc = '정식 01차', final_date = '2026-10-12', doc_vid = NULL
        WHERE erp_vid IN ('P1', 'P2')`,
    );
    // another deal cannot take the same document by its other number
    request("pi0000000004", { kind: "DEAL_ERP_LINK", deal_id: "D-0002", contract_no: "G9_20261012-1" });
    await pass();
    expect(done("pi0000000004")?.error).toBe("ERP 참조 G9_20261012-1: 같은 ERP 문서가 이미 다른 거래 'K8 · 레이' 에 연결되어 있습니다");
    expect(deal("D-0001").erp).toMatchObject({ kind: "contract", contract_no: "G9_20261012-1", pi_no: "PI_261010-01", status: "진행", stage: 8, stage_name: "계약 체결" });
    // the service's switch on: the deal takes the 계약번호 and moves to the document's stage - ERP 연동 (crm:erp) events
    const lines: string[] = [];
    const r = await pass({ erpAutoStage: true, log: (l) => lines.push(l) });
    expect(r.auto_moves).toBe(1);
    expect(lines).toContain("cloud-sync erp-deals refs=1 links=0 moves=1");
    expect(customers().erp_auto_stage).toBe(true);
    expect((await db.query<{ erp_ref: string }>("SELECT erp_ref FROM crm_deals WHERE deal_id = 'D-0001'")).rows[0]!.erp_ref).toBe("G9_20261012-1");
    expect(deal("D-0001")).toMatchObject({ stage: 8, stage_hint: null, erp: { contract_no: "G9_20261012-1" } });
    expect(customers().events.filter((e) => e.deal_id === "D-0001" && e.actor === "crm:erp").map((e) => [e.kind, e.to_stage, e.note])).toEqual([
      ["stage", 8, "ERP — 정식 계약서 (정식 01차)"],
      ["edit", null, null],
    ]);
    expect(card(KZC)!.erp_docs[0]).toMatchObject({ key: "G9_20261012-1", kind: "contract", deal: "D-0001", stage: 8 });
    // the next pass has nothing left to do
    lines.length = 0;
    expect((await pass({ erpAutoStage: true, log: (l) => lines.push(l) })).auto_moves).toBe(0);
    expect(lines.filter((l) => l.startsWith("cloud-sync erp-deals"))).toEqual([]);
  });

  it("the company Telegram account's line is the tg-user service's status while fresh; a stopped service (status older than its staleness limit) shows no connection and says so, without rewriting buyers.json every pass", async () => {
    const account = { first_name: "G9 Test", username: "g9_test_account", user_id_last4: "0001" };
    const status = (at: Date, extra: Record<string, unknown> = {}) =>
      db.query("INSERT INTO crm_tg_account_status (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data", [
        JSON.stringify({ connected: true, account, contacts_synced_at: "2026-10-11T01:00:00Z", error: null, at: at.toISOString(), ...extra }),
      ]);
    const ago = (ms: number) => new Date(NOW.getTime() - ms);
    await status(ago(60_000));
    expect((await buildBuyers(db, NOW)).telegram).toEqual({ send_enabled: false, connected: true, account, contacts_synced_at: "2026-10-11T01:00:00.000Z", error: null, checks: [] });
    await status(ago(60_000), { connected: false, error: "Telegram 세션이 끊겼습니다 — 다시 로그인" });
    expect((await buildBuyers(db, NOW)).telegram).toMatchObject({ connected: false, error: "Telegram 세션이 끊겼습니다 — 다시 로그인" });
    // the service stopped writing: its last word is not the account's state any more
    expect(TG_STALE_ERROR).toBe("g9-crm-tg-user 상태가 3분 넘게 갱신되지 않았습니다 — sudo g9crm tg user");
    await status(ago(TG_STATUS_STALE_MS + 1000));
    expect((await buildBuyers(db, NOW)).telegram).toEqual({ send_enabled: false, connected: null, account, contacts_synced_at: "2026-10-11T01:00:00.000Z", error: TG_STALE_ERROR, checks: [] });
    // the same words pass after pass: buyers.json is not uploaded again while the service stays down
    let t = NOW.getTime();
    const b = makeBridge({ now: () => new Date(t) });
    await b.runOnce();
    expect(buyers().telegram).toMatchObject({ connected: null, error: TG_STALE_ERROR });
    t += 60_000;
    expect((await b.runOnce()).uploaded).toEqual([]);
    // a row the service never wrote (only a contacts-sync request): nothing either way
    await db.query("UPDATE crm_tg_account_status SET data = $1", [JSON.stringify({ sync_requested: "2026-10-11T02:00:00Z" })]);
    expect((await buildBuyers(db, NOW)).telegram).toEqual({ send_enabled: false, connected: null, account: null, contacts_synced_at: null, error: null, checks: [] });
  });

  it("writes buyers.json only when it changed, and relinks every 5 minutes (a new number is linked on the next relink, not before)", async () => {
    await seedErp();
    let t = NOW.getTime();
    const b = makeBridge({ now: () => new Date(t) });
    await b.runOnce();
    t += 60_000;
    expect((await b.runOnce()).uploaded).toEqual([]);
    expect(gcs.writes(STATE_FILES.buyers)).toBe(1);
    // the mirror changes (a new day-close ledger): buyers.json only
    await db.query("UPDATE crm_erp_contracts SET received_krw = 15000000, last_paid_date = '2026-10-10' WHERE erp_vid = 'V1'");
    t += 60_000;
    expect((await b.runOnce()).uploaded).toEqual(["buyers"]);
    expect(buyerOf(KZ).totals).toMatchObject({ received_krw: 35_000_000, unpaid_krw: 27_000_000, last_paid_date: "2026-10-10" });
    // a customer with the buyer's number: linked by the relink 5 minutes after the last one
    await kzCustomer();
    t += 60_000;
    await b.runOnce();
    expect(card(KZC)).toMatchObject({ buyer_code: null });
    t = NOW.getTime() + 5 * 60_000;
    await b.runOnce();
    expect(card(KZC)).toMatchObject({ buyer_code: KZ, buyer_how: "phone", phone_full: "+77000000001" });
    expect(buyerOf(KZ).customers).toEqual([{ customer_id: KZC, channel: "whatsapp", how: "phone" }]);
  });

  it("checks the buyer requests before anything touches the database; TG_SEND_ENABLED values", () => {
    const base = { schema_version: 1, id: "chk000000002", actor: APPROVER };
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ kind: "BUYER_LINK", buyer_code: KZ }, "고객 번호가 없습니다"],
      [{ kind: "BUYER_LINK", customer_id: "C1" }, "바이어 코드가 없습니다"],
      [{ kind: "BUYER_LINK", customer_id: "C1", buyer_code: "x".repeat(81) }, "바이어 코드는 1 ~ 80자입니다 (제어 문자 없이)"],
      [{ kind: "BUYER_LINK", customer_id: "C1", buyer_code: "  " }, "바이어 코드는 1 ~ 80자입니다 (제어 문자 없이)"],
      [{ kind: "BUYER_LINK", customer_id: "C1", buyer_code: 7 }, "바이어 코드는 1 ~ 80자입니다 (제어 문자 없이)"],
      [{ kind: "BUYER_UNLINK" }, "고객 번호가 없습니다"],
      [{ kind: "TG_CONTACT_LINK", buyer_code: KZ }, "Telegram 사용자 ID 가 없습니다"],
      [{ kind: "TG_CONTACT_LINK", tg_user_id: "-7000000001", buyer_code: KZ }, "Telegram 사용자 ID 가 없습니다"],
      [{ kind: "TG_CONTACT_LINK", tg_user_id: "7000000001" }, "바이어 코드가 없습니다"],
      [{ kind: "TG_CONTACT_DISMISS", tg_user_id: 1.5 }, "Telegram 사용자 ID 가 없습니다"],
      [{ kind: "BUYER_TG_DRAFT", text: "hi" }, "바이어 코드가 없습니다"],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: KZ }, "보낼 메시지를 입력하세요"],
      [{ kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "가".repeat(1001) }, "메시지는 1000자까지입니다"],
      [{ kind: "DEAL_ERP_LINK", contract_no: "G9_20261001-1" }, "거래 번호가 없습니다"],
      [{ kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: " " }, "ERP 계약서 번호가 없습니다"],
      [{ kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: "x".repeat(65) }, "ERP 계약서 번호는 64자까지입니다 (제어 문자 없이)"],
    ];
    for (const [r, error] of bad) expect(checkRequest({ ...base, ...r }, base.id, [APPROVER]), JSON.stringify(r)).toEqual({ ok: false, error });
    expect(checkRequest({ ...base, kind: "TG_CONTACT_LINK", tg_user_id: 7000000001, buyer_code: KZ, ignored: "x" }, base.id, [APPROVER])).toEqual({
      ok: true, request: { schema_version: 1, id: base.id, kind: "TG_CONTACT_LINK", actor: APPROVER, tg_user_id: "7000000001", buyer_code: KZ },
    });
    expect(checkRequest({ ...base, kind: "ERP_SYNC" }, base.id, [APPROVER])).toEqual({ ok: true, request: { schema_version: 1, id: base.id, kind: "ERP_SYNC", actor: APPROVER } });
    expect(checkRequest({ ...base, kind: "BUYER_TG_DRAFT", buyer_code: KZ, text: "  Hello  " }, base.id, [APPROVER])).toMatchObject({ ok: true, request: { buyer_code: KZ, text: "Hello" } });
    expect(checkRequest({ ...base, kind: "DEAL_ERP_LINK", deal_id: "D-0001", contract_no: " G9_20261001-1 " }, base.id, [APPROVER])).toMatchObject({ ok: true, request: { deal_id: "D-0001", contract_no: "G9_20261001-1" } });
    expect(checkRequest({ ...base, kind: "BUYER_UNLINK", customer_id: "C1", actor: "someone@example.com" }, base.id, [APPROVER])).toEqual({ ok: false, error: "승인 권한이 없는 계정입니다" });
    expect(REQUEST_KINDS.slice(-20, -13)).toEqual(["BUYER_LINK", "BUYER_UNLINK", "TG_CONTACT_LINK", "TG_CONTACT_DISMISS", "BUYER_TG_DRAFT", "ERP_SYNC", "DEAL_ERP_LINK"]);
    // kit 0.12.0 · 0.12.3 · 0.12.4 · 0.12.5 · 0.12.6 · 0.12.11 after them (the screen's Code.gs keeps the same order)
    expect(REQUEST_KINDS.slice(-13)).toEqual(["TEMPLATE_DRAFT", "STUDIO_REQUEST", "STUDIO_PHOTOS", "STUDIO_THUMBS", "STUDIO_PICKS", "MARK_SET", "MARK_CLEAR", "MARK_LIST", "INQUIRY_SEARCH", "PROPOSAL_DRAFT", "SEARCH_THUMBS", "DISPATCH_CANCEL", "STUDIO_APPROVE"]);
    expect(STATE_FILES.photo_info).toBe("state/photo_info.json");
    expect(STATE_FILES.photo_picks).toBe("state/photo_picks.json");
    expect(STATE_FILES.marks).toBe("state/marks.json");
    expect(STATE_FILES.buyers).toBe("state/buyers.json");
    expect(["true", "1", " TRUE ", "false", "0", "", undefined].map((v) => telegramSendFromEnv({ TG_SEND_ENABLED: v }))).toEqual([true, true, true, false, false, false, false]);
    expect(() => telegramSendFromEnv({ TG_SEND_ENABLED: "yes" })).toThrow(/TG_SEND_ENABLED must be true or false/);
  });
});

describe("[보내기] (kit 0.12.11, R18 A plan - send_now) and [보내기 취소] (DISPATCH_CANCEL)", () => {
  const C = SEED_TG.customer_id;
  const STAFF = "staff@example.com";
  const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
  const crm = () => new CrmRepository(db);
  /** The bridge as the cloud-sync service runs it: Telegram sending on, a 30 s cancel window. */
  const pass = (o: Partial<CloudBridgeOptions> = {}) =>
    new CloudBridge(db, { store: client(), approvers: [APPROVER], now: () => NOW, heartbeatSeconds: 0, log: () => {}, telegramSend: true, sendDelaySeconds: 30, ...o }).runOnce();
  /** What the dedicated address's web API writes: via web, the proved address. */
  const web = (id: string, body: Record<string, unknown>, actor = APPROVER) => request(id, { via: "web", gs_version: "web-0.12.11", actor, ...body });
  const answer = (id: string) => gcs.json(`requests/${id}.done.json`) as CloudDone | null;
  const row = async (id: string) =>
    (await db.query<{ status: string; decided_by: string | null; decided_at: Date | null; decision_note: string | null; send_state: string | null; next_send_at: Date | null; send_error: string | null }>(
      "SELECT status, decided_by, decided_at, decision_note, send_state, next_send_at, send_error FROM crm_dispatches WHERE dispatch_id = $1", [id],
    )).rows[0];
  const drafts = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM crm_dispatches WHERE dispatch_id LIKE 'draft-%'")).rows[0]!.n;

  it("an approver's [보내기] on the dedicated address: the draft as [승인 요청] makes it and its approval in the same pass - web:<address>, the decision note, queued 30 s ahead; the same request again neither drafts nor approves twice", async () => {
    await seed();
    await seedTelegram(db);
    web("sendNow00001", { kind: "MESSAGE_DRAFT", customer_id: C, text: "  The Sorento is ready.  ", send_now: true, shown_sha256: sha("The Sorento is ready.") });
    const report = await pass();
    expect([report.ok, report.rejected]).toEqual([1, 0]);
    // done, nothing held: the screen says 보냈습니다
    expect(answer("sendNow00001")).toMatchObject({ ok: true });
    expect(answer("sendNow00001")!.result).toBeUndefined();
    const d = (await crm().getDispatch("draft-sendNow00001"))!;
    expect(d).toMatchObject({ kind: "draft", body: "The Sorento is ready.", drafted_by: `web:${APPROVER}`, status: "approved", decided_by: `web:${APPROVER}`, decision_note: SEND_NOW_NOTE, screen_sha256: sha("The Sorento is ready.") });
    expect(await row("draft-sendNow00001")).toMatchObject({ send_state: "queued", next_send_at: new Date(NOW.getTime() + 30_000) });
    // the screens see it: 보낼 차례 until 30 s after the approval, and who approved it
    const st = gcs.json(STATE_FILES.approvals) as CloudApprovals;
    expect(st.recent_decided.find((x) => x.dispatch_id === "draft-sendNow00001")).toMatchObject({ status: "approved", decided_by: `web:${APPROVER}`, send_state: "queued", send_at: "2026-10-11T03:00:30.000Z" });
    expect((gcs.json(STATE_FILES.customers) as CloudCustomers).dispatches.find((x) => x.dispatch_id === "draft-sendNow00001")).toMatchObject({ send_state: "queued", send_at: "2026-10-11T03:00:30.000Z" });
    // the request again (its answer lost - no claim, no done file): one draft, one approval, the same answer
    const decidedAt = (await row("draft-sendNow00001"))!.decided_at;
    await db.query("DELETE FROM crm_cloud_requests WHERE request_id = 'sendNow00001'");
    gcs.objects.delete("requests/sendNow00001.done.json");
    await pass({ now: () => new Date(NOW.getTime() + 60_000) });
    expect(answer("sendNow00001")).toMatchObject({ ok: true });
    expect(answer("sendNow00001")!.result).toBeUndefined();
    expect(await drafts()).toBe(1);
    expect((await row("draft-sendNow00001"))!.decided_at).toEqual(decidedAt);
    // only the done file lost (the claim answered): answered again from the draft
    gcs.objects.delete("requests/sendNow00001.done.json");
    await pass();
    expect(answer("sendNow00001")).toMatchObject({ ok: true });
    expect(answer("sendNow00001")!.result).toBeUndefined();
    // a request an earlier kit answered as apps-script:<x> is the same person's as web:<x> now (gap G3)
    await db.query("UPDATE crm_dispatches SET decided_by = $1 WHERE dispatch_id = 'draft-sendNow00001'", [`apps-script:${APPROVER}`]);
    await db.query("DELETE FROM crm_cloud_requests WHERE request_id = 'sendNow00001'");
    gcs.objects.delete("requests/sendNow00001.done.json");
    await pass();
    expect(answer("sendNow00001")).toMatchObject({ ok: true });
    expect(answer("sendNow00001")!.result).toBeUndefined();
    // no secret, token or body in the request's answer
    expect(JSON.stringify(answer("sendNow00001"))).not.toContain("Sorento");
  });

  it("refused before anything is made: the Apps Script screen's send_now, staff, sending off, a WhatsApp customer, a vehicle proposal, a missing fingerprint", async () => {
    await seed();
    await seedTelegram(db);
    await new WebUserRepository(db).add(STAFF, "staff", NOW.toISOString());
    const text = "Hello";
    const asked = { kind: "MESSAGE_DRAFT", customer_id: C, text, send_now: true, shown_sha256: sha(text) };
    request("sendNowGs001", asked); // the Apps Script screen's (no via)
    web("sendNowSt001", asked, STAFF);
    web("sendNowWa001", { ...asked, customer_id: "C1" });
    web("sendNowPr001", { kind: "PROPOSAL_DRAFT", customer_id: "C1", inquiry_id: "Q1", vis: ["NA123456"], send_now: true, shown_sha256: sha(text) });
    web("sendNowNo001", { kind: "MESSAGE_DRAFT", customer_id: C, text, send_now: true });
    web("sendNowKd001", { kind: "CUSTOMER_NOTE", customer_id: C, note: "x", send_now: true, shown_sha256: sha(text) });
    web("sendNowBd001", { ...asked, send_now: "yes" });
    await pass();
    expect(Object.fromEntries(["sendNowGs001", "sendNowSt001", "sendNowWa001", "sendNowPr001", "sendNowNo001", "sendNowKd001", "sendNowBd001"].map((id) => [id, answer(id)?.error ?? "ok"]))).toEqual({
      sendNowGs001: SEND_NOW_WEB_ONLY,
      sendNowSt001: WEB_APPROVAL_REFUSED,
      sendNowWa001: SEND_NOW_WHATSAPP,
      sendNowPr001: SEND_NOW_PROPOSAL,
      sendNowNo001: SHOWN_SHA_MISSING,
      sendNowKd001: SEND_NOW_KINDS_ONLY,
      sendNowBd001: "바로 보내기 값이 잘못되었습니다",
    });
    // Telegram sending off: TG_SEND_REFUSED, as [승인 요청]
    web("sendNowOff01", asked);
    await pass({ telegramSend: false });
    expect(answer("sendNowOff01")).toMatchObject({ ok: false, error: "Telegram 발송이 꺼져 있습니다 — VM 에서 sudo g9crm tg send on" });
    expect(await drafts()).toBe(0);
    expect((await db.query("SELECT 1 FROM crm_dispatches WHERE dispatch_id LIKE 'offer-%'")).rows).toEqual([]);
    // staff's [승인 요청] (no send_now) still waits for the approver
    web("sendNowSt002", { kind: "MESSAGE_DRAFT", customer_id: C, text }, STAFF);
    await pass();
    expect(await row("draft-sendNowSt002")).toMatchObject({ status: "pending_approval", decided_by: null, send_state: null });
  });

  it("the text shown is not the VM's (shown_sha256): no approval - the draft waits on the 발송 승인 card, the request is done with why; an approval blocked after the draft is made says why the same way", async () => {
    await seed();
    await seedTelegram(db);
    web("sendNowDf001", { kind: "MESSAGE_DRAFT", customer_id: C, text: "Price is 18,000 USD", send_now: true, shown_sha256: sha("Price is 17,000 USD") });
    await pass();
    expect(answer("sendNowDf001")).toMatchObject({ ok: true, result: SEND_NOW_DIFFERS });
    expect(await row("draft-sendNowDf001")).toMatchObject({ status: "pending_approval", send_state: null });
    expect((gcs.json(STATE_FILES.approvals) as CloudApprovals).pending.map((p) => p.dispatch_id)).toContain("draft-sendNowDf001");
    // a draft made (an earlier pass stopped before its approval), then the customer opted out: held with the reason
    const text = "Still interested?";
    await crm().recordDispatch({
      dispatch_id: "draft-sendNowWd001", inquiry_id: null, channel: "telegram", created_at: NOW.toISOString(), kind: "draft", subject: "직접 작성", body: text,
      recipient_ids: [C], lot_keys: [], items: [], currency: null, drafted_by: `web:${APPROVER}`, screen_sha256: sha(text),
    });
    await new MessageRepository(db).addConsent({ customer_id: C, channel: "telegram", purpose: "all", status: "revoked", method: "opt_out_keyword", evidence: null, recorded_by: "test", at: "2026-10-11T02:50:00Z" });
    web("sendNowWd001", { kind: "MESSAGE_DRAFT", customer_id: C, text, send_now: true, shown_sha256: sha(text) });
    await pass();
    expect(answer("sendNowWd001")).toMatchObject({ ok: true, result: sendNowHeld("받는 사람이 수신을 거부했습니다 — 승인할 수 없습니다. 반려하세요") });
    expect(await row("draft-sendNowWd001")).toMatchObject({ status: "pending_approval" });
    // its answer lost after that (the claim answered): said again from the draft - not approved
    gcs.objects.delete("requests/sendNowWd001.done.json");
    await pass();
    expect(answer("sendNowWd001")).toMatchObject({ ok: true, result: SEND_NOW_HELD });
  });

  it("the buyer composer's [보내기] (BUYER_TG_DRAFT) goes to the buyer's Telegram customer at once; DISPATCH_CANCEL stops it inside its window - approvers on both screens, done again as done, too late once the sender took it", async () => {
    await seed();
    await seedTelegram(db);
    await new WebUserRepository(db).add(STAFF, "staff", NOW.toISOString());
    const KZ = "KZ.TEST BUYER";
    const { rows } = await db.query<{ id: string }>("INSERT INTO crm_erp_imports (source, file_name, status) VALUES ('file', 'ledger.json', 'ok') RETURNING import_id::text AS id");
    await db.query("INSERT INTO crm_erp_buyers (code, iso, name, phones, aliases, import_id) VALUES ($1, 'KZ', 'TEST BUYER', '{}'::text[], '[]'::jsonb, $2::bigint)", [KZ, rows[0]!.id]);
    await db.query("INSERT INTO crm_buyer_links (customer_id, buyer_code, how, by) VALUES ($1, $2, 'manual', 'kim')", [C, KZ]);
    const text = "Your car leaves on Friday.";
    web("sendNowBy001", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text, send_now: true, shown_sha256: sha(text) });
    await pass();
    expect(answer("sendNowBy001")).toMatchObject({ ok: true });
    expect(await crm().getDispatch("draft-sendNowBy001")).toMatchObject({ buyer_code: KZ, recipient_ids: [C], status: "approved", decided_by: `web:${APPROVER}`, decision_note: SEND_NOW_NOTE });
    // staff may not cancel (the VM refuses what the web API would have refused already); an approver may, on either screen
    web("cancelSt0001", { kind: "DISPATCH_CANCEL", dispatch_id: "draft-sendNowBy001" }, STAFF);
    await pass();
    expect(answer("cancelSt0001")).toMatchObject({ ok: false, error: WEB_APPROVAL_REFUSED });
    web("cancelWb0001", { kind: "DISPATCH_CANCEL", dispatch_id: "draft-sendNowBy001" });
    await pass();
    request("cancelGs0001", { kind: "DISPATCH_CANCEL", dispatch_id: "draft-sendNowBy001" });
    await pass();
    expect([answer("cancelWb0001")?.ok, answer("cancelGs0001")?.ok]).toEqual([true, true]);
    expect(await row("draft-sendNowBy001")).toMatchObject({ status: "approved", send_state: "failed", send_error: SEND_CANCELLED });
    expect(await crm().getDispatch("draft-sendNowBy001")).toMatchObject({ send_cancelled_by: `web:${APPROVER}`, send_cancelled_at: NOW.toISOString() });
    const decided = (gcs.json(STATE_FILES.approvals) as CloudApprovals).recent_decided.find((x) => x.dispatch_id === "draft-sendNowBy001");
    expect(decided).toMatchObject({ send_state: "failed", send_error: SEND_CANCELLED, send_at: null });
    // a send the sender took: too late
    web("sendNowBy002", { kind: "BUYER_TG_DRAFT", buyer_code: KZ, text, send_now: true, shown_sha256: sha(text) });
    await pass();
    await db.query("UPDATE crm_dispatches SET send_state = 'sent', sent_at = $1 WHERE dispatch_id = 'draft-sendNowBy002'", [NOW.toISOString()]);
    web("cancelWb0002", { kind: "DISPATCH_CANCEL", dispatch_id: "draft-sendNowBy002" });
    request("cancelGs0002", { kind: "DISPATCH_CANCEL", dispatch_id: "D1" });
    await pass();
    expect(answer("cancelWb0002")).toMatchObject({ ok: false, error: SEND_CANCEL_TOO_LATE });
    expect(answer("cancelGs0002")).toMatchObject({ ok: false, error: "보낼 차례인 Telegram 발송이 아닙니다 — 취소할 것이 없습니다" });
  });

  it("gap G3: what the dedicated address sends is recorded as web:<address>, the Apps Script screen's as apps-script:<address>", async () => {
    await seed();
    web("rejectWeb001", { kind: "DISPATCH_REJECT", dispatch_id: "D1", note: "test" });
    await pass();
    expect(await row("D1")).toMatchObject({ status: "rejected", decided_by: `web:${APPROVER}` });
    // the same decision recorded by an earlier kit as apps-script:<x>: the request run again is done
    await db.query("UPDATE crm_dispatches SET decided_by = $1 WHERE dispatch_id = 'D1'", [`apps-script:${APPROVER}`]);
    await db.query("DELETE FROM crm_cloud_requests WHERE request_id = 'rejectWeb001'");
    gcs.objects.delete("requests/rejectWeb001.done.json");
    await pass();
    expect(answer("rejectWeb001")).toMatchObject({ ok: true });
    request("noteGs000001", { kind: "CUSTOMER_NOTE", customer_id: "C1", note: "from Apps Script" });
    web("noteWeb00001", { kind: "CUSTOMER_NOTE", customer_id: "C1", note: "from the dedicated address" });
    await pass();
    const notes = (await db.query<{ actor: string }>("SELECT actor FROM crm_customer_notes ORDER BY id")).rows.map((r) => r.actor);
    expect(notes).toEqual([`apps-script:${APPROVER}`, `web:${APPROVER}`]);
  });
});

describe("kit 0.12.9 (Q168): the approval card's word on a lot's auction (CloudApprovalItem.auction_note)", () => {
  const lot = (auction_result: string, auction_date: string | null) => ({ auction_result, auction_date }) as never;
  it("marks a lot with no result on its auction day until the close, and one whose day closed with no result; nothing for a later day, a result or no day", () => {
    const at = (iso: string) => new Date(iso);
    // 2026-10-26 KST: 10:00 = 01:00Z, 18:30 = 09:30Z
    expect(auctionNote(lot("upcoming", "2026-10-26"), at("2026-10-26T01:00:00Z"), "18:00")).toBe("경매 진행 중 (오늘 18:00 마감) — 승인 전에 낙찰 여부를 확인하세요");
    expect(auctionNote(lot("upcoming", "2026-10-26"), at("2026-10-26T01:00:00Z"), "17:30")).toBe("경매 진행 중 (오늘 17:30 마감) — 승인 전에 낙찰 여부를 확인하세요");
    expect(auctionNote(lot("upcoming", "2026-10-26"), at("2026-10-26T09:30:00Z"), "18:00")).toBe("경매 종료 · 결과 미확인 — 승인 전에 결과를 확인하세요");
    expect(auctionNote(lot("upcoming", "2026-10-25"), at("2026-10-26T01:00:00Z"), "18:00")).toBe("경매 종료 · 결과 미확인 — 승인 전에 결과를 확인하세요");
    expect(auctionNote(lot("upcoming", "2026-10-28"), at("2026-10-26T01:00:00Z"), "18:00")).toBeNull();
    expect(auctionNote(lot("passed", "2026-10-26"), at("2026-10-26T01:00:00Z"), "18:00")).toBeNull();
    expect(auctionNote(lot("purchased", "2026-10-26"), at("2026-10-26T01:00:00Z"), "18:00")).toBeNull();
    expect(auctionNote(lot("upcoming", null), at("2026-10-26T01:00:00Z"), "18:00")).toBeNull();
    expect(auctionNote(undefined, at("2026-10-26T01:00:00Z"), "18:00")).toBeNull();
  });
});
