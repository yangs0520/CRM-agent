/**
 * The GramJS adapter of the company Telegram account (telegram/user/gramjs.ts, kit 0.10.0) without any network: GramJS
 * loads under the build's module setup (Node's own ESM loader on the CommonJS package, as dist/ runs it); a
 * StringSession round trip offline; the client's settings (device, retries, FLOOD_WAIT to the caller, a logger that
 * writes nothing); one client per process; and the adapter over a fake client - each method's request and the mapping
 * of answers and errors - with only the allowed requests made, here and in the source. Synthetic data only.
 */
import { execFileSync } from "node:child_process";
import fs, { existsSync, readdirSync, readFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Api, errors, helpers, sessions, TelegramClient } from "telegram";
import type { TelegramClientParams } from "telegram/client/telegramBaseClient.js";
import { _handleUpdate } from "telegram/client/updates.js";
import { AuthKey } from "telegram/crypto/AuthKey.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stableLong, TgUserError, tgUserErrorKind } from "../src/telegram/user/api.js";
import { tgUserCommand } from "../src/telegram/user/cli.js";
import { TG_SESSION_RE, tgUserSessionFromEnv } from "../src/telegram/user/config.js";
import {
  abandonGramJsClient,
  GramJsTgUserApi,
  GramJsTgUserLogin,
  gramJsClient,
  openGramJsTgUserApi,
  openGramJsTgUserLogin,
  sentMessageId,
  TG_USER_CLOSE_TIMEOUT_MS,
  TG_USER_CONNECT_TIMEOUT_MS,
  TG_USER_DEVICE,
  TG_USER_REQUESTS,
  TG_USER_SEND_TIMEOUT_MS,
  TG_USER_TIMEOUT_MS,
  tgUserClientParams,
  tgUserClientsOpen,
  tgUserErrorOf,
  TgUserSession,
  tgUserSession,
  type GramJsClientLike,
} from "../src/telegram/user/gramjs.js";
import { KIT_VERSION } from "../src/version.js";
import { Secret } from "../src/whatsapp/config.js";

const AGENT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API_HASH = "0123456789abcdef0123456789abcdef";
const CREDS = { apiId: 123456, apiHash: new Secret(API_HASH) };
const big = (v: string | number) => helpers.returnBigInt(v);
/** The 2048-bit prime Telegram's 2-step verification uses (published in the MTProto documentation; g = 3). */
const SRP_PRIME = Buffer.from(
  "c71caeb9c6b1c9048e6c522f70f13f73980d40238e3e21c14934d037563d930f48198a0aa7c14058229493d22530f4dbfa336f6e0ac925139543aed44cce7c37" +
    "20fd51f69458705ac68cd4fe6b6b13abdc9746512969328454f18faf8c595f642477fe96bb2a941d5bcd1d4ac8cc49880708fa9b378e3c4f3a9060bee67cf9a4" +
    "a4a695811051907e162753b56b0f6b410dba74d8a84b2a14b3144e0ef1284754fd17ed950d5965b4b9dd46582db1178d169c6bc465b0d6ff9ca3928fef5b9a" +
    "e4e418fc15e83ebea0f87fa9ff5eed70050ded2849f47bf959d956850ce929851f0d8115f635b105ee2e4e15d04b2454bf6f4fadf034b10403119cd8e3b92fcc5b",
  "hex",
);

/** A synthetic StringSession: data centre 2 at a documentation address, a 256-byte key of sevens. */
async function syntheticSession(): Promise<string> {
  const s = new sessions.StringSession("");
  s.setDC(2, "192.0.2.10", 443);
  const key = new AuthKey();
  await key.setKey(Buffer.alloc(256, 7));
  s.setAuthKey(key);
  return s.save();
}

const user = (id: string, over: Partial<ConstructorParameters<typeof Api.User>[0]> = {}) =>
  new Api.User({ id: big(id), accessHash: big(`-1234567890${id.slice(-3)}`), firstName: `First${id.slice(-2)}`, lastName: "Test", ...over });

type Handler = (req: Api.AnyRequest) => unknown;

/** A client that records each request's class and answers from `handlers` (or throws what they throw). No network. */
class FakeClient implements GramJsClientLike {
  connected: boolean | undefined = false;
  connecting = false;
  connects = 0;
  destroyed = 0;
  requests: Api.AnyRequest[] = [];
  connectResult = true;
  constructor(readonly handlers: Record<string, Handler> = {}) {}
  async connect(): Promise<boolean> {
    this.connects += 1;
    this.connected = this.connectResult;
    return this.connectResult;
  }
  async invoke(req: Api.AnyRequest): Promise<unknown> {
    this.requests.push(req);
    const h = this.handlers[req.className];
    if (!h) throw new Error(`unexpected ${req.className}`);
    return h(req);
  }
  async destroy(): Promise<void> {
    this.destroyed += 1;
    this.connected = false;
  }
  classes(): string[] {
    return this.requests.map((r) => r.className);
  }
}

let opened: Array<{ close(): Promise<void> }> = [];
const keep = <T extends { close(): Promise<void> }>(x: T): T => (opened.push(x), x);
beforeEach(() => {
  opened = [];
});
afterEach(async () => {
  for (const x of opened) await x.close();
  expect(tgUserClientsOpen()).toBe(0);
});

describe("GramJS under the build's module setup", () => {
  it("Node's ESM loader finds every name gramjs.ts imports from the CommonJS package (as dist/ runs it)", () => {
    const src = readFileSync(join(AGENT, "src/telegram/user/gramjs.ts"), "utf8");
    const wanted = [...src.matchAll(/^import (?!type )\{([^}]+)\} from "(telegram[^"]*)";$/gmu)].map((m) => ({
      from: m[2]!,
      names: m[1]!.split(",").map((s) => s.trim().split(/\s+as\s+/u)[0]!).filter(Boolean),
    }));
    expect(wanted.map((w) => w.from)).toEqual(["telegram", "telegram/extensions/Logger.js"]);
    expect(wanted[0]!.names.sort()).toEqual(["Api", "Logger", "TelegramClient", "errors", "helpers", "password", "sessions"]);
    const script = `
      const wanted = ${JSON.stringify(wanted)};
      const missing = [];
      for (const w of wanted) { const m = await import(w.from); for (const n of w.names) if (m[n] === undefined) missing.push(w.from + " " + n); }
      const { TelegramClient, sessions, Api } = await import("telegram");
      console.log(JSON.stringify({ missing, client: typeof TelegramClient, session: new sessions.StringSession("").save(), send: new Api.messages.SendMessage({ message: "x" }).className }));`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: AGENT, encoding: "utf8", timeout: 60_000 });
    expect(JSON.parse(out)).toEqual({ missing: [], client: "function", session: "", send: "messages.SendMessage" });
  });

  it("is pinned exactly, and only gramjs.ts loads it", () => {
    const pkg = JSON.parse(readFileSync(join(AGENT, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies.telegram).toBe("2.26.22");
    const lock = JSON.parse(readFileSync(join(AGENT, "../../package-lock.json"), "utf8")) as { packages: Record<string, { version?: string; dependencies?: Record<string, string> }> };
    expect(lock.packages["node_modules/telegram"]?.version).toBe("2.26.22");
    expect(lock.packages["packages/agent"]?.dependencies?.telegram).toBe("2.26.22");
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
    const loaders = files(join(AGENT, "src")).filter((f) => /from "telegram(?:\/[^"]*)?"|import\("telegram/u.test(readFileSync(f, "utf8")));
    expect(loaders.map((f) => relative(AGENT, f))).toEqual(["src/telegram/user/gramjs.ts"]);
  });

  it("makes only the allowed MTProto requests (the source, every module)", () => {
    const src = readFileSync(join(AGENT, "src/telegram/user/gramjs.ts"), "utf8");
    const requests = new Set([...src.matchAll(/new Api\.([a-z]+)\.([A-Z][A-Za-z]+)\(/gu)].map((m) => `${m[1]}.${m[2]}`));
    expect([...requests].sort()).toEqual([...TG_USER_REQUESTS].sort());
    const constructors = new Set([...src.matchAll(/new Api\.([A-Z][A-Za-z]+)\(/gu)].map((m) => m[1]));
    expect([...constructors].sort()).toEqual(["CodeSettings", "InputPeerEmpty", "InputPeerUser", "InputUserSelf"]);
    // no GramJS convenience call (they make requests of their own: getEntity, iterDialogs, sendMessage …)
    expect(src).not.toMatch(/\.client\.(?!connected|connecting|connect\(|invoke\(|destroy\()/u);
    expect(src).not.toMatch(/\b(?:getEntity|getInputEntity|iterDialogs|getDialogs|getMessages|iterMessages|sendMessage|markAsRead|start)\(/u);
  });
});

describe("StringSession and the client's settings (offline)", () => {
  it("round-trips a session through its string; the variable check takes it", async () => {
    const saved = await syntheticSession();
    expect(saved.startsWith("1")).toBe(true);
    expect(TG_SESSION_RE.test(saved)).toBe(true);
    expect(tgUserSessionFromEnv({ TG_USER_SESSION: saved }).reveal()).toBe(saved);
    const back = new sessions.StringSession(saved);
    await back.load();
    expect([back.dcId, back.serverAddress, back.port]).toEqual([2, "192.0.2.10", 443]);
    expect(back.getAuthKey()?.getKey()).toEqual(Buffer.alloc(256, 7));
    expect(new sessions.StringSession("").save()).toBe("");
  });

  it("device G9 CRM (VM) · Linux · the kit version · ko, 3 connection retries, FLOOD_WAIT never slept on, a silent logger", async () => {
    expect(TG_USER_DEVICE).toEqual({ deviceModel: "G9 CRM (VM)", systemVersion: "Linux", appVersion: KIT_VERSION, langCode: "ko", systemLangCode: "ko" });
    const printed: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void printed.push(a.map(String).join(" "))));
    try {
      const client = new TelegramClient(new sessions.StringSession(""), CREDS.apiId, API_HASH, tgUserClientParams());
      expect(client._initRequest).toMatchObject({ deviceModel: "G9 CRM (VM)", systemVersion: "Linux", appVersion: KIT_VERSION, langCode: "ko", systemLangCode: "ko", apiId: 123456 });
      expect(client._connectionRetries).toBe(3);
      expect(client.floodSleepThreshold).toBe(0);
      // the check of replayed server messages: GramJS 2.26.22 reads `securityChecks` (its default sets another key)
      expect(tgUserClientParams().securityChecks).toBe(true);
      expect(client._securityChecks).toBe(true);
      expect(new TelegramClient(new sessions.StringSession(""), CREDS.apiId, API_HASH, { ...tgUserClientParams(), securityChecks: undefined })._securityChecks).toBe(false);
      expect(client.session).toBeInstanceOf(sessions.StringSession);
      for (const level of ["error", "warn", "info", "debug"] as const) expect(client._log.canSend(level as never)).toBe(false);
      // even a level that slips through writes nothing
      client._log.log("error" as never, "would-print", "");
      await client.destroy();
      // the adapter's own client: no file, no line
      const before = readdirSync(process.cwd()).sort();
      const api = keep(openGramJsTgUserApi(CREDS, new Secret(await syntheticSession())));
      await api.close();
      expect(readdirSync(process.cwd()).sort()).toEqual(before);
    } finally {
      for (const s of spies) s.mockRestore();
    }
    expect(printed).toEqual([]);
  });

  it("refuses a session string GramJS cannot read, without showing it", () => {
    let e: unknown;
    try {
      openGramJsTgUserApi(CREDS, new Secret(`2${"A".repeat(300)}-not-real`));
    } catch (err) {
      e = err;
    }
    expect((e as Error).message).toBe("TG_USER_SESSION is not a session string GramJS can read (sudo g9crm cred set tg-user)");
    expect(tgUserClientsOpen()).toBe(0);
  });

  it("opens one client per process: a second one waits until the first is closed", async () => {
    const first = keep(new GramJsTgUserApi(new FakeClient()));
    expect(tgUserClientsOpen()).toBe(1);
    expect(() => new GramJsTgUserApi(new FakeClient())).toThrow(/only one Telegram account client per process/);
    expect(() => openGramJsTgUserApi(CREDS, new Secret(`1${"A".repeat(300)}`))).toThrow(/only one/);
    expect(() => openGramJsTgUserLogin({ ...CREDS, phone: "+821000000001" })).toThrow(/only one/);
    await first.close();
    await first.close();
    expect(tgUserClientsOpen()).toBe(0);
    const login = keep(openGramJsTgUserLogin({ ...CREDS, phone: "+821000000001" }));
    expect(tgUserClientsOpen()).toBe(1);
    await login.close();
    await expect(first.me()).rejects.toThrow(/closed/);
  });
});

describe("the adapter over a fake client", () => {
  it("me · contacts · resolveUser · sendText · logout: the requests, their values and the mapped answers", async () => {
    const me = user("7000000001", { self: true, firstName: "G9 Test", lastName: undefined, username: "g9_motors_test", phone: "821000000001" });
    const client = new FakeClient({
      "users.GetUsers": () => [me],
      "contacts.GetContacts": () =>
        new Api.contacts.Contacts({
          contacts: ["7000000201", "7000000202", "7000000203", "7000000204", "7000000205", "7000000206", "7000000207"].map((id, i) => new Api.Contact({ userId: big(id), mutual: i === 0 })),
          savedCount: 0,
          users: [
            user("7000000201", { phone: "77000000001", username: "kz_test_buyer" }),
            user("7000000202", { phone: undefined, usernames: [new Api.Username({ username: "old_name", active: false }), new Api.Username({ username: "ae_example_trading", active: true })] }),
            user("7000000203", { bot: true }),
            user("7000000204", { deleted: true }),
            user("7000000205", { min: true }),
            user("7000000206", { firstName: "Name\u0007", lastName: "x".repeat(200), phone: "+82" }),
            me,
          ],
        }),
      "messages.GetDialogs": () => new Api.messages.DialogsSlice({ count: 1, dialogs: [], messages: [], chats: [], users: [user("7000000301")] }),
      "messages.SendMessage": (req) => {
        const r = req as Api.messages.SendMessage;
        return r.message === "short" ? new Api.UpdateShortSentMessage({ out: true, id: 555, pts: 1, ptsCount: 1, date: 0 }) : new Api.Updates({
          updates: [new Api.UpdateMessageID({ id: 556, randomId: r.randomId! })], users: [], chats: [], date: 0, seq: 0,
        });
      },
      "auth.LogOut": () => new Api.auth.LoggedOut({}),
    });
    const api = keep(new GramJsTgUserApi(client));
    expect(await api.me()).toEqual({ user_id: "7000000001", first_name: "G9 Test", last_name: null, username: "g9_motors_test", phone_last4: "0001" });
    expect(client.connects).toBe(1);
    expect(await api.contacts()).toEqual([
      { user_id: "7000000201", access_hash: "-1234567890201", phone_e164: "77000000001", first_name: "First01", last_name: "Test", username: "kz_test_buyer", mutual: true },
      { user_id: "7000000202", access_hash: "-1234567890202", phone_e164: null, first_name: "First02", last_name: "Test", username: "ae_example_trading", mutual: false },
      { user_id: "7000000206", access_hash: "-1234567890206", phone_e164: null, first_name: "Name", last_name: "x".repeat(128), username: null, mutual: false },
    ]);
    // cached from the contacts: no GetDialogs; then once for one it has not seen; null for one nowhere
    expect(await api.resolveUser("7000000201")).toBe("-1234567890201");
    expect(await api.resolveUser("7000000301")).toBe("-1234567890301");
    expect(await api.resolveUser("7000000399")).toBeNull();
    const randomId = stableLong("d-1");
    expect(await api.sendText("7000000201", "-1234567890201", "short", { randomId })).toBe("555");
    const body = "Hello — 안녕하세요 *not markdown* <b>not html</b>\n2 lines";
    expect(await api.sendText("7000000201", "-1234567890201", body, { randomId })).toBe("556");
    await api.logout();
    expect(client.classes()).toEqual(["users.GetUsers", "contacts.GetContacts", "messages.GetDialogs", "messages.GetDialogs", "messages.SendMessage", "messages.SendMessage", "auth.LogOut"]);
    expect(client.classes().every((c) => TG_USER_REQUESTS.slice(0, 5).includes(c))).toBe(true);
    const send = client.requests[5] as Api.messages.SendMessage;
    expect(send.peer).toBeInstanceOf(Api.InputPeerUser);
    const peer = send.peer as Api.InputPeerUser;
    expect([peer.userId.toString(), peer.accessHash.toString()]).toEqual(["7000000201", "-1234567890201"]);
    // the text exactly, no entities, no parse mode
    expect(send.message).toBe(body);
    expect(send.entities).toBeUndefined();
    expect(send.randomId!.toString()).toBe(randomId);
    const dialogs = client.requests[2] as Api.messages.GetDialogs;
    expect(dialogs.limit).toBe(200);
    expect(dialogs.offsetPeer).toBeInstanceOf(Api.InputPeerEmpty);
    // refused before any request
    for (const [u, h, t] of [["0", "-1", "x"], ["7000000201", "hash", "x"], ["7000000201", "-1", "  "], ["7000000201", "-1", "x".repeat(4097)]]) {
      await expect(api.sendText(u!, h!, t!)).rejects.toMatchObject({ kind: "INPUT" });
    }
    expect(client.requests).toHaveLength(7);
  });

  it("recentDialogs (kit 0.12.11): the same GetDialogs request - each private chat with a person and its last message's id, time and direction, whether the person is a contact; never a name or a text; resolveUser's cache filled", async () => {
    const peer = (id: string) => new Api.PeerUser({ userId: big(id) });
    const dialog = (id: string, top: number) =>
      new Api.Dialog({ peer: peer(id), topMessage: top, readInboxMaxId: 0, readOutboxMaxId: 0, unreadCount: 0, unreadMentionsCount: 0, unreadReactionsCount: 0, notifySettings: new Api.PeerNotifySettings({}) });
    const msg = (id: string, n: number, date: number, out = false) => new Api.Message({ id: n, peerId: peer(id), date, message: `Synthetic secret text ${n}`, out });
    const D1 = 1_792_800_000; // 2026-10-24T02:40:00Z
    const client = new FakeClient({
      "messages.GetDialogs": () =>
        new Api.messages.Dialogs({
          dialogs: [
            dialog("7000000401", 11), // a stranger wrote last
            dialog("7000000402", 12), // the account answered last
            dialog("7000000403", 13), // a saved contact wrote last
            dialog("7000000404", 14), // a bot
            dialog("777000", 15), // Telegram's service account
            dialog("7000000001", 16), // the account's Saved Messages
            dialog("7000000405", 17), // a deleted account
            dialog("7000000406", 18), // the last message is a service message ("joined Telegram")
            dialog("7000000407", 99), // its top message is not in the answer
            new Api.Dialog({ peer: new Api.PeerChat({ chatId: big("5000") }), topMessage: 20, readInboxMaxId: 0, readOutboxMaxId: 0, unreadCount: 0, unreadMentionsCount: 0, unreadReactionsCount: 0, notifySettings: new Api.PeerNotifySettings({}) }),
          ],
          messages: [
            msg("7000000401", 11, D1), msg("7000000402", 12, D1 + 60, true), msg("7000000403", 13, D1 + 120), msg("7000000404", 14, D1), msg("777000", 15, D1), msg("7000000001", 16, D1),
            msg("7000000405", 17, D1), new Api.MessageService({ id: 18, peerId: peer("7000000406"), date: D1, action: new Api.MessageActionContactSignUp() }),
          ],
          chats: [],
          users: [
            user("7000000401"), user("7000000402"), user("7000000403", { contact: true }), user("7000000404", { bot: true }), user("777000", { verified: true }),
            user("7000000001", { self: true }), user("7000000405", { deleted: true }), user("7000000406"), user("7000000407"),
          ],
        }),
    });
    const api = keep(new GramJsTgUserApi(client));
    const at = (t: number) => new Date(t * 1000).toISOString();
    const dialogs = await api.recentDialogs();
    expect(dialogs).toEqual([
      { user_id: "7000000401", contact: false, message_id: "11", at: at(D1), incoming: true },
      { user_id: "7000000402", contact: false, message_id: "12", at: at(D1 + 60), incoming: false },
      { user_id: "7000000403", contact: true, message_id: "13", at: at(D1 + 120), incoming: true },
    ]);
    expect(JSON.stringify(dialogs)).not.toMatch(/Synthetic|First|Test/u);
    const req = client.requests[0] as Api.messages.GetDialogs;
    expect([req.className, req.limit]).toEqual(["messages.GetDialogs", 200]);
    expect(req.offsetPeer).toBeInstanceOf(Api.InputPeerEmpty);
    // the users of the answer are in resolveUser's cache: no second request
    expect(await api.resolveUser("7000000403")).toBe("-1234567890403");
    expect(client.classes()).toEqual(["messages.GetDialogs"]);
  });

  it("maps Telegram's errors to kinds - never a value of the request in the message", async () => {
    const thrown: unknown[] = [];
    const client = new FakeClient({
      "messages.SendMessage": (req) => {
        throw thrown.shift() ?? new Error(`unexpected ${req.className}`);
      },
    });
    const api = keep(new GramJsTgUserApi(client));
    const send = () => api.sendText("7000000201", "-1234567890101", "Synthetic secret body 0001", { randomId: "123" });
    const req = new Api.messages.SendMessage({ message: "Synthetic secret body 0001" });
    const cases: Array<[unknown, Partial<TgUserError>]> = [
      [new errors.FloodWaitError({ request: req, capture: 30 }), { kind: "FLOOD", seconds: 30, rpc: "FLOOD_WAIT" }],
      [new errors.RPCError("PEER_FLOOD", req, 400), { kind: "PEER_FLOOD", rpc: "PEER_FLOOD" }],
      [new errors.RPCError("USER_PRIVACY_RESTRICTED", req, 403), { kind: "PRIVACY", rpc: "USER_PRIVACY_RESTRICTED" }],
      [new errors.RPCError("USER_IS_BLOCKED", req, 400), { kind: "PRIVACY" }],
      [new errors.RPCError("INPUT_USER_DEACTIVATED", req, 400), { kind: "PRIVACY" }],
      [new errors.RPCError("AUTH_KEY_UNREGISTERED", req, 401), { kind: "AUTH", rpc: "AUTH_KEY_UNREGISTERED" }],
      [new errors.RPCError("SESSION_REVOKED", req, 401), { kind: "AUTH" }],
      [new errors.RPCError("USER_DEACTIVATED", req, 401), { kind: "AUTH" }],
      [new errors.RPCError("PEER_ID_INVALID", req, 400), { kind: "INPUT", rpc: "PEER_ID_INVALID" }],
      [new errors.RPCError("RANDOM_ID_DUPLICATE", req, 400), { kind: "INPUT", rpc: "RANDOM_ID_DUPLICATE" }],
      // as Telegram sends it: code 500 - by its name a refusal (the message is there), not an outage
      [new errors.RPCError("RANDOM_ID_DUPLICATE", req, 500), { kind: "INPUT", rpc: "RANDOM_ID_DUPLICATE" }],
      [new errors.RPCError("INTERNAL", req, 500), { kind: "NETWORK" }],
      [new errors.RPCError("SOME_NEW_OUTAGE", req, 500), { kind: "NETWORK", rpc: "SOME_NEW_OUTAGE" }],
      [Object.assign(new Error("connect ECONNREFUSED 149.154.167.50:80 Synthetic secret body 0001"), { code: "ECONNREFUSED" }), { kind: "NETWORK", message: "Telegram 에 닿지 못했습니다(보내기 · Error · ECONNREFUSED)" }],
    ];
    for (const [err, want] of cases) {
      thrown.push(err);
      const got = await send().catch((e: unknown) => e);
      expect(got, String(want.rpc ?? want.kind)).toBeInstanceOf(TgUserError);
      expect(got).toMatchObject(want);
      expect((got as Error).message).not.toMatch(/Synthetic secret|7000000201|-1234567890101|149\.154/u);
      expect(tgUserErrorOf(err, "보내기")).toMatchObject(want);
    }
    expect(sentMessageId(new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }), "1")).toBeNull();
  });

  it("no connection and no answer are NETWORK (GramJS would wait for a connection without end)", async () => {
    const down = new FakeClient();
    down.connectResult = false;
    const a = keep(new GramJsTgUserApi(down));
    await expect(a.me()).rejects.toMatchObject({ kind: "NETWORK", message: "Telegram 에 연결하지 못했습니다(계정 확인)" });
    await a.close();
    const silent = new FakeClient({ "users.GetUsers": () => new Promise(() => {}) });
    const b = keep(new GramJsTgUserApi(silent, { timeoutMs: 30 }));
    await expect(b.me()).rejects.toMatchObject({ kind: "NETWORK", message: "Telegram 응답 없음(계정 확인 · 0초)" });
    await b.close();
    expect(silent.destroyed).toBe(1);
  });

  it("while GramJS reconnects by itself a request waits for it - never a second connect(); once GramJS gave up, it connects again", async () => {
    const me = () => [user("7000000001", { self: true })];
    // GramJS's own reconnect finishes while the request waits
    const back = new FakeClient({ "users.GetUsers": me });
    back.connecting = true;
    setTimeout(() => ((back.connected = true), (back.connecting = false)), 40);
    const a = keep(new GramJsTgUserApi(back, { connectTimeoutMs: 2_000 }));
    expect((await a.me()).user_id).toBe("7000000001");
    expect(back.connects).toBe(0);
    await a.close();
    // still reconnecting at the limit: NETWORK, and no connect() of ours
    const stuck = new FakeClient({ "users.GetUsers": me });
    stuck.connecting = true;
    const b = keep(new GramJsTgUserApi(stuck, { connectTimeoutMs: 60 }));
    await expect(b.me()).rejects.toMatchObject({ kind: "NETWORK", message: "Telegram 에 다시 연결하는 중입니다(계정 확인)" });
    expect([stuck.connects, stuck.requests.length]).toEqual([0, 0]);
    // GramJS gave up (idle, disconnected): the next request connects
    stuck.connecting = false;
    expect((await b.me()).user_id).toBe("7000000001");
    expect(stuck.connects).toBe(1);
  });

  it("the login: code sent (where), 2-step password with SRP computed offline, no sign-up, the session", async () => {
    const me = user("7000000001", { self: true, firstName: "G9 Test", username: "g9_motors_test", phone: "821000000001" });
    let signIns = 0;
    const g = 3n;
    const p = BigInt(`0x${SRP_PRIME.toString("hex")}`);
    const modpow = (b: bigint, e: bigint, m: bigint): bigint => {
      let r = 1n;
      for (let x = b % m, k = e; k > 0n; k >>= 1n, x = (x * x) % m) if (k & 1n) r = (r * x) % m;
      return r;
    };
    const B = Buffer.from(modpow(g, BigInt(`0x${"5a".repeat(255)}`), p).toString(16).padStart(512, "0"), "hex");
    const client = new FakeClient({
      "auth.SendCode": () => new Api.auth.SentCode({ type: new Api.auth.SentCodeTypeApp({ length: 5 }), phoneCodeHash: "test-code-hash-not-real" }),
      "auth.SignIn": (req) => {
        signIns += 1;
        expect(req).toMatchObject({ phoneNumber: "+821000000001", phoneCodeHash: "test-code-hash-not-real" });
        if (signIns === 1) throw new errors.RPCError("PHONE_CODE_INVALID", req, 400);
        if (signIns === 2) throw new errors.RPCError("SESSION_PASSWORD_NEEDED", req, 401);
        return new Api.auth.AuthorizationSignUpRequired({});
      },
      "account.GetPassword": () =>
        new Api.account.Password({
          hasPassword: true,
          currentAlgo: new Api.PasswordKdfAlgoSHA256SHA256PBKDF2HMACSHA512iter100000SHA256ModPow({ salt1: Buffer.alloc(8, 1), salt2: Buffer.alloc(16, 2), g: 3, p: SRP_PRIME }),
          srp_B: B,
          srpId: big("1234567890"),
          newAlgo: new Api.PasswordKdfAlgoUnknown(),
          newSecureAlgo: new Api.SecurePasswordKdfAlgoUnknown(),
          secureRandom: Buffer.alloc(32),
        }),
      "auth.CheckPassword": (req) => {
        const check = (req as Api.auth.CheckPassword).password as Api.InputCheckPasswordSRP;
        expect(check).toBeInstanceOf(Api.InputCheckPasswordSRP);
        expect([check.srpId.toString(), check.A.length, check.M1.length]).toEqual(["1234567890", 256, 32]);
        return new Api.auth.Authorization({ user: me });
      },
      "auth.LogOut": () => new Api.auth.LoggedOut({}),
    });
    const login = keep(new GramJsTgUserLogin(client, { save: () => "1synthetic-session-not-real" }, { ...CREDS, phone: "+821000000001" }));
    await expect(login.signIn("12345")).rejects.toThrow(/sendCode first/);
    expect(await login.sendCode()).toBe("app");
    await expect(login.signIn("11111")).rejects.toMatchObject({ kind: "INPUT", rpc: "PHONE_CODE_INVALID" });
    expect(await login.signIn("22222")).toBe("password");
    expect(await login.checkPassword("synthetic-password-not-real")).toMatchObject({ user_id: "7000000001", username: "g9_motors_test" });
    await expect(login.signIn("33333")).rejects.toMatchObject({ kind: "INPUT", rpc: "SIGN_UP_REQUIRED" });
    expect(login.session()).toBe("1synthetic-session-not-real");
    await login.logout();
    const sendCode = client.requests[0] as Api.auth.SendCode;
    expect(sendCode).toMatchObject({ phoneNumber: "+821000000001", apiId: 123456, apiHash: API_HASH });
    expect(new Set(client.classes())).toEqual(new Set(["auth.SendCode", "auth.SignIn", "account.GetPassword", "auth.CheckPassword", "auth.LogOut"]));
    // a password algorithm GramJS does not know: refused, nothing sent
    const odd = new FakeClient({
      "account.GetPassword": () => new Api.account.Password({ hasPassword: true, currentAlgo: new Api.PasswordKdfAlgoUnknown(), newAlgo: new Api.PasswordKdfAlgoUnknown(), newSecureAlgo: new Api.SecurePasswordKdfAlgoUnknown(), secureRandom: Buffer.alloc(32) }),
    });
    await login.close();
    const l2 = keep(new GramJsTgUserLogin(odd, { save: () => "" }, { ...CREDS, phone: "+821000000001" }));
    await expect(l2.checkPassword("x")).rejects.toMatchObject({ kind: "INPUT", rpc: "PASSWORD_ALGO_UNSUPPORTED" });
    expect(odd.classes()).toEqual(["account.GetPassword"]);
    expect(() => l2.session()).toThrow(TgUserError);
    const email = new FakeClient({ "auth.SendCode": () => new Api.auth.SentCode({ type: new Api.auth.SentCodeTypeSetUpEmailRequired({}), phoneCodeHash: "x" }) });
    await l2.close();
    const l3 = keep(new GramJsTgUserLogin(email, { save: () => "" }, { ...CREDS, phone: "+821000000001" }));
    await expect(l3.sendCode()).rejects.toMatchObject({ rpc: "EMAIL_SETUP_REQUIRED" });
  });
});

// ------------------------------------------------------------------ kit 0.10.0 review: GramJS's queue, entities, limits

/** Poll until `ok()` (at most `ms`). */
async function until(ok: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/**
 * A network for GramJS's own MTProtoSender without any socket: a Connection class whose connect() succeeds (after a
 * macrotask, as a socket would), whose send() records what went out and whose recv() never brings an answer.
 */
function fakeNetwork() {
  const net = { opened: 0, sent: 0 };
  class FakeConnection {
    _ip: string;
    _port: number;
    _dcId: number;
    _log: unknown;
    _proxy: unknown;
    _testServers: unknown;
    _connected = false;
    #wake: (() => void) | null = null;
    constructor(o: { ip: string; port: number; dcId: number; loggers: unknown; proxy?: unknown; testServers?: unknown }) {
      this._ip = o.ip;
      this._port = o.port;
      this._dcId = o.dcId;
      this._log = o.loggers;
      this._proxy = o.proxy;
      this._testServers = o.testServers;
    }
    isConnected(): boolean {
      return this._connected;
    }
    async connect(): Promise<void> {
      await new Promise((r) => setImmediate(r));
      net.opened += 1;
      this._connected = true;
    }
    async disconnect(): Promise<void> {
      this._connected = false;
      this.#wake?.();
    }
    async send(): Promise<void> {
      if (!this._connected) throw new Error("closed");
      net.sent += 1;
    }
    async recv(): Promise<Buffer> {
      await new Promise<void>((r) => (this.#wake = r));
      throw new Error("closed");
    }
    toString(): string {
      return "fake";
    }
  }
  return { net, FakeConnection };
}

/** What the test reads inside GramJS's MTProtoSender (none of it is in GramJS's typings). */
interface SenderView {
  _sendQueue: { _queue: unknown[]; _pendingStates: unknown[] };
  _pendingState: { values(): unknown[] };
  _securityChecks: boolean;
  _state: { securityChecks: boolean };
  _reconnect(): Promise<void>;
  reconnect(): void;
}

describe("a send without Telegram's answer abandons its client (kit 0.10.0 review)", () => {
  it("over fake clients: the client of a send that failed with NETWORK is destroyed at once and the next request opens a fresh one; Telegram's answers keep it", async () => {
    const made: FakeClient[] = [];
    let mode: "reset" | "silent" | "ok" | "duplicate" = "reset";
    const open = (): FakeClient => {
      const c = new FakeClient({
        "users.GetUsers": () => {
          throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
        },
        "messages.SendMessage": (req) => {
          if (mode === "reset") throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
          if (mode === "silent") return new Promise(() => {});
          if (mode === "duplicate") throw new errors.RPCError("RANDOM_ID_DUPLICATE", req, 500);
          return new Api.UpdateShortSentMessage({ out: true, id: 555, pts: 1, ptsCount: 1, date: 0 });
        },
      });
      made.push(c);
      return c;
    };
    const api = keep(new GramJsTgUserApi(open, { sendTimeoutMs: 50 }));
    const send = () => api.sendText("7000000201", "-1234567890201", "Synthetic body 0001", { randomId: stableLong("d-abandon") });
    expect(made).toHaveLength(1);
    // the connection broke after the request went out: abandoned before the sender hears of it
    await expect(send()).rejects.toMatchObject({ kind: "NETWORK", message: "Telegram 에 닿지 못했습니다(보내기 · Error · ECONNRESET)" });
    expect(made.map((c) => c.destroyed)).toEqual([1]);
    // no answer in time: the same, with a fresh client
    mode = "silent";
    await expect(send()).rejects.toMatchObject({ kind: "NETWORK", message: "Telegram 응답 없음(보내기 · 0초)" });
    expect(made.map((c) => c.destroyed)).toEqual([1, 1]);
    // the next request opens a fresh client; an abandoned one is never asked again
    mode = "ok";
    expect(await send()).toBe("555");
    expect(made.map((c) => [c.connects, c.destroyed, c.classes()])).toEqual([
      [1, 1, ["messages.SendMessage"]],
      [1, 1, ["messages.SendMessage"]],
      [1, 0, ["messages.SendMessage"]],
    ]);
    // Telegram's answers keep the client: RANDOM_ID_DUPLICATE (code 500) is a refusal, not an outage
    mode = "duplicate";
    await expect(send()).rejects.toMatchObject({ kind: "INPUT", rpc: "RANDOM_ID_DUPLICATE" });
    await expect(api.sendText("7000000201", "hash", "x")).rejects.toMatchObject({ kind: "INPUT" });
    // a NETWORK failure of another request leaves the client to GramJS's own reconnect
    await expect(api.me()).rejects.toMatchObject({ kind: "NETWORK" });
    expect(made).toHaveLength(3);
    expect(made[2]!.destroyed).toBe(0);
    await api.close();
    expect(made.map((c) => c.destroyed)).toEqual([1, 1, 1]);
    expect(tgUserErrorKind("RANDOM_ID_DUPLICATE", 500)).toBe("INPUT");
  });

  it("over GramJS's own sender (no network): a SendMessage left without its answer is dropped and the sender cannot connect again to send it - destroy() alone keeps it and sends it again on a reconnect", async () => {
    const session = await syntheticSession();
    /** A client connected over a fake network; the answer to InitConnection never comes, so it is let through by hand. */
    const connected = async () => {
      const { net, FakeConnection } = fakeNetwork();
      const c = new TelegramClient(tgUserSession(new Secret(session)), CREDS.apiId, API_HASH, { ...tgUserClientParams(), connection: FakeConnection as unknown as TelegramClientParams["connection"] });
      void c.connect().catch(() => {});
      await until(() => c.connected === true && net.sent === 1);
      c._connectedDeferred.resolve();
      return { c, net, sender: c._sender as unknown as SenderView };
    };
    const send = new Api.messages.SendMessage({ peer: new Api.InputPeerUser({ userId: big("7000000201"), accessHash: big("-1234567890201") }), message: "Synthetic body 0002", randomId: big(stableLong("d-gramjs")) });

    // what GramJS does without the adapter: destroy() keeps the request, and a reconnect under way sends it again
    const control = await connected();
    void control.c.invoke(send).catch(() => {});
    await until(() => control.net.sent === 2);
    await control.c.destroy();
    expect(control.sender._pendingState.values()).toHaveLength(2);
    void control.sender._reconnect.call(control.sender);
    await until(() => control.net.opened === 2 && control.net.sent >= 3);
    await abandonGramJsClient(control.c);

    // the adapter: the send times out, the client is abandoned at once
    const { c, net, sender } = await connected();
    expect([sender._securityChecks, sender._state.securityChecks]).toEqual([true, true]);
    let factoryCalls = 0;
    const api = keep(new GramJsTgUserApi(() => (factoryCalls++ ? new FakeClient() : gramJsClient(c)), { sendTimeoutMs: 200 }));
    await expect(api.sendText("7000000201", "-1234567890201", "Synthetic body 0002", { randomId: stableLong("d-gramjs") })).rejects.toMatchObject({ kind: "NETWORK" });
    // it went out once and its answer never came; GramJS held it - now nothing is left to send again
    expect(net.sent).toBe(2);
    expect(c._destroyed).toBe(true);
    expect(sender._sendQueue._queue.filter(Boolean)).toEqual([]);
    expect(sender._sendQueue._pendingStates).toEqual([]);
    expect(sender._pendingState.values()).toEqual([]);
    // an automatic reconnect - started before, or asked for after - can neither connect nor send
    sender.reconnect();
    await Promise.race([Object.getPrototypeOf(sender)._reconnect.call(sender), new Promise((r) => setTimeout(r, 2_000))]);
    await new Promise((r) => setTimeout(r, 50));
    expect([net.opened, net.sent]).toEqual([1, 2]);
    expect(c.connected).toBe(false);
    // the next request opens a fresh client (here a fake)
    expect(factoryCalls).toBe(1);
  });

  it("the session keeps no entities: the users of an answer and of an update are not stored (GramJS's StringSession adds a row each time, phone numbers too)", async () => {
    const users = Array.from({ length: 100 }, (_, i) => user(`70000003${String(i).padStart(2, "0")}`, { phone: `7700000${String(i).padStart(4, "0")}` }));
    const answer = new Api.contacts.Contacts({ contacts: [], savedCount: 0, users });
    const rows = (s: unknown) => (s as { _entities: Set<unknown> })._entities.size;
    // GramJS's own StringSession: 100 rows more with every contacts answer, without end
    const plain = new sessions.StringSession("");
    for (let k = 0; k < 3; k += 1) plain.processEntities(answer);
    expect(rows(plain)).toBe(300);
    // the session the adapter gives GramJS, through GramJS's own invoke (a stub sender answers) and update handling
    const client = new TelegramClient(tgUserSession(new Secret(await syntheticSession())), CREDS.apiId, API_HASH, tgUserClientParams());
    expect(client.session).toBeInstanceOf(TgUserSession);
    client._sender = { userDisconnected: false, addStateToQueue: (state: { resolve(v: unknown): void }) => state.resolve(answer) } as never;
    client._connectedDeferred.resolve();
    for (let k = 0; k < 3; k += 1) expect(await client.invoke(new Api.contacts.GetContacts({ hash: big(0) }))).toBe(answer);
    _handleUpdate(client, new Api.Updates({ updates: [], users, chats: [], date: 0, seq: 0 }) as never);
    expect(rows(client.session)).toBe(0);
    // nothing to look a peer up in - and the adapter never does: its requests carry their peers
    expect(() => client.session.getInputEntity("7000000300")).toThrow();
    expect(tgUserSession(null).save()).toBe("");
    client._sender = undefined;
    await client.destroy();
  });

  it("time limits: the wait for GramJS's reconnect and connecting share one; a call's total bounds the connection and the request; nothing goes to GramJS when no time is left", async () => {
    expect([TG_USER_CONNECT_TIMEOUT_MS, TG_USER_TIMEOUT_MS, TG_USER_SEND_TIMEOUT_MS, TG_USER_CLOSE_TIMEOUT_MS]).toEqual([30_000, 60_000, 20_000, 10_000]);
    // GramJS reconnects for 200 ms and gives up; our connect() then hangs: NETWORK at 300 ms in all, not 200 + 300
    const slow = new FakeClient({ "users.GetUsers": () => [user("7000000001", { self: true })] });
    slow.connecting = true;
    setTimeout(() => (slow.connecting = false), 200);
    slow.connect = () => new Promise<boolean>(() => {});
    const a = keep(new GramJsTgUserApi(slow, { connectTimeoutMs: 300 }));
    const t0 = Date.now();
    await expect(a.me()).rejects.toMatchObject({ kind: "NETWORK", message: "Telegram 응답 없음(계정 확인 · 연결 · 0초)" });
    expect(Date.now() - t0).toBeLessThan(450);
    await a.close();
    // a send's total (the sender's limit per delivery) cuts a longer request limit short
    const silent = new FakeClient({ "messages.SendMessage": () => new Promise(() => {}) });
    const b = keep(new GramJsTgUserApi(silent, { sendTimeoutMs: 60_000 }));
    const t1 = Date.now();
    await expect(b.sendText("7000000201", "-1234567890201", "x", { randomId: "1", timeoutMs: 100 })).rejects.toMatchObject({ kind: "NETWORK" });
    expect(Date.now() - t1).toBeLessThan(1_000);
    // no time left: refused before GramJS gets the request (connecting, or sending)
    await expect(b.sendText("7000000201", "-1234567890201", "x", { randomId: "1", timeoutMs: 0 })).rejects.toMatchObject({ kind: "NETWORK", message: "Telegram 요청 시간이 다 됐습니다(보내기 · 연결 전)" });
    silent.connected = true;
    await expect(b.sendText("7000000201", "-1234567890201", "x", { randomId: "1", timeoutMs: 0 })).rejects.toMatchObject({ kind: "NETWORK", message: "Telegram 요청 시간이 다 됐습니다(보내기)" });
    expect(silent.classes()).toEqual(["messages.SendMessage"]);
  });
});

describe("the session commands need no home, no database and no disk (g9crm runs them as their own user, HOME=/nonexistent)", () => {
  it("tg-user-login, tg-user-whoami and tg-user-logout over GramJS's own client: nothing written, HOME never asked for, no database - only Telegram's socket (refused here)", async () => {
    const home = `/nonexistent-crm-test-${process.pid}`;
    const env = { TG_USER_API_ID: "123456", TG_USER_API_HASH: API_HASH, TG_USER_SESSION: await syntheticSession(), TG_USER_PHONE: "+821000000001", HOME: home };
    const savedHome = process.env.HOME;
    const cwdBefore = readdirSync(process.cwd()).sort();
    const touched: string[] = [];
    const refuse = (name: string) => () => {
      touched.push(name);
      throw Object.assign(new Error(`${name} is not allowed here`), { code: "EACCES" });
    };
    // opening for writing, and every call that writes, creates or moves something
    const writes = /^[wa]|\+/u;
    const realOpenSync = fs.openSync;
    const realOpen = fs.promises.open;
    const spies = [
      ...(["writeFileSync", "appendFileSync", "mkdirSync", "mkdtempSync", "renameSync", "copyFileSync", "symlinkSync", "createWriteStream", "writeFile", "appendFile", "mkdir"] as const).map((name) =>
        vi.spyOn(fs, name).mockImplementation(refuse(name) as never),
      ),
      ...(["writeFile", "appendFile", "mkdir"] as const).map((name) => vi.spyOn(fs.promises, name).mockImplementation(refuse(`promises.${name}`) as never)),
      vi.spyOn(fs, "openSync").mockImplementation(((path: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) =>
        typeof flags === "string" && writes.test(flags) ? refuse("openSync")() : realOpenSync(path, flags, mode)) as never),
      vi.spyOn(fs.promises, "open").mockImplementation(((path: fs.PathLike, flags?: string | number, mode?: fs.Mode) =>
        typeof flags === "string" && writes.test(flags) ? refuse("promises.open")() : realOpen(path, flags, mode)) as never),
      vi.spyOn(os, "homedir").mockImplementation(() => (touched.push("homedir"), home)),
      // Telegram is never reached from a test: the socket is refused at once
      vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function (this: net.Socket) {
        process.nextTick(() => this.emit("error", Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })));
        return this;
      } as never),
    ];
    process.env.HOME = home;
    const out: string[] = [];
    const err: string[] = [];
    const deps = {
      openDb: async (): Promise<never> => {
        throw new Error("the session commands open no database");
      },
      out: (l: string) => void out.push(l),
      err: (l: string) => void err.push(l),
      checkFd: () => {},
      writeResult: () => {
        throw new Error("nothing to hand over");
      },
      prompter: { ask: async () => null, askHidden: async () => null },
    };
    try {
      expect(await tgUserCommand("tg-user-whoami", {}, env, deps)).toBe(1);
      expect(await tgUserCommand("tg-user-logout", {}, env, deps)).toBe(1);
      expect(await tgUserCommand("tg-user-login", { "result-fd": "3" }, env, deps)).toBe(1);
    } finally {
      for (const s of spies) s.mockRestore();
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
    }
    expect(err).toEqual([
      "계정을 확인하지 못했습니다: Telegram 에 연결하지 못했습니다(계정 확인) — VM 에서 Telegram 으로 나가는 연결을 확인하세요",
      "로그아웃하지 못했습니다: Telegram 에 연결하지 못했습니다(로그아웃) — VM 에서 Telegram 으로 나가는 연결을 확인하세요 — 세션이 남아 있으면 휴대폰 앱 › 설정 › 기기 에서 'G9 CRM (VM)' 을 끊으세요",
      "로그인 코드를 보내지 못했습니다: Telegram 에 닿지 못함(Telegram 에 연결하지 못했습니다(코드 보내기))",
    ]);
    expect(out).toEqual([]);
    expect(touched).toEqual([]);
    expect(existsSync(home)).toBe(false);
    expect(readdirSync(process.cwd()).sort()).toEqual(cwdBefore);
    expect(tgUserClientsOpen()).toBe(0);
  }, 60_000);
});
