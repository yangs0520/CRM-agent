import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TgBusinessConnection } from "@crm/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { migrate, openPglite, type Db } from "../src/storage/index.js";
import { TelegramRepository } from "../src/storage/telegram.js";
import { tgCommand, type TgCliValues, type TgCommand } from "../src/telegram/cli.js";
import { TelegramInbound, tgConnectionInput } from "../src/telegram/inbound.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { fail, ok, startTgApiMock, type TgApiMock, type TgApiRequest } from "./helpers/tg-api-mock.js";
import {
  BOT_ID,
  BOT_USERNAME,
  BUYER,
  BUYER2,
  businessConnection,
  businessConnectionObject,
  businessMessage,
  CONNECTION_ID,
  OTHER_CONNECTION_ID,
  OWNER,
  STRANGER,
  TG_SECRET,
  TG_TOKEN,
  tgJson,
  unix,
  type TgConnectionOpts,
} from "./helpers/tg.js";

const PUBLIC = "https://crm.example.test";
const URL_OURS = `${PUBLIC}/webhooks/telegram`;
const AT = "2026-10-10T06:00:00Z";
const ME = { id: BOT_ID, is_bot: true, first_name: "G9 CRM Test", username: BOT_USERNAME, can_connect_to_business: true };

let out: string[];
let spies: Array<{ mockRestore(): void }>;
beforeEach(() => {
  out = [];
  spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void out.push(a.map(String).join(" "))));
});
afterEach(() => {
  for (const s of spies) s.mockRestore();
});

/** A Bot API mock whose webhook URL is what setWebhook / deleteWebhook last set (or `initial`). */
async function botApiMock(initial = "", over: Record<string, Parameters<TgApiMock["on"]>[1]> = {}): Promise<TgApiMock & { url(): string }> {
  let url = initial;
  const mock = await startTgApiMock({
    token: TG_TOKEN,
    routes: {
      getMe: ok(ME),
      getWebhookInfo: () => ok({ url, pending_update_count: url ? 3 : 0, max_connections: 4 }),
      setWebhook: (r: TgApiRequest) => ((url = (r.json as { url: string }).url), ok(true)),
      deleteWebhook: () => ((url = ""), ok(true)),
      ...over,
    },
  });
  return Object.assign(mock, { url: () => url });
}
const routes = (mock: TgApiMock) => mock.requests.map((r) => r.route);
const printed = () => out.join("\n");

describe("crm tg-setwebhook / tg-unsetwebhook (Bot API only, no database)", () => {
  const env = (mock: TgApiMock, over: Record<string, string> = {}) => ({ TG_BOT_TOKEN: TG_TOKEN, TG_WEBHOOK_SECRET: TG_SECRET, CRM_PUBLIC_URL: PUBLIC, TG_API_BASE: mock.base, ...over });

  it("getMe → getWebhookInfo → setWebhook (our URL, the secret, the four business updates, 4 connections, pending kept) → getWebhookInfo; no token or secret printed", async () => {
    const mock = await botApiMock();
    try {
      expect(await main(["tg-setwebhook"], env(mock))).toBe(0);
      expect(routes(mock)).toEqual(["getMe", "getWebhookInfo", "setWebhook", "getWebhookInfo"]);
      expect(mock.requests[2]!.json).toEqual({
        url: URL_OURS,
        secret_token: TG_SECRET,
        allowed_updates: ["business_connection", "business_message", "edited_business_message", "deleted_business_messages"],
        max_connections: 4,
        drop_pending_updates: false,
      });
      expect(mock.requests.every((r) => r.http === "POST" && r.token === TG_TOKEN)).toBe(true);
      const text = printed();
      expect(text).toContain(`봇 @${BOT_USERNAME}`);
      expect(text).toContain(`웹훅 ${URL_OURS} — 등록됨(주소 일치)`);
      expect(text).toContain("아직 전달 안 된 업데이트 3");
      expect(text).toContain(`챗봇 에서 @${BOT_USERNAME} 을 연결하고 권한은 모두 끄세요(받기만) → sudo g9crm tg status → sudo g9crm tg allow`);
      expect(text).not.toContain("Business Mode");
      for (const s of [TG_TOKEN, TG_TOKEN.split(":")[1]!, TG_SECRET, mock.base]) expect(text).not.toContain(s);
      // run again: our own URL is there already - no --force needed
      expect(await main(["tg-setwebhook"], env(mock))).toBe(0);
    } finally {
      await mock.close();
    }
  });

  it("refuses another program's webhook without --force (2) - showing its host only; Business Mode off is a hint, not a stop", async () => {
    const other = "https://hooks.example.net/bot999999:AAsomeone-elses-token/x?secret=abc";
    const mock = await botApiMock(other, { getMe: ok({ ...ME, can_connect_to_business: false }) });
    try {
      expect(await main(["tg-setwebhook"], env(mock))).toBe(2);
      expect(routes(mock)).toEqual(["getMe", "getWebhookInfo"]);
      expect(mock.url()).toBe(other);
      let text = printed();
      expect(text).toContain("이미 다른 웹훅(hooks.example.net)이 걸려 있습니다");
      expect(text).toContain("경매 분석(g9-collector) 알림 봇이 아닌지 확인하세요");
      expect(text).toContain("sudo g9crm tg webhook --force");
      expect(text).toContain("Business Mode 가 꺼져 있습니다");
      for (const s of ["someone-elses-token", "secret=abc", "/bot999999"]) expect(text).not.toContain(s);
      out.length = 0;
      expect(await main(["tg-setwebhook", "--force"], env(mock))).toBe(0);
      expect(mock.url()).toBe(URL_OURS);
      text = printed();
      expect(text).toContain("등록됨(주소 일치)");
    } finally {
      await mock.close();
    }
  });

  it("refuses before any call: a port Telegram does not deliver to, no public URL, a bad secret, TG_SEND_ENABLED (2); a refused token is 1", async () => {
    const mock = await botApiMock();
    try {
      expect(await main(["tg-setwebhook"], env(mock, { CRM_PUBLIC_URL: "https://crm.example.test:8080" }))).toBe(2);
      expect(printed()).toMatch(/포트 8080 로는 Telegram 이 웹훅을 보내지 않습니다/);
      expect(await main(["tg-setwebhook"], env(mock, { CRM_PUBLIC_URL: "" }))).toBe(2);
      expect(out.at(-1)).toMatch(/CRM_PUBLIC_URL/);
      expect(await main(["tg-setwebhook"], env(mock, { TG_WEBHOOK_SECRET: "short-secret-not-real" }))).toBe(2);
      expect(out.at(-1)).toMatch(/TG_WEBHOOK_SECRET/);
      expect(await main(["tg-setwebhook"], env(mock, { TG_SEND_ENABLED: "true" }))).toBe(2);
      expect(out.at(-1)).toMatch(/TG_SEND_ENABLED must stay false/);
      expect(await main(["tg-setwebhook"], env(mock, { TG_BOT_TOKEN: "12:not-a-token" }))).toBe(2);
      expect(out.at(-1)).toMatch(/TG_BOT_TOKEN/);
      expect(mock.requests).toEqual([]);
      // with a token Telegram refuses: exit 1 and the reason, never the token
      mock.on("getMe", fail(401, "Unauthorized"));
      expect(await main(["tg-setwebhook"], env(mock))).toBe(1);
      expect(out.at(-1)).toMatch(/봇 확인\(getMe\) 실패: Telegram getMe 401 — Unauthorized — 봇 토큰이 거절됩니다/);
      for (const s of [TG_TOKEN, TG_SECRET, "short-secret-not-real", "12:not-a-token", mock.base]) expect(printed()).not.toContain(s);
    } finally {
      await mock.close();
    }
  });

  it("tg-unsetwebhook deletes the webhook and keeps the pending updates (no drop)", async () => {
    const mock = await botApiMock(URL_OURS);
    try {
      expect(await main(["tg-unsetwebhook"], { TG_BOT_TOKEN: TG_TOKEN, TG_API_BASE: mock.base })).toBe(0);
      expect(mock.requests.map((r) => [r.route, r.json])).toEqual([["deleteWebhook", { drop_pending_updates: false }]]);
      expect(mock.url()).toBe("");
      expect(out.at(-1)).toContain("웹훅을 껐습니다");
      expect(await main(["tg-unsetwebhook"], { TG_API_BASE: mock.base })).toBe(2);
      expect(out.at(-1)).toMatch(/TG_BOT_TOKEN/);
      mock.on("deleteWebhook", fail(500, "Internal Server Error"));
      expect(await main(["tg-unsetwebhook"], { TG_BOT_TOKEN: TG_TOKEN, TG_API_BASE: mock.base })).toBe(1);
    } finally {
      await mock.close();
    }
  });
});

describe("crm tg-webhook and tg-worker through main()", () => {
  it("tg-webhook refuses to start without a valid secret (2), naming the variable, never the value", async () => {
    expect(await main(["tg-webhook"], {})).toBe(2);
    expect(out.at(-1)).toMatch(/TG_WEBHOOK_SECRET/);
    expect(await main(["tg-webhook"], { TG_WEBHOOK_SECRET: "has spaces, not-real" })).toBe(2);
    expect(out.at(-1)).toMatch(/TG_WEBHOOK_SECRET/);
    expect(printed()).not.toContain("has spaces");
  });

  it("tg-worker --once: one JSON report line and the status file; TG_SEND_ENABLED or no token is refused (2) before the database; a failed row exits 1", { timeout: 90_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-tg-worker-"));
    const dbDir = join(dir, "db");
    const statusFile = join(dir, "status.json");
    let local = await openPglite(dbDir);
    try {
      await migrate(local);
      const tg = new TelegramRepository(local);
      await tg.setOwner(OWNER.id, "allowed", "test");
      for (const u of [businessConnection(101), businessMessage(102, { message_id: 1, at: new Date(Date.now() - 60_000).toISOString(), text: "Do you have Kia Sorento 2019? Test Buyer here" })]) {
        await tg.insertTgInbox(u.update_id, tgJson(u));
      }
    } finally {
      await local.close();
    }
    const mock = await botApiMock(URL_OURS, { getBusinessConnection: fail(401, "Unauthorized") });
    try {
      const env = { TG_BOT_TOKEN: TG_TOKEN, TG_API_BASE: mock.base, CRM_TG_STATUS_FILE: statusFile, CRM_PUBLIC_URL: PUBLIC };
      const cli = (over: Record<string, string> = {}) => main(["--pglite", dbDir, "tg-worker", "--once"], { ...env, ...over });
      // refused before the database is opened
      expect(await cli({ TG_SEND_ENABLED: "true" })).toBe(2);
      expect(out.at(-1)).toMatch(/^crm: TG_SEND_ENABLED must stay false/);
      expect(await cli({ TG_BOT_TOKEN: "" })).toBe(2);
      expect(out.at(-1)).toMatch(/^crm: TG_BOT_TOKEN/);
      expect(await cli({ TG_MEDIA: "maybe" })).toBe(2);
      expect(existsSync(statusFile)).toBe(false);

      expect(await cli()).toBe(0);
      const report = JSON.parse(out.at(-1)!);
      expect(report).toMatchObject({ inbox_rows: 2, connections: 1, messages: 1, customers_created: 1, failed_rows: 0, purged: 0, expired_parked: 0, expired_held: 0, dedupe_released: 0 });
      const status = JSON.parse(readFileSync(statusFile, "utf8"));
      expect(status).toMatchObject({ bot: { username: BOT_USERNAME, business: true }, webhook: { set: true, ours: true, pending: 3, error_kind: null }, connections: { allowed: 1, pending: 0 } });
      expect(routes(mock)).toEqual(["getMe", "getWebhookInfo"]);

      // a message of a connection the worker has not seen, and Telegram refuses the token: the row fails, exit 1
      local = await openPglite(dbDir);
      try {
        const u = businessMessage(103, { message_id: 2, at: AT, text: "hello", connection: OTHER_CONNECTION_ID, customer: BUYER2 });
        await new TelegramRepository(local).insertTgInbox(u.update_id, tgJson(u));
      } finally {
        await local.close();
      }
      expect(await cli()).toBe(1);
      expect(JSON.parse(out.at(-1)!)).toMatchObject({ inbox_rows: 1, failed_rows: 1 });
      expect(JSON.parse(readFileSync(statusFile, "utf8")).webhook.error_kind).toBeNull();

      // the database view through main(): at most three lines
      out.length = 0;
      expect(await main(["--pglite", dbDir, "tg-status", "--brief"], {})).toBe(0);
      expect(out).toHaveLength(3);
      expect(out[0]).toBe("회사 계정 허용 1 · 허용 대기 0 · 거부 0 · 연결 꺼짐 0");
      const text = readFileSync(statusFile, "utf8") + printed();
      for (const s of [TG_TOKEN, "Sorento", "Test Buyer", String(BUYER.id), String(OWNER.id), CONNECTION_ID, "Unauthorized"]) expect(text).not.toContain(s);
    } finally {
      await mock.close();
    }
  });
});

describe("crm tg-status / tg-allow / tg-deny (database)", () => {
  let db: Db;
  let tg: TelegramRepository;
  beforeAll(async () => {
    db = await openTestDb();
    tg = new TelegramRepository(db);
  });
  beforeEach(async () => resetTestDb(db));
  afterAll(async () => db?.close());

  /** tgCommand on the test database (the command closes what it opens: here nothing). */
  const cmd = (command: TgCommand, values: TgCliValues = {}, env: Record<string, string> = {}) =>
    tgCommand(command, values, env, {
      openDb: async () => ({ query: (s, p) => db.query(s, p), exec: (s) => db.exec(s), transaction: (fn) => db.transaction(fn), close: async () => {} }),
      out: (l) => out.push(l),
      err: (l) => out.push(l),
    });
  const connect = async (o: TgConnectionOpts = {}) => tg.upsertConnection(tgConnectionInput(TgBusinessConnection.parse(businessConnectionObject(o))));
  let updateId = 5000;
  const hold = async (connection: string, n: number) => {
    for (let i = 1; i <= n; i += 1) {
      const u = businessMessage((updateId += 1), { message_id: i, at: AT, text: `held ${i}`, connection });
      const { id } = await tg.insertTgInbox(u.update_id, tgJson(u));
      await tg.holdTgInbox(id!, connection);
    }
  };

  it("tg-status lists the business accounts with their state, connection and rights, the inbox and attachments; --brief is three lines; --remote --brief is refused", async () => {
    expect(await cmd("tg-status")).toBe(0);
    expect(out[0]).toMatch(/^\[Telegram 회사 계정\] 연결 없음 — 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇/);
    out.length = 0;
    await connect({ rights: { can_reply: true } });
    await tg.setOwner(OWNER.id, "allowed", "test");
    await connect({ id: OTHER_CONNECTION_ID, owner: STRANGER, rights: { can_delete_all_messages: true } });
    await hold(OTHER_CONNECTION_ID, 2);
    expect(await cmd("tg-status")).toBe(0);
    expect(out).toHaveLength(5);
    expect(out[0]).toBe("[Telegram 회사 계정]");
    // the most recently updated connection first
    expect(out.slice(1, 3).sort()).toEqual([
      `  @g9_motors_test (G9 Motors Test) · 사용자 ID ${OWNER.id} · 허용 · 연결 켜짐 · 권한 can_reply`,
      `  @other_shop_test (Other Shop Test) · 사용자 ID ${STRANGER.id} · 허용 대기 · 연결 켜짐 · 권한 can_delete_all_messages — !! 받기에 필요 없는 권한: 휴대폰 앱에서 끄세요 — 허용: sudo g9crm tg allow ${STRANGER.id} · 거부: sudo g9crm tg deny ${STRANGER.id}`,
    ]);
    expect(out[3]).toMatch(/^\[Telegram 수신함\] 대기 0 · 보류\(허용 전\) 2 · 처리 못 함 0 · 처리 0 · 마지막 수신 \d{4}-\d{2}-\d{2} \d{2}:\d{2} KST$/u);
    expect(out[4]).toBe("[Telegram 첨부] 받을 것 0 · 저장 0 · 20MB 넘음 0 · 실패 0 · 건너뜀 0");
    out.length = 0;
    expect(await cmd("tg-status", { brief: true })).toBe(0);
    expect(out).toHaveLength(3);
    expect(out[0]).toBe("회사 계정 허용 1 · 허용 대기 1 · 거부 0 · 연결 꺼짐 0 — sudo g9crm tg allow");
    await expect(cmd("tg-status", { remote: true, brief: true }, { TG_BOT_TOKEN: TG_TOKEN })).rejects.toThrow(/--remote 와 --brief/);
    // --remote holds the token: TG_SEND_ENABLED and a missing token are refused before the database
    await expect(cmd("tg-status", { remote: true }, { TG_BOT_TOKEN: TG_TOKEN, TG_SEND_ENABLED: "1" })).rejects.toThrow(/TG_SEND_ENABLED/);
    await expect(cmd("tg-status", { remote: true }, {})).rejects.toThrow(/TG_BOT_TOKEN/);
  });

  it("tg-status --remote adds the bot and the webhook: ours, another program's (host only), Telegram's last error scrubbed; a failed call is 1", async () => {
    const lastError = `Connection timed out https://api.telegram.org/bot${TG_TOKEN}/x`;
    const mock = await botApiMock(URL_OURS, {
      getWebhookInfo: ok({ url: URL_OURS, pending_update_count: 5, max_connections: 4, last_error_date: unix("2026-10-10T05:00:00Z"), last_error_message: lastError }),
    });
    try {
      const env = { TG_BOT_TOKEN: TG_TOKEN, TG_API_BASE: mock.base, CRM_PUBLIC_URL: PUBLIC };
      expect(await cmd("tg-status", { remote: true }, env)).toBe(0);
      const remote = out.slice(out.indexOf("[Telegram 확인]"));
      expect(remote).toEqual([
        "[Telegram 확인]",
        `  봇 @${BOT_USERNAME} · Business Mode 켜짐`,
        `  웹훅 ${URL_OURS} (이 CRM) · 아직 전달 안 된 업데이트 5 · 동시 연결 4`,
        "  Telegram 의 마지막 전달 오류(2026-10-10 14:00 KST): Connection timed out [url]",
      ]);
      out.length = 0;
      mock.on("getWebhookInfo", ok({ url: "https://hooks.example.net/bot1:AAxyz/hook", pending_update_count: 0 }));
      mock.on("getMe", fail(401, "Unauthorized"));
      expect(await cmd("tg-status", { remote: true }, env)).toBe(1);
      expect(printed()).toContain("!! 웹훅이 다른 주소(hooks.example.net)입니다");
      expect(printed()).toContain("봇 확인(getMe) 실패: Telegram getMe 401 — Unauthorized");
      for (const s of [TG_TOKEN, "AAxyz", "/hook", mock.base]) expect(printed()).not.toContain(s);
    } finally {
      await mock.close();
    }
  });

  it("tg-allow: none waiting (2, how to connect), one (allowed, its held updates released), several (listed, 2), --user picks one; a bad --user is 2", async () => {
    expect(await cmd("tg-allow")).toBe(2);
    expect(out.at(-1)).toMatch(/^허용 대기 중인 Telegram 계정이 없습니다 — 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇/);
    out.length = 0;
    await connect();
    await hold(CONNECTION_ID, 2);
    expect(await cmd("tg-allow")).toBe(0);
    expect(out[0]).toBe(`허용했습니다: @g9_motors_test (G9 Motors Test) · 사용자 ID ${OWNER.id} — 보류했던 업데이트 2건을 작업(tg-worker)이 곧 처리합니다`);
    expect(await tg.ownerStatus(OWNER.id)).toBe("allowed");
    expect(await tg.tgInboxCounts()).toMatchObject({ pending: 2, held: 0 });
    expect((await db.query("SELECT decided_by FROM crm_tg_owners")).rows).toEqual([{ decided_by: "g9crm" }]);
    // the released updates are logged by the next worker pass
    const r = await new TelegramInbound(db, { now: () => new Date("2026-10-10T06:00:30Z"), log: () => {} }).runOnce();
    expect(r).toMatchObject({ messages: 2, held: 0, failed_rows: 0 });

    // two strangers waiting: listed with their ids, nothing allowed
    out.length = 0;
    const second: typeof STRANGER = { id: 7000000003, first_name: "Another", last_name: "Shop Test", username: "another_shop_test" };
    await connect({ id: OTHER_CONNECTION_ID, owner: STRANGER });
    await connect({ id: "test-connection-0003-not-real", owner: second });
    expect(await cmd("tg-allow")).toBe(2);
    expect(out[0]).toMatch(/^허용 대기 중인 계정이 여럿입니다/);
    expect(out.slice(1).sort()).toEqual([
      `  sudo g9crm tg allow ${STRANGER.id}   @other_shop_test (Other Shop Test) · 사용자 ID ${STRANGER.id} · 연결 1(켜짐 1)`,
      `  sudo g9crm tg allow ${second.id}   @another_shop_test (Another Shop Test) · 사용자 ID ${second.id} · 연결 1(켜짐 1)`,
    ].sort());
    expect(await tg.ownerStatus(STRANGER.id)).toBe("pending");
    out.length = 0;
    expect(await cmd("tg-allow", { user: String(second.id), by: "test admin" })).toBe(0);
    expect(await tg.ownerStatus(second.id)).toBe("allowed");
    expect((await db.query("SELECT decided_by FROM crm_tg_owners WHERE owner_user_id = $1", [second.id])).rows).toEqual([{ decided_by: "test admin" }]);
    // an id never seen: allowed ahead, with a note
    out.length = 0;
    expect(await cmd("tg-allow", { user: "7000000999" })).toBe(0);
    expect(printed()).toContain("이 계정의 연결은 아직 보지 못했습니다");
    for (const bad of ["123", "70000abc01", "-7000000001", "99999999999999999999"]) await expect(cmd("tg-allow", { user: bad })).rejects.toThrow(/--user 는 Telegram 사용자 ID/);
  });

  it("tg-deny needs --user; it deletes the held updates, and the worker then empties that account's updates", async () => {
    await expect(cmd("tg-deny")).rejects.toThrow(/--user <사용자 ID> 가 필요합니다/);
    await connect({ id: OTHER_CONNECTION_ID, owner: STRANGER });
    await hold(OTHER_CONNECTION_ID, 3);
    expect(await cmd("tg-deny", { user: String(STRANGER.id) })).toBe(0);
    expect(out.at(-1)).toBe(`거부했습니다: @other_shop_test (Other Shop Test) · 사용자 ID ${STRANGER.id} — 보류했던 업데이트 3건을 지웠고, 앞으로 이 계정의 대화는 본문 없이 끝냅니다`);
    expect(await tg.ownerStatus(STRANGER.id)).toBe("denied");
    expect(await tg.tgInboxCounts()).toEqual({ pending: 0, held: 0, parked: 0, processed: 0 });
    const u = businessMessage(201, { message_id: 9, at: AT, text: "a stranger's customer chat", connection: OTHER_CONNECTION_ID, customer: BUYER2 });
    await tg.insertTgInbox(u.update_id, tgJson(u));
    expect(await new TelegramInbound(db, { now: () => new Date("2026-10-10T06:00:30Z"), log: () => {} }).runOnce()).toMatchObject({ foreign: 1, messages: 0 });
    expect((await db.query("SELECT length(raw)::int AS n FROM crm_tg_inbox")).rows).toEqual([{ n: 0 }]);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_customers")).rows).toEqual([{ n: 0 }]);
    // an allowed account denied later: what was recorded stays
    await connect();
    await tg.setOwner(OWNER.id, "allowed", "test");
    out.length = 0;
    expect(await cmd("tg-deny", { user: String(OWNER.id) })).toBe(0);
    expect(printed()).toContain("이미 기록한 대화는 그대로 남습니다");
  });
});
