/**
 * The GramJS adapter of the company Telegram account (telegram/user/gramjs.ts, kit 0.10.0) without any network: GramJS
 * loads under the build's module setup (Node's own ESM loader on the CommonJS package, as dist/ runs it); a
 * StringSession round trip offline; the client's settings (device, retries, FLOOD_WAIT to the caller, a logger that
 * writes nothing); one client per process; and the adapter over a fake client - each method's request and the mapping
 * of answers and errors - with only the allowed requests made, here and in the source. Synthetic data only.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Api, errors, helpers, sessions, TelegramClient } from "telegram";
import { AuthKey } from "telegram/crypto/AuthKey.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stableLong, TgUserError } from "../src/telegram/user/api.js";
import { TG_SESSION_RE, tgUserSessionFromEnv } from "../src/telegram/user/config.js";
import {
  GramJsTgUserApi,
  GramJsTgUserLogin,
  openGramJsTgUserApi,
  openGramJsTgUserLogin,
  sentMessageId,
  TG_USER_DEVICE,
  TG_USER_REQUESTS,
  tgUserClientParams,
  tgUserClientsOpen,
  tgUserErrorOf,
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
      [new errors.RPCError("INTERNAL", req, 500), { kind: "NETWORK" }],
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
