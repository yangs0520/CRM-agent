import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { TgBusinessConnection } from "@crm/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { CrmRepository, MessageRepository, migrate, openPglite, pgDb, type Db } from "../src/storage/index.js";
import { TelegramRepository } from "../src/storage/telegram.js";
import { TG_CHAT_SCOPE, tgCommand, type TgCliValues, type TgCommand } from "../src/telegram/cli.js";
import { TelegramInbound, tgConnectionInput } from "../src/telegram/inbound.js";
import { writeTgAccountStatus } from "../src/telegram/user/status.js";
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
  tgPhoto,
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
      // the next step names tg status first and allows by id only (a bare tg allow allows nothing); kit 0.12.11: the chat
      // scope - every 1:1 chat with an exclusion list, never 'only selected chats'
      expect(out).toContain(`다음: 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇 에서 @${BOT_USERNAME} 을 연결 — ${TG_CHAT_SCOPE} → sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>`);
      expect(TG_CHAT_SCOPE).toBe("대화 범위: '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가. '선택한 대화만'은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로)");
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

  it("refuses before any call: a port Telegram does not deliver to, no public URL, a bad secret, a bad TG_SEND_ENABLED (2); a refused token is 1", async () => {
    const mock = await botApiMock();
    try {
      expect(await main(["tg-setwebhook"], env(mock, { CRM_PUBLIC_URL: "https://crm.example.test:8080" }))).toBe(2);
      expect(printed()).toMatch(/포트 8080 로는 Telegram 이 웹훅을 보내지 않습니다/);
      expect(await main(["tg-setwebhook"], env(mock, { CRM_PUBLIC_URL: "" }))).toBe(2);
      expect(out.at(-1)).toMatch(/CRM_PUBLIC_URL/);
      expect(await main(["tg-setwebhook"], env(mock, { TG_WEBHOOK_SECRET: "short-secret-not-real" }))).toBe(2);
      expect(out.at(-1)).toMatch(/TG_WEBHOOK_SECRET/);
      // TG_SEND_ENABLED may be either value since kit 0.10.0 (the tg-user service sends); a typo is still refused
      expect(await main(["tg-setwebhook"], env(mock, { TG_SEND_ENABLED: "maybe" }))).toBe(2);
      expect(out.at(-1)).toMatch(/TG_SEND_ENABLED must be true or false/);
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

  it("--previous-url (the setup after the public address changed): replaces this CRM's webhook at exactly that address, never another one; a bad value is 2 before any call", async () => {
    const OLD = "https://old-relay.example.test/webhooks/telegram";
    const mock = await botApiMock(OLD);
    try {
      expect(await main(["tg-setwebhook", "--previous-url", OLD], env(mock))).toBe(0);
      expect(routes(mock)).toEqual(["getMe", "getWebhookInfo", "setWebhook", "getWebhookInfo"]);
      expect(mock.url()).toBe(URL_OURS);
      expect(out).toContain("이 CRM 의 전 주소(old-relay.example.test)에 걸린 웹훅을 새 주소로 바꿉니다");
      expect(printed()).toContain("등록됨(주소 일치)");
      // again: our own URL now - the previous one is not needed, nothing else changes
      expect(await main(["tg-setwebhook", "--previous-url", OLD], env(mock))).toBe(0);
    } finally {
      await mock.close();
    }
    // another program's webhook stays, whatever previous address is given
    const other = "https://hooks.example.net/bot999999:AAsomeone-elses-token/x?secret=abc";
    const busy = await botApiMock(other);
    try {
      out.length = 0;
      expect(await main(["tg-setwebhook", "--previous-url", OLD], env(busy))).toBe(2);
      expect(routes(busy)).toEqual(["getMe", "getWebhookInfo"]);
      expect(busy.url()).toBe(other);
      expect(printed()).toContain("이미 다른 웹훅(hooks.example.net)이 걸려 있습니다");
      expect(printed()).not.toContain("전 주소");
      // only an https URL with our path, no account, query or fragment
      for (const bad of ["http://old-relay.example.test/webhooks/telegram", "https://old-relay.example.test/webhooks/whatsapp", "https://hooks.example.net/bot999999:AAsomeone-elses-token/x", "https://u:p@old-relay.example.test/webhooks/telegram", `${OLD}?x=1`, `${OLD}#x`, "not a url", ""]) {
        out.length = 0;
        expect([bad, await main(["tg-setwebhook", "--previous-url", bad], env(busy))]).toEqual([bad, 2]);
        expect(out.at(-1)).toMatch(/^crm: --previous-url 는 이 CRM 의 전 웹훅 주소/u);
      }
      expect(routes(busy)).toEqual(["getMe", "getWebhookInfo"]);
      for (const s of ["someone-elses-token", "secret=abc", TG_TOKEN, TG_SECRET]) expect(printed()).not.toContain(s);
    } finally {
      await busy.close();
    }
  });

  it("tg-botinfo: which bot a token belongs to, before g9crm saves it - fixed first line, the getUpdates warning, Business Mode; never the token", async () => {
    const info = (mock: TgApiMock, over: Record<string, string> = {}) => main(["tg-botinfo"], { TG_BOT_TOKEN: TG_TOKEN, TG_API_BASE: mock.base, CRM_PUBLIC_URL: PUBLIC, ...over });
    // no webhook: the bot may be read with getUpdates by another program (the auction-analysis alert bot is one)
    const fresh = await botApiMock();
    try {
      expect(await info(fresh)).toBe(0);
      expect(routes(fresh)).toEqual(["getMe", "getWebhookInfo"]);
      expect(out).toEqual([
        `봇 @${BOT_USERNAME} (표시 이름 G9 CRM Test) · Business Mode 켜짐 · 웹훅: 없음`,
        "웹훅이 없는 봇입니다 — getUpdates 로 이 봇을 쓰는 프로그램(예: 경매 분석 g9-collector 의 알림 봇)이 있으면 웹훅을 거는 순간 그 프로그램이 메시지를 못 받습니다",
      ]);
      // our own webhook: nothing to warn about
      out.length = 0;
      fresh.on("getWebhookInfo", ok({ url: URL_OURS, pending_update_count: 0 }));
      expect(await info(fresh)).toBe(0);
      expect(out).toEqual([`봇 @${BOT_USERNAME} (표시 이름 G9 CRM Test) · Business Mode 켜짐 · 웹훅: 이 CRM 주소`]);
      // without a public URL nothing is this CRM's address
      out.length = 0;
      expect(await info(fresh, { CRM_PUBLIC_URL: "" })).toBe(0);
      expect(out[0]).toBe(`봇 @${BOT_USERNAME} (표시 이름 G9 CRM Test) · Business Mode 켜짐 · 웹훅: 다른 주소(crm.example.test)`);
      // another program's webhook (its host only), Business Mode off, a display name with control characters
      out.length = 0;
      fresh.on("getWebhookInfo", ok({ url: "https://hooks.example.net/bot999999:AAsomeone-elses-token/x?secret=abc", pending_update_count: 2 }));
      fresh.on("getMe", ok({ ...ME, first_name: "Alert\u001b[2J Bot", can_connect_to_business: false }));
      expect(await info(fresh)).toBe(0);
      expect(out).toEqual([
        `봇 @${BOT_USERNAME} (표시 이름 Alert [2J Bot) · Business Mode 꺼짐 · 웹훅: 다른 주소(hooks.example.net)`,
        "다른 주소의 웹훅이 걸려 있습니다 — 이 CRM 의 전 주소가 아니면 다른 프로그램이 이 봇을 쓰고 있습니다(그 프로그램의 봇이면 쓰지 마세요)",
        "Business Mode 가 꺼져 있습니다 — 회사 계정에 연결하기 전에 @BotFather › /mybots › 이 봇 › Bot Settings › Business Mode 를 켜세요",
      ]);
      // a token Telegram refuses: "토큰이 맞지 않습니다", exit 1, no second call
      out.length = 0;
      const before = fresh.requests.length;
      fresh.on("getMe", fail(401, "Unauthorized"));
      expect(await info(fresh)).toBe(1);
      expect(out).toEqual([expect.stringMatching(/^토큰이 맞지 않습니다 — Telegram 이 거절했습니다\(Telegram getMe 401 — Unauthorized\): @BotFather/u)]);
      expect(routes(fresh).slice(before)).toEqual(["getMe"]);
      // Telegram unreachable for getWebhookInfo: 1 (g9crm then saves nothing either)
      fresh.on("getMe", ok(ME));
      fresh.on("getWebhookInfo", fail(500, "Internal Server Error"));
      expect(await info(fresh)).toBe(1);
      // it holds the token: a TG_SEND_ENABLED typo and a missing or bad token are refused before any call
      const calls = fresh.requests.length;
      expect(await info(fresh, { TG_SEND_ENABLED: "yes" })).toBe(2);
      expect(await info(fresh, { TG_BOT_TOKEN: "" })).toBe(2);
      expect(await info(fresh, { TG_BOT_TOKEN: "12:not-a-token" })).toBe(2);
      expect(fresh.requests).toHaveLength(calls);
      for (const s of [TG_TOKEN, TG_TOKEN.split(":")[1]!, "someone-elses-token", "secret=abc", "/bot999999", fresh.base]) expect(printed()).not.toContain(s);
    } finally {
      await fresh.close();
    }
  });

  it("tg-botinfo (kit 0.9.1): a call that got no answer is made again 1.5 s later; when none answers, the codes, the tries and a token-free check", async () => {
    let n = 0;
    const mock = await botApiMock("", { getMe: () => (++n === 1 ? { drop: true } : ok(ME)) });
    try {
      const t0 = Date.now();
      expect(await main(["tg-botinfo"], { TG_BOT_TOKEN: TG_TOKEN, TG_API_BASE: mock.base, CRM_PUBLIC_URL: PUBLIC })).toBe(0);
      expect(Date.now() - t0).toBeGreaterThanOrEqual(1_400);
      expect(routes(mock)).toEqual(["getMe", "getMe", "getWebhookInfo"]);
      expect(out[0]).toBe(`봇 @${BOT_USERNAME} (표시 이름 G9 CRM Test) · Business Mode 켜짐 · 웹훅: 없음`);
      // never answered: three tries (the waits shortened here), then what failed and how to check without the token
      out.length = 0;
      mock.requests.length = 0;
      mock.on("getMe", { drop: true });
      const errs: string[] = [];
      const code = await tgCommand("tg-botinfo", {} as TgCliValues, { TG_BOT_TOKEN: TG_TOKEN, TG_API_BASE: mock.base }, {
        openDb: async () => {
          throw new Error("tg-botinfo opens no database");
        },
        out: (l) => out.push(l),
        err: (l) => errs.push(l),
        retryDelaysMs: [5, 5],
      });
      expect(code).toBe(1);
      expect(routes(mock)).toEqual(["getMe", "getMe", "getMe"]);
      expect(errs).toEqual([
        expect.stringMatching(
          /^봇 확인\(getMe\) 실패: Telegram Bot API 에 닿지 못했습니다\(getMe · TypeError · [A-Z][A-Z0-9_]+ · 3번 시도\) — VM 에서 api\.telegram\.org 로 나가는 연결을 확인하세요\(토큰 없이 시험: curl -sI https:\/\/api\.telegram\.org — 첫 줄에 302 가 나오면 닿음\)$/u,
        ),
      ]);
      for (const s of [TG_TOKEN, TG_TOKEN.split(":")[1]!, mock.base, "127.0.0.1"]) expect([...errs, ...out].join("\n")).not.toContain(s);
    } finally {
      await mock.close();
    }
  }, 20_000);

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

  it("tg-worker --once: one JSON report line and the status file; a bad TG_SEND_ENABLED or no token is refused (2) before the database; a failed row exits 1", { timeout: 90_000 }, async () => {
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
      expect(await cli({ TG_SEND_ENABLED: "maybe" })).toBe(2);
      expect(out.at(-1)).toMatch(/^crm: TG_SEND_ENABLED must be true or false/);
      expect(await cli({ TG_BOT_TOKEN: "" })).toBe(2);
      expect(out.at(-1)).toMatch(/^crm: TG_BOT_TOKEN/);
      expect(await cli({ TG_MEDIA: "maybe" })).toBe(2);
      expect(existsSync(statusFile)).toBe(false);

      // sending on (kit 0.10.0: the tg-user service sends) does not stop the receive worker
      expect(await cli({ TG_SEND_ENABLED: "true" })).toBe(0);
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
      // the PGlite folder (about 40 MB) and the status file
      rmSync(dir, { recursive: true, force: true });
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
    expect(out[0]).toBe(`[Telegram 회사 계정] 연결 없음 — 먼저 sudo g9crm tg webhook, 그다음 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇 에서 이 봇을 연결 — ${TG_CHAT_SCOPE}`);
    out.length = 0;
    await connect({ rights: { can_reply: true } });
    await tg.setOwner(OWNER.id, "allowed", "test");
    await connect({ id: OTHER_CONNECTION_ID, owner: STRANGER, rights: { can_delete_all_messages: true } });
    await hold(OTHER_CONNECTION_ID, 2);
    expect(await cmd("tg-status")).toBe(0);
    // five lines, then (kit 0.12.11) the 수신 점검: a heading and fourteen checks
    expect(out).toHaveLength(5 + 15);
    expect(out[5]).toMatch(/^\[수신 점검\] /u);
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
    expect(out[0]).toBe("회사 계정 허용 1 · 허용 대기 1 · 거부 0 · 연결 꺼짐 0 — sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>");
    await expect(cmd("tg-status", { remote: true, brief: true }, { TG_BOT_TOKEN: TG_TOKEN })).rejects.toThrow(/--remote 와 --brief/);
    // --remote holds the token: a TG_SEND_ENABLED typo and a missing token are refused before the database
    await expect(cmd("tg-status", { remote: true }, { TG_BOT_TOKEN: TG_TOKEN, TG_SEND_ENABLED: "on" })).rejects.toThrow(/TG_SEND_ENABLED must be true or false/);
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
      const remote = out.slice(out.indexOf("[Telegram 확인]"), out.findIndex((l) => l.startsWith("[수신 점검]")));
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

  it("tg-status (kit 0.12.10): '!!' lines when the sending account (tg-user) is not the allowed, connected one and when the bot never delivered its sends back - last four digits and counts only", async () => {
    const now = new Date();
    // the tg-user service's status row: its account (…0001) is not the one the bot is connected to (…0002, allowed)
    await writeTgAccountStatus(db, {
      connected: true, account: { first_name: "G9 Test", username: null, user_id_last4: "0001" }, business: { state: "other", others_last4: ["0002"] },
      contacts_synced_at: null, contacts: null, send_enabled: true, sent_today: 1, queued: 0, failed_24h: 0, stopped_until: null, error: null, at: now.toISOString(),
    });
    await connect({ id: OTHER_CONNECTION_ID, owner: STRANGER });
    await tg.setOwner(STRANGER.id, "allowed", "test");
    // a send the sender logged 20 minutes ago that the bot never delivered back
    await new CrmRepository(db).upsertCustomer({ customer_id: "CTG-cli0001", name: "Test Buyer", channel: "telegram", phone: null, country: null });
    await new MessageRepository(db).insertMessage({
      channel: "telegram", external_id: `b:${OWNER.id}:${BUYER.id}:900`, direction: "echo", source: "live", customer_id: "CTG-cli0001", type: "text",
      sent_at: new Date(now.getTime() - 20 * 60_000).toISOString(), text: "Yes, lot 3", state: "done", dispatch_id: "draft-cli0001",
      data: { dispatch_id: "draft-cli0001", origin: "crm", logged_by: "tg-user" },
    });
    const account = "!! 발송 계정(MTProto …0001)이 Business 봇을 연결한 허용 계정(…0002)이 아닙니다 — 앱에서 쓴 메시지 · 고객 답장이 들어오지 않습니다(같은 계정에 봇을 연결하거나 그 계정으로 sudo g9crm cred set tg-user)";
    const missing = "!! Business 봇이 보낸 메시지를 받지 못함 1건(최근 24시간) — 앱에서 쓴 메시지 · 고객 답장도 들어오지 않을 수 있음 · 봇 연결 확인";
    expect(await cmd("tg-status")).toBe(0);
    expect(out.slice(0, 4)).toEqual([
      "[Telegram 회사 계정]",
      `  @other_shop_test (Other Shop Test) · 사용자 ID ${STRANGER.id} · 허용 · 연결 켜짐 · 권한 없음(받기만)`,
      `  ${account}`,
      `  ${missing}`,
    ]);
    expect(out[4]).toMatch(/^\[Telegram 수신함\] /u);
    out.length = 0;
    expect(await cmd("tg-status", { brief: true })).toBe(0);
    expect(out.slice(3)).toEqual([account, missing]);
    // nothing of a message, a customer or a whole id of the sending account
    for (const s of ["Yes, lot 3", "Test Buyer", "CTG-cli0001", String(BUYER.id)]) expect(printed(), s).not.toContain(s);
    // the bot delivered it back and the account is the connected one: nothing to say
    await db.query(`UPDATE crm_messages SET data = data || '{"bot_echo_at": "${now.toISOString()}"}'::jsonb`);
    await writeTgAccountStatus(db, {
      connected: true, account: { first_name: "G9 Test", username: null, user_id_last4: "0001" }, business: { state: "allowed", others_last4: [] },
      contacts_synced_at: null, contacts: null, send_enabled: true, sent_today: 1, queued: 0, failed_24h: 0, stopped_until: null, error: null, at: now.toISOString(),
    });
    out.length = 0;
    expect(await cmd("tg-status")).toBe(0);
    expect(printed()).not.toContain("!! 발송 계정");
    expect(printed()).not.toContain("받지 못함");
  });

  it("tg-status (kit 0.12.11, owner 2026-10-26 ② \"고객 메세지 수신 불가\"): [수신 점검] - every cause in the order a message travels, ✓ / !! / - with the command that fixes each; counts, times and the bot's username only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-tg-check-"));
    try {
      const file = join(dir, "status.json");
      const checks = () => out.slice(out.findIndex((l) => l.startsWith("[수신 점검]")));
      // a VM before `cred set telegram`: no token (no --remote), no public address, nothing connected, no worker file
      expect(await cmd("tg-status", {}, { CRM_TG_STATUS_FILE: file })).toBe(0);
      expect(checks()).toEqual([
        "[수신 점검] 위에서부터 — 첫 !! 줄부터 고치세요(✓ 정상 · !! 고칠 것 · - 확인 못 함)",
        "   1. !! 봇 토큰 — 없음: sudo g9crm cred set telegram (CRM 전용 봇의 토큰 — 경매 분석 알림 봇은 안 됨)",
        "   2. !! 웹훅 주소 — 공개 주소 없음(웹훅 꺼짐): Cloud Shell 에서 WEBHOOK_MODE=cloudrun 을 붙여 bootstrap",
        "   3. - 웹훅 등록 — 봇 토큰 먼저",
        "   4. - 웹훅 전달 — 봇 토큰 먼저",
        "   5. - Business Mode — 봇 토큰 먼저",
        `   6. !! 챗봇 연결 — 없음: 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇 에서 이 봇을 연결 — ${TG_CHAT_SCOPE}`,
        "   7. - 연결 켜짐 — 챗봇 연결 먼저",
        "   8. !! 허용 — 허용한 회사 계정 없음: 챗봇 연결 → sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>",
        "   9. ✓ 보류 — 없음",
        "  10. ✓ 처리 못 함 — 없음",
        "  11. !! 작업(tg-worker) — 꺼짐(봇 토큰 없음): sudo g9crm cred set telegram",
        "  12. !! 마지막 수신 — 아직 없음: 다른 계정에서 회사 계정으로 시험 메시지 → sudo g9crm tg status",
        "  13. - 회사 계정 세션 — 없음(선택: sudo g9crm cred set tg-user — 대화 범위 점검에도 씀)",
        `  14. - 대화 범위 — 자동 확인 전(회사 계정 세션이 30분마다 — 챗봇이 그 계정에 연결 · 허용돼 있을 때) — ${TG_CHAT_SCOPE}`,
      ]);
      // --brief (g9crm status) never has it
      out.length = 0;
      expect(await cmd("tg-status", { brief: true }, { CRM_TG_STATUS_FILE: file })).toBe(0);
      expect(out.some((l) => l.includes("수신 점검"))).toBe(false);

      // the token and the address are there; Telegram failed to deliver at 14:00 KST and nothing came since; the company
      // account is allowed (its connection on), a stranger's connection is off and waits with two held updates (review:
      // a connection that is not the company account's is information - nothing to switch on); the worker writes its
      // file; the account's session counts two customer chats the bot never delivered
      await connect();
      await tg.setOwner(OWNER.id, "allowed", "test");
      await connect({ id: OTHER_CONNECTION_ID, owner: STRANGER, enabled: false });
      await hold(OTHER_CONNECTION_ID, 2);
      const now = new Date();
      writeFileSync(file, JSON.stringify({ at: now.toISOString(), bot: { username: BOT_USERNAME, business: true }, webhook: null, connections: {}, inbox: {}, media: {}, last_update_at: null }));
      await writeTgAccountStatus(db, {
        connected: true, account: { first_name: "G9 Test", username: null, user_id_last4: "0001" }, business: { state: "allowed", others_last4: [] }, missed_chats: 2, missed_checked_at: now.toISOString(),
        contacts_synced_at: null, contacts: null, send_enabled: false, sent_today: 0, queued: 0, failed_24h: 0, stopped_until: null, error: null, at: now.toISOString(),
      });
      const mock = await botApiMock(URL_OURS, {
        getWebhookInfo: ok({ url: URL_OURS, pending_update_count: 2, max_connections: 4, last_error_date: unix("2026-10-10T05:00:00Z"), last_error_message: "Wrong response from the webhook: 401 Unauthorized" }),
      });
      try {
        const env = { TG_BOT_TOKEN: TG_TOKEN, TG_API_BASE: mock.base, CRM_PUBLIC_URL: PUBLIC, CRM_WEBHOOK_MODE: "cloudrun", CRM_TG_STATUS_FILE: file };
        await db.query("UPDATE crm_tg_inbox SET received_at = '2026-10-10T04:00:00Z'");
        out.length = 0;
        expect(await cmd("tg-status", { remote: true }, env)).toBe(0);
        const c = checks();
        expect(c.slice(1, 9)).toEqual([
          `   1. ✓ 봇 토큰 — @${BOT_USERNAME}`,
          `   2. ✓ 웹훅 주소 — Cloud Run 전달 · ${URL_OURS}`,
          "   3. ✓ 웹훅 등록 — 이 CRM 주소 · 아직 전달 안 된 업데이트 2",
          "   4. !! 웹훅 전달 — 2026-10-10 14:00 KST 실패 뒤 받은 업데이트 없음: sudo g9crm log tg-webhook — 401(secret)이면 sudo g9crm tg webhook · 5xx 면 sudo g9crm status 의 중계 · caddy",
          "   5. ✓ Business Mode — 켜짐",
          "   6. ✓ 챗봇 연결 — 회사 계정 2 · 연결 2",
          "   7. ✓ 연결 켜짐 — 허용한 회사 계정의 연결 켜짐 · 그 밖의 꺼진 연결 1(고칠 것 없음)",
          "   8. ✓ 허용 — 허용한 회사 계정 1",
        ]);
        // held updates are deleted 7 days after they were held: the date the oldest goes
        expect(c[9]).toMatch(/^ {3}9\. !! 보류 — 허용 전 업데이트 2건 — 가장 오래된 것은 \d{4}-\d{2}-\d{2} \d{2}:\d{2} KST 에 지움: sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>$/u);
        expect(c[10]).toBe("  10. ✓ 처리 못 함 — 없음");
        expect(c[11]).toMatch(/^ {2}11\. ✓ 작업\(tg-worker\) — 돌고 있음\(상태 기록 \d{4}-\d{2}-\d{2} \d{2}:\d{2} KST\)$/u);
        expect(c[12]).toBe("  12. ✓ 마지막 수신 — 2026-10-10 13:00 KST");
        expect(c.slice(13)).toEqual([
          "  13. ✓ 회사 계정 세션 — 챗봇을 연결한 허용 계정과 같음",
          `  14. !! 대화 범위 — Business 봇이 받지 못한 고객 대화 2개 — 챗봇 대화 범위(모든 1:1 대화)를 확인하세요 — ${TG_CHAT_SCOPE}`,
        ]);
        // the same count among the account's "!!" lines above the checks
        expect(out).toContain("  !! Business 봇이 받지 못한 고객 대화 2개 — 챗봇 대화 범위(모든 1:1 대화)를 확인하세요");

        // an update came after the failure; the session found none missed; the worker stopped writing 11 minutes ago;
        // the token is refused now; the webhook belongs to another program
        await tg.setOwner(STRANGER.id, "denied", "test");
        await db.query("UPDATE crm_tg_inbox SET received_at = '2026-10-10T06:00:00Z', held_connection = NULL, held_at = NULL, processed_at = now()");
        writeFileSync(file, JSON.stringify({ at: new Date(now.getTime() - 11 * 60_000).toISOString() }));
        await db.query("UPDATE crm_tg_account_status SET data = data || '{\"missed_chats\": 0}'::jsonb");
        out.length = 0;
        expect(await cmd("tg-status", { remote: true }, env)).toBe(0);
        let d = checks();
        expect(d[4]).toBe("   4. ✓ 웹훅 전달 — 2026-10-10 14:00 KST 실패 뒤 정상으로 받음");
        expect(d[6]).toBe("   6. ✓ 챗봇 연결 — 회사 계정 1 · 연결 1");
        expect(d[7]).toBe("   7. ✓ 연결 켜짐 — 꺼진 연결 없음");
        // (review) the company account switched its connection off: that is the '!!' (allowed stays ✓); with nobody
        // allowed an off connection cannot be told the company account's yet
        await connect({ enabled: false });
        out.length = 0;
        await cmd("tg-status", { remote: true }, env);
        d = checks();
        expect(d.slice(6, 9)).toEqual([
          "   6. ✓ 챗봇 연결 — 회사 계정 1 · 연결 1",
          "   7. !! 연결 켜짐 — 허용한 회사 계정의 연결이 꺼짐(1): 그 계정의 Telegram 앱 › 비즈니스 › 챗봇에서 다시 켜기",
          "   8. ✓ 허용 — 허용한 회사 계정 1",
        ]);
        await db.query("DELETE FROM crm_tg_owners WHERE owner_user_id = $1::bigint", [String(OWNER.id)]);
        out.length = 0;
        await cmd("tg-status", { remote: true }, env);
        d = checks();
        expect(d[7]).toBe("   7. - 연결 켜짐 — 꺼진 연결 1 — 허용한 회사 계정이 없어 회사 계정 것인지 모름(8. 허용 먼저)");
        expect(d[8]).toBe("   8. !! 허용 — 허용 대기 1: 위 [Telegram 회사 계정] 줄의 sudo g9crm tg allow <사용자 ID>");
        await tg.setOwner(OWNER.id, "allowed", "test");
        await connect();
        expect(d[9]).toBe("   9. ✓ 보류 — 없음");
        expect(d[11]).toMatch(/^ {2}11\. !! 작업\(tg-worker\) — \d{4}-\d{2}-\d{2} \d{2}:\d{2} KST 뒤로 멈춤: sudo g9crm log tg-worker$/u);
        expect(d[14]).toMatch(/^ {2}14\. ✓ 대화 범위 — 받지 못한 고객 대화 없음\(회사 계정 대화 목록 · \d{4}-\d{2}-\d{2} \d{2}:\d{2} KST\)$/u);
        mock.on("getMe", fail(401, "Unauthorized"));
        mock.on("getWebhookInfo", ok({ url: "https://hooks.example.net/bot1:AAxyz/hook", pending_update_count: 0 }));
        out.length = 0;
        expect(await cmd("tg-status", { remote: true }, env)).toBe(1);
        d = checks();
        expect(d.slice(1, 6)).toEqual([
          "   1. !! 봇 토큰 — Telegram 이 거절함: @BotFather 에서 토큰을 확인한 뒤 sudo g9crm cred set telegram",
          `   2. ✓ 웹훅 주소 — Cloud Run 전달 · ${URL_OURS}`,
          "   3. !! 웹훅 등록 — 다른 주소(hooks.example.net): CRM 전용 봇이 맞으면 sudo g9crm tg webhook --force",
          "   4. ✓ 웹훅 전달 — 실패 없음",
          "   5. - Business Mode — 봇 토큰 먼저",
        ]);
        // the session's account is not the one the bot is connected to (cause 11); the row went stale
        await writeTgAccountStatus(db, {
          connected: true, account: { first_name: "G9 Test", username: null, user_id_last4: "0009" }, business: { state: "other", others_last4: ["0001"] },
          contacts_synced_at: null, contacts: null, send_enabled: false, sent_today: 0, queued: 0, failed_24h: 0, stopped_until: null, error: null, at: new Date().toISOString(),
        });
        out.length = 0;
        await cmd("tg-status", { remote: true }, env);
        expect(checks().slice(13)).toEqual([
          "  13. !! 회사 계정 세션 — 챗봇은 다른 계정에 연결됨 — 그 계정의 고객 대화만 들어옴: 같은 계정에 봇을 연결하거나 그 계정으로 sudo g9crm cred set tg-user",
          `  14. - 대화 범위 — 자동 확인 전(회사 계정 세션이 30분마다 — 챗봇이 그 계정에 연결 · 허용돼 있을 때) — ${TG_CHAT_SCOPE}`,
        ]);
        await db.query(`UPDATE crm_tg_account_status SET data = data || '{"at": "${new Date(Date.now() - 10 * 60_000).toISOString()}"}'::jsonb`);
        out.length = 0;
        await cmd("tg-status", { remote: true }, env);
        expect(checks()[13]).toBe("  13. - 회사 계정 세션 — 상태가 오래됨: sudo g9crm tg user");
        // nothing of a customer, the token, a whole id or another program's URL
        for (const x of [TG_TOKEN, "AAxyz", "/hook", String(OWNER.id), String(STRANGER.id), String(BUYER.id), "held 1"]) expect(checks().join("\n"), x).not.toContain(x);
      } finally {
        await mock.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("tg-allow: none waiting (2, how to connect); without --user nothing is allowed, even with one account waiting (listed with its allow / deny lines, 2); --user allows and releases; a bad --user is 2", async () => {
    expect(await cmd("tg-allow")).toBe(2);
    expect(out).toEqual([
      `허용 대기 중인 Telegram 계정이 없습니다 — 먼저 sudo g9crm tg webhook, 그다음 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇 에서 이 봇을 연결 — ${TG_CHAT_SCOPE} → sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>`,
    ]);
    out.length = 0;
    // one account waiting - it may be a stranger who connected the public bot: shown, not allowed, its updates stay held
    await connect();
    await hold(CONNECTION_ID, 2);
    expect(await cmd("tg-allow")).toBe(2);
    expect(out).toEqual([
      "허용 대기 중인 Telegram 계정 1 — 아무것도 허용하지 않았습니다. 회사 계정(@사용자 이름 · 이름)이 맞는지 확인하고 그 줄의 명령을 실행하세요:",
      `  @g9_motors_test (G9 Motors Test) · 사용자 ID ${OWNER.id} · 연결 1(켜짐 1) — 허용: sudo g9crm tg allow ${OWNER.id} · 모르는 계정이면 거부: sudo g9crm tg deny ${OWNER.id}`,
    ]);
    expect(await tg.ownerStatus(OWNER.id)).toBe("pending");
    expect(await tg.tgInboxCounts()).toMatchObject({ pending: 0, held: 2 });
    expect((await db.query("SELECT count(*)::int AS n FROM crm_tg_owners")).rows).toEqual([{ n: 0 }]);
    // the id from that line
    out.length = 0;
    expect(await cmd("tg-allow", { user: String(OWNER.id) })).toBe(0);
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
    expect(out[0]).toMatch(/^허용 대기 중인 Telegram 계정 2 — 아무것도 허용하지 않았습니다/u);
    expect(out.slice(1).sort()).toEqual([
      `  @other_shop_test (Other Shop Test) · 사용자 ID ${STRANGER.id} · 연결 1(켜짐 1) — 허용: sudo g9crm tg allow ${STRANGER.id} · 모르는 계정이면 거부: sudo g9crm tg deny ${STRANGER.id}`,
      `  @another_shop_test (Another Shop Test) · 사용자 ID ${second.id} · 연결 1(켜짐 1) — 허용: sudo g9crm tg allow ${second.id} · 모르는 계정이면 거부: sudo g9crm tg deny ${second.id}`,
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

  it("tg-allow / tg-deny settle the rows held for every connection of the account, also one the worker recorded while the command ran", async () => {
    /** transactions opened after the command read the account (the decision must be committed on its own - the
     * worker's sweep has to see it: the live PostgreSQL tests below; migrate's transactions come before) */
    let late = 0;
    /** tgCommand whose database runs `during` once, right after the command has read the account's connections. */
    const racing = (command: TgCommand, values: TgCliValues, during: () => Promise<void>) => {
      let fired = false;
      return tgCommand(command, values, {}, {
        openDb: async () => ({
          query: async <R,>(s: string, p?: unknown[]) => {
            const r = await db.query<R>(s, p);
            if (!fired && /FROM crm_tg_connections c WHERE c\.owner_user_id = \$1/u.test(s)) {
              fired = true;
              await during();
            }
            return r;
          },
          exec: (s) => db.exec(s),
          transaction: (fn) => {
            if (fired) late += 1;
            return db.transaction(fn);
          },
          close: async () => {},
        }),
        out: (l) => out.push(l),
        err: (l) => out.push(l),
      });
    };
    const LATE = "test-connection-0009-not-real";
    await connect();
    await hold(CONNECTION_ID, 2);
    // the account reconnects (a new connection id) and a message is held under it between the read and the decision
    expect(await racing("tg-allow", { user: String(OWNER.id) }, async () => {
      await connect({ id: LATE });
      await hold(LATE, 1);
    })).toBe(0);
    expect(out[0]).toContain("보류했던 업데이트 3건을 작업(tg-worker)이 곧 처리합니다");
    expect(await tg.tgInboxCounts()).toMatchObject({ pending: 3, held: 0 });

    // deny: the same - nothing of a denied account stays held
    out.length = 0;
    const LATER = "test-connection-0010-not-real";
    await connect({ id: OTHER_CONNECTION_ID, owner: STRANGER });
    await hold(OTHER_CONNECTION_ID, 1);
    expect(await racing("tg-deny", { user: String(STRANGER.id) }, async () => {
      await connect({ id: LATER, owner: STRANGER });
      await hold(LATER, 2);
    })).toBe(0);
    expect(out[0]).toContain("보류했던 업데이트 3건을 지웠고");
    expect(await tg.tgInboxCounts()).toMatchObject({ held: 0 });
    expect((await db.query("SELECT count(*)::int AS n FROM crm_tg_inbox WHERE held_connection IS NOT NULL")).rows).toEqual([{ n: 0 }]);
    // two statements, the decision first: no transaction around the decision and the release / deletion
    expect(late).toBe(0);
  });

  it("tg-media-retry puts the attachments marked failed back in line (others untouched) and says how many; tg-status points at it while some failed", async () => {
    // an allowed account's customer sent three photos; no bucket in this test: their rows end up skipped
    await connect();
    await tg.setOwner(OWNER.id, "allowed", "test");
    for (const [i, name] of ["a", "b", "c"].entries()) {
      const u = businessMessage((updateId += 1), { message_id: 100 + i, at: AT, extra: { photo: tgPhoto(name) } });
      await tg.insertTgInbox(u.update_id, tgJson(u));
    }
    expect(await new TelegramInbound(db, { now: () => new Date("2026-10-10T06:00:30Z"), log: () => {} }).runOnce()).toMatchObject({ messages: 3 });
    // as the worker leaves them after a long outage (failed), or a file over 20 MB (too_large)
    await db.exec(
      `UPDATE crm_tg_media SET status = CASE file_unique_id WHEN 'test-uniq-c' THEN 'too_large' ELSE 'failed' END, attempts = 5,
              next_attempt_at = now() + interval '1 hour', last_error = 'NETWORK'`,
    );
    expect(await cmd("tg-status")).toBe(0);
    expect(out.find((l) => l.startsWith("[Telegram 첨부]"))).toBe("[Telegram 첨부] 받을 것 0 · 저장 0 · 20MB 넘음 1 · 실패 2 · 건너뜀 0 — 실패한 첨부 다시 받기: sudo g9crm tg media-retry");
    out.length = 0;
    expect(await cmd("tg-status", { brief: true })).toBe(0);
    expect(out.at(-1)).toBe("첨부 받을 것 0 · 실패 2 · 20MB 넘음 1 — 실패한 첨부 다시 받기: sudo g9crm tg media-retry");

    out.length = 0;
    expect(await cmd("tg-media-retry")).toBe(0);
    expect(out).toEqual(["받지 못한 첨부 2건을 다시 받을 차례로 돌렸습니다 — 작업(tg-worker)이 곧 다시 받습니다(확인: sudo g9crm tg status)"]);
    const { rows } = await db.query<{ u: string; status: string; attempts: number; due: boolean; last_error: string | null }>(
      "SELECT file_unique_id AS u, status, attempts, next_attempt_at <= now() AS due, last_error FROM crm_tg_media ORDER BY file_unique_id",
    );
    expect(rows).toEqual([
      { u: "test-uniq-a", status: "pending", attempts: 0, due: true, last_error: null },
      { u: "test-uniq-b", status: "pending", attempts: 0, due: true, last_error: null },
      { u: "test-uniq-c", status: "too_large", attempts: 5, due: false, last_error: "NETWORK" },
    ]);
    out.length = 0;
    expect(await cmd("tg-media-retry")).toBe(0);
    expect(out).toEqual(["다시 받을 첨부가 없습니다(실패 0)"]);
  });
});

// ------------------------------------------------------------------ tg-allow / tg-deny next to the worker (live PostgreSQL)

/*
 * The command and the worker on separate connections of a real server (node-postgres, READ COMMITTED - as the two
 * processes on the VM): the worker's hold, and its sweep right after the hold (TelegramInbound.settle), land in the
 * middle of the command. PGlite has a single connection, so this needs PostgreSQL: a scratch cluster on a free loopback
 * port, removed afterwards. Skipped without the server binaries (CRM_TEST_PG_BIN, default /usr/lib/postgresql/16/bin)
 * or pgvector; as root the cluster runs as the postgres user (initdb refuses root).
 */
const PG_BIN = process.env.CRM_TEST_PG_BIN ?? "/usr/lib/postgresql/16/bin";
const asRoot = userInfo().uid === 0;

function postgresIds(): { uid: number; gid: number } | null {
  try {
    const uid = Number(execFileSync("id", ["-u", "postgres"], { encoding: "utf8" }).trim());
    const gid = Number(execFileSync("id", ["-g", "postgres"], { encoding: "utf8" }).trim());
    return Number.isInteger(uid) && Number.isInteger(gid) ? { uid, gid } : null;
  } catch {
    return null;
  }
}

function pgvectorInstalled(): boolean {
  try {
    const share = execFileSync(join(PG_BIN, "pg_config"), ["--sharedir"], { encoding: "utf8" }).trim();
    return existsSync(join(share, "extension", "vector.control"));
  } catch {
    return false;
  }
}

const pgIds = asRoot ? postgresIds() : null;
const pgWhy = !existsSync(join(PG_BIN, "initdb"))
  ? `no PostgreSQL server binaries in ${PG_BIN}`
  : !pgvectorInstalled()
    ? "pgvector is not installed"
    : asRoot && !pgIds
      ? "running as root without a postgres user"
      : null;

/** A server command, as the postgres user when this runs as root. */
function pgRun(cmd: string, args: string[]): void {
  const bin = join(PG_BIN, cmd);
  if (asRoot) execFileSync("runuser", ["-u", "postgres", "--", bin, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  else execFileSync(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
}

/** Whether the postgres user can write into `dir`. */
function pgReachable(dir: string): boolean {
  try {
    execFileSync("runuser", ["-u", "postgres", "--", "test", "-w", dir], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

describe.skipIf(pgWhy !== null)(`crm tg-allow / tg-deny next to the worker on a live PostgreSQL (${pgWhy ?? PG_BIN})`, () => {
  let dir = "";
  let data = "";
  let started = false;
  let cliDb: Db | null = null;
  let workerDb: Db | null = null;

  beforeAll(async () => {
    dir = mkdtempSync(join(process.env.CRM_TEST_PG_DIR ?? tmpdir(), "crm-tg-pg-"));
    if (pgIds) {
      chownSync(dir, pgIds.uid, pgIds.gid);
      if (!pgReachable(dir)) {
        // a parent the postgres user cannot enter (a 0700 home or session folder): use /tmp
        rmSync(dir, { recursive: true, force: true });
        dir = mkdtempSync("/tmp/crm-tg-pg-");
        chownSync(dir, pgIds.uid, pgIds.gid);
      }
    }
    data = join(dir, "data");
    pgRun("initdb", ["-D", data, "-U", "crm_test", "--auth=trust", "-E", "UTF8", "--no-locale", "--no-sync"]);
    const port = await freePort();
    pgRun("pg_ctl", ["-D", data, "-l", join(dir, "server.log"), "-w", "-t", "60", "-o", `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, "start"]);
    started = true;
    const admin = pgDb(`postgresql://crm_test@127.0.0.1:${port}/postgres`, { max: 1 });
    await admin.query("CREATE DATABASE crm");
    await admin.close();
    // the command's pool and the worker's: separate connections, like the two processes
    cliDb = pgDb(`postgresql://crm_test@127.0.0.1:${port}/crm`, { max: 2 });
    workerDb = pgDb(`postgresql://crm_test@127.0.0.1:${port}/crm`, { max: 2 });
    await migrate(workerDb);
  }, 120_000);

  afterAll(async () => {
    await cliDb?.close();
    await workerDb?.close();
    if (started) pgRun("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  const worker = () => new TelegramRepository(workerDb!);
  let updateId = 9000;
  /** The worker's side: a business message the webhook stored, held because the worker's gate read "pending". */
  const holdOne = async (connection: string) => {
    const u = businessMessage((updateId += 1), { message_id: updateId, at: AT, text: `held ${updateId}`, connection });
    const { id } = await worker().insertTgInbox(u.update_id, tgJson(u));
    await worker().holdTgInbox(id!, connection);
  };
  const count = async (where: string) => (await workerDb!.query<{ n: number }>(`SELECT count(*)::int AS n FROM crm_tg_inbox ${where}`)).rows[0]!.n;
  /** No decision, one connection of the account, one row held for it before the command. */
  const fresh = async (o: TgConnectionOpts) => {
    await workerDb!.exec("TRUNCATE crm_tg_inbox, crm_tg_connections, crm_tg_owners RESTART IDENTITY");
    await worker().upsertConnection(tgConnectionInput(TgBusinessConnection.parse(businessConnectionObject(o))));
    await holdOne(o.id ?? CONNECTION_ID);
    out.length = 0;
  };

  type Step = "setOwner" | "releaseHeldForOwner" | "deleteHeldForOwner";
  /**
   * The command on its own pool; once, right after its call of `step` returned, the worker (whose gate read "pending"
   * before the decision) holds one more row on its own connection - and with `sweep` runs its sweep right after the
   * hold, as TelegramInbound.settle does. Returns the exit code and what that sweep did.
   */
  async function interleaved(command: "tg-allow" | "tg-deny", user: number, step: Step, connection: string, sweep: boolean) {
    const proto = TelegramRepository.prototype as unknown as Record<Step, (...args: unknown[]) => Promise<unknown>>;
    const original = proto[step];
    const seen = { fired: false, swept: null as { released: number; deleted: number } | null };
    proto[step] = async function (this: TelegramRepository, ...args: unknown[]) {
      const r = await original.apply(this, args);
      if (!seen.fired) {
        seen.fired = true;
        await holdOne(connection);
        if (sweep) seen.swept = await worker().sweepHeld();
      }
      return r;
    };
    try {
      const code = await tgCommand(command, { user: String(user) }, {}, {
        openDb: async () => ({ query: (s, p) => cliDb!.query(s, p), exec: (s) => cliDb!.exec(s), transaction: (fn) => cliDb!.transaction(fn), close: async () => {} }),
        out: (l) => out.push(l),
        err: (l) => out.push(l),
      });
      return { code, ...seen };
    } finally {
      proto[step] = original;
    }
  }

  it("tg-allow --user commits the decision before the release: a row the worker held a moment before is released and counted, one it holds after the release is released by its own sweep - none stays held", async () => {
    const cases = [
      // the hold lands after the decision, the worker's sweep later: the command's release takes it (and counts it)
      { step: "setOwner", sweep: false, counted: 2, swept: null },
      // the hold and the worker's sweep both land before the release: the sweep sees the decision and releases all
      { step: "setOwner", sweep: true, counted: 0, swept: { released: 2, deleted: 0 } },
      // the hold lands after the release: the sweep right after it sees the decision (inside one transaction it did
      // not - the row stayed held until the next pass)
      { step: "releaseHeldForOwner", sweep: true, counted: 1, swept: { released: 1, deleted: 0 } },
    ] as const;
    const seen: unknown[] = [];
    for (const c of cases) {
      await fresh({});
      const r = await interleaved("tg-allow", OWNER.id, c.step, CONNECTION_ID, c.sweep);
      const owner = await worker().ownerStatus(OWNER.id);
      seen.push({ ...c, ...r, line: out[0], owner, held: await count("WHERE held_connection IS NOT NULL"), queued: await count("WHERE held_connection IS NULL AND processed_at IS NULL") });
    }
    // every case: allowed, both rows back in line for the next pass, none held
    expect(seen).toEqual(
      cases.map((c) => ({
        ...c, code: 0, fired: true, owner: "allowed", held: 0, queued: 2,
        line: `허용했습니다: @g9_motors_test (G9 Motors Test) · 사용자 ID ${OWNER.id} — 보류했던 업데이트 ${c.counted}건을 작업(tg-worker)이 곧 처리합니다`,
      })),
    );
  });

  it("tg-deny --user likewise: the rows held before and a moment before are deleted and counted, one held after the deletion is deleted by the worker's sweep - no body of the denied account stays", async () => {
    const cases = [
      { step: "setOwner", sweep: false, counted: 2, swept: null },
      { step: "setOwner", sweep: true, counted: 0, swept: { released: 0, deleted: 2 } },
      { step: "deleteHeldForOwner", sweep: true, counted: 1, swept: { released: 0, deleted: 1 } },
    ] as const;
    const seen: unknown[] = [];
    for (const c of cases) {
      await fresh({ id: OTHER_CONNECTION_ID, owner: STRANGER });
      const r = await interleaved("tg-deny", STRANGER.id, c.step, OTHER_CONNECTION_ID, c.sweep);
      const owner = await worker().ownerStatus(STRANGER.id);
      seen.push({ ...c, ...r, line: out[0], owner, rows: await count("") });
    }
    // every case: denied, no row (no body) of the account left
    expect(seen).toEqual(
      cases.map((c) => ({
        ...c, code: 0, fired: true, owner: "denied", rows: 0,
        line: `거부했습니다: @other_shop_test (Other Shop Test) · 사용자 ID ${STRANGER.id} — 보류했던 업데이트 ${c.counted}건을 지웠고, 앞으로 이 계정의 대화는 본문 없이 끝냅니다`,
      })),
    );
  });
});
